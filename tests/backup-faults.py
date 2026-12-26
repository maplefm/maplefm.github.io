"""Planted faults for the accounts backup: each breaks one safety rule in a scratch copy, and tests/backup-worker.mjs must
FAIL on a check (a crash doesn't count).  Run: python3 tests/backup-faults.py"""
import os, shutil, subprocess, sys, tempfile
from concurrent.futures import ThreadPoolExecutor
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
F = [("parts are not read back", "copy.js", "let n = 0;\n  for (const p of parts) {", "let n = records;\n  for (const p of []) {"),
     ("quest logs forgotten", "kinds.js", " quests: build: alerts:", " alerts:"),
     ("a new kind, named through a variable, is missed", "kinds.js", "dmwait: dm-off:", "dmwait:"),
     ("newer trades not counted", "open.js", ".filter((x) => !was.has(x)).length", ".length * 0"),
     ("every entry counts as newer", "open.js", "!was.has(x)", "true"),
     ("newer trades in the database missed", "open.js", 'k !== "settings:" && k !== "settings"', 'k !== "settings:"'),
     ("newer trades in the accounts store missed", "open.js", 'k !== "settings:" && k !== "settings"', 'k !== "settings"'),
     ("the sell list is not looked at", "open.js", 'NOTED = ["fm-trades", "fm-sell"]', 'NOTED = ["fm-trades"]'),
     ("another order of fields counts as a change", "open.js", "Object.keys(x).sort()", "Object.keys(x)"),
     ("nothing is shown before it is written over", "open.js", "if (show) await show(over); ", ""),
     ("shown only after it was kept", "open.js", 'if (show) await show(over); if (!apply) return rep;\n  if (over.length) { if (!keep) bad("nothing_kept"); await keep(over); }', 'if (!apply) { if (show) await show(over); return rep; }\n  if (over.length) { if (!keep) bad("nothing_kept"); await keep(over); } if (show) await show(over);'),
     ("unknown kinds copied silently", "kinds.js", ': ["?", "unknown"]', ': ["?", "copy"]'),
     ("codes copied", "kinds.js", '"code: tb:apptoken", "code"', '"code: tb:apptoken", "copy"'),
     ("parts can be written over", "copy.js", "blob, create())))", "blob)))"),
     ("shrinking not noticed", "copy.js", "prev ? concerns(prev, man) : []", "[]"),
     ("old copies deleted during a review", "index.js", "if (whole(man)) await tidy", "await tidy"),
     ("retention keeps only 14 days", "copy.js", "KEEP_ALL = 31 * DAY", "KEEP_ALL = 14 * DAY"),
     ("no limit on deletions in a run", "index.js", ".slice(0, 8), have", ", have"),
     ("a failed run leaves no mark", "index.js", 'await mark(id + ".failed-" + why);', ""),
     ("error text kept in the marker", "index.js", 'e instanceof Stop ? e.why : "error_" + at.step', "String(e.message || e)"),
     ("error text of an outage passed on", "copy.js", "throw new Stop(what);", "throw new Stop(e.message);"),
     ("stored copies not hashed again", "index.js", "!== p.sha256) { ok = false; break; }", "=== 0) { ok = false; break; }"),
     ("late accounts missed", "copy.js", "await read(late, second);", ""),
     ("only the first page of rows read", "copy.js", "if (rows.length < step) break;", "break;"),
     ("lapsed records put back", "open.js", "if (r.exp && r.exp <= now + 300) { rep.lapsed++; continue; }", ""),
     ("an old page refuses a copy with newer kinds", "open.js", "const name = matchKind(r.k, names);", 'const [name] = keyKind(r.k);'),
     ("counts by kind not compared", "open.js", "kinds[x] !== (m.kinds[x] || {}).n", "false"),
     ("a sign-in code in a copy is let through", "open.js", ' || keyKind(r.k)[1] === "code"', ""),
     ("a kind the copy doesn't name is let through", "open.js", "if (!name || ", "if ("),
     ("a table the copy doesn't name is let through", "open.js", ' || (!r.sql && !m.kinds["d1." + r.t])', ""),
     ("the database's own tables are let through", "open.js", " || /^(sqlite_|_cf_|d1_)/.test(r.t)", ""),
     ("a newer kind kept before a restore can't be opened", "open.js", 'keyKind(r.k)[1] === "unknown" ? r.k.replace(/:.*/s, ":") : ', ""),
     ("old copies deleted while copies are incomplete", "index.js", "if (whole(man)) await tidy", 'if (man.state !== "review") await tidy'),
     ("what is left out is not counted in the marker", "index.js", "if (lacks.records || lacks.tables) await mark", "if (false) await mark"),
     ("an incomplete copy called complete", "copy.js", 'm.state === "ok" && !l.records && !l.tables', "true"),
     ("unclassified records not counted as left out", "copy.js", "(m.unread || 0) + (s.unknown || 0)", "(m.unread || 0)"),
     ("a week is kept by its first copy, complete or not", "copy.js", "if (!k || (!good(k) && good(id)))", "if (!k)"),
     ("a damaged copy may stand for its week", "index.js", ' && !names.has(STATUS + id + ".damaged")', ""),
     ("markers of stored copies are cleaned away", "index.js", ' && !have.has(f.key.slice(STATUS.length).split(".")[0])', ""),
     ("dry run writes", "open.js", "if (!apply) return rep;", ""),
     ("restore ignores a damaged part", "open.js", "if (b.length !== p.bytes || (await sha256(b)) !== p.sha256) bad(\"part_damaged\");", ""),
     ("restored list keeps its old save time", "open.js", "j.updated = fresh;", ""),
     ("a restore writes over newer saves without keeping them", "open.js", 'if (over.length) { if (!keep) bad("nothing_kept"); await keep(over); }', ""),
     ("newer saves are kept only after the writing", "open.js", 'if (!keep) bad("nothing_kept"); await keep(over); }', 'if (!keep) bad("nothing_kept"); setTimeout(() => keep(over), 0); }'),
     ("a save during a restore is written over", "open.js", "{ rep.moved++; continue; }", "{ rep.moved++; }"),
     ("a player's pay goes back together with a list", "open.js", "if (LISTS.has(k)) lists.push(r);", "if (LISTS.has(k) || true) lists.push(r);"),
     ("only the main key of a table is looked at", "open.js", "if (!c.length || !c.every(Boolean)) continue;", "continue;"),
     ("a rule for open entries only is used for closed ones too", "open.js", "{ only: x.partial ?", "{ only: false ?"),
     ("a closed entry makes room for an open one", "open.js", '${set.only ? ` AND (${set.only})` : ""}', ""),
     ("bytes that aren't text copied as text", "copy.js", "fatal: true", "fatal: false"),
     ("a saved unreadable character stops the copy", "copy.js", "x = odd && b ? exact(b) : { v: t };", "x = { v: t }; if (b) throw new Stop(\"not_text\");"),
     ("a group too big for one answer stops the copy", "copy.js", "catch { const h = some.length >> 1;", "catch { throw new Stop(\"kv_get\"); const h = some.length >> 1;"),
     ("bytes put back as their written-out form", "open.js", "stored(r), {", "r.v, {"),
     ("one unreadable record costs everybody the copy", "copy.js", "const UNREAD = 5;", "const UNREAD = 0;"),
     ("an outage counts as a few unreadable records", "copy.js", "const UNREAD = 5;", "const UNREAD = 5e9;"),
     ("unreadable records are not said", "copy.js", "skipped.unknown_table || unread ?", "skipped.unknown_table ?"),
     ("raw bytes in a row copied wrongly", "copy.js", '{ unread++; left.push(t.name + " row " + _r); continue; }', "{}"),
     ("five unreadable records count as an outage", "copy.js", "++unread > most", "++unread >= most"),
     ("a lasting fault keeps everybody without a copy", "index.js", ".length >= 2;", ".length >= 2e9;"),
     ("in a lasting fault any part counts as a copy", "copy.js", ".length / 10));", ".length));"),
     ("names of left out records in the open", "copy.js", "man.left = btoa(String.fromCharCode(...await sealPart(dataKey, id, \"left\", te.encode(JSON.stringify(left.slice(0, 1000))))))", "man.left = btoa(left.join()), man.names = left"),
     ("one refused record stops a restore", "open.js", "if (++rep.failed > 20) throw e;", "throw e;"),
     ("damaged settings stop a player's restore", "open.js", "try { j = JSON.parse(r.v); } catch {}", "j = JSON.parse(r.v);"),
     ("a new recovery key waits six hours for its first copy", "index.js", " && !(await otherKey(env, copies[copies.length - 1], pub))", ""),
     ("a copy every hour, as if the key were always new", "index.js", "&& m.key !== now;", ";"),
     ("a list that can't be read counts as a new recovery key", "index.js", "m.key !== now; } catch { return false; }", "m.key !== now; } catch { return true; }"),
     ("any odd key counts as a new recovery key", "index.js", "/^[0-9a-f]{16}$/.test(m.key) && ", ""),
     ("copies locked to another key", "key.js", "CFMPUB1-BJgDBQun26tk", "CFMPUB1-BGeK6VVm6qai"),
     ("an empty store counts as a copy", "copy.js", 'if (!seen.size) throw new Stop("empty_store");', "")]
def one(f):
    name, file, a, b = f; d = tempfile.mkdtemp()
    try:
        for x in ("worker-backup", "worker"): shutil.copytree(os.path.join(ROOT, x), os.path.join(d, x))
        os.mkdir(os.path.join(d, "tests"))
        for x in ("backup-worker.mjs", "backup-fake.mjs"): shutil.copy(os.path.join(ROOT, "tests", x), os.path.join(d, "tests"))
        p = os.path.join(d, "worker-backup", "src", file); s = open(p).read()
        if s.count(a) < 1: return name, "NOT PLANTED", ""
        open(p, "w").write(s.replace(a, b))
        r = subprocess.run(["node", "--no-warnings", "--experimental-sqlite", os.path.join(d, "tests", "backup-worker.mjs")], capture_output=True, text=True, timeout=300)
        fails = [l for l in r.stdout.splitlines() if l.startswith("FAIL")]
        return name, "caught" if fails else ("CRASHED" if r.returncode else "MISSED"), fails[0][:130] if fails else r.stderr[-200:]
    finally: shutil.rmtree(d, ignore_errors=True)
base = one(("the code as it is", "kinds.js", "dmwait:", "dmwait:")); assert base[1] == "MISSED", base      # it has to pass first
with ThreadPoolExecutor(3) as ex: out = list(ex.map(one, F))
for n, s, x in out: print("%-12s %s | %s" % (s, n, x))
bad = [n for n, s, _ in out if s != "caught"]; print("%d planted, %d not caught" % (len(out), len(bad))); sys.exit(1 if bad else 0)
