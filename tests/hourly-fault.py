"""The hourly charts step may fail in any way and the price build still writes everything else (tools/snapshot.py).
Run: python3 tests/hourly-fault.py . [error,exit,crash,hang,loop]   both worlds, made-up scans, about 8 s each. The step's own time limit is 12 s here."""
import json, os, subprocess, sys, tempfile, time
root = os.path.abspath(sys.argv[1]); kinds = (sys.argv[2] if len(sys.argv) > 2 else "error,exit,crash,hang,loop").split(",")
src = open(root + "/tests/held-public.py", encoding="utf-8").read(); here = tempfile.mkdtemp(); keep = sys.argv
sys.argv = ["held-public.py"]; __file__ = root + "/tests/held-public.py"
exec(compile(src[:src.index('PUBLIC = ["snap.json"')], __file__, "exec"))
sys.argv = keep; hp = root + "/tools/hourly.py"; good = open(hp, encoding="utf-8").read(); head = "    now = now or time.time()\n"; assert good.count(head) == 1
BAD = {"error": "    raise ValueError('planted')\n", "exit": "    sys.exit(3)\n", "crash": "    pg.goto('chrome://crash')\n", "hang": "    time.sleep(1000)\n", "loop": "    pg.evaluate('()=>{for(;;){}}')\n"}; bad = 0
try:
    for k in kinds:
        open(hp, "w", encoding="utf-8").write(good.replace(head, head + BAD[k]))
        for w, z in (("windia", ""), ("zenith", "-zenith")):
            d = tempfile.mkdtemp(dir=here); os.makedirs(d + "/data"); now = int(time.time()); rows = [dict(r, w="Zenith") if z else r for r in base_rows(now)]
            json.dump([{"at": time.strftime("%Y-%m-%dT%H:%M:%S+00:00", time.gmtime(now - 10)), "src": "watcher-shop", "who": "Synth", "inbox": "aaaa", "day": "x", "u": 1, "rows": rows}], open(d + "/data/inbox%s.json" % z, "w"))
            json.dump([{"asof": now - 60, "gaps": []}], open(d + "/data/discord_dealfeed%s.json" % z.replace("-", "_"), "w")); json.dump({"at": (now - 360) * 1000, "held": {}}, open(d + "/summary.json", "w"))
            env = dict(os.environ, SALES_LEDGER_DIR=d + "/ledger", HOURLY_LIMIT="12", **({"SNAP_WORLD": "zenith"} if z else {})); env.pop("INBOX_PULL_KEY", None)
            r = subprocess.run([sys.executable, root + "/tools/snapshot.py", root, d, d + "/summary.json"], capture_output=True, text=True, timeout=400, env=env)
            want = ["summary%s-public.json" % z, "prices-%s.json" % w] + ([] if z else ["names.json", "hoverwanted.json"]); miss = [f for f in want if not os.path.isfile(d + "/" + f)]
            if len(json.load(open(d + "/summary.json")).get("rows") or []) < 1: miss.append("summary.json")
            ok_ = r.returncode == 0 and not miss and "hourly" in r.stdout; bad += not ok_
            print("ok   " if ok_ else "FAIL ", "%s, %s: the prices are written" % (w, k), "" if ok_ else (r.returncode, miss))
finally: open(hp, "w", encoding="utf-8").write(good)
sys.exit(1 if bad else 0)
