#!/usr/bin/env python3
"""Build the MapleFM canonical game database (schema.sql) from git-tracked source snapshots.

Offline and standard library only. Reads the snapshot directory (default: ./snapshot) holding copies of the files
the site already builds from approved sources, and writes gamedb.sqlite plus a JSON export:

  python3 build.py [--snapshot DIR] [--out DIR]

What each input is and how far it can be trusted is set in SOURCES and in the CONFIDENCE rules below, not guessed
per record. The build is deterministic: the same snapshot gives the same database (build time aside).
"""
import argparse, gzip, hashlib, json, os, re, sqlite3, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
SCHEMA_VERSION = "gamedb/0.2"   # 0.2: layers (observation, validated, public export); additive over 0.1

CONFIDENCE = [  # (class, rank, meaning) rank: higher = more reliable; used for inheritance
    ("VERIFIED", 90, "Authoritative evidence applicable to the stated game version."),
    ("OBSERVED", 70, "Directly measured through an approved observation."),
    ("CORROBORATED", 80, "Supported by evidence from two or more independent lineages."),
    ("CALCULATED", 60, "Derived from identified inputs by a documented calculation; never above its weakest input."),
    ("ESTIMATED", 40, "Based on stated assumptions with uncertainty."),
    ("PROVISIONAL", 30, "Awaiting sufficient verification."),
    ("CONFLICTING", 20, "Relevant sources disagree; no winner chosen."),
    ("OUTDATED", 15, "Read before a change that may affect it; needs current-version validation."),
    ("UNKNOWN", 0, "Insufficient information; value is null, never 0."),
]

SOURCES = [
    # id, name, kind, approval, lineage_root, url, licence, notes
    ("io-mcw", "maplestory.io Classic World game data", "game-data", "approved", "game-files",
     "https://maplestory.io/api/MCW/", None, "Approved source 2. Data sets 1 and 1.2 predate the Dec 9 2026 patch 3.0.0."),
    ("wiki-cargo", "MapleStory Classic Wiki (Cargo tables, copy of 2026-11-29)", "wiki", "approved", "wiki-editors",
     "https://mapleclassic.wiki/", "CC BY-NC-SA 4.0", "Approved source 3 (bot account). Wiki down since Nov 30; frozen copy."),
    ("wiki-community-rates", "MapleStory Classic Wiki community drop and meso measurements", "wiki", "approved", "wiki-community-measurement",
     "https://mapleclassic.wiki/", "CC BY-NC-SA 4.0", "Drop rates and meso figures players measured and entered on the wiki."),
    ("nexon-notes", "Nexon official patch notes", "official", "approved", "nexon",
     "https://www.nexon.com/maplestory/news/", None, "Approved source 1. Values as stated in the notes, read by hand into tools/gamepatch.json."),
    ("client-reading-3.0.0", "v3.0.0 client readings (Dec 9 2026)", "client-reading", "approved", "meowdb-author",
     None, None, "Owner exception Dec 9, then MeowDB approved (owner decision G1, Dec 19). Thread 05: read from screenshots posted by MeowDB's author. Flagged until game files replace them."),
    ("scanner-client-ids", "Item ids read by the Partner scanner from shop listings", "scanner", "pending", "partner-scanner",
     None, None, "Ids not in any published game data; no independent confirmation (gamepatch equipment_ids)."),
    ("world-derived", "data/world.json monster stats (game files first, wiki where missing, patches applied)", "derived", "approved", "game-files",
     None, None, "Per-field source is not recorded in world.json, so game-file and wiki values cannot be told apart here."),
    ("itemdb-carried-stats", "data/itemdb.json equipment base stats carried over between builds", "derived", "approved", "meowdb",
     "https://meowdb.com/", None, "Filled from MeowDB first (itemdb.py, Oct 21 2026: its owners allowed use), carried over since MeowDB calls paused Nov 19, mixed per field with game-file values. MeowDB approved again by owner decision G1 (Dec 19); kept and validated, not removed."),
    ("legacy-reported-drops", "MeowDB player drop reports (tools/drops_reported.json, last refreshed before Nov 19 2026)", "derived",
     "approved", "meowdb", "https://meowdb.com/", None,
     "Monster drops MeowDB players reported (score 1 or more). A reported drop says the item drops; it gives no rate. Approved by owner decision G1 (Dec 19)."),
    ("reported-mesos", "tools/mesos_reported.json: player reports of mesos a kill (origin not recorded)", "derived", "pending",
     "unknown-player-reports", None, None, "Used only where the wiki has no measurement. Origin of the reports is not documented."),
    ("sourced-drops", "tools/drops_sourced.json: drops read by hand from named public sites", "derived", "research-only",
     "named-public-sites", None, None, "Policy allows other sites for gap-spotting only; these 2 drops are used as data today."),
    ("metaroad-rates", "Spawn-rate (mobRate) values copied from MetaRoad on Nov 19 into tools/gamepatch.json", "derived", "research-only",
     "metaroad", None, None, "Not an approved source. Old values match maplestory.io MCW/1 exactly (thread 05)."),
    ("gamepatch-unattributed", "tools/gamepatch.json changes whose supplier is not recorded", "derived", "pending", "unattributed",
     None, None, "Kept provisional until the origin is recorded."),
    ("cfm-model", "Club FM site model assumptions", "model", "pending", "club-fm",
     None, None, "Values the site assumes that no approved source has been matched to yet."),
    ("wzdump-classic", "Classic client data, third-party JSON dumps of the game's own files (jaydieudigne-cmyk/maplestory-wz-dumps)",
     "client-dump", "approved-internal", "game-client", "https://github.com/jaydieudigne-cmyk/maplestory-wz-dumps",
     "none stated; data (c) Nexon", "Datamined (owner decision G3: internal use). One dump per patch. Raw files kept only in private storage; values stay private until reviewed."),
]

# Which sources may reach the public layer (layer 4), and the credit a page must show. Private research keeps everything.
PUBLIC = {"io-mcw": (1, "maplestory.io"), "wiki-cargo": (1, "MapleStory Classic Wiki (CC BY-NC-SA 4.0)"),
          "wiki-community-rates": (1, "MapleStory Classic Wiki (CC BY-NC-SA 4.0)"), "nexon-notes": (1, None),
          "client-reading-3.0.0": (1, None), "world-derived": (1, None),
          "itemdb-carried-stats": (1, "NiaMeowDB (meowdb.com)"), "legacy-reported-drops": (1, "NiaMeowDB (meowdb.com)"),
          "scanner-client-ids": (0, None), "reported-mesos": (0, None), "sourced-drops": (0, None), "metaroad-rates": (0, None),
          "gamepatch-unattributed": (0, None), "cfm-model": (0, None), "wzdump-classic": (0, None)}
# Inputs whose values come from tools/gamepatch.json wherever they are read in the build
GAMEPATCH_SOURCES = {"nexon-notes", "client-reading-3.0.0", "scanner-client-ids", "metaroad-rates", "gamepatch-unattributed"}

# thread 05's source registry ids (dev-cycle-3/05/sources.json, schema clubfm.sources/1)
REGISTRY = {"io-mcw": "MSIO-MCW", "wiki-cargo": "WIKI", "wiki-community-rates": "WIKI", "nexon-notes": "NX-WEB",
            "client-reading-3.0.0": "CF-CLIENT-DEC9", "scanner-client-ids": "CF-PARTNER", "world-derived": "CF-ITEMDB",
            "itemdb-carried-stats": "CF-ITEMDB-MEOW", "legacy-reported-drops": "CF-DROPS-REPORTED",
            "reported-mesos": "CF-PLAYER-REPORTS", "sourced-drops": "CF-PLAYER-REPORTS", "metaroad-rates": "CF-METAROAD-RATE",
            "cfm-model": None, "gamepatch-unattributed": None, "wzdump-classic": "WZ-DUMPS"}
# Game patches known to exist. 3.1.0 (Dec 17) is known from Nexon's feed (thread 05, Dec 19); its changes are not read
# into tools/gamepatch.json yet, so every value in this database is at best carried forward from an older version.
KNOWN_PATCHES = [("3.1.0", "2026-12-17", "Known from Nexon's news feed (thread 05 source review, Dec 19). Changes not read yet.")]
# Who actually supplied each patch change in tools/gamepatch.json (from its own notes and thread 05's review).
PATCH_SRC = {("1.1.0", "mobs"): ("wiki-cargo", "VERIFIED"), ("1.1.0", "skills"): ("wiki-cargo", "CALCULATED"),
             ("2.0.0", "mobs"): ("wiki-cargo", "VERIFIED"), ("2.0.0", "map_rate"): ("metaroad-rates", "PROVISIONAL"),
             ("2.1.0", "mobs"): ("nexon-notes", "VERIFIED"),
             ("3.0.0", "mobs"): ("client-reading-3.0.0", "PROVISIONAL"), ("3.0.0", "map_rate"): ("client-reading-3.0.0", "PROVISIONAL"),
             ("3.0.0", "skills"): ("nexon-notes", "CALCULATED")}


def patch_src(ver, kind):
    return PATCH_SRC.get((ver, kind), ("gamepatch-unattributed", "PROVISIONAL"))


CLASS_NAMES = {0: "Beginner", 100: "Warrior", 110: "Fighter", 120: "Page", 130: "Spearman", 200: "Magician",
               210: "Wizard (Fire, Poison)", 220: "Wizard (Ice, Lightning)", 230: "Cleric", 300: "Bowman", 310: "Hunter",
               320: "Crossbowman", 400: "Thief", 410: "Assassin", 420: "Bandit"}
MOB_PATCH_FIELDS = {"maxHP": "hp", "magicDefense": "mdef", "physicalDefense": "wdef", "level": "lv", "exp": "exp",
                    "physicalDamage": "atk", "magicDamage": "matk", "accuracy": "acc", "evasion": "eva"}
MOB_FIELDS = ["lv", "hp", "exp", "atk", "matk", "acc", "eva", "wdef", "mdef", "kb", "weak", "resist", "elem", "undead", "boss"]
ZERO_IS_GAP = {"lv", "hp", "exp"}   # world.py writes 0 when neither source had the number


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", (s or "").lower()).strip("-")


class DB:
    def __init__(self, path):
        if os.path.exists(path): os.remove(path)
        self.c = sqlite3.connect(path)
        self.c.executescript(open(os.path.join(HERE, "schema.sql"), encoding="utf-8").read())
        self.c.executemany("INSERT INTO confidence_class VALUES (?,?,?)", CONFIDENCE)
        self.ents = {}
        self.stats = {}
        self.ev = None          # layer 1 observation of the input being read (set per section)
        self.obs = {}           # snapshot file name -> observation id
        self.covers = {}        # data set version -> newest patch it is known to include

    def entity(self, eid, typ, name, game_id=None, status="current", first_seen=None, notes=None):
        if eid in self.ents: return eid
        self.c.execute("INSERT INTO entity VALUES (?,?,?,?,?,?,?)", (eid, typ, game_id, name, status, first_seen, notes))
        self.ents[eid] = typ
        return eid

    def fact(self, eid, attr, value, src, ver, acq, conf, method, unit=None, status="current", vs=None,
             flags=None, note=None, supersedes=None):
        if value is None and conf != "UNKNOWN": raise ValueError(f"null value must be UNKNOWN: {eid} {attr}")
        newest = getattr(self, "newest", None)
        vs = "current-version" if newest and (ver == newest or self.covers.get(ver) == newest) else ("unversioned" if ver.startswith("cfm:") else "carried-forward")
        cur = self.c.execute(
            "INSERT INTO fact (entity_id,attr,value_json,unit,source_id,game_version,acquired_at,verified_at,confidence,method,"
            "status,supersedes,version_status,flags,note,evidence_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (eid, attr, None if value is None else json.dumps(value, ensure_ascii=False, sort_keys=True), unit, src, ver, acq, acq,
             conf, method, status, supersedes, vs, json.dumps(flags) if flags else None, note, self.evidence(src)))
        fid = cur.lastrowid
        if supersedes: self.c.execute("UPDATE fact SET superseded_by=?, status='superseded' WHERE fact_id=?", (fid, supersedes))
        return fid

    def rel(self, typ, src, dst, props, source, ver, acq, conf, flags=None, note=None, status="current"):
        cur = self.c.execute(
            "INSERT INTO relation (type,src,dst,props_json,source_id,game_version,acquired_at,confidence,status,flags,note,evidence_id) "
            "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            (typ, src, dst, json.dumps(props, ensure_ascii=False, sort_keys=True) if props else None, source, ver, acq, conf, status,
             json.dumps(flags) if flags else None, note, self.evidence(source)))
        return cur.lastrowid

    def evidence(self, src):
        if src in GAMEPATCH_SOURCES and "gamepatch.json" in self.obs: return self.obs["gamepatch.json"]
        return self.ev

    def observe(self, source_id, locator, acquired, sha256=None, nbytes=None, method="repo-file-copy", storage="public-repo",
                usage="public", version=None):
        cur = self.c.execute("INSERT INTO observation (source_id,locator,game_version,acquired_at,sha256,bytes,method,storage,usage) "
                             "VALUES (?,?,?,?,?,?,?,?,?)", (source_id, locator, version, acquired, sha256, nbytes, method, storage, usage))
        return cur.lastrowid

    def repatch(self, cur_fid, eid, attr, old, old_src, old_ver, old_acq, new_src, new_ver, new_acq, conf, method, note=None):
        """world.json already holds a patched value: record the value before the patch as superseded history and
        re-attribute the current fact to whoever supplied the patch value (one row each, linked both ways)"""
        f0 = self.fact(eid, attr, old, old_src, old_ver, old_acq, "VERIFIED", "read-game-data", status="superseded",
                       note=f"value before patch {new_ver}")
        vs = "current-version" if new_ver == self.newest else "carried-forward"
        self.c.execute("UPDATE fact SET source_id=?, game_version=?, acquired_at=?, verified_at=?, confidence=?, method=?, supersedes=?, "
                       "version_status=?, flags=NULL, note=? WHERE fact_id=?", (new_src, new_ver, new_acq, new_acq, conf, method, f0, vs, note, cur_fid))
        self.c.execute("UPDATE fact SET superseded_by=? WHERE fact_id=?", (cur_fid, f0))
        return cur_fid

    def history(self, eid, attr, old, new, old_src, old_ver, new_src, new_ver, acq, new_conf, new_method, old_acq=None, note=None, unit=None):
        """record old (now superseded) and new (current) values of one attribute"""
        f0 = self.fact(eid, attr, old, old_src, old_ver, old_acq or acq, "VERIFIED", "read-game-data", unit=unit)
        return self.fact(eid, attr, new, new_src, new_ver, acq, new_conf, new_method, unit=unit, vs="current-version",
                         supersedes=f0, note=note)


def load(snap, name):
    p = os.path.join(snap, name)
    return json.load(open(p, encoding="utf-8"))


def sha(path):
    return hashlib.sha256(open(path, "rb").read()).hexdigest()[:16]


def build(snap, out, private=None):
    os.makedirs(out, exist_ok=True)
    dbp = os.path.join(out, "gamedb.sqlite")
    db = DB(dbp)
    c = db.c
    meta = load(snap, "SNAPSHOT.json")          # when and from where each file was copied
    acq = {k: v["copied_at"] for k, v in meta["files"].items()}

    for s in SOURCES:
        snapf = ", ".join(f"{k} ({v['copied_at'][:10]})" for k, v in meta["files"].items() if s[0] in v.get("sources", []))
        pub, credit = PUBLIC.get(s[0], (0, None))
        c.execute("INSERT INTO source (source_id,name,kind,approval,lineage_root,url,licence,snapshot,notes,registry_id,public_ok,attribution) "
                  "VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", s[:7] + (snapf or None, s[7], REGISTRY.get(s[0]), pub, credit))
    for fn, v in sorted(meta["files"].items()):      # layer 1: one observation per input file, with its hash
        srcs = v.get("sources") or ["world-derived"]
        pth = os.path.join(snap, fn)
        db.obs[fn] = db.observe(srcs[-1] if fn == "itemdb.json" else srcs[0], "snapshot/" + fn + " (from " + v["from"] + ")", v["copied_at"],
                                sha(pth) if os.path.exists(pth) else v["sha256_16"], os.path.getsize(pth) if os.path.exists(pth) else None)
    gp = load(snap, "gamepatch.json")
    versions = [("io:MCW-1", "dataset", None, "1.0.0", "maplestory.io Classic World data set 1 (launch data)."),
                ("io:MCW-1.2", "dataset", None, "2.0.0", "maplestory.io Classic World data set 1.2 (= v2.0.0 data, thread 05), newest served on 2026-12-18."),
                ("wiki:2026-11-29", "dataset", "2026-11-29", "2.1.0", "Frozen wiki copy (wiki down since Nov 30)."),
                ("cfm:unversioned", "dataset", None, None, "Club FM model values with no game version.")]
    for p in gp["patches"]:
        versions.append((p["version"], "patch", p["date"], p["version"], (p.get("about") or "")[:300] or None))
    for v, d, n in KNOWN_PATCHES:
        if not any(x[0] == v for x in versions): versions.append((v, "patch", d, v, n))
    c.executemany("INSERT INTO game_version VALUES (?,?,?,?,?)", versions)
    newest_patch = max(gp["patches"], key=lambda p: p["date"])["version"]      # newest patch read into gamepatch.json
    db.newest = max((x for x in versions if x[1] == "patch"), key=lambda x: x[2])[0]   # newest patch known to exist

    # ------------------------------------------------------------------ items (maplestory.io via data/itemdb.json)
    idb = load(snap, "itemdb.json")
    kinds = idb["kinds"]
    a_i = acq["itemdb.json"]
    db.ev = db.obs["itemdb.json"]
    name_ids = {}
    jobbits = {1: "Warrior", 2: "Magician", 4: "Bowman", 8: "Thief", 16: "Pirate"}
    gp3 = gp["patches"][-1]
    patch_names = set(gp3.get("equipment") or {}) | set(gp3.get("item_ids") or {}) | {n for v in (gp3.get("items") or {}).values() for n in v}
    db.stats["itemdb_rows_from_patch_notes"] = 0
    db.stats["itemdb_rows_without_game_id"] = 0
    for row in idb["items"]:
        name, gid, lv, jobs, cash, k, npc = row[:7]
        if name in patch_names:          # itemdb.py adds these from tools/gamepatch.json, not from the game data
            db.stats["itemdb_rows_from_patch_notes"] += 1
            if not gid: db.stats["itemdb_rows_without_game_id"] += 1
            eid = db.entity(f"item:{gid}" if gid else f"item:cfm-{slug(name)}", "item", name, game_id=gid or None,
                            status="provisional", first_seen=newest_patch, notes="added from patch notes; not in published game data")
            name_ids.setdefault(name, []).append(eid)
            db.fact(eid, "name", name, "nexon-notes", newest_patch, acq["gamepatch.json"], "VERIFIED", "read-patch-notes", vs="current-version")
            db.fact(eid, "category", kinds[k], "cfm-model", "cfm:unversioned", a_i, "PROVISIONAL", "derived",
                    note="nearest kind the item list already uses (gamepatch items_note)")
            continue
        if not gid:
            db.stats["itemdb_rows_without_game_id"] += 1
        eid = db.entity(f"item:{gid}", "item", name, game_id=gid)
        name_ids.setdefault(name, []).append(eid)
        V = "io:MCW-1"
        db.fact(eid, "name", name, "io-mcw", V, a_i, "VERIFIED", "read-game-data")
        db.fact(eid, "category", kinds[k], "io-mcw", V, a_i, "VERIFIED", "read-game-data")
        db.fact(eid, "req_level", lv, "io-mcw", V, a_i, "VERIFIED", "read-game-data", unit="level")
        db.fact(eid, "req_jobs", [jobbits[b] for b in sorted(jobbits) if jobs & b] or ["any"], "io-mcw", V, a_i, "VERIFIED", "read-game-data")
        db.fact(eid, "cash", bool(cash), "io-mcw", V, a_i, "VERIFIED", "read-game-data")
        if not cash:
            if npc: db.fact(eid, "npc_sell_price", npc, "io-mcw", V, a_i, "VERIFIED", "read-game-data", unit="mesos")
            else: db.fact(eid, "npc_sell_price", None, "io-mcw", V, a_i, "UNKNOWN", "read-game-data", unit="mesos",
                          note="0 in itemdb means the game data gave no price")
        if len(row) > 7 and isinstance(row[7], dict):
            db.fact(eid, "base_stats", row[7], "itemdb-carried-stats", V, a_i, "PROVISIONAL", "carried-over",
                    flags=["meowdb-lineage", "per-field-origin-mixed", "validate-against-game-data"])
    # names used by other files -> ids: the item guide's own id list first, then names that are unique in itemdb
    guide = load(snap, "itemguide.json")
    item_by_name = {}
    for n, i in guide.get("ids", {}).items():
        if f"item:{i}" in db.ents: item_by_name[n] = f"item:{i}"
    for n, es in name_ids.items():
        if n not in item_by_name and len(es) == 1: item_by_name[n] = es[0]
    db.stats["item_names_ambiguous"] = sum(1 for n, es in name_ids.items() if len(es) > 1 and n not in item_by_name)

    def item_ref(n):
        if n in item_by_name: return item_by_name[n]
        e = db.entity(f"item:cfm-{slug(n)}", "item", n, status="provisional", notes="named by a source; no game id matched")
        item_by_name[n] = e
        return e

    # ------------------------------------------------------------------ regions, maps, NPCs, portals, spawns (wiki + io)
    w = load(snap, "world.json")
    a_w = acq["world.json"]
    db.ev = db.obs["world.json"]
    WV, WK = "io:MCW-1.2", "wiki:2026-11-29"
    map_by_name = {}
    for n, m in w["maps"].items():
        map_by_name[n] = f"map:{m['id']}"
    mob_by_name = {n: f"mob:{m['id']}" for n, m in w["mobs"].items() if m.get("id")}

    def map_ref(n):
        if n in map_by_name: return map_by_name[n]
        e = db.entity(f"map:cfm-{slug(n)}", "map", n, status="provisional", notes="named by a source; not in world.json")
        map_by_name[n] = e
        return e

    def npc_ref(n):
        return db.entity(f"npc:cfm-{slug(n)}", "npc", n, notes="NPC game ids are not in Club FM's files yet")

    for n, m in w["maps"].items():   # every map and monster exists before any edge points at it
        db.entity(f"map:{m['id']}", "map", n, game_id=m["id"], first_seen=m.get("since"))
    for n, m in w["mobs"].items():
        if m.get("id"): db.entity(f"mob:{m['id']}", "mob", n, game_id=m["id"])
    for n, m in w["maps"].items():
        eid = f"map:{m['id']}"
        reg = db.entity(f"region:{slug(m['region'])}", "region", m["region"])
        db.rel("in_region", eid, reg, None, "wiki-cargo", WK, a_w, "VERIFIED")
        db.fact(eid, "name", n, "wiki-cargo", WK, a_w, "VERIFIED", "read-wiki")
        db.fact(eid, "map_type", m["type"], "wiki-cargo", WK, a_w, "VERIFIED", "read-wiki")
        db.fact(eid, "town", bool(m["town"]), "wiki-cargo", WK, a_w, "VERIFIED", "read-wiki")
        lo, hi = (m.get("lv") or [None, None])[:2]
        if lo is not None or hi is not None:
            db.fact(eid, "recommended_level", [lo, hi], "wiki-cargo", WK, a_w, "VERIFIED", "read-wiki", unit="level")
        db.fact(eid, "size_px", [m["w"], m["h"]], "io-mcw", WV, a_w, "VERIFIED", "read-game-data", unit="px")
        db.fact(eid, "minimap", bool(m.get("mm")), "io-mcw", WV, a_w, "VERIFIED", "read-game-data")
        # spawn-rate multiplier: patches changed some (history kept below)
        if m.get("rate") is not None:
            db.fact(eid, "mob_rate", m["rate"], "io-mcw", WV, a_w, "VERIFIED", "read-game-data")
        for x in m["portals"]:
            dst = map_ref(x[0])
            db.rel("portal", eid, dst, {"kind": x[1], "x": x[2], "y": x[3], "portal": x[4]}, "wiki-cargo", WK, a_w, "VERIFIED")
        for mn, cnt in m["mobs"]:
            mid = mob_by_name.get(mn)
            if not mid: continue
            db.rel("spawns_on", mid, eid, {"count": cnt}, "wiki-cargo", WK, a_w, "VERIFIED")
        for x in m["npcs"]:
            db.rel("npc_on", npc_ref(x[0]), eid, {"x": x[1], "y": x[2], "role": x[3] or None}, "wiki-cargo", WK, a_w, "VERIFIED")
        for s in m["shops"]:
            db.rel("shop_on", npc_ref(s), eid, None, "wiki-cargo", WK, a_w, "VERIFIED")
    # patch changes to spawn rates: old value from the game data, new from Nexon's notes
    for p in gp["patches"]:
        for k, ch in (p.get("map_rate") or {}).items():
            eid = f"map:{k}"
            if eid not in db.ents or not isinstance(ch.get("mobRate"), list): continue
            old, new = ch["mobRate"]
            cur = c.execute("SELECT fact_id, value_json FROM fact WHERE entity_id=? AND attr='mob_rate' AND status='current'", (eid,)).fetchone()
            if cur and json.loads(cur[1]) == new:
                ps, pc = patch_src(p["version"], "map_rate")
                db.repatch(cur[0], eid, "mob_rate", old, "io-mcw", WV, a_w, ps, p["version"], acq["gamepatch.json"], pc, "carried-over",
                           note="patch value already applied in world.json")
    for n in (gp["patches"][-1].get("maps_new") or []):
        if n not in map_by_name:
            e = db.entity(f"map:cfm-{slug(n)}", "map", n, status="provisional", first_seen=newest_patch,
                          notes="new in patch notes; not in game data or wiki yet")
            map_by_name[n] = e
            db.fact(e, "name", n, "nexon-notes", newest_patch, acq["gamepatch.json"], "VERIFIED", "read-patch-notes", vs="current-version")

    # transport: taxis, VIP taxis, boats (wiki)
    for kind, rows in (("cab", w.get("cabs") or []), ("vip-cab", w.get("vip") or []), ("boat", w.get("boats") or [])):
        for r in rows:
            props = {"mode": kind, "fare": r[2]}
            if kind != "boat" and len(r) > 3: props["fare_alt"] = r[3]
            if kind == "boat": props["npc"] = r[3]
            unconf = kind == "boat" and len(r) > 4 and r[4] == "unconfirmed"
            db.rel("transport", map_ref(r[0]), map_ref(r[1]), props, "wiki-cargo", WK, a_w,
                   "PROVISIONAL" if unconf or r[2] is None else "VERIFIED", flags=["unconfirmed"] if unconf else None)
    # potions sold in shops (wiki), with the NPC buy price
    for pn, pv in (w.get("pots") or {}).items():
        ie = f"item:{pv['id']}" if f"item:{pv['id']}" in db.ents else item_ref(pn)
        for wh in pv.get("where") or []:
            db.rel("sells", map_ref(wh), ie, {"price": pv.get("npc")}, "wiki-cargo", WK, a_w, "VERIFIED")
        heal = {k: pv[k] for k in ("hp", "mp", "pct") if k in pv}
        db.fact(ie, "recovery", heal, "io-mcw", WV, a_w, "VERIFIED", "read-game-data")

    # ------------------------------------------------------------------ monsters
    for n, m in w["mobs"].items():
        if not m.get("id"): continue
        eid = db.entity(f"mob:{m['id']}", "mob", n, game_id=m["id"])
        for f in MOB_FIELDS:
            if f not in m: continue
            v = m[f]
            if f in ZERO_IS_GAP and not v:
                db.fact(eid, f, None, "world-derived", WV, a_w, "UNKNOWN", "derived", note="0 in world.json: no source had it")
                continue
            db.fact(eid, f, v, "world-derived", WV, a_w, "VERIFIED", "derived", flags=["per-field-source-not-recorded"])
        if m.get("meso"):
            lo, hi, ch = m["meso"][:3]
            if m["meso"][3] == "wiki":
                db.fact(eid, "meso_drop", {"min": lo, "max": hi, "chance_pct": ch}, "wiki-community-rates", WK, a_w, "OBSERVED",
                        "read-wiki", unit="mesos", flags=None if ch is not None else ["chance-unknown"])
            else:
                db.fact(eid, "meso_drop", {"min": lo, "max": hi, "chance_pct": ch}, "reported-mesos", "cfm:unversioned", a_w, "PROVISIONAL",
                        "carried-over", unit="mesos", flags=["origin-undocumented"] + ([] if ch is not None else ["chance-unknown"]))
    # monster stat changes from patch notes (world.json already holds the new value)
    for p in gp["patches"]:
        for k, ch in (p.get("mobs") or {}).items():
            eid = f"mob:{k}"
            if eid not in db.ents: continue
            for pf, pair in ch.items():
                f = MOB_PATCH_FIELDS.get(pf)
                if not f or not isinstance(pair, list): continue
                cur = c.execute("SELECT fact_id, value_json FROM fact WHERE entity_id=? AND attr=? AND status='current'", (eid, f)).fetchone()
                if not cur or json.loads(cur[1]) != pair[1]: continue
                ps, pc = patch_src(p["version"], "mobs")
                db.repatch(cur[0], eid, f, pair[0], "io-mcw", WV, a_w, ps, p["version"], acq["gamepatch.json"], pc, "carried-over")
    for n, m in (gp["patches"][-1].get("mobs_new") or {}).items():
        eid = db.entity(f"mob:cfm-{slug(n)}", "mob", n, status="provisional", first_seen=newest_patch,
                        notes="new in patch 3.0.0; game id not published")
        unknown = set(m.get("unknown") or [])
        for f in MOB_FIELDS:
            if f not in m: continue
            if f in unknown:
                db.fact(eid, f, None, "client-reading-3.0.0", newest_patch, acq["gamepatch.json"], "UNKNOWN", "client-reading", vs="current-version")
            else:
                db.fact(eid, f, m[f], "client-reading-3.0.0", newest_patch, acq["gamepatch.json"], "PROVISIONAL", "client-reading",
                        vs="current-version", flags=["owner-exception", "no-public-credit"])
        mob_by_name[n] = eid

    # ------------------------------------------------------------------ drops, NPC shops, crafting, quest links (item guide)
    a_g = acq["itemguide.json"]
    db.ev = db.obs["itemguide.json"]
    sd = load(snap, "drops_sourced.json").get("drops") or {}
    sourced = {(mob.lower(), nm) for mob, m in sd.items() for _, nm in m.get("d", [])}
    seen = load(snap, "drops_seen.json")
    sourced |= {(mob.lower(), nm) for mob, m in seen.items() if isinstance(m, dict) for _, nm in m.get("d", [])}
    # MeowDB's reported drops, read directly now that the source is approved (owner decision G1, Dec 19 2026)
    rep_path = os.path.join(snap, "drops_reported.json")
    reported = {}
    if os.path.exists(rep_path):
        for mob_name, m in load(snap, "drops_reported.json").items():
            for gid, nm in m.get("d", []):
                reported[(mob_name.lower(), nm)] = int(gid) if str(gid).isdigit() else None
    seen_pairs = set()
    db.stats.update({"drops_reported_rows": len(reported), "drops_reported_matched_guide": 0, "drops_unattributed": 0,
                     "drops_reported_new_links": 0})
    for iname, v in guide["items"].items():
        ie = item_ref(iname)
        for d in v.get("d") or []:
            mob = f"mob:{d[6]}" if len(d) > 6 and d[6] and f"mob:{d[6]}" in db.ents else mob_by_name.get(d[0])
            if not mob: mob = db.entity(f"mob:cfm-{slug(d[0])}", "mob", d[0], status="provisional", notes="named by a drop table only")
            rate = d[2]
            key = (d[0].lower(), iname)
            if key in reported: seen_pairs.add(key)
            if rate is not None:          # the wiki's measured rate
                db.rel("drops", mob, ie, {"rate_pct": rate, "drop_status": "observed", "rate_status": "known"}, "wiki-community-rates", WK, a_g, "OBSERVED")
            elif len(d) > 5 and d[5] == 1:   # the wiki's quest tables: this monster drops this quest item
                db.rel("drops", mob, ie, {"rate_pct": None, "drop_status": "confirmed", "rate_status": "unknown"}, "wiki-cargo", WK, a_g,
                       "VERIFIED", flags=["quest-item"])
            elif key in sourced:
                db.rel("drops", mob, ie, {"rate_pct": None, "drop_status": "reported", "rate_status": "unknown"}, "sourced-drops",
                       "cfm:unversioned", a_g, "PROVISIONAL", flags=["research-only-source"])
            elif key in reported:           # MeowDB player reports
                db.stats["drops_reported_matched_guide"] += 1
                db.rel("drops", mob, ie, {"rate_pct": None, "drop_status": "reported", "rate_status": "unknown"}, "legacy-reported-drops",
                       "cfm:unversioned", a_g, "PROVISIONAL", flags=["meowdb-lineage"])
            else:                            # in the item guide, but in none of the files above: origin not recorded
                db.stats["drops_unattributed"] += 1
                db.rel("drops", mob, ie, {"rate_pct": None, "drop_status": "reported", "rate_status": "unknown"}, "gamepatch-unattributed",
                       "cfm:unversioned", a_g, "PROVISIONAL", flags=["origin-not-recorded"])
        for s in v.get("s") or []:
            props = {"price": s[2], "town": s[1]}
            db.rel("sells", npc_ref(s[0]), ie, props, "wiki-cargo", WK, a_g, "VERIFIED")
        for i, r in enumerate(v.get("c") or []):
            rid = db.entity(f"recipe:cfm-{slug(iname)}-{i + 1}", "recipe", f"{iname} ({r[0]} {r[1]})")
            db.rel("recipe_makes", rid, ie, {"qty": r[4], "skill": r[0], "skill_level": r[1], "fee": r[3]}, "wiki-cargo", WK, a_g, "VERIFIED")
            for inp, q in r[2]:
                db.rel("recipe_uses", rid, item_ref(inp), {"qty": q}, "wiki-cargo", WK, a_g, "VERIFIED")
            if r[5]: db.rel("recipe_uses", rid, item_ref(r[5][0]), {"qty": r[5][1], "catalyst": True}, "wiki-cargo", WK, a_g, "VERIFIED")
        if v.get("t"):
            db.fact(ie, "description", v["t"], "io-mcw", "io:MCW-1", a_g, "VERIFIED", "read-game-data")
    # reported drops the item guide does not show (new links for the database; the guide filters by its own rules)
    if reported:
        db.ev = db.obs.get("drops_reported.json", db.ev)
        a_r = acq.get("drops_reported.json", a_g)
        for (mn, nm), gid in sorted(reported.items(), key=lambda x: (x[0][0], x[0][1])):
            if (mn, nm) in seen_pairs: continue
            mob = mob_by_name.get(next((n for n in mob_by_name if n.lower() == mn), None) or "")
            if not mob: continue
            ie = f"item:{gid}" if gid and f"item:{gid}" in db.ents else item_ref(nm)
            db.rel("drops", mob, ie, {"rate_pct": None, "drop_status": "reported", "rate_status": "unknown"}, "legacy-reported-drops",
                   "cfm:unversioned", a_r, "PROVISIONAL", flags=["meowdb-lineage", "not-in-item-guide"])
            db.stats["drops_reported_new_links"] += 1
        db.ev = db.obs["itemguide.json"]
    for name, r in (gp["patches"][-1].get("recipes_new") or {}).items():
        ie = item_ref(name)
        rid = db.entity(f"recipe:cfm-{slug(name)}-p300", "recipe", f"{name} ({r[0]} {r[1]})", status="provisional", first_seen=newest_patch)
        db.rel("recipe_makes", rid, ie, {"qty": r[4], "skill": r[0], "skill_level": r[1], "fee": r[3]}, "nexon-notes", newest_patch,
               acq["gamepatch.json"], "PROVISIONAL", flags=["not-in-game-data-yet"])
        for inp, q in r[2]:
            db.rel("recipe_uses", rid, item_ref(inp), {"qty": q}, "nexon-notes", newest_patch, acq["gamepatch.json"], "PROVISIONAL")

    # ------------------------------------------------------------------ quests (game data; givers from the wiki)
    for q in guide["quests"]:
        qe = db.entity(f"quest:{q['id']}", "quest", q["n"], game_id=q["id"])
        V = "io:MCW-1"
        for f, unit in (("lv", "level"), ("exp", "exp"), ("meso", "mesos"), ("fame", "fame")):
            db.fact(qe, "req_level" if f == "lv" else "reward_" + f, q[f], "io-mcw", V, a_g, "VERIFIED", "read-game-data", unit=unit)
        db.fact(qe, "repeatable", bool(q.get("rep")), "io-mcw", V, a_g, "VERIFIED", "read-game-data")
        db.fact(qe, "jobs", q["jobs"], "io-mcw", V, a_g, "VERIFIED", "read-game-data")
        if q.get("arc"): db.fact(qe, "chain", q["arc"], "io-mcw", V, a_g, "VERIFIED", "read-game-data")
        if q.get("g"): db.rel("quest_starts_at", qe, npc_ref(q["g"]), {"area": q.get("a")}, "wiki-cargo", WK, a_g, "VERIFIED")
        for pre in q.get("pre") or []:
            db.rel("quest_prerequisite", qe, db.entity(f"quest:{pre}", "quest", f"quest {pre}", game_id=pre, status="provisional"),
                   None, "io-mcw", V, a_g, "VERIFIED")
        for it, n in q.get("need") or []:
            db.rel("quest_requires_item", qe, item_ref(it), {"qty": n}, "io-mcw", V, a_g, "VERIFIED")
        for k in q.get("kill") or []:
            mob = mob_by_name.get(k[0]) or db.entity(f"mob:cfm-{slug(k[0])}", "mob", k[0], status="provisional")
            db.rel("quest_requires_kill", qe, mob, {"qty": k[1]}, "io-mcw", V, a_g, "VERIFIED")
        for g in q.get("get") or []:
            db.rel("quest_rewards", qe, item_ref(g[0]), {"qty": g[1]}, "io-mcw", V, a_g, "VERIFIED")
    # quest ids seen only as prerequisites get their real name when the quest itself is listed (fixed above by order)
    for q in guide["quests"]:
        c.execute("UPDATE entity SET name=?, status='current' WHERE entity_id=?", (q["n"], f"quest:{q['id']}"))

    # ------------------------------------------------------------------ classes, skills (game data + patch notes)
    sk = load(snap, "classic-skills.json")
    a_s = acq["classic-skills.json"]
    db.ev = db.obs["classic-skills.json"]
    for jid, nm in CLASS_NAMES.items():
        ce = db.entity(f"class:{jid}", "class", nm, game_id=jid)
        db.fact(ce, "name", nm, "cfm-model", "cfm:unversioned", a_s, "PROVISIONAL", "derived",
                note="job id from game data; English name from the site, not matched to an approved source yet")
    # job advancement graph: thread 04's verified graph (training-model 30238f7348, assets/train-model.js JOB_GRAPH):
    # 1st job at 10 and 2nd job at 30 from Nexon's Classic World notices, job ids from the game data, 2nd job quests
    # 20000/20100/20200/20300 from the approved quest data. Stat requirements and instructor tests are not modelled.
    second_job_quest = {100: 20000, 200: 20100, 300: 20200, 400: 20300}
    for jid in CLASS_NAMES:
        if jid == 0: continue
        parent = 0 if jid % 100 == 0 else (jid // 100) * 100
        props = {"min_level": 10 if parent == 0 else 30, "conditions_not_modelled": ["stat requirements", "instructor test"]}
        if parent: props["quest"] = second_job_quest[parent]
        db.rel("advances_to", f"class:{parent}", f"class:{jid}", props, "nexon-notes", "cfm:unversioned", a_s, "VERIFIED",
               note="thread 04 job graph (training-model 30238f7348): levels from Nexon notices, ids from game data")
        if parent and f"quest:{second_job_quest[parent]}" in db.ents:
            db.rel("advancement_quest", f"class:{jid}", f"quest:{second_job_quest[parent]}", None, "io-mcw", "io:MCW-1", a_s, "VERIFIED")
    db.fact("class:0", "max_level", 100, "nexon-notes", "cfm:unversioned", a_s, "VERIFIED", "read-patch-notes", unit="level",
            note="Classic World level cap (thread 04, from Nexon notices)")
    patched = {}
    for p in gp["patches"]:
        for sid, ch in (p.get("skills") or {}).items():
            for f, pair in ch.items():
                if isinstance(pair, list) and len(pair) == 2: patched.setdefault((sid, f), []).append((p["version"], pair))
    for sid, s in sk["skills"].items():
        se = db.entity(f"skill:{sid}", "skill", s["n"], game_id=int(sid))
        V = "io:MCW-1"
        db.fact(se, "name", s["n"], "io-mcw", V, a_s, "VERIFIED", "read-game-data")
        db.fact(se, "max_level", s["max"], "io-mcw", V, a_s, "VERIFIED", "read-game-data")
        if s.get("w"): db.fact(se, "weapon_types", s["w"], "io-mcw", V, a_s, "VERIFIED", "read-game-data")
        if f"class:{s['job']}" in db.ents: db.rel("teaches", f"class:{s['job']}", se, None, "io-mcw", V, a_s, "VERIFIED")
        for f, val in (s.get("lv") or {}).items():
            hist = patched.get((sid, f)) or []
            if hist and hist[-1][1][1] == val:
                prev = None
                for ver, (old, new) in hist:
                    f0 = prev or db.fact(se, "lv." + f, old, "io-mcw", V, a_s, "VERIFIED", "read-game-data")
                    ps, pc = patch_src(ver, "skills")
                    prev = db.fact(se, "lv." + f, new, ps, ver, acq["gamepatch.json"], pc, "calculated", supersedes=f0,
                                   note="per-level values from the two range ends Nexon states (every level moved by the same amount)")
            else:
                db.fact(se, "lv." + f, val, "io-mcw", V, a_s, "VERIFIED", "read-game-data")
    for wt, rows in (sk.get("weapons") or {}).items():
        for r in rows:
            ie = item_ref(r[0])
            db.fact(ie, "weapon_stats", {"type": wt, "req_level": r[1], "att": r[2], "matt": r[3], "speed": r[4]}, "io-mcw", "io:MCW-1",
                    a_s, "VERIFIED", "read-game-data", note="from classic-skills.json weapons (same game-file lineage as base_stats where those came from game data)")

    # ------------------------------------------------------------------ announced changes without numbers -> OUTDATED
    # Nexon said these changed but gave no per-level table or rate, so the value we hold is known to be out of date
    # (thread 01 caught that they were labelled carried-forward, Dec 19).
    db.stats["outdated_by_announcement"] = 0
    for p in gp["patches"]:
        for label in (p.get("skills_not_applied") or {}):
            ids = re.findall(r"\d{7}", label)
            names = [n.strip() for n in re.sub(r"\(.*?\)", "", label).split(",")]
            targets = [f"skill:{i}" for i in ids] or [e for e, in c.execute("SELECT entity_id FROM entity WHERE type='skill' AND name IN (%s)"
                                                                            % ",".join("?" * len(names)), names)]
            for se in targets:
                n = c.execute("UPDATE fact SET confidence='OUTDATED', flags=? WHERE entity_id=? AND attr LIKE 'lv.%' AND status='current'",
                              (json.dumps([f"announced-change-without-numbers:{p['version']}"]), se)).rowcount
                db.stats["outdated_by_announcement"] += n
        for key in ("maps_better", "maps_worse"):
            for mn in (p.get(key) or []):
                me = map_by_name.get(mn)
                if not me: continue
                n = c.execute("UPDATE fact SET confidence='OUTDATED', flags=? WHERE entity_id=? AND attr='mob_rate' AND status='current' AND game_version!=?",
                              (json.dumps([f"announced-change-without-numbers:{p['version']}", key]), me, p["version"])).rowcount
                db.stats["outdated_by_announcement"] += n

    # ------------------------------------------------------------------ patch-note items and level changes
    p3 = gp["patches"][-1]
    for n, e in (p3.get("equipment") or {}).items():
        gid = e.get("id")
        eid = f"item:{gid}" if gid else f"item:cfm-{slug(n)}"
        fresh = eid not in db.ents
        if fresh:
            db.entity(eid, "item", n, game_id=gid, status="provisional", first_seen=newest_patch,
                      notes="id read by the Partner scanner; not in published game data" if e.get("id_provisional") else None)
        item_by_name.setdefault(n, eid)
        stats = {k: v for k, v in e.items() if k not in ("id", "kind", "lv", "job", "id_provisional")}
        if fresh: db.fact(eid, "name", n, "nexon-notes", newest_patch, acq["gamepatch.json"], "VERIFIED", "read-patch-notes", vs="current-version")
        db.fact(eid, "req_level", e.get("lv"), "nexon-notes", newest_patch, acq["gamepatch.json"], "VERIFIED", "read-patch-notes",
                vs="current-version", unit="level")
        db.fact(eid, "base_stats", stats, "nexon-notes", newest_patch, acq["gamepatch.json"], "VERIFIED", "read-patch-notes", vs="current-version")
        if gid: db.fact(eid, "game_id", gid, "scanner-client-ids", newest_patch, acq["gamepatch.json"], "PROVISIONAL", "client-reading",
                        vs="current-version", flags=["id-provisional"])
    for n, (old, new) in (p3.get("item_level") or {}).items():
        ie = item_by_name.get(n)
        if not ie: continue
        cur = c.execute("SELECT fact_id, value_json FROM fact WHERE entity_id=? AND attr='req_level' AND status='current'", (ie,)).fetchone()
        if cur and json.loads(cur[1]) == old:
            # game data still holds the old value: the patch makes it outdated, and the new value is current
            db.fact(ie, "req_level", new, "nexon-notes", newest_patch, acq["gamepatch.json"], "VERIFIED", "read-patch-notes",
                    vs="current-version", supersedes=cur[0], unit="level")

    db.c.commit()
    conflicts(db, snap, acq)
    db.c.commit()
    for ds in private or []:                 # private research data sets (layer 1 kept in private storage)
        ingest_dataset(db, ds)
    db.c.commit()
    import validate, public                  # layer 3 then layer 4
    db.stats["validated"] = validate.build_validated(db.c)
    db.c.commit()
    info = {"schema": SCHEMA_VERSION, "built_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "snapshot": {k: {"sha256_16": v["sha256_16"], "copied_at": v["copied_at"], "from": v["from"]} for k, v in meta["files"].items()},
            "newest_patch": newest_patch, "newest_known_patch": db.newest, "stats": db.stats}
    for k, v in info.items(): c.execute("INSERT INTO build_info VALUES (?,?)", (k, json.dumps(v)))
    c.commit()
    export(db, out, info)
    os.makedirs(os.path.join(out, "public"), exist_ok=True)       # the only folder a publishing step may copy from
    db.stats["public"] = public.export(db.c, os.path.join(out, "public", "gamedb-public.json.gz"), info)
    return db


def _patch_for_date(c, ymd):
    rows = c.execute("SELECT version, released FROM game_version WHERE kind='patch' AND released IS NOT NULL").fetchall()
    best = None
    for v, d in rows:
        if d.replace("-", "") <= ymd and (best is None or d > best[1]): best = (v, d)
    return best[0] if best else None


def ingest_dataset(db, ds_dir):
    """Add a private data set (gamedb.dataset/1, e.g. from fetch_wzdump.py) as layer 1 evidence plus layer 2 facts.
    Its values never overwrite other sources' facts: they sit beside them, and validate.py chooses."""
    import extract_io
    man, recs = extract_io.read(ds_dir)
    c, src = db.c, man.get("provider") or "wzdump-classic"
    ver = man["dataset"]
    patch = _patch_for_date(c, man.get("dump_date") or "") if man.get("dump_date") else None
    if not c.execute("SELECT 1 FROM game_version WHERE version=?", (ver,)).fetchone():
        c.execute("INSERT INTO game_version VALUES (?,?,?,?,?)", (ver, "dataset", (man.get("dump_date") or "")[:4] + "-" + (man.get("dump_date") or "")[4:6] + "-" +
                  (man.get("dump_date") or "")[6:8] if man.get("dump_date") else None, patch, (man.get("note") or "")[:200]))
    if patch: db.covers[ver] = patch
    acq = man.get("fetched_at") or "unknown"
    raw = open(os.path.join(ds_dir, "records.jsonl"), "rb").read()
    db.ev = db.observe(src, f"{ver} (private data set {os.path.basename(os.path.normpath(ds_dir))})", acq,
                       hashlib.sha256(raw).hexdigest()[:16], len(raw), method="client-dump", storage="private-cache", usage="internal", version=ver)
    n_new_ent = n_fact = n_rel = 0
    for r in recs:
        if r["id"] not in db.ents:
            db.entity(r["id"], r["type"], r.get("name") or r["id"], game_id=r.get("game_id"), first_seen=ver,
                      notes="first seen in a private client data set")
            n_new_ent += 1
        for k, v in sorted(r["f"].items()):
            prev = c.execute("SELECT fact_id FROM fact WHERE entity_id=? AND attr=? AND source_id=? AND status='current'", (r["id"], k, src)).fetchone()
            db.fact(r["id"], k, v, src, ver, acq, "VERIFIED" if v is not None else "UNKNOWN", "client-dump", flags=["third-party-dump"],
                    supersedes=prev[0] if prev else None)       # a later dump supersedes the earlier one; history keeps both
            n_fact += 1
    for r in recs:
        c.execute("UPDATE relation SET status='superseded' WHERE source_id=? AND status='current' AND "
                  "((type='spawns_on' AND dst=?) OR (type<>'spawns_on' AND src=?))", (src, r["id"], r["id"]))
        counts = {}
        for t, d, _p in r.get("e", []):
            if d not in db.ents: continue
            counts[(t, d)] = counts.get((t, d), 0) + 1
        for (t, d), n in sorted(counts.items()):
            if t == "spawn_point": db.rel("spawns_on", d, r["id"], {"count": n}, src, ver, acq, "VERIFIED", flags=["third-party-dump"])
            else: db.rel(t, r["id"], d, None, src, ver, acq, "VERIFIED", flags=["third-party-dump"])
            n_rel += 1
    db.stats.setdefault("private_datasets", []).append({"dataset": ver, "covers_patch": patch, "records": len(recs),
                                                       "new_entities": n_new_ent, "facts": n_fact, "links": n_rel})


def conflicts(db, snap, acq):
    """Compare a second representation of the same facts (data/mobs.json on main) with the database. Both come from
    the same lineages (game files, wiki measurements), so agreement is not corroboration; a difference is a
    conflict worth recording."""
    c = db.c
    mobs = load(snap, "mobs.json")
    a_m = acq["mobs.json"]
    found = 0
    for n, r in mobs.items():
        eid = f"mob:{r[0]}"
        if eid not in db.ents: continue
        cur = c.execute("SELECT fact_id, value_json FROM fact WHERE entity_id=? AND attr='lv' AND status='current'", (eid,)).fetchone()
        if cur and cur[1] is not None and json.loads(cur[1]) != r[1]:
            c.execute("INSERT INTO conflict (entity_id,attr,fact_ids,values_json,independent,status,detected_at) VALUES (?,?,?,?,?,?,?)",
                      (eid, "lv", json.dumps([cur[0], "mobs.json"]), json.dumps([json.loads(cur[1]), r[1]]), 0, "open", a_m))
            found += 1
        meso = r[5] if len(r) > 5 else None
        cur = c.execute("SELECT fact_id, value_json FROM fact WHERE entity_id=? AND attr='meso_drop' AND status='current'", (eid,)).fetchone()
        if meso and cur:
            a = json.loads(cur[1])
            if [a["min"], a["max"], a["chance_pct"]] != meso[:3]:
                c.execute("INSERT INTO conflict (entity_id,attr,fact_ids,values_json,independent,status,detected_at) VALUES (?,?,?,?,?,?,?)",
                          (eid, "meso_drop", json.dumps([cur[0], "mobs.json"]), json.dumps([a, meso[:3]]), 0, "open", a_m))
                found += 1
        for item, rate in (r[6] if len(r) > 6 else []):
            ie = f"item:cfm-{slug(item)}"
            rows = c.execute("SELECT rel_id, props_json, dst FROM relation WHERE src=? AND type='drops'", (eid,)).fetchall()
            match = [x for x in rows if db.c.execute("SELECT name FROM entity WHERE entity_id=?", (x[2],)).fetchone()[0] == item]
            if match and json.loads(match[0][1] or "{}").get("rate_pct") != rate:
                c.execute("INSERT INTO conflict (entity_id,attr,fact_ids,values_json,independent,status,detected_at) VALUES (?,?,?,?,?,?,?)",
                          (eid, "drops:" + item, json.dumps(["r%d" % match[0][0], "mobs.json"]),
                           json.dumps([json.loads(match[0][1] or "{}").get("rate_pct"), rate]), 0, "open", a_m))
                found += 1
    db.stats["conflicts_mobs_json"] = found


def export(db, out, info):
    """gamedb-current.json.gz: one record per entity with its current facts, plus all current edges.
    history.jsonl.gz: every superseded fact. Both are what the site and other tools would read."""
    c = db.c
    ents = {}
    for eid, typ, gid, name, status in c.execute("SELECT entity_id,type,game_id,name,status FROM entity ORDER BY entity_id"):
        ents[eid] = {"type": typ, "game_id": gid, "name": name, "status": status, "facts": {}}
    for eid, attr, vj, unit, src, ver, conf, vs, flags in c.execute(
            "SELECT entity_id,attr,value_json,unit,source_id,game_version,confidence,version_status,flags FROM current_fact ORDER BY fact_id"):
        rec = {"v": None if vj is None else json.loads(vj), "conf": conf, "src": src, "ver": ver}
        if unit: rec["unit"] = unit
        if vs: rec["vs"] = vs
        if flags: rec["flags"] = json.loads(flags)
        fs = ents[eid]["facts"]
        if attr in fs:   # two current values: keep both, the conflict table says why
            fs[attr] = fs[attr] if isinstance(fs[attr], list) else [fs[attr]]
            fs[attr].append(rec)
        else:
            fs[attr] = rec
    edges = []
    for t, s, d, pj, src, ver, conf, flags in c.execute(
            "SELECT type,src,dst,props_json,source_id,game_version,confidence,flags FROM relation WHERE status='current' ORDER BY rel_id"):
        e = {"t": t, "s": s, "d": d, "conf": conf, "src": src, "ver": ver}
        if pj: e["p"] = json.loads(pj)
        if flags: e["flags"] = json.loads(flags)
        edges.append(e)
    doc = {"schema": info["schema"], "built_at": info["built_at"], "newest_patch": info["newest_patch"],
           "sources": [dict(zip(("id", "name", "kind", "approval", "lineage_root", "url", "licence", "snapshot", "notes", "registry_id"), r))
                       for r in c.execute("SELECT * FROM source")],
           "confidence_classes": [dict(zip(("class", "rank", "meaning"), r)) for r in c.execute("SELECT * FROM confidence_class ORDER BY rank DESC")],
           "entities": ents, "edges": edges,
           "conflicts": [dict(zip(("entity", "attr", "values", "independent", "status"), (r[0], r[1], json.loads(r[2]), bool(r[3]), r[4])))
                         for r in c.execute("SELECT entity_id, attr, values_json, independent, status FROM conflict")]}
    with gzip.open(os.path.join(out, "gamedb-current.json.gz"), "wt", encoding="utf-8") as f:
        json.dump(doc, f, ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    with gzip.open(os.path.join(out, "history.jsonl.gz"), "wt", encoding="utf-8") as f:
        for r in c.execute("SELECT f.entity_id,f.attr,f.value_json,f.source_id,f.game_version,f.confidence,f.superseded_by,"
                           "n.value_json,n.game_version FROM fact f JOIN fact n ON n.fact_id=f.superseded_by WHERE f.status='superseded' ORDER BY f.fact_id"):
            f.write(json.dumps({"entity": r[0], "attr": r[1], "old": json.loads(r[2]) if r[2] else None, "old_src": r[3], "old_ver": r[4],
                                "new": json.loads(r[7]) if r[7] else None, "new_ver": r[8]}, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--snapshot", default=os.path.join(HERE, "snapshot"))
    ap.add_argument("--out", default=os.path.join(HERE, "out"))
    ap.add_argument("--private", action="append", default=[], help="a private data set directory (gamedb.dataset/1); repeatable")
    a = ap.parse_args()
    db = build(a.snapshot, a.out, a.private)
    c = db.c
    print("entities", dict(c.execute("SELECT type, COUNT(*) FROM entity GROUP BY type").fetchall()))
    print("facts", c.execute("SELECT COUNT(*) FROM fact").fetchone()[0], "current", c.execute("SELECT COUNT(*) FROM current_fact").fetchone()[0],
          "superseded", c.execute("SELECT COUNT(*) FROM fact WHERE status='superseded'").fetchone()[0])
    print("relations", dict(c.execute("SELECT type, COUNT(*) FROM relation GROUP BY type").fetchall()))
    print("confidence (current facts)", dict(c.execute("SELECT confidence, COUNT(*) FROM current_fact GROUP BY confidence").fetchall()))
    print("conflicts", c.execute("SELECT COUNT(*) FROM conflict").fetchone()[0], "stats", db.stats)
