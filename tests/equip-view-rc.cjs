// Equipment view release candidate (Cycle 6, thread 01): checks the real board with assets/equip-view.js on the recorded
// market pack (synthetic seller names), offline. Every number is recomputed here from the board's own data with this
// file's own code, never by calling the view's functions.
//   NODE_PATH=$(npm root -g) node tests/equip-view-rc.cjs          (SITE_OVERLAY=<dir> plants a faulty file; see tests/equip-view-faults.cjs)
"use strict";
// Dec 22 2026: equipment opens the B1 card by default (PR 1037); this test is about the card before it, so it asks
// for that card with ?equip=cur (B1 has its own test, tests/equip-b1.cjs)
const S = require("./qa/site.cjs");
const results = []; function ok(name, pass, info) { results.push([name, !!pass, info]); console.log((pass ? "ok   " : "FAIL ") + name + (pass ? "" : "  " + String(info).slice(0, 300))); }
const DAY = 864e5;
async function card(open, item, view, qs) {
  qs = qs || ""; if (!/equip=/.test(qs)) qs += (qs ? "&" : "?") + "equip=cur";   // the card before B1 (see the note at the top)
  const p = await open("/" + qs + "#item=" + encodeURIComponent(item), view);
  await p.waitForFunction(() => { const D = window.fmD && window.fmD(); return D && !D.preview && document.querySelector("#ip .ih"); }, null, { timeout: 40000 });
  await p.waitForFunction(() => document.querySelector(".eqv .eq-vt") || /equip=old/.test(location.search), null, { timeout: 20000 }).catch(() => {});
  return p;
}
// this test's own reading of the board's copies: total shown for k, 0 only on a complete read where the stat can roll to 0
const OWN = `(function(){
  window.__own = function (name, k) {
    var D = fmD(), i = D.byName[name], now = Date.now(), fb = (window.__fb = window.__fb || {});
    function tot(l) { var x = l.x; if (!x) return null; if (typeof x[k] === "number") return x[k]; if (typeof x.SLOTS !== "number") return null; var b = (i.__base || {})[k] || 0; var r = b > 0 ? Math.min(Math.floor(b / 10) + 1, 5) : 0; return b - r <= 0 ? 0 : null; }
    // one copy sent by several scanners is one listing: one row per seller, price, slots left and stats
    var key = function (l) { var x = l.x || {}; return String(l.s).toLowerCase() + "|" + l.u + "|" + x.SLOTS + "|" + Object.keys(x).filter(function (q) { return /^[A-Z]+$/.test(q) && q !== "SLOTS" && q !== "UP"; }).sort().map(function (q) { return q + x[q]; }).join(","); };
    var seenB = {}, buy = (i.buy || []).filter(function (l) { if (l.chat || l.b || l.st === "gone" || l.st === "sold") return false; var k0 = key(l); if (seenB[k0]) return false; seenB[k0] = 1; return true; });
    var sales = (i.sales || []).filter(function (l) { return !l.chat && !l.b && now - l.t <= 14 * 864e5; });
    var vals = {};
    buy.forEach(function (l) { var v = tot(l); if (v == null) return; var o = (vals[v] = vals[v] || { now: [], sold: [], byLeft: {} }); o.now.push(l.u); var lf = l.x && typeof l.x.SLOTS === "number" ? String(l.x.SLOTS) : "?"; o.byLeft[lf] = Math.min(o.byLeft[lf] == null ? Infinity : o.byLeft[lf], l.u); });
    sales.forEach(function (l) { var v = tot(l); if (v == null) return; (vals[v] = vals[v] || { now: [], sold: [], byLeft: {} }).sold.push(l); });
    return Object.keys(vals).map(Number).map(function (v) {
      var sl = vals[v].sold, who = {}; sl.forEach(function (l) { if (typeof l.s === "string" && l.s.trim() && !l.nu && !/^\\s*(\\?+|unknown)\\s*$/i.test(l.s)) who[l.s.toLowerCase().trim()] = 1; });
      return { v: v, now: vals[v].now.length, cheapest: vals[v].now.length ? Math.min.apply(null, vals[v].now) : null, sold: sl.length, sellers: Object.keys(who).length, byLeft: vals[v].byLeft };
    });
  };
})();`;
function money(s) { const m = /^([\d.]+)([KMB]?)$/.exec(String(s).replace(/,/g, "")); if (!m) return null; return +m[1] * ({ "": 1, K: 1e3, M: 1e6, B: 1e9 })[m[2]]; }
(async () => {
  const { browser, open } = await S.start();
  for (const world of ["windia", "zenith"]) {
    const qs = world === "zenith" ? "?w=zenith" : "";
    const p = await card(open, "Work Gloves", "desktop", qs);
    // base stats for this test's reading come from the card's own Base line (W.DEF 6 · Crit Rate 1)
    await p.evaluate(OWN); await p.evaluate(() => { const D = fmD(); D.byName["Work Gloves"].__base = { WDEF: 6, CRIT: 1 }; });
    // a long version list shows the 6 with the most copies and a button for all of them (Dec 20 2026): read it shut,
    // then open every list so the checks below see every version
    const shut = await p.evaluate(() => [...document.querySelectorAll(".eqv .eq-lnrow")].map((t) => ({ li: t.querySelectorAll("li").length, btn: (t.querySelector(".eq-vmore") || {}).textContent || "" })));
    await p.evaluate(() => { let b, n = 0; while ((b = document.querySelector('.eqv .eq-vmore[aria-expanded="false"]')) && n++ < 50) b.click(); });
    const opened = await p.evaluate(() => [...document.querySelectorAll(".eqv .eq-lnrow")].map((t) => t.querySelectorAll("li").length));
    ok(world + " long-version-lists-shut-with-a-count", shut.length === opened.length && shut.every((x, j) => opened[j] <= 6 ? x.li === opened[j] && !x.btn : x.li === 6 && new RegExp("^Show all " + opened[j] + " versions").test(x.btn)), JSON.stringify({ shut, opened }));
    const shown = await p.evaluate(() => [...document.querySelectorAll(".eqv .eq-vt tbody tr")].filter((r) => r.querySelector(".eq-vb")).map((r) => {
      const td = r.querySelectorAll("td"); return { v: +r.querySelector(".eq-vb").textContent, now: td[1].innerText.trim(), cheap: (td[2].querySelector(".eq-pr") || {}).textContent || null, cheapEx: (td[2].querySelector(".eq-ex") || {}).textContent || null, soldBig: (td[3].querySelector(".eq-pr") || {}).textContent || null, soldTxt: td[3].innerText,
        mixed: !!(r.nextElementSibling && r.nextElementSibling.classList.contains("eq-lnrow")), groups: r.nextElementSibling && r.nextElementSibling.classList.contains("eq-lnrow") ? [...r.nextElementSibling.querySelectorAll("li")].map((li) => li.innerText) : [] };
    }));
    const own = await p.evaluate(() => window.__own("Work Gloves", "ATT"));
    const W = world;
    const orMore = await p.evaluate(() => (document.querySelector(".eqv .eq-vt").innerText.match(/.{0,40}or more.{0,20}/i) || [""])[0]);
    ok(W + " every-value-own-row", shown.length >= 3 && new Set(shown.map((r) => r.v)).size === shown.length && !orMore, JSON.stringify(shown.map((r) => r.v)) + " " + orMore);
    const top = Math.max(...own.filter((o) => o.now).map((o) => o.v));
    ok(W + " highest-listed-value-has-a-row", shown.some((r) => r.v === top), "top " + top + " rows " + shown.map((r) => r.v));
    let bad = [];
    // a row whose copies differ in slots left shows no single price: each slot group's own cheapest is in its line
    const grpNum = (t) => { const m = /cheapest [^(]*\(([\d,]+) mesos\)/.exec(t); return m ? +m[1].replace(/,/g, "") : null; };
    own.filter((o) => o.now).forEach((o) => { const r = shown.find((x) => x.v === o.v); if (!r || !r.mixed) return;
      // finding J (Cycle 7): a slot group can be split further into versions (condition, other priced stats); the
      // cheapest of the versions with those slots left is that slot group's cheapest
      Object.keys(o.byLeft).forEach((lf) => { const gs = r.groups.filter((t) => lf === "?" ? /^Slots not read/.test(t) : new RegExp("^" + lf + " slots? left").test(t)), nums = gs.map(grpNum).filter((n) => n != null), g = nums.length ? Math.min(...nums) : null; if (g !== o.byLeft[lf]) bad.push({ v: o.v, left: lf, want: o.byLeft[lf], got: gs }); });
      // and no slot group lists copies this test's own reading doesn't put at that value (an unread stat read as 0)
      r.groups.filter((t) => grpNum(t) != null).forEach((t) => { const m = /^(\d+) slots? left/.exec(t), lf = m ? m[1] : "?"; if (o.byLeft[lf] == null) bad.push({ v: o.v, extraGroup: t.slice(0, 80) }); }); });
    shown.filter((r) => r.mixed && !own.some((o) => o.v === r.v && o.now)).forEach((r) => { if (r.groups.some((t) => grpNum(t) != null)) bad.push({ v: r.v, listedButNotOwn: r.groups[0].slice(0, 80) }); });
    ok(W + " mixed-slots-priced-per-group", bad.length === 0, JSON.stringify(bad.slice(0, 3)) + " mixed rows " + shown.filter((r) => r.mixed).map((r) => r.v));
    bad = shown.filter((r) => r.mixed && (r.cheap || r.soldBig));
    ok(W + " mixed-slots-no-single-price", bad.length === 0 && shown.some((r) => r.mixed), JSON.stringify(bad.slice(0, 3)));
    bad = [];
    own.filter((o) => o.now).forEach((o) => { const r = shown.find((x) => x.v === o.v); if (r && r.mixed) return; if (!r || +r.now !== o.now || !r.cheap || money(r.cheap) == null || Math.abs(money(r.cheap) - o.cheapest) / o.cheapest > 0.06) bad.push({ o, r }); });
    ok(W + " cheapest-by-own-value", bad.length === 0, JSON.stringify(bad.slice(0, 3)));
    bad = shown.filter((r) => r.soldBig).filter((r) => { const o = own.find((x) => x.v === r.v); return !o || o.sold < 3 || o.sellers < 2; });
    ok(W + " no-estimate-without-evidence", bad.length === 0, JSON.stringify(bad.slice(0, 3)));
    bad = shown.filter((r) => r.cheap && (!r.cheapEx || !/^[\d,]+ mesos$/.test(r.cheapEx) || Math.abs(money(r.cheap) - +r.cheapEx.replace(/[^\d]/g, "")) / +r.cheapEx.replace(/[^\d]/g, "") > 0.06));
    ok(W + " full-meso-number-shown", bad.length === 0, JSON.stringify(bad.slice(0, 3)));
    // the copies table: a copy whose popup gave no ATT and no slots line shows "not read", never 0
    const unk = await p.evaluate(() => [...document.querySelectorAll(".eqv .eq-ct tbody tr .eq-c-s")].map((e) => e.innerText));
    ok(W + " copies-stat-first", unk.length > 0 && unk.every((t) => /^(\d+ ATT|not read)$/.test(t)), JSON.stringify(unk.slice(0, 5)));
    const unread = await p.evaluate(() => { const i = fmD().byName["Work Gloves"]; return (i.buy || []).filter((l) => l.x && typeof l.x.ATT !== "number" && typeof l.x.SLOTS !== "number" && !l.chat).length; });
    if (unread) {
      await p.selectOption(".eqv .eq-f select >> nth=2", "price"); await p.waitForTimeout(300);
      const all = await p.evaluate(() => { const r = []; return [...document.querySelectorAll(".eqv .eq-ct tbody tr .eq-c-s")].map((e) => e.innerText); });
      ok(W + " unknown-never-zero", all.includes("not read"), "partial reads " + unread);
    } else ok(W + " unknown-never-zero (no partial read in pack: covered by synthetic test)", true);
    // filters keep what was typed
    await p.fill(".eqv .eq-f input >> nth=0", "1,234"); await p.press(".eqv .eq-f input >> nth=0", "Enter"); await p.dispatchEvent(".eqv .eq-f input >> nth=0", "change"); await p.waitForTimeout(400);
    const typed = await p.evaluate(() => ({ v: document.querySelector(".eqv .eq-f input").value, note: document.querySelector(".eqv").innerText.includes("is not a whole number") }));
    ok(W + " typed-filter-kept", typed.v === "1,234" && typed.note, JSON.stringify(typed));
    await p.fill(".eqv .eq-f input >> nth=0", "10"); await p.dispatchEvent(".eqv .eq-f input >> nth=0", "change"); await p.waitForTimeout(400);
    const ge10 = await p.evaluate(() => [...document.querySelectorAll(".eqv .eq-ct tbody tr .eq-c-s")].map((e) => e.innerText));
    const want10 = own.filter((o) => o.v >= 10).reduce((a, o) => a + o.now + o.sold, 0);
    ok(W + " min-filter", ge10.every((t) => +t.split(" ")[0] >= 10) && (want10 === 0 || ge10.length > 0), JSON.stringify(ge10.slice(0, 6)) + " want " + want10);
    // compare
    await p.fill(".eqv .eq-f input >> nth=0", ""); await p.dispatchEvent(".eqv .eq-f input >> nth=0", "change"); await p.waitForTimeout(300);
    for (const n of [0, 6]) { await p.locator(".eqv .eq-ct .eq-pk").nth(n).click(); await p.waitForTimeout(250); }
    const cmp = await p.evaluate(() => { const c = document.querySelector(".eqv .eq-cmp"); return c ? { txt: c.innerText, cols: c.querySelectorAll("tr:first-child th").length } : null; });
    ok(W + " compare-two", cmp && cmp.cols === 3 && /PRICE AND EVIDENCE/i.test(cmp.txt) && !/score/i.test(cmp.txt.replace(/No overall score/, "")), cmp && cmp.txt.slice(0, 200));
    await p.close();
  }
  // the search: "10+ att work gloves" opens the card already narrowed to 10 or more ATT
  for (const view of ["desktop", "phone"]) {
    const p = await open("/?equip=cur", view);   // the card before B1 (see the note at the top)
    await p.waitForFunction(() => { const D = window.fmD && window.fmD(); return D && !D.preview; }, null, { timeout: 40000 });
    await p.fill("#q", "10+ att work gloves"); await p.waitForTimeout(1500);
    await p.evaluate(() => { location.hash = "item=Work%20Gloves"; }); await p.waitForSelector(".eqv .eq-ct", { timeout: 20000 });
    const st = await p.evaluate(() => ({ min: document.querySelector(".eqv .eq-f input").value, rows: [...document.querySelectorAll(".eqv .eq-ct tbody tr .eq-c-s")].map((e) => e.innerText) }));
    ok(view + " search-10plus-narrows", st.min === "10" && st.rows.length > 0 && st.rows.every((t) => +t.split(" ")[0] >= 10), JSON.stringify(st));
    // phone and desktop: nothing wider than the screen
    const wide = await p.evaluate(() => { const e = document.querySelector(".eqv"), right = Math.max(e.getBoundingClientRect().right, ...[...e.querySelectorAll("tr, .eq-f, .eq-chips")].map((r) => r.getBoundingClientRect().right)); return { page: document.scrollingElement.scrollWidth - innerWidth, eqv: e.scrollWidth - e.clientWidth, past: Math.round(right - innerWidth) }; });
    ok(view + " no-sideways-scroll", wide.page <= 1 && wide.eqv <= 1 && wide.past <= 1, JSON.stringify(wide));
    await p.close();
  }
  for (const view of ["tablet", "phone"]) {
    const p = await card(open, "Work Gloves", view, ""); const w = await p.evaluate(() => { const e = document.querySelector(".eqv"); return e ? { page: document.scrollingElement.scrollWidth - innerWidth, eqv: e.scrollWidth - e.clientWidth, past: Math.round(Math.max(e.getBoundingClientRect().right, ...[...e.querySelectorAll("tr, .eq-f, .eq-chips")].map((r) => r.getBoundingClientRect().right)) - innerWidth), tap: Math.min(...[...e.querySelectorAll("button,select,input[type=text]")].filter((b) => b.offsetParent).map((b) => b.getBoundingClientRect().height)) } : null; });
    ok(view + " card-fits-and-taps", w && w.page <= 1 && w.eqv <= 1 && w.past <= 1 && w.tap >= 32, JSON.stringify(w)); await p.close();
  }
  // QA-011: with a wider fallback font (CI runners have no Inter; DejaVu Sans), no part of the item card may set the
  // card's width: the "More stats" fold's one-line subtitle used to widen the whole card 33-46 px past a phone screen
  // and on a 320 px phone the exact-value table fits too: its headings wrap instead of setting the columns' widths
  for (const view of ["phone", "narrow"]) {
    const p = await card(open, "Work Gloves", view, "");
    await p.addStyleTag({ content: "*{font-family:'DejaVu Sans',Verdana,sans-serif!important}" }); await p.waitForTimeout(400);
    const w = await p.evaluate(() => { const ip = document.querySelector("#ip"), W = innerWidth, track = parseFloat(getComputedStyle(ip).gridTemplateColumns);
      const kids = [...ip.children].filter((c) => c.getBoundingClientRect().width > 0).map((c) => [c.className.split(" ").join("."), Math.round(c.getBoundingClientRect().right - W)]);
      const font = getComputedStyle(document.querySelector(".cfb small") || ip).fontFamily;
      // and once it fits, the head's figure labels wrap instead of running into the next figure
      const spill = [...ip.querySelectorAll(".hstat .hsv")].filter((d) => d.scrollWidth > d.clientWidth + 1).map((d) => d.innerText.replace(/\s+/g, " ").slice(0, 40));
      const e = document.querySelector(".eqv");
      return { W, page: document.scrollingElement.scrollWidth - W, track: Math.round(track), inner: ip.clientWidth, past: kids.filter((k) => k[1] > 1), spill, eqv: e.scrollWidth - e.clientWidth, font }; });
    ok(view + " wide-font-card-fits", /DejaVu/.test(w.font) && w.page <= 1 && w.track <= w.inner && w.past.length === 0 && w.spill.length === 0 && w.eqv <= 1, JSON.stringify(w)); await p.close();
  }
  // phone (Dec 21 2026): the card starts short. 8 copies and a "Show N more" button that adds 20; version lists start
  // at 2 with a button for all; the long "Not one exact match" sentence is said once, later rows keep a short form.
  {
    const p = await card(open, "Work Gloves", "phone", "");
    const a = await p.evaluate(() => { const e = document.querySelector(".eqv"); const lists = [...e.querySelectorAll(".eq-vt tr.eq-lnrow")];
      return { copies: e.querySelectorAll(".eq-ct tbody tr").length, more: (e.querySelector(".eq-more") || {}).textContent || "",
        longest: Math.max(0, ...lists.map((r) => r.querySelectorAll("li").length)), full: lists.filter((r) => /^Not one exact match/.test(r.querySelector(".eq-ln").textContent)).length,
        short: lists.filter((r) => /^Versions with \d+ ATT, each priced on its own:$/.test(r.querySelector(".eq-ln").textContent)).length, lists: lists.length }; });
    await p.click(".eqv .eq-more"); await p.waitForTimeout(300);
    const b = await p.evaluate(() => document.querySelectorAll(".eqv .eq-ct tbody tr").length);
    // QA-004: an equipment listing's stat tag ("9 ATT") in Where to buy is fully shown on a phone, never cut off
    const tg = await p.evaluate(() => [...document.querySelectorAll("#ip .list .li")].slice(0, 15).map((li) => { const b = li.querySelector(".lshop > b"), t = li.querySelector(".lgt"); if (!b || !t) return null;
      const br = b.getBoundingClientRect(), tr = t.getBoundingClientRect(); return { t: t.textContent, cut: b.scrollWidth > b.clientWidth + 1 && getComputedStyle(b).overflow !== "visible", out: tr.right > Math.min(innerWidth, li.getBoundingClientRect().right) + 1 }; }).filter(Boolean));
    ok("phone listing-stat-tags-shown", tg.length >= 5 && tg.every((x) => !x.cut && !x.out && /^(\d+ [A-Za-z. ]+|[A-Za-z. ]+ not read)$/.test(x.t)), JSON.stringify(tg.slice(0, 6)));
    ok("phone starts-short", a.copies === 8 && /^Show 20 more \(\d+ not shown yet\)$/.test(a.more) && b === 28 && a.longest <= 2 && a.lists > 1 && a.full === 1 && a.short === a.lists - 1, JSON.stringify({ a, b }));
    await p.close();
    const d = await card(open, "Work Gloves", "desktop", "");
    const c = await d.evaluate(() => { const e = document.querySelector(".eqv"); const lists = [...e.querySelectorAll(".eq-vt tr.eq-lnrow")];
      return { copies: e.querySelectorAll(".eq-ct tbody tr").length, full: lists.filter((r) => /^Not one exact match/.test(r.querySelector(".eq-ln").textContent)).length, lists: lists.length }; });
    ok("desktop keeps-40-and-full-sentences", c.copies === 40 && c.full === c.lists, JSON.stringify(c)); await d.close();
  }
  // tablets and narrow windows (641-1024 px): the copies table never makes the item window scroll sideways (09, Dec 21)
  { const bad = [];
    for (const w of [641, 700, 768, 1000]) for (const qs of ["", "?w=zenith"]) {
      const p = await card(open, "Work Gloves", "tablet", qs); await p.setViewportSize({ width: w, height: 1000 }); await p.waitForTimeout(400);
      // a shop title with no spaces (09 saw a 32-digit one on Zenith, Dec 21) must not widen the table either
      await p.evaluate(() => { const c = document.querySelector(".eqv table.eq-ct td.eq-c-w"); if (c) c.textContent = "7".repeat(32) + " · ch 9"; }); await p.waitForTimeout(100);
      const r = await p.evaluate(() => { const sc = document.querySelector("#side") || document.scrollingElement; return { side: sc.scrollWidth - sc.clientWidth, page: document.scrollingElement.scrollWidth - innerWidth }; });
      if (r.side > 1 || r.page > 1) bad.push({ w, qs, ...r }); await p.close(); }
    ok("tablet copies-table-fits", bad.length === 0, JSON.stringify(bad)); }
  // stat tags in Where to buy below desktop: fully shown when the seller line is long, also when the seller's name
  // wasn't read (span.unk takes the b's place), at 641 px as well as on phones (09, Dec 21)
  for (const [view, w] of [["phone", 0], ["tablet", 641], ["tablet", 900]]) {
    const p = await card(open, "Work Gloves", view, ""); if (w) { await p.setViewportSize({ width: w, height: 1000 }); await p.waitForTimeout(300); }
    const tg = await p.evaluate(() => { const lis = [...document.querySelectorAll("#ip .list .li")].filter((li) => li.querySelector(".lshop > b .lgt")).slice(0, 12);
      // stand-ins as live data has them: a very long seller name, and one row whose name wasn't read
      lis.forEach((li, k) => { const b = li.querySelector(".lshop > b"), t = b.querySelector(".lgt"); if (k % 3 === 0) { const u = document.createElement("span"); u.className = "unk"; u.textContent = "name not read · see it on stream "; u.appendChild(t); b.replaceWith(u); } else b.firstChild.textContent = "Averyveryverylongsellername" + k + " "; });
      return lis.map((li) => { const b = li.querySelector(".lshop > :first-child"), t = li.querySelector(".lgt"); const br = b.getBoundingClientRect(), tr = t.getBoundingClientRect();
        return { t: t.textContent, unk: b.tagName === "SPAN", cut: b.scrollWidth > b.clientWidth + 1 && getComputedStyle(b).overflow !== "visible", out: tr.right > Math.min(innerWidth, li.getBoundingClientRect().right) + 1 || tr.width < 4 }; }); });
    ok(view + (w ? " " + w : "") + " listing-stat-tags-long-and-unread", tg.length >= 6 && tg.some((x) => x.unk) && tg.every((x) => !x.cut && !x.out), JSON.stringify(tg.filter((x) => x.cut || x.out).slice(0, 4)));
    await p.close(); }
  // the old card stays one switch away, and other equipment works the same way
  { const p = await card(open, "Work Gloves", "desktop", "?equip=old"); ok("old-card-switch", !(await p.$(".eqv")) && !!(await p.$(".pbjump")), "eqv on old"); await p.close(); }
  for (const it of ["Blue Arten", "Steel Slain", "Dark Cleave"]) {
    const p = await card(open, it, "desktop", ""); const r = await p.evaluate(() => ({ eqv: !!document.querySelector(".eqv .eq-vt"), rows: document.querySelectorAll(".eqv .eq-ct tbody tr").length, k: (document.querySelector(".eqv h4") || {}).textContent }));
    ok("other-equip " + it, r.eqv && r.rows > 0, JSON.stringify(r)); await p.close();
  }
  await browser.close();
  const fail = results.filter((r) => !r[1]);
  console.log(fail.length ? results.length - fail.length + " passed, " + fail.length + " failed: " + fail.map((r) => r[0]).join(", ") : "all " + results.length + " passed");
  process.exit(fail.length ? 1 : 0);
})().catch((e) => { console.error("CRASH", e); process.exit(2); });
