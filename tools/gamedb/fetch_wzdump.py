#!/usr/bin/env python3
"""Adapter: Classic client data from the public JSON dumps of the game's own files (third-party, datamined).

Source: github.com/jaydieudigne-cmyk/maplestory-wz-dumps, read over raw.githubusercontent.com. One JSON file per
client .img, dumped after each patch (folders like classic/1.1.0.0-20261217). Thread 05 (Dec 19): no licence, the
data is (c) Nexon. Owner decision G3 allows datamined data internally. So:
- the raw files go only into a PRIVATE cache (never the public repo, never a public export);
- normalized values enter the database under source 'wzdump-classic' with public_ok = 0 until reviewed.
We do not decrypt anything ourselves: the dump's author published already-readable JSON.

Fetch is bounded (fetchlib): at most one request every MIN_INTERVAL seconds, a request budget per run, a content
cache, and incremental updates. For a dump that ships changes_vs_<previous>.txt, only the NEW and CHANGED images
are downloaded; unchanged ones are read from the previous dump's cache.

  python3 fetch_wzdump.py --cache DIR --version 1.1.0.0-20261217 [--prev 1.1.0.0-20261209] --out DATASET_DIR
writes a gamedb.dataset/1 directory (manifest.json + records.jsonl) that patchpipe.py can compare.
"""
import argparse, json, os, re, sys
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import fetchlib, extract_io  # noqa: E402

BASE = "https://raw.githubusercontent.com/jaydieudigne-cmyk/maplestory-wz-dumps/main/classic"
MIN_INTERVAL = 0.2          # raw.githubusercontent.com is a CDN; 5 requests a second at most
MAX_REQUESTS = 1500
ELEM = {"F": "Fire", "I": "Ice", "L": "Lightning", "S": "Poison", "H": "Holy", "P": "Physical"}


class Dump:
    def __init__(self, fetcher, version, prev=None, base=BASE):
        self.f, self.version, self.prev, self.base = fetcher, version, prev, base
        self.changed = None          # set of paths that differ from prev (None: no change list -> fetch all)
        self.missing, self.warnings = [], []
        if prev:
            try:
                txt = self.f.get(f"{base}/{version}/changes_vs_{prev}.txt").decode("utf-8").replace("\r", "")
                lines = re.findall(r"^(NEW|CHANGED|REMOVED) (\S+)$", txt, re.M)
                head = re.search(r"(\d+) new, (\d+) changed, (\d+) removed", txt)
                want = sum(int(x) for x in head.groups()) if head else None
                if want is None or want != len(lines):
                    # a change list we can't fully read must never make us reuse stale copies: fetch everything
                    self.warnings.append(f"change list unreadable ({len(lines)} lines parsed, header says {want}); fetching all images")
                else:
                    self.changed = {p for _, p in lines}
            except fetchlib.FetchError:
                self.warnings.append("no change list; fetching all images")

    def img(self, path):
        """one image as JSON, or None when the dump has no such image (recorded in self.missing)"""
        ver = self.version
        if self.changed is not None and path not in self.changed: ver = self.prev     # unchanged: previous dump's copy
        try:
            return self.f.get_json(f"{self.base}/{ver}/{path}")
        except fetchlib.FetchError as e:
            if "HTTP 404" in str(e): self.missing.append(path); return None
            raise


def _n(v):
    if v is None or v == "": return None
    try:
        x = float(v); return int(x) if x == int(x) else x
    except (TypeError, ValueError):
        return v


def _elem(code):
    weak, resist, immune = [], [], []
    for m in re.finditer(r"([FILSHP])(\d)", code or ""):
        (immune if m.group(2) == "1" else resist if m.group(2) == "2" else weak if m.group(2) == "3" else []).append(ELEM[m.group(1)])
    return ", ".join(weak), ", ".join(resist), ", ".join(immune)


def mobs(d):
    names = d.img("String/Mob.img.json") or {}
    out = []
    for sid, s in sorted(names.items(), key=lambda x: int(x[0])):
        gid = int(sid)
        j = d.img(f"Mob/{gid:07d}.img.json")
        if j is None: continue
        info = j.get("info") or {}
        if info.get("link"):              # shares another monster's data
            lj = d.img(f"Mob/{int(info['link']):07d}.img.json") or {}
            info = dict(lj.get("info") or {}, **{k: v for k, v in info.items() if k != "link"})
        weak, resist, immune = _elem(info.get("elemAttr"))
        f = {"name": s.get("name"), "lv": _n(info.get("level")), "hp": _n(info.get("maxHP")), "mp": _n(info.get("maxMP")),
             "exp": _n(info.get("exp")), "atk": _n(info.get("PADamage")), "matk": _n(info.get("MADamage")),
             "wdef": _n(info.get("PDDamage")), "mdef": _n(info.get("MDDamage")), "acc": _n(info.get("acc")), "eva": _n(info.get("eva")),
             "kb": _n(info.get("pushed")), "elem": info.get("elemAttr") or "", "weak": weak, "resist": resist,
             "undead": bool(_n(info.get("undead"))), "boss": bool(_n(info.get("boss"))), "speed": _n(info.get("speed")),
             "first_attack": bool(_n(info.get("firstAttack")))}
        if immune: f["immune"] = immune
        out.append({"id": f"mob:{gid}", "type": "mob", "game_id": gid, "name": f["name"], "f": f, "e": []})
    return out


def maps(d):
    names = d.img("String/Map.img.json") or {}
    flat = {int(mid): v for region in names.values() if isinstance(region, dict) for mid, v in region.items() if mid.isdigit()}
    out = []
    for gid in sorted(flat):
        s = flat[gid]
        j = d.img(f"Map/Map/Map{gid // 100000000}/{gid:09d}.img.json")
        if j is None: continue
        info = j.get("info") or {}
        f = {"name": s.get("mapName"), "street": s.get("streetName"), "mob_rate": None if info.get("mobRate") is None else round(float(info["mobRate"]), 3),
             "town": bool(_n(info.get("town"))), "return_map": _n(info.get("returnMap")), "forced_return": _n(info.get("forcedReturn")),
             "field_limit": _n(info.get("fieldLimit")), "minimap": bool(j.get("miniMap"))}
        e = []
        for k, lf in sorted((j.get("life") or {}).items(), key=lambda x: int(x[0]) if x[0].isdigit() else 0):
            if isinstance(lf, dict) and lf.get("type") == "m" and str(lf.get("id", "")).isdigit():
                e.append(["spawn_point", f"mob:{int(lf['id'])}", {"x": _n(lf.get("x")), "y": _n(lf.get("cy") if lf.get("cy") is not None else lf.get("y")),
                                                                  "respawn_s": _n(lf.get("mobTime"))}])
        seen = set()
        for k, p in (j.get("portal") or {}).items():
            tm = _n((p or {}).get("tm"))
            if isinstance(tm, int) and tm not in (999999999, gid) and tm not in seen:
                seen.add(tm); e.append(["portal", f"map:{tm}", {}])
        out.append({"id": f"map:{gid}", "type": "map", "game_id": gid, "name": f["name"], "f": f, "e": e})
    return out


def _recovery(spec):
    """same shape the item database uses: {"hp", "mp", "pct"}; percentage potions (hpR/mpR) have pct true.
    A potion that mixes flat and percentage recovery keeps both, flagged mixed."""
    flat = {k: _n(spec[k]) for k in ("hp", "mp") if spec.get(k)}
    pct = {k[:2]: _n(spec[k]) for k in ("hpR", "mpR") if spec.get(k)}
    if flat and pct: return {**flat, "pct": False, "pct_part": pct, "mixed": True}
    return {**(pct or flat), "pct": bool(pct)}


def items(d):
    """consumables and etc items: NPC price, potion recovery, required level (equipment is a later step)"""
    out = []
    for kind, folder in (("Consume", "Consume"), ("Etc", "Etc"), ("Ins", "Install")):
        names = d.img(f"String/{kind}.img.json") or {}
        if kind == "Etc": names = names.get("Etc", names)
        groups = {}
        for sid, s in names.items():
            if sid.isdigit(): groups.setdefault(int(sid) // 10000, []).append((int(sid), s))
        for g, members in sorted(groups.items()):
            j = d.img(f"Item/{folder}/{g:04d}.img.json")
            if j is None: continue
            for gid, s in sorted(members):
                node = j.get(f"{gid:08d}") or j.get(str(gid))
                if not isinstance(node, dict): continue
                info, spec = node.get("info") or {}, node.get("spec") or {}
                f = {"name": s.get("name"), "npc_sell_price": _n(info.get("price")), "slot_max": _n(info.get("slotMax")),
                     "req_level": _n(info.get("reqLevel")) or 0}
                if spec.get("hp") or spec.get("mp") or spec.get("hpR") or spec.get("mpR"):
                    f["recovery"] = _recovery(spec)
                if folder == "Consume" and (g == 207 or g == 233) and info.get("unitPrice") is not None:
                    f["unit_price"] = _n(info.get("unitPrice"))           # throwing stars and bullets: recharge price per unit
                if info.get("incPAD") is not None: f["watk"] = _n(info.get("incPAD"))
                if folder == "Consume" and g == 204:                      # equipment scrolls (2040000-2049999)
                    adds = {EQ_FIELDS[k]: _n(v) for k, v in info.items() if k in EQ_FIELDS and k != "tuc" and _n(v) is not None}
                    sc = {"success_pct": _n(info.get("success")), "adds": adds}
                    if info.get("cursed") is not None: sc["destroy_on_fail_pct"] = _n(info.get("cursed"))
                    fam = [_n(info.get(f"itemID{i}")) for i in (1, 2, 3) if info.get(f"itemID{i}") is not None]
                    if fam: sc["related_ids"] = fam
                    f["scroll"] = sc
                f = {k: v for k, v in f.items() if v is not None}
                out.append({"id": f"item:{gid}", "type": "item", "game_id": gid, "name": f.get("name"), "f": f, "e": []})
    return out


EQ_FIELDS = {"incSTR": "STR", "incDEX": "DEX", "incINT": "INT", "incLUK": "LUK", "incPAD": "ATT", "incWAT": "ATT", "incMAD": "MATT",
             "incPDD": "WDEF", "incMDD": "MDEF", "incACC": "ACC", "incEVA": "AVOID", "incSpeed": "SPEED", "incJump": "JUMP",
             "incMHP": "HP", "incMMP": "MP", "tuc": "SLOTS", "attackSpeed": "ASPD", "incCRT": "CRIT", "incCRD": "CRITDMG", "knockback": "KB"}
EQ_REQ = {"reqLevel": "req_level", "reqSTR": "req_str", "reqDEX": "req_dex", "reqINT": "req_int", "reqLUK": "req_luk", "reqJob": "req_job"}


def equips(d, only_ids=None):
    """equipment base stats from Character/<slot>/<id>.img (info only). Stat names follow itemdb.json's base_stats
    keys (ATT, WDEF, SLOTS ...); any other inc* field is kept under its own name so nothing is silently dropped.
    only_ids limits the requests to the equipment the site already lists."""
    names = (d.img("String/Eqp.img.json") or {}).get("ClassicWorld", {})
    out = []
    for folder, ids in sorted(names.items()):
        if folder in ("Face", "Hair", "Skin"): continue                # cosmetic: no stats
        for sid, s in sorted(ids.items(), key=lambda x: int(x[0])):
            gid = int(sid)
            if only_ids is not None and gid not in only_ids: continue
            j = d.img(f"Character/{folder}/{gid:08d}.img.json")
            if not j: continue
            info = j.get("info") or {}
            st = {}
            for k, v in info.items():
                if k in EQ_FIELDS and _n(v): st[EQ_FIELDS[k]] = _n(v)
                elif k.startswith("inc") and _n(v) and k not in EQ_FIELDS: st[k] = _n(v)
            f = {"name": s.get("name"), "base_stats": st, "npc_sell_price": _n(info.get("price")), "cash": bool(_n(info.get("cash")))}
            for k, nk in EQ_REQ.items():
                if info.get(k) is not None: f[nk] = _n(info.get(k))
            out.append({"id": f"item:{gid}", "type": "item", "game_id": gid, "name": s.get("name"), "f": f, "e": []})
    return out


def run(a):
    fx = fetchlib.Fetcher(a.cache, min_interval=a.min_interval, max_requests=a.max_requests)
    d = Dump(fx, a.version, a.prev, a.base)
    recs = mobs(d) + maps(d) + items(d)
    if a.equips_from:                                  # equipment base stats for the ids the site lists (itemdb.json)
        ids = {r[1] for r in json.load(open(a.equips_from))["items"] if len(r) > 7 and r[7]}
        recs += equips(d, ids)
    known = {r["id"] for r in recs}
    for r in recs:                                     # links to records the dump lacks are dropped and counted
        r["e"] = [e for e in r["e"] if e[1] in known]
    man = {"schema": "gamedb.dataset/1", "provider": "wzdump-classic", "dataset": f"wz:classic-{a.version}",
           "client_version": a.version.split("-")[0], "dump_date": a.version.split("-")[-1], "fetched_at": fetchlib._now(),
           "complete": True, "n_errors": 0, "errors": [], "missing_images": d.missing[:50], "n_missing_images": len(d.missing),
           "incremental_from": a.prev if d.changed is not None else None, "warnings": d.warnings, "fetch": fx.stats, "unsupported": {},
           "note": "Datamined client data (third-party dump). PRIVATE: never publish raw. Normalized by fetch_wzdump.py."}
    man["counts"] = {}
    for r in recs: man["counts"][r["type"]] = man["counts"].get(r["type"], 0) + 1
    extract_io.write(a.out, man, recs)
    print(json.dumps({"dataset": man["dataset"], "counts": man["counts"], "fetch": fx.stats, "missing_images": len(d.missing),
                      "incremental_from": man["incremental_from"]}))
    return 0


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("--cache", required=True); p.add_argument("--version", required=True); p.add_argument("--prev")
    p.add_argument("--out", required=True); p.add_argument("--base", default=BASE)
    p.add_argument("--min-interval", type=float, default=MIN_INTERVAL); p.add_argument("--max-requests", type=int, default=MAX_REQUESTS)
    p.add_argument("--equips-from", help="itemdb.json: also read equipment base stats for the equipment it lists (about 1,230 more files)")
    sys.exit(run(p.parse_args()))
