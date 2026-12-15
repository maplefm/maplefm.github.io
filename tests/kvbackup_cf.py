"""The accounts backup's production side, rehearsed end to end against a stand-in for Cloudflare (Stage 3, Dec 15 2026).

A small web server on 127.0.0.1 plays both Cloudflare's key-value API and the site server's /store routes, with the
same paths, paging, key rule and checksum rule as the real ones. Everything here is made up: no production store is
read, no real address is called, and nothing is written outside this process.

Run: python3 tests/kvbackup_cf.py
"""
import os, re, sys, json, time, base64, hashlib, threading, urllib.parse, email, io
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "tools"))
import kvbackup as B, kvbackup_cf as C

LOG = []
def ok(name, cond, detail=""):
    LOG.append(("ok   " if cond else "FAIL ") + name + ("" if cond else " | " + str(detail)[:300]))

TOKEN, STOREKEY, PASS = "kvtok-" + "t" * 34, "pull-" + "k" * 30, "correct horse battery staple, offline copy"
MARK = "PLAINTEXT-MARKER-7f3a"
STORE_KEY = re.compile(r"^(archive|public)/[A-Za-z0-9_\-][A-Za-z0-9_.\-/]{0,300}$")

class World:
    def __init__(self):
        self.kv = {"src": {}, "dst": {}}          # namespace -> {key: (bytes, exp, meta)}
        self.store = {}                           # R2 stand-in: key -> (bytes, sha1)
        self.hits, self.fail, self.page_cap = [], {}, 1000
    def boom(self, what):
        n = self.fail.get(what, 0)
        if n: self.fail[what] = n - 1; return True
        return False
W = World()

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def _send(self, code, body, ctype="application/json", extra=None):
        if isinstance(body, (dict, list)): body = json.dumps(body).encode()
        self.send_response(code); self.send_header("Content-Type", ctype); self.send_header("Content-Length", str(len(body)))
        for k, v in (extra or {}).items(): self.send_header(k, v)
        self.end_headers(); self.wfile.write(body)
    def _go(self):
        u = urllib.parse.urlsplit(self.path); q = urllib.parse.parse_qs(u.query); auth = self.headers.get("Authorization", "")
        body = self.rfile.read(int(self.headers.get("Content-Length") or 0)) if self.command == "PUT" else b""
        W.hits.append((self.command, u.path))
        m = re.match(r"^/client/v4/accounts/acct1/storage/kv/namespaces/(src|dst)/(keys|values/(.+))$", u.path)
        if m:
            if auth != "Bearer " + TOKEN: return self._send(403, {"success": False, "errors": [{"code": 10000, "message": "Authentication error"}]})
            ns = W.kv[m.group(1)]
            if m.group(2) == "keys":
                if W.boom("kv_list"): return self._send(500, {"success": False})
                names = sorted(k for k in ns if k.startswith((q.get("prefix") or [""])[0]))
                lim = min(int((q.get("limit") or ["1000"])[0]), W.page_cap); start = int((q.get("cursor") or ["0"])[0]); page = names[start:start + lim]
                res = []
                for k in page:
                    e = {"name": k}
                    if ns[k][1] is not None: e["expiration"] = ns[k][1]
                    if ns[k][2] is not None: e["metadata"] = ns[k][2]
                    res.append(e)
                return self._send(200, {"success": True, "result": res, "result_info": {"count": len(res), "cursor": str(start + lim) if start + lim < len(names) else ""}})
            key = urllib.parse.unquote(m.group(3))
            if self.command == "GET":
                if W.boom("kv_get"): return self._send(429, {"success": False})
                return self._send(200, ns[key][0], "application/octet-stream") if key in ns else self._send(404, {"success": False})
            if self.command == "PUT":
                msg = email.message_from_bytes(b"Content-Type: " + self.headers["Content-Type"].encode() + b"\r\n\r\n" + body)
                parts = {p.get_param("name", header="content-disposition"): p.get_payload(decode=True) for p in msg.get_payload()}
                meta = json.loads(parts["metadata"].decode()); exp = (q.get("expiration") or [None])[0]
                ns[key] = (parts["value"], int(exp) if exp else None, meta if meta != {} else None)
                return self._send(200, {"success": True, "result": {}})
        if u.path == "/store" or u.path.startswith("/store/"):
            if auth != "Bearer " + STOREKEY: return self._send(403, {"error": "no"})
            if u.path == "/store":
                if W.boom("store_list_garbage"): return self._send(200, {"n": 0})
                pre = (q.get("prefix") or ["archive/"])[0]
                return self._send(200, {"n": 0, "files": {k: {"sha1": v[1], "size": len(v[0])} for k, v in W.store.items() if k.startswith(pre)}})
            key = urllib.parse.unquote(u.path[7:])
            if not STORE_KEY.match(key) or ".." in key or "//" in key: return self._send(400, {"error": "bad key"})
            if self.command == "GET": return self._send(200, W.store[key][0], "application/octet-stream") if key in W.store else self._send(404, {"error": "not found"})
            if self.command == "PUT":
                if W.boom("store_put") or (key.endswith("manifest.json") and W.boom("store_put_manifest")): return self._send(500, {"error": "boom"})
                sha = self.headers.get("X-Sha1", "")
                if hashlib.sha1(body).hexdigest() != sha: return self._send(400, {"error": "sha1 mismatch"})
                W.store[key] = (body, sha); return self._send(200, {"ok": True})
        return self._send(404, {"error": "no route"})
    do_GET = do_PUT = do_DELETE = do_POST = _go

def seed(ns, n=2300, now=0):
    d = W.kv[ns]; d.clear()
    for i in range(n):
        d[f"acct:{100000 + i}"] = (json.dumps({"id": str(100000 + i), "name": f"user{i}", "note": MARK, "watchers": [f"w{i}"] if i < 300 else []}).encode(), None, None)
    for i in range(300):
        d[f"watcher:w{i}"] = (json.dumps({"owner": str(100000 + i)}).encode(), None, {"linked": 1700000000 + i})
        d[f"char:Hero {i}/ü✓"] = (f"{100000 + i}".encode(), None, None)                       # spaces, a slash and non-ASCII in a key
    d["settings:bin"] = (bytes(range(256)), None, {"kind": "binary"})                         # every byte value
    d["earn:week"] = (b"{}", int(now) + 40 * 86400, {"k": "v"})                               # durable with an expiry far off
    d["earn:soon"] = (b"{}", int(now) + 120, None)                                            # durable, about to lapse
    for i in range(40): d[f"code:{i}"] = (b"123456", int(now) + 600, None)                   # one-time codes: never exported
    for i in range(60): d[f"hit:{i}"] = (b"1", int(now) + 3600, None)                        # flags: never exported
    d["zzznew:1"] = (b"something new", None, None)                                            # an unknown family: copied, never auto-restored
    d["apitoken:1"] = (b"s3cr3t-" + MARK.encode(), None, None)                                # unknown and secret-looking: never exported

def main():
    srv = ThreadingHTTPServer(("127.0.0.1", 0), H); threading.Thread(target=srv.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{srv.server_address[1]}"; api = base + "/client/v4"
    NOW = 1797300000.0; nosleep = lambda s: None
    env = {"ACCOUNTS_BACKUP": "on", "ACCOUNTS_BACKUP_CF_ACCOUNT": "acct1", "ACCOUNTS_BACKUP_NAMESPACE": "src", "ACCOUNTS_BACKUP_KV_TOKEN": TOKEN,
           "INBOX_PULL_KEY": STOREKEY, "ACCOUNTS_BACKUP_PASSPHRASE": PASS, "ACCOUNTS_BACKUP_API": api, "ACCOUNTS_BACKUP_STORE": base}
    said = []; out = lambda s: said.append(s)
    seed("src", now=NOW)

    # ---- A. the two switches
    ok("A1 production use is switched off in the file as shipped", C.ALLOW_PRODUCTION is False)
    r = C.run(env=env, out=out, now=NOW, sleep=nosleep)
    ok("A2 fully configured but the file's switch is off: inactive, and not one request is made", r["state"] == "inactive" and not W.hits, (r, W.hits[:3]))
    ok("A3 inactive is never worded as a good backup", "INACTIVE" in said[-1] and "No backup exists because of this run" in said[-1], said[-1])
    e2 = dict(env); del e2["ACCOUNTS_BACKUP_PASSPHRASE"]; e2["ACCOUNTS_BACKUP"] = "yes"
    r = C.run(env=e2, allow=True, out=out, now=NOW, sleep=nosleep)
    ok("A4 file switch on but not configured: inactive, names what is missing, makes no request", r["state"] == "inactive" and "ACCOUNTS_BACKUP=on" in r["why"] and "ACCOUNTS_BACKUP_PASSPHRASE" in r["why"] and not W.hits, r)
    ok("A5 the missing-settings line holds names only, never a value", TOKEN not in said[-1] and STOREKEY not in said[-1] and PASS not in said[-1])
    r = C.run(env={}, allow=True, out=out); ok("A6 no settings at all: inactive", r["state"] == "inactive")
    for bad in ("", "short", None):
        try: C.SealedBucket({}, bad); ok("A7 a missing or short recovery passphrase is refused", False, bad)
        except ValueError: ok("A7 a missing or short recovery passphrase is refused (%r)" % (bad if bad is None else len(bad)), True)

    # ---- B. the key-value adapter
    kv = C.CloudflareKV("acct1", "src", TOKEN, api=api)
    keys, cur, done = kv.list(None, 1000); n1 = len(keys)
    allk, pages, c = {}, 0, None
    while True:
        ks, c, done = kv.list(c, 1000); pages += 1
        for e in ks: allk[e["name"]] = e
        if done: break
    ok("B1 the listing is followed over every page (3,004 keys, 4 pages)", len(allk) == len(W.kv["src"]) and pages == 4 and n1 == 1000, (len(allk), pages))
    ok("B2 a key with spaces, a slash and non-ASCII reads back exactly", kv.get("char:Hero 7/ü✓") == b"100007")
    ok("B3 every byte value survives", kv.get("settings:bin") == bytes(range(256)))
    ok("B4 a missing key is None, not an error and not empty", kv.get("acct:nope") is None)
    ok("B5 expiry and metadata come back with the value", kv.get_full("earn:week") == (b"{}", int(NOW) + 40 * 86400, {"k": "v"}) and kv.get_full("watcher:w3") == (b'{"owner": "100003"}', None, {"linked": 1700000003}), kv.get_full("earn:week"))
    ok("B6 get_full matches the exact key, not a longer key that shares its start", kv.get_full("acct:10000") is None and kv.get_full("acct:100001")[0].startswith(b"{"))
    dst = C.CloudflareKV("acct1", "dst", TOKEN, api=api)
    dst.put("settings:x y/ü", bytes(range(256)), int(NOW) + 999, {"a": [1, "ü"]}); dst.put("acct:1", b"v", None, None)
    ok("B7 a write keeps value, expiry and metadata", dst.get_full("settings:x y/ü") == (bytes(range(256)), int(NOW) + 999, {"a": [1, "ü"]}) and dst.get_full("acct:1") == (b"v", None, None), dst.get_full("acct:1"))
    W.kv["dst"].clear()
    try: C.CloudflareKV("acct1", "src", "wrong-" + "x" * 30, api=api).list(None, 1000); ok("B8 a refused token raises", False)
    except RuntimeError as e: ok("B8 a refused token raises, and the error holds no token", "403" in str(e) and "wrong-" not in str(e) and TOKEN not in str(e), e)
    try: C.CloudflareKV("acct1", "", TOKEN)
    except ValueError: ok("B9 a blank namespace is refused before any request", True)
    else: ok("B9 a blank namespace is refused before any request", False)

    # ---- C. the bucket adapter
    bk = C.WorkerBucket(base, STOREKEY)
    W.store["archive/data/inbox.json"] = (b"[]", hashlib.sha1(b"[]").hexdigest())       # someone else's object under archive/
    bk.put("a/b.bin", b"\x00\x01hello"); bk.put("LATEST.json", b"{}")
    ok("C1 objects land under archive/accounts-backup/ only", sorted(k for k in W.store if "accounts-backup" in k) == ["archive/accounts-backup/LATEST.json", "archive/accounts-backup/a/b.bin"])
    ok("C2 read back exactly; a missing object is None", bk.get("a/b.bin") == b"\x00\x01hello" and bk.get("a/none") is None)
    ok("C3 the listing shows this prefix's objects and nobody else's", bk.list("") == ["LATEST.json", "a/b.bin"] and bk.list("a/") == ["a/b.bin"], bk.list(""))
    W.fail["store_list_garbage"] = 1
    try: bk.list(""); ok("C4 a listing that is not understood raises; it is never read as empty", False)
    except RuntimeError: ok("C4 a listing that is not understood raises; it is never read as empty", True)
    try: bk.delete("a/b.bin"); ok("C5 this adapter cannot delete", False)
    except RuntimeError: ok("C5 this adapter cannot delete", "archive/accounts-backup/a/b.bin" in W.store)
    try: C.WorkerBucket(base, "wrong-key").put("x", b"1"); ok("C6 a wrong store key is refused", False)
    except RuntimeError as e: ok("C6 a wrong store key is refused, and the error holds no key", "403" in str(e) and "wrong-key" not in str(e))
    try: C.WorkerBucket("http://example.com", STOREKEY); ok("C7 a plain http address is refused", False)
    except ValueError: ok("C7 a plain http address is refused", True)
    for k in [k for k in W.store if "accounts-backup" in k]: del W.store[k]

    # ---- D. sealing
    blob = C.seal(b"hello " + MARK.encode(), PASS, "n1")
    ok("D1 sealed bytes open with the passphrase", C.unseal(blob, PASS, "n1") == b"hello " + MARK.encode())
    ok("D2 the sealed bytes do not contain the content", MARK.encode() not in blob and blob.startswith(C.MAGIC))
    ok("D3 the same content sealed twice differs", C.seal(b"x", PASS, "n") != C.seal(b"x", PASS, "n"))
    def refused(fn):
        try: fn(); return False
        except B.BackupInvalid as e: return e.reason == "sealed_invalid"
    ok("D4 a wrong passphrase is refused", refused(lambda: C.unseal(blob, PASS + "x", "n1")))
    ok("D5 one changed byte is refused", refused(lambda: C.unseal(blob[:-1] + bytes([blob[-1] ^ 1]), PASS, "n1")))
    ok("D6 an object moved to another name is refused", refused(lambda: C.unseal(blob, PASS, "n2")))
    ok("D7 unsealed bytes, a cut-off object and an empty one are refused", refused(lambda: C.unseal(b"plain text", PASS, "n1")) and refused(lambda: C.unseal(blob[:30], PASS, "n1")) and refused(lambda: C.unseal(b"", PASS, "n1")))

    # ---- E. the rehearsal: export, verify, publish, then restore into a second, empty namespace
    W.hits.clear(); said.clear()
    r = C.run(env=env, allow=True, out=out, now=NOW, sleep=nosleep)
    ok("E1 the backup is published", r["state"] == "published", r)
    objs = {k: v[0] for k, v in W.store.items() if k.startswith("archive/accounts-backup/")}
    ok("E2 parts, a manifest and LATEST are in the bucket", any(k.endswith("manifest.json") for k in objs) and "archive/accounts-backup/LATEST.json" in objs and sum(1 for k in objs if "/part-" in k) == 3, sorted(objs)[:6])
    ok("E3 every stored object is sealed; none holds account content or a key name", all(v.startswith(C.MAGIC) and MARK.encode() not in v and b"acct:" not in v for v in objs.values()))
    ok("E4 only GET requests reached the source namespace", all(m == "GET" for m, p in W.hits if "/namespaces/src/" in p) and not any("/namespaces/dst/" in p for m, p in W.hits))
    want = sum(1 for k in W.kv["src"] if B.family(k)[2] in (B.DURABLE, B.UNKNOWN) and not (B.family(k)[2] == B.UNKNOWN and B.looks_sensitive(k)))
    ok("E5 it holds every durable record and the one plain unknown key", r["records"] == want == 2300 + 600 + 3 + 1, (r["records"], want))
    ok("E6 one-time codes, flags and the secret-looking unknown key were left out, and counted", sum(r["excluded"].values()) == 40 + 60 + 1 and r["excluded"].get("unknown_sensitive_name") == 1, r["excluded"])
    ok("E7 the run's output holds counts only: no key name, value, token, store key or passphrase", not any(x in " ".join(said) for x in ("acct:", MARK, TOKEN, STOREKEY, PASS, "user1")), said)
    dest = C.SealedBucket(C.WorkerBucket(base, STOREKEY), PASS)
    f = B.freshness(dest, NOW + 3600)
    ok("E8 freshness: a verified, published backup one hour old", f["ok"] and f["id"] == r["id"] and f["age_h"] == 1.0, f)
    ok("E9 freshness turns false after 30 hours; it never stays green on age alone", B.freshness(dest, NOW + 31 * 3600)["ok"] is False)
    # restore into the empty second namespace
    rep0 = B.restore(dest, r["id"], dst, now=NOW, apply=False, sleep=nosleep)
    ok("E10 a compare-only restore writes nothing", rep0["would_write"] > 0 and rep0["written"] == 0 and not W.kv["dst"], rep0["would_write"])
    rep = B.restore(dest, r["id"], dst, now=NOW, apply=True, sleep=nosleep)
    dur = lambda ns: {k: v for k, v in W.kv[ns].items() if B.family(k)[2] == B.DURABLE and k != "earn:soon"}
    ok("E11 the restored namespace equals the source for every durable record: value, expiry and metadata", dur("dst") == dur("src") and len(dur("dst")) == 2902, (len(dur("dst")), len(dur("src"))))
    ok("E12 the record about to lapse was not brought back", "earn:soon" not in W.kv["dst"] and rep["skipped_expiring"] == 1, rep["skipped_expiring"])
    ok("E13 nothing outside the durable families was written: no code, flag or unknown key", all(B.family(k)[2] == B.DURABLE for k in W.kv["dst"]) and rep["manual_count"] >= 1)
    ok("E14 accounts and scanner links agree after the restore", rep["relationships"] and rep["relationships"]["accounts"] == 2300 and rep["relationships"]["account_scanners_without_link"] == 0 and rep["relationships"]["scanner_links_without_account"] == 0, rep["relationships"])
    rep2 = B.restore(dest, r["id"], dst, now=NOW, apply=True, sleep=nosleep)
    ok("E15 running the restore again writes nothing", rep2["written"] == 0 and rep2["same"] == rep["written"], (rep2["written"], rep2["same"], rep["written"]))
    W.kv["dst"].clear()
    p1 = B.restore(dest, r["id"], dst, now=NOW, apply=True, limit=1000, sleep=nosleep); p2 = B.restore(dest, r["id"], dst, now=NOW, apply=True, sleep=nosleep)
    ok("E16 a restore cut off after 1,000 writes finishes on the next run", p1["interrupted"] and p1["written"] == 1000 and p2["written"] == 1902 and dur("dst") == dur("src"), (p1["written"], p2["written"]))

    # ---- F. when things go wrong, the last good backup stays the published one
    latest0 = W.store["archive/accounts-backup/LATEST.json"]; first_id = r["id"]
    r = C.run(env=env, allow=True, out=out, now=NOW, sleep=nosleep)
    ok("F1 a second run in the same second does not overwrite the first", r["state"] == "failed" and r["why"] == "exists" and W.store["archive/accounts-backup/LATEST.json"] == latest0, r)
    W.fail["store_put_manifest"] = 9
    r = C.run(env=env, allow=True, out=out, now=NOW + 86400, sleep=nosleep); W.fail.clear()
    ok("F2 the bucket fails while saving: failed, LATEST unchanged, and the half-saved one has no manifest", r["state"] == "failed" and W.store["archive/accounts-backup/LATEST.json"] == latest0 and not any("manifest" in k and time.strftime("%Y%m%d", time.gmtime(NOW + 86400)) in k for k in W.store), r)
    ok("F3 freshness still names the first backup", B.freshness(dest, NOW + 86400 + 60)["id"] == first_id)
    W.fail["kv_get"] = 2
    r = C.run(env=env, allow=True, out=out, now=NOW + 86400 + 1, sleep=nosleep)
    ok("F4 two rate-limited reads are retried and the backup is published", r["state"] == "published" and W.fail["kv_get"] == 0, r)
    latest1 = W.store["archive/accounts-backup/LATEST.json"]
    W.fail["kv_list"] = 99
    r = C.run(env=env, allow=True, out=out, now=NOW + 2 * 86400, sleep=nosleep); W.fail.clear()
    ok("F5 the source cannot be listed: failed, LATEST unchanged", r["state"] == "failed" and r["why"] == "list" and W.store["archive/accounts-backup/LATEST.json"] == latest1, r)
    r = C.run(env=dict(env, ACCOUNTS_BACKUP_KV_TOKEN="revoked-" + "z" * 30), allow=True, out=out, now=NOW + 2 * 86400 + 5, sleep=nosleep)
    ok("F6 a revoked token: failed, LATEST unchanged, nothing new saved", r["state"] == "failed" and W.store["archive/accounts-backup/LATEST.json"] == latest1, r)
    keep = dict(W.kv["src"])
    for k in [k for k in W.kv["src"] if k.startswith("acct:")][200:]: del W.kv["src"][k]
    r = C.run(env=env, allow=True, out=out, now=NOW + 3 * 86400, sleep=nosleep)
    ok("F7 nine in ten accounts gone since yesterday: the export is kept but held, and LATEST stays on the last normal one", r["state"] == "held" and r["suspicious"] and W.store["archive/accounts-backup/LATEST.json"] == latest1, r)
    ok("F8 the held run says so in words", "HELD" in said[-1] and "Held for a person" in said[-1], said[-1])
    W.kv["src"].clear(); W.kv["src"].update(keep)
    n_objs = len(W.store); W.hits.clear()
    r = C.run(env=dict(env, ACCOUNTS_BACKUP_PASSPHRASE=PASS + " changed"), allow=True, out=out, now=NOW + 4 * 86400, sleep=nosleep)
    ok("F9 a changed passphrase stops the run: no second chain, LATEST unchanged, nothing written, the accounts store not even read",
       r["state"] == "failed" and r["why"] == "latest_unreadable" and W.store["archive/accounts-backup/LATEST.json"] == latest1 and len(W.store) == n_objs and not any("/namespaces/" in p for m, p in W.hits), r)
    good = W.store["archive/accounts-backup/LATEST.json"]; W.store["archive/accounts-backup/LATEST.json"] = (good[0][:-3] + b"abc", good[1])
    r = C.run(env=env, allow=True, out=out, now=NOW + 5 * 86400, sleep=nosleep)
    ok("F10 a damaged pointer stops the run the same way; it is not treated as a first backup", r["state"] == "failed" and r["why"] == "latest_unreadable" and len(W.store) == n_objs, r)
    W.store["archive/accounts-backup/LATEST.json"] = good

    # ---- G. recovery with the primary account gone: only the objects and the passphrase
    copy = {k[len("archive/accounts-backup/"):]: v[0] for k, v in W.store.items() if k.startswith("archive/accounts-backup/")}
    class Dict:
        def __init__(s, d): s.d = d
        def get(s, n): return s.d.get(n)
        def put(s, n, b): s.d[n] = b
        def list(s, p=""): return sorted(k for k in s.d if k.startswith(p))
        def delete(s, n): s.d.pop(n, None)
    off = C.SealedBucket(Dict(dict(copy)), PASS); man = B.latest(off)
    ok("G1 a plain copy of the objects plus the passphrase is enough: no Cloudflare, no GitHub", man and B.load_verified(off, man["id"])[0]["records"] == 2903, man and man["id"])
    class Mem:
        def __init__(s): s.d = {}
        def get(s, k): v = s.d.get(k); return None if v is None else v[0]
        def get_full(s, k): return s.d.get(k)
        def put(s, k, v, e, m): s.d[k] = (v, e, m)
        def list(s, c, l): return [{"name": k, "expiration": v[1], "metadata": v[2]} for k, v in sorted(s.d.items())], None, True
    mem = Mem(); B.restore(off, man["id"], mem, now=NOW + 86400, apply=True, sleep=nosleep)
    ok("G2 and it restores to any store at all", {k: v for k, v in mem.d.items()} == dur("src"), len(mem.d))
    try: B.latest(C.SealedBucket(Dict(dict(copy)), "a different passphrase entirely")); bad = False
    except B.BackupInvalid: bad = True
    ok("G3 without the passphrase the copy is unreadable", bad or B.latest(C.SealedBucket(Dict(dict(copy)), "a different passphrase entirely")) is None)
    sw = dict(copy); a, b = [k for k in sorted(sw) if "/part-00001" in k][:2] if sum("/part-00001" in k for k in sw) > 1 else (None, None)
    if a: sw[a], sw[b] = sw[b], sw[a]
    try: B.load_verified(C.SealedBucket(Dict(sw), PASS), a.split("/")[1]); swapped_ok = False
    except B.BackupInvalid: swapped_ok = True
    ok("G4 a part swapped in from another day's backup is refused", bool(a) and swapped_ok)

    # ---- H. the job file
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
    wf = open(os.path.join(root, ".github", "workflows", "accounts-backup.yml"), encoding="utf-8").read()
    ok("H1 the job takes every setting from secrets or a variable, and names no address or id", "secrets.ACCOUNTS_BACKUP_KV_TOKEN" in wf and "secrets.ACCOUNTS_BACKUP_PASSPHRASE" in wf and "vars.ACCOUNTS_BACKUP" in wf and not re.search(r"[0-9a-f]{32}", wf))
    ok("H2 one run at a time, never cancelled half way, with a time limit", "group: accounts-backup" in wf and "cancel-in-progress: false" in wf and "timeout-minutes: 30" in wf)
    ok("H3 the public status holds a state and times only", "accounts-backup-status.json" in wf and "records" not in wf.split("Public status record")[1] and '"inactive"' in wf)
    import subprocess
    r = subprocess.run([sys.executable, os.path.join(root, "tools", "kvbackup_cf.py"), "backup"], capture_output=True, text=True,
                       env={"PATH": os.environ.get("PATH", ""), "ACCOUNTS_BACKUP": "on", "ACCOUNTS_BACKUP_CF_ACCOUNT": "a", "ACCOUNTS_BACKUP_NAMESPACE": "n", "ACCOUNTS_BACKUP_KV_TOKEN": "t" * 40,
                            "INBOX_PULL_KEY": "k" * 30, "ACCOUNTS_BACKUP_PASSPHRASE": "p" * 30, "ACCOUNTS_BACKUP_API": api, "ACCOUNTS_BACKUP_STORE": base})
    ok("H4 from the command line, fully configured, the shipped file still does nothing and exits 0", r.returncode == 0 and "INACTIVE" in r.stdout and "t" * 40 not in r.stdout + r.stderr, r.stdout + r.stderr)

    srv.shutdown()
    print("\n".join(LOG)); fails = [l for l in LOG if l.startswith("FAIL")]
    print(f"\n{len(LOG) - len(fails)} passed, {len(fails)} failed"); sys.exit(1 if fails else 0)

if __name__ == "__main__":
    main()
