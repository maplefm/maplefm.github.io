// Names on one line (assets/fitline.js) must come out exactly as the first version laid them out, and without freezing
// a phone. The first version is kept below as the yardstick: it measured after every name, which took 1 to 3 seconds
// on a long page. For each page and width this lays the tables out both ways and compares every cell.
//   node tests/fitline-same.cjs [pages=all|N] [shard=i/n] [widths=390,1440]
// PLANT=1 plants a fault (one name too few wrapped); the check must then fail.
const fs = require("fs"), path = require("path"), http = require("http");
let pw; try { pw = require("playwright"); } catch (e) { pw = require(path.join(process.cwd(), "node_modules/playwright")); }
const ROOT = path.join(__dirname, ".."), arg = (k, d) => { const a = process.argv.find((x) => x.startsWith(k + "=")); return a ? a.slice(k.length + 1) : d; };
const TYPES = { ".html": "text/html", ".css": "text/css", ".js": "application/javascript", ".png": "image/png", ".gif": "image/gif", ".json": "application/json", ".ico": "image/x-icon" };

// the yardstick: do not speed this up
const OLD = `(function () {
  function over(t, W) { return t.scrollWidth > W + 1; }
  function fitTable(t) {
    var P = t.parentElement, ps = getComputedStyle(P), W = P.clientWidth - parseFloat(ps.paddingLeft) - parseFloat(ps.paddingRight), cells = [].slice.call(t.querySelectorAll("tr > td:first-child"));
    if (!cells.length) return;
    cells.forEach(function (td) { td.style.fontSize = ""; td.style.whiteSpace = ""; });
    t.classList.remove("one"); var h0 = t.offsetHeight;
    t.classList.add("one");
    if (!over(t, W) && t.offsetHeight <= h0 + 2) return;
    var base = parseFloat(getComputedStyle(cells[0]).fontSize), s = base, min = base * 0.8;
    while (over(t, W) && s - 0.5 >= min) { s -= 0.5; cells.forEach(function (td) { td.style.fontSize = s + "px"; }); }
    for (var n = 0; n < cells.length && over(t, W); n++) {
      var wide = null, ww = -1;
      cells.forEach(function (td) { if (td.style.whiteSpace !== "normal" && td.scrollWidth > ww) { ww = td.scrollWidth; wide = td; } });
      if (!wide) break; wide.style.whiteSpace = "normal";
    }
    if (over(t, W) || t.offsetHeight > h0 + 2) { t.classList.remove("one"); cells.forEach(function (td) { td.style.fontSize = ""; td.style.whiteSpace = ""; }); }
  }
  [].forEach.call(document.querySelectorAll("main table.rows"), function (t) { if (t.parentElement && t.parentElement.clientWidth) fitTable(t); });
})()`;
// what a visitor sees of it: which tables keep one line, and each name's size and wrapping
const SHOT = () => [].map.call(document.querySelectorAll("main table.rows"), (t) => [t.classList.contains("one"), t.offsetWidth, t.offsetHeight, [].map.call(t.querySelectorAll("tr > td:first-child"), (td) => td.style.fontSize + "/" + td.style.whiteSpace).join(" ")].join("|"));

(async () => {
  let src = fs.readFileSync(path.join(ROOT, "assets/fitline.js"), "utf8");
  if (process.env.PLANT) { const was = src; src = src.replace("j.n = j.hi; set(j);", "j.n = j.hi - 1; set(j);"); if (src === was) { console.log("the planted fault no longer fits the file"); process.exit(2); } }
  // pages with a list table, the longest of each kind first, then an even spread
  const kinds = ["quests", "crafting", "monster", "builds", "quest", "map", "item", "guides", "training", "monsters", "maps", "recap"], N = arg("pages", "24");
  let list = [];
  for (const k of kinds) {
    const d = path.join(ROOT, k); if (!fs.existsSync(d)) continue;
    const own = fs.readdirSync(d).map((x) => path.join(k, x, "index.html")).concat(path.join(k, "index.html")).filter((f) => { const p = path.join(ROOT, f); return fs.existsSync(p) && /<table class="rows/.test(fs.readFileSync(p, "utf8")); })
      .sort((a, b) => fs.statSync(path.join(ROOT, b)).size - fs.statSync(path.join(ROOT, a)).size);
    list.push(own);
  }
  if (N === "all") list = [].concat(...list);
  else { const out = []; for (let i = 0; out.length < +N && list.some((l) => l.length > i); i++) list.forEach((l) => { if (out.length < +N && l[i]) out.push(l[i]); }); list = out; }
  const [si, sn] = arg("shard", "0/1").split("/").map(Number); list = list.filter((_, i) => i % sn === si);
  const srv = http.createServer((q, r) => { const p = path.join(ROOT, decodeURIComponent(q.url.split("?")[0])); if (!p.startsWith(ROOT) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { r.writeHead(404); return r.end(); } r.writeHead(200, { "Content-Type": TYPES[path.extname(p)] || "application/octet-stream" }); r.end(fs.readFileSync(p)); });
  await new Promise((ok) => srv.listen(0, "127.0.0.1", ok)); const port = srv.address().port;
  const b = await pw.chromium.launch(); let bad = 0, tables = 0, wrapped = 0, tOld = 0, tNew = 0, nOld = 0, nNew = 0, worst = 0, done = 0;
  for (const w of arg("widths", "390,1440").split(",").map(Number)) {
    const c = await b.newContext({ viewport: { width: w, height: 900 }, deviceScaleFactor: 1 }), p = await c.newPage();
    // only the page, its styles and its pictures: no scripts, nothing from other sites
    await p.route("**/*", (r) => { const u = new URL(r.request().url()); return u.port === String(port) && !/\.js$/.test(u.pathname) ? r.continue() : r.abort(); });
    for (const f of list) {
      await p.goto("http://127.0.0.1:" + port + "/" + f, { waitUntil: "load" });
      // every picture in place first, so both ways see the same page; then count how often each way measures a table
      await p.evaluate(() => { const d = Object.getOwnPropertyDescriptor(Element.prototype, "scrollWidth"); window.__n = 0; Object.defineProperty(Element.prototype, "scrollWidth", { get() { if (this.nodeName === "TABLE") window.__n++; return d.get.call(this); } });
        return Promise.all([].map.call(document.images, (i) => { i.loading = "eager"; return i.complete ? 0 : new Promise((ok) => { i.onload = i.onerror = ok; }); })); });
      const o = await p.evaluate(([old, shot]) => { const f = eval("(" + shot + ")"), t = performance.now(); window.__n = 0; (0, eval)(old); return { ms: performance.now() - t, n: window.__n, s: f() }; }, [OLD, SHOT.toString()]);
      const n = await p.evaluate(([now, shot]) => { const f = eval("(" + shot + ")"), t = performance.now(); window.__n = 0; (0, eval)(now); return { ms: performance.now() - t, n: window.__n, s: f() }; }, [src, SHOT.toString()]);
      const diff = o.s.filter((x, i) => x !== n.s[i]).length + Math.abs(o.s.length - n.s.length);
      tables += o.s.length; wrapped += o.s.filter((x) => /normal/.test(x)).length; tOld += o.ms; tNew += n.ms; nOld += o.n; nNew += n.n; worst = Math.max(worst, n.n / o.s.length); done++;
      if (diff) { bad++; if (bad < 6) { const i = o.s.findIndex((x, k) => x !== n.s[k]); console.log("DIFFERENT /" + f + " at " + w + " px, table " + (i + 1) + "\n   was " + o.s[i].slice(0, 160) + "\n   now " + String(n.s[i]).slice(0, 160)); } }
    }
    await c.close();
  }
  await b.close(); srv.close();
  console.log(`${done} pages, ${tables} tables (${wrapped} with wrapped names): ${bad} pages differ. Measured ${nOld} times the first way (${Math.round(tOld)} ms), ${nNew} times now (${Math.round(tNew)} ms), at most ${worst.toFixed(1)} times a table`);
  if (!tables || !wrapped) { console.log("FAIL: nothing was compared, so this proves nothing"); process.exit(1); }
  // counted, not timed, so a busy test machine can't decide it. The first way needed over 150 for one long table
  if (worst > 24) { console.log("FAIL: a table is measured too often again"); process.exit(1); }
  if (bad) { console.log("FAIL"); process.exit(1); }
  console.log("PASS");
})().catch((e) => { console.log("CRASHED", e.message); process.exit(3); });
