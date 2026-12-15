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


BASELINE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "accounts-backup-baseline.json")

def fingerprint(kind, value):
    """A short one-way mark for an account or namespace id, so a manifest can say where it came from without holding
    the id. The same store always gives the same mark; the id cannot be read back out of it."""
    return hashlib.sha256(("clubfm-accounts-backup|" + kind + "|" + str(value)).encode("utf-8")).hexdigest()[:16]

def source_of(env): return {"account": fingerprint("account", env["ACCOUNTS_BACKUP_CF_ACCOUNT"]), "namespace": fingerprint("namespace", env["ACCOUNTS_BACKUP_NAMESPACE"])}

def load_baseline(path=None):
    """The approved baseline, or None. It is a reviewed file in the repository: which store, the fewest records it may
    hold, and the fewest per family. Nobody's guess goes in it: `propose` prints one from a real verified backup for the
    owner to check against what they know, and it counts for nothing until its "approved" line is filled in."""
    try: b = json.load(open(path or BASELINE))
    except Exception: return None
    return b if isinstance(b, dict) else None

def propose(man, version=1):
    """A baseline for the owner to review, made from one verified manifest. Counts and marks only."""
    floor = lambda n: max(1, (n * 8) // 10)
    return {"source": man.get("source"), "min_records": floor(man["records"]), "families": {k: floor(v) for k, v in sorted(man["families"].items())}, "approved": "", "version": version}


def configured(env):
    """(ok, what is missing). Names of settings only: never a value."""
    need = ["ACCOUNTS_BACKUP_CF_ACCOUNT", "ACCOUNTS_BACKUP_NAMESPACE", "ACCOUNTS_BACKUP_KV_TOKEN", "INBOX_PULL_KEY", "ACCOUNTS_BACKUP_PASSPHRASE"]
    missing = [n for n in need if not env.get(n)]
    if env.get("ACCOUNTS_BACKUP") != "on": missing.insert(0, "ACCOUNTS_BACKUP=on")
    return not missing, missing


# ---- Stage 5 (Dec 15 2026): the destination knows what it is --------------------------------------------------------
# Two findings from independent review are closed here.
#   1. An export that could not be verified (the approved baseline had gone missing) still became the backup LATEST
#      names. Now LATEST is the last VERIFIED recovery point and nothing else ever moves it.
#   2. With LATEST removed and the passphrase changed, a run started a second chain and reported success. Now a missing
#      pointer proves nothing: the destination carries a sealed marker written once, by an explicit command, and a run
#      that cannot open that marker, or finds objects without one, stops before it reads the accounts store.
# What is kept, and how many things can move:
#   DESTINATION.json            sealed, written once by `provision`. Which store this destination is for.
#   baselines/vNNNNNN-<digest>  sealed, one per accepted baseline, written once. Their presence means "established".
#   backups/<id>/...            every attempt, verified or not. The newest attempt and the newest complete one are
#                               found by listing; there is no pointer to them to go stale.
#   LATEST.json                 the ONE thing that moves: the last verified recovery point.
MARKER, MARKER_FORMAT = "DESTINATION.json", "clubfm-backup-destination"
BASELINE_VERSIONED = True
_ID = re.compile(r"^[0-9a-f]{32}$")

def baseline_shape(b):
    """Why this is not a usable baseline, or None. A baseline carries a whole-number version that only goes up."""
    if not isinstance(b, dict): return "it is not an object"
    if set(b) != {"source", "min_records", "families", "approved", "version"}: return "its fields are not exactly source, min_records, families, approved, version"
    if type(b["version"]) is not int or b["version"] < 1: return "its version is not a whole number of 1 or more"
    if not isinstance(b["approved"], str) or not b["approved"].strip(): return "it has not been approved by a person"
    if not isinstance(b["source"], dict) or set(b["source"]) != {"account", "namespace"}: return "it does not say which store"
    if type(b["min_records"]) is not int or b["min_records"] < 1: return "it has no minimum"
    if not isinstance(b["families"], dict) or not b["families"]: return "it names no family"
    return None

def baseline_digest(b): return hashlib.sha256(json.dumps(b, sort_keys=True, separators=(",", ":")).encode()).hexdigest()[:16]
def _core(b): return {k: v for k, v in b.items() if k != "version"}

def load_baseline_file(path=None):
    """(baseline or None, how it went). "absent" is a different answer from "unreadable": neither is ever a pass."""
    path = path or BASELINE
    if not os.path.exists(path): return None, "absent"
    try: b = json.load(open(path))
    except Exception: return None, "unreadable"
    return (b, "read") if isinstance(b, dict) else (None, "unreadable")

def accepted_baselines(names):
    """[(version, digest)] recorded in the destination, oldest first. Names that do not fit the pattern count as damage."""
    out = []
    for n in names:
        if not n.startswith("baselines/"): continue
        m = re.match(r"^baselines/v(\d{6})-([0-9a-f]{16})\.json$", n)
        if not m: raise ValueError("an object under baselines/ is not a baseline record")
        out.append((int(m.group(1)), m.group(2)))
    return sorted(out)

def destination(bucket, dest, src):
    """What this destination is, decided from what is durably in it. Returns a dict with "state", one of:
         uninitialized      nothing is stored at all. Only `provision` may write here.
         recovery_required  something is wrong that a run must never paper over; "why" says what
         discovery          provisioned, never yet accepted a baseline
         established        at least one baseline has been accepted and a verified recovery point is named
       Anything that cannot be read is recovery_required, never uninitialized: a listing that fails, an object that is
       refused, a marker that does not open."""
    try: names = bucket.list("")
    except Exception: return {"state": "recovery_required", "why": "listing_unavailable"}
    try: raw = bucket.get(MARKER)
    except Exception: return {"state": "recovery_required", "why": "marker_unreadable"}
    if raw is None:
        return {"state": "uninitialized", "why": "not_provisioned"} if not names else {"state": "recovery_required", "why": "marker_missing"}
    try: mk = json.loads(dest.get(MARKER).decode())
    except Exception: return {"state": "recovery_required", "why": "marker_does_not_open"}        # wrong passphrase, or damage
    if not (isinstance(mk, dict) and set(mk) == {"format", "version", "id", "created", "source"} and mk["format"] == MARKER_FORMAT and mk["version"] == 1 and type(mk["version"]) is int
            and isinstance(mk["id"], str) and _ID.match(mk["id"]) and isinstance(mk["source"], dict) and set(mk["source"]) == {"account", "namespace"}):
        return {"state": "recovery_required", "why": "marker_invalid"}
    if mk["source"] != src: return {"state": "recovery_required", "why": "destination_is_for_another_store"}
    try: acc = accepted_baselines(names)
    except ValueError: return {"state": "recovery_required", "why": "baseline_records_damaged"}
    try: ptr_raw = bucket.get("LATEST.json")
    except Exception: return {"state": "recovery_required", "why": "pointer_unreadable"}
    ptr = B.latest(dest) if ptr_raw is not None else None
    if ptr_raw is not None and ptr is None: return {"state": "recovery_required", "why": "pointer_does_not_verify"}
    out = {"id": mk["id"], "accepted": acc, "pointer": (ptr or {}).get("id"), "names": names}
    if acc and ptr is None: return dict(out, state="recovery_required", why="pointer_missing")
    if not acc and ptr is not None: return dict(out, state="recovery_required", why="pointer_without_accepted_baseline")
    return dict(out, state="established" if acc else "discovery")

def provision(env=None, bucket=None, now=None, confirm_new=False, out=print, allow=None):
    """Writes the destination marker. The only code that may write to an empty destination, and it refuses unless it can
    list the destination, the listing is empty, and the caller says in so many words that this destination is new."""
    env = os.environ if env is None else env
    allow = ALLOW_PRODUCTION if allow is None else allow
    if bucket is None and not allow: out("accounts backup: INACTIVE. Nothing was written."); return {"state": "inactive"}
    bucket = bucket or WorkerBucket(env.get("ACCOUNTS_BACKUP_STORE") or "https://api.maplefm.gg", env["INBOX_PULL_KEY"])
    dest = SealedBucket(bucket, env["ACCOUNTS_BACKUP_PASSPHRASE"]); d = destination(bucket, dest, source_of(env))
    if d["state"] in ("discovery", "established"): out("accounts backup: this destination is already provisioned. Nothing was written."); return {"state": "already", "id": d["id"]}
    if d["state"] != "uninitialized": out("accounts backup: NOT provisioned (" + d["why"] + "). Nothing was written."); return {"state": "refused", "why": d["why"]}
    if confirm_new is not True: out("accounts backup: NOT provisioned. The destination is empty; say explicitly that it is new to provision it. Nothing was written."); return {"state": "refused", "why": "not_confirmed"}
    mk = {"format": MARKER_FORMAT, "version": 1, "id": hashlib.sha256(os.urandom(32)).hexdigest()[:32], "created": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(now or time.time())), "source": source_of(env)}
    dest.put(MARKER, json.dumps(mk, sort_keys=True).encode())
    if destination(bucket, dest, source_of(env))["state"] != "discovery": out("accounts backup: FAILED (the marker did not read back)."); return {"state": "failed", "why": "marker_readback"}
    out("accounts backup: destination provisioned. It holds no backup yet; the next run is a discovery export."); return {"state": "provisioned", "id": mk["id"]}

def attempts(dest):
    """Backup ids in the destination, newest first, from the listing."""
    return sorted({n.split("/")[1] for n in dest.list("backups/") if n.endswith("/manifest.json")}, reverse=True)

def points(dest, now=None):
    """The three things worth telling apart, with only one of them stored as a pointer:
         attempted  the newest export that was started and got as far as a manifest
         complete   the newest export that verifies when read back, accepted or not
         verified   the recovery point: what LATEST names"""
    ids = attempts(dest); complete = None
    for i in ids:
        try: B.load_verified(dest, i, now); complete = i; break
        except Exception: continue
    return {"attempted": ids[0] if ids else None, "complete": complete, "verified": (B.latest(dest) or {}).get("id")}

def repair_pointer(env=None, bucket=None, baseline=None, now=None, confirm=False, out=print):
    """Puts LATEST back on the newest backup that verifies, was not held, and meets the approved baseline. Explicit and
    by hand: a run never does this for itself. Refuses unless the marker opens and a baseline has been accepted before."""
    env = os.environ if env is None else env
    dest = SealedBucket(bucket, env["ACCOUNTS_BACKUP_PASSPHRASE"]); d = destination(bucket, dest, source_of(env))
    if not (d["state"] == "recovery_required" and d["why"] == "pointer_missing"): out("accounts backup: nothing to repair here (" + (d.get("why") or d["state"]) + ")."); return {"state": "refused", "why": d.get("why") or d["state"]}
    why = baseline_shape(baseline)
    if why or (baseline["version"], baseline_digest(baseline)) not in d["accepted"]: out("accounts backup: NOT repaired: the baseline given is not one this destination has accepted."); return {"state": "refused", "why": "baseline_not_accepted"}
    if confirm is not True: return {"state": "refused", "why": "not_confirmed"}
    for i in attempts(dest):
        try: man, _ = B.load_verified(dest, i, now)
        except Exception: continue
        if man["suspicious"] or B.coverage(man, _core(baseline))[0] != "verified": continue
        body = dest.get("backups/" + i + "/manifest.json")
        dest.put("LATEST.json", json.dumps({"id": i, "manifest_sha256": hashlib.sha256(body).hexdigest(), "records": man["records"], "finished": man["finished"]}, sort_keys=True).encode())
        out("accounts backup: the recovery point is " + i + " again."); return {"state": "repaired", "id": i}
    out("accounts backup: NOT repaired: no stored backup verifies against the approved baseline."); return {"state": "refused", "why": "nothing_verifies"}


def run(env=None, allow=None, store=None, bucket=None, now=None, out=print, sleep=time.sleep, baseline="file"):
    """One backup. Returns a small report. state is one of:
         inactive    not switched on or not configured; nothing read, nothing written
         published   verified by reading back, from the approved store, at or above the approved baseline: this is now
                     the recovery point
         discovery   the destination has never accepted a baseline. The export is saved and verified and is NOT a
                     recovery point: nothing points at it and its own manifest says what it is. Not healthy.
         held        saved and verified, not the recovery point: empty, shrunk, from another store, under the baseline,
                     or the baseline this destination was accepted under is missing, invalid or older than the last one.
                     The recovery point stays where it was.
         failed      nothing new is in use. The accounts store was not read if the destination could not be trusted."""
    env = os.environ if env is None else env
    allow = ALLOW_PRODUCTION if allow is None else allow
    ok, missing = configured(env)
    if not allow or not ok:
        why = "production use is switched off in tools/kvbackup_cf.py" if not allow else "not configured: " + ", ".join(missing)
        out("accounts backup: INACTIVE (" + why + "). Nothing was read and nothing was written. No backup exists because of this run.")
        return {"state": "inactive", "why": why}
    store = store or CloudflareKV(env["ACCOUNTS_BACKUP_CF_ACCOUNT"], env["ACCOUNTS_BACKUP_NAMESPACE"], env["ACCOUNTS_BACKUP_KV_TOKEN"], api=env.get("ACCOUNTS_BACKUP_API") or API)
    bucket = bucket or WorkerBucket(env.get("ACCOUNTS_BACKUP_STORE") or "https://api.maplefm.gg", env["INBOX_PULL_KEY"])
    dest = SealedBucket(bucket, env["ACCOUNTS_BACKUP_PASSPHRASE"]); src = source_of(env)
    d = destination(bucket, dest, src)
    if d["state"] in ("uninitialized", "recovery_required"):
        out("accounts backup: FAILED (" + d["why"] + "). " + ("The destination has never been provisioned; a run does not do that by itself." if d["state"] == "uninitialized" else "RECOVERY REQUIRED: a person has to look.")
            + " Nothing was read from the accounts store and nothing was written.")
        return {"state": "failed", "why": d["why"], "destination": d["state"]}
    if baseline == "file": base, how = load_baseline_file()
    else: base, how = baseline, ("absent" if baseline is None else "read")
    # what the baseline in hand is worth, for THIS destination
    if base is None: bstate = "awaiting approval: no baseline has been approved" if d["state"] == "discovery" and how == "absent" else ("the approved baseline is missing" if how == "absent" else "the approved baseline cannot be read")
    elif baseline_shape(base): bstate = "the baseline is not valid: " + baseline_shape(base)
    else:
        v, dg = base["version"], baseline_digest(base); top = d["accepted"][-1] if d["accepted"] else None
        if top and v < top[0]: bstate = f"the baseline is version {v}, older than version {top[0]} this destination last accepted"
        elif top and v == top[0] and dg != top[1]: bstate = f"the baseline was changed without a new version number (still {v})"
        else: bstate = None
    start_ptr = d["pointer"]; prev_man = B.latest(dest)
    def checks(man):
        why = []
        if man["records"] == 0: why.append("the store read back with no durable records")
        if bstate: why.append(("discovery export, not a recovery point: " if d["state"] == "discovery" else "") + bstate)
        else:
            state, reasons = B.coverage(man, _core(base))
            if state != "verified": why += reasons
        now_ptr = (B.latest(dest) or {}).get("id")
        if now_ptr != start_ptr: why.append("another run moved the recovery point while this one was working")
        if not why and not B.suspicious(prev_man, man) and (base["version"], baseline_digest(base)) not in d["accepted"]:
            try: dest.put("baselines/v%06d-%s.json" % (base["version"], baseline_digest(base)), json.dumps({"version": base["version"], "digest": baseline_digest(base), "first_backup": man["id"]}, sort_keys=True).encode())
            except Exception: why.append("the accepted baseline could not be recorded in the destination")
        return why
    try:
        res = B.export(store, dest, now=now, sleep=sleep, source=src, checks=checks)
    except Exception as e:
        out("accounts backup: FAILED (" + (getattr(e, "reason", None) or type(e).__name__) + "). The recovery point is untouched.")
        return {"state": "failed", "why": getattr(e, "reason", None) or type(e).__name__}
    state = ("discovery" if d["state"] == "discovery" and bstate else "held") if res.get("suspicious") else "published"
    after = (B.latest(dest) or {}).get("id")
    if state == "published":
        f = B.freshness(dest, now, baseline=_core(base), production=True)
        if not (after == res["id"] and f.get("ok")):
            out("accounts backup: FAILED (the new backup is saved but is not the verified recovery point: " + str(f.get("why"))[:200] + ")."); return {"state": "failed", "why": "not_verified"}
    elif after == res["id"]:
        out("accounts backup: FAILED (an export that was not accepted is named as the recovery point). RECOVERY REQUIRED."); return {"state": "failed", "why": "unaccepted_export_is_pointer"}
    out(f"accounts backup: {state.upper()} {res['id']}: {res['records']} records in {len(res['parts'])} part(s), verified by reading back."
        + (" Not accepted, and the recovery point is still " + (after or "none") + ": " + "; ".join(map(str, res["suspicious"]))[:300] if state == "held" else "")
        + (" This is a discovery export, NOT a recovery point: run `propose`, check the counts, and commit the baseline." if state == "discovery" else "")
        + (f" {res['unknown_keys']} keys in families nobody has classified were not copied." if res.get("unknown_keys") else "") + " Counts only; no key or value is printed.")
    return {"state": state, "id": res["id"], "records": res["records"], "families": res.get("families"), "excluded": res.get("excluded"), "suspicious": res.get("suspicious"), "window": res.get("window"),
            "unknown_keys": res.get("unknown_keys"), "recovery_point": after, "destination": d["state"], "baseline": bstate or "accepted"}


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "backup":
        r = run()
        if os.environ.get("GITHUB_OUTPUT"): open(os.environ["GITHUB_OUTPUT"], "a").write("state=" + r["state"] + "\n")
        sys.exit(0 if r["state"] in ("inactive", "published", "discovery") else 3)
    elif cmd in ("freshness", "propose", "points", "provision"):
        ok, missing = configured(os.environ)
        if not ALLOW_PRODUCTION or not ok: print("accounts backup: INACTIVE. Nothing was read and nothing was written."); sys.exit(0)
        bucket = WorkerBucket(os.environ.get("ACCOUNTS_BACKUP_STORE") or "https://api.maplefm.gg", os.environ["INBOX_PULL_KEY"])
        dest = SealedBucket(bucket, os.environ["ACCOUNTS_BACKUP_PASSPHRASE"])
        if cmd == "provision":
            r = provision(bucket=bucket, confirm_new="--this-destination-is-new" in sys.argv); sys.exit(0 if r["state"] in ("provisioned", "already") else 3)
        d = destination(bucket, dest, source_of(os.environ))
        if d["state"] in ("uninitialized", "recovery_required"): print("accounts backup:", d["state"], "(" + d["why"] + ")"); sys.exit(3)
        if cmd == "points": print("accounts backup:", json.dumps(dict(points(dest), destination=d["state"]))); sys.exit(0)
        if cmd == "freshness":
            base, how = load_baseline_file(); f = B.freshness(dest, baseline=_core(base) if base and not baseline_shape(base) else None, production=True)
            print("accounts backup freshness:", json.dumps({k: f.get(k) for k in ("ok", "why", "age_h", "id", "integrity", "fresh", "source", "coverage", "restore", "unclassified_keys")})); sys.exit(0 if f.get("ok") else 3)
        p = points(dest)
        if not p["complete"]: print("accounts backup: no complete export to propose a baseline from."); sys.exit(3)
        man, _ = B.load_verified(dest, p["complete"])
        print("Proposed baseline (counts and one-way marks only). Check each count against what you expect, fill in \"approved\" with the date and who, and commit it as tools/accounts-backup-baseline.json:")
        print(json.dumps(propose(man, version=(d["accepted"][-1][0] + 1) if d["accepted"] else 1), indent=1)); sys.exit(0)
    else:
        print("usage: kvbackup_cf.py backup | freshness | propose | points | provision --this-destination-is-new"); sys.exit(2)
