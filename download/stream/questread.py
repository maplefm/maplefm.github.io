"""Quest reading for the Stream Reader: what a streamer's Quest Helper window says each quest needs.

The Quest Helper is the small grey window players keep open while questing. Each quest in it shows its name and
one line per thing to bring or hunt, as "have / needed Name". The needed count and the name are game facts, the
same for every player, so one clear read tells us what a quest asks for.

Only public video is read, in memory. Nothing about the streamer is kept: a fact is a quest id and its needs.

  find_helper(frame)         where the window is in an RGB frame, or None
  read_helper(frame, box)    its text, as [{"name", "needs": [[have, needed, name], ...]}]
  facts(quests, guide)       matched to the item guide: [{"id", "n", "need": [[item, n]], "kill": [[mob, n]]}]
  QuestFacts                 keeps what several frames and channels agree on, and writes the report file
"""
import re, json, time, difflib
import numpy as np
from PIL import Image

DEBUG = False
HEADER_RE = re.compile(r"[qg]ues[tl]\s*h|hel?per\s*\(?\d", re.I)
NEED_RE = re.compile(r"^\s*([0-9OoIlS]{1,5})\s*[/|#!1]?\s*/?\s*([0-9OoIlS]{1,5})\s+(.{2,60}?)\s*$")
# the slash is thin and can read as # or |. A line where it didn't read at all is not trusted: on the server
# "1 / 1 Omok Table" came out as "1 41 Omok Table" (Dec 6 2026), the slash taken for a 4.
STRICT_NEED_RE = re.compile(r"^\s*(\d{1,5})\s*[/#|]\s*(\d{1,5})\s+(\S.{1,60}?)\s*$")


def _runs(mask):
    """[(start, end)] of True runs in a 1-D boolean array."""
    d = np.diff(np.concatenate(([0], mask.astype(np.int8), [0])))
    return list(zip(np.flatnonzero(d == 1), np.flatnonzero(d == -1)))


def find_helper(frame):
    """The Quest Helper's header has an orange AUTO button followed by two blue buttons, all the same height, at
    its right end. Returns (x0, y0, x1, y1, unit): the window's box, body included down to the frame's edge or 9
    header heights, and the header height in pixels (the size everything else is measured by). None when absent."""
    a = frame.astype(np.int16)
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    orange = (r > 180) & (g > 70) & (g < 150) & (b < 90) & (r - b > 110)   # loose enough for a compressed stream
    if int(orange[::2, ::2].sum()) < 12:
        return None
    blue = (b > 185) & (r < 160) & (g > 110) & (b - r > 70)
    import cv2
    H, W = orange.shape
    # the white AUTO letters and video compression break the button up: close the gaps, then take whole blobs
    om = cv2.morphologyEx(orange.astype(np.uint8), cv2.MORPH_CLOSE, np.ones((9, 9), np.uint8))
    n, _, stats, _ = cv2.connectedComponentsWithStats(om, 8)
    best = None
    for i in range(1, n):
        x0, y0, w, h, area = [int(v) for v in stats[i]]
        # compression washes out all but the button's top edge on some streams, so its width is what's measured
        if w < 16 or w > 90 or h < 2 or h > w * 0.75 or area < w * h * 0.45:
            continue
        x1 = x0 + w; bh = w / 2.1
        if x1 >= W - 4:
            continue
        # two blue buttons right after it, on the same line
        bb = blue[y0:y0 + max(3, int(bh * 0.9)), x1:x1 + int(w * 1.75)]
        bruns = [(p, q) for p, q in _runs(bb.sum(0) >= 2) if q - p >= w * 0.18]
        if len(bruns) < 2 or bruns[0][0] > w * 0.4:
            if DEBUG: print('blue fail', (x0, y0, w, h), bruns)
            continue
        right = x1 + bruns[1][1]
        if best is None or w > best[0]:
            best = (w, x0, y0, x1, y0 + int(round(bh)), right)
    if not best:
        return None
    w, ox0, oy0, ox1, oy1, right = best
    bh = w / 2.1                                     # the button's inner height; the header is about twice that
    unit = int(round(bh * 2.1))
    width = int(round(bh * 26))                      # the window is a fixed width in button heights
    x1 = min(W, right + int(bh * 0.4))
    x0 = max(0, x1 - width)
    y0 = max(0, oy0 - int(round(bh * 0.6)))
    y1 = min(H, y0 + unit * 13)
    if x1 - x0 < width * 0.8:
        return None
    return x0, y0, x1, y1, unit


_TESS = [None]
def _tess(img, psm=6):
    """Text from a black-on-white picture, with the tesseract program the shop reader already uses, at low
    priority and one thread so shops and video always come first."""
    import io, os, shutil, subprocess, sys
    if _TESS[0] is None:
        try:
            import ocrlib; _TESS[0] = ocrlib.TESS
        except Exception:
            _TESS[0] = shutil.which("tesseract") or "tesseract"
    buf = io.BytesIO(); img.save(buf, "PNG")
    env = dict(os.environ); env["OMP_THREAD_LIMIT"] = "1"
    nice = ["nice", "-n", "15"] if sys.platform != "win32" and shutil.which("nice") else []
    try:
        r = subprocess.run(nice + [_TESS[0], "stdin", "stdout", "--psm", str(psm)], input=buf.getvalue(), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                           env=env, timeout=20, creationflags=0x08000000 if sys.platform == "win32" else 0)
        return r.stdout.decode("utf-8", "replace")
    except Exception:
        return ""


def _dark(crop, k, scale):
    """Dark text on the see-through grey window, as black on white. Enlarged first so letter edges stay smooth;
    a pixel is text when it is well darker than the window around it (the game shows through, so the grey
    is not one shade)."""
    import cv2
    big = crop.resize((int(crop.width * scale), int(crop.height * scale)), Image.LANCZOS)
    v = np.array(big).max(2).astype(np.float32)
    w = int(crop.height * scale * 0.35) | 1 if crop.height < 60 else int(26 * scale) | 1
    local = cv2.blur(v, (w * 3, w))
    return Image.fromarray(np.where((v < local * k) & (v < 110), 0, 255).astype("uint8"))


def _digits(s):
    return int(s.translate(str.maketrans("OoIlS", "00115")))


def parse(text):
    """Quest blocks from one OCR pass: a name line, then its need lines."""
    out, cur = [], None
    for ln in text.splitlines():
        ln = ln.strip().replace("\u2019", "'").replace("\u2018", "'").replace("{", "[")
        if len(ln) < 3:
            continue
        m = STRICT_NEED_RE.match(ln)
        if m and cur is not None:
            g = [x for x in m.groups() if x is not None]
            cur["needs"].append([int(g[0]), int(g[1]), g[2].strip(" ._")])
            continue
        if re.match(r"^[\dOo]", ln):                  # starts like a need line but didn't read cleanly: don't trust this block
            if cur is not None: cur["bad"] = True
            continue
        if not re.search(r"[A-Za-z]{3}", ln):
            continue
        cur = {"name": ln, "needs": []}
        out.append(cur)
    return [q for q in out if q["needs"] and not q.get("bad")]


def read_helper(frame, box):
    """Read the window three ways. Each pass gives its own blocks; facts() keeps what the passes agree on."""
    x0, y0, x1, y1, unit = box
    hdr = Image.fromarray(frame[y0:y0 + unit, x0:x1])
    scale = max(2.0, 78.0 / unit)
    ht = " ".join(_tess(_dark(hdr.crop((0, 0, int(hdr.width * 0.62), hdr.height)), t, scale), 7) for t in (0.6, 0.72, 0.84))
    if DEBUG: print('header', repr(ht))
    if not HEADER_RE.search(ht):
        return None
    body = Image.fromarray(frame[y0 + unit:y1, x0:int(x1 - (x1 - x0) * 0.09)])   # the right edge holds each quest's close button
    return [parse(_tess(_dark(body, k, scale))) for k in (0.58, 0.68, 0.78)]


def _best(name, names, cut):
    name = name.lower().strip()
    if name in names:
        return names[name]
    m = difflib.get_close_matches(name, list(names), n=2, cutoff=cut)
    if not m:
        return None
    if len(m) > 1 and difflib.SequenceMatcher(None, name, m[1]).ratio() > difflib.SequenceMatcher(None, name, m[0]).ratio() - 0.04:
        return None                                   # two names about as close: not sure which
    return names[m[0]]


class Guide:
    """Names the reads are matched against. A read never invents a name: it has to be one the guide knows."""
    def __init__(self, guide):
        self.quests = {}
        for q in guide.get("quests") or []:
            self.quests.setdefault(q["n"].lower(), []).append(q)
        self.qnames = {k: k for k in self.quests}
        # the window may show a quest without its area tag, or with it: both spellings lead to the same quest
        bare = {}
        for k in self.quests:
            b = re.sub(r"^\[[^\]]{2,40}\]\s*", "", k)
            if b != k: bare.setdefault(b, []).append(k)
        self.bare = {b: ks[0] for b, ks in bare.items() if len(ks) == 1 and b not in self.quests}
        self.items = {k.lower(): k for k in (guide.get("items") or {})}
        self.mobs = {}
        for q in guide.get("quests") or []:
            for k in q.get("kill") or []:
                self.mobs[str(k[0]).lower()] = k[0]
            for n in q.get("need") or []:
                self.items.setdefault(str(n[0]).lower(), n[0])
        for v in (guide.get("items") or {}).values():
            for d in v.get("d") or []:
                if d and d[0]: self.mobs.setdefault(str(d[0]).lower(), d[0])


def _thing(name, items, mobs, cut):
    """(item, None), (None, monster) or (None, None). Items and monsters are judged together, so "Horny Mushroom"
    is the monster even when the quest also wants a "Horny Mushroom Cap"."""
    key = name.lower().strip()
    if key in mobs and key not in items: return None, mobs[key]
    if key in items and key not in mobs: return items[key], None
    if key in items and key in mobs: return None, None
    both = {("i", k): v for k, v in items.items()}; both.update({("m", k): v for k, v in mobs.items()})
    scored = sorted(((difflib.SequenceMatcher(None, key, k[1]).ratio(), k) for k in both), reverse=True)[:2]
    if not scored or scored[0][0] < cut: return None, None
    if len(scored) > 1 and scored[1][0] > scored[0][0] - 0.05: return None, None
    k = scored[0][1]
    return (both[k], None) if k[0] == "i" else (None, both[k])


def quest_name(read, G):
    """The guide's quest for a name as the window shows it: an area tag in brackets may lead it, and a long name
    is cut off with dots (matched by its start, only when one quest starts that way)."""
    full = read.strip()
    cut = re.search(r"(\.{2,}|\u2026)\s*$", full)
    full = re.sub(r"(\.{2,}|\u2026)\s*$", "", full).strip().lower()
    nm = re.sub(r"^\[[^\]]{2,40}\]\s*", "", full)
    if cut:
        if len(nm) < 6: return None
        hits = {k for k in G.qnames if k.startswith(full)} | {G.bare[b] for b in G.bare if b.startswith(nm)}
        if not hits:
            hits = {k for k in G.qnames if len(k) > len(full) and difflib.SequenceMatcher(None, full, k[:len(full)]).ratio() >= 0.92}
        return next(iter(hits)) if len(hits) == 1 else None
    return _best(full, G.qnames, 0.86) or (G.bare.get(nm) if nm in G.bare else None) or (lambda m: G.bare[m] if m else None)(_best(nm, {b: b for b in G.bare}, 0.9))


def facts(passes, G):
    """What at least two of the three reads agree on, matched to the guide. A quest is kept only when its name is
    one quest in the guide and every need line is a known item or monster with the same count in two reads."""
    if not passes:
        return []
    votes = {}
    for p in passes:
        seen = set()
        for q in p:
            qn = quest_name(q["name"], G)
            if not qn or len(G.quests[qn]) != 1:
                continue
            gq = G.quests[qn][0]
            own_items = {str(n[0]).lower(): n[0] for n in gq.get("need") or []}
            own_mobs = {str(k[0]).lower(): k[0] for k in gq.get("kill") or []}
            need, kill, ok = [], [], True
            for have, total, nm in q["needs"]:
                if total < 1 or have < 0 or have > total * 50:
                    ok = False; break
                it, mb = _thing(nm, own_items, own_mobs, 0.8)
                if not it and not mb:
                    it, mb = _thing(nm, G.items, G.mobs, 0.9)
                if it: need.append([it, total])
                elif mb: kill.append([mb, total])
                else: ok = False; break
            if not ok or gq["id"] in seen:
                continue
            seen.add(gq["id"])
            key = json.dumps([sorted(need), sorted(kill)])
            votes.setdefault(gq["id"], {}).setdefault(key, [0, gq])[0] += 1
    out = []
    for qid, ks in votes.items():
        key, (n, gq) = max(ks.items(), key=lambda kv: kv[1][0])
        if n >= 2 and len([1 for v in ks.values() if v[0] == n]) == 1:
            need, kill = json.loads(key)
            out.append({"id": gq["id"], "n": gq["n"], "need": need, "kill": kill})
    return out


def compare(fact, gq):
    """'same' when the guide lists exactly these needs; else what differs."""
    g_need = sorted([n[0], n[1]] for n in gq.get("need") or [])
    g_kill = sorted([k[0], k[1]] for k in gq.get("kill") or [])
    # the helper only lists things still tracked; a read may show fewer lines than the guide (never more)
    extra_need = [n for n in fact["need"] if n not in g_need]
    extra_kill = [k for k in fact["kill"] if k not in g_kill]
    if not extra_need and not extra_kill:
        return "same" if len(fact["need"]) == len(g_need) and len(fact["kill"]) == len(g_kill) else "part"
    return "differs"


class QuestFacts:
    """Collects reads. A quest's needs count once the same channel showed them in 3 frames, and the report keeps
    which channels agree, so the site can ask for two channels before changing a number the game files give."""
    def __init__(self, guide, path=None):
        self.G = Guide(guide); self.by_id = {q["id"]: q for q in guide.get("quests") or []}
        self.path = path; self.seen = {}; self.frames = 0; self.reads = 0; self.dirty = False
        if path:
            try: self.seen = {int(k): v for k, v in (json.load(open(path, encoding="utf-8")).get("quests") or {}).items()}
            except Exception: self.seen = {}
        self._pending = {}

    def look(self, frame, channel, now=None):
        """One frame from one channel. Returns the facts read (possibly empty), or None when no helper is shown."""
        now = now or time.time(); self.frames += 1
        box = find_helper(frame)
        if not box:
            return None
        passes = read_helper(frame, box)
        if passes is None:
            return None
        fs = facts(passes, self.G); self.reads += 1
        for f in fs:
            key = json.dumps([f["need"], f["kill"]])
            pk = (channel, f["id"], key)
            self._pending[pk] = self._pending.get(pk, 0) + 1
            if self._pending[pk] < 3:
                continue
            e = self.seen.setdefault(f["id"], {"n": f["n"], "reads": {}})
            r = e["reads"].setdefault(key, {"need": f["need"], "kill": f["kill"], "ch": [], "first": int(now), "last": int(now), "vs": compare(f, self.by_id[f["id"]])})
            if channel not in r["ch"]:
                r["ch"].append(channel); self.dirty = True
            if now - r["last"] > 3600: self.dirty = True
            r["last"] = int(now)
        if len(self._pending) > 4000: self._pending.clear()
        return fs

    def report(self):
        return {"at": int(time.time()), "frames": self.frames, "reads": self.reads, "quests": {str(k): v for k, v in sorted(self.seen.items())}}

    def save(self):
        if self.path and self.dirty:
            json.dump(self.report(), open(self.path, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":")); self.dirty = False
            return True
        return False
