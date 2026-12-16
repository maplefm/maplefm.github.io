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
        # Stage 6: the stand-in follows the PROPOSED /store route (worker change prepared, not deployed): every object
        # has a tag that changes on each write, a write may carry If-Match or If-None-Match: *, and the answer says so
        # with X-Store-Conditional: 1. conditional=False plays TODAY's deployed route, which knows none of that.
        self.conditional, self.tags, self.at, self.seq = True, {}, {}, 0
    def put_obj(self, key, body, sha):
        self.seq += 1; self.store[key] = (body, sha); self.tags[key] = '"e%d"' % self.seq; self.at[key] = "2026-12-14T10:%02d:%02d.%03dZ" % (self.seq // 60000 % 60, self.seq // 1000 % 60, self.seq % 1000)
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
        m = re.match(r"^/client/v4/accounts/acct1/storage/kv/namespaces/(src|dst|other|dr|dr2|k1|k2)/(keys|values/(.+))$", u.path)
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
            CH = {"X-Store-Conditional": "1"} if W.conditional else {}
            if auth != "Bearer " + STOREKEY: return self._send(403, {"error": "no"}, extra=CH)
            if u.path == "/store":
                if W.boom("store_list_garbage"): return self._send(200, {"n": 0})
                if W.boom("store_list_down"): return self._send(503, {"error": "unavailable"})
                pre = (q.get("prefix") or ["archive/"])[0]
                return self._send(200, {"n": 0, "files": {k: {"sha1": v[1], "size": len(v[0]), "at": W.at.get(k)} for k, v in W.store.items() if k.startswith(pre)}}, extra=CH)
            key = urllib.parse.unquote(u.path[7:])
            if not STORE_KEY.match(key) or ".." in key or "//" in key: return self._send(400, {"error": "bad key"})
            if self.command == "GET" and (W.boom("store_get_denied") or (key.endswith("manifest.json") and W.boom("store_get_manifest_denied"))): return self._send(403, {"error": "denied"})
            if self.command == "GET":
                if key not in W.store: return self._send(404, {"error": "not found"}, extra=CH)
                return self._send(200, W.store[key][0], "application/octet-stream", extra=dict(CH, **({"ETag": W.tags[key]} if W.conditional else {})))
            if self.command == "PUT":
                if W.boom("store_put") or (key.endswith("manifest.json") and W.boom("store_put_manifest")) or (key.endswith("LATEST.json") and W.boom("store_put_latest")): return self._send(500, {"error": "boom"}, extra=CH)
                sha = self.headers.get("X-Sha1", "")
                if hashlib.sha1(body).hexdigest() != sha: return self._send(400, {"error": "sha1 mismatch"}, extra=CH)
                if W.conditional:
                    im, inm = self.headers.get("If-Match"), self.headers.get("If-None-Match")
                    if inm is not None and inm != "*": return self._send(400, {"error": "only If-None-Match: * is supported"}, extra=CH)
                    if (inm == "*" and key in W.store) or (im is not None and W.tags.get(key) != im): return self._send(412, {"error": "precondition"}, extra=CH)
                W.put_obj(key, body, sha)
                if key.endswith("LATEST.json") and W.boom("store_put_latest_lost"): return self._send(504, {"error": "the write happened and the answer was lost"}, extra=CH)
                return self._send(200, {"ok": True}, extra=CH)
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
    wb = C.WorkerBucket(base, STOREKEY)
    r = C.run(env=env, allow=True, out=out, now=NOW - 120, sleep=nosleep, baseline=None)
    ok("E0 a destination nobody provisioned: the run fails, reads nothing from the accounts store and writes nothing", r["state"] == "failed" and r["why"] == "not_provisioned" and not any("/namespaces/src/" in p for m, p in W.hits) and not any("accounts-backup" in k for k in W.store), r)
    ok("E0b provisioning refuses unless told in so many words that the destination is new", C.provision(env=env, bucket=wb, now=NOW - 90, out=out)["state"] == "refused" and not any("accounts-backup" in k for k in W.store))
    pv = C.provision(env=env, bucket=wb, now=NOW - 60, confirm_new=True, out=out)
    ok("E0c provisioned: one sealed marker, and doing it again changes nothing", pv["state"] == "provisioned" and C.provision(env=env, bucket=wb, now=NOW - 50, confirm_new=True, out=out)["state"] == "already" and sum(1 for k in W.store if "accounts-backup" in k and "/selftest/" not in k) == 1)
    ok("E0d the store self-test left one scratch object, holding a fixed word and nothing else", [W.store[k][0] for k in W.store if "accounts-backup/selftest/" in k] == [b"probe"], [k for k in W.store if "selftest" in k])
    W.hits.clear()
    r = C.run(env=env, allow=True, out=out, now=NOW, sleep=nosleep, baseline=None)
    ok("E1 the first export, with no approved baseline, is a DISCOVERY export: saved, read back, and not a recovery point", r["state"] == "discovery" and r["recovery_point"] is None and "NOT a recovery point" in said[-1] and "archive/accounts-backup/LATEST.json" not in W.store, r)
    dest0 = C.SealedBucket(wb, PASS)
    f0 = B.freshness(dest0, NOW + 60, production=True)
    ok("E1b monitoring agrees: there is no recovery point, so nothing is healthy", f0["ok"] is False, f0)
    ok("E1b2 its own manifest says what it is, so it cannot be mistaken for an accepted backup later", any("discovery export, not a recovery point" in x for x in B.load_verified(dest0, r["id"])[0]["suspicious"]))
    pts = C.points(dest0, NOW + 60)
    ok("E1b3 attempted and complete name the discovery export; verified names nothing", pts == {"attempted": r["id"], "complete": r["id"], "verified": None}, pts)
    prop = C.propose(B.load_verified(dest0, r["id"])[0])
    ok("E1c the proposed baseline holds counts and one-way marks only, and counts for nothing until approved", prop["approved"] == "" and prop["version"] == 1 and C.baseline_shape(prop) is not None and B.coverage(B.load_verified(dest0, r["id"])[0], C._core(prop))[0] == "incomplete"
       and "src" not in json.dumps(prop) and env["ACCOUNTS_BACKUP_CF_ACCOUNT"] not in json.dumps(prop) and re.fullmatch(r"[0-9a-f]{16}", prop["source"]["namespace"]), prop)
    BL = dict(prop, approved="2026-12-15, the owner (synthetic rehearsal)")
    cv = B.coverage(B.load_verified(dest0, r["id"])[0], C._core(BL))
    ok("E1d once a person approves it, the only thing left between this backup and verified is the two unclassified keys", cv[0] == "incomplete" and len(cv[1]) == 1 and "nobody has classified" in cv[1][0], cv)
    objs = {k: v[0] for k, v in W.store.items() if k.startswith("archive/accounts-backup/") and "/selftest/" not in k}
    ok("E2 parts, a manifest and the marker are in the bucket, and no pointer", any(k.endswith("manifest.json") for k in objs) and "archive/accounts-backup/DESTINATION.json" in objs and "archive/accounts-backup/LATEST.json" not in objs and sum(1 for k in objs if "/part-" in k) == 3, sorted(objs)[:6])
    ok("E3 every stored object is sealed; none holds account content or a key name", all(v.startswith(C.MAGIC) and MARK.encode() not in v and b"acct:" not in v for v in objs.values()))
    ok("E4 only GET requests reached the source namespace", all(m == "GET" for m, p in W.hits if "/namespaces/src/" in p) and not any("/namespaces/dst/" in p for m, p in W.hits))
    want = sum(1 for k in W.kv["src"] if B.family(k)[2] == B.DURABLE)
    ok("E5 it holds every durable record and nothing else", r["records"] == want == 2300 + 600 + 3, (r["records"], want))
    ok("E6 one-time codes, flags and both unclassified keys were left out, and counted", sum(r["excluded"].values()) == 40 + 60 + 2 and r["excluded"].get("unknown_sensitive_name") == 1 and r["excluded"].get("unknown") == 1 and r["unknown_keys"] == 2, r["excluded"])
    unk = [k for k in W.kv["src"] if B.family(k)[2] == B.UNKNOWN]
    ok("E6b no unclassified key's value was ever requested from the store", len(unk) == 2 and not any(urllib.parse.quote(k, safe="") in p and "/values/" in p for k in unk for m, p in W.hits), unk and [p for m, p in W.hits if "/values/" in p][:1])
    ok("E6c the run says how many keys it did not copy", "2 keys in families nobody has classified were not copied" in said[-1], said[-1])
    ok("E7 the run's output holds counts only: no key name, value, token, store key or passphrase", not any(x in " ".join(said) for x in ("acct:", MARK, TOKEN, STOREKEY, PASS, "user1")), said)
    dest = C.SealedBucket(wb, PASS)
    rh = C.run(env=env, allow=True, out=out, now=NOW + 20, sleep=nosleep, baseline=BL)
    ok("E8 with the baseline approved but two keys still unclassified: held, and still no recovery point", rh["state"] == "held" and rh["recovery_point"] is None and any("nobody has classified" in x for x in rh["suspicious"]), rh)
    for k in unk: W.kv["src"].pop(k)            # a person has dealt with them: the store now holds classified families only
    r = C.run(env=env, allow=True, out=out, now=NOW + 40, sleep=nosleep, baseline=BL)
    f = B.freshness(dest, NOW + 40 + 3600, production=True, baseline=C._core(BL))
    ok("E8b classified and approved: PUBLISHED, the first recovery point, and the accepted baseline is recorded in the destination", r["state"] == "published" and r["recovery_point"] == r["id"] and f["ok"] and f["id"] == r["id"] and f["age_h"] == 1.0
       and sum(1 for k in W.store if "/baselines/v000001-" in k) == 1 and C.destination(wb, dest, C.source_of(env))["state"] == "established", (r, f))
    ok("E8c the three points now differ on purpose", C.points(dest, NOW + 100) == {"attempted": r["id"], "complete": r["id"], "verified": r["id"]})
    ok("E9 freshness turns false after 30 hours; it never stays green on age alone", B.freshness(dest, NOW + 40 + 31 * 3600, production=True, baseline=C._core(BL))["fresh"] is False)
    # restore into the empty second namespace
    rep0 = B.restore(dest, r["id"], dst, now=NOW, apply=False, sleep=nosleep)
    ok("E10 a compare-only restore writes nothing", rep0["would_write"] > 0 and rep0["written"] == 0 and not W.kv["dst"], rep0["would_write"])
    rep = B.restore(dest, r["id"], dst, now=NOW, apply=True, sleep=nosleep)
    dur = lambda ns: {k: v for k, v in W.kv[ns].items() if B.family(k)[2] == B.DURABLE and k != "earn:soon"}
    ok("E11 the restored namespace equals the source for every durable record: value, expiry and metadata", dur("dst") == dur("src") and len(dur("dst")) == 2902, (len(dur("dst")), len(dur("src"))))
    ok("E12 the record about to lapse was not brought back", "earn:soon" not in W.kv["dst"] and rep["skipped_expiring"] == 1, rep["skipped_expiring"])
    ok("E13 nothing outside the durable families was written: no code, flag or unknown key", all(B.family(k)[2] == B.DURABLE for k in W.kv["dst"]))
    ok("E14 accounts and scanner links agree after the restore", rep["relationships"] and rep["relationships"]["accounts"] == 2300 and rep["relationships"]["account_scanners_without_link"] == 0 and rep["relationships"]["scanner_links_without_account"] == 0, rep["relationships"])
    rep2 = B.restore(dest, r["id"], dst, now=NOW, apply=True, sleep=nosleep)
    ok("E15 running the restore again writes nothing", rep2["written"] == 0 and rep2["same"] == rep["written"], (rep2["written"], rep2["same"], rep["written"]))
    W.kv["dst"].clear()
    p1 = B.restore(dest, r["id"], dst, now=NOW, apply=True, limit=1000, sleep=nosleep); p2 = B.restore(dest, r["id"], dst, now=NOW, apply=True, sleep=nosleep)
    ok("E16 a restore cut off after 1,000 writes finishes on the next run", p1["interrupted"] and p1["written"] == 1000 and p2["written"] == 1902 and dur("dst") == dur("src"), (p1["written"], p2["written"]))

    # ---- F. when things go wrong, the last good backup stays the published one
    latest0 = W.store["archive/accounts-backup/LATEST.json"]; first_id = r["id"]
    r = C.run(env=env, allow=True, out=out, now=NOW + 40, sleep=nosleep, baseline=BL)
    # Stage 6: every run has its own folder, so two in one second cannot write into each other. Run one after the
    # other, as here, the second simply publishes on top of the first; run at once, the store lets one of them publish
    # (tests/kvbackup_race.py).
    ok("F1 a second run in the same second gets its own folder: the first backup's objects are untouched and still verify",
       r["state"] == "published" and r["id"] != first_id and r["id"][:16] == first_id[:16] and B.load_verified(dest, first_id, NOW + 50)[0]["id"] == first_id and W.store["archive/accounts-backup/LATEST.json"] != latest0, r)
    latest0 = W.store["archive/accounts-backup/LATEST.json"]; first_id = r["id"]
    W.fail["store_put_manifest"] = 9
    r = C.run(env=env, allow=True, out=out, now=NOW + 86400, sleep=nosleep, baseline=BL); W.fail.clear()
    ok("F2 the bucket fails while saving: failed, LATEST unchanged, and the half-saved one has no manifest", r["state"] == "failed" and W.store["archive/accounts-backup/LATEST.json"] == latest0 and not any("manifest" in k and time.strftime("%Y%m%d", time.gmtime(NOW + 86400)) in k for k in W.store), r)
    ok("F3 freshness still names the first backup", B.freshness(dest, NOW + 86400 + 60)["id"] == first_id)
    W.fail["kv_get"] = 2
    r = C.run(env=env, allow=True, out=out, now=NOW + 86400 + 1, sleep=nosleep, baseline=BL)
    ok("F4 two rate-limited reads are retried and the backup is published, verified against the approved baseline", r["state"] == "published" and r["baseline"] == "accepted" and r["recovery_point"] == r["id"] and W.fail["kv_get"] == 0, r)
    latest1 = W.store["archive/accounts-backup/LATEST.json"]
    W.fail["kv_list"] = 99
    r = C.run(env=env, allow=True, out=out, now=NOW + 2 * 86400, sleep=nosleep, baseline=BL); W.fail.clear()
    ok("F5 the source cannot be listed: failed, LATEST unchanged", r["state"] == "failed" and r["why"] == "list" and W.store["archive/accounts-backup/LATEST.json"] == latest1, r)
    r = C.run(env=dict(env, ACCOUNTS_BACKUP_KV_TOKEN="revoked-" + "z" * 30), allow=True, out=out, now=NOW + 2 * 86400 + 5, sleep=nosleep, baseline=BL)
    ok("F6 a revoked token: failed, LATEST unchanged, nothing new saved", r["state"] == "failed" and W.store["archive/accounts-backup/LATEST.json"] == latest1, r)
    keep = dict(W.kv["src"])
    for k in [k for k in W.kv["src"] if k.startswith("acct:")][200:]: del W.kv["src"][k]
    r = C.run(env=env, allow=True, out=out, now=NOW + 3 * 86400, sleep=nosleep, baseline=BL)
    ok("F7 nine in ten accounts gone since yesterday: the export is kept but held, and LATEST stays on the last normal one", r["state"] == "held" and r["suspicious"] and W.store["archive/accounts-backup/LATEST.json"] == latest1, r)
    ok("F8 the held run says so in words", "HELD" in said[-1] and "Not accepted, and the recovery point is still" in said[-1], said[-1])
    W.kv["src"].clear(); W.kv["src"].update(keep)
    n_objs = len(W.store); W.hits.clear()
    r = C.run(env=dict(env, ACCOUNTS_BACKUP_PASSPHRASE=PASS + " changed"), allow=True, out=out, now=NOW + 4 * 86400, sleep=nosleep, baseline=BL)
    ok("F9 a changed passphrase stops the run: no second chain, LATEST unchanged, nothing written, the accounts store not even read",
       r["state"] == "failed" and r["why"] == "marker_does_not_open" and W.store["archive/accounts-backup/LATEST.json"] == latest1 and len(W.store) == n_objs and not any("/namespaces/" in p for m, p in W.hits), r)
    good = W.store["archive/accounts-backup/LATEST.json"]; W.store["archive/accounts-backup/LATEST.json"] = (good[0][:-3] + b"abc", good[1])
    r = C.run(env=env, allow=True, out=out, now=NOW + 5 * 86400, sleep=nosleep, baseline=BL)
    ok("F10 a damaged pointer stops the run the same way; it is not treated as a first backup", r["state"] == "failed" and r["why"] == "pointer_does_not_verify" and len(W.store) == n_objs, r)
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
    ok("G1 a plain copy of the objects plus the passphrase is enough: no Cloudflare, no GitHub", man and B.load_verified(off, man["id"])[0]["records"] == 2902, man and man["id"])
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

    # ---- I. Stage 4: the wrong store, an empty store, and a store under its approved baseline
    def fresh_world():
        for k in [k for k in W.store if "accounts-backup" in k]: del W.store[k]
    saved_store = {k: v for k, v in W.store.items() if "accounts-backup" in k}
    fresh_world(); keep = dict(W.kv["src"]); W.kv["src"].clear()
    C.provision(env=env, bucket=wb, now=NOW + 10 * 86400 - 60, confirm_new=True, out=out)
    r = C.run(env=env, allow=True, out=out, now=NOW + 10 * 86400, sleep=nosleep, baseline=None)
    ok("I1 the very first run finds the store empty: not a recovery point, and it says the store read back empty", r["state"] == "discovery" and r["recovery_point"] is None and "archive/accounts-backup/LATEST.json" not in W.store and any("no durable records" in x for x in r["suspicious"]), r)
    ok("I2 so monitoring has no published backup to call healthy", B.freshness(C.SealedBucket(C.WorkerBucket(base, STOREKEY), PASS), NOW + 10 * 86400 + 60, production=True)["ok"] is False)
    for k in ("wrongcnt:2026-12-14:1", "code:1"): W.kv["src"][k] = (b"1", NOW + 99 * 86400, None)
    r = C.run(env=env, allow=True, out=out, now=NOW + 10 * 86400 + 5, sleep=nosleep, baseline=None)
    ok("I3 a store holding only temporary records: the same, nothing accepted", r["state"] == "discovery" and r["records"] == 0 and "archive/accounts-backup/LATEST.json" not in W.store, r)
    W.kv["src"].clear(); W.kv["src"].update(keep); fresh_world(); W.store.update(saved_store)
    latestI = W.store["archive/accounts-backup/LATEST.json"]
    W.kv["other"] = dict(keep)                                  # another namespace with the very same contents
    r = C.run(env=dict(env, ACCOUNTS_BACKUP_NAMESPACE="other"), allow=True, out=out, now=NOW + 11 * 86400, sleep=nosleep, baseline=BL)
    ok("I4 the settings point at another namespace with identical contents: the run stops before reading it, and the recovery point is unchanged", r["state"] == "failed" and r["why"] == "destination_is_for_another_store" and W.store["archive/accounts-backup/LATEST.json"] == latestI, r)
    for k in [k for k in W.kv["src"] if k.startswith("watcher:")]: del W.kv["src"][k]
    r = C.run(env=env, allow=True, out=out, now=NOW + 12 * 86400, sleep=nosleep, baseline=BL)
    ok("I5 every scanner link gone: HELD, and LATEST stays on the last verified backup", r["state"] == "held" and any("watcher:" in x for x in r["suspicious"]) and W.store["archive/accounts-backup/LATEST.json"] == latestI, r)
    W.kv["src"].clear(); W.kv["src"].update(keep)
    r = C.run(env=env, allow=True, out=out, now=NOW + 13 * 86400, sleep=nosleep, baseline=dict(BL, min_records=999999, version=2))
    ok("I6 a store under a newly approved minimum: HELD, and that baseline is not recorded as accepted", r["state"] == "held" and any("approved minimum" in x for x in r["suspicious"]) and W.store["archive/accounts-backup/LATEST.json"] == latestI and not any("/baselines/v000002" in k for k in W.store), r)
    ok("I7 the mark for a store is stable, differs between stores, and does not contain the id", C.fingerprint("namespace", "src") == C.fingerprint("namespace", "src") != C.fingerprint("namespace", "other") and "src" not in C.fingerprint("namespace", "src") and C.fingerprint("account", "src") != C.fingerprint("namespace", "src"))
    ok("I8 the shipped repository has no baseline file, so a real first run could only ever be unverified", C.load_baseline() is None and not os.path.exists(C.BASELINE))

    # ---- J. Stage 4: one disaster recovery exercise, start to finish, on made-up data
    destJ = C.SealedBucket(C.WorkerBucket(base, STOREKEY), PASS)
    r = C.run(env=env, allow=True, out=out, now=NOW + 14 * 86400, sleep=nosleep, baseline=BL)
    ok("J1 a normal night: published and verified", r["state"] == "published", r); good_id = r["id"]
    one = sorted(k for k in W.kv["src"] if k.startswith("acct:"))[0]; was = W.kv["src"][one]
    W.kv["src"][one] = (b'{"id":"x","name":"changed after the good backup","watchers":[]}', was[1], was[2])
    r2 = C.run(env=env, allow=True, out=out, now=NOW + 15 * 86400, sleep=nosleep, baseline=BL); last_id = r2["id"]
    ok("J2 the next night: published and verified, a newer backup", r2["state"] == "published" and last_id != good_id, r2)
    # (a) the newest export is damaged in storage
    pk = sorted(k for k in W.store if last_id in k and "/part-" in k)[0]; orig = W.store[pk]
    W.store[pk] = (orig[0][:200] + bytes([orig[0][200] ^ 1]) + orig[0][201:], orig[1])
    fJ = B.freshness(destJ, NOW + 15 * 86400 + 60, production=True, baseline=BL)
    ok("J3 the newest export is damaged: monitoring says the published backup does not verify", fJ["ok"] is False and fJ["integrity"] is False and "does not verify" in fJ["why"], fJ)
    W.kv["dr"] = {}; dr = C.CloudflareKV("acct1", "dr", TOKEN, api=api)
    def tryrestore(d, bid, **kw):
        try: return B.restore(d, bid, dr, now=NOW + 15 * 86400 + 120, apply=True, sleep=nosleep, **kw), ""
        except B.BackupInvalid as e: return None, e.reason
    rep, why = tryrestore(destJ, last_id)
    ok("J4 restoring the damaged one is refused with zero writes", rep is None and why == "sealed_invalid" and not W.kv["dr"], why)
    # (b) the wrong passphrase
    rep, why = tryrestore(C.SealedBucket(C.WorkerBucket(base, STOREKEY), PASS[:-1] + "?"), good_id)
    ok("J5 a passphrase one character off is refused with zero writes; it cannot open or overwrite anything", rep is None and why == "sealed_invalid" and not W.kv["dr"], why)
    # (c) fall back to the previous verified copy, cut off part way, then resume
    rep, why = tryrestore(destJ, good_id, limit=700)
    ok("J6 the previous verified backup restores; cut off after 700 writes it says so", rep and rep["interrupted"] and rep["written"] == 700 and len(W.kv["dr"]) == 700, (why, rep and rep["written"]))
    rep, why = tryrestore(destJ, good_id)
    durJ = lambda ns: {k: v for k, v in W.kv[ns].items() if B.family(k)[2] == B.DURABLE and k != "earn:soon"}
    ok("J7 run again, it finishes: every durable record of that night is back", rep and not rep["interrupted"] and rep["written"] == len(durJ("dr")) - 700 and set(durJ("dr")) == set(durJ("src")), rep and rep["written"])
    ok("J8 the account changed after that night comes back as it was that night, which is what a day-old copy can do", W.kv["dr"][one] == was and W.kv["src"][one] != was)
    ok("J9 accounts and scanner links agree in the recovered store", rep["relationships"]["account_scanners_without_link"] == 0 and rep["relationships"]["scanner_links_without_account"] == 0, rep["relationships"])
    # (d) the newest backup is gone altogether, pointer and all, and so is the primary account: only a copy of the objects is left
    copyJ = {k[len("archive/accounts-backup/"):]: v[0] for k, v in W.store.items() if k.startswith("archive/accounts-backup/") and last_id not in k and not k.endswith("LATEST.json")}
    class DictJ:
        def __init__(s, d): s.d = d
        def get(s, n): return s.d.get(n)
        def put(s, n, b): s.d[n] = b
        def list(s, p=""): return sorted(k for k in s.d if k.startswith(p))
        def delete(s, n): s.d.pop(n, None)
    offJ = C.SealedBucket(DictJ(copyJ), PASS)
    ids = sorted({k.split("/")[1] for k in copyJ if k.startswith("backups/") and k.endswith("manifest.json")})
    ok("J10 with the pointer and the newest backup lost, the remaining manifests still list themselves by date", good_id in ids and last_id not in ids and B.latest(offJ) is None, ids[-2:])
    W.kv["dr2"] = {}; dr2 = C.CloudflareKV("acct1", "dr2", TOKEN, api=api)
    repJ = B.restore(offJ, ids[-1], dr2, now=NOW + 16 * 86400, apply=True, sleep=nosleep)
    ok("J11 the newest surviving one verifies and restores from the offline copy alone", repJ["written"] > 2000 and set(durJ("dr2")) == set(durJ("src")), repJ["written"])
    # (e) the next scheduled run after all this must not quietly start over
    W.store[pk] = orig
    del W.store["archive/accounts-backup/LATEST.json"]
    W.hits.clear(); nJ = len(W.store)
    r = C.run(env=env, allow=True, out=out, now=NOW + 17 * 86400, sleep=nosleep, baseline=BL)
    ok("J12 with the pointer missing the next run does NOT start over: it stops, reads nothing from the accounts store, writes nothing", r["state"] == "failed" and r["why"] == "pointer_missing" and len(W.store) == nJ and not any("/namespaces/src/" in p for m, p in W.hits), r)
    ok("J13 repairing the pointer is refused without an explicit yes, and refused with a baseline this destination never accepted", C.repair_pointer(env=env, bucket=wb, baseline=BL, now=NOW + 17 * 86400 + 5, out=out)["why"] == "not_confirmed"
       and C.repair_pointer(env=env, bucket=wb, baseline=dict(BL, version=9), now=NOW + 17 * 86400 + 5, confirm=True, out=out).get("why") == "baseline_not_accepted" and "archive/accounts-backup/LATEST.json" not in W.store)
    rr = C.repair_pointer(env=env, bucket=wb, baseline=BL, now=NOW + 17 * 86400 + 10, confirm=True, out=out)
    ok("J14 a person repairs it: the pointer returns to the newest backup that verifies against the approved baseline", rr["state"] == "repaired" and rr["id"] == last_id and C.points(destJ, NOW + 17 * 86400 + 20)["verified"] == last_id, rr)
    r = C.run(env=env, allow=True, out=out, now=NOW + 18 * 86400, sleep=nosleep, baseline=BL)
    ok("J15 and the next scheduled run publishes on top of it, naming it as the one before", r["state"] == "published" and B.load_verified(destJ, r["id"])[0]["previous"] == last_id, r)

    # ---- K. Stage 5, reviewer finding 1: an export that is not verified never becomes the recovery point
    import importlib.util
    spec = importlib.util.spec_from_file_location("libtests", os.path.join(os.path.dirname(os.path.abspath(__file__)), "kvbackup.py")); T = importlib.util.module_from_spec(spec); spec.loader.exec_module(T)
    PRE = "archive/accounts-backup/"
    def small():
        W.kv["k1"] = {k: (v[0], v[1], v[2]) for k, v in T.synth(20).d.items()}
        for k in [k for k in W.store if k.startswith(PRE)]: del W.store[k]
    envk = dict(env, ACCOUNTS_BACKUP_NAMESPACE="k1")
    def go(t, baseline, e=None): return C.run(env=e or envk, allow=True, out=out, now=t, sleep=nosleep, baseline=baseline)
    def established(t0):
        """A provisioned destination with one verified recovery point under an approved baseline (the reviewer's start)."""
        small(); C.provision(env=envk, bucket=wb, now=t0 - 60, confirm_new=True, out=out)
        bl = {"source": C.source_of(envk), "min_records": 14, "families": {"acct:": 6}, "approved": "2026-12-15, synthetic", "version": 1}
        r = go(t0, bl); return bl, r
    destk = C.SealedBucket(wb, PASS)
    ptr = lambda: W.store.get(PRE + "LATEST.json")
    T0 = NOW + 40 * 86400
    bl, r = established(T0)
    ok("K1 the reviewer's start: 20 records, 14 durable, baseline minimum 14 and 6 accounts: published and verified", r["state"] == "published" and r["records"] == 14 and r["recovery_point"] == r["id"], r)
    good_id, good_ptr = r["id"], ptr()
    W.kv["k1"]["zzznew:1"] = (b"an unclassified family", None, None)
    r = go(T0 + 86400, None)
    ok("K2 REVIEWER 1: an unclassified family appears and the baseline is missing: HELD, and the recovery point is byte for byte the verified one", r["state"] == "held" and r["recovery_point"] == good_id and ptr() == good_ptr and any("approved baseline is missing" in x for x in r["suspicious"]), r)
    ok("K3 it is not reported as discovery: an established destination never goes back to its first-run behaviour", r["state"] != "discovery" and r.get("destination") == "established", r)
    pk_ = C.points(destk, T0 + 86400 + 5)
    ok("K4 the newest attempt and the recovery point are told apart", pk_["attempted"] == r["id"] and pk_["complete"] == r["id"] and pk_["verified"] == good_id, pk_)
    f = B.freshness(destk, T0 + 86400 + 60, production=True, baseline=C._core(bl))
    ok("K5 monitoring reports the age of the recovery point, 24 hours, not of the newest attempt", f["id"] == good_id and f["age_h"] == 24.0, f)
    del W.kv["k1"]["zzznew:1"]
    step = [T0 + 2 * 86400]
    def failing(name, baseline, want, e=None):
        step[0] += 600; r = go(step[0], baseline, e)
        ok(f"K: {name}: not accepted, recovery point unchanged", r["state"] in ("held", "failed") and ptr() == good_ptr and (want in json.dumps(r)), r)
    failing("baseline missing after prior approval", None, "approved baseline is missing")
    failing("corrupted baseline (not an object)", ["not", "a", "baseline"], "not valid")
    failing("corrupted baseline (text)", "{broken", "not valid")
    failing("empty baseline", {}, "not valid")
    failing("baseline with no approval line", dict(bl, approved=""), "not been approved")
    failing("incorrect baseline source", dict(bl, source={"account": "0" * 16, "namespace": "1" * 16}, version=2), "source")
    failing("incorrect family inventory (a family that does not exist)", dict(bl, families={"acct:": 6, "zzz:": 1}, version=2), "")
    failing("incorrect family inventory (more accounts than there are)", dict(bl, families={"acct:": 999}, version=2), "approved minim")
    failing("baseline changed without a new version", dict(bl, min_records=1), "without a new version")
    W.kv["k1"]["zzznew:2"] = (b"x", None, None)
    failing("previously unseen unknown family, baseline present", bl, "nobody has classified")
    del W.kv["k1"]["zzznew:2"]
    ok("K: none of those recorded a baseline as accepted", sum(1 for k in W.store if k.startswith(PRE + "baselines/")) == 1)
    # the baseline file itself: absent, unreadable, at a path that is not there
    import tempfile
    td = tempfile.mkdtemp(); bad = os.path.join(td, "bad.json"); open(bad, "w").write("{not json")
    ok("K: a baseline file that is absent, unreadable or at an unavailable path is told apart and none is a baseline", C.load_baseline_file(os.path.join(td, "nope.json")) == (None, "absent") and C.load_baseline_file(bad) == (None, "unreadable") and C.load_baseline_file(os.path.join(td, "no-such-dir", "x.json")) == (None, "absent"))
    # a newer baseline is accepted, then reverting to the older one is refused
    bl2 = dict(bl, min_records=13, version=2); step[0] += 600; r = go(step[0], bl2)
    ok("K: a newer approved baseline that the store meets: published, and recorded as version 2", r["state"] == "published" and sum(1 for k in W.store if "/baselines/v000002-" in k) == 1, r)
    good_ptr = ptr(); good_id = r["id"]
    failing("baseline reverting to an older version", bl, "older than version 2")
    step[0] += 600; r = go(step[0], bl2)
    ok("K: recovery once the approved baseline is restored: published again, on top of the last recovery point", r["state"] == "published" and B.load_verified(destk, r["id"])[0]["previous"] == good_id, r)

    # ---- L. Stage 5, reviewer finding 2: a missing pointer is never evidence that a destination is new
    T1 = NOW + 60 * 86400
    bl, r = established(T1); first_id = r["id"]; n0 = len([k for k in W.store if k.startswith(PRE)])
    ok("L1 an existing healthy destination: the next run publishes and names the one before", go(T1 + 86400, bl)["state"] == "published" and B.load_verified(destk, C.points(destk, T1 + 86400 + 5)["verified"])[0]["previous"] == first_id)
    def stopped(name, t, e=None, want=None, baseline="bl"):
        before = {k: v for k, v in W.store.items() if k.startswith(PRE)}; W.hits.clear()
        r = go(t, bl if baseline == "bl" else baseline, e)
        after = {k: v for k, v in W.store.items() if k.startswith(PRE)}
        ok(f"L: {name}: the run stops, the accounts store is not read, and not one object is written or changed", r["state"] == "failed" and (want is None or r["why"] == want) and after == before and not any("/namespaces/k1/" in p for m, p in W.hits), r)
        return r
    keepL = W.store[PRE + "LATEST.json"]; del W.store[PRE + "LATEST.json"]
    stopped("deleted pointer, same passphrase", T1 + 2 * 86400, want="pointer_missing")
    stopped("REVIEWER 2: deleted pointer and a changed passphrase", T1 + 2 * 86400 + 60, e=dict(envk, ACCOUNTS_BACKUP_PASSPHRASE="a different passphrase altogether"), want="marker_does_not_open")
    ok("L: after both, no object exists under the other passphrase and there is still one chain", not any(k.endswith("LATEST.json") for k in W.store if k.startswith(PRE)) and len(C.attempts(destk)) == 2)
    W.store[PRE + "LATEST.json"] = keepL
    stopped("incorrect passphrase, pointer present", T1 + 2 * 86400 + 120, e=dict(envk, ACCOUNTS_BACKUP_PASSPHRASE="a different passphrase altogether"), want="marker_does_not_open")
    W.store[PRE + "LATEST.json"] = (keepL[0][:-3] + b"abc", keepL[1]); stopped("damaged pointer", T1 + 2 * 86400 + 180, want="pointer_does_not_verify"); W.store[PRE + "LATEST.json"] = keepL
    mk = W.store.pop(PRE + "DESTINATION.json"); stopped("missing initialization marker, existing objects", T1 + 2 * 86400 + 240, want="marker_missing")
    ok("L: provisioning is refused too when objects exist with no marker", C.provision(env=envk, bucket=wb, now=T1 + 2 * 86400 + 250, confirm_new=True, out=out)["why"] == "marker_missing" and PRE + "DESTINATION.json" not in W.store)
    W.store[PRE + "DESTINATION.json"] = (mk[0][:40] + bytes([mk[0][40] ^ 1]) + mk[0][41:], mk[1]); stopped("damaged marker", T1 + 2 * 86400 + 300, want="marker_does_not_open"); W.store[PRE + "DESTINATION.json"] = mk
    W.fail["store_list_down"] = 5; stopped("storage listing unavailable", T1 + 2 * 86400 + 360, want="listing_unavailable"); W.fail.clear()
    W.fail["store_list_garbage"] = 5; stopped("storage listing not understood", T1 + 2 * 86400 + 420, want="listing_unavailable"); W.fail.clear()
    W.fail["store_get_denied"] = 50; stopped("object access denied", T1 + 2 * 86400 + 480); W.fail.clear()
    W.fail["store_get_manifest_denied"] = 50; stopped("previous manifest unavailable", T1 + 2 * 86400 + 540, want="pointer_does_not_verify"); W.fail.clear()
    lid = C.points(destk, T1 + 3 * 86400)["verified"]; mkey = PRE + "backups/" + lid + "/manifest.json"; mgood = W.store[mkey]
    W.store[mkey] = (mgood[0][:60] + bytes([mgood[0][60] ^ 1]) + mgood[0][61:], mgood[1]); stopped("latest manifest corrupted", T1 + 3 * 86400 + 60, want="pointer_does_not_verify"); W.store[mkey] = mgood
    stopped("a destination provisioned for another store", T1 + 3 * 86400 + 120, e=dict(envk, ACCOUNTS_BACKUP_NAMESPACE="k2"), want="destination_is_for_another_store")
    # interrupted publication: everything saved, the pointer write fails
    W.fail["store_put_latest"] = 9; ptr0 = ptr(); r = go(T1 + 4 * 86400, bl); W.fail.clear()
    ok("L: interrupted publication: the export is saved, the run says failed, the recovery point is the one before", r["state"] == "failed" and ptr() == ptr0, r)
    r = go(T1 + 4 * 86400 + 600, bl)
    ok("L: and the next run publishes normally", r["state"] == "published" and r["recovery_point"] == r["id"], r)
    # two runs at once, and an older one finishing after a newer one
    class Race:
        """The accounts store as run A sees it; while A is still reading, run B completes and publishes."""
        def __init__(s, inner, fire): s.inner, s.fire, s.done = inner, fire, False
        def list(s, cursor, limit):
            if not s.done: s.done = True; s.fire()
            return s.inner.list(cursor, limit)
        def __getattr__(s, n): return getattr(s.inner, n)
    kvA = C.CloudflareKV("acct1", "k1", TOKEN, api=api); seen = {}
    def other(): seen["b"] = go(T1 + 5 * 86400 + 30, bl)
    rA = C.run(env=envk, allow=True, store=Race(kvA, other), out=out, now=T1 + 5 * 86400, sleep=nosleep, baseline=bl)
    ok("L: two runs at once: the one that finishes second does not move the recovery point off the other's", seen["b"]["state"] == "published" and rA["state"] == "held" and any("another run moved the recovery point" in x for x in rA["suspicious"]) and C.points(destk, T1 + 5 * 86400 + 60)["verified"] == seen["b"]["id"], (rA["state"], seen["b"]["state"]))
    ok("L: an older backup completing after a newer one: the recovery point stays on the newer", rA["id"] < seen["b"]["id"] and json.loads(destk.get("LATEST.json").decode())["id"] == seen["b"]["id"])
    # key rotation is a new destination, never a change in place; interrupted half way, the old one is whole
    envR = dict(envk, ACCOUNTS_BACKUP_PASSPHRASE="the rotated recovery passphrase 2027"); wbR = C.WorkerBucket(base, STOREKEY, prefix="archive/accounts-backup-2/")
    pr = C.provision(env=envR, bucket=wbR, now=T1 + 6 * 86400, confirm_new=True, out=out)
    rR = C.run(env=envR, allow=True, bucket=wbR, out=out, now=T1 + 6 * 86400 + 60, sleep=nosleep, baseline=None)
    ok("L: interrupted key rotation: the new destination holds only a discovery export, and the old destination is untouched and still verifies", pr["state"] == "provisioned" and rR["state"] == "discovery" and C.points(destk, T1 + 6 * 86400 + 90)["verified"] == seen["b"]["id"] and B.freshness(destk, T1 + 6 * 86400 + 90, production=True, baseline=C._core(bl))["ok"], (pr, rR["state"]))
    # an independently kept copy of the sealed objects restores with no Cloudflare account at all
    copyL = {k[len(PRE):]: v[0] for k, v in W.store.items() if k.startswith(PRE)}
    class DictL:
        def __init__(s, d): s.d = d
        def get(s, n): return s.d.get(n)
        def put(s, n, b): s.d[n] = b
        def list(s, p=""): return sorted(k for k in s.d if k.startswith(p))
    offL = C.SealedBucket(DictL(copyL), PASS); tgt = T.KV()
    repL = B.restore(offL, B.latest(offL)["id"], tgt, now=T1 + 6 * 86400 + 120, apply=True, sleep=nosleep)
    ok("L: restoring from an independently kept sealed copy: 14 records back, with nothing but the copy and the passphrase", repL["written"] == 14 and len(tgt.d) == 14 and C.destination(DictL(copyL), offL, C.source_of(envk))["state"] == "established", repL["written"])
    # a genuinely new destination, start to finish
    small(); W.hits.clear()
    r = go(T1 + 7 * 86400, bl)
    ok("L: a genuinely new, empty destination is not written to by a run, even with a valid baseline in hand", r["state"] == "failed" and r["why"] == "not_provisioned" and not any(k.startswith(PRE) for k in W.store) and not any("/namespaces/k1/" in p for m, p in W.hits), r)

    # ---- M. Stage 6, the reviewer's race, over the wire: the recovery pointer is moved by the store, not by a comparison
    TM = NOW + 80 * 86400
    bl, r0 = established(TM); first = r0["id"]; nb = {}
    real_put_if = C.WorkerBucket.put_if              # each run makes its own bucket object, so the stopping point goes on the class
    def racing(self, name, body, etag=None, absent=False):
        if name == "LATEST.json" and not nb:
            nb["r"] = {"state": "running"}; nb["r"] = go(TM + 200, bl); nb["after"] = B.latest(destk)["id"]
        return real_put_if(self, name, body, etag=etag, absent=absent)
    C.WorkerBucket.put_if = racing
    try: older = go(TM + 100, bl)
    finally: C.WorkerBucket.put_if = real_put_if
    ok("M1 the reviewer's sequence over HTTP: the newer run publishes, the older run is refused by the store and says superseded",
       nb["r"]["state"] == "published" and older["state"] == "superseded" and B.latest(destk)["id"] == nb["r"]["id"] == nb["after"], (older, nb))
    ok("M2 the store answered the older run's pointer write with 412, and that write stored nothing", B.latest(destk)["id"] != older["id"] and B.load_verified(destk, older["id"], TM + 300)[0]["id"] == older["id"] and B.load_verified(destk, first, TM + 300)[0]["id"] == first)
    W.fail["store_put_latest_lost"] = 1; seq0 = W.seq
    r = go(TM + 400, bl); W.fail.clear()
    ok("M3 the pointer is written and the answer is lost: the run reads it back, reports published, and wrote the pointer once", r["state"] == "published" and B.latest(destk)["id"] == r["id"] and sum(1 for k, t in W.tags.items() if k.endswith("LATEST.json") and int(t.strip('"e')) > seq0) == 1, r)
    # today's deployed /store route: no tags, no conditions, no header saying otherwise
    good = ptr(); n_objs = len(W.store); hits0 = len(W.hits); W.conditional = False
    r = go(TM + 500, bl)
    ok("M4 against TODAY's route, which cannot refuse a stale write, the run fails closed: nothing read from the accounts store, nothing written, pointer untouched",
       r["state"] == "failed" and r["why"] in ("pointer_unreadable", "store_not_conditional") and ptr() == good and len(W.store) == n_objs and not any("/namespaces/k1/" in p for m, p in W.hits[hits0:]), r)
    small(); pv = C.provision(env=envk, bucket=wb, now=TM + 600, confirm_new=True, out=out)
    ok("M5 against TODAY's route, provisioning refuses and writes nothing at all, not even the self-test's scratch object", pv["state"] == "refused" and pv["why"] == "store_not_conditional" and not any(k.startswith(PRE) for k in W.store), pv)
    W.conditional = True
    try: wb.put_if("x", b"y"); bad_call = False
    except ValueError: bad_call = True
    ok("M6 a conditional write must name exactly one condition", bad_call)
    W.store.pop(PRE + "selftest/conditional-probe", None)

    # ---- H. the job file
    root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
    wf = open(os.path.join(root, ".github", "workflows", "accounts-backup.yml"), encoding="utf-8").read()
    ok("H1 the job takes every setting from secrets or a variable, and names no address or id", "secrets.ACCOUNTS_BACKUP_KV_TOKEN" in wf and "secrets.ACCOUNTS_BACKUP_PASSPHRASE" in wf and "vars.ACCOUNTS_BACKUP" in wf and not re.search(r"[0-9a-f]{32}", wf))
    ok("H2 one run at a time, never cancelled half way, with a time limit", "group: accounts-backup" in wf and "cancel-in-progress: false" in wf and "timeout-minutes: 30" in wf)
    ok("H3 the public status holds a state and times only", "accounts-backup-status.json" in wf and "records" not in wf.split("Public status record")[1] and '"inactive"' in wf)
    ok("H3b an unverified backup is never recorded as published", '"last_published": now if st == "published"' in wf and '"last_discovery"' in wf and "unverified" not in wf)
    import subprocess
    r = subprocess.run([sys.executable, os.path.join(root, "tools", "kvbackup_cf.py"), "backup"], capture_output=True, text=True,
                       env={"PATH": os.environ.get("PATH", ""), "ACCOUNTS_BACKUP": "on", "ACCOUNTS_BACKUP_CF_ACCOUNT": "a", "ACCOUNTS_BACKUP_NAMESPACE": "n", "ACCOUNTS_BACKUP_KV_TOKEN": "t" * 40,
                            "INBOX_PULL_KEY": "k" * 30, "ACCOUNTS_BACKUP_PASSPHRASE": "p" * 30, "ACCOUNTS_BACKUP_API": api, "ACCOUNTS_BACKUP_STORE": base})
    ok("H4 from the command line, fully configured, the shipped file still does nothing and exits 0", r.returncode == 0 and "INACTIVE" in r.stdout and "t" * 40 not in r.stdout + r.stderr, r.stdout + r.stderr)

    srv.shutdown()
    print("\n".join(LOG)); fails = [l for l in LOG if l.startswith("FAIL")]
    print(f"\n{len(LOG) - len(fails)} passed, {len(fails)} failed"); sys.exit(1 if fails else 0)

if __name__ == "__main__":
    # a check that cannot even be evaluated is a failed check, reported with the ones that ran (Stage 5)
    try: main()
    except SystemExit: raise
    except BaseException as e:
        import traceback
        LOG.append("FAIL the rehearsal stopped before finishing | " + type(e).__name__ + ": " + str(e)[:200] + " | at " + traceback.format_exc().strip().splitlines()[-3].strip()[:160])
        print("\n".join(LOG)); fails = [l for l in LOG if l.startswith("FAIL")]
        print(f"\n{len(LOG) - len(fails)} passed, {len(fails)} failed (stopped early)"); os._exit(1)
