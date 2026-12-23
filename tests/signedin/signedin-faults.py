"""Planted faults for the signed-in rig (Cycle 6). Each fault is one edit to a copy of the real Worker; the suite must fail
the named check for it, and must not crash (a crash never counts as a catch).
    python3 tests/signedin/signedin-faults.py"""
import os, re, shutil, subprocess, sys, tempfile
REPO = os.environ.get("REPO") or os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
W = "worker/src/index.js"
FAULTS = [
    ("no-deal-hold", "worker/src/hold.js", "if (!r || r.k === \"b\") return false;", "return false;", "2. visitor: no fresh deal"),
    ("every-member-is-club", W, "const club = acct ? await isClub(acct, env) : false;", "const club = !!acct;", "2. member: no fresh deal"),
    ("locked-not-refused", W, 'if (acct && acct.locked) return json({ error: "locked" }, 403, { "Cache-Control": "no-store" });', "", "2. locked account: refused"),
    ("expiry-ignored", W, "return id && Number(exp) >= now() ? id : null;", "return id || null;", "2. expired: no fresh deal"),
    ("signature-not-checked", W, "  return diff ? null : payload;", "  return payload;", "1. /me as forged"),
    ("zenith-held-on-windia-prices", W, 'const z = world === "Zenith" ? "-zenith" : "", named = await archNamed(env)', 'const z = "", named = await archNamed(env)', "3. Zenith visitor"),
    ("kofi-role-forgotten", W, '["club", "mega deals"].includes(x.name.toLowerCase())', '["club"].includes(x.name.toLowerCase())', "2. tiger: the fresh deals are there"),
    ("tier-role-opens-it", W, '["club", "mega deals"].includes(x.name.toLowerCase())', '["club", "mega deals", "tiger"].includes(x.name.toLowerCase())', "2. tierOnly: no fresh deal"),
    ("total-opens-listings", W, "  if (isAdmin(a, env)) return true;\n  const ids", "  if (isAdmin(a, env) || (a.kofiTotal || 0) >= 100) return true;\n  const ids", "2. $100 in total without a role"),
    ("club-fast-lane-open", W, "if (!acct || acct.locked || !(await isClub(acct, env))) return publicFast(env, world);", "if (!acct || acct.locked) return publicFast(env, world);", "4. fast lane, member without Club"),
    ("mega-feed-no-24h", W, "x.t && t - x.t <= 86400 && once(x))", "x.t && once(x))", "6. Mega Deals: Club, Ko-fi and admin get the last 24 hours only"),
]
caught = 0
for name, f, old, new, want in FAULTS:
    d = tempfile.mkdtemp()
    shutil.copytree(os.path.join(REPO, "worker"), os.path.join(d, "worker"))
    os.makedirs(os.path.join(d, "tests")); shutil.copytree(os.path.join(REPO, "tests", "signedin"), os.path.join(d, "tests", "signedin"))
    p = os.path.join(d, f); s = open(p).read()
    if s.count(old) != 1: print("SETUP   %-30s the line to change is not there once (%d)" % (name, s.count(old))); continue
    open(p, "w").write(s.replace(old, new))
    r = subprocess.run(["node", "--experimental-sqlite", os.path.join(d, "tests", "signedin", "signedin.mjs")], capture_output=True, text=True, timeout=180)
    out = r.stdout
    crashed = r.returncode not in (0, 1) or not re.search(r"(all passed|\d+ failed)\s*$", out.strip())
    named = any(l.startswith("FAIL " + want) for l in out.splitlines())
    hit = named and not crashed
    caught += hit
    print("%-7s %-30s named=%s crashed=%s failing=%d" % ("CAUGHT" if hit else "MISSED", name, named, crashed, sum(l.startswith("FAIL") for l in out.splitlines())))
    shutil.rmtree(d, ignore_errors=True)
print("%d of %d planted faults caught by the named check (a crash never counts)" % (caught, len(FAULTS)))
sys.exit(0 if caught == len(FAULTS) else 1)
