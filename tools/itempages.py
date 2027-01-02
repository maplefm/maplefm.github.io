"""Build a static page for every priced item, so a search like "work gloves price maplestory classic" lands on Club FM.

  python tools/itempages.py SUMMARY.json OUT_DIR

Reads the board's own summary (data/summary.json on the live branch) and the item list, and writes
OUT_DIR/item/<slug>/index.html for each item with enough data, an index at OUT_DIR/items/index.html, and
OUT_DIR/sitemap.xml. Pages are plain HTML with the numbers in them, no script needed to read the price.
"""
import math, urllib.parse, json, os, re, sys, html, datetime, hashlib
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nav import nav_html as NAV, foot_html as FOOT

SITE = "https://maplefm.gg"
TIER = {"Lesser": "100%", "Intermediate": "60%", "Greater": "10%"}
CATS = {"Cash": "NX"}   # what players call it (owner, Dec 27 2026); the kind itself stays "Cash" in data and links




try: SOURCED = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "drops_sourced.json"), encoding="utf-8")).get("drops") or {}
except Exception: SOURCED = {}


def shown(name):
    m = re.match(r"^(.*Scroll): (Lesser|Intermediate|Greater|Chaos|Superior)$", name)
    return f"{m.group(1)} {TIER.get(m.group(2), m.group(2))}" if m else name


def slug(name):
    return re.sub(r"[^a-z0-9]+", "-", shown(name).lower().replace("%", "")).strip("-")


def _trim(s):
    # 1.50 -> 1.5, 2.00 -> 2; never touch whole numbers, or 100 would become 1
    return s.rstrip("0").rstrip(".") if "." in s else s


# defense is said only where it matters (owner, Dec 27 2026): magic defense never, weapon defense on shields and on what has no
# other stat. The same rule as EquipRoll.shown (assets/equip-roll.js); the data keeps both
def def_shown(k, base, kind):
    return k != "MDEF" and (k != "WDEF" or kind.endswith(":Shield") or not any(v for q, v in base.items() if q in STATN and q not in ("WDEF", "MDEF")))


def coins(t):
    """Page text (already escaped) with its marked meso amounts, \ue000 to \ue001, as the number and the in-game coin
    (.mz in nav.css). Titles, descriptions and search data are plain text and keep the word."""
    return t.replace("\ue000", '<span class="mz">').replace("\ue001", "</span>")


def words(t): return re.sub("\ue000(.*?)\ue001", r"\1 mesos", t)   # the same text for a title, a description or search data


def cmeso(n): return "\ue000" + meso(n) + "\ue001"


def meso(n):
    n = float(n or 0)
    # rounded half up in whole numbers before printing: "%.1f" % 9.95 is "9.9" in floating point
    _r = lambda u, d: f"{int(n * 10 ** d / u + 0.5) / 10 ** d:.{d}f}"
    if n >= 999.5e6: return _trim(_r(1e9, 2)) + "B"
    if n >= 999.5e3: return _trim(_r(1e6, 1 if n >= 9.995e6 else 2)) + "M"
    if n >= 1e4: return _trim(_r(1e3, 0 if n >= 99.95e3 else 1)) + "K"
    return f"{n:,.0f}" if n >= 10 else _trim(f"{n:.2f}")


def full(n):
    n = float(n or 0)
    # arrows trade under 10 mesos each: 0.35 must not read as 0
    return _trim(f"{n:.2f}") if 0 < n < 10 and n != int(n) else f"{n:,.0f}"


def asked(r):
    """the typical rests on asking prices: few sales, or today's asks sit well above older sales"""
    return r.get("kind") != "sale" or r.get("basis") in ("asknow", "ask", "asks")


def lad_top(lad):
    """The grade most copies sell at, from the summary's ladder: [name, basis, lo, hi, mid, sold, listed, top], or None."""
    try:
        for sv in lad or []:
            for g in sv[1]:
                if g[7] and g[1] == "sold": return g
    except Exception: pass
    return None


def card_top(r):
    """The headline grade, the same as the live card's: an equip whose typical is a clean copy's leads with Clean at
    that typical (the card says "Typical · Clean"); any other item leads with its plain typical, like the card. The
    busiest grade used to lead, so 76 pages said a scrolled price the card never shows: Crescent Polearm read 390K
    against a 15K clean card (Dec 1 2026). Its page holds no prices by stat: those are on
    the live card (Jan 1 2027)."""
    if r.get("equip") and r.get("basis") == "clean" and (r.get("typ") or 0) > 0:
        g = lad_top(r.get("lad"))
        lo, hi = r.get("lo") or r["typ"], r.get("hi") or r["typ"]
        if not (lo <= r["typ"] <= hi): lo = hi = r["typ"]
        return ["Clean", "sold", lo, hi, r["typ"], (g[5] if g and str(g[0]).startswith("Clean") else 0), 0, 1]
    return None


# our name at the top of every item and quest card, so a screenshot of the page says where it came from
BRAND = '<a class="pbrand" href="/"><img src="/clubfm-icon-60.png" alt="" width="20" height="20">Club FM <b>maplefm.gg</b></a>'


def _sec(h, cls="", tab=""):
    """One part of a page as a card (assets/pages.css); data-tab names it for the phone tabs (assets/pagetabs.js)."""
    h = (h or "").strip()
    return (f'<section class="blk{(" " + cls) if cls else ""}"' + (f' data-tab="{html.escape(tab)}"' if tab else "") + f">{h}</section>") if h else ""


def _lay(kind, cols, tabs=False):
    cols = [c for c in cols if c]
    return f'<div class="lay lay-{kind} n{len(cols)}"' + (" data-tabs" if tabs else "") + ">" + "".join(f'<div class="col">{c}</div>' for c in cols) + "</div>"


def stack_html(stk):
    """Price by stack (Dec 2 2026), the item card's box in words: crates, coupons and megaphones sell one at a time and
    in stacks at different prices each. From the summary's 'stk': [size, middle sale price each, sales]."""
    rows = [x for x in (stk or []) if isinstance(x, list) and len(x) >= 3 and x[1] and x[2]]
    if len(rows) < 2 or not any(x[0] > 1 for x in rows): return ""
    trs = ""
    for q, each, n in rows:
        q = int(q); whole = each * q
        trs += (f'<tr><td><b>{"One at a time" if q == 1 else "Stack of " + full(q)}</b></td><td><span class="mz">{meso(whole)}</span></td>'
                f'<td>{"" if q == 1 else "<span class=mz>" + meso(each) + "</span> each"}</td><td>{"only " if n < 3 else ""}{full(n)} sold</td></tr>')
    return '<h2>Price by stack</h2><p class="note">A stack sells whole. Each size has its own price.</p><table class="stk"><tr><th>Size</th><th>Price</th><th>Each</th><th>Based on</th></tr>' + trs + "</table>"


CONF = {"verified": ("Verified", "fresh sales caught by two or more trusted scanners"),
        "watched": ("Watched", "fresh sales caught by one trusted scanner"),
        "lead": ("Lead", "older sales or asking prices; treat as a guide")}

CSS = """:root{--bg:#f7f1ff;--panel:#fff8e7;--panel2:#f3ecff;--ink:#2a1c4a;--muted:#6b5a8c;--line:#e0c08a;--line2:#d9cdf2;--accent:#6d3fd1;--wood:#7a3b0c;--up:#12895f;--down:#d0402f}
@media (prefers-color-scheme:dark){:root{--bg:#1b1430;--panel:#2a2140;--panel2:#352a52;--ink:#f1e9ff;--muted:#b6a7d6;--line:#4a3a6a;--line2:#4a3a6a;--accent:#b89bff;--onacc:#1b1430;--hov:#3f3260;--oldp:#fbbf24;--wood:#c58a4d;--up:#3ccf91;--down:#ff7a6b}}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 Inter,system-ui,sans-serif}
main{max-width:760px;margin:0 auto;padding:24px 16px 64px}
a{color:var(--accent)} .top{display:flex;justify-content:space-between;align-items:center;gap:12px;margin-bottom:16px;flex-wrap:wrap}
.top a.brand{font-weight:900;text-decoration:none;font-size:1.1rem}.top a.go{background:var(--accent);color:var(--onacc,#fff);padding:8px 14px;border-radius:999px;text-decoration:none;font-weight:800}
.card{background:var(--panel);border:3px solid var(--wood);border-radius:16px;padding:20px 22px}
.hd{display:flex;gap:14px;align-items:center}.hd img{width:56px;height:56px;image-rendering:auto;background:var(--panel2);border-radius:12px;padding:6px;object-fit:contain}
h1{margin:0;font-size:1.6rem;line-height:1.15}.sub{color:var(--muted);font-weight:700;font-size:.9rem;margin:2px 0 0}
.sum{margin:12px 0 0;padding-left:20px;font-size:.95rem}.sum li{margin:4px 0}
.faq{margin:22px 0 0;border:1px solid var(--line2);border-radius:12px;padding:10px 14px;background:var(--panel2)}.faq summary{cursor:pointer;font-weight:800}.faq h3{font-size:1rem;margin:12px 0 2px}.faq p{margin:0}
.ans{margin:12px 0 0;font-weight:600;line-height:1.45}.big{font-size:2.2rem;font-weight:900;margin:16px 0 0}.big small{font-size:.95rem;color:var(--muted);font-weight:700;margin-left:8px}
.chg{display:inline-block;font-size:.85rem;font-weight:800;padding:2px 10px;border-radius:999px;margin-left:8px;vertical-align:middle}.chg.up{color:var(--up);background:rgba(18,137,95,.12)}.chg.down{color:var(--down);background:rgba(208,64,47,.12)}
.note{color:var(--muted);font-size:.9rem;margin:6px 0 0}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin:16px 0}.grid div{background:var(--panel2);border:1px solid var(--line2);border-radius:12px;padding:10px 12px}.grid b{display:block;font-size:1.2rem}.grid span{color:var(--muted);font-size:.78rem;font-weight:700;text-transform:uppercase;letter-spacing:.03em}
table{width:100%;border-collapse:collapse;margin-top:6px}td,th{padding:6px 8px;border-bottom:1px solid var(--line2);text-align:left;font-size:.92rem}th{color:var(--muted);font-size:.75rem;text-transform:uppercase}
h2{font-size:1.05rem;margin:22px 0 4px}.rel{display:flex;flex-wrap:wrap;gap:8px}.rel a{background:var(--panel2);border:1px solid var(--line2);border-radius:999px;padding:4px 12px 4px 6px;text-decoration:none;font-weight:700;font-size:.88rem;color:var(--ink);display:inline-flex;align-items:center;gap:6px}.rel a img{width:22px;height:22px;object-fit:contain;image-rendering:pixelated}
.foot{color:var(--muted);font-size:.82rem;margin-top:22px}
@media (max-width:520px){.grid{grid-template-columns:1fr 1fr}.big{font-size:1.8rem}}
td.n{text-align:right;white-space:nowrap;font-weight:800}@media (min-width:600px){th{white-space:nowrap}}.navh{white-space:nowrap}td small{color:var(--muted)}.rc{margin:6px 0;font-size:.92rem}.src{font-size:.75rem}
.craft{background:var(--panel2);border:1px solid var(--line2);border-radius:12px;padding:8px 12px;margin:8px 0}.craft table{margin:2px 0 0}.craft td{border-bottom:0;padding:3px 4px}
.ch{margin:0;font-size:.95rem}.tag{display:inline-block;background:var(--accent);color:var(--onacc,#fff);font-size:.7rem;font-weight:800;letter-spacing:.04em;text-transform:uppercase;border-radius:6px;padding:1px 7px;vertical-align:1px}
.gi{display:inline-block;width:24px;height:24px;vertical-align:middle;object-fit:contain;margin-right:4px}
h2{position:relative;padding-left:12px}h2::before{content:"";position:absolute;left:0;top:.2em;bottom:.2em;width:4px;border-radius:4px;background:var(--accent)}
.days{display:flex;flex-direction:column;gap:6px;margin-top:8px}
.dr{display:grid;grid-template-columns:92px 1fr auto 62px;align-items:center;gap:10px;font-size:.92rem}
.dr .dd{color:var(--muted);font-weight:700}.dr.today .dd{color:var(--ink);font-weight:900}
.dr .track{height:10px;background:var(--panel2);border-radius:999px;overflow:hidden}.dr .track i{display:block;height:100%;background:var(--line2);border-radius:999px}
.dr.today .track i{background:var(--accent)}.dr b{font-size:1rem;font-weight:900;text-align:right}
.dc{font-size:.78rem;font-weight:800;text-align:right;color:var(--muted)}.dc.up{color:var(--up)}.dc.down{color:var(--down)}
.eqhead{display:flex;flex-wrap:wrap;gap:6px;margin:8px 0}.pill{background:var(--panel2);border:1px solid var(--line2);border-radius:999px;padding:3px 12px;font-weight:800;font-size:.85rem}.pill.lv{background:var(--accent);border-color:var(--accent);color:var(--onacc,#fff)}
.sgrid{display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:8px}
.sg{background:var(--panel2);border:1px solid var(--line2);border-radius:12px;padding:10px 12px}.sg b{display:block;font-size:1.35rem;font-weight:900;line-height:1.1}.sg span{color:var(--muted);font-size:.78rem;font-weight:700;text-transform:uppercase;letter-spacing:.03em}
.sg.key{border-color:var(--accent);background:linear-gradient(0deg,rgba(109,63,209,.10),rgba(109,63,209,.10)),var(--panel2)}.sg.key b{color:var(--accent)}
.ctaw{margin:18px 0 4px;display:flex;flex-wrap:wrap;align-items:center;gap:10px}.ctaw .watchnote{flex-basis:100%;font-size:.85rem;color:var(--muted)}.ctaw .watchnote:empty{display:none}
.watchbtn{display:inline-flex;align-items:center;gap:6px;font-family:inherit;font-weight:800;font-size:1rem;line-height:1.2;color:var(--accent);background:transparent;border:2px solid var(--accent);padding:8px 16px;border-radius:999px;cursor:pointer;white-space:nowrap}.watchbtn:hover{background:var(--soft,rgba(109,63,209,.12))}.watchbtn[aria-pressed="true"]{background:var(--accent);color:var(--onacc,#fff)}.cta{display:inline-flex;align-items:center;gap:8px;background:var(--accent);color:var(--onacc,#fff);font-weight:800;text-decoration:none;padding:10px 18px;border-radius:999px}
@media (prefers-color-scheme:dark){.cta{color:#1b1430}}.cta span{font-size:1.1rem}
.cta.alt{background:transparent;color:var(--accent);border:2px solid var(--accent);padding:8px 16px}.ctaw:has(.cta+.cta){display:flex;flex-wrap:wrap;gap:8px}.wh td:first-child{width:62%;max-width:0}.wh td:first-child a{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.wh td.n{white-space:nowrap}@media (max-width:560px){table.wh td .chg,table.wh td small{display:none!important}}.grid div{min-width:0}.grid small{display:block;color:var(--muted);font-size:.8rem;overflow-wrap:break-word}
.mobrow{display:flex;align-items:center;gap:10px}.mobpic{width:40px;height:40px;object-fit:contain;flex:none}
@media (max-width:520px){.dr{grid-template-columns:78px 1fr auto 54px;gap:8px;font-size:.85rem}}
#q{width:100%;box-sizing:border-box;font:600 1.05rem Inter,system-ui,sans-serif;padding:12px 14px;margin:14px 0 8px;border:3px solid var(--accent);border-radius:14px;background:var(--bg);color:var(--ink)}#q::placeholder{color:var(--muted);opacity:1}
.bar{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}.chips{display:flex;gap:6px;flex-wrap:wrap}
.cc{font:700 .82rem Inter,system-ui,sans-serif;border:1px solid var(--line2);background:var(--panel2);color:var(--ink);padding:5px 11px;border-radius:999px;cursor:pointer}.cc.on{background:var(--accent);border-color:var(--accent);color:var(--onacc,#fff)}
.srt{font-size:.82rem;font-weight:700;color:var(--muted)}.srt select{font:700 .85rem Inter,system-ui,sans-serif;border:1px solid var(--line2);background:var(--panel2);color:var(--ink);border-radius:8px;padding:4px 6px}
.cat h2 small{color:var(--muted);font-size:.8rem}.its{display:grid;grid-template-columns:1fr 1fr;gap:4px 14px}@media (max-width:600px){.its{grid-template-columns:1fr}}
.it{display:grid;grid-template-columns:28px minmax(0,1fr) auto 46px;gap:8px;align-items:center;padding:5px 6px;border-radius:10px;text-decoration:none;color:var(--ink);border-bottom:1px solid var(--line2)}.it:hover{background:var(--panel2)}.it[hidden]{display:none}
.it img{width:28px;height:28px;object-fit:contain}.it .nm{font-weight:600;font-size:.92rem;line-height:1.25;overflow-wrap:anywhere}.it .pr{font-size:.95rem}.mv{font-size:.74rem;font-weight:800;text-align:right}.mv.up{color:var(--up)}.mv.down{color:var(--down)}
.more{margin:8px 0 0;font:700 .85rem Inter,system-ui,sans-serif;border:1px solid var(--line2);background:var(--panel2);color:var(--accent);padding:6px 12px;border-radius:10px;cursor:pointer}
.top .nav{display:flex;gap:8px;flex-wrap:wrap;align-items:center}.top .nav a.sm{font-weight:700;text-decoration:none;font-size:.88rem}
/* our name at the top of every item and quest card; lives here because item.css is rewritten from this string on every build */
.pbrand{float:right;display:inline-flex;align-items:center;gap:6px;margin:0 0 6px 10px;font-size:.78rem;font-weight:700;color:var(--muted);text-decoration:none;white-space:nowrap}
.pbrand img{width:20px;height:20px;border-radius:5px}
.pbrand b{color:var(--accent,#6a3df0);font-weight:800}
@media (max-width:560px){.pbrand{float:none;display:flex;width:max-content;margin:0 0 10px}}
@media (max-width:420px){td.n .chg{display:block;margin-top:2px}table td,table th{padding:6px 5px}}
/* links in text are buttons, not underlined web links (owner, Dec 3 2026) */
main .card a:not([class]){text-decoration:none}
main .card a:not([class]):not(:has(div,b,small,img,span)){display:inline-block;max-width:100%;text-decoration:none;font-weight:700;color:var(--accent);background:var(--panel2,#f3ecff);border:1px solid var(--line2,#e3d6f7);border-radius:999px;padding:0 9px 1px;-webkit-box-decoration-break:clone;box-decoration-break:clone}
main .card a:not([class]):not(:has(div,b,small,img,span)):hover{border-color:var(--accent);background:var(--hov,#fff)}
main .card table a:not([class]){background:none;border:0;border-radius:0;padding:0;color:var(--ink,#22183d)}
main .card table a:not([class]):hover{color:var(--accent);background:none}
main .card table small a:not([class]){color:var(--accent);font-weight:600}
main .card table.rows tr{position:relative}
main .card table.rows tr:hover td{background:var(--panel2,#f7f2ff)}
main .card table.rows td:first-child>a:first-child::after,main .card table.rows .mobrow b>a:first-child::after,main .card table.rows td:first-child>b>a:first-child::after{content:"";position:absolute;inset:0}
/* Safari's engine: the first cell holds the tap area, not the row. See the note in world.css (SA-76, Dec 22 2026) */
@supports (-webkit-hyphens:none){main .card table.rows tr{position:static}main .card table.rows td:first-child{position:relative}main .card table.rows.fitting td:first-child a:first-child::after{display:none}}
@supports (-webkit-hyphens:none) and (contain:paint){main .card:has(>table.rows),main .card :has(>table.rows){contain:layout style}main .card table.rows{contain:paint}main .card table.rows td:first-child>a:first-child::after,main .card table.rows .mobrow b>a:first-child::after,main .card table.rows td:first-child>b>a:first-child::after{right:auto;width:100vw}}
main .card table.rows small a,main .card table.rows td:not(:first-child) a{position:relative;z-index:1}
main .card table.rows td:first-child>a:first-child img{vertical-align:-6px;margin-right:4px}
.backrow{display:flex;align-items:center;gap:8px;min-width:0;margin:4px 0 10px}
.backchip{flex:none;display:inline-flex;align-items:center;gap:6px;padding:6px 14px 6px 11px;border-radius:999px;background:var(--panel2,#efe6ff);border:1px solid var(--line2,#e3d6f7);color:var(--accent,#4a23a3);font:800 .88rem Inter,system-ui,sans-serif;text-decoration:none}
.backchip::before{content:"";width:7px;height:7px;border-left:2.5px solid currentColor;border-bottom:2.5px solid currentColor;transform:rotate(45deg);margin-right:1px}
.backchip:hover{border-color:var(--accent,#6d3fd1)}
@media (max-width:640px){.backchip .bk{display:none}.backchip{font-size:.82rem;padding:5px 12px 5px 10px}}
main .card h1 a:not([class]),main .card h2 a:not([class]),main .card h3 a:not([class]){background:none;border:0;padding:0}
main .card .mchip>a:first-child{background:none;border:0;border-radius:0;color:var(--ink);padding:4px 10px}
main .card .mchip>a:first-child:hover{text-decoration:none;background:var(--panel2,#f3ecff)}
main .card a.see{display:inline-block;margin-top:4px;text-decoration:none;font-weight:700;font-size:.85rem;color:var(--accent);background:var(--panel2,#f3ecff);border:1px solid var(--line2,#e3d6f7);border-radius:999px;padding:2px 11px}
main .card a.see:hover{border-color:var(--accent);background:var(--hov,#fff)}
"""


OG = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/og/"


def fit_named(t, cap=60):
    """The title with its price's world; what comes after the price gives way when that makes it longer than Google shows."""
    n = ogt(t)
    for extra in (" · Club FM", ", drops &amp; quests"):
        if n != t and len(html.unescape(n)) > cap: n = n.replace(extra, "")
    return n

def fit_title(*parts, cap=60):
    """A title Google shows whole: the full form when it fits, else without the site name, else the main part with
    'MapleStory Classic', else the main part alone. The page's own name always comes first."""
    parts = [x for x in parts if x]
    tries = [parts, parts[:-1], [parts[0], "MapleStory Classic"], parts[:1]]
    for t in tries:
        s = " · ".join(t)
        if t and len(s) <= cap: return s
    return parts[0]

def crumbs_html(cr):
    """The back chip: Back to All items on an item page, the page you came from once trail.js runs"""
    if not cr: return ""
    # one back chip, the same as map, monster and quest pages (design D, Dec 3 2026): it goes to the list this page sits
    # in; assets/trail.js points it at the page you came from instead. The full trail stays in the JSON-LD for search.
    n, u = cr[-2] if len(cr) > 1 else ("Prices", "/")
    return f'<nav class="backrow" aria-label="Back"><a class="backchip" href="{u}"><span class="bk">Back to </span>{html.escape(n)}</a></nav>'


# items with no icon anywhere (i/missing.json, kept by tools/iconmirror.py) get an empty icon box, not a broken image
_NOICON = None
def noicon(text):
    global _NOICON
    if _NOICON is None:
        try: _NOICON = set(json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "i", "missing.json"))))
        except Exception: _NOICON = set()
    if not _NOICON: return text
    return re.sub(r'<img ([^>]*?)src="https://maplefm\.gg/i/(\d+)\.png"[^>]*>', lambda m: '<span class="gi"></span>' if m.group(2) in _NOICON else m.group(0), text)

def page(title, desc, canon, body, ld=None, og=None, active="catalog", crumbs=None, robots=None):
    return noicon(page0(title, desc, canon, body, ld, og, active, crumbs, robots))

def page0(title, desc, canon, body, ld=None, og=None, active="catalog", crumbs=None, robots=None):
    t, d = html.escape(title), html.escape(desc)
    if robots: ld = f'<meta name="robots" content="{robots}">' + (ld or "")
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{fit_named(t)}</title><meta name="description" content="{d}"><link rel="canonical" href="{canon}">
<meta property="og:title" content="{ogt(t)}"><meta property="og:description" content="{d}"><meta property="og:url" content="{canon}"><meta property="og:image" content="{og or SITE + "/og.png"}"><meta property="og:type" content="website"><meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.ico" sizes="48x48"><link rel="icon" type="image/png" sizes="192x192" href="/favicon-192.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png"><link rel="stylesheet" href="/item/item.css?v=14"><link rel="stylesheet" href="/assets/nav.css?v=16"><link rel="stylesheet" href="/assets/pages.css?v=3">{ld or ''}</head><body><main{' class="zoomfit"' if canon.startswith(SITE + "/item/") else ''}>
{NAV(active, left=crumbs_html(crumbs))}
{body.replace('<div class="card">', '<div class="card">' + BRAND, 1)}
</main>{FOOT()}<script src="/assets/hit.js" defer></script><script src="/assets/trail.js?v=4" defer></script><script src="/assets/fitline.js?v=2" defer></script>{'<script src="/assets/pagetabs.js?v=1" defer></script>' if 'data-tabs' in body else ''}</body></html>"""


NX = {}
ABBR = {}
WBUILT = [""]


def facts(name, GUIDE):
    """Short facts from the item guide, leading the description: where it drops, quests and recipes that use it."""
    g = GUIDE.get(name) or {}
    out = []
    mobs = []
    for d in g.get("d") or []:
        if d[0] not in mobs: mobs.append(d[0])
    if mobs: out.append("Dropped by " + ", ".join(mobs[:2]) + (f" and {len(mobs) - 2} more" if len(mobs) > 2 else ""))
    qn = len({q[0] for q in g.get("q") or []})
    if qn: out.append(f"needed for {qn} quest{'s' if qn != 1 else ''}")
    if g.get("u"): out.append(f"used in {g['u']} recipe{'s' if g['u'] != 1 else ''}")
    return out


STATN = {"ATT": "Weapon attack", "MATT": "Magic attack", "STR": "STR", "DEX": "DEX", "INT": "INT", "LUK": "LUK", "HP": "Max HP", "MP": "Max MP",
         "WDEF": "Weapon defense", "MDEF": "Magic defense", "ACC": "Accuracy", "AVOID": "Avoidability", "SPEED": "Speed", "JUMP": "Jump",
         "CRIT": "Crit rate", "CRITDMG": "Crit damage"}   # site audit SA-75: 89 pages left out the item's own crit lines


def equip_html(row, kinds):
    """Base stats of a piece of equipment, as it drops: type, level needed, stats and upgrade slots."""
    if not row or len(row) < 6: return ""
    kind = kinds[row[5]] if row[5] < len(kinds) else ""
    if not kind.startswith("Equip:") or row[4]: return ""
    base = row[7] if len(row) > 7 and isinstance(row[7], dict) else {}
    cells = []
    for k, lab in STATN.items():
        if base.get(k) and def_shown(k, base, kind): cells.append((f"+{base[k]}", lab, k in ("ATT", "MATT")))
    if base.get("SLOTS") is not None: cells.append((str(base["SLOTS"]), "Upgrade slots", False))
    if not cells and not row[2]: return ""
    head = f'<p class="eqhead"><span class="pill">{html.escape(kind.split(":", 1)[1])}</span>' + (f'<span class="pill lv">Level {row[2]}</span>' if row[2] else "") + "</p>"
    grid = "".join(f'<div class="sg{" key" if key else ""}"><b>{v}</b><span>{lab}</span></div>' for v, lab, key in cells)
    return f'<h2>Item stats</h2>{head}<div class="sgrid">{grid}</div><p class="note">Clean stats before scrolls. The board shows each listing\'s roll.</p>'


def eq_line(row, kinds):
    """A short stat line for search results: level, type and the main stat."""
    if not row or len(row) < 6 or row[4]: return ""
    kind = kinds[row[5]] if row[5] < len(kinds) else ""
    if not kind.startswith("Equip:"): return ""
    base = row[7] if len(row) > 7 and isinstance(row[7], dict) else {}
    main = [f"{v} {k}" for k, v in base.items() if k != "SLOTS" and v and def_shown(k, base, kind)][:2]
    return " " + ", ".join(x for x in [f"Level {row[2]} {kind.split(':', 1)[1].lower()}" if row[2] else kind.split(':', 1)[1], *main, f"{base['SLOTS']} slots" if base.get("SLOTS") else ""] if x) + "."


def aliases(name, base):
    """The real nicknames players use for an item, like GFA 60 for Gloves Attack Scroll 60%. From data/nick.json, which
    tools/abbr.py builds from hand-checked shorthand, trade chat and Google searches: never typos or made-up codes."""
    tier = re.search(r" (\d+)%$", shown(name))
    out = NICK.get(name) or NICK.get(base) or []
    return [k + (" " + tier.group(1) if tier else "") for k in out[:3]]


NICK = {}


IDS = {}


QSLUG, BSLUG, MSLUG, MOBID = {}, {}, {}, {}
NPC_AT = {}   # where each NPC stands, from the map data: the same place the quest page names


def npc_link(n):
    """An NPC's name linked to the map where it stands, when we know it."""
    at = giver_at(n)
    return f'<a href="/map/{MSLUG[at[0]]}/" title="Where {html.escape(n)} stands">{html.escape(n)}</a>' if at and at[0] in MSLUG else html.escape(n)


def giver_at(g):
    return NPC_AT.get(g) or NPC_AT.get(re.sub(r"\s*\([^)]*\)\s*$", "", g or "")) or []


def qlink(qn, qid):
    """a quest name that opens its guide page, or the Quest Log when it has none"""
    href = f"/quest/{QSLUG[qid]}/" if qid in QSLUG else f"/quests.html#q-{qid}" if qid else "/quests.html?q=" + urllib.parse.quote(qn)
    return f'<a href="{href}">{html.escape(qn)}</a>'


def guide_html(name, g, page_of):
    """quests, drops, crafting and shops for an item, as plain HTML (data/itemguide.json)"""
    if not g: return ""
    def link(n, c=None):
        t = html.escape(shown(n)) + (f" ×{c:,}" if c is not None else "")
        return f'<a href="/item/{page_of[n]}/">{t}</a>' if n in page_of else f'<a href="/#item={urllib.parse.quote(n)}">{t}</a>'
    def ico(n):
        return f'<img class="gi" src="https://maplefm.gg/i/{IDS[n]}.png" onerror="this.onerror=null;this.src=&#39;https://maplestory.io/api/MCW/1/item/{IDS[n]}/icon&#39;" alt="" loading="lazy">' if n in IDS else '<span class="gi"></span>'
    out = ""
    if g.get("q"):
        tot = sum(q[2] for q in g["q"])
        rows = "".join(f"<tr><td><b>{qlink(q[0], q[7] if len(q) > 7 else None)}</b><br><small>{html.escape(' · '.join(x for x in [('from ' + q[3] + (' in ' + giver_at(q[3])[0] if giver_at(q[3]) else '')) if q[3] else '', '' if q[3] and giver_at(q[3]) else q[4], f'Lv {q[1]}+' if q[1] else '', 'repeatable' if q[5] else ''] if x))}</small></td><td class=n>×{q[2]:,}</td></tr>" for q in g["q"])
        out += f'<h2>Quests that need {html.escape(shown(name))}</h2><p class="note">{len(g["q"])} quest{"s" if len(g["q"]) != 1 else ""}{f", {tot:,} in all" if len(g["q"]) > 1 else ""}. Tap one to open it in the <a href="/quests.html">Quest Log</a>.</p><table>{rows}</table>'
    get = ""
    for c in g.get("c") or []:
        rows = "".join(f'<tr><td>{ico(x[0])} {link(x[0])}</td><td class=n>×{x[1]:,}</td></tr>' for x in c[2])
        if c[5]: rows += f'<tr><td>{ico(c[5][0])} {link(c[5][0])} <small>catalyst</small></td><td class=n>×{c[5][1]:,}</td></tr>'
        if c[3]: rows += f'<tr><td><small>Crafting fee</small></td><td class=n><span class="mz">{full(c[3])}</span></td></tr>'
        get += (f'<div class="craft"><p class="ch"><span class="tag">Crafted</span> <b>{html.escape(c[0])}</b> Lv {c[1]} · makes {c[4]:,} per craft</p>'
                f'<table>{rows}</table></div>')
    if g.get("d"):
        pic = lambda n: f'<img class="mobpic" src="https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/sprite/{MOBID[n]}.gif" alt="" loading="lazy" onerror="this.remove()">' if n in MOBID else ''
        mob = lambda n: (f'<a href="/monster/{BSLUG[n]}/">{html.escape(n)}</a>' if n in BSLUG else html.escape(n))
        mp = lambda n: f'<a href="/map/{MSLUG[n]}/">{html.escape(n)}</a>' if n in MSLUG else html.escape(n)
        get += "<h3 class=\"dropby\">Dropped by</h3>"
        get += "<table class=\"rows\">" + "".join(f"<tr><td><div class=\"mobrow\">{pic(d[0])}<div><b>{mob(d[0])}</b>{f' <small>Lv {d[1]}</small>' if d[1] else ''}<br><small>{' · '.join(x for x in [mp(d[4]) if d[4] else '', 'only while on the quest' if d[5] else ''] if x)}</small></div></div></td><td class=n>{(str(d[2]) + '%') if d[2] is not None else ''}</td></tr>" for d in g["d"]) + "</table>"
    for x in g.get("g") or []:
        get += f'<p class="rc">{"Given by the NPC during" if x[2] == "given" else "Reward from the quest"} {qlink(x[0], x[1])}</p>'
    if g.get("s"):
        get += "<table class=\"rows\">" + "".join(f"<tr><td><b>{npc_link(x[0])}</b><br><small>Sold by NPC{(' · ' + html.escape(x[1])) if x[1] else ''}</small></td><td class=n>{(full(x[2]) + ' ' + html.escape(x[3])) if x[3] else '<span class="mz">' + full(x[2]) + '</span>'}</td></tr>" for x in g["s"]) + "</table>"
    for x in g.get("r") or []:
        get += f'<p class="rc">From {html.escape(x[0])}{f" ({x[1]}%)" if x[1] is not None else ""}{(" · during " + html.escape(x[2])) if x[2] else ""}</p>'
    if not get and g.get("t"):
        get += f'<p class="rc">Found during the quest. In game: <i>{html.escape(g["t"])}</i></p>'
    if get: out += f"<h2>Where to get {html.escape(shown(name))}</h2>{get}"
    if g.get("u"): out += f'<p class="note">Used in {g["u"]} crafting recipe{"s" if g["u"] != 1 else ""}.</p>'
    listed = sorted({x for mob, m in SOURCED.items() if any(d[0].lower() == mob.lower() for d in g.get("d") or []) and any(n == name for _i, n in m.get("d") or []) for x in m.get("src") or []})
    if listed and out: out += '<p class="note">' + html.escape(" and ".join(sorted({d[0] for d in g["d"] if any(d[0].lower() == mob.lower() and any(n == name for _i, n in m.get("d") or []) for mob, m in SOURCED.items())}))) + ': this drop is as listed by ' + html.escape(" and ".join(listed)) + ". It isn't confirmed by a Club FM player yet.</p>"
    if out: out += '<p class="note src">Quests: game data. Givers, crafting and shops: <a href="https://mapleclassic.wiki/" rel="noopener">MapleStory Classic Wiki</a>, CC BY-NC-SA 4.0. Drops reported by players, with rates where enough kills were counted.</p>'
    return out


# a page's date moves only when what it says changes: the build writes these placeholders, and stamp() keeps the old
# date when the page reads the same apart from its date (an unchanged page told Google it changed every day)
D_ISO, D_TXT = "%%DATE_ISO%%", "%%DATE_TXT%%"


def stamp(path, text, today):
    d = today
    try:
        old = open(path, encoding="utf-8").read()
        m = re.search(r'<meta name="fm-date" content="(\d{4}-\d{2}-\d{2})">', old)
        if m:
            od = m.group(1)
            was = old.replace(od, D_ISO).replace(datetime.date.fromisoformat(od).strftime("%B %-d, %Y"), D_TXT)
            if was == text: d = od
    except Exception: pass
    return d, text.replace(D_ISO, d).replace(D_TXT, datetime.date.fromisoformat(d).strftime("%B %-d, %Y"))


def card_jump(name):
    """Links people share end in #card: the page sends the visitor straight to the item's live card on the board.
    Discord and search engines never see the part after #, so they still read this page's own title, price and picture."""
    return "<script>if(location.hash===\"#card\")location.replace(\"/#item=\"+encodeURIComponent(" + json.dumps(name).replace("<", "\\u003c") + "))</script>"


def ogt(t):
    """A page's title, in the browser tab, in search results and in the preview of a shared link: it stands alone there,
    so its price names its world. These pages carry Windia's prices; item/live.js names Zenith for its visitors."""
    return re.sub(r" price: (?=[\d~])", " price in Windia: ", t, count=1)


# The page is built with Windia's numbers and item/live.js takes them off for a visitor of another world, but on a slow
# connection the page is drawn before that file arrives. Until it has run, such a visitor sees the item's name and
# "Loading", never Windia's numbers (no temporary display of the wrong world's prices). Sits right
# after the name, before the first number, and names the worlds the way live.js does (FM_WORLDS there).
OTHER_WORLD = """<style>.fm-ow .lay-item section>:not(.hd):not(#owl),.fm-ow .lay-item .hd .sub,.fm-ow #upd{visibility:hidden}</style><script>(function(d){try{var m=/[?&]w=([a-z]+)/i.exec(location.search),w=(m?m[1]:localStorage.getItem("fm-world")||"").toLowerCase(),W={zenith:"Zenith"}[w];if(!W)return;d.documentElement.classList.add("fm-ow");d.title=d.querySelector(".hd h1").textContent+" in "+W+" · Club FM";d.currentScript.insertAdjacentHTML("beforebegin",'<p class="note" id="owl">Loading '+W+"'s price.</p>");window.FM_OW=W}catch(e){}})(document)</script>"""
OTHER_WORLD_ERR = "var o=document.getElementById(&#39;owl&#39;);if(o)o.textContent=FM_OW+&#39;\\&#39;s price didn\\&#39;t load. Reload the page to try again.&#39;"


def og_url(s, r):
    """The share picture's address carries a version from the same numbers ogimages.py redraws it on, so Discord,
    which keeps a picture by its address for weeks, fetches the new one when the price moves (it showed a GFA 60
    at 1,065,000 when the page said 1.5M)."""
    mv = (r.get("mv") or [None])[0]
    key = f"Windia|{full(r['typ'])}|{round(mv * 100) if isinstance(mv, (int, float)) and abs(mv) >= 0.01 else 0}|{seen_n(r)[0]}|m" + ("|g" if r.get("r1") else "")
    return OG + s + ".png?v=" + hashlib.md5(key.encode()).hexdigest()[:8]


def short_page(s, name, title, desc, img):
    """maplefm.gg/c/<slug>: the link people share. Discord reads its title, price and picture; a person is sent
    straight to the item's live card on the board. Kept out of search (the item page is the one Google lists)."""
    t, d = html.escape(title), html.escape(desc)
    card = "/#item=" + urllib.parse.quote(name)
    og = f'<meta property="og:image" content="{img}"><meta name="twitter:card" content="summary_large_image">' if img else ""
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{fit_named(t)}</title><meta name="description" content="{d}"><meta name="robots" content="noindex,follow"><link rel="canonical" href="{SITE}/item/{s}/">
<meta property="og:title" content="{ogt(t)}"><meta property="og:description" content="{d}"><meta property="og:url" content="{SITE}/c/{s}"><meta property="og:type" content="website">{og}
<meta name="theme-color" content="#6d3fd1"><script>location.replace("/"+location.search+{json.dumps(card[1:])})</script></head>
<body><p><a href="{html.escape(card)}">Open {html.escape(shown(name))} on Club FM</a></p></body></html>"""


def sigof(r, g, hidden):
    """What an item page says, coarsely: the typical price, the sales record in doubling steps, and its drop, quest
    and crafting facts. Compared with same_page."""
    gh = hashlib.md5(json.dumps({k: (g or {}).get(k) for k in ("d", "q", "c", "u", "g")}, sort_keys=True, default=str).encode()).hexdigest()[:8]
    if not r: return f"nop|{gh}|{int(hidden)}"
    return f"{round(float(r.get('typ') or 0), 3)}|{int(math.log2((r.get('salesN') or 0) + 1))}|{gh}|{int(hidden)}"


def same_page(a, b):
    """Two signatures are the same page when the facts match and the typical price is within 5% of the one stored
    when the date last moved (measured from that price, so slow drift still moves the date once it adds up)."""
    if not a or not b: return False
    a, b = str(a).split("|"), str(b).split("|")
    if len(a) != len(b) or a[1:] != b[1:]: return False
    if a[0] == "nop": return True
    try: x, y = float(a[0]), float(b[0])
    except ValueError: return False
    return x == y or (y > 0 and abs(x / y - 1) <= 0.05)


def drop_line(g):
    """Where to get it, in one line: the best drop players have measured, else the lowest-level monster that drops it."""
    ds = [d for d in (g or {}).get("d") or [] if d and d[0] and not (len(d) > 5 and d[5])]
    if not ds: return ""
    rated = [d for d in ds if isinstance(d[2], (int, float)) and d[2] > 0]
    if rated:
        b = max(rated, key=lambda d: d[2])
        return f"Best measured drop: {shown(b[0])}" + (f" (Lv {b[1]})" if b[1] else "") + f", {b[2]:g}% in players' counts."
    lo = min(ds, key=lambda d: d[1] or 999)
    more = len({d[0] for d in ds}) - 1
    return f"Drops from {shown(lo[0])}" + (f" (Lv {lo[1]})" if lo[1] else "") + (f" and {more} more monster{'s' if more != 1 else ''}." if more else ".")


def gname(n):
    return str(n).replace(" att", " ATT").replace(" matt", " MATT")


def seen_n(r, world=""):
    """The sales a page names beside the price, and what it calls them. Equipment counts its clean copies only: a scrolled
    or unread copy says nothing about the clean price next to the number. A summary from before that count was kept is read
    from its grade table; without one it still says all its sales."""
    n = r.get("cleanN") if r.get("equip") else None
    if n is None and r.get("equip") and r.get("lad"): n = sum(g[5] for g in r["lad"][0][1] if g[0] == "Clean" or str(g[0]).startswith("Clean "))
    if n is None: n, w = r.get("salesN") or 0, world + "sales"
    else: w = f"clean {world}sale" + ("" if n == 1 else "s")
    return n, (f"{n:,} {w} seen" if n else f"No {w} seen yet")


def firm(r):
    """A price the board states as a fact: 3+ sales, nothing flagged, not rough, not a lead (the board's own rule).
    Anything else shows the range it was seen at and no typical, trend or NPC multiple."""
    return bool(r) and r.get("kind") == "sale" and bool(r.get("typ")) and not r.get("check") and r.get("conf") != "lead" \
        and not any(str(f).startswith("Rough price") for f in (r.get("flags") or [])) and (r.get("salesN") or 0) >= 3

def link_line(x, name, g):
    """One summary line with its names linked: "Clean, +1 crit rate copies" to the item's live card on the board, a
    monster it drops from to that monster's page."""
    h = html.escape(x)
    h = re.sub(r"^(.+?) copies sell", lambda m: f'<a href="/#item={urllib.parse.quote(name)}">{m.group(1)} copies</a> sell', h, count=1)
    for mob in sorted({d[0] for d in (g or {}).get("d") or [] if d and d[0] in BSLUG}, key=len, reverse=True):
        e = html.escape(mob)
        if re.search(r"(?<![\w>])" + re.escape(e) + r"(?![\w<])", h):
            h = re.sub(r"(?<![\w>])" + re.escape(e) + r"(?![\w<])", f'<a href="/monster/{BSLUG[mob]}/">{e}</a>', h, count=1)
    return h


def summary_lines(r, top, vp, daily, g):
    """Three short lines that only this item's page can say, all from its own numbers; nothing is said that the
    numbers on the page don't show."""
    out = []
    typ = top[4] if top else r.get("typ") or 0
    if top:
        rng = cmeso(top[2]) if meso(top[2]) == meso(top[3]) else f"\ue000{meso(top[2])} to {meso(top[3])}\ue001"
        l1 = f"{gname(top[0])} copies sell for {rng}"
    else:
        rng = cmeso(r["typ"]) if not (r.get("hi", 0) > r.get("lo", 0) and meso(r["lo"]) != meso(r["hi"])) else f"\ue000{meso(r['lo'])} to {meso(r['hi'])}\ue001"
        l1 = f"Asking prices run {rng}" if asked(r) else f"Sells for {rng}"
    sure = bool(top) or firm(r)
    if vp and typ and sure:
        x = typ / vp
        l1 += (f", about {x:.0f} times the {cmeso(vp)} an NPC pays" if x >= 3 else f", about {x:.1f} times the {cmeso(vp)} an NPC pays" if x >= 1.25
               else f", close to the {cmeso(vp)} an NPC pays" if x >= 0.95 else "")
    out.append(l1 + ".")
    if sure and len(daily) >= 4 and min(d[1] for d in daily) * 0.9 <= typ <= max(d[1] for d in daily) * 1.1:
        # only when the day table agrees with the typical above it; otherwise the two lines would read as a contradiction
        # the first three days against the last three (middle of each), so one odd day can't make a trend; a move
        # over 60% on day middles that include asking prices is more likely one odd listing than the market, so it's left out
        md = lambda v: sorted(v)[len(v) // 2]
        a, b = md([d[1] for d in daily[:3]]), md([d[1] for d in daily[-3:]]); lo, hi = min(d[1] for d in daily), max(d[1] for d in daily)
        if a and abs(b / a - 1) < 0.05 and hi <= lo * 1.3: out.append(f"Steady over the last {len(daily)} days, between {cmeso(lo)} and {cmeso(hi)}.")
        elif a and abs(b / a - 1) <= 0.6:
            pct = abs(round((b / a - 1) * 100))
            # a swing that ends where it started is no change: never "Down about 0%"
            out.append(f"{'Up' if b > a else 'Down'} about {pct}% over the last {len(daily)} days." if pct else f"About level with {len(daily)} days ago, after moving between {cmeso(lo)} and {cmeso(hi)}.")
    dl = drop_line(g)
    if dl: out.append(dl)
    elif r.get("salesN"): out.append(seen_n(r)[1] + (" so far." if seen_n(r)[0] else "."))
    return out[:3]


def answer(r, top, rng):
    """The price answer in one sentence, worded by what backs it: a grade's sales, sales, or only asking prices.
    The amount is marked for coins()."""
    if top: return f"{gname(top[0])} copies sell for \ue000{rng}\ue001 on the Free Market."
    if not r.get("salesN"): return f"Sellers ask \ue000{rng}\ue001 on the Free Market; no sales seen yet."
    if r.get("kind") != "sale": return f"Asking prices and the few sales seen run \ue000{rng}\ue001 on the Free Market."
    return f"It sells for \ue000{rng}\ue001 on the Free Market."


def fit_desc(parts, cap=155):
    """Whole sentences only, as many as fit in what Google shows (about 155 characters)."""
    out = ""
    for p in parts:
        p = p.strip()
        if not p: continue
        t = (out + " " + p).strip()
        if len(t) <= cap: out = t
        elif not out: return p[:cap - 1].rsplit(" ", 1)[0] + "…"
    return out


BATCHES = 2   # how many sevenths of the item pages carry the answer sentence and the fitted description so far


def batch_of(s):
    """Item page changes roll out in batches so each can be measured against the rest: each batch is about one page
    in 7, numbered 1 to 7, and a page never changes batch."""
    return int(hashlib.md5(s.encode()).hexdigest(), 16) % 7 + 1


def in_batch(s, n):
    """True when the page is in batch n or an earlier one."""
    return n >= 1 and batch_of(s) <= n


def questions(nm, r, top, vp, g, rng):
    """Short answers to what people search, folded shut so the page stays clean."""
    qa = []
    typ = top[4] if top else r.get("typ") or 0
    # a range built from asking prices is what sellers ask, not what it sells for: 105 pages with no sale at all said
    # "It sells for ..." (Nov 29 2026)
    ans = answer(r, top, rng)
    qa.append((f"How much is {nm} worth?", ans + (f" An NPC pays {cmeso(vp)}." if vp else "")))
    ds = [d for d in (g or {}).get("d") or [] if d and d[0]]
    if ds:
        names = []
        for d in sorted(ds, key=lambda d: -(d[2] or 0)):
            if shown(d[0]) not in names: names.append(shown(d[0]))
        qa.append((f"Where does {nm} drop?", f"From {', '.join(names[:3])}" + (f" and {len(names) - 3} more" if len(names) > 3 else "") + ". The full list with levels and maps is above."))
    if (g or {}).get("c"):
        c = g["c"][0]
        qa.append((f"How do you make {nm}?", f"{c[0]} Lv {c[1]}: " + ", ".join(f"{x[1]} {shown(x[0])}" for x in c[2]) + "."))
    q = {x[0] for x in (g or {}).get("q") or []}
    if q: qa.append((f"Which quests need {nm}?", ", ".join(sorted(q)[:4]) + (f" and {len(q) - 4} more" if len(q) > 4 else "") + "."))
    return '<details class="faq"><summary>Questions</summary>' + "".join(f"<h3>{html.escape(a)}</h3><p>{coins(html.escape(b))}</p>" for a, b in qa) + "</details>"


# the board's own words (assets/board.js MIXWHY)
MIXWHY = "No clear price. These arrows are sold one at a time and in bundles, and most scans can't tell which. A price could be for one arrow or for a whole bundle, so none is shown until we can tell."
ZEN = {}   # Zenith rows by item name (data/summary-zenith-public.json), for the Zenith line on each item page


def world_price(r):
    """[label, price text, typical or 0] for a world's row, by the board's own rules: a typical only when the board
    states one (firm, or a clean equip's typical); otherwise the range it was seen at, said as a range."""
    if not r or not r.get("typ"): return None
    top = card_top(r)
    if top:
        rng = meso(top[2]) if meso(top[2]) == meso(top[3]) else f"{meso(top[2])} to {meso(top[3])}"
        return ["Clean copies sell for", rng, top[4]]
    rng = meso(r["typ"]) if not (r.get("hi", 0) > r.get("lo", 0) and meso(r["lo"]) != meso(r["hi"])) else f"{meso(r['lo'])} to {meso(r['hi'])}"
    if firm(r): return ["Sells for", rng, r["typ"]]
    return ["Seen at", rng, 0]


def zen_html(name, nm):
    """The item's Zenith price under its Windia price: each world trades on its own, so a search for "<item> zenith
    price" finds an answer that says which world it is (Dec 4 2026)."""
    zr = ZEN.get(name)
    wp = world_price(zr)
    card = f'<p class="ctaw"><a class="cta" href="/?w=zenith#item={urllib.parse.quote(name)}">Open Zenith card <span>→</span></a></p>'
    if not wp:
        return (f'<h2 id="zenith">Zenith price</h2><p class="note">No Zenith sales of {html.escape(nm)} seen yet. Zenith is the newer server, '
                'so its prices fill in as players scan it.</p>' + card)
    sn = zr.get("salesN") or 0
    tail = seen_n(zr, "Zenith ")[1] + "." if sn else "From asking prices; no Zenith sales seen yet."
    if wp[2]:
        line = f'{wp[0]} <b class="mz">{wp[1]}</b> in Zenith. Typical <b class="mz">{full(wp[2])}</b>. {tail}'
    else:
        line = f'Seen at <b class="mz">{wp[1]}</b> in Zenith, too few sure sales for a typical yet. {tail}'
    return f'<h2 id="zenith">Zenith price</h2><p>{line}</p>' + card


def zen_sentence(name):
    wp = world_price(ZEN.get(name))
    return f"Zenith: about {meso(wp[2])}." if wp and wp[2] else ""


# The world pages go out without "Rising over 1 day" and "Falling over 1 day" for now. WORLD_MOVERS=1 brings them back.
WORLD_MOVERS = os.environ.get("WORLD_MOVERS") == "1"

def world_hub(out, wname, summ, ids, page_of, when, hubs):
    """/windia/ and /zenith/: one page per world that is about exactly that world's Free Market, built from the same
    summary as the board, so a search for "windia market" or "zenith fm prices" lands on a page that answers it."""
    key = wname.lower()
    rows = [r for r in (summ.get("rows") or []) if isinstance(r, dict) and r.get("item") in ids and (r.get("n") or 0) >= 5 and r.get("typ")]
    sure = [r for r in rows if world_price(r) and world_price(r)[2]]
    sure.sort(key=lambda r: -(r.get("vol") or 0))
    kpi = summ.get("kpi") or {}
    board = "/" if key == "windia" else "/?w=zenith"
    other, ohref = ("Zenith", "/zenith/") if key == "windia" else ("Windia", "/windia/")

    def link(r):
        nmx = shown(r["item"]); sl = page_of.get(r["item"])
        href = f"/item/{sl}/" if sl else f"{board}#item={urllib.parse.quote(r['item'])}"
        return (f'<a href="{href}"><img src="https://maplefm.gg/i/{ids[r["item"]]}.png" onerror="this.onerror=null;this.src=&#39;https://maplestory.io/api/MCW/1/item/{ids[r["item"]]}/icon&#39;" '
                f'alt="" width="24" height="24" loading="lazy"> {html.escape(nmx)}</a>')

    def mvs(r):
        mv = (r.get("mv") or [None])[0]
        return (f'<span class="chg {"up" if mv > 0 else "down"}">{"▲" if mv > 0 else "▼"} {abs(round(mv * 100))}%</span>' if isinstance(mv, (int, float)) and abs(mv) >= 0.01 else "")

    def trow(r):
        wp = world_price(r)
        lab = ' <small>clean</small>' if wp[0].startswith("Clean") else ""
        return (f'<tr><td>{link(r)}</td><td class="n"><span class="mz">{meso(wp[2])}</span>{lab} {mvs(r)}</td><td class="n">{full(r.get("salesN") or 0)}</td></tr>')

    top = sure[:60]
    busy = [r for r in sure if WORLD_MOVERS and (r.get("salesN") or 0) >= 10 and isinstance((r.get("mv") or [None])[0], (int, float))]
    up = sorted([r for r in busy if r["mv"][0] >= 0.05], key=lambda r: -r["mv"][0])[:8]
    dn = sorted([r for r in busy if r["mv"][0] <= -0.05], key=lambda r: r["mv"][0])[:8]
    head = '<tr><th>Item</th><th>Typical <span class="coin" role="img" aria-label="mesos"></span></th><th>Sales seen</th></tr>'
    # the biggest sale of the last 24 hours of an item whose price the board is sure of (kpi.bigH 24, Dec 24 2026), or
    # plainly none. A summary from before that rule held the biggest sale of the whole week: left out, never called today's
    big = (kpi.get("big") or {}) if kpi.get("bigH") == 24 else None
    bigcell = ("" if big is None else
               f'<div><span>Biggest sale seen by scanners, last 24 hours</span><b><span class="mz">{meso(big["p"])}</span></b><small>{html.escape(shown(big["i"]))}</small></div>' if big.get("i") and big.get("p") else
               '<div><span>Biggest sale seen by scanners, last 24 hours</span><b>None yet</b><small>Scanners saw no sale of an item with a sure price</small></div>')
    grid = (f'<div class="grid"><div><span>Items priced</span><b>{full(len(sure))}</b></div><div><span>Sales seen</span><b>{full(kpi.get("sales") or 0)}</b></div>'
            + bigcell + '</div>')
    movers = ""
    if up: movers += f'<h2>Rising over 1 day in {wname}</h2><table class="rows wh">{head}{"".join(trow(r) for r in up)}</table>'
    if dn: movers += f'<h2>Falling over 1 day in {wname}</h2><table class="rows wh">{head}{"".join(trow(r) for r in dn)}</table>'
    cats = ""
    t3 = ", ".join(shown(r["item"]) for r in sure[:3])
    qa = [(f"What sells most in {wname} right now?", f"By mesos traded: {t3}." if t3 else "Not enough sales seen yet."),
          (f"Are {wname} prices the same as {other}?", f"No. Each world has its own Free Market and its own prices. This page is {wname} only; the {other} page has the other world."),
          (f"Where do {wname} prices come from?", f"From shops players read in {wname} with FM Watcher, and the sales they watched happen. Asking prices alone never set a typical.")]
    if big is not None:
        qa.insert(1, (f"What was the biggest {wname} sale our scanners saw in the last 24 hours?", f"{shown(big['i'])} for \ue000{full(big['p'])}\ue001. Only sales our scanners saw happen are counted." if big.get("i") and big.get("p")
                      else "None yet of an item whose price we're sure of. Only sales our scanners saw happen are counted, and a sale of a rarely traded item, or of one whose price is in doubt, isn't."))
    faq = '<details class="faq" open><summary>Questions</summary>' + "".join(f"<h3>{html.escape(a)}</h3><p>{coins(html.escape(b))}</p>" for a, b in qa) + "</details>"
    body = (f'<div class="card wide"><h1>{wname} Free Market prices</h1><p class="sub">MapleStory Classic World · {wname} server · updated {when}</p>'
            f'<p>What items sell for in the {wname} Free Market right now, from sales players watched happen. Most traded first.</p>'
            f'{grid}<p class="ctaw"><a class="cta" href="{board}">Open the live {wname} board <span>→</span></a> <a class="cta alt" href="{ohref}">{other} market</a></p>'
            f'{cats}<h2>Most traded in {wname}</h2><table class="rows wh">{head}{"".join(trow(r) for r in top)}</table>{movers}{faq}'
            f'<p class="note" style="margin-top:14px"><a href="/how-it-works.html">How prices work</a> · <a href="{ohref}">{other} prices</a> · <a href="/items/">All items</a></p></div>')
    title = f"{wname} Market Prices · MapleStory Classic FM · Club FM"
    desc = fit_desc([f"{wname} Free Market prices for MapleStory Classic World, updated {when}.",
                     f"Typical prices for {full(len(sure))} items from real sales, most traded first." if sure else "",
                     f"Top today: {t3}." if t3 else ""])
    ld = '<script type="application/ld+json">' + json.dumps({"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": 1, "name": "Club FM", "item": SITE + "/"},
        {"@type": "ListItem", "position": 2, "name": f"{wname} market", "item": f"{SITE}/{key}/"}]}) + "</script>"
    ld += '<script type="application/ld+json">' + json.dumps({"@context": "https://schema.org", "@type": "WebPage", "name": f"{wname} Free Market prices", "url": f"{SITE}/{key}/",
        "description": desc, "isPartOf": {"@type": "WebSite", "name": "Club FM", "url": SITE + "/"},
        "about": {"@type": "VideoGame", "name": "MapleStory Classic World"}}) + "</script>"
    # the item card popup on this page opens this world's card, whatever world the visitor last picked on the board
    ld += f'<meta name="fm-world" content="{key}">'
    d = os.path.join(out, key); os.makedirs(d, exist_ok=True)
    open(os.path.join(d, "index.html"), "w", encoding="utf-8").write(page(title, desc, f"{SITE}/{key}/", body, ld, crumbs=[("Prices", "/"), (f"{wname} market", "")]))
    return f"/{key}/"


def main():
    global NX
    try: NX = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "nx_prices.json")))["prices"]
    except Exception: NX = {}
    summ_path, out = sys.argv[1], sys.argv[2]
    try: GUIDE = json.load(open(sys.argv[3], encoding="utf-8"))["items"] if len(sys.argv) > 3 else {}
    except Exception: GUIDE = {}
    summ = json.load(open(summ_path, encoding="utf-8"))
    zsumm = {}
    if len(sys.argv) > 6 and os.path.exists(sys.argv[6]):
        try: zsumm = json.load(open(sys.argv[6], encoding="utf-8"))
        except Exception: zsumm = {}
    ZEN.update({r["item"]: r for r in (zsumm.get("rows") or []) if isinstance(r, dict) and r.get("item")})
    world_paths = []
    wj, gfull = {}, {}
    if len(sys.argv) > 4 and os.path.exists(sys.argv[4]):
        # map, monster, quest and training pages first, so item pages can link to them
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        import worldpages
        notes = json.load(open(sys.argv[5], encoding="utf-8")) if len(sys.argv) > 5 and os.path.exists(sys.argv[5]) else {}
        gfull = json.load(open(sys.argv[3], encoding="utf-8")) if len(sys.argv) > 3 else {}
        wj = json.load(open(sys.argv[4], encoding="utf-8"))
        world_paths, qs, bs, ms = worldpages.build(wj, gfull, summ, notes, out, zsumm)
        WBUILT[0] = str(wj.get("built") or "")
        QSLUG.update(qs); BSLUG.update(bs); MSLUG.update(ms)
        MOBID.update({n: m["id"] for n, m in (wj.get("mobs") or {}).items() if m.get("id")})
        for p_, m_ in (wj.get("maps") or {}).items():
            for n_ in m_.get("npcs") or []: NPC_AT.setdefault(n_[0], []).append(p_)
        print(len(world_paths), "world pages")
    db = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "itemdb.json")))["items"]
    try: ABBR.update(json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "abbr.json"))))
    except Exception: pass
    try: NICK.update(json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "nick.json"))))
    except Exception: pass
    ids = {r[0]: r[1] for r in db}
    IDS.update(ids)
    # pages with no Free Market price only stay in Google when people found them there (Search Console, 28 days);
    # the rest stay on the site for visitors but are kept out of search, so Google judges the site by its real pages
    try: SEO_KEEP = set(json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "seo_keep.json")))["unpriced"])
    except Exception: SEO_KEEP = set()
    # thin priced pages (under 5 sales, nothing about drops, quests or crafting) stay out of search unless Google already
    # sends people to them; they stay on the site and in its links
    try: SEO_CLICKED = set(json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "seo_keep.json"))).get("clicked") or [])
    except Exception: SEO_CLICKED = set()
    thin = set()
    today = datetime.date.today().isoformat()
    pdate = {}
    sig = {}
    vendor = {r[0]: r[6] for r in db if len(r) > 6}
    dbrow = {}
    for r in db: dbrow.setdefault(r[0], r)
    KINDS = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "itemdb.json"))).get("kinds") or []
    rows = [r for r in (summ.get("rows") or []) if isinstance(r, dict) and r.get("item") in ids and (r.get("n") or 0) >= 5 and r.get("typ")]
    when = datetime.datetime.fromtimestamp((summ.get("at") or 0) / 1000, datetime.timezone.utc).strftime("%B %-d, %Y")
    bycat = {}
    for r in rows: bycat.setdefault(r.get("cat") or "Other", []).append(r)
    for c in bycat.values(): c.sort(key=lambda r: -(r.get("vol") or 0))
    made = []
    page_of = {r["item"]: slug(r["item"]) for r in rows}
    extra = [n for n, g in GUIDE.items() if n not in page_of and n in ids and (g.get("q") or g.get("c") or g.get("d") or g.get("g") or g.get("u"))]
    # an item page, once published, stays: people share its link and Google has it. When an item drops out of the
    # priced list it gets a quiet page with no price (a stale price is worse than none), kept out of search
    EVER_P = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "item_pages_ever.json")
    try: EVER = set(json.load(open(EVER_P))["slugs"])
    except Exception: EVER = set()
    if os.path.isdir(os.path.join(out, "item")):
        EVER |= {d for d in os.listdir(os.path.join(out, "item")) if os.path.exists(os.path.join(out, "item", d, "index.html"))}
    by_slug = {}
    for n in ids: by_slug.setdefault(slug(n), n)
    quiet = {by_slug[sl] for sl in EVER if sl in by_slug and by_slug[sl] not in page_of and by_slug[sl] not in extra}
    extra = extra + sorted(quiet)
    # sold one at a time and in bundles, and the scans can't tell which (the board's "mix"): the page says so and names no price
    mixed = {r["item"]: r for r in (summ.get("rows") or []) if isinstance(r, dict) and r.get("mix")}
    extra += sorted(n for n in mixed if n in ids and n not in page_of and n not in extra)
    for n in extra: page_of[n] = slug(n)
    for r in rows:
        name, s = r["item"], slug(r["item"])
        nm = shown(name); cat = CATS.get(r.get("cat"), r.get("cat") or "Item")
        rng = f"{meso(r['lo'])} to {meso(r['hi'])}" if r.get("hi", 0) > r.get("lo", 0) and meso(r["lo"]) != meso(r["hi"]) else meso(r["typ"])
        # equips lead with the price of the grade most copies sell at (usually Clean), not one number blending clean
        # and scrolled copies
        top = card_top(r)
        if top: rng = f"{meso(top[2])} to {meso(top[3])}" if meso(top[2]) != meso(top[3]) else meso(top[4])
        mv = (r.get("mv") or [None])[0] if (top or firm(r)) else None
        chg = f'<span class="chg {"up" if mv > 0 else "down"}">{"▲" if mv > 0 else "▼"} {abs(round(mv * 100))}% in 1 day</span>' if isinstance(mv, (int, float)) and abs(mv) >= 0.01 else ""
        conf = CONF.get(r.get("conf") or "", None) if (top or firm(r)) else None
        basis = "from asking prices; few sales seen yet" if r.get("kind") != "sale" else "from today's asking prices, above older sales" if asked(r) else "from sales players watched happen"
        icon = f"https://maplefm.gg/i/{ids[name]}.png"
        # equips: the busiest grade's own daily middle (dailyC); the all-copies daily mixes clean and scrolled copies,
        # so one +8 sale made Work Gloves read 22K for a day. No grade daily yet: no day table rather than a wrong one
        if r.get("equip"): daily = [d for d in (r.get("dailyC") or []) if d and d[1]][-7:]
        else: daily = [d for d in (r.get("daily") or []) if d and d[1]][-7:]
        dtab = ""
        if daily:
            dtop = max(d[1] for d in daily) or 1
            rv = list(reversed(daily))
            for k, d in enumerate(rv):
                prev = rv[k + 1][1] if k + 1 < len(rv) else None
                ch = ""
                if prev:
                    pc = round((d[1] - prev) / prev * 100)
                    if pc: ch = f'<span class="dc {"up" if pc > 0 else "down"}">{"▲" if pc > 0 else "▼"} {abs(pc)}%</span>'
                    else: ch = '<span class="dc">same</span>'
                lab = datetime.datetime.fromtimestamp(d[0] / 1000, datetime.timezone.utc).strftime('%a %b %-d')
                dtab += (f'<div class="dr{" today" if k == 0 else ""}"><span class="dd">{"Today" if k == 0 else lab}</span>'
                         f'<span class="track"><i style="width:{max(4, round(d[1] / dtop * 100))}%"></i></span><b class="mz" title="{full(d[1])} mesos">{meso(d[1])}</b>{ch}</div>')
        vp = vendor.get(name) or 0
        vp = vp if vp > 1 else 0
        nx = NX.get(name)
        rel = [x for x in bycat.get(r.get("cat") or "Other", []) if x["item"] != name][:8]
        rels = "".join(f'<a href="/item/{slug(x["item"])}/"><img src="https://maplefm.gg/i/{ids[x["item"]]}.png" onerror="this.onerror=null;this.src=&#39;https://maplestory.io/api/MCW/1/item/{ids[x["item"]]}/icon&#39;" alt="" width="22" height="22" loading="lazy">{html.escape(shown(x["item"]))} · <span class="mz">{meso(x["typ"])}</span></a>' for x in rel)
        # equipment and scrolls are searched for their price; materials, potions and cosmetics for what they are and where they drop
        price_first = bool(r.get("equip")) or "Scroll" in name
        fx = facts(name, GUIDE); al = aliases(name, r.get("baseName") or name)
        # scrolls: the game's own name ("Gloves Attack Scroll: Intermediate") is what many people search, so it goes
        # in the title when it fits with "MapleStory Classic", and always in the description
        tw = re.match(r"^.*Scroll: (Lesser|Intermediate|Greater)$", name)
        if tw and name not in al: al = [name] + al

        price_txt = (f"{top[0].lower().replace(' att', ' ATT').replace(' matt', ' MATT')} sells for {rng} mesos" if top else
                     (f"is listed at about {full(r['typ'])} mesos" + (f", most asks {rng}" if " to " in rng else "")) if asked(r) else
                     f"sells for about {full(r['typ'])} mesos" + (f", most sales {rng}" if " to " in rng else "")) if (top or firm(r)) else \
                    f"has been seen at {rng} mesos, too few sure sales for one price yet"
        l3 = r.get("last3")
        more_txt = (f" Last 3 sales: middle price {meso(l3)}." if l3 and firm(r) and not r.get("equip") else "")   # never on equipment: three copies with different stats say nothing
        if price_first or not fx:
            # the price answers the search; what's only on the page (the daily chart) is the reason to click
            hook = "See the daily price chart." if top or firm(r) else "See every listing on the live card."
            desc = (f"{nm} {price_txt} in MapleStory Classic.{more_txt} {hook} {seen_n(r, 'Free Market ')[1]}"
                    f"{', from asking prices' if asked(r) and not top else ''}, updated daily." + (f" Also called {', '.join(al[:2])}." if al else "") + eq_line(dbrow.get(name), KINDS))
            # the price itself in the title: a search for a price shows the answer, and the result that has it gets the click
            pt = f"{nm} price: {meso(top[4] if top else r['typ'])}" if (top or (r.get('typ') and firm(r))) else f"{nm} price"
            title = fit_title(pt, "MapleStory Classic", "Club FM") if not nx else fit_title(pt, "Cash Shop · MapleStory Classic", "Club FM")
            if "MapleStory Classic" not in title: title = fit_title(f"{nm} price", "MapleStory Classic", "Club FM")
            if tw and not nx:
                tt = fit_title(f"{nm} ({tw.group(1)}) price: {meso(top[4] if top else r['typ'])}", "MapleStory Classic", "Club FM", cap=66)
                if "MapleStory Classic" in tt: title = tt
        else:
            desc = f"{nm} in MapleStory Classic: {'; '.join(fx)}. On the Free Market it {price_txt}, updated daily."
            pt = f"{nm} price: {meso(r['typ'])}" if r.get('typ') and (top or firm(r)) else f"{nm} price"
            title = fit_title(pt + ", drops & quests", "MapleStory Classic", "Club FM") if not nx else fit_title(f"{nm} Cash Shop and FM price", "MapleStory Classic", "Club FM")
            if "MapleStory Classic" not in title: title = fit_title(pt, "MapleStory Classic", "Club FM")
            if "MapleStory Classic" not in title: title = fit_title(f"{nm} price", "MapleStory Classic", "Club FM")
        # batch 1 (Nov 29 2026): one quotable sentence with the price, how many sales back it and the date under the
        # name, and a description that fits whole in a search result; measured against the other pages before batch 2.
        # batch 2 (Dec 13 2026): batch 1 held its search impressions (6 before, 6 after) while the other pages fell
        # (53 to 20), so the next seventh gets the same change
        b1 = in_batch(s, BATCHES)
        ansl = ""
        if b1:
            sn = r.get("salesN") or 0
            if top: a1 = f"{nm} ({gname(top[0].lower())}) sells for \ue000{rng}\ue001 on the Free Market."
            elif not sn: a1 = f"Sellers ask \ue000{rng}\ue001 for {nm} on the Free Market; no sales seen yet."
            elif r.get("kind") != "sale": a1 = f"Asking prices and the few sales seen for {nm} run \ue000{rng}\ue001 on the Free Market."
            else: a1 = f"{nm} sells for \ue000{rng}\ue001 on the Free Market."
            ansl = f'<p class="ans">{coins(html.escape(a1))} {seen_n(r)[1] + ("" if seen_n(r)[0] else ",") if sn else "Prices"} as of {D_TXT}.</p>'
            desc = fit_desc([words(a1).replace(" on the Free Market", " in the MapleStory Classic Free Market"),
                             f"{seen_n(r)[1]}, updated daily." if sn else "Updated daily.",
                             f"Also called {al[0]}." if al else "", "Daily price chart." if top or firm(r) else ""])
        # two worlds (Dec 4 2026): the price above is Windia's; say so, and give Zenith's typical when the board states one
        zs = zen_sentence(name) if ZEN else ""
        if ZEN:
            desc = desc.replace(" in MapleStory Classic.", " in MapleStory Classic Windia.", 1).replace(". On the Free Market it ", ". On the Windia Free Market it ", 1).replace(" in the MapleStory Classic Free Market.", " in the MapleStory Classic Windia Free Market.", 1)
            if zs:
                cut = desc.find(". ") + 1
                desc = (desc[:cut] + " " + zs + desc[cut:]) if cut > 0 else desc + " " + zs
            if b1: desc = fit_desc(re.split(r"(?<=\.) ", desc))
        # priced the new way (Dec 2 2026): Sells for, with List at and Good buy under beside it, like the card
        v2p = r.get("v2p") if not top and firm(r) and isinstance(r.get("v2p"), list) and len(r["v2p"]) in (2, 3) and all(r["v2p"]) else None
        lines = summary_lines(r, top, vp, daily, GUIDE.get(name))
        head = f"""<div class="hd"><img src="{icon}" onerror="this.onerror=null;this.src=&#39;https://maplestory.io/api/MCW/1/item/{ids[name]}/icon&#39;" alt="{html.escape(nm)}" width="56" height="56" loading="lazy"><div><h1>{html.escape(nm)} price</h1><p class="sub">MapleStory Classic · Windia · {html.escape(cat)}{(" · also called " + html.escape(", ".join(al))) if al else ""}</p></div></div>
{OTHER_WORLD}{ansl}<p class="big"><span id="rng" class="mz">{rng}</span>{chg}{f"<small>{html.escape(top[0])}</small>" if top else ""}</p>
<p class="note">{"Typical " + html.escape(top[0].lower().replace(' att', ' ATT').replace(' matt', ' MATT')) if top else ("Sells for" if v2p else "Typical") if firm(r) else "No sure typical yet, the range is what was seen"}{f' <span id="typ" class="mz">{full(top[4] if top else r["typ"])}</span>' if top or firm(r) else ''}{', from asking prices' if asked(r) and not top else ''}{f' · <span title="{html.escape(conf[1])}">{conf[0]}</span>' if conf else ''} · <a href="/how-it-works.html#grades">how prices work</a></p>
{f'<p class="note v2p">{"Sell to an NPC for" if len(v2p) == 3 else "List at"} <b id="la" class="mz">{meso(v2p[2] if len(v2p) == 3 else v2p[0])}</b> · Good buy under <b id="gb" class="mz">{meso(v2p[1])}</b></p>' if v2p else ''}
<ul class="sum">{"".join(f"<li>{coins(link_line(x, name, GUIDE.get(name)))}</li>" for x in lines)}</ul>
<p class="ctaw"><a class="cta" href="/#item={urllib.parse.quote(name)}">Open live card <span>→</span></a></p>
<div class="grid"><div><span>{"Typical, " + html.escape(top[0].lower().replace(' att', ' ATT').replace(' matt', ' MATT')) if top else "Sells for" if v2p else "Typical"}</span><b id="t2" class="mz">{meso(top[4] if top else r['typ']) if top or firm(r) else "not sure yet"}</b></div><div><span>{"Clean sales seen" if " clean " in " " + seen_n(r)[1].lower() else "Sales seen"}</span><b id="sn">{full(seen_n(r)[0])}</b></div><div><span>Listings seen</span><b id="ln">{full(r.get('n') or 0)}</b></div>
{f'<div><span>Cheapest ask now</span><b id="ba" class="mz">{meso(r["best"])}</b></div>' if r.get('best') else ''}{f'<div><span>NPC pays</span><b class="mz">{meso(vp)}</b></div>' if vp else ''}{f'<div><span>Cash Shop</span><b>{full(nx)} NX</b></div>' if nx else ''}</div>"""
        stk = "" if r.get("equip") else stack_html(r.get("stk"))
        days = f'<h2>Typical price by day</h2><div class="days">{dtab}</div>' if dtab and (top or firm(r)) else ''
        eqh = equip_html(dbrow.get(name), KINDS)
        guide = guide_html(name, GUIDE.get(name), page_of)
        faq = questions(nm, r, top, vp, GUIDE.get(name), rng)
        more = f'<h2>More {html.escape(cat)} prices</h2><div class="rel">{rels}</div>' if rels else ''
        # Item A (Nov 19 2026): price and its days on the left, how to get it in the middle, stats on the right
        cols = [_sec(head, "head", "Price") + (_sec(zen_html(name, nm), "", "Zenith") if ZEN else "") + _sec(stk, "", "Stacks") + _sec(days, "", "History"), _sec(guide, "", "How to get"), _sec(eqh, "", "Stats") + _sec(faq + more, "", "More")]
        body = '<div class="card wide">' + _lay("item", cols, tabs=True) + f"""<p class="note" id="upd">Updated {D_TXT}.</p></div>
<script>window.FM_ITEM={json.dumps(name)};</script><script src="/item/live.js?v=14" defer onerror="{OTHER_WORLD_ERR}"></script>"""
        ld = '<script type="application/ld+json">' + json.dumps({"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": "Club FM", "item": SITE + "/"},
            {"@type": "ListItem", "position": 2, "name": "Item prices", "item": SITE + "/items/"},
            {"@type": "ListItem", "position": 3, "name": nm, "item": f"{SITE}/item/{s}/"}]}) + "</script>"
        # the share card doubles as the page's picture for search results
        ld += '<script type="application/ld+json">' + json.dumps({"@context": "https://schema.org", "@type": "WebPage", "name": f"{nm} price", "url": f"{SITE}/item/{s}/",
            "description": desc, "dateModified": D_ISO, **({"alternateName": al} if al else {}), "isPartOf": {"@type": "WebSite", "name": "Club FM", "url": SITE + "/"},
            "primaryImageOfPage": {"@type": "ImageObject", "url": og_url(s, r), "width": 1200, "height": 630}, "image": [og_url(s, r), icon]}) + "</script>"
        ld += f'<meta name="thumbnail" content="{OG}{s}.png"><meta name="fm-date" content="{D_ISO}">' + card_jump(name)

        d = os.path.join(out, "item", s); os.makedirs(d, exist_ok=True)
        pp = os.path.join(d, "index.html")
        g0 = GUIDE.get(name) or {}
        if (r.get("salesN") or 0) < 5 and not (g0.get("d") or g0.get("q") or g0.get("c")) and s not in SEO_CLICKED and s not in SEO_KEEP: thin.add(s)
        pdate[s], txt = stamp(pp, page(title, desc, f"{SITE}/item/{s}/", body, ld, og_url(s, r), crumbs=[("Prices", "/"), ("All Items", "/items/"), (nm, "")], robots="noindex,follow" if s in thin else None), today)
        sig[s] = sigof(r, g0, s in thin)
        open(pp, "w", encoding="utf-8").write(txt)
        os.makedirs(os.path.join(out, "c", s), exist_ok=True)
        open(os.path.join(out, "c", s, "index.html"), "w", encoding="utf-8").write(short_page(s, name, title, desc, og_url(s, r)))
        made.append((s, nm, r))
    for name in extra:
        s = slug(name); nm = shown(name); g = GUIDE.get(name) or {}
        icon = f"https://maplefm.gg/i/{ids[name]}.png"
        qn = len(g.get("q") or [])
        desc = f"{nm} in MapleStory Classic: " + (f"needed for {qn} quest{'s' if qn != 1 else ''}, " if qn else "") + "where it drops, how to craft it and who sells it."
        ptitle = fit_title(f"{nm} quests, drops & crafting", "MapleStory Classic", "Club FM")
        if name in quiet and not g:
            desc = f"{nm} in MapleStory Classic: not enough recent Free Market sales for a price. Open the live card for current listings."
            ptitle = fit_title(nm, "MapleStory Classic", "Club FM")
        why = "Not enough recent Free Market sales for a price right now."
        if name in mixed:
            desc = fit_desc([f"{nm} in MapleStory Classic: no clear Free Market price.", "They are sold one at a time and in bundles, and most scans can't tell which."])
            if not g: ptitle = fit_title(nm, "MapleStory Classic", "Club FM")
        body = f"""<div class="card"><div class="hd"><img src="{icon}" onerror="this.onerror=null;this.src=&#39;https://maplestory.io/api/MCW/1/item/{ids[name]}/icon&#39;" alt="{html.escape(nm)}" width="56" height="56" loading="lazy"><div><h1>{html.escape(nm)}</h1><p class="sub">MapleStory Classic{" · quests, drops and crafting" if g else ""}</p></div></div>
<p class="note">{why}</p>
<p class="ctaw"><a class="cta" href="/#item={urllib.parse.quote(name)}">Open live card <span>→</span></a></p>
{equip_html(dbrow.get(name), KINDS)}
{guide_html(name, g, page_of)}</div>"""
        if name in mixed:
            # laid out like a priced page, so a Zenith player still gets Zenith's price (item/live.js puts it in the first part)
            cat = CATS.get(mixed[name].get("cat") or "Other", mixed[name].get("cat") or "Other"); vp = vendor.get(name) or 0
            head = f"""<div class="hd"><img src="{icon}" onerror="this.onerror=null;this.src=&#39;https://maplestory.io/api/MCW/1/item/{ids[name]}/icon&#39;" alt="{html.escape(nm)}" width="56" height="56" loading="lazy"><div><h1>{html.escape(nm)} price</h1><p class="sub">MapleStory Classic · Windia · {html.escape(cat)}</p></div></div>
{OTHER_WORLD}<p class="big">No clear price</p>
<p class="note">{MIXWHY.replace("No clear price. ", "")} <a href="/how-it-works.html#grades">How prices work</a></p>
<p class="ctaw"><a class="cta" href="/#item={urllib.parse.quote(name)}">Open live card <span>→</span></a></p>
<div class="grid"><div><span>Sales seen</span><b id="sn">{full(mixed[name].get("salesN") or 0)}</b></div>{f'<div><span>NPC pays</span><b class="mz">{meso(vp)}</b></div>' if vp > 1 else ''}</div>"""
            cols = [_sec(head, "head", "Price") + (_sec(zen_html(name, nm), "", "Zenith") if ZEN else ""), _sec(guide_html(name, g, page_of), "", "How to get"), _sec(equip_html(dbrow.get(name), KINDS), "", "Stats")]
            body = '<div class="card wide">' + _lay("item", cols, tabs=True) + f"""<p class="note" id="upd">Updated {D_TXT}.</p></div>
<script>window.FM_ITEM={json.dumps(name)};</script><script src="/item/live.js?v=14" defer onerror="{OTHER_WORLD_ERR}"></script>"""
        d = os.path.join(out, "item", s); os.makedirs(d, exist_ok=True)
        pp = os.path.join(d, "index.html")
        os.makedirs(os.path.join(out, "c", s), exist_ok=True)
        open(os.path.join(out, "c", s, "index.html"), "w", encoding="utf-8").write(short_page(s, name, ptitle, desc, ""))
        pdate[s], txt = stamp(pp, page(ptitle, desc, f"{SITE}/item/{s}/", body, f'<meta name="fm-date" content="{D_ISO}">' + card_jump(name), crumbs=[("Prices", "/"), ("All Items", "/items/"), (nm, "")], robots=None if s in SEO_KEEP or name in mixed else "noindex,follow"), today)
        sig[s] = sigof(None, g, s not in SEO_KEEP and name not in mixed)
        open(pp, "w", encoding="utf-8").write(txt)
        made.append((s, nm, None))
    # the index: a searchable list, every item by category, biggest markets first; plain links so search engines read it
    secs = ""
    order = sorted(bycat, key=lambda c: -sum(x.get("vol") or 0 for x in bycat[c]))
    chips = '<button type="button" class="cc on" data-c="" aria-pressed="true">All</button>' + "".join(f'<button type="button" class="cc" data-c="{html.escape(c)}" aria-pressed="false">{html.escape(CATS.get(c, c))}</button>' for c in order)
    for cat in order:
        li = ""
        for x in bycat[cat]:
            mv = (x.get("mv") or [None])[0]
            ch = f'<span class="mv {"up" if mv > 0 else "down"}">{"▲" if mv > 0 else "▼"}{abs(round(mv * 100))}%</span>' if isinstance(mv, (int, float)) and abs(mv) >= 0.01 else '<span class="mv"></span>'
            li += (f'<a class="it" href="/item/{slug(x["item"])}/" data-n="{html.escape(shown(x["item"]).lower())}" data-p="{int(x["typ"])}" data-v="{int(x.get("vol") or 0)}" data-m="{round(mv or 0, 3) if isinstance(mv, (int, float)) else 0}" data-k="{html.escape(x["item"])}">'
                   f'<img src="https://maplefm.gg/i/{ids[x["item"]]}.png" onerror="this.onerror=null;this.src=&#39;https://maplestory.io/api/MCW/1/item/{ids[x["item"]]}/icon&#39;" alt="{html.escape(shown(x["item"]))}" width="28" height="28" loading="lazy"><span class="nm">{html.escape(shown(x["item"]))}</span><b class="pr mz">{meso(x["typ"])}</b>{ch}</a>')
        secs += f'<section class="cat" data-c="{html.escape(cat)}"><h2>{html.escape(CATS.get(cat, cat))} <small>{len(bycat[cat])}</small></h2><div class="its">{li}</div><button type="button" class="more" hidden>Show all {len(bycat[cat])}</button></section>'
    idx = (f'<div class="card"><h1>MapleStory Classic item prices</h1><p class="sub"><span id="cnt">{len(rows)}</span> items priced from Windia Free Market sales players watched · <span id="upd">updated {when}</span> · <a href="/zenith/">Zenith prices</a></p>'
           f'<input id="q" type="search" placeholder="Find an item: work gloves, GFA 60, white label ring" data-ph="Find an item: work gloves, GFA 60, white label ring|Find an item: work gloves, GFA 60|Find an item" autocomplete="off" aria-label="Find an item">'
           f'<div class="bar"><div class="chips">{chips}</div><label class="srt">Sort <select id="sort"><option value="v">Most traded</option><option value="m">Biggest movers</option><option value="p">Highest price</option><option value="a">A to Z</option></select></label></div>'
           f'<p class="note" id="none" hidden>No priced item matches that. <a id="board" href="/">Search the live board</a> for listings.</p>{secs}</div>'
           '<script src="/items/index.js?v=3" defer></script>')
    # one page per category, so "maplestory classic scroll prices" has a page that is about exactly that
    HUB = {"Scrolls": ("scrolls", "scroll prices", "Every scroll players trade, 10% to 100%, with today's typical price and how many sales back it up."),
           "Equips": ("equipment", "equipment prices", "Hats, tops, gloves, earrings, capes and shoes: what clean and scrolled gear sells for."),
           "Weapons": ("weapons", "weapon prices", "Swords, claws, bows, wands and every other weapon, priced from sales players watched."),
           "Cash": ("cash-shop", "NX item prices", "NX cosmetics and Cash Shop items sold for mesos on the Free Market."),
           "Etc": ("etc", "etc item and ore prices", "Monster drops, ores and crafting materials: what they sell for and where they drop."),
           "Use": ("potions", "potion and use item prices", "Potions, food and other use items, next to their NPC prices."),
           "Stars": ("throwing-stars", "throwing star prices", "Throwing stars for thieves, from Subis to Ilbis.")}
    hubs = []
    MOVED = {"Stars": ("/items/stars/", "Throwing stars and arrows")}   # categories with their own hand-built page
    for cat, (hs, what, intro) in HUB.items():
        lst = bycat.get(cat) or []
        if cat in MOVED:
            # the old price hub moved: keep the address working for links and Google, and send people to the new page
            to, name = MOVED[cat]; d = os.path.join(out, "items", hs); os.makedirs(d, exist_ok=True)
            body = (f'<div class="card"><h1>{html.escape(name)}</h1><p>This page moved to <a href="{to}">{html.escape(name)}</a>: every star and arrow '
                    'with attack, set size, the NPC that sells it and today\'s Free Market price.</p></div>')
            text = page(f"{name} · Club FM", f"{name} in MapleStory Classic moved to a new page.", SITE + to, body, robots="noindex, follow",
                        crumbs=[("Prices", "/"), ("All Items", "/items/"), (name, to)])
            text = text.replace("<head>", f'<head><meta http-equiv="refresh" content="0; url={to}">', 1)
            open(os.path.join(d, "index.html"), "w", encoding="utf-8").write(text)
            continue
        if len(lst) < 5: continue
        trs = ""
        for x in lst:
            mv = (x.get("mv") or [None])[0]
            ch = (f'<span class="chg {"up" if mv > 0 else "down"}">{"▲" if mv > 0 else "▼"} {abs(round(mv * 100))}%</span>' if isinstance(mv, (int, float)) and abs(mv) >= 0.01 else "")
            trs += (f'<tr><td><a href="/item/{slug(x["item"])}/"><img src="https://maplefm.gg/i/{ids[x["item"]]}.png" onerror="this.onerror=null;this.src=&#39;https://maplestory.io/api/MCW/1/item/{ids[x["item"]]}/icon&#39;" alt="{html.escape(shown(x["item"]))}" width="24" height="24" loading="lazy"> {html.escape(shown(x["item"]))}</a></td>'
                    f'<td class="n"><span class="mz">{meso(x["typ"])}</span> {ch}</td><td class="n">{full(x.get("salesN") or 0)}</td></tr>')
        others = " · ".join(f'<a href="/items/{v[0]}/">{html.escape(v[1][0].upper() + v[1][1:])}</a>' for k, v in HUB.items() if k != cat and k not in MOVED and len(bycat.get(k) or []) >= 5)
        others += "".join(f' · <a href="{to}">{html.escape(name)}</a>' for to, name in MOVED.values())
        body = (f'<div class="card"><h1>MapleStory Classic {html.escape(what)}</h1><p class="sub">{len(lst)} items · Windia · updated {when} · <a href="/zenith/">Zenith prices</a></p><p>{html.escape(intro)} '
                f'Typical prices from watched Free Market sales, most traded first.</p>'
                f'<table class="rows"><tr><th>Item</th><th>Typical <span class="coin" role="img" aria-label="mesos"></span></th><th>Sales seen</th></tr>{trs}</table>'
                f'<p class="note" style="margin-top:14px">More prices: {others} · <a href="/items/">All items</a> · <a href="/">Live board</a></p></div>')
        d = os.path.join(out, "items", hs); os.makedirs(d, exist_ok=True)
        title = f"MapleStory Classic {what} · Club FM"
        desc = f"{what[0].upper() + what[1:]} in MapleStory Classic, updated {when}: {len(lst)} items with the typical Free Market price from real sales. " + intro
        ld = '<script type="application/ld+json">' + json.dumps({"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
            {"@type": "ListItem", "position": 1, "name": "Club FM", "item": SITE + "/"}, {"@type": "ListItem", "position": 2, "name": "Item prices", "item": SITE + "/items/"},
            {"@type": "ListItem", "position": 3, "name": what[0].upper() + what[1:], "item": f"{SITE}/items/{hs}/"}]}) + "</script>"
        open(os.path.join(d, "index.html"), "w", encoding="utf-8").write(page(title, desc, f"{SITE}/items/{hs}/", body, ld, crumbs=[("Prices", "/"), ("All Items", "/items/"), (what[0].upper() + what[1:], "")]))
        hubs.append((hs, what))
    # one page per world (Dec 4 2026): /windia/ and /zenith/
    zwhen = datetime.datetime.fromtimestamp((zsumm.get("at") or 0) / 1000, datetime.timezone.utc).strftime("%B %-d, %Y") if zsumm else when
    world_hubs = [world_hub(out, "Windia", summ, ids, page_of, when, hubs)] + ([world_hub(out, "Zenith", zsumm, ids, page_of, zwhen, hubs)] if zsumm else [])
    # guides and items-by-class pages, from the same summary (tools/guidepages.py)
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    import guidepages
    guide_paths = guidepages.build(out, rows, ids, dbrow, KINDS, GUIDE, vendor, when,
                                   {"page": page, "slug": slug, "shown": shown, "meso": meso, "full": full, "SITE": SITE, "BSLUG": BSLUG})
    print(len(guide_paths), "guide and class pages")
    hublinks = '<p class="note" style="margin:6px 0 10px">By category: ' + " · ".join(f'<a href="/items/{h}/">{html.escape(w[0].upper() + w[1:])}</a>' for h, w in hubs) + "".join(f' · <a href="{to}">{html.escape(name)}</a>' for to, name in MOVED.values()) + (' · <a href="/items/class/">By class</a> · <a href="/guides/">Guides</a>' if guide_paths else "") + "</p>"
    idx = idx.replace('<input id="q"', hublinks + '<input id="q"', 1)
    os.makedirs(os.path.join(out, "items"), exist_ok=True)
    open(os.path.join(out, "items", "index.html"), "w", encoding="utf-8").write(page("MapleStory Classic item prices · Club FM", f"Free Market prices for {len(made)} MapleStory Classic items, from sales players watched happen.", SITE + "/items/", idx, crumbs=[("Prices", "/"), ("All Items", "/items/")]))
    # remove pages for items that dropped out, so stale prices don't linger in search
    keep = {s for s, _, _ in made}
    root = os.path.join(out, "item")
    for s in os.listdir(root):
        if s not in keep and s not in ("live.js", "item.css") and os.path.isdir(os.path.join(root, s)):
            p = os.path.join(root, s, "index.html")
            if os.path.exists(p): os.remove(p)
            try: os.rmdir(os.path.join(root, s))
            except OSError: pass
    json.dump({"note": "every item page slug that has ever been published; these pages are never removed, so links and Google never hit a 404",
               "slugs": sorted(EVER | keep)}, open(EVER_P, "w"), indent=0)
    croot = os.path.join(out, "c")
    for s in os.listdir(croot) if os.path.isdir(croot) else []:
        if s not in keep and os.path.isdir(os.path.join(croot, s)):
            p = os.path.join(croot, s, "index.html")
            if os.path.exists(p): os.remove(p)
            try: os.rmdir(os.path.join(croot, s))
            except OSError: pass
    open(os.path.join(out, "item", "item.css"), "w").write(CSS + "\n")
    urls = [f"{SITE}/", f"{SITE}/items/", f"{SITE}/contribute.html", f"{SITE}/ranks/", f"{SITE}/report.html", f"{SITE}/shortcuts.html", f"{SITE}/bot/", f"{SITE}/quests.html", f"{SITE}/map.html", f"{SITE}/market.html", f"{SITE}/shop.html", f"{SITE}/recap/", f"{SITE}/streamers.html", f"{SITE}/how-it-works.html", f"{SITE}/help/", f"{SITE}/terms.html", f"{SITE}/scan/help.html", f"{SITE}/quests/route/", f"{SITE}/scan/", f"{SITE}/builds/", f"{SITE}/items/stars/"] + [f"{SITE}/builds/{g}/" for g in sorted(d for d in os.listdir(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "builds")) if os.path.exists(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "builds", d, "index.html")) and os.path.exists(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "builds", d + ".json")))] + [SITE + p for p in world_hubs] + [f"{SITE}/items/{h}/" for h, _ in hubs] + [SITE + p for p in guide_paths] + [f"{SITE}/item/{s}/" for s, _, r in made if (r is not None and s not in thin) or (r is None and (s in SEO_KEEP or s in {slug(n) for n in mixed}))] + [SITE + p for p in world_paths]
    # lastmod only moves when a page's content does: item prices daily, world pages when the game data changed
    wbuilt = (WBUILT[0] or today)[:10]
    world = {SITE + p for p in world_paths}
    # an item page changes when a new day of prices lands for it: give Google that day, not today, so lastmod stays
    # trustworthy and Google spends its crawls on the pages that really moved
    # the date each page last really changed (stamp), the same one the page itself shows
    # a page's sitemap date moves only when what it says really moved (sigof, same_page): a typical price more than 5% away, a
    # different size of sales record, new drop, quest or crafting facts, or going in or out of search. Day-to-day
    # wobble keeps the old date, so Bing and Google re-read the pages that changed instead of all of them daily
    LM_P = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "lastmod.json")
    try: LM = json.load(open(LM_P))["pages"]
    except Exception: LM = {}
    for s, _, _ in made:
        o = LM.get(s)
        LM[s] = o if o and same_page(sig.get(s), o[0]) else [sig.get(s), pdate.get(s, today) if not o else today]
    WHAT = "answer sentence with sales count and date under the name; description cut to 155 characters on sentence ends"
    json.dump({"note": "item page change batches, for measuring each against the pages outside it",
               "b1": {"from": "2026-11-29", "what": WHAT, "slugs": sorted(x for x, _, r in made if r is not None and batch_of(x) == 1)},
               "b2": {"from": "2026-12-13", "what": WHAT, "slugs": sorted(x for x, _, r in made if r is not None and batch_of(x) == 2)}},
              open(LM_P.replace("lastmod.json", "seo_batches.json"), "w"), indent=0)
    json.dump({"note": "per item page: [what the page says, in short; the day that last changed]. Sitemap lastmod comes from here.",
               "pages": {s: LM[s] for s in sorted(LM) if s in keep}}, open(LM_P, "w"), indent=0)
    imod = {f"{SITE}/item/{s}/": LM[s][1] for s, _, _ in made}
    # every other page in the sitemap (hubs, guides, builds, info pages): its date moves when its file's text does,
    # leaving out the dates and times printed on it. The home page is the live board, so it is always today
    try: PM = json.load(open(LM_P.replace("lastmod.json", "lastmod_pages.json")))["pages"]
    except Exception: PM = {}
    for u in urls:
        if u in imod or u in world or u == SITE + "/": continue
        rel = u[len(SITE) + 1:]
        fp = os.path.join(out, rel + "index.html" if rel.endswith("/") or not rel else rel)
        try: txt = open(fp, encoding="utf-8").read()
        except Exception: continue
        txt = re.sub(r"\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?|(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* \d{1,2},? \d{4}|\?v=[\w.]+", "", txt)
        h = hashlib.md5(txt.encode()).hexdigest()[:12]
        o = PM.get(u)
        PM[u] = o if o and o[0] == h else [h, today]
        imod[u] = PM[u][1]
    json.dump({"note": "sitemap pages other than item and world pages: [hash of the text without dates, the day it last changed]",
               "pages": {u: PM[u] for u in sorted(PM) if u in urls}}, open(LM_P.replace("lastmod.json", "lastmod_pages.json"), "w"), indent=0)
    open(os.path.join(out, "sitemap.xml"), "w").write('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
                                                    "".join(f"<url><loc>{u}</loc><lastmod>{wbuilt if u in world else imod.get(u, today)}</lastmod></url>\n" for u in urls) + "</urlset>\n")
    # the home page is a script-built board; give search engines plain links to the most traded items
    top = sorted(rows, key=lambda r: -(r.get("vol") or 0))[:40]
    links = "".join(f'<a href="/item/{slug(x["item"])}/"><img src="https://maplefm.gg/i/{ids[x["item"]]}.png" onerror="this.onerror=null;this.src=&#39;https://maplestory.io/api/MCW/1/item/{ids[x["item"]]}/icon&#39;" alt="" width="18" height="18" loading="lazy">{html.escape(shown(x["item"]))}</a>' for x in top)
    ip = os.path.join(out, "index.html")
    if os.path.exists(ip):
        h = open(ip, encoding="utf-8").read()
        # each world's market page from the front page, the site's strongest page (Dec 5 2026)
        block = (f'<!--toplinks--><nav class="toplinks" aria-label="Most traded items"><h2>Most mesos traded recently</h2>{links}<a href="/items/">All item prices →</a>'
                 '<a href="/windia/">Windia market prices →</a><a href="/zenith/">Zenith market prices →</a></nav><!--/toplinks-->')
        h2 = re.sub(r"<!--toplinks-->.*?<!--/toplinks-->", lambda m: block, h, flags=re.S)
        h2 = noicon(h2)
        if h2 != h: open(ip, "w", encoding="utf-8").write(h2)
    print(len(made), "item pages")
    # the site search (assets/sitesearch.js) reads one small index of every page built above
    try:
        import sitesearch
        sitesearch.build(out, wj, gfull, summ.get("rows") or [], {n: s for n, s in page_of.items() if s in keep}, QSLUG, BSLUG, MSLUG, firm, KINDS, dbrow, list(ZEN.values()))
    except Exception as e:
        print("site search index not built:", e)


if __name__ == "__main__":
    main()
