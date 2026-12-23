// The small price files (tools/vault.py public_prices, Dec 22 2026) against the public summary they are cut from:
//   1. they hold nothing the public summary doesn't, and are much smaller
//   2. an item page, a quest page, the item list and the quest guide read the same with the small file as with the big one
//   3. without the small file (before its first pass, or a failed download) the pages fall back to the big one
//   4. when the price script itself doesn't load, the quest guide and the training map still open, without prices
// Made-up item rows in the summary's own shape. PLANT=1 makes the small file lose the "rough price" mark: part 2 must fail.
// PLANT=4 (or 6) rounds the one-day move to that many decimals: 2.4999% then shows as 3% on the item list, and it must fail.
// Run: NODE_PATH=$(npm root -g) node tests/prices-file.cjs
const pw = require("playwright"), fs = require("fs"), path = require("path"), cp = require("child_process"), R = path.join(__dirname, "..");
let bad = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c || x === undefined ? "" : " | " + String(x).slice(0, 300))); if (!c) bad++; };
const NAMES = [...new Set([].concat(...["items/index.html"].map((f) => [...fs.readFileSync(path.join(R, f), "utf8").matchAll(/data-k="([^"]+)"/g)].map((m) => m[1].replace(/&amp;/g, "&").replace(/&#x27;/g, "'")))))].slice(0, 1200);
const AT = Date.now() - 6e4, kinds = [
  { kind: "sale", salesN: 40, conf: "watched", flags: [], check: false }, { kind: "sale", salesN: 2, conf: "lead", flags: ["Rough price: few sales"], check: false },
  { kind: "ask", salesN: 0, conf: "", flags: ["Asks far apart"], check: true }, { kind: "sale", salesN: 12, conf: "watched", flags: ["Rough price: wide range"], check: false, equip: true, basis: "24h" },
  { kind: "sale", salesN: 9, conf: "verified", flags: [], check: false, equip: true, basis: "clean" }, { kind: "sale", salesN: 30, conf: "verified", flags: [], check: false, v2p: [1200, 800] }];
// moves a hair away from where the shown percent changes
const EDGE = [0.02499751, 0.0349999997, 1025 / 1000 - 1, -0.02500256, -0.0450000003, 0.0099999996];
const DAY = 864e5, rows = NAMES.map((item, i) => { const typ = i % 41 === 40 ? null : 3 + i * 137.5; return Object.assign({ item, baseName: item, cat: "Etc", tier: "", n: i % 90, typ, lo: typ && typ * 0.8, hi: typ && typ * 1.3, vol: i * 1000,
  mv: [i % 7 === 3 ? EDGE[(i - 3) / 7 % EDGE.length] : i % 5 ? ((i % 40) - 20) / 100 : null, 0.1, null], daily: [0, 1, 2, 3, 4, 5, 6, 7].map((d) => [AT - d * DAY, (typ || 5) + d]), dailyC: [], typWho: ["partner"], move: 0.1, last3: typ, lad: [[1, 2, 3, 4], [2, 3, 4, 5]] }, kinds[i % kinds.length]); });
const full = { at: AT, world: "Windia", public: true, who: [{ name: "Made Up", rank: 1 }], kpi: { last: AT }, hw: [], rows };
const slim = JSON.parse(cp.execFileSync("python3", ["-c", "import sys,json;sys.path.insert(0,'tools');from vault import public_prices;json.dump(public_prices(json.load(sys.stdin)),sys.stdout)"], { cwd: R, input: JSON.stringify(full), maxBuffer: 1e9 }).toString());
const PLANT = +process.env.PLANT || 0;
if (PLANT > 1) slim.rows.forEach((r) => { if (r.mv) r.mv = [+r.mv[0].toFixed(PLANT)]; });
if (PLANT === 1) slim.rows.forEach((r) => { delete r.flags; });

const by = Object.fromEntries(rows.map((r) => [r.item, r]));
ok("every item is there once", slim.rows.length === rows.length && new Set(slim.rows.map((r) => r.item)).size === rows.length, slim.rows.length + " of " + rows.length);
const extra = []; slim.rows.forEach((r) => Object.keys(r).forEach((k) => { const f = by[r.item][k]; const same = k === "mv" ? r.mv[0] === f[0] && r.mv.length === 1 : k === "flags" ? r.flags.every((x) => f.includes(x)) : JSON.stringify(r[k]) === JSON.stringify(f); if (!same) extra.push(r.item + "." + k); }));
ok("nothing in it that the public summary doesn't say", !extra.length && Object.keys(slim).every((k) => ["at", "world", "rows", "public"].includes(k)), extra.slice(0, 5));
const kb = (o) => require("zlib").gzipSync(JSON.stringify(o)).length / 1024;
ok("at most half the size, sent", kb(slim) < kb(full) / 2);

const TYPES = { ".html": "text/html", ".js": "application/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png" };
const GUIDE = { items: {}, ids: {}, mobimg: {}, quests: [{ id: 1, n: "A made-up quest", lv: 1, g: "Someone", gid: 3, a: "Victoria Island", rep: 0, jobs: [0], pre: [], need: [[NAMES[0], 10]], kill: [], exp: 2, meso: 0, fame: 0, get: [], end: 3, town: "Henesys" }] };
(async () => {
  const b = await pw.chromium.launch();
  const read = async (url, mode) => {
    const c = await b.newContext({ viewport: { width: 1280, height: 900 } }), p = await c.newPage(), asked = [], errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.route("**/*", (r) => {
      const u = new URL(r.request().url()), J = (o) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(o) });
      if (u.hostname === "raw.githubusercontent.com") {
        const f = u.pathname.split("/data/")[1] || ""; if (/^(prices|summary)-/.test(f)) asked.push(f);
        if (f === "prices-windia.json") return mode === "small" ? J(slim) : r.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "" });
        if (f === "summary-public.json") return J(full); if (f === "itemguide.json") return J(GUIDE);
        return r.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, body: "" });
      }
      if (u.hostname !== "maplefm.gg") return r.abort();
      if (mode === "noscript" && u.pathname === "/assets/fmprice.js") return r.abort();
      const f = path.join(R, u.pathname, u.pathname.endsWith("/") ? "index.html" : ""); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) return r.fulfill({ status: 404, body: "" });
      r.fulfill({ status: 200, contentType: TYPES[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) });
    });
    await p.goto("https://maplefm.gg" + url, { waitUntil: "load" }); await p.waitForTimeout(1200);
    // the text and, on the item list, each item's order, price and move
    const t = await p.evaluate(() => document.querySelector("main").textContent.replace(/\s+/g, " ") + [].map.call(document.querySelectorAll(".it"), (a) => a.dataset.k + a.dataset.p + a.dataset.v + (+a.dataset.m).toFixed(3) + a.hidden).join());
    await c.close(); return { t, asked, errs };
  };
  // one item page for each kind of row, a quest page with prices, a crafting page, the list, the guide
  const slug = (n) => n.toLowerCase().replace(/%/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  const items = kinds.map((_, k) => NAMES.find((n, i) => i % kinds.length === k && i % 41 !== 40 && fs.existsSync(path.join(R, "item", slug(n), "index.html")))).filter(Boolean).map((n) => "/item/" + slug(n) + "/");
  const priced = (dir) => fs.readdirSync(path.join(R, dir)).filter((q) => { const f = path.join(R, dir, q, "index.html"); return fs.existsSync(f) && /data-fmi=/.test(fs.readFileSync(f, "utf8")); }).slice(0, 1).map((q) => "/" + dir + "/" + q + "/");
  const urls = [...items, ...priced("quest"), ...priced("crafting"), "/items/", "/quests.html"];
  ok("an item page for every kind of price row", items.length === kinds.length, items.length);
  await Promise.all(urls.map(async (u) => {
    const [s, f] = [await read(u, "small"), await read(u, "none")];
    ok(u + " reads the same from the small file", s.t === f.t && s.t.length > 200, (() => { let i = 0; while (s.t[i] === f.t[i] && i < s.t.length) i++; return s.t.slice(i - 40, i + 60) + " / " + f.t.slice(i - 40, i + 60); })());
    ok(u + " asks for the small file only", s.asked.join() === "prices-windia.json", s.asked);
    ok(u + " falls back to the whole summary", f.asked.includes("summary-public.json"), f.asked);
    ok(u + " has no script errors", !s.errs.length && !f.errs.length, s.errs.concat(f.errs));
  }));
  const q = await read("/quests.html", "noscript"), m = await read("/map.html", "noscript");
  const g = await read("/quests.html", "small"); ok("the quest guide shows its quest with a price", g.t.includes("A made-up quest") && g.t.includes("~30 to buy"), (g.t.split("A made-up quest")[1] || "").slice(0, 290));
  ok("no price script: the quest guide still lists its quests", q.t.includes("A made-up quest") && !q.errs.length, q.errs.concat(q.t.slice(0, 200)));
  ok("no price script: the training map still opens", !m.errs.length, m.errs);
  await b.close(); console.log(bad ? "FAIL: " + bad : "PASS"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("CRASHED", e.message); process.exit(3); });
