"""Planted faults for protected shared links (owner directive Dec 22 2026, section 14). Each mutant must make the matching
test fail (exit 1, FAIL line, no crash). Worker mutants run tests/protected-links-worker.mjs against a changed copy of
worker/src (WORKER_SRC); pump mutants run tests/zenith-fast.py against a changed copy of tools/discord.py.
Run: python3 tests/protected-links-faults.py"""
import os, shutil, subprocess, sys, tempfile
REPO = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
W = [  # (name, file, from, to)
 ("hold ignored", "index.js", "held = isHeld(rec.sold", "held = false && isHeld(rec.sold"),
 ("a locked member sees a held deal", "index.js", "open = !!(acct && !acct.locked && await", "open = !!(acct && await"),
 ("any signed-in visitor sees a held deal", "index.js", "!acct.locked && await (D.isClub || isClub)(acct, env));", "!acct.locked);"),
 ("hold measured one minute short", "index.js", ": row, R.table, R.posts, nowS, looks ? looks.came : 0, looks)", ": row, R.table, R.posts, nowS + 60, looks ? looks.came : 0, looks)"),
 ("another copy of the listing forgotten", "index.js", ": row, R.table, R.posts, nowS, looks ? looks.came : 0, looks)", ": row, R.table, R.posts, nowS)"),
 ("the link keeps its own clock", "hold.js", "Math.max(r.t || nowS, looks.last)", "r.t || nowS"),
 ("only sold links are checked", "index.js", "held = isHeld(rec.sold", "held = !!rec.sold && isHeld(rec.sold"),
 ("a link marked sold always opens", "index.js", "held = isHeld(rec.sold", "held = !rec.sold && isHeld(rec.sold"),
 ("a sold link is held like an open one", "index.js", "isHeld(rec.sold && R.table ? Object.assign({ so: true }, row) : row, R", "isHeld(row, R"),
 ("a sold link opens when nothing can be read", "index.js", "isHeld(rec.sold && R.table ?", "isHeld(rec.sold ?"),
 ("a held answer says it sold", "index.js", "sold: open && !!rec.sold", "sold: !!rec.sold"),
 ("held answer still names the price", "index.js", "else { out.held = true;", "else { out.held = true; out.p = rec.p || 0;"),
 ("codes too short to resist guessing", "index.js", "new Uint8Array(12)", "new Uint8Array(3)"),
 ("codes not random", "index.js", "const b = crypto.getRandomValues(new Uint8Array(12));", "const b = new Uint8Array(12);"),
 ("no limit on guessing", "index.js", '("lk:" + ip, 60, 600)', '("lk:" + ip, 1e9, 600)'),
 ("code shape not checked", "index.js", 'if (!LINK_CODE.test(code || "")) return json({ error: "not found" }, 404, H);', ""),
 ("Zenith pump codes not found", "index.js", 'for (const w of ["Windia", "Zenith"]) {\n      const feed = (await rule(w)).feed', 'for (const w of ["Windia"]) {\n      const feed = (await rule(w)).feed'),
 ("Zenith code opens as Windia", "index.js", "rec = { item: d.item, w, s: d.s", 'rec = { item: d.item, w: "Windia", s: d.s'),
 ("a code from the feed waits from the post, not the scan", "index.js", "q: d.q, t: d.start || d.t, sold", "q: d.q, t: d.t, sold"),
 ("answer can be cached", "index.js", 'const H = { "Cache-Control": "no-store" };', "const H = {};"),
 ("codes kept forever", "index.js", "x: linkStats(rec.x) }), { expirationTtl: 30 * DAY });", "x: linkStats(rec.x) }), {});"),
 ("watch DM link names seller and price", "index.js", 'o.code ? "&L=" + o.code : (', '(o.code ? "&L=" + o.code : "") + ('),
 ("watch DM built from seller and price", "index.js", 'url: siteLink("watch", d.world, { item: d.item, t: d.t, code: await linkCode(env, { item: d.item, w: d.world, s: d.s, p: d.p, ask: d.ask, q: d.q, t: d.start || d.t }) })', 'url: siteLink("watch", d.world, { item: d.item, s: d.s, p: d.p, t: d.t })'),
 ("stat alert link names seller and price", "alerts.js", 'code ? "&L=" + code : (', '(code ? "&L=" + code : "") + ('),
]
P = [
 ("mega post link names seller and price", 'board_link("mega", r.get("i"), t=now, code=lid)', 'board_link("mega", r.get("i"), r.get("s"), r["p"], t=now)'),
 ("link builder adds seller and price beside the code", 'if code: u += f"&L={code}"\n    else:\n', 'if code: u += f"&L={code}"\n    if True:\n'),
 ("feed forgets the code", 'e["start"], e["lid"] = when["start"], lid', 'e["start"] = when["start"]'),
]
res = []
def run(cmd, env=None):
    r = subprocess.run(cmd, capture_output=True, text=True, env=env, cwd=REPO)
    out = r.stdout + r.stderr
    crash = "Traceback" in out or "FAIL crashed" in out or ("Error" in r.stderr and "FAIL" not in r.stdout)
    return r.returncode == 1 and "FAIL" in r.stdout and not crash, r, crash
for name, f, a, b in W:
    d = tempfile.mkdtemp(); shutil.copytree(os.path.join(REPO, "worker/src"), d + "/src")
    p = d + "/src/" + f; s = open(p).read(); assert s.count(a) == 1, name
    open(p, "w").write(s.replace(a, b))
    ok, r, crash = run(["node", "tests/protected-links-worker.mjs"], dict(os.environ, WORKER_SRC=d + "/src"))
    res.append(ok); fl = [l for l in r.stdout.splitlines() if l.startswith("FAIL")]
    print(("caught " if ok else "MISSED ") + name + (" | " + fl[0][:110] if ok else " | exit %d crash %s" % (r.returncode, crash)))
for name, a, b in P:
    d = tempfile.mkdtemp(); shutil.copytree(REPO, d + "/r", ignore=shutil.ignore_patterns(".git", "node_modules", "data", "item", "training", "assets"))
    p = d + "/r/tools/discord.py"; s = open(p).read(); assert s.count(a) == 1, name
    open(p, "w").write(s.replace(a, b))
    r = subprocess.run([sys.executable, d + "/r/tests/zenith-fast.py"], capture_output=True, text=True, cwd=d + "/r")
    crash = "Traceback" in r.stdout + r.stderr
    ok = r.returncode != 0 and not crash and "FAIL" in r.stdout + r.stderr
    res.append(ok)
    print(("caught " if ok else "MISSED ") + name + ("" if ok else " | exit %d crash %s | %s" % (r.returncode, crash, (r.stdout + r.stderr)[-200:])))
print("%d of %d planted faults caught" % (sum(res), len(res)))
sys.exit(0 if all(res) else 1)
