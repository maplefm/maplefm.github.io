// Builds one self-contained HTML file that runs the release candidate's equipment view (assets/equip-view.js, the
// evidence rules and the registry) offline, on recorded test-market copies (made-up seller names) plus a few clearly
// marked made-up copies, next to pictures of today's card.  node tests/preview/build-equip-preview.cjs <pack.json> <out.html> [before.png ...]
"use strict";
const fs = require("fs"), path = require("path");
const R = path.join(__dirname, "..", ".."), [, , PACK, OUT, ...BEFORE] = process.argv;
const rd = (p) => fs.readFileSync(path.join(R, p), "utf8");
const safe = (s) => s.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");
const pack = JSON.parse(fs.readFileSync(PACK, "utf8")), reg = JSON.parse(rd("data/equip-registry.json"));
// only the registry entries the preview's items need (the site loads the whole file)
const names = new Set(); Object.values(pack.worlds).forEach((w) => Object.keys(w.items).forEach((n) => names.add(n)));
const slimReg = Object.assign({}, reg, { items: Object.fromEntries(Object.entries(reg.items).filter(([, r]) => names.has(r.name))) });
// made-up copies, so the preview shows what the view does with a 12 and a 15 ATT glove and prices past 100M.
// Every one is marked "made-up" where it is listed; none comes from any real market.
const H = 36e5, X = (o) => Object.assign({ q: 1, st: "up", c: 1, r: "FM1", sh: "made-up", chat: false, b: false, nu: false, wh: "made-up copy for this preview" }, o);
const wg = pack.worlds.windia.items["Work Gloves"];
wg.buy.unshift(X({ u: 150000000, d: -2 * H, s: "Example seller A", x: { ATT: 15, WDEF: 6, CRIT: 1, SLOTS: 0, UP: 5 }, sp: 5, su: 5 }),
               X({ u: 85000000, d: -5 * H, s: "Example seller B", x: { ATT: 12, WDEF: 6, CRIT: 1, SLOTS: 1, UP: 4 }, sp: 4, su: 4 }),
               X({ u: 5000000, d: -1 * H, s: "Example seller C", x: { WDEF: 6 }, sp: null, su: null }));
wg.sales.unshift(X({ u: 80000000, d: -26 * H, st: "sold", s: "Example seller D", x: { ATT: 12, WDEF: 6, CRIT: 1, SLOTS: 0, UP: 5 }, sp: 5, su: 5 }),
                 X({ u: 82500000, d: -50 * H, st: "sold", s: "Example seller E", x: { ATT: 12, WDEF: 6, CRIT: 1, SLOTS: 0, UP: 5 }, sp: 5, su: 5 }),
                 X({ u: 88000000, d: -74 * H, st: "sold", s: "Example seller F", x: { ATT: 12, WDEF: 6, CRIT: 1, SLOTS: 0, UP: 5 }, sp: 5, su: 5 }));
const before = BEFORE.filter((f) => fs.existsSync(f)).map((f) => ({ cap: path.basename(f, ".png").replace(/-/g, " "), src: "data:image/png;base64," + fs.readFileSync(f).toString("base64") }));
const html = `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>MapleFM equipment view preview (Cycle 6 release candidate)</title>
<style>
:root{--panel:#fff;--panel2:#f5f1fc;--th:#f9f6fe;--line:#e8e1f4;--line2:#d7cbec;--ink:#1d1430;--muted:#6a6184;--white:#fff;--accent:#6d3fd1;--accent2:#9b6cf0;--accent-soft:#f1eafe;--accent-ink:#4c22a6}
@media (prefers-color-scheme:dark){:root{--panel:#161025;--panel2:#1e1732;--th:#191329;--line:#2a2242;--line2:#3a2f58;--ink:#ece8f7;--muted:#a49bc0;--white:#1e1732;--accent:#a57cff;--accent2:#c4a6ff;--accent-soft:#251a40;--accent-ink:#cbb4ff}}
body{margin:0;background:var(--panel2);color:var(--ink);font:14.5px Inter,system-ui,-apple-system,Segoe UI,sans-serif}
.top{position:sticky;top:0;z-index:20;background:var(--panel);border-bottom:1px solid var(--line);padding:10px 16px}
.top h1{margin:0 0 4px;font:700 18px Outfit,Inter,sans-serif}.top p{margin:0 0 8px;color:var(--muted);font-size:13px}
.ctl{display:flex;flex-wrap:wrap;gap:8px 12px;align-items:center}
.ctl select,.ctl input,.ctl button{font:14px Inter,sans-serif;min-height:36px;border:1px solid var(--line2);border-radius:10px;padding:4px 10px;background:var(--panel);color:var(--ink)}
.ctl input{min-width:220px}.ctl button[aria-pressed=true]{background:var(--accent);color:#fff;border-color:var(--accent)}
main{max-width:1180px;margin:14px auto;padding:0 12px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:16px}
.card h3{margin:0;font:700 20px Outfit,Inter,sans-serif}.base{color:var(--muted);margin:2px 0 6px}
.before img{max-width:100%;border:1px solid var(--line);border-radius:12px;display:block;margin:8px 0 18px}
.before figcaption{color:var(--muted);font-size:13px}
.madeup{display:inline-block;margin-left:6px;font:600 12px Inter,sans-serif;color:#a3341f}
</style></head><body>
<div class="top"><h1>Equipment view preview</h1>
<p>Cycle 6 release candidate, offline. Copies come from a recorded test market with made-up seller names, plus six made-up Work Gloves copies (12 and 15 ATT, one partial read) marked "made-up copy". Not live prices.</p>
<div class="ctl"><label>World <select id="world"><option value="windia">Windia</option><option value="zenith">Zenith</option></select></label>
<label>Item <select id="item"></select></label>
<input id="q" type="search" placeholder="Try: 10+ att work gloves" aria-label="Search">
<button type="button" id="bA" aria-pressed="true">New view</button><button type="button" id="bB" aria-pressed="false">Today's card (pictures)</button></div></div>
<main><div class="card" id="after"><h3 id="nm"></h3><p class="base" id="bs"></p><div id="host"></div></div>
<div class="before" id="before" hidden>${before.map((b) => `<figure><figcaption>${b.cap}</figcaption><img alt="${b.cap}" src="${b.src}"></figure>`).join("") || "<p>No pictures included.</p>"}</div></main>
<script>window.__EQREG=${safe(JSON.stringify(slimReg))};window.__PACK=${safe(JSON.stringify(pack))};</script>
<script>${safe(rd("assets/equip-evidence.js"))}</script>
<script>${safe(rd("assets/equip-registry.js"))}</script>
<script>${safe(rd("assets/equip-view.js"))}</script>
<script>
(function () {
  "use strict";
  var PACK = window.__PACK, W = "windia", NAME = "Work Gloves", NOW = Date.now();
  function short(n) { if (n > 0 && n < 10 && Math.round(n) !== n) return String(Math.round(n * 100) / 100); n = Math.round(n); var t = function (s) { return s.indexOf(".") < 0 ? s : s.replace(/0+$/, "").replace(/\\.$/, ""); };
    return n >= 999.5e6 ? t((n / 1e9).toFixed(2)) + "B" : n >= 999.5e3 ? t((n / 1e6).toFixed(n >= 9.95e6 ? 1 : 2)) + "M" : n >= 1e4 ? t((n / 1e3).toFixed(n >= 99.95e3 ? 0 : 1)) + "K" : n.toLocaleString("en-US"); }
  function ago(t) { var m = Math.max(0, Math.round((Date.now() - t) / 6e4)); if (m < 1) return "just now"; if (m < 60) return m + "m ago"; var h = Math.round(m / 60); return h < 48 ? h + "h ago" : Math.round(h / 24) + "d ago"; }
  function el(t, c, x) { var e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; }
  var WORDS = { att: "ATT", attack: "ATT", watk: "ATT", matt: "MATT", "magic att": "MATT", crit: "CRIT", acc: "ACC", str: "STR", dex: "DEX", int: "INT", luk: "LUK" };
  function statQuery(q) {
    var s = " " + String(q || "").toLowerCase() + " ", f = { stats: [], clean: / clean /.test(s), slots: null }, m;
    var re = /\\s(\\d{1,3})(\\+)?\\s*(att|attack|watk|matt|magic att|crit|acc|str|dex|int|luk)(?=\\s)|\\s(att|attack|watk|matt|crit|acc|str|dex|int|luk)\\s*(\\d{1,3})(\\+)?(?=\\s)/g;
    while ((m = re.exec(s))) f.stats.push(m[1] ? { k: WORDS[m[3]], v: +m[1], ge: !!m[2] } : { k: WORDS[m[4]], v: +m[5], ge: !!m[6] });
    f.rest = s.replace(re, " ").replace(/ clean /, " ").trim();
    return f.stats.length || f.clean ? f : null;
  }
  function item() { var it = PACK.worlds[W].items[NAME]; return it; }
  function toBoard(l) { var o = Object.assign({}, l); o.t = NOW + l.d; o.so = l.st === "sold"; return o; }
  var S = {
    D: function () { return null; }, BSTATS: ["ATT", "MATT", "STR", "DEX", "INT", "LUK", "HP", "MP", "WDEF", "MDEF", "ACC", "AVOID", "SPEED", "JUMP", "CRIT", "CRITDMG"],
    fullBase: function (n) { return { s: PACK.worlds[W].items[n].base || {} }; }, valueOrder: function (n) { return PACK.worlds[W].items[n].vo.slice(); },
    keyStat: function (n) { return PACK.worlds[W].items[n].key; }, isWeapon: function (n) { return PACK.worlds[W].items[n].wep; },
    scrollsPassed: function (n, l) { return l.sp == null ? null : l.sp; }, slotsUsed: function (n, l) { return l.su == null ? null : l.su; },
    where: function (l) { return l.wh || "location not read"; }, sellerEl: function (l) { var s = el("span", null, l.s || "name not read"); if (l.sh === "made-up") s.appendChild(el("span", "madeup", "made-up copy")); return s; },
    statQuery: statQuery, critLine: function (n, k) { return k; }, short: short, ago: ago, el: el, world: function () { return W === "zenith" ? "Zenith" : "Windia"; }
  };
  window.FMEQ.init(S);
  function fill() {
    var sel = document.getElementById("item"); sel.textContent = "";
    Object.keys(PACK.worlds[W].items).forEach(function (n) { var o = el("option", null, n); o.value = n; if (n === NAME) o.selected = true; sel.appendChild(o); });
    if (!PACK.worlds[W].items[NAME]) NAME = Object.keys(PACK.worlds[W].items)[0];
  }
  function draw() {
    var it = item(), b = it.base || {};
    var i = { item: NAME, equip: true, buy: it.buy.map(toBoard), asks: it.asks.map(toBoard), sales: it.sales.map(toBoard) };
    document.getElementById("nm").textContent = NAME + " · " + S.world();
    document.getElementById("bs").textContent = "Base " + Object.keys(b).filter(function (k) { return k !== "SLOTS"; }).map(function (k) { return k + " " + b[k]; }).join(" · ") + (b.SLOTS ? " · " + b.SLOTS + " slots" : "");
    window.FMEQ.render(i, document.getElementById("host"), "preview");
  }
  document.getElementById("world").onchange = function () { W = this.value; fill(); draw(); };
  document.getElementById("item").onchange = function () { NAME = this.value; draw(); };
  document.getElementById("q").addEventListener("change", function () {
    var q = this.value.toLowerCase(), f = statQuery(q), names = Object.keys(PACK.worlds[W].items);
    var hit = names.filter(function (n) { return (f ? f.rest : q).split(" ").every(function (w) { return !w || n.toLowerCase().indexOf(w) > -1; }); })[0];
    if (hit) { NAME = hit; delete window.FMEQ._t.state[hit]; fill(); draw(); }
  });
  function mode(a) { document.getElementById("after").hidden = !a; document.getElementById("before").hidden = a; document.getElementById("bA").setAttribute("aria-pressed", a); document.getElementById("bB").setAttribute("aria-pressed", !a); }
  document.getElementById("bA").onclick = function () { mode(true); }; document.getElementById("bB").onclick = function () { mode(false); };
  fill(); draw();
})();
</script></body></html>`;
fs.writeFileSync(OUT, html); console.log(OUT, (html.length / 1e6).toFixed(2) + " MB");
