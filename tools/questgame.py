"""Quests the game files have that the item guide doesn't list yet, added from the game files alone.

The full guide build (tools/itemguide.py) needs the MapleStory Classic Wiki. While the wiki is down the last good
guide is kept, so quests a game update adds never reach it. This adds them from maplestory.io's copy of the game
files, marked "src": "game" (the quest page says the wiki doesn't list it yet and the details come from the game
files only). A quest is added only while both its id and its name are missing from the guide, so the full build
wins as soon as it runs again, and a second run changes nothing.

A wrong quest fact is worse than a missing one, so a quest is left out, never guessed, when the game files don't
show it clearly: a name the files can't spell (U+FFFD or a stray "?"), an item or monster with no name, an item
asked for with no count, or a game-system quest no player sees. Event quests whose window has closed are left out
too (the full build keeps those as "ended"; a quest a player never saw in our guide isn't news).

  python3 tools/questgame.py GUIDE.json ITEMDB.json [--cache DIR] [--dry]
    rewrites GUIDE.json in place (unless --dry) and prints what it added and what it left out and why.
    --cache keeps the game-file answers in DIR (local and offline runs; not used in the workflow).
"""
import argparse, datetime, json, os, re, sys, time, urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mcwver, itemguide as IG

UA = {"User-Agent": "ClubFM-questgame/1.0 (https://maplefm.gg; when the wiki is down, polite)"}
CACHE = None
JUNK = re.compile(r"\ufffd|(?<=\w)\?(?=\w)")
WINDOW = ("autoStart", "disableAtStartTab", "disableAtNPC", "disableAtCompleteTab", "disableAtPerformTab")
HIDDEN = WINDOW[1:]   # shown in no quest tab and at no NPC: a counter the game keeps for an event, not a quest to do


def get(url, tries=3):
    if CACHE:
        f = os.path.join(CACHE, re.sub(r"[^A-Za-z0-9._-]", "_", url.split("/api/", 1)[-1]) + ".json")
        if os.path.exists(f):
            return json.load(open(f, encoding="utf-8"))
    for k in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=40) as r:
                j = json.load(r)
            if CACHE: json.dump(j, open(f, "w", encoding="utf-8"), ensure_ascii=False)
            return j
        except Exception as e:
            if k == tries - 1:
                print("failed", url[:120], e); return None
            time.sleep(2 + 3 * k)


def build(d, ctx):
    """a guide record for game quest d, or (None, reason) when the files don't show it clearly"""
    if all(d.get(k) for k in WINDOW) and set(d.get("messages") or []) <= {d.get("name")}:
        return None, "game-system quest no player sees"
    if all(d.get(k) for k in HIDDEN): return None, "hidden from the quest window (a counter the game keeps, not a quest to do)"
    name = str(d.get("name") or "").strip()
    if not name or JUNK.search(name): return None, "name the game files can't spell: %r" % name
    st, rc = d.get("requirementToStart") or {}, d.get("requirementToComplete") or {}
    rw, rs = d.get("rewardOnComplete") or {}, d.get("rewardOnStart") or {}
    t_from, t_to = IG.iso(st.get("startTime")), IG.iso(st.get("endTime"))
    if t_to and t_to < ctx["now"]: return None, "event over (%s)" % t_to.date()
    if any("count" not in x for x in (rc.get("items") or [])): return None, "an item it asks for has no count"
    iname, mname, nname = ctx["item"], ctx["mob"], ctx["npc"]

    def items(rows, what):
        out = []
        for x in rows or []:
            c = int(x.get("count") or 0)
            if c <= 0: continue
            n = iname(int(x["id"]))
            if not n: raise ValueError("%s item %s has no name" % (what, x["id"]))
            out.append((x, n, c))
        return out
    try:
        need = [[n, c] for _, n, c in items(rc.get("items"), "asked-for")]
        kill = []
        for x in rc.get("mobs") or []:
            n = mname(x.get("id"))
            if not n: raise ValueError("monster %s has no name" % x.get("id"))
            kill.append([n, int(x.get("count") or 0), x.get("id")])
        ritems = items(rw.get("items"), "reward")
        sexp = smeso = 0; rewtxt = []
        if not ritems and d.get("rewardSummary"):   # rewards a script hands out show only in the reward summary
            lines = [x.strip() for x in re.split(r"\n|\\n|\\r", str(d["rewardSummary"])) if x.strip()]
            pat = r"#i(\d+)#[^#]*#t\d+#\s*x\s*(\d+)"
            px, pm = r"([\d,]+) EXP", r"([\d,]+) [Mm]esos?"
            # a summary in plain words ("Random Maplemas treat x30") can't be listed item by item: the rewards are
            # left off rather than shown in part
            if all(re.fullmatch(pat, x) or re.fullmatch(px, x) or re.fullmatch(pm, x) for x in lines):
                ritems = [({"id": int(m.group(1))}, iname(int(m.group(1))), int(m.group(2))) for m in (re.fullmatch(pat, x) for x in lines) if m]
                sexp = sum(int(m.group(1).replace(",", "")) for m in (re.fullmatch(px, x) for x in lines) if m)
                smeso = sum(int(m.group(1).replace(",", "")) for m in (re.fullmatch(pm, x) for x in lines) if m)
            else:
                # kept as the game's own words, item codes turned into names; left off whole if any name is missing
                for x in lines:
                    x = re.sub(r"#i(\d+):?#\s*#t\1:?#", lambda m: iname(int(m.group(1))) or "\0", x)   # icon and name
                    x = re.sub(r"#t(\d+):?#", lambda m: iname(int(m.group(1))) or "\0", x)
                    names_ = [iname(int(i)) or "\0" for i in re.findall(r"#i(\d+):?#", x)]   # icons alone: a list
                    if names_: x = re.sub(r"(\s*#i\d+:?#)+", " " + ", ".join(names_), x, count=1)
                    x = re.sub(r"#[a-zA-Z](?:\d+#)?", "", x).strip()
                    if x: rewtxt.append(x)
                if any("\0" in x or JUNK.search(x) for x in rewtxt): rewtxt = []
            if any(not n for _, n, _ in ritems): raise ValueError("reward summary names an unknown item")
        start = [[n, c] for _, n, c in items(rs.get("items"), "start")]
    except ValueError as e:
        return None, str(e)
    genders = {x.get("gender") for x, _, _ in ritems if "gender" in x}
    get_, get2 = [], []
    for x, n, c in ritems:
        notes = [IG.job_note(x["job"])] if x.get("job") and IG.job_note(x["job"]) else []
        if "gender" in x and len(genders) > 1: notes.append("female only" if x["gender"] else "male only")
        # the game files don't say whether several rewards are a choice or a draw, so a quest that may be one is left
        # with what it always gives; "prop" marks a chance-based reward
        if x.get("prop") is not None and int(x.get("prop") or 0) != 0: return None, "a reward given by chance (the files don't say the odds plainly)"
        (get2.append([n, c, ", ".join(notes)]) if notes else get_.append([n, c]))
    gid = st.get("npcId")
    giver = nname(gid) if gid is not None else ""
    if gid is not None and not giver: return None, "giver %s has no name" % gid
    lv = int(st.get("levelMinimum") or 0)
    q = {"id": d["id"], "n": name, "lv": lv, "g": giver, "gid": gid, "a": str(d.get("areaName") or "").strip(),
         "rep": 1 if (st.get("dayByDay") or st.get("repeatInterval")) else 0, "jobs": st.get("jobs") or [],
         "pre": [x.get("id") for x in (st.get("quests") or []) if isinstance(x, dict) and x.get("state") == 2 and x.get("id") in ctx["ids"]],
         "need": need, "kill": kill,
         "exp": int(rw.get("exp") or 0) or sexp, "meso": int(rw.get("money") or rw.get("meso") or 0) or smeso, "fame": int(rw.get("pop") or rw.get("fame") or 0),
         "get": get_, "end": rc.get("npcId"), "src": "game"}
    if get2: q["get2"] = get2
    if rewtxt: q["rewtxt"] = rewtxt[:6]
    q["upd"] = ctx["now"].date().isoformat()   # the day the game files were read for it: the page's "Updated" date
    if int(rc.get("levelMinimum") or 0) > lv: q["lv2"] = int(rc["levelMinimum"])
    if int(rs.get("meso") or 0) < 0: q["cost"] = -int(rs["meso"])
    if start: q["start"] = start
    if t_from: q["from"] = t_from.strftime("%Y-%m-%dT%H:%M")
    if t_to:
        # an event that ends at midnight is over when that day starts: its last day is the day before
        last = t_to - datetime.timedelta(minutes=1) if (t_to.hour, t_to.minute) == (0, 0) else t_to
        q["to"] = last.strftime("%Y-%m-%dT%H:%M")
    if ctx["town"].get(giver.lower()): q["town"] = ctx["town"][giver.lower()]
    # quests that must be finished before this one can be turned in (Sacrifice to King Clang asks for the three
    # Helping quests): the page lists them as the steps
    after = [x.get("id") for x in (rc.get("quests") or []) if isinstance(x, dict) and x.get("state") == 2]
    if after:
        if any(not ctx["qname"].get(i) for i in after): return None, "a quest it asks you to finish has no name"
        steps = ["Finish " + ctx["qname"][i] + "." for i in after]
    else:
        names = {n.lower() for n, _ in need} | {k[0].lower() for k in kill}
        steps = [x for x in ctx["steps"](d.get("demandSummary")) if x.lower() not in names]
    # quests that open only while another is in progress (state 1: the Helping quests during Sacrifice to King Clang)
    during = [x.get("id") for x in (st.get("quests") or []) if isinstance(x, dict) and x.get("state") == 1]
    if during:
        if any(not ctx["qname"].get(i) for i in during): return None, "a quest it opens during has no name"
        q["during"] = during
    if steps: q["steps"] = steps
    return q, None


def apply(guide, glist, detail, item_name, mob_name, npc_name, now=None):
    """adds the game quests the guide lacks; returns (added, left_out) as lists of (id, name[, reason])"""
    now = now or datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
    qs = guide.setdefault("quests", [])
    # a name match keeps a quest out only against a quest the guide has from its own sources (a wiki-only row under
    # another id): two game quests may share a name (the daily and the one-time "Tasty Snowball from Happyville")
    have_id, have_n = {q["id"] for q in qs}, {IG.norm2(q["n"]) for q in qs if q.get("src") != "game"}
    town = {}
    for q in qs:
        if q.get("town") and q.get("g"): town.setdefault(str(q["g"]).lower(), q["town"])
    ids = have_id | {x["id"] for x in glist if isinstance(x, dict)}

    def steps(txt):
        out = []
        for ln in str(txt or "").replace("\\n", "\n").replace("\\r", "").split("\n"):
            ln = re.sub(r"#questorder\d*#", "", ln)
            # codes come as #t123# or #t123:#; an item's icon (#i123:#) goes, its name (#t) stays
            ln = re.sub(r"#i\d+:?#\s*", "", ln)
            ln = re.sub(r"#p(\d+):?#", lambda m: npc_name(int(m.group(1))) or "\0", ln)
            ln = re.sub(r"#t(\d+):?#", lambda m: item_name(int(m.group(1))) or "\0", ln)
            ln = re.sub(r"#o(\d+):?#", lambda m: mob_name(int(m.group(1))) or "\0", ln)
            ln = re.sub(r"#m(\d+):?#", lambda m: "{m:" + m.group(1) + "}", ln)
            ln = re.sub(r"#[a-zA-Z](?:\d+#)?", "", ln).strip()
            # a step naming something the files can't name, an item counter ("Firewood / 10") and leftover codes are
            # left out
            if "\0" in ln or JUNK.search(ln) or "#" in ln or re.search(r"/\s*\d+\s*$", ln): continue
            if len(re.findall(r"[A-Za-z]", ln)) >= 6 and ln not in out: out.append(ln)
        return out[:12]
    qname = {x["id"]: IG.norm2(x.get("name")) and str(x.get("name")).strip() for x in glist if isinstance(x, dict)}
    qname.update({q["id"]: q["n"] for q in qs})
    qname = {i: n for i, n in qname.items() if n and not JUNK.search(n)}
    ctx = {"now": now, "item": item_name, "mob": mob_name, "npc": npc_name, "town": town, "ids": ids, "steps": steps, "qname": qname}
    added, left = [], []
    for x in glist:
        if not isinstance(x, dict) or x.get("id") in have_id or IG.norm2(x.get("name")) in have_n: continue
        d = detail(x["id"])
        if not d or "id" not in d:
            left.append((x["id"], x.get("name"), "no answer from the game files")); continue
        q, why = build(d, ctx)
        if not q:
            left.append((x["id"], x.get("name"), why)); continue
        qs.append(q); have_id.add(q["id"]); added.append((q["id"], q["n"]))
        # item cards list the quests that ask for the item; icons need the item ids
        gi = guide.setdefault("items", {}); gids = guide.setdefault("ids", {})
        for n, c in q["need"]:
            e = gi.setdefault(n, {"q": [], "d": [], "c": [], "u": 0, "s": [], "r": []}).setdefault("q", [])
            if not any(r[-1] == q["id"] for r in e): e.append([q["n"], q["lv"], c, q["g"], q["a"], q["rep"], q["gid"], q["id"]])
        for n, *_ in q["need"] + q["get"] + (q.get("get2") or []) + (q.get("start") or []):
            if n not in gids and ctx.get("iid", {}).get(n): gids[n] = ctx["iid"][n]
    return added, left


def main():
    global CACHE
    ap = argparse.ArgumentParser()
    ap.add_argument("guide"); ap.add_argument("itemdb")
    ap.add_argument("--cache"); ap.add_argument("--dry", action="store_true")
    a = ap.parse_args()
    if a.cache: CACHE = a.cache; os.makedirs(CACHE, exist_ok=True)
    IO = mcwver.base()
    guide = json.load(open(a.guide, encoding="utf-8"))
    names = {}
    for r in (json.load(open(a.itemdb, encoding="utf-8")).get("items") or []):
        if r and len(r) > 1 and r[1]: names[int(r[1])] = str(r[0]).strip()
    glist = get(IO + "/quest")
    if not isinstance(glist, list):
        print("game quest list unavailable: nothing added"); return
    mobs = {m["id"]: str(m.get("name") or "").strip() for m in (get(IO + "/mob") or []) if isinstance(m, dict) and m.get("id") is not None}
    npcs = {}

    def item_name(i):
        if i not in names:
            n = get(f"{IO}/item/{i}/name"); names[i] = str((n.get("name") if isinstance(n, dict) else "") or "").strip()
        n = names[i]
        return n if n and not JUNK.search(n) else ""

    def npc_name(i):
        if i not in npcs:
            n = get(f"{IO}/npc/{i}/name"); npcs[i] = str((n.get("name") if isinstance(n, dict) else n) or "").strip()
        n = npcs[i]
        return n if n and not JUNK.search(n) else ""

    def mob_name(i):
        n = mobs.get(i, "")
        return n if n and not JUNK.search(n) else ""
    added, left = apply(guide, glist, lambda i: get(f"{IO}/quest/{i}"), item_name, mob_name, npc_name)
    byname = {v.lower(): k for k, v in names.items() if v}
    gids = guide.setdefault("ids", {})
    for q in guide["quests"]:
        if q.get("src") != "game": continue
        for n, *_ in q["need"] + q["get"] + (q.get("get2") or []) + (q.get("start") or []):
            if n not in gids and byname.get(n.lower()): gids[n] = byname[n.lower()]
    for i, n in added: print("added", i, n)
    for i, n, why in left: print("left out", i, n, "-", why)
    print(len(added), "quests added from the game files,", len(left), "left out")
    if added and not a.dry:
        json.dump(guide, open(a.guide, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))


if __name__ == "__main__":
    main()
