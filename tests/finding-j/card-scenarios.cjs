// Finding J, every card case in the owner's Cycle 7 section 6, on the real board (recorded market pack, offline). For
// each case a synthetic copy of Work Gloves is drawn by assets/equip-view.js: its listings and sales are made up here
// (made-up sellers, no real data) and its "ex" field is a public exact-stat copy made by the real engine and public.py
// (tests/finding-j/fixtures, see make_fixtures.py). The checks read what the card shows, not the view's own numbers.
//   NODE_PATH=$(npm root -g) node tests/finding-j/card-scenarios.cjs        (SITE_OVERLAY=<dir> plants a faulty file)
"use strict";
const fs = require("fs"), path = require("path");
const S = require(path.join(__dirname, "..", "qa", "site.cjs"));
// "ex" as the summary carries it (thread 06, Cycle 8): the public item plus its world and build time (Unix seconds).
// The page runs on the recorded pack's clock, so the build time is set in the page: __rel = seconds from the page's
// now (null: no build time at all)
const FX = (n, o) => Object.assign(JSON.parse(fs.readFileSync(path.join(__dirname, "fixtures", n + ".json"), "utf8")).items["Work Gloves"], { w: "Windia", __rel: -60 }, o || {});
const V1 = { kind: "Glove", unread: 0, stats: { ATT: [{ value: 9, basis: "sold", estimate: 30500000, sales: 6, confidence: "limited", sold_low: 19000000, sold_high: 42000000, last_seen_day: "2027-01-15" }] } };
const results = []; function ok(name, pass, info) { results.push([name, !!pass]); console.log((pass ? "ok   " : "FAIL ") + name + (pass ? "" : "  " + String(info).slice(0, 400))); }
const HELD = 123456789;

// runs in the page: draws one case and returns what the card shows
const DRAW = async (c) => {
  const D = fmD(), base = D.byName["Work Gloves"], H = 36e5, now = Date.now();
  const tpl = (base.buy || [])[0] || (base.sales || [])[0];
  let n = 0;
  const L = (o) => { const l = Object.assign({}, tpl); delete l.nu; delete l.xbad; delete l.xchk;
    return Object.assign(l, { i: "Work Gloves", u: o.u, q: 1, s: o.s || "synth-card-" + (n++), t: now - (o.h || 1) * H, ft: now - (o.h || 1) * H - H, st: o.st || "", b: false, chat: false,
      x: Object.assign({ WDEF: 6, CRIT: 1, ATT: 9, SLOTS: 0, UP: 3 }, o.x || {}) }); };
  let ex = c.ex;
  if (ex && typeof ex === "object" && !Array.isArray(ex) && "__rel" in ex) { ex = Object.assign({}, ex); if (ex.__rel != null) ex.at = Math.floor(now / 1000) + ex.__rel; delete ex.__rel; }
  // Windia's separate "ex" file: injected (c.file), fetched for real (c.file === "FETCH"), or none
  if (c.file === "FETCH") delete window.__EQEX;
  else if (c.file && typeof c.file === "object" && !Array.isArray(c.file) && "__rel" in c.file) { const f = Object.assign({}, c.file); if (f.__rel != null) f.at = Math.floor(now / 1000) + f.__rel; delete f.__rel; window.__EQEX = f; }
  else window.__EQEX = c.file === undefined ? null : c.file;
  if (window.FMEQ.exReset) window.FMEQ.exReset();
  const i = Object.assign({}, base, { buy: (c.buy || []).map(L), asks: [], sales: (c.sales || []).map(L), ex: ex });
  i.item = "Work Gloves";
  window.FMEQ._t.state["Work Gloves"] = undefined;
  if (c.state) { const s0 = window.FMEQ._t.state; s0["Work Gloves"] = Object.assign({ k: null, exact: null, min: "", max: "", left: "", cond: "", show: { now: 1, older: 1, sold: 1 }, sort: "stat", pick: [], diff: true, more: 0, minT: "", maxT: "" }, c.state); }
  let host = document.getElementById("fj-host"); if (host) host.remove();
  host = document.createElement("div"); host.id = "fj-host"; (document.querySelector("#ip") || document.body).appendChild(host);
  await window.FMEQ.render(i, host);
  if (c.pickAll) { const s0 = window.FMEQ._t.state["Work Gloves"]; s0.pick = window.FMEQ._t.copies(i).filter((x) => x.kind === "now").map((x) => x.id); await window.FMEQ.render(i, host); }
  const rows = [...host.querySelectorAll(".eq-vt tbody tr")].filter((t) => t.querySelector(".eq-vb")).map((t) => {
    const nx = t.nextElementSibling && t.nextElementSibling.classList.contains("eq-lnrow") ? t.nextElementSibling : null;
    return { v: +t.querySelector(".eq-vb").textContent, text: t.innerText.replace(/\s+/g, " ").trim(), big: [...t.querySelectorAll("td:nth-child(4) .eq-pr")].map((e) => e.textContent),
             versions: nx ? [...nx.querySelectorAll("li")].map((li) => ({ text: li.innerText.replace(/\s+/g, " ").trim(), notExact: li.classList.contains("eq-notex"), key: li.getAttribute("data-key") })) : [] };
  });
  const cmp = host.querySelector(".eq-cmp, table.eq-cmpt") || [...host.querySelectorAll("table")].find((t) => /Same-value sales/.test(t.innerText));
  const sameValue = cmp ? [...cmp.querySelectorAll("tr")].filter((r) => /^Same-value sales/.test(r.innerText.trim())).map((r) => r.innerText.replace(/\s+/g, " ")) : [];
  return { rows, all: host.innerText, sameValue, wide: host.scrollWidth - host.clientWidth, why: window.FMEQ.exWhy ? window.FMEQ.exWhy("Work Gloves") : null };
};

(async () => {
  const { browser, open } = await S.start();
  const page = {};
  async function pg(view) {
    if (page[view]) return page[view];
    const [vw, wd] = view.split("@");   // "desktop@zenith": the board on Zenith
    const p = await open("/" + (wd ? "?w=" + wd : "") + "#item=" + encodeURIComponent("Work Gloves"), vw);
    await p.waitForFunction(() => { const D = window.fmD && window.fmD(); return D && !D.preview && document.querySelector("#ip .ih"); }, null, { timeout: 40000 });
    await p.waitForFunction(() => document.querySelector(".eqv .eq-vt"), null, { timeout: 20000 });
    return (page[view] = p);
  }
  const draw = async (c, view) => (await pg(view || "desktop")).evaluate(DRAW, c);
  const row9 = (r) => r.rows.find((x) => x.v === 9) || null;
  const no305 = (r) => !/30\.5M|30,500,000/.test(r.all);
  const ver = (r, re) => (row9(r) || { versions: [] }).versions.find((v) => re.test(v.text));

  // 1. the reviewer's case: no listings now, only the public copy
  let r = await draw({ ex: FX("reviewer") });
  ok("J1 no listings now: 9 ATT is two versions, never one price", row9(r) && row9(r).big.length === 0 && row9(r).versions.length === 2 && no305(r), JSON.stringify(row9(r)));
  ok("J1 each version keeps its own estimate (20M with 0 slots, 41M with 2)", /20,000,000 mesos/.test((ver(r, /^0 slots left/) || {}).text) && /41,000,000 mesos/.test((ver(r, /^2 slots left/) || {}).text), JSON.stringify(row9(r).versions));
  // 2. one listing now (same version as one of the engine's): it joins that version, the row stays two versions
  r = await draw({ ex: FX("reviewer"), buy: [{ u: 25000000, x: { SLOTS: 0 } }] });
  ok("J2 one listing now: still two versions, no pooled price", row9(r) && row9(r).big.length === 0 && row9(r).versions.length === 2 && no305(r), JSON.stringify(row9(r)));
  ok("J2 the listing is counted in its own version", /1 listed now, cheapest 25M/.test((ver(r, /^0 slots left/) || {}).text), JSON.stringify(row9(r).versions));
  // 3. several listings now
  r = await draw({ ex: FX("reviewer"), buy: [{ u: 25000000, x: { SLOTS: 0 } }, { u: 45000000, x: { SLOTS: 2 } }, { u: 44000000, x: { SLOTS: 2 } }], pickAll: true });
  ok("J3 several listings now: two versions, each with its own cheapest", row9(r) && row9(r).versions.length === 2 && /2 listed now, cheapest 44M/.test((ver(r, /^2 slots left/) || {}).text) && no305(r), JSON.stringify(row9(r)));
  // 12. compare: each picked copy shows its own version's sales, never the pooled middle
  ok("J12 compare: each copy gets its own version's estimate", r.sameValue.length === 1 && /20M/.test(r.sameValue[0]) && /41M/.test(r.sameValue[0]) && !/30\.5M/.test(r.sameValue[0]), JSON.stringify(r.sameValue));
  // 4. only one exact version: one price, called exact
  r = await draw({ ex: FX("one-version") });
  ok("J4 one exact version: its estimate is shown and said to be exact", row9(r) && row9(r).big[0] === "41M" && /this exact version/.test(row9(r).text) && row9(r).versions.length === 0, JSON.stringify(row9(r)));
  // 5. different secondary stat (Crit): two versions, labelled by that stat
  r = await draw({ ex: FX("secondary-stat") });
  ok("J5 different Crit: two versions labelled by Crit", row9(r) && row9(r).big.length === 0 && ver(r, /1 Crit/) && ver(r, /2 Crit/), JSON.stringify(row9(r)));
  // 6. slots not read: its own group, never exact, never priced
  r = await draw({ ex: FX("slots-unread") });
  const un = ver(r, /^Slots not read/);
  ok("J6 slots not read: separate, marked not exact, no estimate", row9(r) && row9(r).big.length === 0 && un && un.notExact && !/mesos/.test(un.text), JSON.stringify(row9(r)));
  // 7. historical-only version: listed, no price
  r = await draw({ ex: FX("history-only") });
  const r13 = r.rows.find((x) => x.v === 13);
  ok("J7 history only: 13 ATT is shown with no price", r13 && r13.big.length === 0 && !/70M|70,000,000/.test(r.all), JSON.stringify(r13));
  // 8. high attack versions (16 and 20 ATT gloves)
  r = await draw({ ex: FX("high-att") });
  const r16 = r.rows.find((x) => x.v === 16), r20 = r.rows.find((x) => x.v === 20);
  ok("J8 16 ATT priced as one exact version; 20 ATT row exists without a price", r16 && r16.big[0] === "310M" && r20 && r20.big.length === 0, JSON.stringify([r16, r20]));
  // 9. version 1 copies (the pooled shape) are not used at all
  // as the summary would carry it (fresh, Windia, this registry): only its schema says it is version 1
  r = await draw({ ex: Object.assign({}, V1, { w: "Windia", __rel: -60, rv: FX("one-version").rv }) });
  ok("J9 a version 1 public copy is ignored", no305(r) && !row9(r), JSON.stringify(r.rows));
  // 10. no public copy: the board's own sales, two versions (the members' and visitors' own path)
  const own = [{ u: 19e6, x: { SLOTS: 0 }, h: 30 }, { u: 20e6, x: { SLOTS: 0 }, h: 20 }, { u: 21e6, x: { SLOTS: 0 }, h: 10 }, { u: 40e6, x: { SLOTS: 2 }, h: 28 }, { u: 41e6, x: { SLOTS: 2 }, h: 18 }, { u: 42e6, x: { SLOTS: 2 }, h: 8 }];
  r = await draw({ sales: own });
  ok("J10 board's own sales: two versions priced on their own", row9(r) && row9(r).big.length === 0 && /20M/.test((ver(r, /^0 slots left/) || {}).text) && /41M/.test((ver(r, /^2 slots left/) || {}).text) && no305(r), JSON.stringify(row9(r)));
  // 11. board's own sales with slots not read: 3 sales from 3 sellers, still no estimate (not one exact version)
  r = await draw({ sales: [{ u: 40e6, x: { SLOTS: undefined, UP: undefined }, h: 3 }, { u: 41e6, x: { SLOTS: undefined, UP: undefined }, h: 4 }, { u: 42e6, x: { SLOTS: undefined, UP: undefined }, h: 5 }] });
  ok("J11 own sales with slots not read: no estimate", row9(r) && row9(r).big.length === 0 && /Not an exact match/.test(row9(r).text), JSON.stringify(row9(r)));
  // 13. filters that hide copies never make a row exact
  for (const st of [{ left: "0" }, { left: "2" }, { min: "9", minT: "9" }, { cond: "enhanced" }, { show: { now: 1, older: 0, sold: 0 } }]) {
    r = await draw({ ex: FX("reviewer"), buy: [{ u: 25000000, x: { SLOTS: 0 } }], state: st });
    ok("J13 filter " + JSON.stringify(st) + " leaves 9 ATT two versions", row9(r) && row9(r).big.length === 0 && row9(r).versions.length === 2 && no305(r), JSON.stringify(row9(r)));
  }
  // 14. visitor and member: a held listing the member sees (and the visitor doesn't) changes nothing about exactness
  const vis = await draw({ ex: FX("reviewer") }), mem = await draw({ ex: FX("reviewer"), buy: [{ u: HELD, x: { SLOTS: 0 }, h: 0.05 }] });
  ok("J14 visitor: never sees the held listing's price", !/123,456,789|123\.4/.test(vis.all), "");
  ok("J14 member and visitor: 9 ATT is two versions for both, with the same estimates", row9(vis).versions.length === 2 && row9(mem).versions.length === 2 && /20,000,000/.test(ver(mem, /^0 slots left/).text) && /20,000,000/.test(ver(vis, /^0 slots left/).text) && row9(mem).big.length === 0, JSON.stringify([row9(vis), row9(mem)]));
  // 16. an item the registry can't name: three sales belong to no exact line. They are a group of their own, never
  // folded into the one exact version left
  r = await draw({ ex: FX("unnamed-item-unread") });
  ok("J16 sales with no exact line: their own group, the row is never one price", row9(r) && row9(r).big.length === 0 && row9(r).versions.length === 2 && /^Sales not fully read/.test(row9(r).versions[1].text) && /20,000,001 mesos/.test(row9(r).versions[0].text), JSON.stringify(row9(r)));
  // 17. a public copy from another registry version, or built without the registry, is not used (thread 02)
  for (const [tag, rv] of [["another registry version", "1999-01-01.old"], ["no registry", null]]) {
    r = await draw({ ex: Object.assign({}, FX("one-version"), { rv: rv }) });
    ok("J17 " + tag + ": the public copy is not used", !row9(r) && !/41M|41,000,000/.test(r.all), JSON.stringify(r.rows));
  }
  // 18. R6/R17 (Cycle 8): "ex" is Windia's only, and only while fresh and whole; otherwise today's table (the board's
  // own copies) is shown. Control first: a fresh, whole Windia copy is used, also just inside the 6 hours.
  const USED = (r) => row9(r) && row9(r).big[0] === "41M" && r.why === "used";
  const NOTUSED = (r) => !/41M|41,000,000/.test(r.all);
  r = await draw({ ex: FX("one-version") });
  ok("J18 control: a fresh Windia copy is used", USED(r), JSON.stringify([r.why, row9(r)]));
  r = await draw({ ex: FX("one-version", { __rel: -6 * 3600 + 120 }) });
  ok("J18 control: 5 h 58 min old is still used", USED(r), JSON.stringify([r.why, row9(r)]));
  const F = (o) => FX("one-version", o);
  for (const [tag, ex, why] of [
    ["older than 6 hours", F({ __rel: -6 * 3600 - 120 }), "stale"],
    ["built in the future", F({ __rel: 3600 }), "future"],
    ["no build time", F({ __rel: null }), "no-time"],
    ["build time not a number", F({ __rel: null, at: "1766300000" }), "no-time"],
    ["marked Zenith", F({ w: "Zenith" }), "world"],
    ["no world", F({ w: undefined }), "world"],
    ["schema 1", F({ sv: 1 }), "schema"],
    ["lines not a list", F({ lines: "x" }), "malformed"],
    ["a line with no key", F({ lines: [{ estimate: 41000000 }] }), "malformed"],
    ["a stat value not a number", F({ stats: { ATT: [{ value: "9", estimate: 41000000, basis: "sold", sales: 3 }] } }), "malformed"],
    ["stats a list", F({ stats: [] }), "malformed"],
    ["ex a string", "41000000", "malformed"],
    ["ex a list", [F()], "malformed"],
  ]) {
    r = await draw({ ex: ex, buy: [{ u: 25000000, x: { SLOTS: 0 } }] });
    ok("J18 " + tag + ": not used, today's table shown (" + why + ")", NOTUSED(r) && r.why === why && r.rows.length > 0, JSON.stringify([r.why, r.rows.slice(0, 2)]));
  }
  // the board on Zenith: a Windia copy is never used there, however fresh
  r = await draw({ ex: FX("one-version"), buy: [{ u: 25000000, x: { SLOTS: 0 } }] }, "desktop@zenith");
  ok("J18 board on Zenith: the Windia copy is not used", NOTUSED(r) && r.why === "board-world" && r.rows.length > 0, JSON.stringify([r.why, r.rows.slice(0, 2)]));
  // 19. Windia's separate file (data/equip-ex-windia.json, thread 06): header w/at/rv/sv, items by name
  const FILE = (n, o) => { const it = FX(n); const h = { sv: it.sv, w: "Windia", rv: it.rv, __rel: -60 }; delete it.sv; delete it.w; delete it.rv; delete it.__rel; return Object.assign(h, { items: { "Work Gloves": it } }, o || {}); };
  const B1 = [{ u: 25000000, x: { SLOTS: 0 } }];
  r = await draw({ file: FILE("one-version") });
  ok("J19 file: a fresh Windia file prices the item", USED(r), JSON.stringify([r.why, row9(r)]));
  r = await draw({ ex: FX("one-version"), file: FILE("reviewer") });
  ok("J19 file: the row's own ex wins over the file", USED(r), JSON.stringify([r.why, row9(r)]));
  for (const [tag, file, why] of [
    ["no file", null, "absent"],
    ["file older than 6 hours", FILE("one-version", { __rel: -6 * 3600 - 120 }), "stale"],
    ["file marked Zenith", FILE("one-version", { w: "Zenith" }), "world"],
    ["file from another registry", FILE("one-version", { rv: "1999-01-01.old" }), "registry"],
    ["file items not an object", FILE("one-version", { items: [] }), "malformed"],
    ["file a list", [], "malformed"],
    ["file has no entry for the item", FILE("one-version", { items: { "Pan Lid": {} } }), "absent"],
  ]) {
    r = await draw({ file: file, buy: B1 });
    ok("J19 " + tag + ": not used, today's table shown (" + why + ")", NOTUSED(r) && r.why === why && r.rows.length > 0, JSON.stringify([r.why, r.rows.slice(0, 2)]));
  }
  // the real fetch: served file used on Windia; a 404 or broken JSON falls back; Zenith never asks for it
  {
    const pw = await pg("desktop"), pz = await pg("desktop@zenith"); let served = null, hitsW = 0, hitsZ = 0;
    const route = (cnt) => async (rt) => { cnt(); if (served === 404) return rt.fulfill({ status: 404, body: "" }); return rt.fulfill({ status: 200, contentType: "application/json", body: served }); };
    await pw.route(/\/data\/equip-ex-windia\.json/, route(() => hitsW++)); await pz.route(/\/data\/equip-ex-windia\.json/, route(() => hitsZ++));
    const at = await pw.evaluate(() => Math.floor(Date.now() / 1000) - 60), F1 = FILE("one-version"); delete F1.__rel; F1.at = at;
    served = JSON.stringify(F1); r = await draw({ file: "FETCH" });
    ok("J19 fetched file: used on Windia", USED(r) && hitsW === 1, JSON.stringify([r.why, hitsW]));
    served = 404; r = await draw({ file: "FETCH", buy: B1 });
    ok("J19 fetched file missing (404): today's table", NOTUSED(r) && r.why === "absent" && r.rows.length > 0, JSON.stringify([r.why, hitsW]));
    served = "{not json"; r = await draw({ file: "FETCH", buy: B1 });
    ok("J19 fetched file not JSON: today's table", NOTUSED(r) && r.why === "absent" && r.rows.length > 0, JSON.stringify([r.why, hitsW]));
    served = JSON.stringify(F1); r = await draw({ file: "FETCH", buy: B1 }, "desktop@zenith");
    ok("J19 Zenith board: never fetches Windia's file", NOTUSED(r) && (r.why === "absent" || r.why === "board-world") && hitsZ === 0, JSON.stringify([r.why, hitsZ]));
    await pw.unroute(/\/data\/equip-ex-windia\.json/); await pz.unroute(/\/data\/equip-ex-windia\.json/);
  }
  // 15. phones and tablets: the version lines fit
  for (const view of ["phone", "tablet"]) {
    r = await draw({ ex: FX("reviewer"), buy: [{ u: 25000000, x: { SLOTS: 0 } }] }, view);
    ok("J15 " + view + ": versions shown and nothing scrolls sideways", row9(r) && row9(r).versions.length === 2 && r.wide <= 1, "wide " + r.wide);
  }
  const bad = results.filter((x) => !x[1]);
  console.log(bad.length ? `${results.length - bad.length} passed, ${bad.length} failed: ${bad.map((x) => x[0]).join(", ")}` : `all ${results.length} passed`);
  await browser.close();
  process.exit(bad.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
