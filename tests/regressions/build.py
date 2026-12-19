import json, subprocess
import os
R=os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
def onmain(p):
    if not p: return False
    return subprocess.run(["git","-C",R,"cat-file","-e","origin/main:"+p],capture_output=True).returncode==0
D=[
 # Cycle 4
 ("C4-QA005",4,"Board redraws every scrolled row on each 20 s live update; phone scroll pass 3 up to 12% slow frames (behind PR 954's failed stability check). Defect still open; the check flakes about 1 in 56 runs.","assets/board.js (live update redraw)","tests/smooth-ux.cjs",None,"guarded on main"),
 ("C4-SMOKE-NAMES",4,"Smoke job log printed real scanner names with credits (tests/daily-report.mjs and 5 other test files used real names).","tests/*.mjs, tests/*.py fixtures","tests/fixture-names.py",None,"guarded on main"),
 ("C4-PIPE-OLDSPAWNS",4,"Patch pipeline planted fault 'old-spawns-forgotten' was not caught (17 of 19).","tools/gamedb (patch pipeline)","tools/gamedb/tests",958,"guarded in PR 958"),
 ("C4-PIPE-NEIGHBOURS",4,"Patch pipeline planted fault 'neighbour-pages-not-followed' was not caught (17 of 19).","tools/gamedb (dependency model)","tools/gamedb/tests",958,"guarded in PR 958"),
 # Cycle 5
 ("C5-PI-TOPGRADE",5,"Reviewer: removing the top ATT price grade from the public copy while keeping the item typical left tools/priceintegrity.py at OK.","tools/priceintegrity.py, tools/equipintegrity.py","tests/equip-integrity.py",None,"guarded on main"),
 ("C5-OPEN-ENDED",5,"194 equipment items (111 with ATT) priced in an open-ended '+N or more' grade, so exact high values have no price of their own.","assets/board.js squeeze()","tests/equip-integrity.py",None,"guarded on main"),
 ("C5-WG-HIDDEN",5,"Work Gloves 9-15 ATT hidden from Price by stat and stat search: squeeze(list,3) merges grades and copies over 4x the merged middle are set aside (K1/K2).","assets/board.js squeeze()/finish()","tests/xsurface/xsurface.mjs",965,"known open (known.json)"),
 ("C5-SPOT-1000X",5,"The 1,000x placeholder-price rule also applies to equipment, so real high-stat scrolled copies above the cutoff would be hidden.","assets/board.js (~1503)","tests/equip-integrity.py",None,"guarded on main"),
 ("C5-BLUEMOON",5,"Two items share the name Blue Moon (earrings and a top); the board forces the name to the top and sets earring copies aside (E-3).","assets/board.js SAMENAME",None,None,"no test yet"),
 ("C5-ASK-AGE",5,"snapshot.py keeps asks up to 7 days and sales up to 15 days, so older rare variants drop out of view.","tools/snapshot.py",None,None,"no test yet"),
 # Cycle 6 reviewer findings A-F
 ("C6-A",6,"Price formatter dropped meaningful trailing zeros (100,000,000 shown as 1M). Prototype only; production fmt()/short() checked clean over the full range.","proto equip-model.js fmt(); assets/board.js fmt()/short()","tests/xsurface/formatters.cjs",965,"guarded in PR 965"),
 ("C6-A-LABELS",6,"Price labels and typed price filters: one formatting rule everywhere, typed values kept as typed (follow-up to finding A).","assets/board.js price labels","tests/price-format-audit.cjs",964,"guarded in PR 964"),
 ("C6-B",6,"One seller's three sales gave a 'sold' middle price in the JS view while the Python engine withheld it.","assets/equip-evidence.js vs tools/equipprice","tools/equipprice/tests/test_vectors.py",960,"guarded in PR 960"),
 ("C6-C",6,"A sale with no seller identity counted as a second independent seller.","tools/equipprice engine, assets/equip-evidence.js","tools/equipprice/tests/test_vectors.py",960,"guarded in PR 960"),
 ("C6-D",6,"Unknown attack on a partial read became 0 ATT.","proto equip-model.js; assets/equip-view.js; registry classify()","tests/equip-view-rc.cjs",969,"guarded in PR 969"),
 ("C6-E",6,"Future-dated sales accepted into current prices; negative quantity gave a negative estimate (and other invalid inputs).","tools/equipprice engine","tools/equipprice/tests/test_engine.py",960,"guarded in PR 960"),
 ("C6-F",6,"Equal ATT with different slots left grouped as one 'exact' comparison.","proto fallback calculator; assets/equip-view.js","tests/equip-view-rc.cjs",969,"guarded in PR 969"),
 # Cycle 6 own findings
 ("C6-X7C",6,"Board data-load rule nulls stats when glove ATT is over 3 per used slot, but Chaos scrolls give +4, so real 16-20 ATT (26-40 MATT) gloves lose their stats and pricing.","assets/board.js (~3131)","tests/xsurface/xsurface.mjs",965,"known open (known.json)"),
 ("C6-X7C-RC",6,"Release-candidate form of the same load rule checked against the verified scroll table.","assets/board.js (RC)","tests/board-load-setaside-rc.cjs",969,"guarded in PR 969"),
 ("C6-SELLER-NORM",6,"Python engine and site copy normalised seller names differently (e.g. sharp s vs SS, control characters): 12 of 400 random cases disagreed.","tools/equipprice, assets/equip-evidence.js","tools/equipprice/tests/vectors.cjs",960,"guarded in PR 960"),
 ("C6-K23",6,"Most sales dropped from the live store within hours: tools/inbox.py trim_day cap of 40,000 rows a day (73% of Windia equipment sales gone).","tools/inbox.py trim_day()","tools/salesledger/tests/test_hook.py",967,"guarded in PR 967"),
 ("C6-S2",6,"A public test file listed the owner's old usernames as admin ids.","tests/admin-gate.mjs","tests/fixture-names.py",973,"guarded in PR 973"),
 ("C6-P7",6,"A real off-ladder install tag left in public board.js.","assets/board.js OFF_LADDER","tests/off-ladder.cjs",973,"guarded in PR 973"),
 ("C6-ISLAND-UX-FLAKE",6,"tests/maple-island-ux.cjs timed out once (15 s) in its 'show more rows' loop (desktop Bowman 14); passed on rerun. Possible timing weakness.","tests/maple-island-ux.cjs",None,None,"no test yet"),
 # Cycle 7 pending
 ("C7-G",7,"Ledger hook skips arrivals at or before a per-scanner arrival-time mark, so distinct same-second and late arrivals are dropped.","tools/salesledger/hook.py PumpHook.see()",None,967,"no test yet"),
 ("C7-H",7,"Sale count depends on arrival order (sold, relisted, sold again gives 2 in order, 1 otherwise).","tools/salesledger/ledger.py, hook.py",None,966,"no test yet"),
 ("C7-I",7,"Scan vault skips a day when the record count is unchanged (corrected sold marker lost; deleted file not recreated); completeness may check the wrong index.","tools/scanvault.py save_sightings()",None,968,"no test yet"),
 ("C7-J",7,"Public exact-stat export drops slot distinctions; the card shows a pooled 30.5M as an exact estimate.","tools/equipprice/public.py; assets/equip-view.js",None,960,"no test yet"),
 ("C7-K",7,"PR 969 and PR 964 conflict in board.min.js and index.html; combined release not tested.","assets/board.min.js, index.html",None,971,"no test yet"),
 ("C7-REUSED-KEY",7,"Intake keeps only the last upload when a scanner reuses an upload key (id, seq) with new content: 258 sold rows lost Dec 4-19 (found by the M9 check).","tools/inbox.py payloads()",None,None,"no test yet"),
]
out=[]
for i,c,desc,where,test,pr,st in D:
    out.append({"id":i,"cycle":c,"description":desc,"where":where,"test":test,"test_on_main":onmain(test) if test and "." in test.split("/")[-1] else False,"pr":pr,"status":st})
json.dump(out,open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "defects.json"),"w"),indent=1)
for o in out:
    if o["status"]=="guarded on main" and not o["test_on_main"]: print("MISMATCH",o["id"])
print(len(out))
