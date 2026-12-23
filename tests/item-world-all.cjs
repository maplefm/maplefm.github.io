// Every priced item page as a Zenith player (Dec 22 2026): only Zenith's prices, or that there is none.
// The pages are built twice, from Windia's real numbers and from the same ones all changed. What a Zenith player sees must
// be word for word the same on both, so nothing on any page can come from Windia, whatever part of the page it is in. And
// it must carry Zenith's own price, or say there is none. item-world-ux.cjs tests the cases in depth on a few pages; this
// one is wide, so it runs once a day on main, not on every change.
// Run: NODE_PATH=$(npm root -g) node tests/item-world-all.cjs SUMMARY.json ITEMGUIDE.json WORLD.json ZENITH_SUMMARY.json [only one page in N; PART=k starts at the k-th]
const pw = require("playwright"), fs = require("fs"), path = require("path"), os = require("os"), cp = require("child_process");
const R = path.join(__dirname, ".."), [WIN, GUIDE, WORLDJ, ZEN, NTH] = process.argv.slice(2), T = fs.mkdtempSync(path.join(os.tmpdir(), "allitems-"));
let bad = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) bad++; };
const LIVE = process.env.LIVE_JS || path.join(R, "item/live.js");   // another live.js, to see this test fail

// every number of an item's row three times as big and one more; the times and the item's own name stay
const change = (v, k) => typeof v === "number" ? (/^(at|t|ts|seen|day)$/.test(k) || v > 1e12 ? v : v * 3 + 1) : Array.isArray(v) ? v.map((x) => change(x, k)) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).map(([a, b]) => [a, change(b, a)])) : v;
const real = JSON.parse(fs.readFileSync(WIN, "utf8")), zen = JSON.parse(fs.readFileSync(ZEN, "utf8")), zrow = new Map(zen.rows.map((r) => [r.item, r]));
fs.writeFileSync(path.join(T, "changed.json"), JSON.stringify({ ...real, rows: real.rows.map((r) => change(r, "")) }));
const build = (name, sum) => { const d = path.join(T, name); fs.mkdirSync(path.join(d, "item"), { recursive: true }); for (const f of fs.readdirSync(path.join(R, "item"))) if (/\.(css|js)$/.test(f)) fs.copyFileSync(path.join(R, "item", f), path.join(d, "item", f));
  const w = path.join(T, "cwd-" + name); fs.cpSync(path.join(R, "data"), path.join(w, "data"), { recursive: true });   // the builder keeps records in data/ beside its tools: it gets copies
  fs.cpSync(path.join(R, "tools"), path.join(w, "tools"), { recursive: true }); for (const f of fs.readdirSync(R)) if (!/^(data|tools|\.git)$/.test(f)) fs.symlinkSync(path.join(R, f), path.join(w, f));
  cp.execFileSync("python3", [path.join(w, "tools/itempages.py"), sum, d, GUIDE, WORLDJ, path.join(R, "assets/training-notes.json"), ZEN], { cwd: w, stdio: ["ignore", "ignore", "inherit"], maxBuffer: 1e8 }); return d; };
const A = build("real", path.resolve(WIN)), B = build("changed", path.join(T, "changed.json"));
const html = (d, s) => fs.readFileSync(path.join(d, "item", s, "index.html"), "utf8");
const slugs = fs.readdirSync(path.join(A, "item")).filter((s) => fs.existsSync(path.join(A, "item", s, "index.html")) && /class="big"/.test(html(A, s)) && /window\.FM_ITEM=/.test(html(A, s))).filter((s, i) => i % (+NTH || 1) === (+process.env.PART || 0));

(async () => {
  const b = await pw.chromium.launch(), seen = { price: 0, none: 0 }, differ = [], wrong = [], errs = []; let same = 0;
  const NAMES = Object.keys((JSON.parse(fs.readFileSync(GUIDE, "utf8")).ids) || {}).concat(real.rows.map((r) => r.item));
  const body = fs.readFileSync(LIVE), full = (n) => n < 10 && Math.round(n) !== n ? String(Math.round(n * 100) / 100) : Math.round(n).toLocaleString("en-US");
  await Promise.all(Array.from({ length: Math.max(2, Math.min(4, os.cpus().length)) }, async (_, k, n = Math.max(2, Math.min(4, os.cpus().length))) => {
    const c = await b.newContext({ viewport: { width: 390, height: 800 }, serviceWorkers: "block" }); let dir = A, cur = null;
    await c.addInitScript(() => { try { localStorage.setItem("fm-world", "Zenith"); } catch (e) {} });
    await c.route("**/*", (r) => {
      const u = new URL(r.request().url()), m = /^\/item\/([^/]+)\/$/.exec(u.pathname), J = (j) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(j) });
      if (m) return r.fulfill({ status: 200, contentType: "text/html", body: html(dir, m[1]) });
      if (u.pathname === "/item/live.js") return r.fulfill({ status: 200, contentType: "application/javascript", body });
      if (/summary-zenith-public|prices-zenith/.test(u.pathname)) { const z = zrow.get(cur); return J({ at: zen.at, world: "Zenith", rows: z ? [z] : [] }); }
      if (/summary-public|prices-windia/.test(u.pathname)) return J({ at: real.at, world: "Windia", rows: [] });
      return r.fulfill({ status: 204, body: "" });
    });
    const p = await c.newPage(); p.on("pageerror", (e) => errs.push([cur, e.message]));
    const read = async (d, s) => {
      dir = d; await p.goto(`https://maplefm.gg/item/${s}/`, { waitUntil: "load" });
      const done = await p.waitForFunction(() => /live as of|didn't load/.test((document.getElementById("upd") || {}).textContent || "") || /didn't load/.test((document.querySelector(".big") || {}).textContent || ""), null, { timeout: 6000, polling: 10 }).then(() => 1).catch(() => 0);
      return p.evaluate(([done, names]) => { const l = document.querySelector(".lay-item").cloneNode(true); l.querySelectorAll("script,style").forEach((e) => e.remove());
        // which other items a page links to, and in what order, follows Windia's sales: a plain name is no price, anything beside it is
        l.querySelectorAll(".rel a").forEach((e) => { if (names.includes(e.textContent.trim())) e.remove(); }); return { done, hidden: document.documentElement.classList.contains("fm-ow"), all: document.title + " | " + l.textContent.replace(/\s+/g, " ").trim(), top: document.querySelector("section.head").textContent.replace(/\s+/g, " ") }; }, [done, NAMES]);
    };
    for (let i = k; i < slugs.length; i += n) {
      const s = slugs[i]; cur = JSON.parse((/window\.FM_ITEM=("(?:[^"\\]|\\.)*")/.exec(html(A, s)) || [])[1] || '""');
      const x = await read(A, s), y = await read(B, s), z = zrow.get(cur);
      if (x.all !== y.all) { let j = 0; while (x.all[j] === y.all[j]) j++; differ.push([s, x.all.slice(Math.max(0, j - 40), j + 30), y.all.slice(Math.max(0, j - 40), j + 30)]); } else same++;
      const t = z && z.typ, f = t && full(t); seen[t ? "price" : "none"]++;
      if (!x.done || x.hidden || (t ? !(x.top.includes(f) || /No sure typical yet/.test(x.top)) : !/No Zenith price yet/.test(x.top))) wrong.push([s, x.top.slice(0, 160), f || "none"]);
    }
    await c.close();
  }));
  await b.close(); const differs = slugs.filter((s) => html(A, s) !== html(B, s)).length;
  ok(`the two builds differ on nearly every page (${differs} of ${slugs.length}), so this can tell`, slugs.length > (NTH ? 20 : 1000) && differs > slugs.length * 0.95, [slugs.length, differs]);
  ok(`${same} of ${slugs.length} item pages read the same to a Zenith player whatever Windia's numbers are`, !differ.length, [differ.length, differ.slice(0, 4)]);
  ok(`every one shows Zenith's own price or says there is none (${seen.price} and ${seen.none})`, !wrong.length, [wrong.length, wrong.slice(0, 4)]);
  ok("no script errors", !errs.length, errs.slice(0, 3));
  fs.rmSync(T, { recursive: true, force: true }); console.log(bad ? bad + " FAILED" : "all passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
