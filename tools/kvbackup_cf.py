"""Accounts backup: the production side, prepared and switched off (Stage 3, Dec 15 2026).

Nothing in this file has ever talked to Cloudflare. It holds:

  CloudflareKV   the store interface tools/kvbackup.py expects, over Cloudflare's key-value REST API
  WorkerBucket   the bucket interface, over the server's existing /store routes (the path the scan backup uses).
                 Those routes can read, write and list. They cannot delete, so a backup job cannot remove a backup.
  SealedBucket   wraps any bucket so every object is encrypted before it leaves this process (AES-256-GCM, key from a
                 recovery passphrase by scrypt). The passphrase is the only thing needed to read a backup again, and
                 it is meant to be held by the owner outside Cloudflare and GitHub as well as in the job's secret, so
                 losing either account does not make the backups unreadable.
  run()          one backup: export, verify by reading back, publish, report. Refuses unless it is switched on.

Two switches, both off:
  1. ALLOW_PRODUCTION below is False. Turning it on is a reviewed change to this file.
  2. The job must also be given ACCOUNTS_BACKUP=on together with its three secrets. With any of them missing it says
     INACTIVE and exits 0. It never reports an inactive backup as a good one.

  python3 tools/kvbackup_cf.py backup          one backup (needs both switches)
  python3 tools/kvbackup_cf.py freshness       is there a verified, published backup, and how old
"""
import os, re, sys, json, time, base64, hashlib, urllib.request, urllib.parse, urllib.error
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import kvbackup as B

ALLOW_PRODUCTION = False
API = "https://api.cloudflare.com/client/v4"
PREFIX = "archive/accounts-backup/"   # the server's /store routes accept only archive/ and public/ keys; archive/ is never served to visitors
MAGIC = b"CFMB1"


class CloudflareKV:
    """list / get / get_full / put against one namespace. The token never appears in an error or a log line."""
    def __init__(self, account, namespace, token, api=API, opener=urllib.request.urlopen, timeout=60):
        if not all(isinstance(x, str) and x for x in (account, namespace, token)): raise ValueError("account, namespace and token are needed")
        self.base, self.token, self.open, self.timeout = f"{api}/accounts/{account}/storage/kv/namespaces/{namespace}", token, opener, timeout

    def _call(self, method, path, data=None, headers=None, raw=False):
        h = {"Authorization": "Bearer " + self.token, "User-Agent": "maplefm.gg accounts backup"}; h.update(headers or {})
        try:
            with self.open(urllib.request.Request(self.base + path, data=data, method=method, headers=h), timeout=self.timeout) as r:
                body = r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404: return None
            raise RuntimeError(f"Cloudflare answered {e.code} to {method} {path.split('?')[0][:60]}") from None
        except Exception as e:
            raise RuntimeError(f"{type(e).__name__} on {method} {path.split('?')[0][:60]}") from None
        if raw: return body
        j = json.loads(body.decode("utf-8"))
        if not j.get("success"): raise RuntimeError(f"Cloudflare refused {method} {path.split('?')[0][:60]}")
        return j

    def list(self, cursor, limit):
        q = {"limit": str(max(10, min(1000, int(limit))))}
        if cursor: q["cursor"] = cursor
        j = self._call("GET", "/keys?" + urllib.parse.urlencode(q))
        if j is None: raise RuntimeError("the namespace was not found")
        cur = ((j.get("result_info") or {}).get("cursor")) or None
        keys = [{"name": k["name"], "expiration": k.get("expiration"), "metadata": k.get("metadata")} for k in (j.get("result") or [])]
        return keys, cur, not cur

    def get(self, key):
        return self._call("GET", "/values/" + urllib.parse.quote(key, safe=""), raw=True)

    def get_full(self, key):
        """(value, expiration, metadata) or None. Expiration comes from a listing of exactly this key."""
        val = self.get(key)
        if val is None: return None
        j = self._call("GET", "/keys?" + urllib.parse.urlencode({"prefix": key, "limit": "10"})) or {}
        ent = next((k for k in (j.get("result") or []) if k.get("name") == key), None)
        if ent is None: return None
        return val, ent.get("expiration"), ent.get("metadata")

    def put(self, key, value, expiration, metadata):
        q = "?expiration=" + str(int(expiration)) if expiration else ""
        bnd = "----cfmb" + hashlib.sha256(key.encode() + os.urandom(8)).hexdigest()[:24]
        part = lambda name, body, ctype: (f"--{bnd}\r\nContent-Disposition: form-data; name=\"{name}\"\r\nContent-Type: {ctype}\r\n\r\n").encode() + body + b"\r\n"
        body = part("value", value, "application/octet-stream") + part("metadata", json.dumps(metadata if metadata is not None else {}).encode(), "application/json") + f"--{bnd}--\r\n".encode()
        if self._call("PUT", "/values/" + urllib.parse.quote(key, safe="") + q, body, {"Content-Type": "multipart/form-data; boundary=" + bnd}) is None: raise RuntimeError("the namespace was not found")


class WorkerBucket:
    """get / put / list under one prefix, through the server's /store routes. No delete: the route has none."""
    def __init__(self, base, key, prefix=PREFIX, opener=urllib.request.urlopen, timeout=180):
        if not (isinstance(base, str) and (base.startswith("https://") or base.startswith("http://127.0.0.1:"))): raise ValueError("the store address must be https")
        if not key: raise ValueError("the store key is needed")
        self.base, self.key, self.prefix, self.open, self.timeout = base.rstrip("/"), key, prefix, opener, timeout

    def _call(self, method, path, data=None, headers=None):
        h = {"Authorization": "Bearer " + self.key, "User-Agent": "maplefm.gg accounts backup"}; h.update(headers or {})
        try:
            with self.open(urllib.request.Request(self.base + path, data=data, method=method, headers=h), timeout=self.timeout) as r: return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404: return None
            raise RuntimeError(f"the store answered {e.code} to {method}") from None
        except Exception as e:
            raise RuntimeError(f"{type(e).__name__} on {method} to the store") from None

    def get(self, name): return self._call("GET", "/store/" + urllib.parse.quote(self.prefix + name))
    def put(self, name, body):
        self._call("PUT", "/store/" + urllib.parse.quote(self.prefix + name), body, {"X-Sha1": hashlib.sha1(body).hexdigest(), "Content-Length": str(len(body)), "Content-Type": "application/octet-stream"})
    def list(self, prefix=""):
        raw = self._call("GET", "/store?prefix=" + urllib.parse.quote(self.prefix + prefix))
        if raw is None: raise RuntimeError("the store could not be listed")
        files = (json.loads(raw.decode()) or {}).get("files")
        if not isinstance(files, dict): raise RuntimeError("the store's listing was not understood")      # never read as "empty"
        return sorted(k[len(self.prefix):] for k in files if k.startswith(self.prefix))
    def delete(self, name): raise RuntimeError("this bucket cannot delete: old backups are removed by the bucket's own lifecycle rule")


def _key(passphrase, salt):
    from cryptography.hazmat.primitives.kdf.scrypt import Scrypt
    return Scrypt(salt=salt, length=32, n=2 ** 15, r=8, p=1).derive(passphrase.encode("utf-8"))

def seal(blob, passphrase, name=""):
    """MAGIC | salt 16 | nonce 12 | AES-256-GCM(blob), with the object's name bound in so a file cannot be swapped for another"""
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    if not isinstance(passphrase, str) or len(passphrase) < 20: raise ValueError("the recovery passphrase must be at least 20 characters")
    salt, nonce = os.urandom(16), os.urandom(12)
    return MAGIC + salt + nonce + AESGCM(_key(passphrase, salt)).encrypt(nonce, blob, name.encode("utf-8"))

def unseal(blob, passphrase, name=""):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    if not blob.startswith(MAGIC) or len(blob) < len(MAGIC) + 28 + 16: raise B.BackupInvalid("sealed_invalid", "not a sealed object")
    salt, nonce, ct = blob[5:21], blob[21:33], blob[33:]
    try: return AESGCM(_key(passphrase, salt)).decrypt(nonce, ct, name.encode("utf-8"))
    except Exception: raise B.BackupInvalid("sealed_invalid", "wrong passphrase, or the object was altered or moved") from None


class SealedBucket:
    """Every object is sealed on the way in and opened on the way out. Names stay readable; contents do not."""
    def __init__(self, inner, passphrase):
        if not isinstance(passphrase, str) or len(passphrase) < 20: raise ValueError("the recovery passphrase must be at least 20 characters")
        self.inner, self.pw, self._keys = inner, passphrase, {}
    def put(self, name, body): self.inner.put(name, seal(body, self.pw, name))
    def get(self, name):
        raw = self.inner.get(name)
        return None if raw is None else unseal(raw, self.pw, name)
    def list(self, prefix=""): return self.inner.list(prefix)
    def delete(self, name): return self.inner.delete(name)


def configured(env):
    """(ok, what is missing). Names of settings only: never a value."""
    need = ["ACCOUNTS_BACKUP_CF_ACCOUNT", "ACCOUNTS_BACKUP_NAMESPACE", "ACCOUNTS_BACKUP_KV_TOKEN", "INBOX_PULL_KEY", "ACCOUNTS_BACKUP_PASSPHRASE"]
    missing = [n for n in need if not env.get(n)]
    if env.get("ACCOUNTS_BACKUP") != "on": missing.insert(0, "ACCOUNTS_BACKUP=on")
    return not missing, missing


def run(env=None, allow=None, store=None, bucket=None, now=None, out=print, sleep=time.sleep):
    """One backup. Returns a small report. state is one of: inactive, published, held, failed."""
    env = os.environ if env is None else env
    allow = ALLOW_PRODUCTION if allow is None else allow
    ok, missing = configured(env)
    if not allow or not ok:
        why = "production use is switched off in tools/kvbackup_cf.py" if not allow else "not configured: " + ", ".join(missing)
        out("accounts backup: INACTIVE (" + why + "). Nothing was read and nothing was written. No backup exists because of this run.")
        return {"state": "inactive", "why": why}
    store = store or CloudflareKV(env["ACCOUNTS_BACKUP_CF_ACCOUNT"], env["ACCOUNTS_BACKUP_NAMESPACE"], env["ACCOUNTS_BACKUP_KV_TOKEN"], api=env.get("ACCOUNTS_BACKUP_API") or API)
    bucket = bucket or WorkerBucket(env.get("ACCOUNTS_BACKUP_STORE") or "https://api.maplefm.gg", env["INBOX_PULL_KEY"])
    dest = SealedBucket(bucket, env["ACCOUNTS_BACKUP_PASSPHRASE"])
    # A pointer that exists but cannot be read (a changed or mistyped passphrase, or a damaged object) is not "no backup
    # yet". The library would start again from nothing and publish over it, losing the comparison with the last good
    # backup and leaving two chains under two passphrases. Here that stops the run for a person to look at.
    try: there = bucket.get("LATEST.json") is not None
    except Exception as e:
        out("accounts backup: FAILED (the bucket could not be read). Nothing was written."); return {"state": "failed", "why": "bucket_unreadable"}
    if there and B.latest(dest) is None:
        out("accounts backup: FAILED (a published backup exists but cannot be read with this passphrase, or its pointer is damaged). Nothing was read from the accounts store and nothing was written.")
        return {"state": "failed", "why": "latest_unreadable"}
    try:
        res = B.export(store, dest, now=now, sleep=sleep)
    except Exception as e:
        out("accounts backup: FAILED (" + (getattr(e, "reason", None) or type(e).__name__) + "). The last published backup is untouched.")
        return {"state": "failed", "why": getattr(e, "reason", None) or type(e).__name__}
    f = B.freshness(dest, now)
    state = "held" if res.get("suspicious") else "published"
    if state == "published" and not (f.get("ok") and f.get("id") == res["id"]):
        out("accounts backup: FAILED (the new backup is saved but is not the one LATEST names and verifies)."); return {"state": "failed", "why": "not_latest"}
    out(f"accounts backup: {state.upper()} {res['id']}: {res['records']} records in {len(res['parts'])} part(s), verified by reading back."
        + (" Held for a person to look at: " + "; ".join(map(str, res["suspicious"]))[:300] if state == "held" else "") + " Counts only; no key or value is printed.")
    return {"state": state, "id": res["id"], "records": res["records"], "families": res.get("families"), "excluded": res.get("excluded"), "suspicious": res.get("suspicious"), "window": res.get("window")}


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "backup":
        r = run()
        if os.environ.get("GITHUB_OUTPUT"): open(os.environ["GITHUB_OUTPUT"], "a").write("state=" + r["state"] + "\n")
        sys.exit(0 if r["state"] in ("inactive", "published") else 3)
    elif cmd == "freshness":
        ok, missing = configured(os.environ)
        if not ALLOW_PRODUCTION or not ok: print("accounts backup: INACTIVE. There is no backup to be fresh."); sys.exit(0)
        dest = SealedBucket(WorkerBucket(os.environ.get("ACCOUNTS_BACKUP_STORE") or "https://api.maplefm.gg", os.environ["INBOX_PULL_KEY"]), os.environ["ACCOUNTS_BACKUP_PASSPHRASE"])
        f = B.freshness(dest); print("accounts backup freshness:", json.dumps({k: f.get(k) for k in ("ok", "why", "age_h", "id")})); sys.exit(0 if f.get("ok") else 3)
    else:
        print(__doc__); sys.exit(4)
