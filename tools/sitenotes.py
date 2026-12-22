"""Site updates for players (owner, Dec 22 2026: "Public site updates must be written for players. Do not automatically
publish raw commit messages... If there is nothing meaningful to announce, send nothing... Maintain an internal record").

Whoever changes the site adds a note to data/site-notes.json in the same pull request:
    {"id": "2026-12-23-search", "changed": "Search finds items by their short names.",
     "helps": "Type \\"wg\\" to open Work Gloves.", "do": "", "link": "https://maplefm.gg/shortcuts.html"}
changed: what is different. helps: what the player gets. do: what they have to do, or "" for nothing. "post": false keeps a
note in the record without announcing it. No note, no post: code changes are recorded, never announced.

The record is st["record"] in the private archive (data/discord_news.json): one line for every note and every code change,
saying whether it was posted, posted together with others, kept for a later day, or left out, and why."""
import json, re, sys

FILE = "data/site-notes.json"
A_DAY = 3            # notes in one day's post; the rest wait for the next day and are marked so
KEEP = 1500
OLD = "out of date: the owner decided on Dec 22 2026 not to send it"
# what a commit, a merge or a tool leaves behind, and what a player should never read
BAD = [("merge marker", re.compile(r"<{4,}|={6,}|>{4,}")), ("change number", re.compile(r"#\d+|\bPR\b")),
       ("commit id", re.compile(r"\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b")),
       ("file or code name", re.compile(r"\b[\w-]+\.(?:js|mjs|py|css|yml|json|html)\b(?<!shortcuts\.html)|\b[a-z]+_[a-z_]+\b|`")),
       ("note about pay", re.compile(r"\b(pay|payouts?|paid|paypal|budget|earnings)\b", re.I)),
       ("working note", re.compile(r"\b(claude|chatgpt|ai|prompt|refactor|regression|commit|merge|branch|deploy|todo|fixme|wip)\b", re.I))]


def problem(n):
    """why a note can't be announced as written, or None"""
    import discord as D
    if not isinstance(n, dict) or not re.fullmatch(r"[a-z0-9][a-z0-9-]{5,60}", str(n.get("id") or "")): return "no usable id"
    for k in ("changed", "helps"):
        if not isinstance(n.get(k), str) or len(n[k].strip()) < 12: return f'"{k}" is missing or too short'
    if not isinstance(n.get("do", ""), str): return '"do" is not text'
    if n.get("link") and not str(n["link"]).startswith("https://maplefm.gg/"): return "the link leaves maplefm.gg"
    text = " ".join(str(n.get(k) or "") for k in ("changed", "helps", "do"))
    if len(text) > 420: return "longer than 420 characters"
    for what, rx in BAD:
        if rx.search(text): return "reads like a " + what
    if D.private_name(text): return "names a person"
    return None


def line(n):
    a = f"**{n['changed'].strip()}** {n['helps'].strip()}"
    if (n.get("do") or "").strip(): a += f" {n['do'].strip()}"
    return a + (f" [Open it]({n['link']})" if n.get("link") else "")


def note(st, day, kind, name, status, why=""):
    """one line in the record; a later one for the same thing replaces it"""
    rec = [r for r in st.get("record") or [] if isinstance(r, dict) and not (r.get("kind") == kind and r.get("name") == name)]
    st["record"] = (rec + [{"day": day, "kind": kind, "name": str(name)[:200], "status": status, "why": why}])[-KEEP:]


def status(st, kind, name):
    return next((r.get("status") for r in st.get("record") or [] if isinstance(r, dict) and r.get("kind") == kind and r.get("name") == name), None)


def shelve(st, day):
    """every code change the old daily note would have listed goes in the record, and the old backlog with it"""
    for x in st.get("pending") or []:
        if not str(x).startswith("**") and not status(st, "change", x): note(st, day, "change", x, "left out", "a code change, no note written for players")
    held = st.get("held") if isinstance(st.get("held"), dict) else {}
    for x in held.get("changes") or []:
        if not str(x).startswith("**"): note(st, day, "change", x, "left out", OLD)
    missing = int(held.get("total") or 0) - len(held.get("changes") or [])
    if missing > 0: note(st, day, "change", f"{missing} more from the old backlog, wording not kept", "left out", OLD)
    st["pending"], st["pending_pages"] = [], []
    st.pop("held", None)


def due(st, day, notes):
    """the notes for today's post, oldest first; everything else gets its line in the record"""
    out, ids = [], set()
    for n in notes if isinstance(notes, list) else []:
        i = str(n.get("id") or "") if isinstance(n, dict) else ""
        if i in ids: continue
        ids.add(i)
        s = status(st, "note", i)
        if s and s not in ("waiting", "needs a rewrite"): continue           # posted, unclear or left out: never again
        if isinstance(n, dict) and n.get("post") is False: note(st, day, "note", i, "left out", "its writer marked it not to post"); continue
        bad = problem(n)
        if bad: note(st, day, "note", i or "(no id)", "needs a rewrite", bad); continue
        if len(out) < A_DAY: out.append(n)
        else: note(st, day, "note", i, "waiting", f"more than {A_DAY} that day")
    return out


if __name__ == "__main__":            # python3 tools/sitenotes.py: checks every note before it reaches main
    sys.path.insert(0, __file__.rsplit("/", 1)[0])
    notes = json.load(open(FILE, encoding="utf-8")); bad = 0
    for n in notes:
        why = None if isinstance(n, dict) and n.get("post") is False else problem(n)
        if why: bad += 1; print("FAIL", (n.get("id") if isinstance(n, dict) else n), "·", why)
    if len({n.get("id") for n in notes}) != len(notes): bad += 1; print("FAIL two notes share an id")
    print(len(notes), "notes,", bad, "to fix"); sys.exit(1 if bad else 0)
