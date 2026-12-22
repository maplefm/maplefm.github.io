"""The sealed key copy against the jobs' own code, with made-up keys: a copy sealed by tools/scanvault.py and one by
tools/streamvault.py open with tools/keycopy/open-backup.mjs and nothing but the sealed file and the recovery key. Then
planted faults: each breaks one safety rule in a scratch copy and tests/key-copy.mjs must FAIL on a check (a crash doesn't
count).  Run: python3 tests/key-copy-real.py   (needs cryptography and Node)"""
import gzip, json, os, shutil, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
KEY = "made-up-key-for-the-test-1"
os.environ["INBOX_KEY"] = KEY
sys.path.insert(0, os.path.join(ROOT, "tools"))
import scanvault, streamvault
bad = 0
def ok(what, x, seen=""):
    global bad
    print(("  ok " if x else "FAIL ") + what + ("" if x else "  saw: %s" % str(seen)[:300])); bad += not x
def node(code): return subprocess.run(["node", "--input-type=module", "-e", code], cwd=ROOT, capture_output=True, text=True, timeout=60).stdout

d = tempfile.mkdtemp()
try:
    made = json.loads(node("import {makeRecoveryKey} from './worker-backup/src/seal.js'; import {sealKey} from './tools/keycopy/keycopy.mjs';"
                           "const o=await makeRecoveryKey(), s=await makeRecoveryKey(); console.log(JSON.stringify({o, s, f: await sealKey(%s,[o.pub],{made:'x'})}))" % json.dumps(KEY)))
    json.dump(made["f"], open(d + "/sealed.json", "w"))
    text, files = '{"day":"2026-12-01"}\n{"r":{"i":"Synthetic Hat"}}\n', []
    for name, mod in (("2026-12-01.v1-0123456789.jsonl.gz.enc", scanvault), ("2026-12-02.v3-abcdef0123.jsonl.gz.enc", streamvault.S)):
        open(os.path.join(d, name), "wb").write(mod.seal(name[:10], gzip.compress(text.encode()))); files.append(os.path.join(d, name))
    cmd = lambda key, out, fs: subprocess.run(["node", ROOT + "/tools/keycopy/open-backup.mjs", d + "/sealed.json", out] + fs, input=key + "\n", capture_output=True, text=True, timeout=60)
    r = cmd(made["o"]["key"], d + "/out", files)
    ok("copies sealed by the jobs' own code open with the sealed file and the recovery key alone", r.returncode == 0 and all(open(os.path.join(d, "out", os.path.basename(f)[:-7])).read() == text for f in files), r.stdout + r.stderr)
    ok("nothing it prints shows a key", KEY not in r.stdout + r.stderr and made["o"]["key"] not in r.stdout + r.stderr)
    r = cmd(made["o"]["key"], d + "/out", files); ok("a second run replaces nothing", r.returncode == 1 and r.stdout.count("left as it is") == 2, r.stdout)
    r = cmd(made["s"]["key"], d + "/out2", files); ok("another recovery key opens nothing", r.returncode == 1 and not os.path.exists(d + "/out2"), r.stdout + r.stderr)
    os.environ["INBOX_KEY"] = "another-made-up-key"; f = d + "/2026-12-03.v1-0123456789.jsonl.gz.enc"; open(f, "wb").write(scanvault.seal("2026-12-03", gzip.compress(text.encode())))
    r = cmd(made["o"]["key"], d + "/out3", [f]); ok("a copy locked with another key is said not to open", r.returncode == 1 and "does not open" in r.stdout, r.stdout)
finally: shutil.rmtree(d, ignore_errors=True)

J, K, O, W = "tools/keycopy/seal-job.mjs", "tools/keycopy/keycopy.mjs", "tools/keycopy/owner-keys.mjs", ".github/workflows/key-copy.yml"
F = [("a wrong key is sealed", J, "if (!(await sampleOpens(key, { name: e.key, blob })))", "if (false)"),
     ("only the scans are tried", J, ', ["stream copy", "archive/streams/"]', ""),
     ("only the oldest copy is tried", J, "[days.at(-1), days[0]]", "[days[0]]"),
     ("only the newest copy is tried", J, "[days.at(-1), days[0]]", "[days.at(-1)]"),
     ("the throwaway lock is stored too", J, "f.locks = f.locks.filter((l) => l.to === to); if (f.locks.length !== 1)", "if (!f.locks.length)"),
     ("the throwaway lock is not taken out", J, "f.locks = f.locks.filter((l) => l.to === to); ", ""),
     ("requests may be passed on to another address", J, '{ ...o, redirect: "error", ', "{ ...o, "),
     ("the stored file is not read back", J, "if (!back || !same(back, body))", "if (false)"),
     ("error text is passed on", J, 'new Stop(what + " failed")', "new Stop(what + e.message)"),
     ("the key is logged", J, 'log("sealed to the recovery key', 'log(key + "sealed to the recovery key'),
     ("a hash of the key is in the file", K, "id, name: NAME, made, tested,", "id, name: NAME, made, tested, check: await sha256(te.encode(key)),"),
     ("the file shows the key's length", K, "const full = new Uint8Array(SIZE).fill(32); full.set(body);", "const full = body;", " || unb64(l.ct).length !== SIZE + 16", ""),
     ("the key is trimmed before sealing", K, "JSON.stringify({ name: NAME, key })", "JSON.stringify({ name: NAME, key: key.trim() })"),
     ("the archive only", J, '["the private bucket", store, "archive/keys/" + name], ', ""),
     ("stored under one fixed name", J, '"-" + (await sha256(body)).slice(0, 10)', '"-x"'),
     ("a refusal counts as a missing file", J, 'if (r.status === 404) return null; if (!r.ok) throw new Error("get")', "if (!r.ok) return null"),
     ("the pump's branch is used", J, 'BRANCH = "key-copy"', 'BRANCH = "live"'),
     ("an unexpected line is printed as it is", J, '"(a line was held back)"', "line"),
     ("the job prints past the filter", J, "log: (x) => console.log(plain(x)) });", "log: (x) => console.log(x + e.ARCHIVE_TOKEN) });"),
     ("any commit may run", W, " && inputs.commit == github.sha", ""),
     ("anyone may start it", W, "github.actor == github.repository_owner && ", ""),
     ("it may be re-run", W, " && github.run_attempt == 1", ""),
     ("any branch may run", W, "github.ref == 'refs/heads/main' && ", ""),
     ("it starts on a push", W, "  workflow_dispatch:", "  push:\n  workflow_dispatch:"),
     ("someone else's code runs in the job", W, "    steps:\n", "    steps:\n      - uses: actions/checkout@v4\n"),
     ("any recovery key is called right", O, "eq(x, probe), () => false", "eq(x, probe), () => true"),
     ("any signing key is called right", O, "if (await S.verify(RSA, pub, await S.sign(RSA, k, probe), probe))", "if (k)"),
     ("locked to another key", "worker-backup/src/key.js", "CFMPUB1-BGeK6VVm6qai", "CFMPUB1-BGeK6VVm6qaj")]
def one(f):
    name, file, *swaps = f; d = tempfile.mkdtemp()
    try:
        for x in ("worker-backup", "tools/keycopy", ".github/workflows", "download/source"): shutil.copytree(os.path.join(ROOT, x), os.path.join(d, x), ignore=shutil.ignore_patterns("node_modules"))
        os.mkdir(d + "/tests"); shutil.copy(ROOT + "/download/version.json", d + "/download"); shutil.copy(ROOT + "/tests/key-copy.mjs", d + "/tests"); shutil.copy(ROOT + "/worker-backup/package.json", d)
        p = os.path.join(d, file); s = open(p).read()
        for a, b in zip(swaps[::2], swaps[1::2]):
            if s.count(a) != 1: return name, "NOT PLANTED", ""
            s = s.replace(a, b)
        open(p, "w").write(s)
        r = subprocess.run(["node", d + "/tests/key-copy.mjs"], capture_output=True, text=True, timeout=120)
        fails = [l for l in r.stdout.splitlines() if l.startswith("FAIL")]
        return name, "caught" if fails and " checks passed" not in r.stdout else ("CRASHED" if r.returncode else "MISSED"), fails[0][:110] if fails else r.stderr[-200:]
    finally: shutil.rmtree(d, ignore_errors=True)
with ThreadPoolExecutor(3) as ex: out = list(ex.map(one, F))
for n, s, x in out: print("%-12s %s | %s" % (s, n, x))
miss = [n for n, s, _ in out if s != "caught"]; print("%d planted, %d not caught" % (len(out), len(miss)))
sys.exit(1 if bad or miss else 0)
