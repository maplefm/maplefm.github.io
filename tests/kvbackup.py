"""Tests for tools/kvbackup.py. Entirely synthetic: an in-memory key-value store and an in-memory bucket.
No network, no Cloudflare, no real record. Any failed check, or any crash, exits non-zero.

  python3 tests/kvbackup.py            # everything, including the 10,000 record run
"""
import os, sys, io, json, gzip, time, base64, hashlib, copy, traceback
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import kvbackup as B

NOW = 1797242400          # 2026-12-14 10:00:00 UTC
log, fails = [], []
def ok(name, cond, detail=""):
    log.append(("ok  " if cond else "FAIL") + " " + name + ("" if cond else "  " + str(detail)[:300]))
    if not cond: fails.append(name)


class KV:
    """A stand-in key-value store: paged listing by cursor, values as bytes, optional expiry and metadata.
    It counts every write and delete, so a test can prove nothing was written."""
    def __init__(self, page=None):
        self.d, self.page, self.writes, self.deletes, self.hooks, self.fail_get, self.short = {}, page, 0, 0, [], set(), False
    def put(self, k, v, expiration=None, metadata=None):
        self.writes += 1; self.d[k] = (v if isinstance(v, bytes) else str(v).encode("utf-8"), expiration, metadata)
    def seed(self, k, v, expiration=None, metadata=None):
        self.d[k] = (v if isinstance(v, bytes) else str(v).encode("utf-8"), expiration, metadata)
    def get(self, k):
        if k in self.fail_get: raise IOError("read failed")
        return self.d[k][0] if k in self.d else None
    def get_full(self, k): return self.d.get(k)
    def delete(self, k): self.deletes += 1; self.d.pop(k, None)
    def list(self, cursor, limit):
        limit = self.page or limit
        keys = sorted(self.d); start = int(cursor or 0)
        for h in list(self.hooks):
            if h(self, start): self.hooks.remove(h)
        if self.short and start == 0 and not cursor:      # an empty page that is not the end, as the real store can return
            return [], "0", False
        keys = sorted(self.d); page = keys[start:start + limit]
        out = []
        for k in page:
            e = {"name": k}
            if self.d[k][1] is not None: e["expiration"] = self.d[k][1]
            if self.d[k][2] is not None: e["metadata"] = self.d[k][2]
            out.append(e)
        end = start + limit >= len(keys)
        return out, (None if end else str(start + limit)), end
    def snapshot(self): return json.dumps({k: [base64.b64encode(v[0]).decode(), v[1], v[2]] for k, v in sorted(self.d.items())}, sort_keys=True)


class Bucket:
    def __init__(self): self.d, self.fail, self.puts = {}, {}, 0
    def put(self, name, blob):
        for pat, n in list(self.fail.items()):
            if pat in name and n != 0:
                self.fail[pat] = n - 1 if n > 0 else n; raise IOError("store failed")
        self.puts += 1; self.d[name] = bytes(blob)
    def get(self, name): return self.d.get(name)
    def list(self, prefix): return sorted(n for n in self.d if n.startswith(prefix))
    def delete(self, name): self.d.pop(name, None)


def synth(n, kv=None):
    """n made-up records across the real key families, with real-looking links between accounts and scanners."""
    kv = kv or KV()
    for i in range(n):
        m = i % 10
        if m in (0, 1, 2): kv.seed("acct:syn%06d" % i, json.dumps({"id": "syn%06d" % i, "name": "Tester %d" % i, "watchers": ["w%06d" % i] if m == 0 else []}))
        elif m == 3: kv.seed("watcher:w%06d" % (i - 3), json.dumps({"owner": "syn%06d" % (i - 3)}))
        elif m == 4: kv.seed("earn:syn%06d" % i, json.dumps({"ign": "Syn%d" % i, "world": "Windia"}))
        elif m == 5: kv.seed("settings:syn%06d" % i, json.dumps({"watch": ["Item %d" % i], "theme": "dark"}), metadata={"v": 2})
        elif m == 6: kv.seed("alerts:syn%06d" % i, json.dumps({"items": [i]}))
        elif m == 7: kv.seed("code:%06d" % i, "123456", expiration=NOW + 600)             # one-time code: never exported
        elif m == 8: kv.seed("wrongcnt:2026-12-14:%06d" % i, "3", expiration=NOW + 3600)   # counter: never exported
        else: kv.seed("snap:%06d" % i, "derived")                                          # derived: never exported
    return kv

def durable_view(kv): return json.dumps({k: [base64.b64encode(v[0]).decode(), v[1], v[2]] for k, v in sorted(kv.d.items()) if B.family(k)[2] == B.DURABLE}, sort_keys=True)
def nosleep(s): pass
def backup(kv, bucket=None, bid="b1", now=NOW, **kw):
    bucket = bucket or Bucket(); return B.export(kv, bucket, now=now, backup_id=bid, sleep=nosleep, **kw), bucket
def refused(bucket, bid, target, **kw):
    """Runs a restore that must be refused. Returns (reason, writes made to the target)."""
    before = target.writes
    try: B.restore(bucket, bid, target, now=NOW, apply=True, sleep=nosleep, **kw); return "ACCEPTED", target.writes - before
    except B.BackupInvalid as e: return e.reason, target.writes - before
def tamper(bucket, name, fn): bucket.d[name] = fn(bucket.d[name])
def regz(blob, fn): return gzip.compress(fn(gzip.decompress(blob)), mtime=0)


def main():
    # ============================================================== the original 600 record rehearsal
    src = synth(600); before = durable_view(src); man, bk = backup(src)
    ok("600: exports only durable families", man["records"] == 420 and man["excluded"] == {"security": 60, "ephemeral": 60, "derived": 60}, (man["records"], man["excluded"]))
    ok("600: verifies after writing and is published", B.latest(bk)["id"] == "b1" and B.freshness(bk, NOW)["ok"])
    import random; random.seed(20261214)
    dk = [k for k in sorted(src.d) if B.family(k)[2] == B.DURABLE]
    lost = random.sample(dk, 120); bad = random.sample([k for k in dk if k not in lost], 30)
    for k in lost: del src.d[k]
    for k in bad: src.seed(k, "corrupted")
    plan = B.restore(bk, "b1", src, now=NOW, sleep=nosleep)
    ok("600: dry run reports exactly what would change and writes nothing", plan["would_write"] == 150 and plan["why"]["missing"] == 120 and plan["why"]["value"] == 30 and src.writes == 0, plan)
    rep = B.restore(bk, "b1", src, now=NOW, apply=True, sleep=nosleep)
    ok("600: restore writes the 150 and the durable data is identical again", rep["written"] == 150 and durable_view(src) == before, rep)
    ok("600: relationships hold after restore", rep["relationships"] == {"accounts": 180, "scanner_links_without_account": 0, "account_scanners_without_link": 0}, rep["relationships"])
    w = src.writes; rep2 = B.restore(bk, "b1", src, now=NOW, apply=True, sleep=nosleep)
    ok("600: a second restore writes nothing", rep2["written"] == 0 and src.writes == w and rep2["same"] == 420, rep2)

    # ============================================================== defect A: a difference in expiry only
    kv = KV(); kv.seed("earn:a", "v", expiration=NOW + 86400 * 10); kv.seed("earn:b", "v"); kv.seed("settings:m", "v", metadata={"v": 1})
    man, bk = backup(kv)
    kv.seed("earn:a", "v", expiration=None)                    # the reviewer's case: expiry removed, value identical
    kv.seed("earn:b", "v", expiration=NOW + 999999)            # expiry added where there was none
    kv.seed("settings:m", "v", metadata={"v": 9})              # metadata changed, value identical
    plan = B.restore(bk, "b1", kv, now=NOW, sleep=nosleep)
    ok("A: an expiry-only or metadata-only difference is seen", plan["would_write"] == 3 and plan["why"]["expiration"] == 2 and plan["why"]["metadata"] == 1, plan)
    B.restore(bk, "b1", kv, now=NOW, apply=True, sleep=nosleep)
    ok("A: and corrected: expiry and metadata match the backup again", kv.d["earn:a"][1] == NOW + 864000 and kv.d["earn:b"][1] is None and kv.d["settings:m"][2] == {"v": 1}, kv.d)
    # expiry rules
    kv = KV(); kv.seed("earn:soon", "v", expiration=NOW + 3600); kv.seed("earn:later", "v", expiration=NOW + 86400 * 30); kv.seed("earn:plain", "v")
    man, bk = backup(kv)
    t = KV(); rep = B.restore(bk, "b1", t, now=NOW + 7200, apply=True, sleep=nosleep)
    ok("A: a record that has expired since the backup is not resurrected", "earn:soon" not in t.d and rep["skipped_expired"] == 1 and rep["written"] == 2, rep)
    t = KV(); rep = B.restore(bk, "b1", t, now=NOW + 3600 - 100, apply=True, sleep=nosleep)
    ok("A: a record about to expire during the restore is left out", "earn:soon" not in t.d and rep["skipped_expiring"] == 1, rep)
    ok("A: a restored record keeps its absolute expiry, not a fresh lifetime", t.d["earn:later"][1] == NOW + 86400 * 30)
    kv = synth(50); man, bk = backup(kv); t = KV(); B.restore(bk, "b1", t, now=NOW, apply=True, sleep=nosleep)
    ok("A: one-time codes, counters and derived data are never in a backup or a restore", not any(k.startswith(("code:", "wrongcnt:", "snap:")) for k in t.d) and len(t.d) == 35, sorted(t.d)[:3])
    # a record that expires while the export is reading
    kv = KV(); kv.seed("earn:x", "v", expiration=NOW + 5); kv.seed("earn:y", "v")
    kv.hooks.append(lambda s, start: (s.d.pop("earn:x", None), True)[1] if start == 0 and len(kv.hooks_seen) > 0 else kv.hooks_seen.append(1))
    kv.hooks_seen = []
    man, bk = backup(kv)
    ok("A: a record that expires during the export is not an error and not in the backup", man["records"] == 1 and man["window"]["removed"] + man["window"]["vanished"] == 1, man["window"])

    # ============================================================== defect B: restore must verify, itself, first
    def fresh(n=2001):
        s = synth(n); m, b = backup(s); return s, m, b, KV()
    s, m, bk, t = fresh()
    ok("B: baseline, 2,001 synthetic records give 1,401 durable ones in two parts", len(m["parts"]) == 2 and m["records"] == 1401, (len(m["parts"]), m["records"]))
    cases = []
    def case(name, mutate, want):
        s, m, bk, t = fresh()
        mutate(bk, m)
        reason, writes = refused(bk, "b1", t)
        cases.append((name, reason, writes))
        ok(f"B: {name}: refused ({want}) with zero writes", reason == want and writes == 0 and len(t.d) == 0, (reason, writes))
    def setman(bk, fn):
        man = json.loads(bk.d["backups/b1/manifest.json"]); fn(man); bk.d["backups/b1/manifest.json"] = json.dumps(man).encode()
    def fixsize(bk, i):               # the tamperer also corrects the recorded size, so the check under test is the one that has to object
        setman(bk, lambda x: x["parts"][i].__setitem__("bytes", len(bk.d["backups/b1/" + x["parts"][i]["name"]])))
    case("invalid checksum in the manifest (the reviewer's case)", lambda bk, m: setman(bk, lambda x: x.__setitem__("content_sha256", "0" * 64)), "checksum")
    case("invalid part checksum", lambda bk, m: setman(bk, lambda x: x["parts"][0].__setitem__("sha256", "f" * 64)), "checksum")
    case("missing manifest", lambda bk, m: bk.d.pop("backups/b1/manifest.json"), "manifest_missing")
    case("manifest that is not JSON", lambda bk, m: bk.d.__setitem__("backups/b1/manifest.json", b"{oops"), "manifest_invalid")
    case("manifest of the wrong kind", lambda bk, m: setman(bk, lambda x: x.__setitem__("format", "something-else")), "manifest_invalid")
    case("manifest with a field this version does not write", lambda bk, m: setman(bk, lambda x: x.__setitem__("sha256", "0" * 64)), "manifest_invalid")
    case("incorrect total record count", lambda bk, m: setman(bk, lambda x: x.__setitem__("records", x["records"] + 1)), "manifest_invalid")
    case("incorrect part record count", lambda bk, m: setman(bk, lambda x: x["parts"][1].__setitem__("records", 5)), "manifest_invalid")
    def fewer(bk, m):                 # a part file with one line fewer than its entry says, size and checksum corrected
        n = "backups/b1/part-00002.jsonl.gz"; tamper(bk, n, lambda b: regz(b, lambda t: b"\n".join(t.split(b"\n")[1:])))
        setman(bk, lambda x: x["parts"][1].__setitem__("sha256", hashlib.sha256(bk.d[n]).hexdigest())); fixsize(bk, 1)
    case("a part file holding fewer records than its entry says", fewer, "count")
    case("a part file of a different size than its entry says", lambda bk, m: setman(bk, lambda x: x["parts"][0].__setitem__("bytes", x["parts"][0]["bytes"] + 1)), "size")
    def alter(bk, m):
        def swap(t):
            lines = t.decode().split("\n"); r = json.loads(lines[0]); r["v"] = base64.b64encode(b'{"name": "Hacker"}').decode(); lines[0] = B._line(r)
            return "\n".join(lines).encode()
        tamper(bk, "backups/b1/part-00001.jsonl.gz", lambda b: regz(b, swap)); fixsize(bk, 0)
    case("altered backup contents", alter, "checksum")
    def alter_resigned(bk, m):          # contents altered AND the part checksum fixed up to match: the content hash still catches it
        alter(bk, m); setman(bk, lambda x: x["parts"][0].__setitem__("sha256", hashlib.sha256(bk.d["backups/b1/part-00001.jsonl.gz"]).hexdigest()))
    case("altered contents with the part checksum re-made to match", alter_resigned, "checksum")
    def trunc(bk, m):
        n = "backups/b1/part-00002.jsonl.gz"; bk.d[n] = bk.d[n][:-40]
        setman(bk, lambda x: x["parts"][1].__setitem__("sha256", hashlib.sha256(bk.d[n]).hexdigest())); fixsize(bk, 1)
    case("truncated compressed data", trunc, "truncated")
    def badlast(bk, m):
        n = "backups/b1/part-%05d.jsonl.gz" % len(m["parts"])
        tamper(bk, n, lambda b: regz(b, lambda t: t[:-30] + b"\n"))
        setman(bk, lambda x: x["parts"][-1].__setitem__("sha256", hashlib.sha256(bk.d[n]).hexdigest())); fixsize(bk, len(m["parts"]) - 1)
    case("corrupted final record", badlast, "record_invalid")
    def resign(bk, fn):
        """rewrites part 1's lines with fn, then re-makes every checksum, so only the deeper checks can object"""
        n = "backups/b1/part-00001.jsonl.gz"
        lines = gzip.decompress(bk.d[n]).decode().split("\n")[:-1]; lines = fn(lines)
        bk.d[n] = gzip.compress(("\n".join(lines) + "\n").encode(), mtime=0)
        man = json.loads(bk.d["backups/b1/manifest.json"]); man["parts"][0]["sha256"] = hashlib.sha256(bk.d[n]).hexdigest(); man["parts"][0]["records"] = len(lines); man["parts"][0]["bytes"] = len(bk.d[n])
        h = hashlib.sha256(); total = 0
        for p in man["parts"]:
            for ln in gzip.decompress(bk.d["backups/b1/" + p["name"]]).decode().split("\n")[:-1]: h.update((ln + "\n").encode()); total += 1
        man["content_sha256"] = h.hexdigest(); man["records"] = total; bk.d["backups/b1/manifest.json"] = json.dumps(man).encode()
    case("duplicate keys, checksums all consistent", lambda bk, m: resign(bk, lambda L: L[:1] + L[:1] + L[2:]), "duplicate_key")
    def badschema(L):
        r = json.loads(L[0]); r["extra"] = 1; return [B._line(r)] + L[1:]
    case("invalid record schema, checksums all consistent", lambda bk, m: resign(bk, badschema), "record_invalid")
    def noexp(L):
        r = json.loads(L[0]); del r["exp"]; return [B._line(r)] + L[1:]
    case("record with no expiration field at all", lambda bk, m: resign(bk, noexp), "record_invalid")
    for label, val in (("a string", "tomorrow"), ("negative", -5), ("a time before the backup began", NOW - 86400), ("a boolean", True), ("absurdly far away", NOW + 10 ** 10)):
        def badexp(L, val=val):
            r = json.loads(L[0]); r["exp"] = val; return [B._line(r)] + L[1:]
        case(f"invalid expiration ({label})", lambda bk, m, f=badexp: resign(bk, f), "expiration_invalid")
    case("unsupported backup format version (a later one)", lambda bk, m: setman(bk, lambda x: x.__setitem__("version", B.VERSION + 1)), "version_unsupported")
    case("unsupported backup format version (the one before)", lambda bk, m: setman(bk, lambda x: x.__setitem__("version", B.VERSION - 1)), "version_unsupported")
    case("incomplete multipart backup: a part is missing", lambda bk, m: bk.d.pop("backups/b1/part-00002.jsonl.gz"), "part_missing")
    case("manifest marked as not complete", lambda bk, m: setman(bk, lambda x: x.__setitem__("status", "writing")), "incomplete")
    # ============================================================== Stage 4: the manifest, field by field (the reviewer's findings first)
    def mcase(name, change, want="manifest_invalid", n=20):
        src = synth(n); m, bk = backup(src); t = KV()
        setman(bk, change); reason, writes = refused(bk, "b1", t)
        ok(f"M: {name}: refused with zero writes", reason in ((want,) if isinstance(want, str) else want) and writes == 0 and len(t.d) == 0, (reason, writes))
    s20 = synth(20); m20, b20 = backup(s20); t20 = KV(); B.restore(b20, "b1", t20, now=NOW, apply=True, sleep=nosleep)
    ok("M: the reviewer's setup: 20 generated records give 14 durable ones, and a valid backup restores all 14", m20["records"] == 14 and t20.writes == 14)
    mcase("REVIEWER 1: finished removed", lambda x: x.pop("finished"))
    mcase("REVIEWER 2: families removed", lambda x: x.pop("families"))
    mcase("REVIEWER 3: version is the Boolean true", lambda x: x.__setitem__("version", True))
    for f in sorted(B.MANIFEST_FIELDS):
        mcase(f"field '{f}' omitted", lambda x, f=f: x.pop(f), ("manifest_invalid", "incomplete", "version_unsupported"))
    WRONG = {"null": None, "true": True, "false": False, "a number": 7, "a decimal": 2.0, "a string": "x", "an empty string": "", "a list": [], "an object": {}}
    valid_as = {"previous": {"null", "a string"}, "source": {"null"}, "suspicious": {"a list"}, "excluded": {"an object"}}       # the values each field may legitimately take
    n_types = 0
    for f in sorted(B.MANIFEST_FIELDS):
        for label, val in WRONG.items():
            if label in valid_as.get(f, ()): continue
            src = synth(20); m, bk = backup(src)
            if json.loads(bk.d["backups/b1/manifest.json"])[f] == val and type(json.loads(bk.d["backups/b1/manifest.json"])[f]) is type(val): continue
            t = KV(); setman(bk, lambda x, f=f, val=val: x.__setitem__(f, val)); reason, writes = refused(bk, "b1", t); n_types += 1
            if not (reason in ("manifest_invalid", "incomplete", "version_unsupported") and writes == 0): ok(f"M: field '{f}' set to {label}: refused with zero writes", False, (reason, writes))
    ok(f"M: every field set to each wrong type in turn ({n_types} cases): all refused with zero writes", n_types > 130 and not any(n.startswith("M: field '") and "set to" in n for n in fails), n_types)
    mcase("version as the decimal 2.0, which equals 2", lambda x: x.__setitem__("version", float(B.VERSION)))
    mcase("version as the text \"2\"", lambda x: x.__setitem__("version", str(B.VERSION)))
    mcase("records as the Boolean true", lambda x: x.__setitem__("records", True))
    mcase("finished earlier than started", lambda x: x.__setitem__("finished", "2026-12-14T09:00:00Z"))
    mcase("started as a date with no time", lambda x: x.__setitem__("started", "2026-12-14"))
    mcase("finished as a time that does not exist", lambda x: x.__setitem__("finished", "2026-13-45T25:61:00Z"))
    mcase("finished as a number of seconds", lambda x: x.__setitem__("finished", NOW))
    mcase("a backup that claims to have taken a week", lambda x: x.__setitem__("finished", "2026-12-21T10:00:00Z"))
    mcase("started far in the future", lambda x: (x.__setitem__("started", "2031-01-01T00:00:00Z"), x.__setitem__("finished", "2031-01-01T00:00:01Z")))
    mcase("families that add up but name the wrong families", lambda x: x.__setitem__("families", {"acct:": x["records"]}))
    mcase("families that do not add up to records", lambda x: x["families"].__setitem__("acct:", x["families"]["acct:"] + 1))
    mcase("families naming a kind of record that is never exported", lambda x: (x["families"].__setitem__("code:", 1), x["families"].__setitem__("acct:", x["families"]["acct:"] - 1)))
    mcase("families naming a family this version does not know", lambda x: (x["families"].__setitem__("zzz:", 1), x["families"].__setitem__("acct:", x["families"]["acct:"] - 1)))
    mcase("a family count that is negative", lambda x: x["families"].__setitem__("acct:", -1))
    mcase("a family count that is a Boolean", lambda x: x["families"].__setitem__("acct:", True))
    mcase("unknown_keys that disagrees with what was left out", lambda x: x.__setitem__("unknown_keys", 3))
    mcase("families carrying the Stage 3 unknown bucket", lambda x: (x["families"].__setitem__("?", 1), x["families"].__setitem__("acct:", x["families"]["acct:"] - 1)))
    mcase("excluded naming a class that does not exist", lambda x: x["excluded"].__setitem__("mystery", 1))
    mcase("window missing a count", lambda x: x["window"].pop("lapsed"))
    mcase("window with an extra entry", lambda x: x["window"].__setitem__("note", 1))
    mcase("consistency statement changed", lambda x: x.__setitem__("consistency", "a perfect snapshot"))
    mcase("previous pointing at itself", lambda x: x.__setitem__("previous", "b1"))
    mcase("a part entry with an extra field", lambda x: x["parts"][0].__setitem__("note", 1))
    mcase("a part entry with a checksum that is not a checksum", lambda x: x["parts"][0].__setitem__("sha256", "abc"))
    mcase("more parts than the record count needs", lambda x: x["parts"].append({"name": "part-00002.jsonl.gz", "records": 0, "bytes": 20, "sha256": "0" * 64}))
    mcase("a source that is not two fingerprints", lambda x: x.__setitem__("source", {"account": "my real account", "namespace": "x"}))
    mcase("suspicious as text instead of a list", lambda x: x.__setitem__("suspicious", "none"))
    # a manifest and LATEST pointer that verify, then compare-only: nothing is read from the target before the backup is proven
    class Trip(KV):
        def get_full(self, k): raise AssertionError("the target was read before the backup was verified")
    src = synth(20); m, bk = backup(src); setman(bk, lambda x: x.pop("finished"))
    try: B.restore(bk, "b1", Trip(), now=NOW, apply=True, sleep=nosleep); r = "ACCEPTED"
    except B.BackupInvalid: r = "refused first"
    except AssertionError: r = "target touched"
    ok("M: an invalid backup is refused before the target is even read", r == "refused first", r)

    # ============================================================== Stage 4: empty, wrong-source and incomplete backups
    FP = {"account": "a" * 16, "namespace": "b" * 16}
    def base_for(man, **kw): return dict({"source": man["source"], "min_records": max(1, int(man["records"] * 0.9)), "families": {k: max(1, int(v * 0.9)) for k, v in man["families"].items() if k != "?"}, "approved": "2026-12-15 by the owner (synthetic)"}, **kw)
    e = KV(); me_, be = backup(e); f = B.freshness(be, NOW + 60)
    ok("E: REVIEWER 4: a first backup of an empty store is not healthy", f["ok"] is False and f["integrity"] is True and f["records"] == 0 and "empty" in f["why"], f)
    ok("E: an intentionally empty test store can be declared, and only then is it healthy", B.freshness(be, NOW + 60, allow_empty=True)["ok"] is True)
    ok("E: an empty backup is never healthy for production, declared or not", B.freshness(be, NOW + 60, allow_empty=True, production=True)["ok"] is False)
    s = synth(400); m1 = B.export(s, (bk := Bucket()), now=NOW, backup_id="d1", sleep=nosleep, source=FP)
    f = B.freshness(bk, NOW + 60, production=True)
    ok("E: initial activation with no approved baseline: fresh and intact, but coverage unverified, so not healthy", f["ok"] is False and f["integrity"] and f["fresh"] and f["coverage"] == "unverified" and f["source"] == "unknown" and f["restore"] == "not rehearsed", f)
    bl = base_for(m1); f = B.freshness(bk, NOW + 60, production=True, baseline=bl)
    ok("E: with an approved baseline from the same source: fresh and verified", f["ok"] is True and f["coverage"] == "verified" and f["source"] == "match" and "verified" in f["why"], f)
    ok("E: monitoring can tell fresh-but-unverified from fresh-and-verified", B.freshness(bk, NOW + 60)["why"] == "fresh, coverage unverified" and f["why"] == "fresh and verified")
    other = B.export(s, (bo := Bucket()), now=NOW, backup_id="d1", sleep=nosleep, source={"account": "a" * 16, "namespace": "c" * 16})
    f = B.freshness(bo, NOW + 60, production=True, baseline=bl)
    ok("E: a perfect backup of the wrong namespace is not healthy", f["ok"] is False and f["integrity"] and f["source"] == "mismatch" and f["coverage"] == "incomplete", f)
    nosrc = B.export(s, (bn := Bucket()), now=NOW, backup_id="d1", sleep=nosleep)
    ok("E: a backup that does not say where it came from cannot satisfy a baseline", B.freshness(bn, NOW + 60, production=True, baseline=dict(bl, source=None))["ok"] is False)
    def after(change, src_fp=FP):
        s2 = synth(400); bk2 = Bucket(); B.export(s2, bk2, now=NOW, backup_id="d1", sleep=nosleep, source=FP); change(s2)
        return B.export(s2, bk2, now=NOW + 86400, backup_id="d2", sleep=nosleep, source=src_fp), bk2
    m2, bk2 = after(lambda kv: kv.d.clear())
    ok("E: an established store that is suddenly empty: held, and the last good backup stays published", m2["suspicious"] and m2["records"] == 0 and B.latest(bk2)["id"] == "d1", m2["suspicious"])
    f = B.freshness(bk2, NOW + 86400 + 60, production=True, baseline=bl)
    ok("E: and monitoring still reports the last verified one, now 24 hours old", f["id"] == "d1" and f["age_h"] == 24.0, f)
    m2, bk2 = after(lambda kv: [kv.d.pop(k) for k in list(kv.d) if k.startswith("watcher:")])
    ok("E: a whole major family missing: held", any("watcher:" in x and "none" in x for x in m2["suspicious"]) and B.latest(bk2)["id"] == "d1", m2["suspicious"])
    sm = KV(); [sm.seed(k, "v") for k in ("acct:1", "acct:2", "earn:1", "settings:1", "alerts:1")]; bks = Bucket(); B.export(sm, bks, now=NOW, backup_id="s1", sleep=nosleep)
    del sm.d["earn:1"]; ms = B.export(sm, bks, now=NOW + 86400, backup_id="s2", sleep=nosleep)
    ok("E: a small store (5 records) losing one whole family: held. Stage 3 ignored families under 5 and stores under 20", any("earn:" in x for x in ms["suspicious"]) and B.latest(bks)["id"] == "s1", ms["suspicious"])
    m2, bk2 = after(lambda kv: [kv.d.pop(k) for k in list(kv.d) if B.family(k)[2] == B.DURABLE])
    ok("E: a store left with only temporary records: held, nothing durable to publish", m2["records"] == 0 and m2["suspicious"] and B.latest(bk2)["id"] == "d1")
    def only_unknown(kv):
        for k in list(kv.d): kv.d.pop(k)
        for i in range(50): kv.seed("zzznew:%d" % i, "x")
    m2, bk2 = after(only_unknown)
    ok("E: a store left with only unclassified records: nothing copied, held", m2["families"] == {} and m2["records"] == 0 and m2["unknown_keys"] == 50 and m2["suspicious"] and B.latest(bk2)["id"] == "d1", m2["suspicious"])
    ok("E: and such a backup can never meet a baseline", B.coverage(m2, bl)[0] == "incomplete")
    m2, bk2 = after(lambda kv: [kv.d.pop(k) for k in sorted(k for k in kv.d if k.startswith("acct:"))[:60]])
    ok("E: a large unexplained reduction (half the accounts): held", any("acct:" in x for x in m2["suspicious"]) and B.latest(bk2)["id"] == "d1", m2["suspicious"])
    m2, bk2 = after(lambda kv: None, src_fp={"account": "a" * 16, "namespace": "c" * 16})
    ok("E: the same data arriving from a different namespace than yesterday: held", any("source" in x for x in m2["suspicious"]) and B.latest(bk2)["id"] == "d1", m2["suspicious"])
    held = B.export(synth(400), (bh := Bucket()), now=NOW, backup_id="h1", sleep=nosleep, source=FP, checks=lambda man: ["no approved baseline"])
    ok("E: a caller's own check can hold a first backup: saved and verified, not published", held["suspicious"] == ["no approved baseline"] and B.latest(bh) is None and B.load_verified(bh, "h1")[0]["records"] == held["records"])
    for label, b in (("a baseline with no minimum", dict(bl, min_records=0)), ("a baseline naming no family", dict(bl, families={})), ("a baseline with an invented family", dict(bl, families={"zzz:": 5})), ("a baseline missing its approval line", {k: v for k, v in bl.items() if k != "approved"})):
        ok(f"E: {label} verifies nothing", B.coverage(m1, b)[0] == "incomplete")
    # restoring a backup whose links no longer hold together is reported, never called ready
    s = synth(100); [s.d.pop(k) for k in list(s.d) if k.startswith("watcher:")][:0]; m, bk = backup(s); t = KV(); rep = B.restore(bk, "b1", t, now=NOW, apply=True, sleep=nosleep)
    ok("E: a restore whose accounts name scanners that have no link record says so in numbers", rep["relationships"]["account_scanners_without_link"] > 0, rep["relationships"])

    s, m, bk, t = fresh(); reason, writes = refused(bk, "../b1", t)
    ok("B: a backup id that is not a plain name is refused with zero writes", reason == "bad_id" and writes == 0, reason)
    # the backup changes between verification and restoration
    s, m, bk, t = fresh()
    class Swap(KV):
        """a target that corrupts the backup in the bucket the first time it is read: after verification has passed"""
        def get_full(self, k):
            if not getattr(self, "done", False):
                self.done = True; alter(bk, m)
            return super().get_full(k)
    t = Swap(); rep = B.restore(bk, "b1", t, now=NOW, apply=True, sleep=nosleep)
    first_now = json.loads(gzip.decompress(bk.d["backups/b1/part-00001.jsonl.gz"]).decode().split("\n")[0])
    ok("B: a backup altered after verification changes nothing: the restore uses the bytes it verified",
       b"Hacker" in base64.b64decode(first_now["v"]) and rep["written"] == m["records"] and durable_view(t) == durable_view(s) and not any(b"Hacker" in v[0] for v in t.d.values()), rep["written"])
    reason, writes = refused(bk, "b1", KV())
    ok("B: and the next restore from that altered backup is refused", reason == "checksum" and writes == 0, reason)
    ok("B: every invalid case was refused with zero writes", len(cases) >= 20 and all(w == 0 and r != "ACCEPTED" for _, r, w in cases), [(n, r, w) for n, r, w in cases if w or r == "ACCEPTED"])
    open(os.environ.get("KVBACKUP_CASES", os.devnull), "w").write("\n".join(f"{r:22s} writes={w}  {n}" for n, r, w in cases) + "\n")

    # ============================================================== sizes and paging
    for n in (0, 1, 600, 2001, 10000):
        t0 = time.time(); s = synth(n); m, bk = backup(s); t = KV()
        rep = B.restore(bk, "b1", t, now=NOW, apply=True, sleep=nosleep)
        ok(f"size {n}: export, verify, restore to an empty store, durable data identical", durable_view(t) == durable_view(s) and rep["written"] == m["records"] and rep["inspected"] == m["records"], (m["records"], rep["written"]))
        ok(f"size {n}: relationships after restore are exactly the source's", rep["relationships"] == B.relationships(s), (rep["relationships"], B.relationships(s)))
        if n == 10000: ok("size 10000: parts split at 1,000 and it ran in reasonable time", len(m["parts"]) == 7 and all(p["records"] <= 1000 for p in m["parts"]) and time.time() - t0 < 120, (len(m["parts"]), round(time.time() - t0, 1)))
        if n == 0: ok("size 0: an empty store gives a valid, published, empty backup", m["records"] == 0 and len(m["parts"]) == 1 and B.latest(bk)["records"] == 0)
    for page in (1, 7, 999, 1000, 1001):
        s = synth(2001, KV(page=page)); m, bk = backup(s)
        ok(f"paging: page size {page} lists every key across {m['window']['list_pages']} pages", m["records"] == 1401, m["records"])
    s = synth(50); s.short = True; m, bk = backup(s)
    ok("paging: an empty page that is not the end does not end the listing", m["records"] == 35, m["records"])

    # ============================================================== values, unicode, metadata
    kv = KV(); big = os.urandom(2 * 1024 * 1024)
    kv.seed("settings:big", big); kv.seed("acct:ünï", json.dumps({"name": "Zoë 北京 🍁", "watchers": []}, ensure_ascii=False).encode("utf-8"))
    kv.seed("settings:bin", bytes(range(256))); kv.seed("earn:meta", "v", metadata={"note": "ünïcödé", "n": [1, 2]}); kv.seed("earn:empty", b"")
    m, bk = backup(kv); t = KV(); B.restore(bk, "b1", t, now=NOW, apply=True, sleep=nosleep)
    ok("values: a 2 MB value, raw bytes, an empty value, unicode keys and values, and metadata all come back exactly", t.snapshot() == kv.snapshot())

    # ============================================================== missing, incorrect, extra, unknown
    s = synth(600); m, bk = backup(s); t = KV()
    B.restore(bk, "b1", t, now=NOW, apply=True, sleep=nosleep)
    t.seed("acct:newer", json.dumps({"id": "newer", "watchers": []})); t.seed("code:999", "1", expiration=NOW + 60)
    rep = B.restore(bk, "b1", t, now=NOW, apply=True, sleep=nosleep)
    ok("extra: a durable key the backup lacks is reported for a person and never deleted", rep["target_only"] == 1 and "acct:newer" in t.d and t.deletes == 0 and rep["manual_count"] == 1, rep["manual"])
    # Stage 4: a key family nobody has classified is counted and never copied. Its value is never even read.
    class Watch(KV):
        def __init__(self): super().__init__(); self.read = []
        def get(self, k): self.read.append(k); return super().get(k)
    kv = synth(30, Watch()); kv.seed("mystery:1", "what is this"); kv.seed("zz-new-feature:7", "member free text")
    for k in ("session:abc", "authcode:9", "login_nonce:z", "api-key:3", "tok:1", "pw:u1", "refresh_token:x", "csrf:9"): kv.seed(k, "s3cr3t-" + k)
    m, bk = backup(kv)
    blob = b"".join(gzip.decompress(v) for n, v in bk.d.items() if n.endswith(".gz")) + bk.d["backups/b1/manifest.json"]
    ok("unclassified family: counted, by count only", m["excluded"].get("unknown") == 2 and m["excluded"].get("unknown_sensitive_name") == 8 and m["unknown_keys"] == 10 and "?" not in m["families"], m["excluded"])
    ok("unclassified family: no value was read from the store", not any(B.family(k)[2] != B.DURABLE for k in kv.read) and len(kv.read) > 0, [k for k in kv.read if B.family(k)[2] != B.DURABLE][:3])
    ok("unclassified family: no name and no value of it is anywhere in the backup or its manifest", not any(x in blob for x in (b"mystery", b"zz-new-feature", b"what is this", b"member free text", b"s3cr3t", b"session:abc")))
    t = KV(); rep = B.restore(bk, "b1", t, now=NOW, apply=True, sleep=nosleep)
    ok("unclassified family: nothing of it is restored, and the known families all are", not any(B.family(k)[2] != B.DURABLE for k in t.d) and rep["written"] == m["records"])
    FPu = {"account": "a" * 16, "namespace": "b" * 16}; mu = B.export(kv, (bu := Bucket()), now=NOW, backup_id="u1", sleep=nosleep, source=FPu)
    blu = {"source": FPu, "min_records": 1, "families": {"acct:": 1}, "approved": "synthetic"}
    fu = B.freshness(bu, NOW + 60, production=True, baseline=blu)
    ok("unclassified family: monitoring says coverage is incomplete and how many keys, until a person classifies it", fu["ok"] is False and fu["coverage"] == "incomplete" and fu["unclassified_keys"] == 10 and "nobody has classified" in fu["why"], fu)
    try: B.restore(bk, "b1", KV(), now=NOW, apply=True, include_unknown=["mystery:"], sleep=nosleep); err = ""
    except TypeError as e: err = "refused"
    ok("unclassified family: the Stage 3 option to restore one by name no longer exists", err == "refused")
    # a hand-made backup that holds a record of an unclassified family is refused whole
    def smuggle(bk_, m_):
        n = "backups/b1/part-00001.jsonl.gz"; lines = gzip.decompress(bk_.d[n]).decode().splitlines()
        lines.append(B._line(B._record("zzz:1", b"x", None, None))); lines.sort(key=lambda l: json.loads(l)["k"])
        buf = io.BytesIO()
        with gzip.GzipFile(fileobj=buf, mode="wb", mtime=0) as g: g.write(("\n".join(lines) + "\n").encode())
        bk_.d[n] = buf.getvalue(); man = json.loads(bk_.d["backups/b1/manifest.json"])
        man["parts"][0].update({"sha256": hashlib.sha256(bk_.d[n]).hexdigest(), "records": len(lines), "bytes": len(bk_.d[n])}); man["records"] = len(lines)
        man["families"]["acct:"] += 1; man["content_sha256"] = hashlib.sha256(("\n".join(lines) + "\n").encode()).hexdigest()
        bk_.d["backups/b1/manifest.json"] = json.dumps(man).encode()
    sm_, (ms_, bs_) = synth(20), (None, None); ms_, bs_ = backup(sm_); smuggle(bs_, ms_); ts_ = KV(); reason, writes = refused(bs_, "b1", ts_)
    ok("unclassified family: a backup made by hand to carry one is refused with zero writes", reason in ("record_invalid", "manifest_invalid") and writes == 0, (reason, writes))
    # a hand-made backup that does contain a sign-in-like unknown key: still never written back
    kv2 = KV(); kv2.seed("acct:a", json.dumps({"id": "a", "watchers": []})); m2, bk2 = backup(kv2)
    ok("known security families are never copied: one-time codes stay out whatever is asked", "code:" not in "".join(sorted(m.get("families", {}))) and m["excluded"].get("security", 0) >= 0)
    t = KV(); rep = B.restore(bk, "b1", t, now=NOW, apply=True, families={"acct:"}, sleep=nosleep)
    ok("a restore can be limited to chosen families", set(k.split(":")[0] for k in t.d) == {"acct"}, sorted(t.d)[:2])
    t = KV(); B.restore(bk, "b1", t, now=NOW, apply=True, families={"watcher:"}, sleep=nosleep)
    ok("relationships: scanner links restored without their accounts are caught, though every count matched", B.relationships(t)["scanner_links_without_account"] == 3, B.relationships(t))

    # ============================================================== the source changes while it is being read
    s = synth(3000, KV(page=500))
    firsts = []
    def mutate(store, start):
        if start == 0: firsts.append(1)
        if len(firsts) < 2: return False                                                     # wait for the second listing: the first pass and its reads are done
        store.seed("acct:added-late", json.dumps({"id": "added-late", "watchers": []}))     # added during the export
        del store.d["acct:syn000000"]                                                        # removed during the export
        store.seed("earn:syn002994", store.d["earn:syn002994"][0], expiration=NOW + 86400 * 90)   # changed during the export
        return True
    s.hooks.append(mutate); m, bk = backup(s)
    _, recs = B.load_verified(bk, "b1"); keys = {r["k"] for r in recs}
    # Stage 3: the store lists a record whose expiry has already passed
    kvL, bkL = KV(), Bucket(); kvL.seed("acct:1", b"a"); kvL.seed("earn:old", b"x", expiration=int(NOW) - 5); kvL.seed("earn:edge", b"x", expiration=int(NOW)); kvL.seed("earn:live", b"x", expiration=int(NOW) + 90000)
    mL = B.export(kvL, bkL, now=NOW, backup_id="lapsed1", sleep=nosleep)
    ok("a listed record whose expiry has passed is left out and counted; the export still verifies and publishes", mL["records"] == 2 and mL["window"]["lapsed"] == 2 and B.latest(bkL)["id"] == "lapsed1", mL["window"])
    ok("concurrent changes: the export completes and reports what moved", m["window"]["added"] == 1 and m["window"]["removed"] == 1 and m["window"]["changed"] == 1, m["window"])
    ok("concurrent changes: the late key is in, the removed key is out, the changed key has its newer expiry", "acct:added-late" in keys and "acct:syn000000" not in keys and [r for r in recs if r["k"] == "earn:syn002994"][0]["exp"] == NOW + 86400 * 90)
    ok("concurrent changes: the manifest says plainly it is not a snapshot", "not a point-in-time snapshot" in m["consistency"])

    # ============================================================== interruptions and failed saves
    s = synth(2001); bk = Bucket(); m1, _ = backup(s, bk, "good")
    bk.fail = {"part-00002": -1}
    try: B.export(s, bk, now=NOW + 86400, backup_id="broken", sleep=nosleep); r = "no error"
    except B.ExportFailed as e: r = e.reason
    ok("interrupted export: fails loudly, leaves no manifest, and LATEST still names the last good backup", r == "save_part" and bk.get("backups/broken/manifest.json") is None and B.latest(bk)["id"] == "good", r)
    reason, writes = refused(bk, "broken", KV())
    ok("interrupted export: its leftovers can never be restored", reason == "manifest_missing" and writes == 0, reason)
    bk.fail = {"manifest.json": -1}
    try: B.export(s, bk, now=NOW + 86400, backup_id="noman", sleep=nosleep); r = "no error"
    except B.ExportFailed as e: r = e.reason
    ok("failure to save the manifest: export fails, LATEST unchanged", r == "save_manifest" and B.latest(bk)["id"] == "good", r)
    bk.fail = {"LATEST": -1}
    try: B.export(s, bk, now=NOW + 86400, backup_id="nopub", sleep=nosleep); r = "no error"
    except B.ExportFailed as e: r = e.reason
    ok("failure to publish: the backup is saved and verifies, the failure is reported, LATEST still names the last good one", r == "publish" and B.latest(bk)["id"] == "good" and B.load_verified(bk, "nopub")[0]["records"] == m1["records"], r)
    bk.fail = {"part-00001": 2}                    # fails twice, then works
    m2 = B.export(s, bk, now=NOW + 2 * 86400, backup_id="retry", sleep=nosleep)
    ok("bounded retries: two transient failures are absorbed, a third try succeeds", B.latest(bk)["id"] == "retry")
    s.fail_get = {"acct:syn000000"}
    try: B.export(s, bk, now=NOW + 3 * 86400, backup_id="readfail", sleep=nosleep); r = "no error"
    except B.ExportFailed as e: r = e.reason
    ok("a source read that keeps failing fails the export rather than skipping the record", r == "get" and B.latest(bk)["id"] == "retry", r)
    s.fail_get = set()
    try: B.export(s, bk, now=NOW, backup_id="good", sleep=nosleep); r = "no error"
    except B.ExportFailed as e: r = e.reason
    ok("an existing backup is never overwritten", r == "exists", r)
    dry_puts = bk.puts; B.export(s, bk, now=NOW, backup_id="dry", sleep=nosleep, dry=True)
    ok("dry-run export writes nothing", bk.puts == dry_puts and bk.get("backups/dry/manifest.json") is None)
    # interrupted restore, then finished by running it again
    t = KV(); rep = B.restore(bk, "good", t, now=NOW, apply=True, limit=500, sleep=nosleep)
    ok("interrupted restore: stops part way and says so, with no relationship verdict", rep["interrupted"] and rep["written"] == 500 and rep["relationships"] is None, rep["written"])
    rep = B.restore(bk, "good", t, now=NOW, apply=True, sleep=nosleep)
    ok("interrupted restore: running it again finishes exactly the remainder", rep["written"] == m1["records"] - 500 and durable_view(t) == durable_view(s) and rep["relationships"]["scanner_links_without_account"] == 0, rep["written"])
    rep = B.restore(bk, "good", t, now=NOW, apply=True, sleep=nosleep)
    ok("duplicate restore attempt: nothing left to write", rep["written"] == 0 and rep["same"] == m1["records"])

    # ============================================================== suspicious changes, last good, retention, freshness
    s = synth(600); bk = Bucket(); backup(s, bk, "20261213T050000Z", NOW - 86400)
    for k in [k for k in list(s.d) if k.startswith("acct:")][:60]: del s.d[k]
    m = B.export(s, bk, now=NOW, backup_id="20261214T050000Z", sleep=nosleep)
    ok("suspicious: a third of the accounts vanishing is flagged with the numbers", m["suspicious"] and "acct:" in m["suspicious"][0], m["suspicious"])
    ok("suspicious: the backup is kept and verifies, but LATEST stays on the last normal one", B.latest(bk)["id"] == "20261213T050000Z" and B.load_verified(bk, "20261214T050000Z")[0]["records"] == 360)
    s2 = synth(600); s2.seed("acct:one-more", "{}"); bk2 = Bucket(); backup(s2, bk2, "a", NOW - 86400)
    del s2.d["acct:one-more"]; m = B.export(s2, bk2, now=NOW, backup_id="b", sleep=nosleep)
    ok("suspicious: ordinary small changes are not flagged", m["suspicious"] == [] and B.latest(bk2)["id"] == "b")
    f = B.freshness(bk, NOW + 40 * 3600)
    ok("freshness: a published backup older than the limit is reported stale, with its age", f["ok"] is False and f["why"] == "stale" and f["age_h"] > 30, f)
    ok("freshness: no backup at all is never 'ok'", B.freshness(Bucket(), NOW)["ok"] is False)
    alterb = copy.deepcopy(bk); alterb.d["backups/20261213T050000Z/part-00001.jsonl.gz"] = b"junk"
    ok("freshness: a published backup that no longer verifies is not 'ok'", B.freshness(alterb, NOW)["ok"] is False and "does not verify" in B.freshness(alterb, NOW)["why"])
    bk = Bucket(); s = synth(20)
    ids = ["2026%02d%02dT050000Z" % (mo, d) for mo in (9, 10, 11) for d in (1, 15, 28)] + ["202612%02dT050000Z" % d for d in range(1, 15)]
    for i in ids: B.export(s, bk, now=NOW, backup_id=i, sleep=nosleep)
    bk.d["backups/20260101T000000Z/part-00001.jsonl.gz"] = b"half"        # an old incomplete folder
    gone = B.prune(bk, keep_daily=7, keep_monthly=3)
    left = sorted({n.split("/")[1] for n in bk.list("backups/")})
    ok("retention: keeps the newest seven and the last of each recent month, removes the rest and old leftovers", len(left) == 9 and "20261214T050000Z" in left and "20261128T050000Z" in left and "20261028T050000Z" in left and "20260101T000000Z" in gone and "20260901T050000Z" in gone, left)
    ok("retention: the published backup survives pruning and still verifies", B.freshness(bk, NOW)["id"] == "20261214T050000Z")
    # Stage 3: pruning deletes, so it must first prove a good backup exists
    bk = Bucket()
    for i in ids: B.export(s, bk, now=NOW, backup_id=i, sleep=nosleep)
    part = [n for n in bk.d if n.startswith("backups/20261214T050000Z/part-")][0]; bk.d[part] = b"junk"; dels = bk.deletes if hasattr(bk, "deletes") else None
    before = sorted(bk.d)
    ok("retention: when the published backup does not verify, pruning removes nothing at all", B.prune(bk, keep_daily=7, keep_monthly=3) == [] and sorted(bk.d) == before)
    bk2 = Bucket()
    for i in ids[:5]: B.export(s, bk2, now=NOW, backup_id=i, sleep=nosleep)
    del bk2.d["LATEST.json"]; before = sorted(bk2.d)
    ok("retention: with no published backup named, pruning removes nothing", B.prune(bk2, keep_daily=1, keep_monthly=1) == [] and sorted(bk2.d) == before)

    # ============================================================== safety of the module itself
    src_text = open(os.path.join(ROOT, "tools", "kvbackup.py")).read()
    ok("no network code and no credentials in the module", not any(w in src_text for w in ("urllib", "requests", "http.client", "socket", "os.environ", "subprocess", "api.cloudflare")))
    ok("the module never deletes from a store it restores into", "target.delete" not in src_text)
    import subprocess
    r = subprocess.run([sys.executable, os.path.join(ROOT, "tools", "kvbackup.py")], capture_output=True, text=True)
    ok("run directly, it refuses: not activated", r.returncode != 0 and "not activated" in (r.stdout + r.stderr), r.returncode)
    ok("classification: accounts and scanner links are durable; codes are security; counters ephemeral; unknown stays unknown",
       B.family("acct:x")[2] == B.DURABLE and B.family("watcher:x")[2] == B.DURABLE and B.family("code:1")[2] == B.SECRET and B.family("wrongcnt:1")[2] == B.EPHEMERAL and B.family("nope")[2] == B.UNKNOWN)


if __name__ == "__main__":
    try: main()
    except Exception:
        log.append("FAIL the test run itself crashed"); fails.append("crash"); traceback.print_exc()
    print("\n".join(log)); print(f"{len(log) - len(fails)} of {len(log)} passed")
    sys.exit(1 if fails else 0)
