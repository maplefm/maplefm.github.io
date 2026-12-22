// The finished board is unpacked in the background and handed to the page in parts, with each item's grade details still
// packed until something asks for them (assets/board.js, Dec 22 2026: receiving it held a slowed phone up for over a
// second). Nothing may be lost or mixed up on the way: this opens the board on the recorded market, unpacks the same
// download again in one go, the plain way, and compares every item, every listing and every link between them.
// Also: most equips are still packed after the first screen (that is the time saved), and reading one twice, or after
// a new sale, gives the same answer. PLANT=row|grade|sale changes one value first: the comparison must then fail.
//   NODE_PATH=$(npm root -g) node tests/board-unpack.cjs        (exit 1 on any failure)
"use strict";
const S = require("./qa/site.cjs");
const log = []; const ok = (n, c, note) => { log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : "")); };
const COMPARE = async (plant) => {
  const a = window.fmD(), j = await (await fetch("https://api.maplefm.gg/data/snap")).json(), b = window.fmSnapDec(j);
  const packed = a.list.filter((i) => i._z && i._z._lad).length, equips = b.list.filter((i) => i._lad).length;
  if (plant === "row") { const i = a.list.find((x) => x.rolls && x.rolls.length > 1); [i.rolls[0].l, i.rolls[1].l] = [i.rolls[1].l, i.rolls[0].l]; }
  if (plant === "grade") { const i = a.list.find((x) => x._lad); i._lad.zz = 1; }
  if (plant === "sale") a.sales.reverse();
  const ia = new Map(a.L.map((l, k) => [l, k])), ib = new Map(b.L.map((l, k) => [l, k])), bad = []; let n = 0;
  const SKIP = new Set(["_cb", "_lc", "_mk", "_lst", "_ss"]), say = (v) => JSON.stringify(v, (k, x) => (SKIP.has(k) ? undefined : x));   // the page's own notes, made while drawing
  const keys = (o) => Object.keys(o).filter((k) => !SKIP.has(k) && o[k] != null).sort();
  const cmp = (x, y, at) => {
    n++; if (bad.length > 8 || x === y) return;
    if (x && y && typeof x === "object" && typeof y === "object") {
      if (ia.has(x) || ib.has(y)) { if (ia.get(x) !== ib.get(y)) bad.push(at + ": another listing"); return; }
      const kx = keys(x), ky = keys(y); if (kx.join() !== ky.join()) { bad.push(at + ": " + kx.filter((k) => !ky.includes(k)) + " / " + ky.filter((k) => !kx.includes(k))); return; }
      kx.forEach((k) => cmp(x[k], y[k], at + "." + k)); return;
    }
    if (Number.isNaN(x) && Number.isNaN(y)) return;
    bad.push(at + ": " + String(x).slice(0, 30) + " / " + String(y).slice(0, 30));
  };
  cmp(a.sales, b.sales, "sales"); cmp(a.active, b.active, "active");
  b.L.forEach((m, k) => { const l = a.L[k]; n++; if (bad.length > 8) return;
    const kl = keys(l), km = keys(m); if (kl.join() !== km.join() || kl.some((x) => say(l[x]) !== say(m[x]))) bad.push("listing " + k + " " + kl.filter((x) => say(l[x]) !== say(m[x]))); });
  a.list.forEach((i, k) => cmp(i, b.list[k], i.item));
  const e = a.list.find((i) => i._lad), twice = !e || e._lad === e._lad;
  return { items: a.list.length, equips, packed, n, bad, twice };
};
(async () => {
  const { browser, open } = await S.start();
  const run = async (view) => {
    const p = await open("/", view); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    // without the live lane, which goes on marking listings sold after the board lands
    await p.route(/api\.maplefm\.gg\/data\/fast/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "https://maplefm.gg" }, body: '{"docs":[]}' }));
    await p.reload({ waitUntil: "load" });
    await p.waitForFunction(() => window.FM_T0 && window.FM_T0.live && window.fmD && !window.fmD().preview, null, { timeout: 180000 });
    const r = await p.evaluate(COMPARE, process.env.PLANT || "");
    ok(view + ": the board on screen is the board that was sent", r.items > 1000 && r.n > 100000 && !r.bad.length, r.items + " items, " + r.n + " values compared" + (r.bad.length ? ": " + r.bad.slice(0, 4).join("; ") : ""));
    ok(view + ": equips keep their details packed until asked", r.packed > r.equips * 0.9, r.packed + " of " + r.equips + " with grade details");
    ok(view + ": asking twice gives the same answer", r.twice);
    ok(view + ": no script errors", !errs.length, errs.slice(0, 2).join("; ")); await p.close();
  };
  await Promise.all(["phone", "desktop"].map(run));
  console.log(log.join("\n")); await browser.close(); process.exit(log.some((x) => x.startsWith("FAIL")) ? 1 : 0);
})().catch((e) => { console.log(log.join("\n")); console.log("CRASHED: " + e.message); process.exit(3); });
