// Quest route ticks (maplefm.gg/quests/route/): two steps that share a tick key are told apart.
//
// A quest picked up at one step and handed in at a later step on the same map gave both steps the same key, so ticking
// the pick-up also showed the hand-in as done, "Hide done steps" hid it and the next step skipped it. Now the first step
// keeps the key (every tick made so far, and an older copy of the page open in another tab, still mean that step) and a
// later one adds what it does and which time. An old shared tick counts for the first step only and stays stored.
//
// Runs offline in Chromium with a made-up route (pick-up and hand-in on one map, two hunts on one map, single steps).
// Route ticks are kept in the browser only (localStorage "fm-route"); the page sends nothing to an account, which is
// checked too, so a second device or browser starts with its own ticks.
//
//   node tests/route-ticks.cjs                  the page in this checkout
//   PAGE=<file> node tests/route-ticks.cjs       another copy of the page (fault runs)
//   node tests/route-ticks.cjs faults           each planted fault must be caught
//   node tests/route-ticks.cjs real <file>      every step of a real data/questroute.json gets its own key
const fs = require("fs"), path = require("path"), os = require("os"), cp = require("child_process");
const ROOT = path.resolve(__dirname, "..");
const PAGE = process.env.PAGE || path.join(ROOT, "quests", "route", "index.html");

const R = (k, band, map, d) => ({ k, band, map, walk: 1, do: d });
const DATA = {
  built: "test", bands: [[1, 10], [10, 15]],
  numbers: { quests_on: 2, quests_off: 0, stops: 8, route_maps: 10, level_order_maps: 20, per_band: [{ route: 5, quest_exp: 100 }, { route: 5, quest_exp: 0 }] },
  stops: [
    R("quest", 0, "Test Field A", [["pick", "Made-up Quest One", 900001, []]]),               // 0 shares its key with 2
    R("quest", 0, "Test Field B", [["pick", "Made-up Quest Two", 900002, []]]),               // 1 single
    R("quest", 0, "Test Field A", [["hand", "Made-up Quest One", 900001, 100]]),              // 2
    R("quest", 0, "Test Field C", [["hunt", "Made-up Beast", 3, 1]]),                         // 3 shares its key with 4
    R("quest", 0, "Test Field C", [["hunt", "Made-up Beast", 3, 1]]),                         // 4
    R("quest", 0, "Test Field B", [["hand", "Made-up Quest Four", 900004, 50]]),              // 5 single: same map as 1, another quest
    { k: "train", band: 1, to: 10, map: "Test Field D", walk: 2, share: 1, alts: [] },        // 6 single
    R("quest", 1, "Test Field E", [["pick", "Made-up Quest Three", 900003, []], ["hand", "Made-up Quest Three", 900003, 10]]), // 7
  ],
  off: [], map: {}, ids: {}, mob: {}, mobid: {}, q: {},
};
const OLD = ["0|Test Field A|900001", "0|Test Field B|900002", "0|Test Field A|900001", "0|Test Field C|Made-up Beast",
  "0|Test Field C|Made-up Beast", "0|Test Field B|900004", "train|1", "1|Test Field E|900003"];

// an older copy of the page, as in a tab opened before the change: one key per step, the plain one
function oldPage(src) {
  const a = 'D = d; K = keys(d.stops);';
  if (src.indexOf(a) < 0) return src;   // the page from before the change is that older copy already
  return src.replace(a, 'D = d; K = d.stops.map(key);');
}

async function run(pageFile) {
  const { chromium } = require("playwright");
  let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x === undefined ? "" : x).slice(0, 300))); if (!c) fails++; };
  const NEW = fs.readFileSync(pageFile, "utf8"), OLDP = oldPage(NEW);
  const browser = await chromium.launch();
  const other = [];
  async function open(ctx, which) {
    const page = await ctx.newPage();
    await page.route("**/*", (route) => {
      const u = new URL(route.request().url());
      if (u.hostname === "maplefm.gg" && u.pathname === "/quests/route/") return route.fulfill({ status: 200, contentType: "text/html", body: which === "old" ? OLDP : NEW });
      if (u.hostname === "maplefm.gg" && u.pathname === "/data/questroute.json") return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(DATA) });
      if (u.hostname === "maplefm.gg" && /^\/assets\/|\.css$/.test(u.pathname)) {
        const f = path.join(ROOT, u.pathname); if (fs.existsSync(f)) return route.fulfill({ status: 200, body: fs.readFileSync(f) });
      }
      const rq = route.request();
      // the header asks who is signed in and how old the newest scan is: three plain questions that carry nothing
      if (rq.method() === "GET" && /^https:\/\/api\.maplefm\.gg\/(me|data\/sig|data\/fast(\?world=zenith)?)$/.test(rq.url())) return route.fulfill({ status: 404, body: "" });
      if (rq.method() !== "GET" || /^api\./.test(u.hostname) || /^\/(api|account|sync)/.test(u.pathname) || /fm-route|Test Field/.test(rq.url() + (rq.postData() || ""))) other.push(rq.method() + " " + u.hostname + u.pathname);
      return route.fulfill({ status: 404, body: "" });
    });
    await page.goto("https://maplefm.gg/quests/route/" + (which === "follow" ? "?follow=1" : ""));
    await page.waitForSelector("#list .band", { state: "attached" });
    return page;
  }
  const state = (p) => p.evaluate(() => {
    const s = []; for (let i = 0; i < 8; i++) { const e = document.getElementById("s" + i); s.push(e ? (e.classList.contains("done") ? "done" : "open") : "hidden"); }
    const n = document.querySelector(".stop.next"); return { s, next: n ? +n.id.slice(1) : -1, store: JSON.parse(localStorage.getItem("fm-route") || "{}"), txt: document.getElementById("ptxt").textContent };
  });
  const tick = async (p, i) => { await p.click("#s" + i + " .ck"); };
  const reload = async (p) => { await p.reload(); await p.waitForSelector("#list .band", { state: "attached" }); };

  // 1. a new tick on a pick-up never ticks its hand-in
  let ctx = await browser.newContext(), p = await open(ctx);
  await tick(p, 0); let st = await state(p);
  ok("ticking the pick-up leaves the hand-in on the same map open", st.s[0] === "done" && st.s[2] === "open", st.s);
  ok("the next step is the step after the pick-up", st.next === 1, st.next);
  ok("the pick-up's tick is stored under the key every earlier copy of the page used", Object.keys(st.store).join() === OLD[0], st.store);
  await p.click("#hide"); st = await state(p);
  ok("with Hide done steps on, the hand-in is still shown", st.s[0] === "hidden" && st.s[2] === "open", st.s);
  await reload(p); st = await state(p);
  ok("after a reload, Hide done steps is still on and the hand-in still shown", st.s[0] === "hidden" && st.s[2] === "open", st.s);
  await reload(p); await reload(p); st = await state(p);
  ok("reloading three times copies no tick to another step", Object.keys(st.store).length === 1 && st.s[2] === "open", st.store);
  await p.click("#hide"); await tick(p, 2); st = await state(p);
  ok("the hand-in is ticked on its own", st.s[0] === "done" && st.s[2] === "done" && Object.keys(st.store).length === 2, st);
  await tick(p, 0); st = await state(p);
  ok("taking the pick-up's tick off leaves the hand-in done", st.s[0] === "open" && st.s[2] === "done", st.s);
  ok("progress counts each step once", /^1 of 8/.test(st.txt), st.txt);
  // two hunts on one map, and steps that never shared a key
  await tick(p, 3); st = await state(p);
  ok("two hunts of the same monster on one map are ticked apart", st.s[3] === "done" && st.s[4] === "open", st.s);
  await tick(p, 1); st = await state(p);
  ok("a step on the same map for another quest is not touched", st.s[1] === "done" && st.s[5] === "open", st.s);
  await ctx.close();

  // 2. ticks made before the change
  ctx = await browser.newContext(); p = await ctx.newPage();
  await ctx.addInitScript((v) => { if (!sessionStorage.getItem("seeded")) { localStorage.setItem("fm-route", v); sessionStorage.setItem("seeded", "1"); } }, JSON.stringify({ [OLD[0]]: 1, [OLD[3]]: 2, [OLD[1]]: 3, [OLD[6]]: 4, [OLD[7]]: 5 }));
  await p.close(); p = await open(ctx); st = await state(p);
  ok("an old shared tick counts for the first of its steps only", st.s[0] === "done" && st.s[2] === "open" && st.s[3] === "done" && st.s[4] === "open", st.s);
  ok("old ticks on steps that never shared a key all still show", st.s[1] === "done" && st.s[6] === "done" && st.s[7] === "done", st.s);
  ok("the next step is the first open one (the hand-in)", st.next === 2, st.next);
  ok("the old ticks stay stored, unchanged", JSON.stringify(Object.keys(st.store).sort()) === JSON.stringify([OLD[0], OLD[3], OLD[1], OLD[6], OLD[7]].sort()), st.store);
  await p.click("#hide"); st = await state(p);
  ok("with Hide done steps on, the later steps that shared a key are shown", st.s[2] === "open" && st.s[4] === "open" && st.s[0] === "hidden", st.s);
  await p.click("#hide");
  // the follow window shows the same next step
  const f = await open(ctx, "follow");
  const fol = await f.evaluate(() => { const c = document.querySelector(".stop.next"); return c ? c.textContent : ""; });
  ok("Follow along offers the hand-in as the next step", /Hand in/.test(fol) && /Made-up Quest One/.test(fol), fol);
  await f.click("text=Done, next step"); await p.waitForTimeout(200); st = await state(p);
  ok("Done in the follow window ticks the hand-in only, and the list shows it", st.s[2] === "done" && st.s[0] === "done", st.s);
  await f.close(); await ctx.close();

  // 3. an older copy of the page open in another tab, both ways
  ctx = await browser.newContext();
  const pn = await open(ctx), po = await open(ctx, "old");
  await tick(po, 1); await pn.waitForTimeout(200); st = await state(pn);
  ok("a tick made in an older copy of the page shows in the new one", st.s[1] === "done", st.s);
  await tick(pn, 6); await po.waitForTimeout(200); let so = await state(po);
  ok("a tick made in the new page shows in an older copy", so.s[6] === "done" && so.s[1] === "done", so.s);
  await tick(po, 0); await pn.waitForTimeout(200); st = await state(pn);
  ok("an older copy's tick on a shared key means the first step in the new page", st.s[0] === "done" && st.s[2] === "open", st.s);
  await tick(pn, 0); await po.waitForTimeout(200); so = await state(po);
  ok("taking it off in the new page takes it off in the older copy", so.s[0] === "open" && so.s[2] === "open", so.s);
  await ctx.close();

  // 4. another device or browser: its own ticks, nothing sent anywhere
  const c1 = await browser.newContext(), c2 = await browser.newContext();
  const d1 = await open(c1); await tick(d1, 0); await tick(d1, 3);
  const d2 = await open(c2); st = await state(d2);
  ok("a second device starts with its own ticks", st.s.every((x) => x === "open") && !Object.keys(st.store).length, st);
  await tick(d2, 2); st = await state(d1); await reload(d1); st = await state(d1);
  ok("its ticks don't change the first device", st.s[0] === "done" && st.s[2] === "open" && st.s[3] === "done", st.s);
  ok("the route page sends ticks to no server and no account", !other.length, other);
  await c1.close(); await c2.close();
  await browser.close();
  return fails;
}

// every step of a real route file gets its own key, and the first of each shared key keeps the plain one
function real(file) {
  const src = fs.readFileSync(PAGE, "utf8"), a = src.indexOf("  function key(s)"), b = src.indexOf("  function bandOf(");
  const K = new Function(src.slice(a, b) + "; return typeof keys === 'function' ? keys : function (st) { return st.map(key); };")(), P = new Function(src.slice(a, b) + "; return key;")();
  const stops = JSON.parse(fs.readFileSync(file, "utf8")).stops, k = K(stops), plain = stops.map(P);
  const shared = new Set(plain.filter((x, i) => plain.indexOf(x) !== i));
  let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
  ok("every one of the " + stops.length + " steps has its own key (" + shared.size + " keys were shared)", new Set(k).size === stops.length, k.filter((x, i) => k.indexOf(x) !== i).slice(0, 4));
  ok("the first step of every key keeps it", plain.every((x, i) => plain.indexOf(x) !== i || k[i] === x));
  ok("every step that never shared a key keeps it", plain.every((x, i) => shared.has(x) || k[i] === x));
  return fails;
}

const FAULTS = [
  ["keys left shared", 'return stops.map(function (s) {', 'return stops.map(function (s) { return key(s);'],
  ["old shared tick counts for every step", 'D = d; K = keys(d.stops);', 'D = d; K = keys(d.stops); var _o = d.stops.map(key); var _d = DONE; DONE = new Proxy(_d, { get: function (t, x) { var i = K.indexOf(x); return t[x] || (i >= 0 && t[_o[i]]); } });'],
  ["first step gets the new key too", 'var k = key(s); seen[k] = (seen[k] || 0) + 1; if (seen[k] === 1) return k;', 'var k = key(s); seen[k] = (seen[k] || 0) + 1; if (seen[k] === 1) return k + "|1";'],
  ["later step told apart by what it does only", 'return k + "|" + (q ? q[0] : "step") + "|" + seen[k];', 'return k + "|" + (q ? q[0] : "step");'],
  ["the list still reads the shared key", 'var d = el("div", "stop " + s.k + (DONE[K[i]] ? " done" : ""));', 'var d = el("div", "stop " + s.k + (DONE[key(s)] ? " done" : ""));'],
  ["next step still reads the shared key", 'function nextIndex() { for (var i = 0; i < D.stops.length; i++) if (!DONE[K[i]]) return i; return -1; }', 'function nextIndex() { for (var i = 0; i < D.stops.length; i++) if (!DONE[key(D.stops[i])]) return i; return -1; }'],
  ["Hide done steps still reads the shared key", 'if (HIDE && DONE[K[i]]) return;', 'if (HIDE && DONE[key(s)]) return;'],
];

async function faults() {
  const src = fs.readFileSync(PAGE, "utf8"); let bad = 0;
  for (const [name, a, b] of FAULTS) {
    if (src.split(a).length !== 2) { console.log("CRASH  " + name + " (the fault no longer fits the page)"); bad++; continue; }
    const f = path.join(os.tmpdir(), "route-ticks-fault.html"); fs.writeFileSync(f, src.replace(a, b));
    const r = cp.spawnSync(process.execPath, [__filename], { env: Object.assign({}, process.env, { PAGE: f }), encoding: "utf8", timeout: 240000 });
    const out = (r.stdout || "") + (r.stderr || ""), first = (out.match(/^FAIL .*/m) || [""])[0];
    const caught = r.status === 1 && !!first;
    if (r.status !== 0 && r.status !== 1) { console.log("CRASH  " + name + " (exit " + r.status + ")"); bad++; continue; }
    console.log((caught ? "CAUGHT " : "MISSED ") + name + (first ? " -> " + first.slice(5, 120) : "")); bad += !caught;
  }
  console.log((FAULTS.length - bad) + " of " + FAULTS.length + " planted faults caught");
  return bad;
}

(async () => {
  const a = process.argv.slice(2);
  if (a[0] === "faults") process.exit((await faults()) ? 1 : 0);
  if (a[0] === "real") process.exit(real(a[1] || path.join(ROOT, "data", "questroute.json")) ? 1 : 0);
  let n = await run(PAGE);
  if (fs.existsSync(path.join(ROOT, "data", "questroute.json"))) n += real(path.join(ROOT, "data", "questroute.json"));
  console.log(n ? n + " checks failed" : "all checks pass"); process.exit(n ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
