"""Static pages for every map, monster and quest in MapleStory Classic World, plus training guides by level and class,
so searches like "sleepy dungeon hidden portal", "zombie mushroom drops" or "where to train level 30 maplestory classic"
land on Club FM. Built from the same daily data the live pages use:

  python tools/worldpages.py WORLD.json ITEMGUIDE.json SUMMARY.json TRAINING_NOTES.json OUT_DIR [ZENITH_SUMMARY.json]

Writes OUT_DIR/map/<slug>/, monster/<slug>/, quest/<slug>/, training/<slug>/ and the hubs maps/, monsters/, quests/,
training/. Returns (from build()) the list of page paths for the sitemap. Plain HTML: the facts are in the page, no script needed.
"""
import html, json, math, os, re, sys, datetime, shutil, urllib.parse
from zoneinfo import ZoneInfo
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from nav import nav_html as NAV, foot_html as FOOT, THEME_JS, LETTERS
import itempages

SITE = "https://maplefm.gg"
LIVE = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/"
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import mcwver
IO = mcwver.base()   # the newest Classic World game data on maplestory.io (MCW/1 until a new set appears)
E = html.escape

CSS = """.wn{display:flex;gap:10px;flex-wrap:wrap;font-weight:700;font-size:.90625rem}
.mmap{position:relative;display:block;max-width:100%;background:#0c1220;border-radius:10px;padding:6px;margin:12px 0;box-sizing:border-box}
.mmap .in{position:relative;margin:0 auto;max-width:100%}.mmap img{display:block;width:100%;height:100%;image-rendering:pixelated}
.mk{position:absolute;transform:translate(-50%,-50%);border-radius:50%;border:2px solid #fff;box-shadow:0 0 0 1px #0008}
.mk.p{width:10px;height:10px;background:#4fc3ff}.mk.h{width:11px;height:11px;border-radius:2px;background:#b45cff;transform:translate(-50%,-50%) rotate(45deg)}
.mk.d{width:10px;height:10px;border-radius:2px;background:#ffb547}.mk.n{width:8px;height:8px;background:#ffe14d;border-width:1.5px}.mk.s{width:6px;height:6px;background:#ff5d5d;border:0;opacity:.8}
.lg{display:flex;gap:12px;flex-wrap:wrap;font-size:.8125rem;color:var(--muted)}.lg i{display:inline-block;width:9px;height:9px;border-radius:50%;margin-right:4px;vertical-align:-1px}
.mobs{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:8px;margin:8px 0}
.mob{display:grid;grid-template-columns:56px minmax(0,1fr);gap:10px;align-items:center;background:var(--panel2);border:1px solid var(--line2);border-radius:10px;padding:6px 10px 6px 6px;text-decoration:none;color:var(--ink)}
.mob img{width:56px;height:56px;object-fit:contain;image-rendering:pixelated}.mob>span:only-child{grid-column:1/-1}.mob b{display:block}.mob small{color:var(--muted)}
.hid{background:#b45cff22;border-left:4px solid #b45cff;border-radius:10px;padding:8px 12px;margin:8px 0}
.tip{background:var(--panel2);border-left:4px solid var(--line);border-radius:10px;padding:8px 12px;margin:8px 0}
.pick{border:1px solid var(--line2);border-radius:16px;padding:12px 14px;margin:10px 0;background:var(--panel2)}.pick h3{display:flex;flex-wrap:wrap;align-items:center;gap:16px 10px;margin:0 0 4px;font-size:1rem}.pick h3 .navh{margin-left:0}
.toc{columns:2;column-gap:20px;padding-left:18px}@media (max-width:560px){.toc{columns:1}}.toc li{break-inside:avoid;margin:2px 0}
.sprite{width:96px;height:96px;object-fit:contain;image-rendering:pixelated;background:var(--panel2);border-radius:16px;padding:6px}
main .card .toplv a{text-decoration:none;display:grid;grid-template-columns:8.5rem minmax(0,1fr) auto;gap:2px 12px;align-items:center;min-height:44px;padding:8px 4px;border-top:1px solid var(--line);color:var(--ink)}main .card .toplv a:first-child{border-top:0}main .card .toplv a:hover b{color:var(--accent)}.toplv b{font-weight:700}.toplv span{color:var(--muted);font-size:.875rem;min-width:0}.toplv i{font-style:normal;color:var(--muted)}
/* wide screens: two columns, or the arrow sits far from its words (same as map.html) */
@media (min-width:900px){.toplv{display:grid;grid-template-columns:1fr 1fr;gap:0 36px}main .card .toplv a:nth-child(2){border-top:0}}
@media (max-width:560px){main .card .toplv a{grid-template-columns:minmax(0,1fr) auto}.toplv span{grid-column:1;grid-row:2}.toplv i{grid-column:2;grid-row:1/3}}
.mk.you{width:14px;height:14px;background:#2ee08a;border:3px solid #fff;box-shadow:0 0 0 2px #0a5}
a.lv{font-size:.75rem;font-weight:800;text-decoration:none;background:var(--panel2);border:1px solid var(--line2);border-radius:999px;padding:1px 7px;margin-left:4px;vertical-align:1px}
.cta{display:block;margin:18px 0 0;padding:12px 14px;border-radius:16px;background:var(--panel2);border:1px solid var(--line2);color:var(--ink)}.cta a{font-weight:800}
.need{border-top:1px solid var(--line2);padding:8px 0}.need:first-of-type{border-top:0}
.nl{display:flex;align-items:center;gap:6px;flex-wrap:wrap}.nl .n{margin-left:auto;font-weight:800;white-space:nowrap}.nl .n small{font-weight:600;color:var(--muted)}
/* an item in a table or a list: the picture beside its name, also when the name takes two lines */
.il{display:inline-flex;align-items:center;vertical-align:middle;max-width:calc(100% - 18px)}.il .gi{flex:none}td .il{margin:1px 0;max-width:none}
.srcs{font-size:.8125rem;color:var(--muted);margin:3px 0 0 30px}.srcs img{width:24px;height:24px;object-fit:contain;vertical-align:middle}
.crt{font-size:.8125rem;color:var(--muted);margin:2px 0 0 30px}.crt b{color:var(--ink)}
.tk{margin:4px 0 0 18px;padding-left:10px;border-left:2px dashed var(--line2)}
.tk .nl{font-size:.90625rem}
.basebox{background:var(--panel2);border:1px solid var(--line2);border-radius:10px;padding:10px 12px;margin:10px 0}.basebox b{display:block;margin-bottom:4px}
.basebox span{display:inline-flex;align-items:center;margin:2px 10px 2px 0;font-weight:700}
.ms{width:40px;height:40px;object-fit:contain;image-rendering:pixelated;vertical-align:middle;margin-right:6px}
.npcpic{width:44px;height:44px;object-fit:contain;image-rendering:pixelated;vertical-align:middle;margin-right:8px;background:var(--panel2);border-radius:10px}
.nextbar{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0 0}.nextbar a{background:var(--fill);color:var(--on-fill);text-decoration:none;font-weight:800;padding:9px 14px;border-radius:999px}.nextbar a.alt{background:var(--panel2);color:var(--accent);border:1px solid var(--line2)}
/* Nav here: a real button to the route finder, next to every map a player has to get to */
.navh{display:inline-flex;align-items:center;gap:5px;margin-left:6px;padding:3px 11px 3px 9px;border-radius:999px;background:var(--fill);color:var(--on-fill)!important;font-size:.75rem;font-weight:800;line-height:1.3;text-decoration:none!important;white-space:nowrap;vertical-align:1px;box-shadow:0 1px 3px rgba(40,20,90,.25)}
.navh::before{content:"";width:0;height:0;border-left:7px solid #fff;border-top:4px solid transparent;border-bottom:4px solid transparent}

.navh.big{font-size:.90625rem;padding:6px 15px 6px 13px;margin:0 6px 0 0}
td .navh{font-size:.75rem;padding:2px 8px 2px 6px;margin-left:2px;box-shadow:none}
/* tiles for the quest and training hubs (the owner OK'd the mockup Dec 1 2026): bigger tap targets than a link list */
.tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:10px;margin:8px 0 18px;padding:0;list-style:none}
.tile{display:flex;flex-direction:column;gap:3px;padding:12px 14px;border:1px solid var(--line2);border-radius:16px;background:var(--panel);text-decoration:none;color:var(--ink);min-width:0}
.tile:hover,.tile:focus-visible{border-color:var(--accent);background:var(--panel2)}
.tile b{font:800 .90625rem/1.25 Inter,system-ui,sans-serif;overflow-wrap:anywhere}
.tile small{font:600 .75rem/1.35 Inter,system-ui,sans-serif;color:var(--muted)}
.tile .lvb{align-self:flex-start;font:800 .75rem Inter,system-ui,sans-serif;padding:2px 8px;border-radius:999px;background:var(--soft);color:var(--accent-ink)}
.tile.ended .lvb{background:var(--panel2);color:var(--muted)}
.qf{margin:10px 0 6px}.qf .fmq{margin:0 0 10px}
.qf input{width:100%;box-sizing:border-box;font:600 .90625rem Inter,system-ui,sans-serif;padding:11px 14px;border-radius:10px;border:1px solid var(--line2);margin:0;background:var(--panel);color:var(--ink)}
.qf input:focus{border-color:var(--accent)}
.chips{display:flex;flex-wrap:wrap;gap:8px}
@media (max-width:760px){.chips{flex-wrap:nowrap;overflow-x:auto;scrollbar-width:none}.chips button{flex:none}.chips::-webkit-scrollbar{display:none}}
.chips button{font:700 .8125rem Inter,system-ui,sans-serif;padding:7px 12px;border-radius:999px;border:1px solid var(--line2);background:var(--panel);color:var(--ink);cursor:pointer;min-height:36px}
.chips button[aria-pressed="true"]{background:var(--fill);color:var(--on-fill);border-color:var(--fill)}
.qnone{color:var(--muted);font-weight:600}
@media (max-width:560px){.tiles{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.tile{padding:10px 11px}.tile b{font-size:.90625rem}}
@media (max-width:360px){.tiles{grid-template-columns:1fr}}
@media (max-width:380px){main table.rows td,main table.rows th{padding-left:3px;padding-right:3px;font-size:.8125rem}main table.rows .gi{width:22px;height:22px;object-fit:contain}main table.rows .il{min-width:0}main table.rows td a:not(.lv):not(.navh){font-size:.78125rem}}
@media (max-width:345px){main table.rows td,main table.rows th{padding-left:1px;padding-right:2px}main table.rows .gi{width:18px;height:18px;margin-right:3px}}
.tiles.sm{grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:8px}.tiles.sm .tile{padding:9px 12px;border-radius:10px}
@media (max-width:560px){.tiles.sm{grid-template-columns:repeat(2,minmax(0,1fr))}}
.tile[hidden],.qarea[hidden]{display:none}
/* all maps: one row a map, its level at the right edge, a tap anywhere opens it */
.mlist{columns:4;column-gap:24px;margin:6px 0 18px}.mlist>*{display:flex;align-items:center;justify-content:space-between;gap:10px;min-height:38px;padding:4px 6px;border-bottom:1px solid var(--line);text-decoration:none;color:var(--ink);break-inside:avoid;box-sizing:border-box}
.mlist b{font:700 .90625rem/1.25 Inter,system-ui,sans-serif}.mlist small{flex:none;font-weight:600;color:var(--muted)}.mlist a:hover,.mlist a:focus-visible{background:var(--soft)}.mlist [hidden]{display:none}
.mfind{display:flex;gap:10px;align-items:center;margin:12px 0}.mfind a{white-space:nowrap;flex:none}.mfind .fmq{flex:1 1 auto;max-width:420px}.mfind input{box-sizing:border-box;width:100%;min-width:0;font:600 1rem Inter,system-ui,sans-serif;padding:9px 12px;border:1px solid var(--field,var(--line2));border-radius:10px;background:var(--panel);color:var(--ink)}
@media (max-width:1200px){.mlist{columns:3}}@media (max-width:900px){.mlist{columns:2}}@media (max-width:640px){.mlist{columns:1}}

/* rows as buttons (design D, Dec 3 2026): the whole row opens what it names, other buttons in the row still work */
table.rows tr{position:relative}
table.rows.one td:first-child{white-space:nowrap}
table.exits .where{display:none}
@media (max-width:760px){main li.tm{margin-bottom:8px}main li.tm>small{display:block;line-height:1.45}main li.tm>small>span{display:none}}
table.rows .spn{white-space:nowrap;font-weight:600;color:var(--muted,#6b6280);margin-left:3px}
@media (max-width:560px),(min-width:760px) and (max-width:1060px){table.exits th:nth-child(3),table.exits td:nth-child(3){display:none}table.exits .where{display:block;font-weight:400;color:var(--muted,#6b6280);margin-top:1px}}
.qtag{font-size:.75rem;font-weight:700;color:var(--muted,#6b6280);background:var(--panel2,#f3ecff);border:1px solid var(--line2,#e3d6f7);border-radius:999px;padding:0 6px;margin-left:4px;vertical-align:1px}
@media (max-width:560px){main table.rows td,main table.rows th{padding-left:5px;padding-right:5px}table.rows a.lv{font-size:0;width:8px;height:8px;padding:8px;margin:-8px -8px -8px -4px;border:0;border-radius:50%;background:var(--up,#1f9d55);background-clip:content-box;display:inline-block;vertical-align:middle;box-sizing:content-box}table.rows a.lv::after{content:"";position:absolute;inset:-10px 0}table.rows td:has(>a.lv)>.il{max-width:calc(100% - 24px)}}
table.rows td:first-child a:not(.lv){color:var(--ink,#22183d);text-decoration:none;font-weight:700;background:none;border:0;padding:0}
table.rows td:first-child a:not(.lv)::after{content:"";position:absolute;inset:0}
/* Safari before its spring 2026 repair ignores position:relative on a table row, so the tap area above covered the whole screen and
   any tap opened the last row's link (SA-76, Dec 22 2026). For Safari's engine only (the one that knows -webkit-hyphens) the first
   cell holds the area, and it is as wide as the box around the table. Without container units only the first cell is the button.
   fitline.js takes the area away while it measures names. Test: tests/row-taps.cjs */
@supports (-webkit-hyphens:none){table.rows tr{position:static}table.rows td:first-child{position:relative}table.rows.fitting td:first-child a::after{display:none}}
@supports (-webkit-hyphens:none) and (width:1cqw){:has(>table.rows){container-type:inline-size}table.rows td:first-child a:not(.lv)::after{right:auto;width:100cqw}}
table.rows tr:has(td:first-child a:not(.lv)){cursor:pointer}
table.rows tr:has(td:first-child a:not(.lv)):hover td{background:var(--panel2,#f7f2ff)}
table.rows tr:has(td:first-child a:not(.lv)) td:first-child{box-shadow:inset 3px 0 0 transparent}
table.rows tr:has(td:first-child a:not(.lv)):hover td:first-child{box-shadow:inset 3px 0 0 var(--accent,#6d3fd1)}
table.rows .lv,table.rows .navh,table.rows td:not(:first-child) a{position:relative;z-index:1}
ul.rows{list-style:none;padding:0;margin:6px 0;display:flex;flex-direction:column;gap:6px}
ul.rows li{position:relative;background:var(--panel2,#f7f2ff);border:1px solid var(--line2,#e3d6f7);border-radius:10px;padding:9px 12px}
ul.rows li:hover{border-color:var(--accent,#6d3fd1)}
ul.rows li>a:first-child{color:var(--ink,#22183d);text-decoration:none;font-weight:700;background:none;border:0;padding:0}
ul.rows li>a:first-child::after{content:"";position:absolute;inset:0;border-radius:10px}
h2 small{font:600 .8125rem Inter,system-ui,sans-serif;color:var(--muted,#6c6188);margin-left:6px}
.backrow{margin:4px 0 10px}
.backchip{display:inline-flex;align-items:center;gap:6px;padding:6px 14px 6px 11px;border-radius:999px;background:var(--panel2,#efe6ff);border:1px solid var(--line2,#e3d6f7);color:var(--accent,#4a23a3);font:800 .90625rem Inter,system-ui,sans-serif;text-decoration:none}
.backchip::before{content:"";width:7px;height:7px;border-left:2.5px solid currentColor;border-bottom:2.5px solid currentColor;transform:rotate(45deg);margin-right:1px}
.backchip:hover{border-color:var(--accent,#6d3fd1)}

.backrow{display:flex;align-items:center;gap:8px;min-width:0}
.relrow{display:flex;gap:8px;flex:1;min-width:0;overflow-x:auto;scrollbar-width:none;-webkit-overflow-scrolling:touch;overscroll-behavior-x:contain;padding:2px 0}
.relrow::-webkit-scrollbar{display:none}
.backchip,.relchip{flex:none}
.relchip{display:inline-flex;align-items:center;gap:6px;padding:4px 12px 4px 6px;border-radius:999px;background:var(--panel,#fff);border:1px solid var(--line2,#e3d6f7);color:var(--ink,#22183d);font:700 .8125rem Inter,system-ui,sans-serif;text-decoration:none;white-space:nowrap}
.relchip img{width:26px;height:26px;object-fit:contain}
.relchip small{font-weight:600;color:var(--muted,#6c6188)}
.relchip:hover{border-color:var(--accent,#6d3fd1)}
@media (max-width:640px){.relchip{font-size:.8125rem;padding:3px 10px 3px 4px}.relchip img{width:22px;height:22px}.backchip .bk{display:none}.backchip{font-size:.8125rem;padding:5px 12px 5px 10px}}
"""

JOBNAME = {0: "Beginner", 1: "Warrior", 2: "Magician", 3: "Bowman", 4: "Thief", 5: "Pirate"}
CLASSES = ["Warrior", "Magician", "Bowman", "Thief"]
GEAR = {"Warrior": (3.5, lambda L: 8 + 0.2 * L), "Magician": (1.2, lambda L: 10 + 0.4 * L), "Bowman": (2.2, lambda L: 15 + 0.6 * L),
        "Thief": (2.2, lambda L: 25 + 1.3 * L), "Beginner": (1.0, lambda L: 6 + 0.2 * L)}


# Monsters real players meet that spawn on no map in the game files, with where they come from in Nexon's own notes
# (Dec 1 2026, site audit: Turkey and Moon Bunny had no page). Ultra Jr. Necki 1 is in the game files too,
# but no source shows players meeting it, so it gets no page.
# the find box on the list of all maps
MAPFIND = """<script>(function(){var q=document.getElementById("mq"),none=document.getElementById("mnone");function go(){var v=q.value.trim().toLowerCase(),all=0;
document.querySelectorAll(".mlist").forEach(function(l){var n=0;[].forEach.call(l.children,function(a){var ok=a.textContent.toLowerCase().indexOf(v)>-1;a.hidden=!ok;if(ok)n++});l.hidden=!n;l.previousElementSibling.hidden=!n;all+=n});none.hidden=all>0}
q.addEventListener("input",go);if(q.value)go()})()</script>"""
# the day a page in ONLY_WHERE last changed because of a game update, for its "Updated" line
WHERE_SINCE = {"Darkwood": "2026-12-09"}
ONLY_WHERE = {
    "Turkey": "The Escaped Thanksgiving Turkey event. Since the Nov 24 update Turkeys appear in towns every hour and leave after 3 minutes; "
              "players level 10 and up can beat them. They drop Pumpkin Pie, Roasted Turkey, Gravy, Turkey Leg and Cranberry Sauce for the "
              "event's reward exchange, which expire on January 6, 2027. Turkey Eggs no longer drop; eggs you have still work.",
    "Moon Bunny": "The Moon Bunny's Rice Cake party quest, added in the Nov 18 update. It gives no EXP. The party quest's rice cakes expire on January 6, 2027.",
    # Dec 9 2026 update (v3.0.0), Nexon's notes and the client
    "King Clang": "The King's Sandbar at Florina Beach, a map added in the Dec 9 update: go through Hot Sand and Scorching Sand. One King Clang "
                  "spawns there about every hour. It has two forms. The first has 13,410 HP, 100 weapon and magic defense and gives no EXP. The "
                  "second, the one on this page, has 53,640 HP and is the one that gives EXP and counts for the quest Defeat King Clang!. Under "
                  "80% HP it heals monsters for 700 every 30 seconds and calls 2 Lorangs and 3 Clangs every 15 seconds, up to 30. Its attack and "
                  "accuracy aren't known yet.",
    "Darkwood": "The boss of The Road Home, the Forgotten Hollow party quest added in the Dec 9 update, in The Abandoned House. The party "
                "quest is for level 41 and up in a party of 3 or 4, after the quest Light for the Road: talk to Moss Firefly in The Faded "
                "Threshold. The update raised its HP from 50,570 to 120,690.",
}

# what each field is called on a quest page, for the line that says where the sources disagree (Dec 1 2026: pages said
# "Sources disagree on: need, exp, get", the data's own field names)
FIELD_WORDS = {"need": "the items to bring", "kill": "the monsters to hunt", "exp": "the EXP reward", "meso": "the meso reward",
               "fame": "the fame reward", "get": "the item reward", "get2": "the item reward", "lv": "the level", "lv2": "the level",
               "pre": "the quest before it", "g": "who gives it", "gid": "who gives it", "end": "who finishes it",
               "jobs": "which jobs can do it", "steps": "the steps", "skill": "the skill reward"}


def upto(lo, hi):
    """10 to 15 and 15 to 21 both seem to hold level 15; the later page is the one for it, so this one is 10 to 14."""
    return f"{lo} to {hi if hi >= 100 else hi - 1}"


def _and(xs):
    return xs[0] if len(xs) == 1 else ", ".join(xs[:-1]) + " and " + xs[-1]


def disagree_txt(q):
    """Plain words for a quest whose game files and wiki disagree: what is left off until confirmed, what is shown
    from the game files."""
    off, shown = [], []
    rep = q.get("reported") or {}
    repf = [f for f in rep.get("fields") or [] if f in (q.get("unconfirmed") or [])]
    for f in [f for f in q.get("unconfirmed") or [] if f not in repf]:
        w = FIELD_WORDS.get(f, "one detail")
        v = q.get(f)
        (shown if v not in (None, 0, [], "", {}) else off).append(w)
    off, shown = list(dict.fromkeys(off)), [w for w in dict.fromkeys(shown) if w not in off]
    out = []
    if off: out.append(f"The game files and the MapleStory Classic Wiki don't agree on {_and(off)} yet, so {'it is' if len(off) == 1 else 'they are'} left off until confirmed.")
    if shown: out.append(f"{_and(shown)[:1].upper() + _and(shown)[1:]} {'is' if len(shown) == 1 else 'are'} shown from the game files; the wiki has {'a different one' if len(shown) == 1 else 'different ones'}.")
    if repf:
        words = _and(list(dict.fromkeys(FIELD_WORDS.get(f, "one detail") for f in repf)))
        out.append(f"{words[:1].upper() + words[1:]} {'is' if len(repf) == 1 else 'are'} as listed by {_and(list(rep.get('src') or ['a public site']))}. The game files list none, and it isn't confirmed in game yet.")
    return " ".join(out)


def slug(s):
    return re.sub(r"[^a-z0-9]+", "-", str(s).lower().replace("'", "")).strip("-") or "x"


def fmt(n): return f"{float(n or 0):,.0f}"


def _trim(s):
    return s.rstrip("0").rstrip(".") if "." in s else s


def mzs(n):
    """A meso amount on the page: the number with the in-game meso coin after it (.mz in nav.css)."""
    return f'<span class="mz">{meso(n)}</span>'


def mzf(n): return f'<span class="mz">{fmt(n)}</span>'


def meso(n):
    n = float(n or 0)
    if n >= 999.5e6: return _trim(f"{n / 1e9:.2f}") + "B"
    if n >= 999.5e3: return _trim(f"{n / 1e6:.1f}" if n >= 9.95e6 else f"{n / 1e6:.2f}") + "M"
    if n >= 1e4: return _trim(f"{n / 1e3:.0f}" if n >= 99.95e3 else f"{n / 1e3:.1f}") + "K"
    return f"{n:,.0f}" if n >= 10 or n == int(n) else _trim(f"{n:.2f}")


def quest_slugs(quests):
    """one stable address per quest: its name, with the id added when two quests share a name"""
    seen, out = {}, {}
    for q in quests: seen[slug(q["n"])] = seen.get(slug(q["n"]), 0) + 1
    for q in quests:
        s = slug(q["n"]); out[q["id"]] = s if seen[s] == 1 else f"{s}-{q['id']}"
    return out


OG = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/og/"


# Prices are built with Windia's numbers and assets/fmprice.js swaps in the visitor's world's. On a slow connection the
# page is drawn before that file arrives, so a visitor of another world doesn't see the built ones at all until it has run
# (the same guard as tools/itempages.py OTHER_WORLD)
OTHER_WORLD = """<style>.fm-ow [data-fmi],.fm-ow [data-fmtot],.fm-ow .fpnote{visibility:hidden}</style><script>(function(){try{var m=/[?&]w=([a-z]+)/i.exec(location.search);if((m?m[1]:localStorage.getItem("fm-world")||"").toLowerCase()==="zenith")document.documentElement.classList.add("fm-ow")}catch(e){}})()</script>"""
OTHER_WORLD_ERR = "var h=document.documentElement;if(h.classList.contains('fm-ow')){document.querySelectorAll('[data-fmi]').forEach(function(e){e.textContent='price didn’t load'});document.querySelectorAll('[data-fmtot],.fpnote').forEach(function(e){e.hidden=true});h.classList.remove('fm-ow')}"


# Monster, map, training and quest list pages carry both worlds' prices (Dec 22 2026): each part with a price is built
# twice, from one world's prices alone, Windia's on the page and Zenith's in a <template> beside it, and the visitor's
# world is put in before the page shows. Nothing more to download, and one world's numbers can never be added to or
# ranked with the other's. A page left open loads again when the world changes, the rule on every page.
WORLD_NOW = """<style>.fw>h2:first-child{margin-top:0}.fm-fw .fw{visibility:hidden}</style><script>(function(){function z(){try{var m=/[?&]w=([a-z]+)/i.exec(location.search);return(m?m[1]:localStorage.getItem("fm-world")||"").toLowerCase()==="zenith"}catch(e){return false}}var Z=z(),r=document.documentElement,again=function(){if(z()!==Z)location.reload()};if(Z)r.classList.add("fm-fw");window.fmBlocks=function(){if(!Z)return;document.querySelectorAll("template.fz").forEach(function(t){var b=t.parentNode;b.replaceChildren(t.content)});r.classList.remove("fm-fw")};addEventListener("storage",function(e){if(e.key==="fm-world")again()});addEventListener("pageshow",function(e){if(e.persisted)again()})})()</script>"""


# The day the wiki facts were last read, for the line at the foot of every page. The daily job keeps the last good facts
# when the wiki is down, so "refreshed daily" was untrue from Nov 30 2026 on. Empty (nothing is claimed) when unknown.
WIKI_NOTE = ""


def wiki_note(world):
    try: d = datetime.date.fromisoformat(str(world.get("wiki_built") or world.get("built"))[:10])
    except ValueError: return ""
    return f" Wiki facts as of {d.strftime('%B')} {d.day}, {d.year}."


def page(title, desc, path, crumbs, body, og=None, robots=None, related=""):
    canon = SITE + path
    ld = {"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": i + 1, "name": n, "item": SITE + u} for i, (n, u) in enumerate([("Club FM", "/")] + crumbs)]}
    # the trail starts at the section in the menu: Training › Maps › Sleepywood, Quests › Quest guides › ...
    root = ("Quests", "/quests.html") if path.startswith(("/quest", "/quests", "/crafting")) else ("Training", "/map.html")
    trail = ([root] if crumbs and crumbs[0][0] != root[0] else []) + crumbs
    # one back chip, not a trail of links (the owner picked design D on Dec 3 2026): it goes to the list this page sits in,
    # and assets/trail.js swaps it for the page you came from when you got here from another guide page
    up = trail[-2] if len(trail) > 1 else None
    craft = path.startswith("/crafting/")   # its professions are tabs on the page
    detail = path.count("/") == 3 and not craft
    one = 'data-fmi=' in body and 'data-fmworld=' not in body   # shows the visitor's world, unless the page keeps to one
    nav = f'<a class="backchip" href="{up[1]}" aria-label="Back to {E(up[0])}"><span class="bk">Back to </span>{E(up[0])}</a>' if up and detail else ''
    body = body.replace('.gif" alt="', '.gif" onerror="this.remove()" alt="')   # a monster with no picture on file: no broken frame
    return f"""<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>{E(title)}</title>{LETTERS}<meta name="description" content="{E(desc)}">{f'<meta name="robots" content="{robots}">' if robots else ""}<link rel="canonical" href="{canon}">
<meta property="og:title" content="{E(title)}"><meta property="og:description" content="{E(desc)}"><meta property="og:url" content="{canon}"><meta property="og:image" content="{og or SITE + "/og.png"}"><meta property="og:type" content="article"><meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.ico" sizes="48x48"><link rel="icon" type="image/png" sizes="192x192" href="/favicon-192.png"><link rel="apple-touch-icon" href="/apple-touch-icon.png">{THEME_JS}<link rel="stylesheet" href="/item/item.css?v=14"><link rel="stylesheet" href="/item/world.css?v=12"><link rel="stylesheet" href="/assets/nav.css?v=17"><link rel="stylesheet" href="/assets/pages.css?v=4">
<script type="application/ld+json">{json.dumps(ld)}</script>{f'<meta name="thumbnail" content="{og}">' if og else ''}</head><body><main>
{OTHER_WORLD if one else ''}{WORLD_NOW if 'class="fz"' in body else ''}{NAV(sub_row=not detail, active="qlevels" if path.startswith("/quests/") else "quests" if path.startswith("/quest") else "crafting" if path.startswith("/crafting") else "guides" if path.startswith("/training") else "monsters" if path.startswith(("/monster", "/monsters")) else "maps")}

{f'<nav class="backrow" aria-label="Back">{nav}' + (f'<div class="relrow scroll">{related}</div>' if related else '') + '</nav>' if nav else ''}<div class="card{' wide' if 'class="lay ' in body else ''}">{'' if craft or 'id="tgd"' in body else itempages.BRAND}{body}</div>{'<script>fmBlocks()</script>' if 'class="fz"' in body else ''}
<p class="foot">MapleStory Classic World facts from the game files and the <a href="https://mapleclassic.wiki/" rel="noopener">MapleStory Classic Wiki</a> (CC BY-NC-SA 4.0).{WIKI_NOTE}</p>
</main>{FOOT()}<script src="/assets/hit.js" defer></script><script src="/assets/trail.js?v=4" defer></script><script src="/assets/fitline.js?v=3" defer></script>{f'<script src="/assets/fmprice.js?v=5" defer{chr(32) + "onerror=" + chr(34) + OTHER_WORLD_ERR + chr(34) if one else ""}></script>' if 'data-fmi=' in body else ''}{'<script src="/assets/fmprice.js?v=5" defer></script><script src="/assets/craft.js?v=1" defer onerror="document.documentElement.classList.remove(' + chr(39) + 'cr-wait' + chr(39) + ')"></script>' if craft else ''}{'<script src="/assets/fmprice.js?v=5" defer></script><script src="/assets/train.js?v=1" defer onerror="document.documentElement.classList.remove(' + chr(39) + 'tg-wait' + chr(39) + ')"></script>' if 'id="tgd"' in body else ''}{'<script src="/assets/pagetabs.js?v=1" defer></script>' if 'data-tabs' in body else ''}{'<script src="/assets/mapnav.js?v=3" defer></script>' if path.startswith("/map/") else ''}</body></html>"""


# The crafting list is drawn by assets/craft.js. Until then the plain table under it isn't shown, so nothing jumps; it comes
# back by itself where the script can't run or doesn't arrive.
CRAFT_HEAD = """<link rel="stylesheet" href="/assets/craft.css?v=1"><style>.cr-wait #cr{visibility:hidden;max-height:100vh;overflow:hidden}</style><script>(function(){var r=document.documentElement;r.classList.add("cr-wait");setTimeout(function(){r.classList.remove("cr-wait")},6000)})()</script>"""


# The training page is drawn by assets/train.js, the same way: the plain list waits, and comes back if the script can't run.
TRAIN_HEAD = CRAFT_HEAD.replace("craft.css", "train.css").replace("#cr", "#tg").replace("cr-wait", "tg-wait")


def price_marks(r):
    """a price for a page that draws itself: [typical, sales seen, marks], 0 without one. Marks: 1 only asked for,
    2 equipment, 4 unscrolled copies, 8 our sources disagree, 16 a lead or a rough price"""
    if not r or not (r.get("typ") or 0) > 0: return 0
    rough = any(str(f).startswith("Rough price") for f in r.get("flags") or [])
    return [r["typ"], r.get("salesN") or 0, (r.get("kind") != "sale") + 2 * bool(r.get("equip")) + 4 * (r.get("basis") == "clean") + 8 * bool(r.get("check")) + 16 * (r.get("conf") == "lead" or rough)]


def craft_data(profs, ids, dbid, itempage, sums, shops={}):
    """every recipe and what is known of its items' prices, for assets/craft.js. at: when each world's prices are from.
    i: [name, picture, address, 1 when usually sold in bundles, [Windia, Zenith], 1 with a page of its own, name on the board when that
       is another one (or 0), what a shop in town asks for it]; the last two only where there is something to say
    r: [item, profession, level, [[material, how many], ...], fee, makes, [catalyst, how many] or 0]
    A price is [typical, sales seen, marks]; the marks are read by grade() in assets/craft.js, the only place that judges them."""
    rows = [{r["item"]: r for r in (s.get("rows") or []) if isinstance(r, dict) and r.get("item")} for s in sums]
    items, at = [], {}

    def item(n):
        b = n[:-7] if n.endswith(" (item)") else n      # the wiki's "Anvil (item)" is the board's "Anvil"
        if b not in at:
            iid = int(ids.get(n) or ids.get(b) or dbid.get(b) or 0); w = [x.get(b) for x in rows]; name = itempages.shown(b)
            bundle = 2060000 <= iid < 2070000 or any((r or {}).get("ub") for r in w)      # arrows and bolts, and what the board knows is sold in stacks
            at[b] = len(items); items.append([name, iid, itempages.slug(b), int(bundle), [price_marks(r) for r in w], int(b in itempage)])
            # the dearest of the shops that sell it: nobody pays more than that
            shop = max([int(x[2]) for x in (shops.get(n) or shops.get(b) or {}).get("s") or [] if x[2] and not x[3]] or [0])
            if name != b or shop: items[-1] += [b if name != b else 0] + ([shop] if shop else [])
        return at[b]
    recipes = [[item(n), r[0], r[1], [[item(i), c] for i, c in r[2]], r[3] or 0, r[4] or 1, [item(r[5][0]), r[5][1]] if r[5] else 0]
               for recs in profs.values() for n, r in recs]
    recipes.sort(key=lambda x: (x[2], items[x[0]][0], x[1]))
    return {"at": [s.get("at") or 0 for s in sums], "i": items, "r": recipes}


def write(out, path, text):
    d = os.path.join(out, path.strip("/"))
    os.makedirs(d, exist_ok=True)
    import itempages
    open(os.path.join(d, "index.html"), "w", encoding="utf-8").write(itempages.noicon(text))


def build(world, guide, summary, notes, out, zenith=None):
    M, MOB, POTS = world["maps"], world["mobs"], world.get("pots", {})
    QS = guide.get("quests") or []; ITEMS = guide.get("items") or {}; IDS = guide.get("ids") or {}
    PRICE = {r["item"]: r["typ"] for r in (summary.get("rows") or []) if isinstance(r, dict) and r.get("item") and r.get("typ")}
    ZPRICE = {r["item"]: r["typ"] for r in ((zenith or {}).get("rows") or []) if isinstance(r, dict) and r.get("item") and r.get("typ")}
    # the day (Eastern) each world's prices were read, said beside them; nothing is claimed when a file has no time
    def asof(sm):
        try: d = datetime.datetime.fromtimestamp(int(sm.get("at")) / 1000, ZoneInfo("America/New_York"))
        except (TypeError, ValueError, AttributeError): return ""
        return f' as of {d.strftime("%b")} {d.day}'
    ASOF = {"Windia": asof(summary), "Zenith": asof(zenith)}
    NOPRICE = lambda n: "–" if n in COINS else "<small>no price yet</small>"   # the mesos a monster drops are no item
    COINS = {"Meso", "Mesos"}
    def worlds(part, tag="div"):
        """A part of the page with prices in it: part(name, prices, live) for each world, never both in one. Without
        Zenith's prices to build with, the part is Windia's alone, by name."""
        w = part("Windia", PRICE, lambda n: live(n))
        if not ZPRICE: return w
        z = part("Zenith", ZPRICE, lambda n: live(n, "Zenith"))
        return f'<{tag} class="fw">{w}<template class="fz">{z}</template></{tag}>' if w or z else ""
    # When the built prices are from: assets/fmprice.js swaps in today's when the page opens, and if it can't, the note
    # says how old the built ones are instead of calling them today's (quest page incident, Dec 20 2026)
    PRICE_AT = int(summary.get("at") or 0) if isinstance(summary.get("at"), (int, float)) else 0
    def pnote():
        if not PRICE_AT: return '<p class="note fpnote">Windia FM prices change with the market; these are from when this page was built. Today\'s load when the page opens.</p>'
        d = datetime.datetime.fromtimestamp(PRICE_AT / 1000, datetime.timezone.utc)
        return (f'<p class="note fpnote" data-at="{PRICE_AT}">Windia FM prices change with the market; these are from '
                f'{d.strftime("%b")} {d.day}, {d.year}, when this page was built. Today\'s load when the page opens.</p>')
    # the same rule itempages.py uses, so every item link lands on a page that exists
    try: DBID = {r[0]: r[1] for r in json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "itemdb.json")))["items"]}
    except Exception: DBID = dict(IDS)
    DBIDS = set(DBID)
    ITEMPAGE = {r["item"] for r in (summary.get("rows") or []) if isinstance(r, dict) and r.get("item") in DBIDS and (r.get("n") or 0) >= 5 and r.get("typ")}
    ITEMPAGE |= {n for n, g in ITEMS.items() if n in DBIDS and (g.get("q") or g.get("c") or g.get("d") or g.get("g") or g.get("u"))}
    import itempages
    def ilink(n, c=None):
        t = E(itempages.shown(n)) + (f" ×{c:,}" if c else "")
        ic = f'<img class="gi" src="https://maplefm.gg/i/{IDS[n]}.png" onerror="this.onerror=null;this.src=&#39;https://maplestory.io/api/MCW/1/item/{IDS[n]}/icon&#39;" alt="" loading="lazy">' if n in IDS else ""
        return f'<span class="il">{ic}' + (f'<a href="/item/{itempages.slug(n)}/">{t}</a>' if n in ITEMPAGE else f'<span>{t}</span>') + '</span>'
    def live(n, w="Windia"):   # straight to the item on the live board: who is selling it right now, and where
        return f' <a class="lv" href="/{"" if w == "Windia" else "?w=" + w.lower()}#item={urllib.parse.quote(n)}" title="Live listings for {E(itempages.shown(n))} on the price board">live</a>' if n in (PRICE if w == "Windia" else ZPRICE) else ""
    def recipe(n):
        c = (ITEMS.get(n) or {}).get("c"); return c[0] if c else None
    def plan(n, q, seen, acc):
        r = recipe(n); node = {"n": n, "q": q, "r": None, "crafts": 0, "kids": []}
        if r and n not in seen and len(seen) < 5:
            node["r"] = r; node["crafts"] = -(-q // (r[4] or 1)); acc["fee"] += node["crafts"] * (r[3] or 0)
            if r[5]: acc["cat"][r[5][0]] = acc["cat"].get(r[5][0], 0) + r[5][1] * node["crafts"]
            node["kids"] = [plan(i, c * node["crafts"], seen | {n}, acc) for i, c in r[2]]
        else: acc["base"][n] = acc["base"].get(n, 0) + q
        return node
    def srcs(n, k=3):
        g = ITEMS.get(n) or {}; out = []
        for d in (g.get("d") or [])[:k]:
            im = f'<img src="{sprite_url(d[0])}" alt="" loading="lazy">' if sprite_url(d[0]) else ""
            out.append(f"{im}{blink(d[0])}" + (f" {d[2]:g}%" if d[2] is not None else ""))
        if g.get("s"): out.append(f"{E(g['s'][0][0])} sells it for {mzs(g['s'][0][2])}")
        return ('<div class="srcs">' + " · ".join(out) + "</div>") if out else ""
    def craft_line(nd):
        r = nd["r"]
        return (f'<div class="crt"><b>{E(r[0])} Lv {r[1]}</b> · {nd["crafts"]} craft{"s" if nd["crafts"] > 1 else ""}' + (f" of {r[4]}" if (r[4] or 1) > 1 else "")
                + (f" · {mzs(r[3] * nd['crafts'])} in fees" if r[3] else " · no fee") + (f" · catalyst {E(itempages.shown(r[5][0]))} ×{r[5][1] * nd['crafts']}" if r[5] else "") + "</div>")
    def fp(n, q):
        """An FM price that says what it is: about X each on the FM, Y for all N. Today's price is swapped in by
        assets/fmprice.js when the page opens; the built one stands until then."""
        if n not in PRICE: return f'<span class="fp fpn" data-fmi="{E(n)}" data-fmq="{q}">not seen on the Windia FM yet</span>'
        each = PRICE[n]
        txt = f'about <b class="mz">{meso(each)}</b> each on the Windia FM, <b class="mz">{meso(each * q)}</b> for all {q:,}' if q > 1 else f'about <b class="mz">{meso(each)}</b> on the Windia FM'
        return f'<span class="fp" data-fmi="{E(n)}" data-fmq="{q}">{txt}</span>'
    def tree_html(nd):
        h = f'<div class="nl"><span class="nm">{ilink(nd["n"])}</span><span class="n">×{nd["q"]:,}</span>{fp(nd["n"], nd["q"])}</div>'
        if nd["r"]: h += craft_line(nd) + '<div class="tk">' + "".join(tree_html(k) for k in nd["kids"]) + "</div>"
        else: h += srcs(nd["n"], 2)
        return h
    MSLUG = {p: slug(p) for p in M}
    BSLUG = {n: slug(n) for n in MOB}
    QSLUG = quest_slugs(QS)
    QBYID = {q["id"]: q for q in QS}
    MBYID = {m.get("id"): p for p, m in M.items() if m.get("id")}
    try: QWHERE = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "quest_where.json"), encoding="utf-8"))
    except Exception: QWHERE = {}
    def mlink(p): return f'<a href="/map/{MSLUG[p]}/">{E(p)}</a>' if p in M else E(p)
    # Directions: the route finder from wherever you are (it remembers your last spot) to this map, shortest way first.
    # Next to every map a player has to go to: where a monster lives, where a quest starts or what it hunts.
    def navbtn(p): return f' <a class="navh" href="/map.html#route=|{urllib.parse.quote(p, safe="")}" title="The fastest way to {E(p)} from where you are">Directions</a>' if p in M else ""
    # Nov 19 2026 layout (assets/pages.css): each part of a page is a card, and the cards sit in columns that use the
    # width of the screen. data-tab names the card for the phone tabs (assets/pagetabs.js).
    def sec(h, cls="", tab=""): return (f'<section class="blk{(" " + cls) if cls else ""}"' + (f' data-tab="{E(tab)}"' if tab else "") + f">{h}</section>") if h else ""
    def lay(kind, cols, tabs=False, first=""):
        cols = [c for c in cols if c]
        return f'<div class="lay lay-{kind} n{len(cols)}"' + (' data-tabs' if tabs else '') + (f' data-first="{first}"' if first else '') + ">" + "".join(f'<div class="col">{c}</div>' for c in cols) + "</div>"
    # a map as one button: its name goes to the map page, Directions to the route finder
    def mchip(p): return f'<span class="mchip">{mlink(p)}{navbtn(p).strip()}</span>' if p in M else E(p)
    def mnav(p): return mlink(p) + navbtn(p)
    def blink(n): return f'<a href="/monster/{BSLUG[n]}/">{E(n)}</a>' if n in BSLUG else E(n)
    def qlink(q): return f'<a href="/quest/{QSLUG[q["id"]]}/">{E(q["n"])}</a>'
    def sprite_url(n): return f"{LIVE}data/sprite/{MOB[n]['id']}.gif" if n in MOB and MOB[n].get("id") and not MOB[n].get("nosprite") else ""
    global WIKI_NOTE
    WIKI_NOTE = wiki_note(world)
    built = world.get("built") or datetime.date.today().isoformat()
    def day_txt(d):
        try: return datetime.date.fromisoformat(str(d)[:10]).strftime("%B %-d, %Y")
        except ValueError: return str(d)
    built_txt = day_txt(built)
    paths, quiet = [], []   # quiet: pages built for visitors but kept out of search and the sitemap
    try: QKEEP = set(json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "seo_keep.json"))).get("quests") or [])
    except Exception: QKEEP = None
    if QKEEP is None: QKEEP = {s for s in QSLUG.values()}   # no list: keep every page in search, as before
    BOARD_CTA = '<p class="note"><a href="/">Free Market prices today</a></p>'

    # mesos a kill from world.json: [min, max, chance %, "wiki" (measured) or "reported" (player reports), kills sampled]
    MESOS = {n: mb["meso"] for n, mb in MOB.items() if mb.get("meso")}
    if not MESOS:   # a world.json from before mesos moved into it: player reports only
        try:
            rp = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "mesos_reported.json"), encoding="utf-8"))
            MESOS = {n: list(v[:3]) + ["reported", None] for n, v in rp.get("mobs", rp).items() if isinstance(v, list)}
        except Exception: pass
    # spawn rows add up per monster (older world.json files list one row per spawn group)
    for m in M.values():
        tot = {}
        for n, c in m.get("mobs") or []: tot[n] = tot.get(n, 0) + c
        m["mobs"] = sorted(([n, c] for n, c in tot.items()), key=lambda x: -x[1])
    # who drops what, where each monster lives, which quests send you after it
    drops = {}
    for item, g in ITEMS.items():
        for d in g.get("d") or []:
            drops.setdefault(d[0], []).append((item, d[2], bool(d[5]) if len(d) > 5 else False))
    homes = {}
    for p, m in M.items():
        for n, c in m["mobs"]: homes.setdefault(n, []).append((p, c))
    qkill, qneed = {}, {}
    for q in QS:
        for k in q.get("kill") or []: qkill.setdefault(k[0], []).append((q, k[1]))
        for k in q.get("need") or []: qneed.setdefault(k[0], []).append((q, k[1]))
    # only monsters with a page get a link; a job test or party quest copy links to the monster it copies
    _haspage = {n for n, mb in MOB.items() if not mb.get("variant") and (homes.get(n) or drops.get(n) or qkill.get(n) or n in ONLY_WHERE)}
    for n, mb in MOB.items():
        if n in _haspage: continue
        if mb.get("base") in _haspage: BSLUG[n] = slug(mb["base"])
        else: BSLUG.pop(n, None)
    npc_at = {}
    for p, m in M.items():
        for n in m.get("npcs") or []: npc_at.setdefault(n[0], []).append(p)
    nextq = {}
    for q in QS:
        for pre in q.get("pre") or []: nextq.setdefault(pre, []).append(q)

    # ---------------------------------------------------------- damage and potion cost, the same estimate as map.html
    def best_hp(PRICE):
        best = None
        for n, p in POTS.items():
            if not p.get("hp") or p.get("pct"): continue
            price = min(p.get("npc") or 1e9, PRICE.get(n) or 1e9)
            if price >= 1e9: continue
            per = price / p["hp"]
            if not best or per < best[1]: best = (n, per)
        return best or ("Red Potion", 0.5)
    HP, HPZ = best_hp(PRICE), best_hp(ZPRICE)

    def touch(mb, L, cls):
        g = GEAR.get(cls, GEAR["Bowman"]); DEF = g[0] * L; raw = mb["atk"] * 1.3
        dmg = max(1, raw * (1 - DEF / (DEF + 300 + 2 * raw)) - (DEF / 25 + L / 10))
        G = max(0, L - mb["lv"]); A = (mb.get("acc") or 1) * 100 / (5 * (G + 51)); eva = g[1](L); Ev = eva / (1 + eva / 80) / (1 + G / 40)
        f = 0.15 + 0.2 / (1 + math.exp((A - Ev) / 12))
        if Ev > A * (1 + f): c = min(0.03, max(0.02, math.exp((A - Ev) / 18) * 0.03))
        else:
            qq = Ev / A; c = 1 if qq <= 1 - f else 0 if qq >= 1 + f else (1 + f - qq) / (2 * f)
        return dmg, c + (1 - c) * 0.08

    # a spawn point with a long timer (wiki respawn_seconds) can't refill as often as a normal one: map.html counts a normal
    # map as refilling every 7.56 s with 3 of 4 points up solo (0.6 x 3600 / 7.56 kills an hour per point), so a point on an
    # N-second timer counts as min(1, 12.6 / N) of a normal point ("ne" below).
    def stats(m):
        tot = e = hp = lv = 0; maxlv = 0; worst = None; ne = 0
        for n, c, rs in m.get("groups") or [[n, c, None] for n, c in m["mobs"]]:
            mb = MOB.get(n)
            if mb and not mb.get("boss") and not mb.get("variant"): ne += c * min(1.0, 12.6 / rs) if rs else c
        for n, c in m["mobs"]:
            mb = MOB.get(n)
            if not mb or mb.get("boss") or mb.get("variant"): continue
            tot += c; e += mb["exp"] * c; hp += mb["hp"] * c; lv += mb["lv"] * c; maxlv = max(maxlv, mb["lv"])
            if not worst or mb["atk"] > MOB[worst]["atk"]: worst = n
        if not tot or not hp: return None
        return {"n": tot, "ne": ne, "eph": e / hp * 100, "lv": lv / tot, "maxlv": maxlv, "worst": worst}

    def timers(m):
        rs = m.get("respawn") or {}
        return ", ".join(f"{E(n)} every {s} s" for n, s in sorted(rs.items(), key=lambda x: -x[1]))

    # ---------------------------------------------------------- a static minimap with portals, NPCs and spawns
    def minimap(m, spawns=True, hl=None):
        mm = m.get("mm")
        if not mm: return ""
        s = 2 ** mm[2]; w, h = mm[3] / s, mm[4] / s; scale = min(3, 640 / w, 520 / h)
        def pos(x, y): return f"left:{(x + mm[0]) / s / w * 100:.2f}%;top:{(y + mm[1]) / s / h * 100:.2f}%"
        mk = ""
        if spawns:
            for _, x, y in (m.get("mobpos") or [])[:60]: mk += f'<span class="mk s" style="{pos(x, y)}"></span>'
        for n in m.get("npcs") or []:
            if n[1] is not None and n[2] is not None: mk += f'<span class="mk n" style="{pos(n[1], n[2])}" title="{E(n[0])}"></span>'
        for p in m["portals"]:
            k = "h" if p[1] == "hidden" else "d" if p[1] == "door" else "p"
            mk += f'<span class="mk {k}" style="{pos(p[2], p[3])}" title="{"Hidden portal to " if k == "h" else "To "}{E(p[0])}"></span>'
        if hl: mk += f'<span class="mk you" style="{pos(hl[0], hl[1])}" title="{E(hl[2])}"></span>'
        return (f'<div class="mmap"><div class="in" style="width:{round(w * scale)}px;aspect-ratio:{w:.1f}/{h:.1f}"><img src="{LIVE}data/minimap/{m["id"]}.png" alt="Minimap of {E(m["name"])}" loading="lazy">{mk}</div></div>'
                '<div class="lg"><span><i style="background:#4fc3ff"></i>Portal</span><span><i style="background:#b45cff"></i>Hidden portal</span><span><i style="background:#ffb547"></i>Door</span><span><i style="background:#ffe14d"></i>NPC</span>' + ('<span><i style="background:#ff5d5d"></i>Monster spawn</span>' if spawns else '') + '</div>')

    def where(m, x, y):
        mm = m.get("mm")
        if not mm: return ""
        fx, fy = (x + mm[0]) / mm[3], (y + mm[1]) / mm[4]
        side = "far left" if fx < .2 else "left side" if fx < .4 else "middle" if fx < .6 else "right side" if fx < .8 else "far right"
        lvl = "up high" if fy < .33 else "halfway up" if fy < .66 else "near the bottom"
        return f"{side}, {lvl}"

    def mobcard(n, extra=""):
        mb = MOB[n]; sp = sprite_url(n)
        return (f'<a class="mob" href="/monster/{BSLUG[n]}/">' + (f'<img src="{sp}" alt="{E(n)}" loading="lazy">' if sp else '<span></span>') +
                f'<span><b>{E(n)}{extra}</b><small>Lv {mb["lv"]} · {fmt(mb["hp"])} HP · {fmt(mb["exp"])} EXP</small></span></a>')

    DROPPERS = {}   # how many monsters drop each item
    for _n, _ds in drops.items():
        for _i, _r, _qo in _ds: DROPPERS[_i] = DROPPERS.get(_i, 0) + 1
    def cut_txt(m):
        # v2.0.0 cut the monster rate on 27 maps (tools/gamepatch.json map_rate): fewer monsters up at once for one player
        d = datetime.date.fromisoformat(m["rate_day"]).strftime("%b %-d") if m.get("rate_day") else "a recent"
        # the same update also changed how many spawn points the map has: "more" or "fewer" from the rate alone would mislead
        if m.get("mobs_was"): return f"Monster rate {m['rate_was']:g} to {m['rate']:g} since the {d} update."
        if m["spawnf"] > 1: return f"More monsters up at once since the {d} update: monster rate {m['rate_was']:g} to {m['rate']:g}, about {round((m['spawnf'] - 1) * 100)}% more for one player."
        return f"Fewer monsters up at once since the {d} update: monster rate {m['rate_was']:g} to {m['rate']:g}, about {round((1 - m['spawnf']) * 100)}% fewer for one player."
    def mobs_txt(m):
        # v3.0.0 (Dec 9) changed monster counts on some maps (tools/gamepatch.json map_mobs); "partial" = only some are known
        was = dict(m["mobs_was"]); d = datetime.date.fromisoformat(m["mobs_day"]).strftime("%b %-d") if m.get("mobs_day") else "latest"
        ch = [f"{n} {was[n]} to {c}" for n, c in m["mobs"] if n in was and was[n] != c]
        # counts read from the game files (gamepatch.json 3.1.0, "source": "files"): the files say what the counts are now,
        # not which update changed them, so the text says what the files show rather than naming an update
        if m.get("mobs_src") == "files": return f"The game files from the {d} update show different monster counts here than we had before: " + ", ".join(ch) + "."
        t = f"The {d} update changed the monsters here: " + ", ".join(ch) + "."
        if m.get("mobs_partial"):
            t += " Those are the counts known so far. The other monsters here may have changed too and still show their old counts"
            t += f", so the list adds up to more than the map's {m['points'][1]} spawn points (were {m['points'][0]})." if m.get("points") else "."
        return t
    def fix_txt(m):
        # v2.1.0 (Nov 24) fixed the low monster rate on 12 maps without a number (tools/gamepatch.json map_rate_fixed)
        return (f"Nexon fixed low monster spawns here on Nov 24 without giving the new rate. Counted at the rate from before "
                f"Nov 18, {m['rate']:g}, until the game files show it.")
    # the owner, Dec 3 2026: the same row of quick hops on map and quest pages
    _adj = {}
    for _p, _m in M.items():
        for _x in _m.get("portals") or []:
            if _x[0] in M and _x[0] != _p: _adj.setdefault(_p, set()).add(_x[0]); _adj.setdefault(_x[0], set()).add(_p)
    def related_maps(p, k=5):
        # training maps within a short walk: the closest first, then the nearest in level; towns and shops left out
        lv = (M[p].get("lv") or [0, 0])[0] or 0
        seen = {p: 0}; frontier = [p]; found = []
        for dist in range(1, 4):
            nxt = []
            for u in frontier:
                for v in sorted(_adj.get(u, ())):
                    if v in seen: continue
                    seen[v] = dist; nxt.append(v)
                    if M[v].get("mobs") and M[v].get("type") != "Town" and v in MSLUG: found.append(v)
            frontier = nxt
            if len(found) >= k: break
        found.sort(key=lambda v: (seen[v], abs(((M[v].get("lv") or [0, 0])[0] or 0) - lv)))
        def chip(v):
            l = M[v].get("lv") or [0, 0]
            return f'<a class="relchip" href="/map/{MSLUG[v]}/">{E(v)}' + (f' <small>Lv {l[0]}' + (f"–{l[1]}" if l[1] and l[1] != l[0] else "") + '</small>' if l and l[0] else "") + '</a>'
        return "".join(chip(v) for v in found[:k])
    def related_quests(q, k=5):
        # the rest of its chain first (what unlocks it, what it opens), then the same NPC, then the same town near its level
        by = {x["id"]: x for x in QS}; pick = []
        def add(x):
            if x and x["id"] != q["id"] and x["id"] in QSLUG and x not in pick and not x.get("ended"): pick.append(x)
        for i in q.get("pre") or []: add(by.get(i))
        for x in nextq.get(q["id"], []): add(x)
        near = lambda x: abs((x["lv"] or 0) - (q["lv"] or 0)) <= 10   # past the chain, only quests you can do around the same level
        for x in sorted((x for x in QS if x.get("g") and x.get("g") == q.get("g") and near(x)), key=lambda x: abs((x["lv"] or 0) - (q["lv"] or 0))): add(x)
        for x in sorted((x for x in QS if q.get("town") and x.get("town") == q.get("town") and not x.get("rep") and near(x)), key=lambda x: abs((x["lv"] or 0) - (q["lv"] or 0))): add(x)
        return "".join(f'<a class="relchip" href="/quest/{QSLUG[x["id"]]}/">{E(x["n"])}' + (f' <small>Lv {x["lv"]}</small>' if x["lv"] else "") + '</a>' for x in pick[:k])

    # ---------------------------------------------------------- map pages
    for p, m in M.items():
        hid = [x for x in m["portals"] if x[1] == "hidden"]
        st = stats(m)
        lv = m.get("lv") or [None, None]
        lvtxt = f"level {lv[0]} to {lv[1]}" if lv[0] and lv[1] else f"level {lv[0]}+" if lv[0] else ""
        mobs_sorted = sorted(m["mobs"], key=lambda x: -x[1])
        desc = (f"{p} in MapleStory Classic World: " + (f"{lvtxt} map, " if lvtxt else "") +
                (f"{', '.join(n for n, _ in mobs_sorted[:3])}, " if mobs_sorted else "") +
                (f"{len(hid)} hidden portal{'s' if len(hid) != 1 else ''}, " if hid else "") + "the in-game minimap and every exit.")
        hd = f'<h1>{E(p)}</h1><p class="sub">MapleStory Classic · {E(m.get("region") or "")}{" · " + E(m["type"]) if m.get("type") else ""}{" · " + lvtxt.capitalize() if lvtxt else ""}</p>'
        hd += f'<p class="navrow"><a class="navh big" href="/map.html#route=|{urllib.parse.quote(p, safe="")}">Directions</a> <small>the fastest way here from where you are</small></p>'
        intro = []
        if m.get("near") and m["near"] != p: intro.append(f"Nearest town: {mlink(m['near'])}.")
        if m.get("ret") and m["ret"] != p and m["ret"] != m.get("near"): intro.append(f"Return Scroll goes to {mlink(m['ret'])}.")
        if st: intro.append(f"{m['points'][1] if m.get('points') else st['n']} monster spawn points, average level {st['lv']:.0f}, {st['eph']:.1f} EXP per 100 HP." +
                            (f" Monster rate setting in the game files: {m['rate']:g}." if m.get("rate") is not None and not m.get("rate_was") and not m.get("rate_fixed") else ""))
        if timers(m): intro.append(f"Slow respawns: {timers(m)}.")
        if m.get("rate_was"): intro.append(cut_txt(m))
        if m.get("mobs_was"): intro.append(mobs_txt(m))
        if m.get("rate_fixed"): intro.append(fix_txt(m))
        if intro: hd += f'<p>{" ".join(intro)}</p>'
        hd += minimap(m)
        ex = mo = dv = vmh = npch = qh = ""
        # portals that read the same (same place, same kind, same spot in words) are one line with a count, so a map
        # with four hidden portals to one room doesn't list the same sentence four times
        def pgroup(xs):
            out, idx = [], {}
            for x in xs:
                k = (x[0], x[1], where(m, x[2], x[3]), x[5])
                if k in idx: out[idx[k]][1] += 1
                else: idx[k] = len(out); out.append([x, 1, k[2]])
            return out
        if hid:
            ex += "<h2>Hidden portals</h2>" + "".join(f'<div class="hid"><b>To {mlink(x[0])}</b>: stand on the purple spot ({w or "see the minimap"}) and press up.{f" There are {c} spots like this." if c > 1 else ""}{f" Needs level {x[5]}." if x[5] else ""} {navbtn(x[0])}</div>' for x, c, w in pgroup(hid))
        walk = [x for x in m["portals"] if x[1] != "hidden"]
        if walk:
            ex += "<h2>Exits</h2><table class=\"rows exits\"><tr><th>Goes to</th><th>Kind</th><th>Where on the map</th><td></td></tr>" + "".join(
                f'<tr><td>{mlink(x[0])}{f" <small>×{c}</small>" if c > 1 else ""}{f'<small class="where">{w}</small>' if w else ""}</td><td>{"Door" if x[1] == "door" else "Portal"}{f" · Lv {x[5]}+" if x[5] else ""}</td><td><small>{w}</small></td><td>{navbtn(x[0])}</td></tr>' for x, c, w in pgroup(walk)) + "</table>"
        if mobs_sorted:
            mo = "<h2>Monsters</h2><p class=\"note\">×N is the number of spawn points.</p><div class=\"mobs\">" + "".join(mobcard(n, f" ×{c}") for n, c in mobs_sorted if n in MOB) + "</div>"
            def top_drops(w, P, live):   # ranked by price times drop rate, so a drop without either can't be placed: say how many
                can = {(it, n) for n, _ in mobs_sorted for it, _, qo in drops.get(n, []) if not qo and it not in COINS}
                dr = sorted(((rate / 100 * P[it], it, n, rate) for n, _ in mobs_sorted for it, rate, qo in drops.get(n, []) if not qo and it in P and rate), key=lambda x: -x[0])
                out = len(can) - len({(it, n) for _, it, n, _ in dr})
                if not dr: return f'<h2>Most valuable drops here</h2><p class="note">No {w} prices for these drops yet.</p>' if w != "Windia" else ""
                return f"<h2>Most valuable drops here</h2><table class=\"rows\"><tr><th>Item</th><th>From</th><th>Rate</th><th>{w} price</th></tr>" + "".join(
                    f'<tr><td>{ilink(it)}{live(it)}</td><td>{blink(n)}</td><td>{rate:g}%</td><td class="n">{mzs(P[it])}</td></tr>' for _, it, n, rate in dr[:8]) + "</table>" + (
                    f'<p class="note">{w} prices{ASOF[w]}, ranked by price times drop rate.' + (f" {out} drop{'s' if out != 1 else ''} not ranked: no {w} price or no drop rate yet." if out else "") + "</p>")
            if top_drops("Windia", PRICE, live): dv = worlds(top_drops)
        vm = [(n, c) for n, c in m.get("vmobs") or [] if n in MOB]
        if vm:
            vmh = ("<h2>Party quest and job test monsters</h2><p class=\"note\">Copies made for this map, with their own stats.</p><div class=\"mobs\">" +
                  "".join(f'<div class="mob"><span></span><span><b>{E(n)} ×{c}</b><small>Lv {MOB[n]["lv"]} · {fmt(MOB[n]["hp"])} HP · {fmt(MOB[n]["exp"])} EXP</small></span></div>' for n, c in sorted(vm, key=lambda x: -x[1])) + "</div>")
        if m.get("npcs"):
            npch = "<h2>NPCs</h2><ul>" + "".join(f"<li>{E(n[0])}{' · ' + E(n[3]) if n[3] else ''}</li>" for n in m["npcs"]) + "</ul>"
        if m.get("shops"): npch += f'<p class="note">Shops here: {E(", ".join(m["shops"]))}.</p>'
        q_here = [q for q in QS if q.get("g") in {n[0] for n in m.get("npcs") or []}]
        # quests whose monsters live here: hunt them, or bring what they drop (the same list the monster pages show)
        # hunts first, then items only a few monsters drop (a Stirge Wing, not an ore half the island drops)
        hq, seen_h = [], set()
        for n, _ in mobs_sorted or []:
            for q, c in qkill.get(n, []):
                if q["id"] not in seen_h: seen_h.add(q["id"]); hq.append(((0, 0, q["lv"]), q, f"Hunt {n} ×{c:,}"))
            for i, _, qo in drops.get(n, []):
                for q, c in qneed.get(i, []):
                    if q["id"] not in seen_h: seen_h.add(q["id"]); hq.append(((1, DROPPERS.get(i, 99), q["lv"]), q, f"Bring {itempages.shown(i)} ×{c:,} · from {n}"))
        hq = [(q, why) for _, q, why in sorted(hq, key=lambda x: x[0])]
        hunt_h = ("<h2>Quests that hunt here</h2><ul class=\"rows\">" + "".join(f"<li>{qlink(q)} <small>· {('Lv ' + str(q['lv']) + '+ · ') if q['lv'] else ''}{E(why)}</small></li>" for q, why in hq[:10]) + "</ul>"
                  + (f'<p class="note">{len(hq) - 10} more on the monster pages.</p>' if len(hq) > 10 else "")) if hq else ""
        if q_here: qh = "<h2>Quests that start here</h2><ul>" + "".join(f"<li>{qlink(q)} <small>· {('Lv ' + str(q['lv']) + '+ · ') if q['lv'] else ''}from {E(q['g'])}</small></li>" for q in sorted(q_here, key=lambda q: q["lv"])) + "</ul>"
        rec_br = [x for x in (notes or {}).get("brackets") or [] if any(y.get("map") == p for y in x.get("picks") or [])]
        if rec_br:
            hd += "<p><b>Players recommend it</b> for " + " and ".join(f'<a href="/training/level-{x["lo"]}-{x["hi"]}/">level {upto(x["lo"], x["hi"])}</a>' for x in rec_br) + ". See every training spot for that level.</p>"
        elif st and m.get("type") != "Town":
            lvb = next((x for x in (notes or {}).get("brackets") or [] if x["lo"] <= round(st["lv"]) < x["hi"]), None)
            if lvb: hd += f'<p class="note">Monsters here are around level {st["lv"]:.0f}: <a href="/training/level-{lvb["lo"]}-{lvb["hi"]}/">training spots for level {upto(lvb["lo"], lvb["hi"])}</a>.</p>'
        hd += f'<p class="note"><a href="/map.html#map={E(p)}">Open {E(p)} in the interactive map</a> · <a href="/map.html#route=|{E(p)}">Find the fastest route here</a></p>'
        # Map B: minimap, monsters and NPCs on the left, the way out (exits) and quests on the right
        b = lay("map", [sec(hd, "head", "Map") + sec(mo, "", "Monsters") + sec(vmh) + sec(npch, "npcs", "NPCs"), sec(ex, "exits", "Exits") + sec(dv, "", "Drops") + sec(qh + hunt_h, "qlist", "Quests")], tabs=True, first="Exits")
        b += f'<p class="note">Updated {day_txt(max([built] + [x for x in (m.get("mobs_day"), m.get("rate_day")) if x]))}.</p>' + BOARD_CTA
        crumbs = [("Maps", "/maps/"), (p, f"/map/{MSLUG[p]}/")]
        write(out, f"map/{MSLUG[p]}", page(itempages.fit_title(f"{p} map, portals & monsters", "MapleStory Classic", "Club FM"), desc, f"/map/{MSLUG[p]}/", crumbs, b, f"{OG}map/{MSLUG[p]}.png", related=related_maps(p))); paths.append(f"/map/{MSLUG[p]}/")

    # monsters that live on the same maps (owner, Dec 3 2026: quick hops to related monsters beside the back chip)
    def related_mobs(n, k=5):
        score = {}
        for p, c in homes.get(n, []):
            for o, c2 in M[p]["mobs"]:
                if o != n and o in _haspage and not MOB.get(o, {}).get("variant") and not MOB.get(o, {}).get("boss"): score[o] = score.get(o, 0) + min(c, c2)
        pick = sorted(score, key=lambda o: (-score[o], abs(MOB[o]["lv"] - MOB[n]["lv"])))[:k]
        if len(pick) < k:   # few neighbours: monsters close in level from the same region
            reg = MOB[n].get("region") or (M[homes[n][0][0]].get("region") if homes.get(n) else None)
            near = sorted((o for o in _haspage if o != n and o not in pick and not MOB[o].get("variant") and not MOB[o].get("boss") and homes.get(o)
                           and (not reg or M[homes[o][0][0]].get("region") == reg)), key=lambda o: abs(MOB[o]["lv"] - MOB[n]["lv"]))
            pick += near[:k - len(pick)]
        if not pick: return ""
        def chip(o):
            sp = sprite_url(o)
            return (f'<a class="relchip" href="/monster/{BSLUG[o]}/">' + (f'<img src="{sp}" alt="" loading="lazy">' if sp else "") +
                    f'{E(o)} <small>Lv {MOB[o]["lv"]}</small></a>')
        return "".join(chip(o) for o in pick if o in BSLUG)

    # ---------------------------------------------------------- monster pages
    for n, mb in MOB.items():
        if mb.get("variant"): continue
        if not homes.get(n) and not drops.get(n) and not qkill.get(n) and n not in ONLY_WHERE: continue
        sp = sprite_url(n)
        def worth(w, P, _):
            can = [(i, r) for i, r, qo in drops.get(n, []) if not qo and i not in COINS]; got = [(i, r) for i, r in can if i in P and r]; ev = sum(r / 100 * P[i] for i, r in got)
            if ev < 1: return ""
            return f" Drops worth {'about' if len(got) == len(can) else 'at least'} {mzs(ev)} a kill at {w} Free Market prices{ASOF[w]}" + ("." if len(got) == len(can) else f", counting {len(got)} of its {len(can)} item drops: the rest have no {w} price or no drop rate yet.")
        desc = (f"{n} in MapleStory Classic World: level {mb['lv']}, {fmt(mb['hp'])} HP, {fmt(mb['exp'])} EXP. " +
                (f"Found in {', '.join(p for p, _ in sorted(homes.get(n, []), key=lambda x: -x[1])[:3])}. " if homes.get(n) else f"Found in {mb['region']}. " if mb.get("region") else "") +
                ("Drops, drop rates and what they sell for." if drops.get(n) else ""))
        head = f'<div class="hd">' + (f'<img class="sprite" src="{sp}" alt="{E(n)}">' if sp else "") + f'<div><h1>{E(n)}</h1><p class="sub">MapleStory Classic monster · Level {mb["lv"]}{" · Boss" if mb.get("boss") else ""}{" · Undead" if mb.get("undead") else ""}</p></div></div>'
        head += ('<div class="grid">' + "".join(f"<div><span>{k}</span><b>{v}</b></div>" for k, v in [
            ("HP", fmt(mb["hp"])), ("EXP", fmt(mb["exp"])), ("Attack", "Not known yet" if "atk" in (mb.get("unknown") or []) else fmt(mb["atk"])), ("Accuracy", "Not known yet" if "acc" in (mb.get("unknown") or []) else fmt(mb.get("acc"))), ("Avoid", fmt(mb.get("eva"))),
            ("Defense", "Changed in the " + datetime.date.fromisoformat(mb["defnew"]).strftime("%b %-d") + " update · new numbers not out yet" if mb.get("defnew") else f'{fmt(mb.get("wdef"))} / {fmt(mb.get("mdef"))} magic'), ("Weak to", E(mb.get("weak") or "Nothing")), ("Resists", E(mb.get("resist") or "Nothing"))]) + "</div>")
        mz = mb.get("meso")
        head += f'<p>{E(n)} gives {mb["exp"] / max(1, mb["hp"]) * 100:.1f} EXP per 100 HP.' + (
            (f" Drops {fmt(mz[0])} to {mzf(mz[1])}" + (f" {mz[2]}% of the time" if mz[2] else "") + (f" (measured over {mz[4]} kills on the wiki)." if mz[3] == "wiki" and mz[4] else " (wiki measurement)." if mz[3] == "wiki" else " (player reports).")) if mz else "") + worlds(worth, "span") + (" Undead: Heal damages it." if mb.get("undead") else "") + "</p>"
        wh = dr = qs = ""
        if homes.get(n):
            wh = "<h2>Where to find it</h2><p class=\"note\">×N is the number of spawn points on that map.</p><table class=\"rows\"><tr><th>Map</th><th>Levels</th><td></td></tr>" + "".join(
                f'<tr><td>{mlink(p)}{f"&nbsp;<small class=\"spn\" title=\"{c} spawn points\">×{c}</small>" if c > 1 else ""}</td><td><small>{(str(M[p]["lv"][0]) + "–" + str(M[p]["lv"][1])) if M[p].get("lv") and M[p]["lv"][0] and M[p]["lv"][1] else ""}</small></td><td>{navbtn(p)}</td></tr>' for p, c in sorted(homes[n], key=lambda x: -x[1])) + "</table>"
        if not homes.get(n) and n in ONLY_WHERE:
            wh = f'<h2>Where to find it</h2><p>{ONLY_WHERE[n]}</p>'
        if not homes.get(n) and mb.get("region"):
            wh = f'<h2>Where to find it</h2><p>{E(mb["region"])}. The exact maps go up once the region is mapped.</p>'
        if drops.get(n):
            hasrate = any(r is not None for _, r, _ in drops[n])
            dr = worlds(lambda w, P, live: f"<h2>Drops <small>{len(drops[n])}, highest price first</small></h2><table class=\"rows\"><tr><th>Item</th>" + ("<th>Rate</th>" if hasrate else "") + f"<th>{w} price</th></tr>" + "".join(
                f'<tr><td>{ilink(i)}{live(i)}{" <span class=\"qtag\" title=\"Drops only while you have the quest\">quest only</span>" if qo else ""}</td>' + (f'<td>{f"{r:g}%" if r is not None else ""}</td>' if hasrate else '') + f'<td class="n">{mzs(P[i]) if i in P else NOPRICE(i)}</td></tr>'
                for i, r, qo in sorted(drops[n], key=lambda x: (x[0] not in P, -P.get(x[0], 0), -(x[1] or 0)))) + f'</table><p class="note">{w} prices{ASOF[w]}.</p>') + "<p class=\"note\">" + (
                "Drop rates measured by players on the wiki." if all(r is not None for _, r, _ in drops[n]) else
                "Reported by players, no drop rates measured yet." if all(r is None for _, r, _ in drops[n]) else
                "Drop rates measured by players on the wiki. Drops without a rate are player reports.") + "</p>"
        qq = [(q, c, "Hunt") for q, c in qkill.get(n, [])] + [(q, c, "Bring " + i) for i, _, _ in drops.get(n, []) for q, c in qneed.get(i, [])]
        if qq:
            seen = set(); rows = ""
            for q, c, why in sorted(qq, key=lambda x: x[0]["lv"]):
                if (q["id"], why) in seen: continue
                seen.add((q["id"], why)); rows += f"<li>{qlink(q)} <small>· {('Lv ' + str(q['lv']) + '+ · ') if q['lv'] else ''}{E(why)} ×{c:,}</small></li>"
            qs = f"<h2>Quests that need it</h2><ul class=\"rows\">{rows}</ul>"
        # Monster A: stats on the left, every drop with its price in the middle, where it lives and quests on the right
        b = lay("mob", [sec(head, "head", "Stats"), sec(dr, "", "Drops"), sec(wh, "", "Where") + sec(qs, "", "Quests")], tabs=True)
        b += f'<p class="note">Updated {day_txt(max(built, mb.get("since") or "", WHERE_SINCE.get(n, "")))}.</p>' + BOARD_CTA
        crumbs = [("Monsters", "/monsters/"), (n, f"/monster/{BSLUG[n]}/")]
        write(out, f"monster/{BSLUG[n]}", page(itempages.fit_title(f"{n} drops, stats & location", "MapleStory Classic", "Club FM"), desc, f"/monster/{BSLUG[n]}/", crumbs, b, f"{OG}monster/{BSLUG[n]}.png" if mb.get("id") else None, related=related_mobs(n))); paths.append(f"/monster/{BSLUG[n]}/")

    # ---------------------------------------------------------- quest pages
    def jobs_text(js):
        fam = sorted({JOBNAME.get(j // 100, "") for j in js if j // 100 in JOBNAME} - {""})
        if not js or len(fam) >= 5 or len(js) > 40: return "Every class"
        return ", ".join(fam)
    # quests that share a name (one per town, one per job) get who gives it, then the level, so every title is its own
    qn = {}
    for q in QS: qn.setdefault(q["n"], []).append(q)
    def qtitle(q):
        same = qn.get(q["n"], [])
        if len(same) < 2: return q["n"]
        t = f'{q["n"]} ({q["g"]})'
        if sum(1 for x in same if x["g"] == q["g"]) > 1: t = f'{q["n"]} ({q["g"]}, Lv {q["lv"]})'
        if sum(1 for x in same if x["g"] == q["g"] and x["lv"] == q["lv"]) > 1: t = f'{q["n"]} ({q["g"]}, #{q["id"]})'
        return t

    def qtitle(q, _qt=qtitle):
        # lead with the quest line the game's quest log shows, so a search for "The Old Tree" finds Stump Research
        return (q["arc"] + ": " if q.get("arc") else "") + _qt(q)
    for q in QS:
        s = QSLUG[q["id"]]
        # an event NPC is named for the event ("Malady (Halloween)") but stands on the maps under her plain name
        where_g = npc_at.get(q["g"], []) or npc_at.get(re.sub(r"\s*\([^)]*\)\s*$", "", q["g"]), [])
        desc = ((f"{q['arc']}: " if q.get("arc") else "") + f"{q['n']}, a level {q['lv']} MapleStory Classic quest from {q['g']}" + (f" in {where_g[0]}" if where_g else "") + ": " +
                # every item it needs, so a search for any one of them finds the quest
                (", ".join(f"{c} {i}" for i, c in q.get("need", [])) or ", ".join(f"hunt {c} {k}" for k, c, *_ in q.get("kill", [])[:2]) or "what to do") +
                (f", rewards {fmt(q['exp'])} EXP" if q.get("exp") else "") + ".")
        b = st = hu = br_ = rw = ""
        hd = f'<h1>{E(q["n"])}</h1><p class="sub">{("In the game's quest log as " + E(q["arc"]) + " · ") if q.get("arc") else ""}MapleStory Classic quest · Level {q["lv"]}+ · {E(q.get("a") or "")}{" · Repeatable" if q.get("rep") else ""}</p>'
        extra = []
        if q.get("lv2"): extra.append(f"Turn it in at level {q['lv2']}.")
        if q.get("cost"): extra.append(f"Costs {mzf(q['cost'])} to accept.")
        for pr in q.get("prof") or []: extra.append(f"Needs {E(pr[0])} level {pr[1]}.")
        if q.get("ended"): extra.append("This event has ended" + (f" ({E(q['to'][:10])})" if q.get("to") else "") + ". The quest can't be started now.")
        elif q.get("from") or q.get("to"): extra.append("Event quest" + (f", opens {E(q['from'][:10])}" if q.get("from") else "") + (f", ends {E(q['to'][:10])}" if q.get("to") else "") + ".")
        if q.get("start"): extra.append("You're given " + ", ".join(ilink(i, c) for i, c in q["start"]) + " when you start.")
        if q.get("src") == "client": extra.append("New quest: the wiki doesn't list it yet. From the game client's quest list, with the details matched on two community quest lists.")
        if q.get("src") == "game": extra.append("New quest: the wiki doesn't list it yet. These details come from the game files only and aren't confirmed yet.")
        if q.get("unconfirmed"): extra.append(E(disagree_txt(q)))
        if extra: hd += '<div class="tip">' + "<br>".join(extra) + "</div>"
        hd += '<div class="grid">' + "".join(f"<div><span>{k}</span><b>{v}</b></div>" for k, v in [
            ("Start from", (f'<a href="/map/{MSLUG[where_g[0]]}/" title="Where {E(q["g"])} stands">{E(q["g"])}</a>' if where_g and where_g[0] in MSLUG else E(q["g"]))), ("Level", f"{q['lv']}+"), ("Class", jobs_text(q.get("jobs") or [])),
            ("EXP", fmt(q.get("exp"))), ("Mesos", fmt(q.get("meso"))), ("Fame", fmt(q.get("fame")))] if v not in ("0",)).replace(f"<span>Mesos</span><b>{fmt(q.get('meso'))}</b>", f'<span>Mesos</span><b class="mz">{fmt(q.get("meso"))}</b>') + "</div>"
        if where_g:
            npic = f'<img class="npcpic" src="{IO}/npc/{q["gid"]}/icon" alt="" loading="lazy">' if q.get("gid") is not None else ""
            st += f'<p class="npcat">{npic}<span>{E(q["g"])} stands in</span> ' + " ".join(mchip(p) for p in where_g[:4]) + "</p>"
            gm = next((M[p] for p in where_g if M[p].get("mm")), None)
            if gm:
                np_ = next((n for n in gm.get("npcs") or [] if n[0] == q["g"]), None)
                if np_ and np_[1] is not None: st += minimap(gm, spawns=False, hl=(np_[1], np_[2], q["g"] + " is here")) + f'<p class="note">{E(q["g"])} is the green dot{(", " + where(gm, np_[1], np_[2])) if where(gm, np_[1], np_[2]) else ""}, in {E(gm["name"])}.</p>'
        if q.get("pre"):
            pre = [QBYID[i] for i in q["pre"] if i in QBYID]
            if pre: hd += '<p class="pre"><b>Finish first:</b> ' + ", ".join(f"{qlink(x)}{(' <small>Lv ' + str(x['lv']) + '+</small>') if x['lv'] else ''}" for x in pre) + "</p>"
        # quests that open only while another is in progress (from the game files: the Helping quests of Sacrifice to King Clang)
        dur = [QBYID[i] for i in q.get("during") or [] if i in QBYID]
        if dur: hd += '<p class="pre"><b>Opens while you do:</b> ' + ", ".join(qlink(x) for x in dur) + "</p>"
        # the quest window's to-do list, with the map for each step when we know it
        steps = q.get("steps") or []
        qw = QWHERE.get(str(q["id"])) or {}
        if steps and (qw or not (q.get("need") or q.get("kill"))):
            def stepl(t):
                t2 = re.sub(r"\{m:(\d+)\}", lambda mm: MBYID.get(int(mm.group(1)), "") , t)
                hit = qw.get(t.strip()) or qw.get(t2.strip())
                if hit and hit[1] in M:
                    return f"<li>{E(t2)}: {E(hit[0])} in {mchip(hit[1])}" + (f" <small>· {E(hit[2])}</small>" if len(hit) > 2 and hit[2] else "") + "</li>"
                maps = [MBYID[int(x)] for x in re.findall(r"\{m:(\d+)\}", t) if int(x) in MBYID]
                return f"<li>{E(t2)}" + (" " + " ".join(navbtn(x) for x in maps) if maps else "") + "</li>"
            st += "<h3>Steps</h3><ol class=\"qsteps\">" + "".join(stepl(t) for t in steps) + "</ol>"
        if q.get("kill"):
            hu = "<h2>Hunt</h2>" + "".join(
                '<div class="hunt"><div class="who">' + (f'<img class="ms" src="{sprite_url(k[0])}" alt="" loading="lazy">' if sprite_url(k[0]) else "") + f'{blink(k[0])}<b class="cnt">×{k[1]:,}</b></div>'
                + ('<div class="where"><small>Hunt them in</small>' + "".join(mchip(p) for p, _ in sorted(homes.get(k[0], []), key=lambda x: -x[1])[:4]) + "</div>" if homes.get(k[0]) else
                   f'<p class="note">{E(MOB[k[0]]["region"])}</p>' if k[0] in MOB and MOB[k[0]].get("region") else "") + "</div>" for k in q["kill"])
        if q.get("need"):
            acc = {"fee": 0, "cat": {}, "base": {}}; rows = ""; crafted = 0
            for i, c in q["need"]:
                nd = plan(i, c, frozenset(), acc)
                rows += f'<div class="need"><div class="nh"><span class="nm">{ilink(i)}</span><b class="cnt">×{c:,}</b></div><div class="ways">'
                rows += (f'<div class="way"><small>Buy it</small>{fp(i, c)}' + (f' <a class="see" href="/#item={urllib.parse.quote(i)}">See listings</a>' if i in PRICE else "") + "</div>")
                if nd["r"]:
                    crafted += 1
                    rows += '<div class="way"><small>Or make it</small>' + craft_line(nd) + '<div class="tk">' + "".join(tree_html(k) for k in nd["kids"]) + "</div></div>"
                elif srcs(i): rows += '<div class="way"><small>Or get it</small>' + srcs(i) + "</div>"
                rows += "</div></div>"
            br_ = f'<h2>Bring</h2>{rows}' + pnote()
            if crafted:
                br_ += ('<div class="basebox"><b>Everything to gather</b>' + "".join(f"<span>{ilink(n, c)}</span>" for n, c in sorted(acc["base"].items(), key=lambda x: -x[1]))
                      + (f"<div>{mzs(acc['fee'])} in crafting fees" + "".join(f" · catalyst {E(itempages.shown(n))} ×{c}" for n, c in acc["cat"].items()) + "</div>" if acc["fee"] or acc["cat"] else "") + "</div>")
            tot = sum(PRICE[i] * c for i, c in q["need"] if i in PRICE)
            if tot: br_ += f'<p data-fmtot="{E(json.dumps(q["need"]))}">Buy it all on the Windia Free Market: <b>{"about" if all(i in PRICE for i, _ in q["need"]) else "at least"} <span class="mz">{meso(tot)}</span></b>.</p>'
        if q.get("get") or q.get("get2") or q.get("skill") or q.get("exp") or q.get("meso"):
            rw += ("<h2>Rewards</h2><ul>" + "".join(f"<li>{ilink(i, c)} {fp(i, c) if i in PRICE else ''}</li>" for i, c in q.get("get") or [])
                  + "".join(f"<li>{ilink(x[0], x[1])} <small>· {E(x[2])}</small> {fp(x[0], x[1]) if x[0] in PRICE else ''}</li>" for x in q.get("get2") or [])
                  + "".join(f"<li>Skill: {E(n)}</li>" for n in q.get("skill") or [])
                  + ("<li>" + fmt(q["exp"]) + " EXP</li>" if q.get("exp") else "") + ("<li>" + mzf(q["meso"]) + "</li>" if q.get("meso") else "") + "</ul>")
        # a quest from the game files alone (tools/questgame.py): rewards the files give only in words are shown as
        # the game's words; none at all is said, so a missing list never reads as "no reward" by accident
        if q.get("src") == "game" and not rw:
            rw = ("<h2>Rewards</h2><p>As the game describes them: " + E("; ".join(q["rewtxt"])) + ".</p>") if q.get("rewtxt") else \
                 "<h2>Rewards</h2><p>The game files list no rewards for this quest. An event can still hand some out in game.</p>"
        rv = sum(PRICE[i] * c for i, c in q.get("get") or [] if i in PRICE)
        if rv: rw += f'<p data-fmtot="{E(json.dumps(q.get("get") or []))}">The item rewards sell for <b>{"about" if all(i in PRICE for i, _ in q.get("get") or []) else "at least"} <span class="mz">{meso(rv)}</span></b> on the Windia Free Market.</p>'
        # rewards with prices on a page with nothing to bring: the same freshness note the Bring list carries
        if 'data-fmi=' in rw and 'fpnote' not in br_: rw += pnote()
        nx = nextq.get(q["id"], [])
        if nx: rw += "<h3>Opens next</h3><ul>" + "".join(f"<li>{qlink(x)} {('<small>· Lv ' + str(x['lv']) + '+</small>') if x['lv'] else ''}</li>" for x in nx) + "</ul>"
        br = next((x for x in (notes or {}).get("brackets") or [] if x["lo"] <= max(q["lv"], 1) < x["hi"]), None)
        nb = ('<div class="nextbar">' + f'<a href="/quests.html#q-{q["id"]}">Track it in your Quest Log</a>'
              + "".join(f'<a class="alt" href="/quest/{QSLUG[x["id"]]}/">Next: {E(x["n"])}</a>' for x in nx[:2])
              + (f'<a class="alt" href="/training/level-{br["lo"]}-{br["hi"]}/">Where to train at level {br["lo"]} to {br["hi"]}</a>' if br else "") + "</div>")
        # Quest C: the quest in the order you play it, left to right: talk to the NPC, hunt, bring, rewards
        stt = (f"<h2>Talk to {E(q['g'])}</h2>" + st) if st else ""
        if rw and not rw.startswith("<h2>"): rw = "<h2>What's next</h2>" + rw
        b = sec(hd, "head band", "") + lay("quest", [sec(stt, "", "Start"), sec(hu, "", "Hunt"), sec(br_, "", "Bring"), sec(rw, "", "Rewards")], tabs=True) + nb
        b += f'<p class="note">Updated {day_txt(max(built, q.get("upd") or ""))}.</p>' + BOARD_CTA
        crumbs = [("All quests", "/quests/"), (q["n"], f"/quest/{s}/")]
        # a quest that is only talking (nothing to bring, hunt or win) stays out of search unless people found it there
        thin = not (q.get("need") or q.get("kill") or q.get("get") or q.get("get2")) and s not in QKEEP
        write(out, f"quest/{s}", page(itempages.fit_title(qtitle(q), "MapleStory Classic quest guide", "Club FM"), desc, f"/quest/{s}/", crumbs, b, robots="noindex,follow" if thin else None, related=related_quests(q)))
        if not thin: paths.append(f"/quest/{s}/")
        else: quiet.append(f"/quest/{s}/")

    # ---------------------------------------------------------- training guides
    # Rankings come from the damage engine (assets/classic-dmg.js through tools/trainrank.cjs), the same one map.html
    # uses: each job's typical build at the level, maps where it hits and kills reliably, ranked by EXP an hour.
    brackets = (notes or {}).get("brackets") or []
    # Levels 10 to 70 of a job with a build guide: the guide's own character instead (tools/buildrank.cjs), the same
    # answer the guide itself and the page at /training/ give. The rest (Beginners, 71 and up, other builds) stays typical.
    import trainpage
    RANK, GUIDES = {}, {}
    try:
        import subprocess, tempfile
        root = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")
        with tempfile.TemporaryDirectory() as td:
            wf, rf = os.path.join(td, "w.json"), os.path.join(td, "r.json")
            json.dump(world, open(wf, "w", encoding="utf-8"))
            subprocess.run(["node", os.path.join(root, "tools", "trainrank.cjs"), wf, os.path.join(root, "assets", "classic-skills.json"), rf], check=True, timeout=300)
            RANK = json.load(open(rf, encoding="utf-8")).get("builds") or {}
            GUIDES = trainpage.rank(wf)
    except Exception as e:  # noqa: BLE001
        print("training ranks unavailable:", e)
    BY_FAM = {"Beginner": ["Beginner", "Beginner (Maple Island)"],   # the Beginner list leaves the island out; the island's own list after it, for players still there
               "Warrior": ["Warrior", "Fighter", "Page", "Spearman"], "Magician": ["Magician", "Fire Poison Wizard", "Ice Lightning Wizard", "Cleric"],
              "Bowman": ["Bowman", "Hunter", "Crossbowman"], "Thief": ["Thief (claw)", "Thief (dagger)", "Assassin", "Bandit", "Sindit"]}
    # hybrid builds (trainrank.cjs): shown on the class pages only, so the level pages stay one list per job
    HYBRIDS = {"Warrior": ["Warrior (dexless)", "Dexless Fighter", "Dexless Page", "Dexless Spearman"],
               "Magician": ["Magician (LUK)", "LUK Fire Poison Wizard", "LUK Ice Lightning Wizard", "LUK Cleric"],
               "Thief": ["Sindit (dagger at 36)", "Sindit (reset at 40)", "Thief (dexless claw)", "Dexless Assassin", "Thief (dexless dagger)", "Dexless Bandit"]}
    GUIDE_OF = {"Warrior": "warrior", "Fighter": "fighter-sword", "Page": "page-sword", "Spearman": "spearman-spear", "Magician": "magician", "Fire Poison Wizard": "fire-poison",
                "Ice Lightning Wizard": "ice-lightning", "Cleric": "cleric", "Bowman": "bowman", "Hunter": "hunter", "Crossbowman": "crossbowman", "Thief (claw)": "thief",
                "Thief (dagger)": "pure-bandit", "Assassin": "assassin", "Bandit": "pure-bandit", "Sindit": "sindit"}
    def ranked(key, L, n=3):
        own = ((GUIDES.get(GUIDE_OF.get(key)) or {}).get(str(L)) or {}) if L <= trainpage.LAST else {}
        if own.get("maps"):
            return own["skill"]["name"], [[m["map"], m["exp_h"], m["kills_h"], f'{m["casts"]} {"hit" if m["casts"] == 1 else "hits"} per {itempages.shown((MOB.get(m["monster"]) or {}).get("base") or m["monster"])}'] for m in own["maps"][:n]]
        lv = ((RANK.get(key) or {}).get("levels") or {}).get(str(L)) or {}
        return lv.get("atk") or "", (lv.get("top") or [])[:n]
    def rank_list(key, L, n=3):
        atk, top = ranked(key, L, n)
        if not top and any(key in v for v in HYBRIDS.values()) and str(L) in ((RANK.get(key) or {}).get("levels") or {}):
            return f'<h3>{E(key)}</h3><p class="note">Nothing near level {L} passes the bar for this build in typical gear.</p>'
        if not top: return ""
        isl = '<p class="note">Only if you haven\'t sailed from Southperry yet: once you leave Maple Island you can\'t go back.</p>' if key == "Beginner (Maple Island)" else ""
        return (f'<h3>{E(key)} <small class="note">· {E(atk)}</small></h3>{isl}<ol>' +
                "".join(f'<li class="tm">{mnav(p)} <small><span>· </span>{fmt(e)} EXP an hour (est.) · {E(w)}</small></li>' for p, e, k, w in top) + "</ol>")
    def keys_at(L, fams=None):
        out = []
        for f in (["Beginner"] if L < 10 else []) + (fams or ["Warrior", "Magician", "Bowman", "Thief"]):
            for k in BY_FAM[f] + (HYBRIDS.get(f, []) if fams else []):
                info = RANK.get(k) or {}
                if str(L) in (info.get("levels") or {}): out.append(k)
        return out
    def pick_html(p, st, dmg, hit, cost, L, why=""):
        m = M[p]
        if m.get("rate_was"): why = (why + " " if why else "") + cut_txt(m)
        if m.get("mobs_was"): why = (why + " " if why else "") + mobs_txt(m)
        if m.get("rate_fixed"): why = (why + " " if why else "") + fix_txt(m)
        mobs = "".join(mobcard(n, f" ×{c}") for n, c in sorted(m["mobs"], key=lambda x: -x[1]) if n in MOB and not MOB[n].get("boss"))
        return (f'<div class="pick"><h3>{mlink(p)}{navbtn(p)}</h3><p class="note">{E(m.get("region") or "")}{" · nearest town " + mlink(m["near"]) if m.get("near") else ""} · {st["n"]} spawn points{(" · slow respawns: " + timers(m)) if timers(m) else ""}</p>'
                + (f"<p>{E(why)}</p>" if why else "") + f'<div class="mobs">{mobs}</div>'
                f'<p class="note">Touch from {blink(st["worst"])}: about {fmt(dmg)} damage at level {L} in typical gear, hits {round(hit * 100)}% of the time, about {worlds(lambda w, P, _: f"{mzf(cost * (HP if w == 'Windia' else HPZ)[1])} of {E((HP if w == 'Windia' else HPZ)[0])}", "span")} each.</p></div>')
    BAR = '<p class="note"><b>Typical gear estimates.</b> To level 70: the weapon, stats and skill points of the job\'s <a href="/builds/">build guide</a>. After that: a clean shop weapon and the usual stats. Every map shown lets that build land 80% of its attacks or more and kill each common monster in 8 s or less. <a href="/map.html#train">Enter your own build</a> for your numbers.</p>'
    # a patch changed these monsters' defense without publishing the numbers: say the ranks use the old values
    _dn = sorted(n for n, v in MOB.items() if v.get("defnew") and not v.get("base") and not v.get("region"))
    if _dn:
        BAR += (f'<p class="note"><b>{datetime.date.fromisoformat(MOB[_dn[0]]["defnew"]).strftime("%b %-d")} update.</b> Defense changed on {len(_dn)} monsters '
                f'({E(", ".join(_dn))}) without published numbers. Maps with them are ranked on the old defense until the new game data is out.</p>')
    tr_links = []
    for br in brackets:
        lo, hi = br["lo"], br["hi"]; L = (lo + min(hi, lo + 15)) // 2
        picks = {x["map"]: x for x in br.get("picks") or []}
        s = f"level-{lo}-{hi}"
        b = (f"<h1>Where to train from level {upto(lo, hi)} in MapleStory Classic</h1><p class=\"sub\">Best training spots and grinding maps for level "
             + (f"{lo}, {L}, {hi - 1} and in between" if hi - lo <= 15 else upto(lo, hi)) + f" · every job · updated {built_txt}</p>")
        b += "".join(f'<div class="tip">{E(t)}</div>' for t in br.get("tips") or [])
        hd, b = b, "<h2>Players recommend</h2>"
        for x in br.get("picks") or []:
            if x["map"] not in M: continue
            st = stats(M[x["map"]])
            if not st: continue
            dmg, hit = touch(MOB[st["worst"]], L, "Bowman")
            b += pick_html(x["map"], st, dmg, hit, dmg * hit, L, x["why"] + (f" Best for: {', '.join(x['classes'])}." if x.get("classes") else ""))
        rk = f"<h2>Best maps for each job at level {L}</h2>" + BAR + "".join(rank_list(k, L) for k in keys_at(L))
        hd += "<p><b>By class:</b> " + " · ".join(f'<a href="/training/{c.lower()}/">{c}</a>' for c in CLASSES) + "</p>"
        # wide: the players' picks on the left (two across on big screens), each job's best maps on the right
        b = sec(hd, "head band1", "") + lay("train", [sec(b, "picks", "Players recommend"), sec(rk, "", "Best by job")], tabs=True)
        crumbs = [("Training guides", "/training/"), (f"Level {upto(lo, hi)}", f"/training/{s}/")]
        desc = f"Where to train at level {lo} to {hi} in MapleStory Classic: " + ", ".join(list(picks)[:3]) + f" and the best training spots for every job at level {L}, with EXP an hour, monsters and potion costs."
        write(out, f"training/{s}", page(itempages.fit_title(f"MapleStory Classic training spots, level {lo} to {hi}", "Club FM"), desc, f"/training/{s}/", crumbs, b)); paths.append(f"/training/{s}/")
        tr_links.append((lo, hi, s, list(picks)[:3]))
    for cls in CLASSES:
        b = f"<h1>{cls} training guide for MapleStory Classic</h1><p class=\"sub\">Where a {cls.lower()} should train at every level · updated {built_txt}</p>"
        b += BAR + ("<p class=\"note\">Mages hit magic defense and use elements: maps differ by 2nd job.</p>" if cls == "Magician" else "<p class=\"note\">Physical attacks hit weapon defense: high-defense monsters like Iron Hogs are slow for every physical job.</p>")
        bs = ""
        for br in brackets:
            lo, hi = br["lo"], br["hi"]; L = (lo + min(hi, lo + 15)) // 2
            bs += sec(f'<h2>Level {upto(lo, hi)} <small class="note">· shown for level {L}</small></h2>' + "".join(rank_list(k, L) for k in keys_at(L, [cls]))
                      + f'<p class="note"><a href="/training/level-{lo}-{hi}/">All of level {upto(lo, hi)}</a></p>')
        # each level bracket a card, as many across as fit
        b = sec(b, "head band1", "") + f'<div class="lay lay-brk">{bs}</div>'
        crumbs = [("Training guides", "/training/"), (cls, f"/training/{cls.lower()}/")]
        write(out, f"training/{cls.lower()}", page(itempages.fit_title(f"{cls} training guide, every level", "MapleStory Classic", "Club FM"),
                                                    f"Where a {cls} should train in MapleStory Classic from level 1 to 100, by 2nd job: the best maps at each level with EXP an hour.", f"/training/{cls.lower()}/", crumbs, b))
        paths.append(f"/training/{cls.lower()}/")

    # ---------------------------------------------------------- hubs
    # /training/: pick a class, a job and a level (assets/train.js). The plain list stays under it for search engines and
    # readers without scripts. Each guide's levels are a file of their own, loaded when its job is picked.
    def train_page(plain):
        def info(n):
            m = M[n]; mm = m.get("mm"); pts = []; sz = "3 / 1"
            if mm:
                w, h = mm[3], mm[4]; sz = f"{w} / {h}"
                pts = sorted({(round((x + mm[0]) / w * 100), round((y + mm[1]) / h * 100)) for _, x, y in (m.get("mobpos") or [])[:60]})
            mobs = [(x, c) for x, c in sorted(m["mobs"], key=lambda x: -x[1]) if x in MOB and not MOB[x].get("boss") and not MOB[x].get("variant")][:3]
            return [MSLUG[n], n, m.get("near") or "", m.get("region") or "", m["id"] if mm else 0, sz, [list(p) for p in pts if 0 <= p[0] <= 100 and 0 <= p[1] <= 100],
                    [[MOB[x].get("id") if sprite_url(x) else 0, itempages.shown(x), c, MOB[x]["lv"], MOB[x]["hp"], MOB[x]["exp"]] for x, c in mobs]]
        rows = [{r["item"]: r for r in (sm.get("rows") or []) if isinstance(r, dict) and r.get("item")} for sm in (summary, zenith or {})]
        built_files = trainpage.files(GUIDES, M, MOB, MSLUG, lambda n: [price_marks(x.get(n)) for x in rows], info)
        if not all(s in built_files for s, *_ in trainpage.JOBS) or not all(c in built_files for c in trainpage.CLASS):
            print("training page: a build guide is missing, kept the plain list"); return plain
        beg, names = {}, []
        def at(n):
            if n not in names: names.append(n)
            return names.index(n)
        def first(key, L): return [[at(p), e, re.sub(r"^.*?: (\d+) casts? per ", lambda m: m[1] + (" hit" if m[1] == "1" else " hits") + " per ", w.split(" · ")[0])] for p, e, k, w in ((((RANK.get(key) or {}).get("levels") or {}).get(str(L)) or {}).get("top") or [])[:3]]
        for L in range(1, 10): beg[L] = [first("Beginner", L), first("Beginner (Maple Island)", L)]
        data = {"at": [summary.get("at") or 0, (zenith or {}).get("at") or 0], "jobs": trainpage.write(out, built_files), "beg": beg, "maps": [info(n) for n in names],
                "tips": [[br["lo"], br["hi"], (br.get("tips") or [""])[0]] for br in brackets], "ranges": [[lo, hi, s, p] for lo, hi, s, p in tr_links],
                "more": [[t, notes[k]] for t, k in (("Potions and money", "economy"), ("Party play", "party")) if (notes or {}).get(k)]}
        return f'{TRAIN_HEAD}<div id="tg">{plain}</div><p id="tsay" role="status"></p><script type="application/json" id="tgd">{json.dumps(data, separators=(",", ":"), ensure_ascii=False).replace("</", "<" + chr(92) + "/")}</script>'
    b = "<h1>MapleStory Classic training guide</h1><p class=\"sub\">Training spots and where to train at every level, for every class · updated " + built_txt + "</p>"
    b += "<p>From the game files and the MapleStory Classic Wiki: monsters, spawns, respawn times and elements. Maps ranked by EXP an hour for each job's typical build, only where it hits and kills reliably.</p>"
    b += "<h2>Best spots by level</h2><div class=\"toplv\">" + "".join(f'<a href="/training/{s}/"><b>Level {upto(lo, hi)}</b><span>{E(", ".join(p))}</span><i aria-hidden="true">›</i></a>'  for lo, hi, s, p in tr_links) + "</div>"
    b += "<h2>By class</h2><div class=\"tiles\">" + "".join(f'<a class="tile" href="/training/{c.lower()}/"><b>{c}</b><small>Best maps, builds and skills at every level</small></a>' for c in CLASSES) + "</div>"
    if notes and notes.get("economy"): b += "<h2>Potions and money</h2><ul>" + "".join(f"<li>{E(t)}</li>" for t in notes["economy"]) + "</ul>"
    if notes and notes.get("party"): b += "<h2>Party play</h2><ul>" + "".join(f"<li>{E(t)}</li>" for t in notes["party"]) + "</ul>"
    b += '<p style="margin-top:16px"><a href="/map.html#train">Your level, your class: get a personal list</a></p>'
    b = train_page(b) if GUIDES else b
    write(out, "training", page(itempages.fit_title("MapleStory Classic training spots by level, 1 to 100", "Club FM"), "Where to train in MapleStory Classic at every level and for every class: the best training spots and grinding maps by job with EXP an hour, monsters and potion costs.", "/training/", [("Training guide", "/training/")], b)); paths.append("/training/")

    regions = {}
    for p, m in M.items(): regions.setdefault(m.get("region") or "Other", []).append(p)
    b = "<h1>MapleStory Classic maps</h1><p class=\"sub\">" + f"{len(M)} maps with minimaps, hidden portals, monsters and exits · updated {built_txt}</p>"
    hidc = sum(1 for m in M.values() for x in m["portals"] if x[1] == "hidden")
    b += ('<p class="mfind"><span class="fmq"><input id="mq" type="search" placeholder="Find a map" aria-label="Find a map" autocomplete="off"><button type="button" class="fmclr" aria-label="Clear the search">Clear</button></span> <a href="/map.html#maps">Map browser</a></p>'
          '<p class="note" id="mnone" hidden>No map by that name.</p>')
    for r in sorted(regions, key=lambda r: -len(regions[r])):
        b += f"<h2>{E(r)} <small>{len(regions[r])}</small></h2><div class=\"mlist\">" + "".join(
            f'<a href="/map/{MSLUG[p]}/"><b>{E(p)}</b>{"<small>Lv " + str(M[p]["lv"][0]) + "+</small>" if M[p].get("lv") and M[p]["lv"][0] else ""}</a>' if p in MSLUG else f'<span><b>{E(p)}</b></span>' for p in sorted(regions[r])) + "</div>"
    b += MAPFIND
    write(out, "maps", page("MapleStory Classic maps, hidden portals and monsters · Club FM", f"Every MapleStory Classic map: in-game minimaps, {hidc} hidden portals, monsters, NPCs and exits.", "/maps/", [("Maps", "/maps/")], b)); paths.append("/maps/")

    mons = sorted([n for n in MOB if n in BSLUG and not MOB[n].get("variant") and f"/monster/{BSLUG[n]}/" in paths], key=lambda n: (MOB[n]["lv"], n))
    b = f"<h1>MapleStory Classic monsters</h1><p class=\"sub\">{len(mons)} monsters with stats, drops and where to find them · updated {built_txt}</p><div class=\"mobs\">" + "".join(mobcard(n) for n in mons) + "</div>"
    write(out, "monsters", page("All MapleStory Classic monsters · drops, stats and locations · Club FM", "Every MapleStory Classic monster: level, HP, EXP, drops with rates and Free Market value, and the maps they spawn on.", "/monsters/", [("Monsters", "/monsters/")], b)); paths.append("/monsters/")

    areas = {}
    for q in QS: areas.setdefault(q.get("a") or "Other", []).append(q)
    # quests read from the game files carry the day they were read (upd): a list holding them is as new as they are
    def qupd(qs): return day_txt(max([built] + [q.get("upd") or "" for q in qs]))
    b = f"<h1>MapleStory Classic quests</h1><p class=\"sub\">{len(QS)} quests with what to bring, what to hunt and the rewards · updated {qupd(QS)}</p>"
    b += '<p><a href="/quests.html">The Quest Log</a> shows what is open at your level and tracks what you have done.</p>'
    # tiles with a level filter and a finder (the owner OK'd the mockup Dec 1 2026); every quest stays a plain link for search
    def qtile(q):
        bits = ([f"From {q['g']}"] if q.get("g") else []) + ([f"{q['exp']:,} EXP"] if q.get("exp") else []) + (["Event ended"] if q.get("ended") else [])
        find = " ".join([q["n"], q.get("g") or "", a] + [x[0] for x in (q.get("need") or []) if x] + [x[0] for x in (q.get("get") or []) if x]).lower()
        return (f'<a class="tile{" ended" if q.get("ended") else ""}" href="/quest/{QSLUG[q["id"]]}/" data-lv="{q["lv"] or 0}" data-f="{E(find)}">'
                + (f'<span class="lvb">Lv {q["lv"]}</span>' if q["lv"] else '') + f'<b>{E(q["n"])}</b>' + (f'<small>{E(" · ".join(bits))}</small>' if bits else '') + '</a>')
    QF_BANDS = [(1, 10), (10, 20), (20, 30), (30, 40), (40, 50), (50, 70), (70, 200)]
    QF_BANDS = [(lo, hi) for lo, hi in QF_BANDS if any(lo <= max(q["lv"], 1) < hi for q in QS)]
    b += ('<div class="qf"><span class="fmq"><input type="search" id="qfind" placeholder="Find a quest, NPC or item" aria-label="Find a quest, NPC or item" autocomplete="off" maxlength="60"><button type="button" class="fmclr" aria-label="Clear the search">Clear</button></span>'
          '<div class="chips" role="group" aria-label="Level"><button type="button" aria-pressed="true" data-lo="0" data-hi="999">All levels</button>'
          + "".join(f'<button type="button" aria-pressed="false" data-lo="{lo}" data-hi="{hi}">{upto(lo, hi) if hi < 200 else str(lo) + "+"}</button>' for lo, hi in QF_BANDS) + '</div></div><p class="qnone" id="qnone" hidden>No quest matches. Try another word or level.</p>')
    for a in sorted(areas, key=lambda a: -len(areas[a])):
        b += f"<section class=\"qarea\"><h2>{E(a)} <small>{len(areas[a])}</small></h2><div class=\"tiles\">" + "".join(qtile(q) for q in sorted(areas[a], key=lambda q: (q["lv"], q["n"]))) + "</div></section>"
    b += ("<script>(function(){var f=document.getElementById('qfind'),cs=document.querySelectorAll('.chips button'),lo=0,hi=999;"
          "function run(){var w=(f.value||'').toLowerCase().trim().split(/\\s+/).filter(Boolean),any=0;"
          "document.querySelectorAll('.qarea').forEach(function(sec){var n=0;sec.querySelectorAll('.tile').forEach(function(t){var l=Math.max(+t.dataset.lv||0,1),s=t.dataset.f,ok=l>=lo&&l<hi&&w.every(function(x){return s.indexOf(x)>-1});t.hidden=!ok;if(ok)n++});"
          "sec.hidden=!n;var c=sec.querySelector('h2 small');if(c)c.textContent=n;any+=n});document.getElementById('qnone').hidden=!!any}"
          "f.addEventListener('input',run);cs.forEach(function(c){c.addEventListener('click',function(){cs.forEach(function(x){x.setAttribute('aria-pressed',x===c)});lo=+c.dataset.lo;hi=+c.dataset.hi;run()})})})();</script>")
    QBANDS = [(1, 10), (10, 20), (20, 30), (30, 40), (40, 50), (50, 70), (70, 200)]
    # only bands that have quests get a page, so only those are linked (level 70 and up had none yet: a dead link)
    QBANDS = [(lo, hi) for lo, hi in QBANDS if any(lo <= max(q["lv"], 1) < hi and not q.get("ended") for q in QS)]
    b += '<p><b>By level:</b> ' + " · ".join(f'<a href="/quests/level-{lo}-{hi}/">{upto(lo, hi) if hi < 200 else str(lo) + "+"}</a>' for lo, hi in QBANDS) + ' · <a href="/crafting/">Crafting recipes</a></p>'
    write(out, "quests", page("All MapleStory Classic quests · items, monsters and rewards · Club FM", "Every MapleStory Classic quest: level, who gives it, the items to bring, monsters to hunt and the rewards.", "/quests/", [("Quest guides", "/quests/")], b)); paths.append("/quests/")

    # ---------------------------------------------------------- a quest that changed name keeps its earlier address
    # (tools/questnames.py lists earlier names in "was"): a small forwarding page, never over another quest's page
    taken = set(QSLUG.values())
    for q in QS:
        for old in q.get("was") or []:
            for s_old in (slug(old), f"{slug(old)}-{q['id']}"):
                if s_old in taken: continue
                taken.add(s_old)
                to = f"/quest/{QSLUG[q['id']]}/"
                write(out, f"quest/{s_old}", f'<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>{E(q["n"])} · Club FM</title>'
                      f'<meta name="robots" content="noindex"><link rel="canonical" href="https://maplefm.gg{to}"><meta http-equiv="refresh" content="0; url={to}">'
                      f'</head><body><p>This quest is now called <a href="{to}">{E(q["n"])}</a>.</p></body></html>')
                quiet.append(f"/quest/{s_old}/")   # kept, but not in the sitemap

    # ---------------------------------------------------------- quests by level: what people search for ("maplestory classic quests level 30")
    def qcost(q, P):   # what the priced items cost, with a + when some have no price yet
        need = q.get("need") or []; t = sum(P[i] * c for i, c in need if i in P)
        return f'<span class="mz">{meso(t)}{"" if all(i in P for i, _ in need) else "+"}</span>' if t else ""
    for lo, hi in QBANDS:
        band = sorted([q for q in QS if lo <= max(q["lv"], 1) < hi and not q.get("ended")], key=lambda q: (-(q.get("exp") or 0), q["n"]))
        if not band: continue
        lab = f"level {lo} to {hi}" if hi < 200 else f"level {lo} and up"
        table = worlds(lambda w, P, _: f"<table class=\"rows\"><tr><th>Quest</th><th>EXP</th><th>Buy it all in {w}</th></tr>" + "".join(
            f'<tr><td>{qlink(q)}<br><small>Lv {q["lv"]} · {E(q["g"])}{(" · " + E(q.get("town"))) if q.get("town") else ""}</small></td><td class="n">{fmt(q.get("exp"))}</td>'
            f'<td class="n">{"–" if q.get("src") == "game" and not q.get("need") and not q.get("kill") else "talk only" if not q.get("need") and not q.get("kill") else (qcost(q, P) or "gather")}</td></tr>' for q in band) + "</table>"
            + f'<p class="note">{w} prices{ASOF[w]}.' + (" A + means at least: some of the items have no price yet." if any("+" in qcost(q, P) for q in band) else "") + "</p>")
        b = (f"<h1>MapleStory Classic quests for {lab}</h1><p class=\"sub\">{len(band)} quests, most EXP first · updated {qupd(band)}</p>"
             f'<p>Tap a quest for what to bring, crafted items broken down to base materials, and rewards. <a href="/quests.html">Track them in your Quest Log</a>.</p>'
             + table
             + '<p class="note">' + " · ".join(f'<a href="/quests/level-{a}-{z}/">Level {a} to {z if z < 200 else str(a) + "+"}</a>'.replace(f"{a} to {a}+", f"{a}+") for a, z in QBANDS if (a, z) != (lo, hi)) + "</p>")
        top = ", ".join(q["n"] for q in band[:3])
        write(out, f"quests/level-{lo}-{hi}", page(itempages.fit_title(f"MapleStory Classic quests for {lab}", "best EXP", "Club FM"),
              f"Every MapleStory Classic quest for {lab}, most EXP first: {top}. Items to bring, crafted materials and rewards.", f"/quests/level-{lo}-{hi}/", [("Quest guides", "/quests/"), (lab.capitalize(), f"/quests/level-{lo}-{hi}/")], b))
        paths.append(f"/quests/level-{lo}-{hi}/")

    # ---------------------------------------------------------- crafting recipes, all together and by profession
    # A plain table for search engines and readers without scripts; assets/craft.js draws the list over it, with what the
    # materials cost and what the result sells for. Its prices are both worlds' of this moment, and today's replace them.
    profs = {}
    for n, g in ITEMS.items():
        for r in g.get("c") or []: profs.setdefault(r[0], []).append((n, r))
    if profs:
        for recs in profs.values(): recs.sort(key=lambda x: (x[1][1], x[0]))
        data = json.dumps(craft_data(profs, IDS, DBID, ITEMPAGE, [summary, zenith or {}], ITEMS), separators=(",", ":"), ensure_ascii=False).replace("</", "<\\/")
        def craft(pf, body):
            return f'{CRAFT_HEAD}<div id="cr" data-p="{E(pf)}">{body}</div><script type="application/json" id="crd">{data}</script>'
        for pf, recs in profs.items():
            rows = "".join(f'<tr><td>{ilink(n)}{(" ×" + str(r[4])) if (r[4] or 1) > 1 else ""}<br><small>Lv {r[1]}{(" · catalyst " + E(itempages.shown(r[5][0]))) if r[5] else ""}</small></td>'
                           f'<td>{"<br>".join(ilink(i, c) for i, c in r[2])}</td><td class="n">{mzs(r[3]) if r[3] else "free"}</td></tr>' for n, r in recs)
            ps = slug(pf)
            b = (f"<h1>MapleStory Classic {E(pf)} recipes</h1><p class=\"sub\">{len(recs)} recipes by crafting level · updated {built_txt}</p>"
                 f"<table class=\"rows\"><tr><th>Makes</th><th>Needs</th><th>Fee</th></tr>{rows}</table>"
                 + '<p class="note">' + " · ".join(f'<a href="/crafting/{slug(x)}/">{E(x)}</a>' for x in sorted(profs) if x != pf) + "</p>")
            write(out, f"crafting/{ps}", page(itempages.fit_title(f"{pf} recipes", "MapleStory Classic crafting", "Club FM"),
                  f"Every MapleStory Classic {pf} recipe: the materials and what they cost, crafting level, fee and what the result sells for.", f"/crafting/{ps}/", [("Crafting", "/crafting/"), (pf, f"/crafting/{ps}/")], craft(pf, b)))
            paths.append(f"/crafting/{ps}/")
        b = (f"<h1>MapleStory Classic crafting recipes</h1><p class=\"sub\">{sum(len(v) for v in profs.values())} recipes in {len(profs)} professions · updated {built_txt}</p><div class=\"tiles\">"
             + "".join(f'<a class="tile" href="/crafting/{slug(pf)}/"><b>{E(pf)}</b><small>{len(recs)} recipes</small></a>' for pf, recs in sorted(profs.items())) + "</div>"
             + '<p>Quests that need a crafted item show the whole recipe down to base materials in the <a href="/quests.html">Quest Log</a>.</p>')
        write(out, "crafting", page("MapleStory Classic crafting recipes · every profession · Club FM", "Every MapleStory Classic crafting recipe: the materials and what they cost, crafting level, fee and what the result sells for.", "/crafting/", [("Crafting", "/crafting/")], craft("", b)))
        paths.append("/crafting/")

    open(os.path.join(out, "item", "world.css"), "w").write(CSS + "\n")
    # pages for things that left the data go away, so nothing stale sits in search
    keep = {x.strip("/") for x in paths + quiet} | ({"training/data"} if GUIDES else set())      # /training/'s own files
    for root in ("map", "monster", "quest", "training"):
        rd = os.path.join(out, root)
        if not os.path.isdir(rd): continue
        for s in os.listdir(rd):
            if f"{root}/{s}" not in keep and os.path.isdir(os.path.join(rd, s)): shutil.rmtree(os.path.join(rd, s))
    # every monster's sprite, level, page and busiest map, small enough for the board to load for "Dropped by"
    mobs_out = {}
    for n, mb in MOB.items():
        if not mb.get("id") or n not in BSLUG: continue
        best = max(homes.get(n, []), key=lambda x: x[1], default=None)
        # 5: mesos a kill [min, max, chance %, "wiki" measured or "reported" by players]; 6: drops with a measured rate [[item, %]]
        if mb.get("variant"): continue
        mz = list(MESOS.get(n) or [])[:4] or 0
        rated = [[i, r] for i, r, qo in drops.get(n, []) if r and not qo and i != "Meso"]
        mrate = [r for i, r, qo in drops.get(n, []) if i == "Meso" and r]
        if mz and not mz[2]: mz[2] = round(mrate[0]) if mrate else 70     # how often mesos drop at all: the wiki's kill counts, else about 70%
        mobs_out[n] = [mb["id"], mb.get("lv") or 0, BSLUG[n], best[0] if best else "", MSLUG.get(best[0], "") if best else "", mz, rated]
    os.makedirs(os.path.join(out, "data"), exist_ok=True)
    json.dump(mobs_out, open(os.path.join(out, "data", "mobs.json"), "w", encoding="utf-8"), separators=(",", ":"), ensure_ascii=False)
    def _sum(pairs):
        t = {}
        for p, c in pairs: t[p] = t.get(p, 0) + c
        return t
    # data/play.json: what the Quests and Training pages link to (quest guide pages, where monsters live, where NPCs stand)
    play = {"q": {str(q["id"]): QSLUG[q["id"]] for q in QS},
            "mob": {n: [BSLUG[n], [[p, MSLUG[p]] for p, c in sorted(_sum(homes.get(n, [])).items(), key=lambda x: -x[1])[:3]]] for n in MOB if n in BSLUG and (not MOB[n].get("boss") or homes.get(n))},
            "npc": {n: [[p, MSLUG[p]] for p in ps[:2]] for n, ps in npc_at.items()},
            "top": [[lo, p] for lo, hi, s, p in tr_links]}
    os.makedirs(os.path.join(out, "data"), exist_ok=True)
    with open(os.path.join(out, "data", "play.json"), "w", encoding="utf-8") as f: json.dump(play, f, separators=(",", ":"), ensure_ascii=False)
    return paths, QSLUG, BSLUG, MSLUG


if __name__ == "__main__":
    sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
    w, g, s, n, out = sys.argv[1:6]; z = sys.argv[6] if len(sys.argv) > 6 else ""
    ld = lambda p, d: json.load(open(p, encoding="utf-8")) if os.path.exists(p) else d
    paths = build(ld(w, {}), ld(g, {}), ld(s, {}), ld(n, {}), out, ld(z, {}))[0]
    print(len(paths), "world pages")
