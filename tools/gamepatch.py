"""Game changes newer than the maplestory.io game files, from tools/gamepatch.json. A change applies only while the
game files still hold its old value, so it switches itself off once maplestory.io has the new files."""
import json, os

_P = None


def patches():
    global _P
    if _P is None:
        try: _P = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "gamepatch.json"), encoding="utf-8")).get("patches", [])
        except (OSError, ValueError): _P = []
    return _P


def npc_fix(m):
    """Put right one map's NPC list (gamepatch.json "npcs"): add the ones the game files place that the wiki's list
    lacks, drop event hosts whose event is over. Returns what changed, in words."""
    try: fx = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "gamepatch.json"), encoding="utf-8")).get("npcs") or {}
    except (OSError, ValueError): return []
    out, mid, ns = [], str(m.get("id") or ""), m.setdefault("npcs", [])
    for a in (fx.get("add") or {}).get(mid, []):
        if not any(x[0] == a[0] for x in ns): ns.append(list(a)); out.append("added " + a[0])
    for g in (fx.get("gone") or {}).get(mid, []):
        keep = [x for x in ns if x[0] != g["name"] or x[1] is not None]      # one the game files place stays
        if len(keep) != len(ns): m["npcs"] = ns = keep; out.append("removed " + g["name"])
    return out


def mob(mid, meta):
    """meta: a monster's game-file stats (maplestory.io meta). Returns it with newer patch values applied, in place."""
    if not isinstance(meta, dict): return meta
    for p in patches():
        for f, ch in (p.get("mobs", {}).get(str(mid)) or {}).items():
            if isinstance(ch, list) and len(ch) == 2 and meta.get(f) == ch[0]: meta[f] = ch[1]
    return meta


def skill(sid, lv):
    """lv: a skill's per-level table as skilldata.py writes it. Returns it with newer patch values applied, in place."""
    if not isinstance(lv, dict): return lv
    for p in patches():
        for f, ch in (p.get("skills", {}).get(str(sid)) or {}).items():
            if isinstance(ch, list) and len(ch) == 2 and lv.get(f) == ch[0]: lv[f] = list(ch[1])
    return lv


def _live(p):
    """a patch that only holds while maplestory.io still serves the old data set ("until_mcw")"""
    u = p.get("until_mcw")
    if not u: return True
    try:
        import mcwver
        return mcwver.base().rstrip("/").split("/")[-1] == str(u)
    except Exception:
        return True


def released_mobs():
    """{game id: (name, region)} for monsters a patch put in the game that the wiki may not list yet"""
    out = {}
    for p in patches():
        if not _live(p): continue
        for k, n in (p.get("released_mobs") or {}).items(): out[int(k)] = (n, p.get("region") or "")
    return out


def new_mobs():
    """{name: stats} for monsters a patch added that the game files on maplestory.io don't list yet (stats read from
    the client; "unknown" names the fields nobody has yet). The game files win once they have the monster."""
    out = {}
    for p in patches():
        if not _live(p): continue
        for n, m in (p.get("mobs_new") or {}).items(): out[n] = dict(m)
    return out


def defense_changed():
    """{monster name: patch date} whose defense a patch changed without published numbers"""
    out = {}
    for p in patches():
        if not _live(p): continue
        for n in p.get("defense_changed") or []: out[n] = p.get("date") or ""
    return out


def drops_since():
    """{game id: first trusted drop report id} for monsters released by a patch: older reports came from a test server"""
    out = {}
    for p in patches():
        if not _live(p) or not p.get("drops_since_report"): continue
        for k in p.get("released_mobs") or {}: out[int(k)] = int(p["drops_since_report"])
    return out


def released_weapons():
    """names of weapons a patch released before maplestory.io has them (Nexon's notes)"""
    out = set()
    for p in patches():
        if not _live(p): continue
        out |= set(p.get("weapons") or [])
    return out


def map_fixed(mid):
    """(rate, date) for a map whose low spawn rate a later patch fixed (v2.1.0 on 12 Ant Tunnel area maps), or None"""
    for p in patches():
        ch = (p.get("map_rate_fixed") or {}).get(str(mid))
        if ch: return ch["mobRate"][1], p.get("date") or ""
    return None


def map_rate(mid, rate):
    """(rate now, rate before the patch) for a map whose monster rate a patch changed, while the game files hold the old one"""
    for p in patches():
        ch = (p.get("map_rate") or {}).get(str(mid))
        if not ch or rate is None: continue
        # game files still on the old rate: apply the cut
        if _live(p) and abs(float(rate) - ch["mobRate"][0]) < 0.01: return ch["mobRate"][1], ch["mobRate"][0], p.get("date") or ""
        # game files caught up (maplestory.io MCW 1.2 has the cut): spawn points are unchanged, so keep counting the cut
        if abs(float(rate) - ch["mobRate"][1]) < 0.01: return ch["mobRate"][1], ch["mobRate"][0], p.get("date") or ""
    return rate, None, ""


def map_mobs(mid, mobs):
    """(new [[name, count]], date, [monsters with a known new count, when only some are known], [spawn points before, now] when known,
    "files" when the last step came from the game files rather than patch notes) for a map whose monster counts a patch changed,
    while our source still holds the old counts. Steps chain in patch order: the Dec 20 2026 read of the v3.1.0 client files
    completes counts the Dec 9 notes gave only in part, so a map can go old -> Dec 9 notes -> v3.1.0 files."""
    cur, hit = {n: c for n, c in mobs or []}, None
    for p in patches():
        ch = (p.get("map_mobs") or {}).get(str(mid))
        if ch and _live(p) and cur == ch["mobs"][0]:
            cur = dict(ch["mobs"][1])
            hit = (p.get("date") or "", ch.get("partial") or [], ch.get("points") or (hit[2] if hit else None), "files" if ch.get("source") == "files" else "notes")
    if not hit: return None
    return sorted([[n, c] for n, c in cur.items()], key=lambda x: -x[1]), hit[0], hit[1], hit[2], hit[3]


def respawn_normal(name, respawn):
    """a map's {monster: seconds} with the monsters a patch put back on the normal respawn taken out, while the files hold the old timers"""
    out = dict(respawn or {})
    for p in patches():
        if not _live(p): continue
        for n in (p.get("respawn_normal") or {}).get(name) or []: out.pop(n, None)
        # a timer a patch changed ("respawn_set": {map: {monster: [old seconds, new seconds]}})
        for n, ch in ((p.get("respawn_set") or {}).get(name) or {}).items():
            if out.get(n) == ch[0]: out[n] = ch[1]
    return out
