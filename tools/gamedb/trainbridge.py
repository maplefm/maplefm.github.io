"""Bridge from the game database to the REAL training model (thread 04's assets/train-model.js), so the dependency
walk is checked against the calculator the site actually uses instead of a stand-in.

  overlay(c, world)   the site's world.json with the database's public values written over it: monster stats
                      (lv hp exp atk matk acc eva wdef mdef kb), map spawn rate (mob_rate -> "rate") and spawn
                      counts (spawns_on count -> "mobs"). Joined by game id, never by display name.
  run(c, model_root)  writes the overlay to a temp dir and runs trainbridge.cjs, which evaluates every job at
                      every STEP-th level (1st jobs from 10, 2nd jobs from 30) with the 'fastest' objective and
                      returns, per character, the full ranked map list and, per map, a digest of everything the
                      model shows for that map across all characters (EXP/hour, kill numbers, supplies, money, access).
  outputs(c, root)    output ids for the dependency tests:
                        trainmodel:map:<map id>             what the model shows for that map (all characters)
                        trainmodel:rank:<job>:<level>       the ranked order for that character
  predict(c0, c1, changes, old)
                      the prediction for those ids, from the same change list deps.affected uses.

Only public values feed the overlay (deps.View), so private research never changes a model result.
Needs node and a checkout of the training model (TRAINMODEL_ROOT or --model-root); standard library otherwise.
"""
import json, os, subprocess, tempfile
import deps

MOB_FIELDS = ("lv", "hp", "exp", "atk", "matk", "acc", "eva", "wdef", "mdef", "kb")
PREDICT_FIELDS = MOB_FIELDS   # the predictor's own copy, so a planted fault can remove a rule without changing the overlay
HERE = os.path.dirname(os.path.abspath(__file__))
STEP = int(os.environ.get("TRAINBRIDGE_STEP", "3"))


def overlay(c, world):
    """a copy of world.json with database values written over the fields the training model reads"""
    v = deps.View(c)
    w = json.loads(json.dumps(world))
    name_of = {m["id"]: n for n, m in w["mobs"].items() if m.get("id")}
    stats = {"mob_fields_set": 0, "map_rates_set": 0, "spawn_lists_set": 0, "spawns_without_world_name": 0}
    for n, m in w["mobs"].items():
        if not m.get("id"): continue
        f = v.f.get(f"mob:{m['id']}", {})
        for k in MOB_FIELDS:
            if k in f and f[k] is not None and f[k] != m.get(k):
                m[k] = f[k]; stats["mob_fields_set"] += 1
    for n, mp in w["maps"].items():
        e = f"map:{mp['id']}"
        r = v.f.get(e, {}).get("mob_rate")
        if r is not None and r != mp.get("rate"):
            mp["rate"] = r; stats["map_rates_set"] += 1
        sp = v.edges(e, "spawns_on", rev=True)
        if not sp: continue
        lst, order = {}, [x[0] for x in mp.get("mobs", [])]
        for mob, p in sp:
            gid = int(mob.split(":")[1]) if mob.split(":")[1].isdigit() else None
            nm = name_of.get(gid)
            if nm is None: stats["spawns_without_world_name"] += 1; continue
            lst[nm] = lst.get(nm, 0) + (p.get("count") or 0)
        new = [[nm, lst[nm]] for nm in order if nm in lst] + [[nm, k] for nm, k in sorted(lst.items()) if nm not in order]
        if new != mp.get("mobs"):
            mp["mobs"] = new; stats["spawn_lists_set"] += 1
    return w, stats


def run(c, model_root, world, step=STEP):
    w, st = overlay(c, world)
    with tempfile.TemporaryDirectory(prefix="trainbridge-") as d:
        wf = os.path.join(d, "world.json")
        json.dump(w, open(wf, "w"))
        p = subprocess.run(["node", os.path.join(HERE, "trainbridge.cjs"), model_root, wf, str(step)], capture_output=True, text=True, timeout=900)
    if p.returncode != 0: raise RuntimeError("training model run failed: " + p.stderr[-2000:])
    r = json.loads(p.stdout)
    r["overlay"] = st
    return r


def outputs(res):
    o = {f"trainmodel:map:{m}": h for m, h in res["maps"].items()}
    for ch, h in res["rankd"].items(): o[f"trainmodel:rank:{ch}"] = h
    return o


def _maps_touched(c0, c1, changes):
    """map ids whose model inputs a change list touches (spawn list, rate, a spawning monster's stats) and whether
    the change reaches every map (potion prices or recovery, skills, class data)"""
    vs = (deps.View(c0), deps.View(c1))
    maps, everything = set(), False
    for ch in changes:
        k = ch["kind"]
        if k == "edge":
            if ch["edge"] == "spawns_on": maps.add(ch["dst"])
            elif ch["edge"] in ("portal", "transport", "sells", "teaches"): everything = True
            continue
        e, a = ch.get("entity"), ch.get("attr")
        t = e.split(":")[0]
        if t == "mob" and (k == "entity" or a in PREDICT_FIELDS or a == "name"):
            for v in vs: maps.update(mp for mp, _ in v.edges(e, "spawns_on"))
        elif t == "map" and (k == "entity" or a in ("mob_rate", "name")):
            maps.add(e)
        elif t in ("skill", "class"):
            everything = True
        elif t == "item" and any(e == f"item:{p}" for p in deps.POTION_IDS):
            everything = True
    return maps, everything


def predict(c0, c1, changes, old, touched_eval=None):
    """trainmodel output ids that may change, in two stages like the incremental job itself:
      1. the touched maps (from the change list and both graphs): their own results, for every character;
      2. after those maps are re-evaluated (touched_eval: {character: [touched map ids it now ranks]}), the ranking
         of every character that ranked a touched map before OR ranks one now. Without stage 2 information a map
         that newly enters a list could be missed, so stage 1 alone is not claimed to be sound for rankings."""
    maps, everything = _maps_touched(c0, c1, changes)
    if everything: return set(outputs(old))
    ids = {m.split(":")[1] for m in maps}
    P = {f"trainmodel:map:{i}" for i in ids}
    for ch, lst in old["chars"].items():
        if ids & set(map(str, lst)): P.add(f"trainmodel:rank:{ch}")
    for ch, lst in (touched_eval or {}).items():
        if ids & set(map(str, lst)): P.add(f"trainmodel:rank:{ch}")
    return P


def touched_view(new, c0, c1, changes):
    """stage 2 input: for each character, which touched maps it ranks after the change. The incremental job gets
    this by evaluating only the touched maps; here it is read from a full run, restricted to those maps."""
    maps, _ = _maps_touched(c0, c1, changes)
    ids = {m.split(":")[1] for m in maps}
    return {ch: [m for m in lst if str(m) in ids] for ch, lst in new["chars"].items()}


def newly_ranked(old, new):
    """characters whose ranked list gained a map: the prediction must have named the map (asserted in tests)"""
    out = {}
    for ch, lst in new["chars"].items():
        add = set(map(str, lst)) - set(map(str, old["chars"].get(ch, [])))
        if add: out[ch] = sorted(add)
    return out
