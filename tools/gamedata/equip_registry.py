#!/usr/bin/env python3
"""Equipment-stat registry (clubfm.equip_registry/1).

One machine-readable file that says, for every equipment category and every equipment item:
  * its base stats, upgrade slots and requirements, with where each came from and how sure we are;
  * how far a fresh drop can roll from base (the natural roll band);
  * which scroll lines the slot takes and what each grade adds (the scroll table);
  * which stats buyers actually price, by class, with the evidence;
  * a computed ceiling per stat, for flagging only. A ceiling is never a cap: a copy above it is kept and sent
    for review, never dropped, clipped or folded into an "or more" group.

The rules every consumer must follow (also written into the file under "rules"):
  * A stat that was not read is unknown (null). It is never 0 and never "clean".
  * Slots that were not read mean the copy's condition is unknown. It is never "clean".
  * Exact observed values are kept. A variant is identified by its exact stats, not by a range.

Inputs (all read-only):
  --itemdb     data/itemdb.json (public, already on the site; base stats at row index 7, MeowDB lineage)
  --board      assets/board.js (the site's scroll table SCROLLS and priced-stat table VALUE are read from it,
               so the registry and the board can never disagree silently)
  --gamedata   private client-data records (gamedb.dataset/1 records.jsonl, thread 06), optional
  --summary    public price summary for Windia, optional (which stats have their own price lines)
  --summary-z  public price summary for Zenith, optional
  --scanner    thread 03's clean-copy corroboration (equip-base-vs-observed.json), optional
  --public     leave out fields that only the private client data supplies (stat requirements)

Usage:
  python3 tools/gamedata/equip_registry.py --itemdb data/itemdb.json --board assets/board.js \
      [--gamedata records.jsonl] [--summary s.json] [--summary-z z.json] [--scanner c.json] [--public] --out reg.json
"""
import argparse, json, re, sys, datetime

SCHEMA = "clubfm.equip_registry/1"
STATS = ["ATT", "MATT", "STR", "DEX", "INT", "LUK", "HP", "MP", "WDEF", "MDEF", "ACC", "AVOID", "SPEED", "JUMP", "CRIT", "CRITDMG"]
STAT_NAME = {"ATT": "Weapon Attack", "MATT": "Magic Attack", "STR": "STR", "DEX": "DEX", "INT": "INT", "LUK": "LUK",
             "HP": "HP", "MP": "MP", "WDEF": "Weapon Defense", "MDEF": "Magic Defense", "ACC": "Accuracy",
             "AVOID": "Avoidability", "SPEED": "Speed", "JUMP": "Jump", "CRIT": "Critical Rate", "CRITDMG": "Critical Damage"}
# the price summaries name stat lines in words
LADDER_WORD = {"ATT": "ATT", "MATT": "MATT", "STR": "STR", "DEX": "DEX", "INT": "INT", "LUK": "LUK", "HP": "HP", "MP": "MP",
               "Accuracy": "ACC", "Speed": "SPEED", "Jump": "JUMP", "Crit Rate": "CRIT", "Crit Damage": "CRITDMG",
               "Weapon Defense": "WDEF", "Magic Defense": "MDEF", "Avoidability": "AVOID"}
SHOWN_NOT_PRICED = ["SLOTS", "ASPD", "KB"]
JOBS = [(1, "Warrior"), (2, "Magician"), (4, "Bowman"), (8, "Thief"), (16, "Pirate")]
MAIN_OF = {"Warrior": "STR", "Magician": "INT", "Bowman": "DEX", "Thief": "LUK", "Pirate": "STR"}
SECOND_OF = {"Warrior": "DEX", "Magician": "LUK", "Bowman": "STR", "Thief": "DEX", "Pirate": "DEX"}
WEAPON = {"One-Handed Sword", "One-Handed Axe", "One-Handed Blunt Weapon", "Dagger", "Wand", "Staff", "Two-Handed Sword",
          "Two-Handed Axe", "Two-Handed Blunt", "Spear", "Pole Arm", "Bow", "Crossbow", "Claw", "Knuckle", "Gun"}
MAGIC_WEAPON = {"Wand", "Staff"}
# client item-id prefix (id // 10000) to category, for items the public list does not have
PREFIX = {100: "Hat", 101: "Face Accessory", 102: "Eye Decoration", 103: "Earrings", 104: "Top", 105: "Overall", 106: "Bottom",
          107: "Shoes", 108: "Glove", 109: "Shield", 110: "Cape", 111: "Ring", 112: "Pendant", 113: "Belt", 114: "Medal",
          130: "One-Handed Sword", 131: "One-Handed Axe", 132: "One-Handed Blunt Weapon", 133: "Dagger", 137: "Wand",
          138: "Staff", 140: "Two-Handed Sword", 141: "Two-Handed Axe", 142: "Two-Handed Blunt", 143: "Spear",
          144: "Pole Arm", 145: "Bow", 146: "Crossbow", 147: "Claw", 148: "Knuckle", 149: "Gun", 180: "Pet Equipment"}
GRADES = [("Lesser", 100), ("Intermediate", 60), ("Greater", 10), ("Chaos", 10)]


# The classify() rules version. Bump it whenever an answer of classify() or resolve() can change for the same input;
# assets/equip-registry.js carries the same string (tests/equip-registry-contract.cjs checks they match and that the
# golden answers in tests/fixtures/equip-registry-golden.json only change together with it).
CLASSIFIER_VERSION = "2026-12-19.c6d"


def nat_range(base):
    """How far a fresh drop can roll a stat it comes with, either way. A stat with no base cannot roll at all."""
    return min(base // 10 + 1, 5) if base and base > 0 else 0


def js_object(src, var):
    """Read `var NAME = {...};` from board.js. SCROLLS is plain JSON; VALUE uses bare keys, quoted here."""
    m = re.search(r"var " + var + r" = (\{.*?\});", src, re.S)
    if not m:
        raise SystemExit("board.js has no var " + var)
    txt = m.group(1)
    txt = re.sub(r'([{,]\s*)([A-Za-z_][A-Za-z_0-9]*)\s*:', r'\1"\2":', txt)
    return json.loads(txt)


# client-data scroll names to the board's slot and line names
SCROLL_SLOT = {"Bottomwear": "Bottom", "Topwear": "Top", "Overall Armor": "Overall", "Hat": "Hat", "Cape": "Cape", "Gloves": "Glove",
               "Shoes": "Shoes", "Earring": "Earrings", "Shield": "Shield", "Pet Equip": "Pet Equipment", "Bow": "Bow", "Crossbow": "Crossbow",
               "Claw": "Claw", "Dagger": "Dagger", "Spear": "Spear", "Polearm": "Pole Arm", "Wand": "Wand", "Staff": "Staff",
               "One-Handed Sword": "One-Handed Sword", "One-Handed Axe": "One-Handed Axe", "One-Handed Blunt Weapon": "One-Handed Blunt Weapon",
               "Two-handed Sword": "Two-Handed Sword", "Two-handed Axe": "Two-Handed Axe", "Two-handed Blunt Weapon": "Two-Handed Blunt"}
SCROLL_LINE = {"Magic Def.": "Magic Def", "Weapon Def.": "Weapon Def", "Crit. Damage": "Crit", "Crit. Rate": "Crit", "Evasion": "Avoidability"}
SCROLL_RE = re.compile(r"(.+?) (Attack|Magic Attack|DEF|HP|MP|Accuracy|DEX|INT|LUK|STR|Magic Def\.|Weapon Def\.|Crit\. Damage|Crit\. Rate|Evasion|Jump|Speed) Scroll: (Lesser|Intermediate|Greater|Chaos)$")


def scroll_check(cat, scrolls, gd_scrolls):
    """Each scroll grade in the board's table against the client data's own success rate and gains for that scroll."""
    lines = dict((l[0], l[1]) for l in scrolls.get(cat, []))
    res = {"agree": 0, "differ": [], "missing": []}
    seen = set()
    for name, sc in gd_scrolls:
        m = SCROLL_RE.match(name)
        if not m or SCROLL_SLOT.get(m.group(1)) != cat:
            continue
        ln, gi = SCROLL_LINE.get(m.group(2), m.group(2)), [g for g, _ in GRADES].index(m.group(3))
        seen.add((ln, gi))
        if ln not in lines:
            res["missing"].append(name); continue
        bs = lines[ln][gi]
        if bs[0] == sc.get("success_pct") and {k: v for k, v in bs[1].items() if v} == {k: v for k, v in (sc.get("adds") or {}).items() if v}:
            res["agree"] += 1
        else:
            res["differ"].append({"scroll": name, "board": bs, "client_data": {"success_pct": sc.get("success_pct"), "adds": sc.get("adds")}})
    for ln, grades in lines.items():
        for gi in range(len(grades)):
            if (ln, gi) not in seen:
                res["missing"].append("%s %s %s (in the board table, no client scroll)" % (cat, ln, GRADES[gi][0]))
    return res


def classes_of(mask):
    if not mask:
        return ["Beginner", "Warrior", "Magician", "Bowman", "Thief", "Pirate"]
    return [n for b, n in JOBS if mask & b]


def valued_by_class(cat, base, value_tbl, classes):
    """What a buyer of each class pays for on this item, in order. From the board's VALUE table, MAIN spelled out per class.
    Weapons: attack (magic attack on wands and staffs), then crit when the item has it. Never one stat for everyone."""
    out = {}
    for cl in classes:
        if cat in WEAPON:
            o = ["MATT"] if cat in MAGIC_WEAPON else ["ATT"]
            if cat in MAGIC_WEAPON:
                o += ["INT", "LUK"]
            o += [k for k in ("CRIT", "CRITDMG") if base.get(k)]
        else:
            o = []
            for k in value_tbl.get(cat, []):
                if k == "MAIN":
                    o += [MAIN_OF.get(cl, "STR"), SECOND_OF.get(cl, "DEX")] if cl != "Beginner" else ["STR", "DEX", "INT", "LUK"]
                elif k == "MATT" and cl not in ("Magician", "Beginner") and cat in ("Glove", "Earrings", "Shield"):
                    continue          # magic attack only matters to a magician
                elif k == "ATT" and cl == "Magician" and cat in ("Glove", "Shield"):
                    continue
                else:
                    o.append(k)
            o += [k for k in ("CRIT", "CRITDMG") if base.get(k) and k not in o]
            if not o:      # a slot the table does not price (face accessories, rings): whatever the item carries
                o = [k for k in STATS if base.get(k)]
        seen = []
        for k in o:
            if k not in seen:
                seen.append(k)
        out[cl] = seen
    return out


def build(a):
    src = open(a.board, encoding="utf-8").read()
    scrolls, value_tbl = js_object(src, "SCROLLS"), js_object(src, "VALUE")
    idb = json.load(open(a.itemdb))
    kinds = idb["kinds"]
    items, by_name, no_id = {}, {}, []
    for r in idb["items"]:
        kind = kinds[r[5]] if r[5] < len(kinds) else ""
        if not kind.startswith("Equip:"):
            continue
        if not r[1]:
            # a name-only stand-in (game id 0, e.g. a new patch item the game files don't hold yet). Keying it by id
            # would put every such item under id 0, so one would overwrite the next and their variant keys would pool
            # different items. Leave it out of the registry and list it, so readers know it isn't classified yet.
            no_id.append({"name": r[0], "category": kind.split(":", 1)[1]})
            continue
        cat = kind.split(":", 1)[1]
        st = r[7] if len(r) > 7 and isinstance(r[7], dict) else None
        it = {"id": r[1], "name": r[0], "category": cat, "cash": bool(r[4]), "req_level": r[2], "req_job_mask": r[3],
              "npc_sell_price": r[6] if len(r) > 6 else None,
              "base": {k: v for k, v in (st or {}).items() if k in STATS}, "slots": (st or {}).get("SLOTS"),
              "shown_not_priced": {k: v for k, v in (st or {}).items() if k in ("ASPD", "KB")},
              "sources": {"itemdb": bool(st)}}
        items[r[1]] = it
        by_name.setdefault(r[0], []).append(r[1])
    gd_only, gd_conf, gd_match, gd_vals, gd_scrolls = [], [], 0, 0, []
    if a.gamedata:
        for line in open(a.gamedata):
            g = json.loads(line)
            if g.get("type") == "item" and 2040000 <= g["game_id"] < 2050000 and g["f"].get("scroll"):
                gd_scrolls.append((g["name"].strip(), g["f"]["scroll"]))
            if g.get("type") != "item" or g["game_id"] >= 2000000 or "base_stats" not in g["f"]:
                continue
            f, gid = g["f"], g["game_id"]
            gb = {k: v for k, v in f["base_stats"].items() if k in STATS}
            it = items.get(gid)
            if it is None:
                cat = PREFIX.get(gid // 10000, "Other")
                it = items[gid] = {"id": gid, "name": f["name"], "category": cat, "cash": bool(f.get("cash")),
                                   "req_level": f.get("req_level"), "req_job_mask": f.get("req_job"),
                                   "npc_sell_price": f.get("npc_sell_price"), "base": dict(gb),
                                   "slots": f["base_stats"].get("SLOTS"),
                                   "shown_not_priced": {k: v for k, v in f["base_stats"].items() if k in ("ASPD", "KB")},
                                   "sources": {"itemdb": False}}
                gd_only.append(gid)
            it["sources"]["gamedata"] = True
            diffs = []
            for k in set(gb) | set(it["base"]):
                if it["sources"].get("itemdb") and k in STATS:
                    gd_vals += 1
                    if gb.get(k) != it["base"].get(k):
                        diffs.append({"stat": k, "client_data": gb.get(k), "item_list": it["base"].get(k)})
                    else:
                        gd_match += 1
            gs = f["base_stats"].get("SLOTS")
            if it["sources"].get("itemdb") and gs != it["slots"]:
                diffs.append({"stat": "SLOTS", "client_data": gs, "item_list": it["slots"]})
            for k in ("ASPD", "KB"):
                if k in f["base_stats"] and it["shown_not_priced"].get(k) != f["base_stats"][k]:
                    diffs.append({"stat": k, "client_data": f["base_stats"][k], "item_list": it["shown_not_priced"].get(k)})
            if diffs:
                it["conflicts"] = diffs
                gd_conf.append(gid)
            # requirements: the current client data decides; a different item-list value is kept as a note
            rq = []
            for fld, key in (("req_level", "req_level"), ("req_job_mask", "req_job")):
                if it["sources"].get("itemdb") and f.get(key) is not None and f.get(key) != it[fld]:
                    rq.append({"field": fld, "client_data": f.get(key), "item_list": it[fld]})
                    it[fld] = f.get(key)
            if rq:
                it["req_differences"] = rq
            if not a.public:
                it["req_stats"] = {k.upper().replace("REQ_", ""): f.get(k) for k in ("req_str", "req_dex", "req_int", "req_luk")
                                   if f.get(k) is not None}
    corro = {}
    if a.scanner:
        for row in json.load(open(a.scanner))["rows"]:
            corro.setdefault(row["item"], {})[row["stat"]] = {"verdict": row["verdict"], "clean_copies": row["clean_copies"],
                                                               "within_band": row["within_band"]}
    priced = {}
    for world, path in (("windia", a.summary), ("zenith", a.summary_z)):
        if not path:
            continue
        for r in json.load(open(path))["rows"]:
            if r.get("equip") and r.get("lad"):
                for word, grades in r["lad"]:
                    k = LADDER_WORD.get(word)
                    if k:
                        priced.setdefault(r["item"], {}).setdefault(k, {})[world] = len(grades)
    # categories (stat-less cosmetics left out, as below)
    cats = {}
    for it in items.values():
        if it["base"] or it["slots"] or it["shown_not_priced"] or it["category"] == "Pet Equipment":
            cats.setdefault(it["category"], []).append(it)
    out_cats = {}
    for cat, lst in sorted(cats.items()):
        lines = []
        for ln_name, grades in scrolls.get(cat, []):
            lines.append({"line": ln_name, "grades": [{"grade": GRADES[i][0], "success_pct": g[0], "adds": g[1]}
                                                      for i, g in enumerate(grades)]})
        scrollable = sorted({k for ln in lines for g in ln["grades"] for k, v in g["adds"].items() if v > 0}, key=STATS.index)
        pr = {}
        for it in lst:
            for k, w in priced.get(it["name"], {}).items():
                pr[k] = pr.get(k, 0) + 1
        sc_chk = scroll_check(cat, scrolls, gd_scrolls) if gd_scrolls else None
        out_cats[cat] = {"weapon": cat in WEAPON, "items": len(lst),
                         "items_with_base_stats": sum(1 for i in lst if i["base"] or i["slots"]),
                         "scroll_lines": lines, "scrollable_stats": scrollable,
                         "priced_stats_table": value_tbl.get(cat, ["MATT"] if cat in MAGIC_WEAPON else ["ATT"] if cat in WEAPON else []),
                         "items_with_own_price_lines_by_stat": dict(sorted(pr.items(), key=lambda kv: -kv[1])),
                         "scroll_table_status": (("VERIFIED" if sc_chk and sc_chk["agree"] and not sc_chk["differ"] and not sc_chk["missing"] else
                                                  "CONFLICTING" if sc_chk and sc_chk["differ"] else "CORROBORATED") if lines else "NO_SCROLLS_KNOWN")}
        if sc_chk:
            out_cats[cat]["scroll_client_data_check"] = sc_chk
    # items
    st_doc = json.load(open(a.statuses)) if a.statuses else None
    st_from = st_doc["items"] if st_doc else None
    if st_doc:          # category verdicts too (labels only; the private comparison detail stays private)
        for cat, c in out_cats.items():
            o = st_doc.get("categories", {}).get(cat)
            if o and c["scroll_lines"]:
                c["scroll_table_status"] = o["scroll_table_status"]
    out_items, excluded = {}, {}
    for gid, it in sorted(items.items()):
        cat, base, slots = it["category"], it["base"], it["slots"]
        # cosmetic and stat-less equipment (hair, faces, most cash items, GM gear) has nothing to price by stats.
        # Pet equipment stays: it takes speed and jump scrolls even though no source gives its base yet.
        if not (base or slots or it["shown_not_priced"] or cat == "Pet Equipment"):
            excluded[cat] = excluded.get(cat, 0) + 1
            continue
        lines = out_cats[cat]["scroll_lines"]
        max_gain = {}
        for ln in lines:
            for g in ln["grades"]:
                for k, v in g["adds"].items():
                    max_gain[k] = max(max_gain.get(k, 0), v)
        stats = sorted(set(base) | set(max_gain), key=STATS.index)
        natural = {k: [base.get(k, 0) - nat_range(base.get(k, 0)), base.get(k, 0) + nat_range(base.get(k, 0))] for k in stats if base.get(k)}
        ceiling = {}
        for k in stats:
            if slots is None and max_gain.get(k):
                ceiling[k] = {"value": None, "basis": "slot count unknown"}
                continue
            v = base.get(k, 0) + nat_range(base.get(k, 0)) + (slots or 0) * max_gain.get(k, 0)
            ceiling[k] = {"value": v, "basis": "base %d + roll %d + %s slots x best scroll +%d" % (base.get(k, 0), nat_range(base.get(k, 0)), slots, max_gain.get(k, 0))}
        if it.get("conflicts"):
            status = "CONFLICTING"
        elif it["sources"].get("gamedata") and it["sources"].get("itemdb"):
            status = "VERIFIED"           # current-version client data and the item list agree on every value
        elif it["sources"].get("gamedata"):
            status = "VERIFIED_CLIENT_ONLY"
        elif corro.get(it["name"]):
            status = "CORROBORATED"
        elif base or slots:
            status = "PROVISIONAL"
        else:
            status = "UNKNOWN"
        o_st = st_from.get(str(gid)) if st_from is not None else None
        classes = o_st["classes"] if o_st else classes_of(it["req_job_mask"] or 0)
        vbc = valued_by_class(cat, base, value_tbl, classes)
        # stats the market already prices on this item (own price lines in either world) join every class they can
        # matter to, after the table's order: evidence beats the table (accuracy on gloves, for example)
        for k in sorted(priced.get(it["name"], {}), key=STATS.index):
            for cl, lst in vbc.items():
                if k in lst or (k == "MATT" and cl not in ("Magician", "Beginner")) or (k == "ATT" and cl == "Magician" and cat not in WEAPON):
                    continue
                if k in ("STR", "DEX", "INT", "LUK") and cl not in ("Beginner",) and k not in (MAIN_OF.get(cl), SECOND_OF.get(cl)):
                    continue
                lst.append(k)
        rec = {"id": gid, "name": it["name"], "category": cat, "weapon": cat in WEAPON, "cash": it["cash"],
               "req_level": it["req_level"], "classes": classes,
               "base": base, "slots": slots, "natural_roll": natural, "scrollable_stats": out_cats[cat]["scrollable_stats"],
               "valued_by_class": vbc,
               "ceiling_for_flagging_only": ceiling, "base_status": status,
               "sources": sorted(k for k, v in it["sources"].items() if v)}
        if it["shown_not_priced"]:
            rec["shown_not_priced"] = it["shown_not_priced"]
        if it.get("req_stats"):
            rec["req_stats"] = it["req_stats"]
        if it.get("conflicts"):
            rec["conflicts"] = it["conflicts"]
        if it.get("req_differences"):
            rec["requirement_differences"] = it["req_differences"]
        if corro.get(it["name"]):
            rec["scanner_clean_copies"] = corro[it["name"]]
        if priced.get(it["name"]):
            rec["own_price_lines"] = sorted(priced[it["name"]], key=STATS.index)
        if st_from is not None:
            o = st_from.get(str(gid))
            if o:
                rec["base_status"] = o["base_status"]
                rec["sources"] = o["sources"]
                for k in ("classes", "req_level"):
                    rec[k] = o[k]
                if o.get("requirement_differences"):
                    rec["requirement_differences"] = [{"field": d["field"], "note": "item list differs from current client data; client data used"} for d in o["requirement_differences"]]
                if o.get("conflicts"):
                    rec["conflicts"] = [{"stat": d["stat"], "note": "sources disagree"} for d in o["conflicts"]]
                    rec["base_status"] = "CONFLICTING"
        out_items[str(gid)] = rec
    # names shared by more than one item (Blue Moon is an earring and a top): readers must not pick by name alone
    names = {}
    for r in out_items.values():
        names.setdefault(r["name"], []).append(r)
    ambiguous = {}
    for nm, lst in sorted(names.items()):
        if len(lst) > 1:
            sig = lambda r: json.dumps([r["category"], r["base"], r["slots"]], sort_keys=True)
            ambiguous[nm] = [{"id": r["id"], "category": r["category"], "slots": r["slots"],
                              "identical_stats_to_another": sum(1 for o in lst if sig(o) == sig(r)) > 1} for r in lst]
            for r in lst:
                r["name_shared_with"] = [o["id"] for o in lst if o["id"] != r["id"]]
    n = len(out_items)
    st_count = {}
    for r in out_items.values():
        st_count[r["base_status"]] = st_count.get(r["base_status"], 0) + 1
    return {
        "schema": SCHEMA,
        "generated_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "game_version": "3.1.0 (client data 1.1.0.0 of 2026-12-17)" if a.gamedata else "item list only",
        "public_variant": bool(a.public),
        "rules": {
            "unknown_is_null": "A stat that was not read is null (unknown). It is never 0, and a copy with an unread priced stat is never 'clean'.",
            "missing_line_is_zero_only_when": "A stat line missing from a read is 0 only when the read is complete (the Remaining Enhancements line, the tooltip's last line, was read) and a natural roll can take that stat to 0. A missing line for a base stat that cannot reach 0 is a misread: null, flagged base_line_missing (Cycle 6 finding D).",
            "exact_vs_stat_only": "variant_key is the EXACT comparison: same item, same condition, same slots left, same value of every stat any class prices. A table grouped by one stat's value (all 9 ATT gloves) is a STAT-ONLY comparison and must be labelled so, never called exact (Cycle 6 finding F).",
            "slots_unknown_is_not_clean": "When the remaining slots were not read, the copy's condition is unknown, never clean.",
            "exact_values_kept": "A copy is identified by its exact stats (e.g. 9 ATT). Groups such as '+4 or more' may be shown as an overview only; every exact value stays findable.",
            "ceiling_is_not_a_cap": "ceiling_for_flagging_only is computed from the scroll table. A copy above it is kept and flagged for review (misread, wrong item, or a scroll we do not know), never dropped, clipped or grouped away.",
            "natural_roll": {"formula": "a stat the item comes with rolls up to min(floor(base/10)+1, 5) either way; a stat it does not come with cannot roll",
                             "status": "CORROBORATED",
                             "evidence": "2,272 item-stat pairs over 840 items: 99%+ of clean copies inside the band (scanner reads, thread 03, Dec 19 2026); same rule as the board's natRange. Not proven: that the band is not wider by 1 on rare rolls."},
            "scroll_grades": [{"grade": g, "success_pct": p} for g, p in GRADES] + [{"note": "a failed scroll uses the slot and adds nothing; a failed Chaos scroll destroys the item half the time"}],
            "scroll_table_evidence": "With client data given: every grade's success rate and gains compared with the client data's own scroll record (categories[*].scroll_client_data_check; v3.1.0: 218 of 218 agree). Also matches two outside guides that cite v1.0.0 client data and a v3.0.0 check.",
            "shared_names": "Some names belong to several items (ambiguous_names). Resolve a copy by name with resolve(): it keeps only the items the copy's stats and slots fit, and says when more than one still fits. Never take the first item with the name.",
            "enhancement_split": "total observed = base + natural roll + scroll gains. The split is exact only on a clean copy (all slots left); otherwise it is a range.",
        },
        "stat_names": STAT_NAME,
        "ambiguous_names": ambiguous,
        "no_game_id_left_out": no_id,
        "counts": {"items": n, "statless_left_out_by_category": dict(sorted(excluded.items())), "by_base_status": st_count, "categories": len(out_cats),
                   "client_data_values_compared": gd_vals, "client_data_values_matching": gd_match,
                   "client_data_only_items": len(gd_only), "items_with_conflicts": len(gd_conf),
                   "items_with_requirement_differences": sum(1 for r in out_items.values() if r.get("requirement_differences")),
                   "scroll_grades_checked_against_client_data": sum((c.get("scroll_client_data_check") or {}).get("agree", 0) + len((c.get("scroll_client_data_check") or {}).get("differ", [])) for c in out_cats.values()),
                   "scroll_grades_differing": sum(len((c.get("scroll_client_data_check") or {}).get("differ", [])) for c in out_cats.values()),
                   "names_shared_by_several_items": len(ambiguous), "no_game_id_left_out": len(no_id),
                   "items_with_own_price_lines": sum(1 for r in out_items.values() if r.get("own_price_lines"))},
        "categories": out_cats,
        "items": out_items,
    }


# ---------------------------------------------------------------- reading one observed copy against the registry
def _steps(cat_rec, k):
    st = {0}
    for ln in cat_rec.get("scroll_lines", []):
        for g in ln["grades"]:
            st.add(g["adds"].get(k, 0))
    return sorted(st)


def _reach(steps, lo, hi, limit):
    """Scroll gain totals a stat can reach with between lo and hi passed scrolls (each pass adds one step)."""
    cur, out = {0}, set()
    for p in range(hi + 1):
        if p >= lo:
            out |= cur
        if p == hi:
            break
        cur = {a + b for a in cur for b in steps if a + b <= limit}
    return out


def classify(rec, cat_rec, obs):
    """One copy seen on the market -> its exact variant, condition and flags.
    obs: {"stats": {stat: int or None}, "slots_left": int or None, "passed": int or None, "tooltip_complete": bool}
    A stat missing from "stats" is 0 only when the whole tooltip was read (tooltip_complete: the reader reached the
    Remaining Enhancements line, and the game shows no line for a stat at 0). Otherwise it is unknown. A stat given as
    None was seen but not read, and stays unknown either way.
    Cycle 6 finding D hardening: tooltip_complete counts only when slots_left was read too (that line comes last, so a
    read without it is partial whatever the caller says). On a complete read, a missing line for a stat the item has a
    base value for is 0 only if a natural roll can take it to 0; otherwise it is unknown and flagged base_line_missing
    (a misread line, not a zero).
    Nothing is dropped, clipped or grouped: a value above the computed ceiling or outside the scroll table is kept and
    flagged. A stat that was not read stays None. Slots not read leave the condition unknown, never clean."""
    base, slots = rec.get("base", {}), rec.get("slots")
    got = obs.get("stats") or {}
    sl, passed = obs.get("slots_left"), obs.get("passed")
    flags, unknown = [], []
    used = None
    if sl is not None and slots is not None:
        if sl < 0 or sl > slots:
            flags.append("slots_impossible")
        else:
            used = slots - sl
    if passed is not None and (passed < 0 or (used is not None and passed > used)):
        flags.append("passed_impossible")
        passed = None
    valued = []
    for lst in rec.get("valued_by_class", {}).values():
        for k in lst:
            if k not in valued:
                valued.append(k)
    keys = [k for k in STATS if k in base or k in rec.get("scrollable_stats", []) or k in valued or k in got]
    out_stats, natural, gain = {}, {}, {}
    complete = bool(obs.get("tooltip_complete")) and sl is not None
    for k in keys:
        v = got.get(k) if k in got else (0 if complete else None)
        if k not in got and complete and base.get(k, 0) - nat_range(base.get(k, 0)) > 0:
            flags.append("base_line_missing:" + k)
            v = None
        if v is None:
            out_stats[k] = None
            if k in valued or k in base:
                unknown.append(k)
            continue
        if not isinstance(v, int) or isinstance(v, bool):
            flags.append("not_a_number:" + k)
            out_stats[k] = None
            unknown.append(k)
            continue
        out_stats[k] = v
        b, r = base.get(k, 0), nat_range(base.get(k, 0))
        d = v - b
        ceil = (rec.get("ceiling_for_flagging_only", {}).get(k) or {}).get("value")
        if ceil is not None and v > ceil:
            flags.append("above_computed_ceiling:" + k)
        if k not in base and k not in rec.get("scrollable_stats", []):
            if v != 0:          # 0 is what a complete read says about a stat the item does not have: not a finding
                flags.append("stat_this_item_cannot_have:" + k)
            continue
        if used is None:
            continue
        if used == 0:
            natural[k] = [d, d]
            gain[k] = [0, 0]
            if abs(d) > r:
                flags.append("outside_natural_roll:" + k)
            continue
        lo, hi = (passed, passed) if passed is not None else (0, used)
        reach = sorted(g for g in _reach(_steps(cat_rec, k), lo, hi, d + r) if abs(d - g) <= r)
        if not reach:
            flags.append("unexplained_by_scroll_table:" + k)
            continue
        gain[k] = [reach[0], reach[-1]]
        natural[k] = [d - reach[-1], d - reach[0]]
    if used is None:
        cond = "unknown"
    elif used == 0:
        cond = "clean"
    elif any(g[0] > 0 for g in gain.values()):
        cond = "enhanced"
    elif all(g[1] == 0 for g in gain.values()) and not [k for k in unknown if k in valued]:
        cond = "slots used, no gain"
    else:
        cond = "slots used, gain uncertain"
    key = "%s|%s|slots_left=%s|" % (rec["id"], cond, "?" if sl is None else sl) + ",".join(
        "%s=%s" % (k, "?" if out_stats.get(k) is None else out_stats[k]) for k in STATS if k in valued)
    return {"id": rec["id"], "condition": cond, "slots_used": used, "stats": out_stats, "unknown_stats": unknown,
            "natural": natural, "scroll_gain": gain, "flags": flags, "variant_key": key,
            "complete": not unknown and used is not None}


def _misfit(res):
    return sum(1 for f in res["flags"] if f.split(":")[0] in ("stat_this_item_cannot_have", "unexplained_by_scroll_table", "slots_impossible", "above_computed_ceiling", "outside_natural_roll"))


def resolve(reg, name, obs):
    """A copy seen under a name -> which registry item it is. Every item with that name is tried; the ones the copy's
    stats and slots fit best are kept. ambiguous is True when more than one still fits (then price none of them by
    guess). Returns {"name", "candidates": [ids], "ambiguous", "id" (the one item, or None), "result" (its classify)}."""
    ids = sorted(r["id"] for r in reg["items"].values() if r["name"] == name)
    scored = []
    for i in ids:
        rec = reg["items"][str(i)]
        res = classify(rec, reg["categories"][rec["category"]], obs)
        scored.append((_misfit(res), i, res))
    if not scored:
        return {"name": name, "candidates": [], "ambiguous": False, "id": None, "same_stats": False, "price_id": None, "result": None}
    best = min(sc[0] for sc in scored)
    keep = [sc for sc in scored if sc[0] == best]
    one = keep[0] if len(keep) == 1 else None
    # twins (same category, base stats and slots, e.g. the two Dark Shadow tops) cannot be told apart and do not need
    # to be: they share one price id, the lowest, so their copies are priced together instead of dropped
    sig = lambda i: json.dumps([reg["items"][str(i)][k] for k in ("category", "base", "slots")], sort_keys=True)
    same = len(keep) > 1 and len({sig(sc[1]) for sc in keep}) == 1
    pid = one[1] if one else (keep[0][1] if same else None)
    return {"name": name, "candidates": [sc[1] for sc in keep], "ambiguous": len(keep) > 1,
            "id": one[1] if one else None, "same_stats": same, "price_id": pid,
            "result": one[2] if one else (keep[0][2] if same else None)}


def main(argv=None):
    p = argparse.ArgumentParser()
    p.add_argument("--itemdb", required=True); p.add_argument("--board", required=True)
    p.add_argument("--gamedata"); p.add_argument("--summary"); p.add_argument("--summary-z", dest="summary_z")
    p.add_argument("--scanner"); p.add_argument("--public", action="store_true")
    p.add_argument("--statuses", help="private registry to copy base_status, sources and class requirements from (labels only, no private values)"); p.add_argument("--out", required=True)
    a = p.parse_args(argv)
    reg = build(a)
    with open(a.out, "w") as fh:
        json.dump(reg, fh, indent=1, sort_keys=False)
    print(json.dumps(reg["counts"]))


if __name__ == "__main__":
    main()
