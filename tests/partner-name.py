"""The partner feed's name, with no install tag in public files (Dec 20 2026, P8).

The site takes scans filed under "Partner" or "VioletScanner" as the owner's partner feed: the board trusts them as fact
(sure()) and keeps them off the ladder, and accuracy.py, health.py and sourcewatch.py set them apart. So:
  1. only the partner's own install may show under those names, in the Worker (simple inbox and fast lane) and in the
     pump (tools/inbox.py); anyone else who sends one gets "-<tag>" added;
  2. the partner's install is found by a fingerprint of its hashed id, never by its install tag, and the Worker and the
     pump hold the same table;
  3. data/ranks.json says whose ladder the partner's scans count for by name, never by tag (tools/ranks.py), and the
     board reads it that way, still reading a ranks.json from before the change.
Every scanner here is made up. Real install tags never appear in this file."""
import hashlib, json, os, re, shutil, subprocess, sys, tempfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(ROOT, "tools"))
import inbox

fails = []
def ok(n, c, x=""):
    print(("ok   " if c else "FAIL ") + n + ("" if c else " | " + str(x)))
    if not c: fails.append(n)

def fp(hid): return hashlib.sha256(("clubfm-show-as:" + hid).encode()).hexdigest()
PARTNER = "9c9c0123456789ab"   # made-up hashed ids
OTHER = "1a2b3c4d5e6f7a8b"
EARLY = "0000aaaabbbbcccc"     # sorts before the partner: before Dec 20 it could take the bare name in a clash

def read(p): return open(os.path.join(ROOT, p), encoding="utf-8").read()
def table(src, pat):
    m = re.search(pat, src)
    return json.loads(m.group(1)) if m else None

# ---- 2. one fingerprint table, the same in the Worker and the pump, and no tag-keyed table anywhere
w_names = read("worker/src/names.js")
t_worker = table(w_names, r"export const SHOW_AS = (\{[^}]*\});")
t_pump = table(read("tools/inbox.py"), r"\nSHOW_AS = (\{[^}]*\})\n")
ok("the Worker and the pump each have a SHOW_AS table", isinstance(t_worker, dict) and isinstance(t_pump, dict))
ok("the two tables are the same", t_worker == t_pump, (len(t_worker or {}), len(t_pump or {})))
ok("keyed by 64-hex fingerprints, naming only the partner's names",
   bool(t_worker) and all(re.fullmatch(r"[0-9a-f]{64}", k) and v in ("Partner", "VioletScanner") for k, v in t_worker.items()))
tagtab = re.compile(r"""(SHOW_AS|RANK_AS|OFF_LADDER)\s*=\s*\{\s*["'][0-9a-f]{4}["']""")
code = ["worker/src/" + f for f in sorted(os.listdir(os.path.join(ROOT, "worker", "src"))) if f.endswith(".js")] + \
       ["tools/inbox.py", "tools/ranks.py", "assets/board.js", "assets/board.min.js"]
hit = [f for f in code if tagtab.search(read(f))]
ok("no name table keyed by install tag in the Worker, the pump, ranks.py or the board", not hit, hit)
idx, fast = read("worker/src/index.js"), read("worker/src/fast.js")
ok("the simple inbox names its posts through shownName", "nm: shown," in idx and "shownName(b.source, myHid, sha256hex)" in idx)
ok("the fast lane names its rows through shownName", re.search(r"const nm = String\(await shownName\(", fast) is not None)

# ---- 1a. the pump (tools/inbox.py)
inbox.SHOW_AS[fp(PARTNER)] = "Partner"
try:
    cases = [
        (("SomeTool", PARTNER), "Partner"), (("", PARTNER), "Partner"), (("Partner", PARTNER), "Partner"),
        (("Partner", OTHER), "Partner-1a2b"), (("VioletScanner", OTHER), "VioletScanner-1a2b"),
        ((" partner ", OTHER), "partner-1a2b"), (("PARTNER", OTHER), "PARTNER-1a2b"), (("Partner!", OTHER), "Partner-1a2b"),
        (("pebblo", OTHER), "pebblo"), (("Maya", OTHER), "Maya-1a2b"), (("", OTHER), "Guest-1a2b"),
    ]
    bad = [(a, want, inbox.clean_name(*a)) for a, want in cases if inbox.clean_name(*a) != want]
    ok("pump: only the partner's install shows as Partner; others sending its names get their tag", not bad, bad)
    ok("pump: a linked account can't take the partner's names either", inbox.clean_name("Partner", OTHER, True) == "Partner-1a2b",
       inbox.clean_name("Partner", OTHER, True))
    ok("pump: a linked crew name is still kept (unchanged)", inbox.clean_name("Maya", OTHER, True) == "Maya")
    # the whole publish step: a scanner that sorts first and calls itself Partner no longer takes the bare name
    row = {"s": "shopkeep", "i": "Work Gloves", "p": 1000, "q": 1, "t": 1795900000}
    def me(nm): return {"nm": nm, "docs": {"2026-12-20|watcher-shop": {"at": "2026-12-20T00:00:00+00:00", "rows": {"k1": dict(row)}}}}
    st = {"ids": {EARLY: me("Partner"), PARTNER: me("Whatever")}}
    try:
        docs = inbox.publish(st)
        who = {d.get("inbox", "")[:4]: d.get("who") for d in docs if isinstance(d, dict)}
        ok("pump publish: the partner is Partner, the early impostor is Partner-0000", who.get("9c9c") == "Partner" and who.get("0000") == "Partner-0000", who)
    except Exception as e:
        ok("pump publish runs on made-up state", False, "%s: %s" % (type(e).__name__, e))
finally:
    inbox.SHOW_AS.pop(fp(PARTNER), None)
ok("pump: without the fingerprint, the made-up partner is an ordinary scanner", inbox.clean_name("Partner", PARTNER) == "Partner-9c9c")

# ---- 1b. the Worker (worker/src/names.js), run in node
js = r"""
import { shownName, SHOW_AS } from %s;
const sha = async (s) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");
SHOW_AS[await sha("clubfm-show-as:" + "%s")] = "Partner";
const out = {};
for (const [nm, hid] of %s) out[nm + "|" + hid] = await shownName(nm, hid, sha);
console.log(JSON.stringify(out));
""" % (json.dumps("file://" + os.path.join(ROOT, "worker", "src", "names.js")), PARTNER,
       json.dumps([["SomeTool", PARTNER], ["Partner", OTHER], ["VioletScanner", OTHER], [" partner ", OTHER], ["PARTNER", OTHER],
                   ["pebblo", OTHER], ["", OTHER], ["constructor", OTHER], ["Partner", EARLY]]))
want = {"SomeTool|" + PARTNER: "Partner", "Partner|" + OTHER: "Partner-1a2b", "VioletScanner|" + OTHER: "VioletScanner-1a2b",
        " partner |" + OTHER: "partner-1a2b", "PARTNER|" + OTHER: "PARTNER-1a2b", "pebblo|" + OTHER: "pebblo", "|" + OTHER: "",
        "constructor|" + OTHER: "constructor", "Partner|" + EARLY: "Partner-0000"}
r = subprocess.run(["node", "--input-type=module", "-e", js], capture_output=True, text=True, timeout=60)
try: got = json.loads(r.stdout.strip().splitlines()[-1])
except Exception: got = None
ok("Worker: the names module runs", got is not None, (r.stderr or r.stdout)[-300:])
if got is not None:
    bad = {k: (v, got.get(k)) for k, v in want.items() if got.get(k) != v}
    ok("Worker: only the partner's install shows as Partner; others sending its names get their tag", not bad, bad)

# ---- 3a. tools/ranks.py writes "as" by name, keeps names through a quiet spell, and drops an old tag-keyed table
tmp = tempfile.mkdtemp(prefix="partner-name-")
try:
    shutil.copytree(os.path.join(ROOT, "tools"), os.path.join(tmp, "tools"))
    os.makedirs(os.path.join(tmp, "worker", "src")); shutil.copy(os.path.join(ROOT, "worker", "src", "hold.js"), os.path.join(tmp, "worker", "src"))      # the head start's rules, which ranks.py reads
    os.makedirs(os.path.join(tmp, "data"))
    json.dump({"unpaid_tags": ["9c9c"], "rank_as": {"9c9c": "Maya"}}, open(os.path.join(tmp, "data", "pay.json"), "w"))
    scans = os.path.join(tmp, "scans"); os.makedirs(scans)
    def scan(who, tag, at, n):
        return {"who": who, "inbox": tag, "at": at, "src": "watcher-shop",
                "rows": [{"s": "seller%d" % i, "i": "Work Gloves", "p": 1000 + i, "so": True, "t": 1795900000 + i} for i in range(n)]}
    def run(docs, prior=None):
        json.dump(docs, open(os.path.join(scans, "inbox.json"), "w"))
        out = os.path.join(tmp, "ranks.json")
        if prior is not None: json.dump(prior, open(out, "w"))
        elif os.path.exists(out): os.remove(out)
        p = subprocess.run([sys.executable, os.path.join(tmp, "tools", "ranks.py"), scans, out], capture_output=True, text=True, timeout=120)
        try: return json.load(open(out)), p
        except Exception: return None, p
    led, p = run([scan("Partner", "9c9c", "2026-12-20T05:00:00+00:00", 3), scan("pebblo", "1a2b", "2026-12-20T05:00:00+00:00", 2)],
                 {"who": {}, "as": {"9c9c": "Maya"}})
    ok("ranks.py runs on made-up scans", led is not None, (p.stderr or p.stdout)[-300:])
    if led is not None:
        ok("ranks.json says whose ladder by name: {Partner: Maya}", led.get("as") == {"Partner": "Maya"}, led.get("as"))
        ok("no install tag left as a key in ranks.json 'as' (an old tag-keyed entry is dropped)",
           not any(re.fullmatch(r"[0-9a-f]{4}", k) for k in led.get("as", {})), led.get("as"))
        ok("the partner's sales still count for Maya, not under Partner", "Maya" in led.get("who", {}) and "Partner" not in led.get("who", {}),
           sorted(led.get("who", {})))
        led2, p = run([scan("pebblo", "1a2b", "2026-12-20T06:00:00+00:00", 4)], led)
        ok("a run with no partner scans keeps the name entry", led2 is not None and led2.get("as") == {"Partner": "Maya"}, led2 and led2.get("as"))
finally:
    shutil.rmtree(tmp, ignore_errors=True)

# ---- 3b. the board's rankAs reads the name table, and an older tag-keyed one
src = read("assets/board.js")
m = re.search(r"\n\s*function rankAs\(s\) \{[^\n]*\}", src)
ok("board.js has rankAs", m is not None)
if m:
    js = "const out = [];\nfor (const [ranks, s] of %s) { const RANKS = ranks; out.push((function () { %s; return rankAs(s); })()); }\nconsole.log(JSON.stringify(out));" % (
        json.dumps([
            [{"as": {"Partner": "Maya"}}, {"who": "Partner", "inbox": "9c9cabcd"}],
            [{"as": {"Partner": "Maya"}}, {"who": "Partner-1a2b", "inbox": "1a2b3c4d"}],
            [{"as": {"Partner": "Maya"}}, {"who": "pebblo", "inbox": "fast-1a2b3c4d"}],
            [{"as": {"Partner": "Maya"}}, {"who": "constructor"}],
            [{"as": {"Partner": "Maya"}}, {"who": "__proto__"}],
            [{"as": {"9c9c": "Maya"}}, {"who": "Partner", "inbox": "fast-9c9cabcd"}],
            [{"as": {"9c9c": "Maya"}}, {"who": "pebblo", "inbox": "1a2b3c4d"}],
            [None, {"who": "Partner"}], [{}, {"who": "Partner"}], [{"as": {"Partner": "Maya"}}, None],
        ]), m.group(0))
    r = subprocess.run(["node", "-e", js], capture_output=True, text=True, timeout=60)
    try: got = json.loads(r.stdout.strip().splitlines()[-1])
    except Exception: got = None
    want = ["Maya", "", "", "", "", "Maya", "", "", "", ""]
    ok("board: the Partner's live scans count for Maya by name, an older tag table still works, nobody else is moved", got == want, (got, r.stderr[-200:]))

sys.exit(1 if fails else 0)
