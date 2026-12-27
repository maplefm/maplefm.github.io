// Dec 22 2026: equipment opens the B1 card by default (PR 1037); this test is about the card before it, so it asks
// for that card with ?equip=cur (B1 has its own test, tests/equip-b1.cjs)
// Cycle 7 Stage C: the owner's section 10 demonstrations for the equipment card (PR 969), on the real board (recorded
// market pack, offline) in both worlds. Every listing and sale below is made up here (made-up sellers "demo-…", no real
// data). The checks read what the card SHOWS (text in the table, version lines, copies list, compare), never the view's
// own numbers. Screenshots of each demonstration go to SHOTS=<dir> when set.
//   NODE_PATH=$(npm root -g) node tests/release/stage-c-demos.cjs            (SITE_CJS=<harness> for 2x screenshots)
// Covered elsewhere and cited in the release record, not repeated here: the board's data-load rule for 1-45 ATT/MATT
// at every slot count (tests/board-load-setaside-rc.cjs), "10+ att work gloves" from the site search box on the recorded
// pack (tests/equip-view-rc.cjs), signed-in visitor/member/Club/Ko-fi rules (tests/signedin), every price surface
// agreeing (tests/xsurface), the formatter from 1 meso to 99B (tests/xsurface/formatters.cjs, tests/price-format-audit.cjs).
"use strict";
const fs = require("fs"), path = require("path");
const S = require(process.env.SITE_CJS || path.join(__dirname, "..", "qa", "site.cjs"));
const SHOTS = process.env.SHOTS ? path.resolve(process.env.SHOTS) : null; if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const results = []; function ok(name, pass, info) { results.push([name, !!pass]); console.log((pass ? "ok   " : "FAIL ") + name + (pass ? "" : "  " + String(info).slice(0, 500))); }
const MAX = 99999999999;   // the largest price the site formats (formatters.cjs range); 1 meso is the smallest

// runs in the page: draws one synthetic Work Gloves case with the real assets/equip-view.js and returns what it shows
const DRAW = async (c) => {
  const D = fmD(), base = D.byName["Work Gloves"], H = 36e5, now = Date.now();
  const tpl = (base.buy || [])[0] || (base.sales || [])[0]; let n = 0;
  const L = (o) => { const l = Object.assign({}, tpl); delete l.nu; delete l.xbad; delete l.xchk;
    return Object.assign(l, { i: "Work Gloves", u: o.u, q: 1, s: o.s || "demo-" + (n++), t: now - (o.h || 1) * H, ft: now - (o.h || 1) * H - H, st: o.st || "", b: false, chat: false,
      x: o.x === null ? null : Object.assign({ WDEF: 6, CRIT: 1, SLOTS: 0, UP: 5 }, o.x || {}) }); };
  const i = Object.assign({}, base, { buy: (c.buy || []).map(L), asks: [], sales: (c.sales || []).map(L) }); i.item = "Work Gloves"; delete i.ex;
  window.FMEQ._t.state["Work Gloves"] = undefined;
  if (c.state) window.FMEQ._t.state["Work Gloves"] = Object.assign({ k: null, exact: null, min: "", max: "", left: "", cond: "", show: { now: 1, older: 1, sold: 1 }, sort: "stat", pick: [], diff: true, more: 0, minT: "", maxT: "" }, c.state);
  let host = document.getElementById("demo-host"); if (host) host.remove();
  host = document.createElement("div"); host.id = "demo-host"; host.className = "eqv-demo"; (document.querySelector("#ip") || document.body).appendChild(host);
  await window.FMEQ.render(i, host);
  if (c.pickAll) { const s0 = window.FMEQ._t.state["Work Gloves"]; s0.pick = window.FMEQ._t.copies(i).filter((x) => x.kind === "now").map((x) => x.id).slice(0, 3); await window.FMEQ.render(i, host); }
  const rows = [...host.querySelectorAll(".eq-vt tbody tr")].filter((t) => t.querySelector(".eq-vb")).map((t) => {
    const nx = t.nextElementSibling && t.nextElementSibling.classList.contains("eq-lnrow") ? t.nextElementSibling : null;
    return { v: t.querySelector(".eq-vb").textContent, text: t.innerText.replace(/\s+/g, " ").trim(), big: [...t.querySelectorAll("td:nth-child(4) .eq-pr")].map((e) => e.textContent),
             versions: nx ? [...nx.querySelectorAll("li")].map((li) => li.innerText.replace(/\s+/g, " ").trim()) : [] };
  });
  const copies = [...host.querySelectorAll(".eq-ct tbody tr")].map((t) => ({ stat: (t.querySelector(".eq-c-s") || {}).innerText || "", price: (t.querySelector(".eq-c-pr") || {}).innerText || "", text: t.innerText.replace(/\s+/g, " ").trim() }));
  const cmp = host.querySelector(".eq-cmp");
  host.scrollIntoView();
  return { rows, copies, more: (host.querySelector(".eq-more") || {}).textContent || "", cmp: cmp ? cmp.innerText.replace(/\s+/g, " ") : "", all: host.innerText, wide: Math.max(host.scrollWidth - host.clientWidth, document.scrollingElement.scrollWidth - innerWidth),
           world: (D.world || (location.search.match(/w=(\w+)/) || [0, "windia"])[1]), title: (host.querySelector("h4") || {}).textContent || "" };
};

(async () => {
  const { browser, open } = await S.start();
  const pages = {};
  async function pg(view, world) {
    const key = view + world; if (pages[key]) return pages[key];
    const p = await open((world === "zenith" ? "/?w=zenith&equip=cur" : "/?equip=cur") + "#item=" + encodeURIComponent("Work Gloves"), view);
    await p.waitForFunction(() => { const D = window.fmD && window.fmD(); return D && !D.preview && document.querySelector("#ip .ih"); }, null, { timeout: 40000 });
    await p.waitForFunction(() => document.querySelector(".eqv .eq-vt"), null, { timeout: 20000 });
    return (pages[key] = p);
  }
  // a page opened moments ago can still redraw its card (#ip) once, which takes the demo host with it: the picture is
  // then drawn again on the settled page (at most 3 tries). Checks use the draw that was pictured. (Dec 20 2026: the
  // first tablet picture crashed this way twice on main b5d73e56958; a crash is never a pass.)
  async function draw(c, view, world, shot) {
    const p = await pg(view || "desktop", world || "windia");
    for (let k = 0; ; k++) {
      const r = await p.evaluate(DRAW, c);
      if (!(SHOTS && shot)) return r;
      try {
        const h = await p.$("#demo-host"); if (!h) throw new Error("demo host not attached");
        await h.screenshot({ path: path.join(SHOTS, shot + ".png") });
        return r;
      } catch (e) {
        if (k >= 2 || !/not attached/i.test(String(e && e.message))) throw e;
        await p.waitForTimeout(1500);
      }
    }
  }
  const row = (r, v) => r.rows.find((x) => x.v === String(v)) || null;

  // every Work Gloves ATT value 0..20: clean 0 confirmed, natural/scrolled 9..15, Chaos-level 16..20 (04's table: top 20)
  const ladder = []; for (let v = 9; v <= 20; v++) ladder.push({ u: 1e6 * v * 3, x: { ATT: v, SLOTS: v >= 16 ? 0 : 1, UP: v >= 16 ? 5 : 4 } });
  ladder.push({ u: 150000, x: { ATT: 0, SLOTS: 5, UP: 0 } });                  // a clean glove: 0 ATT is a real, read value
  ladder.push({ u: 2000000, x: { ATT: undefined, SLOTS: undefined } });        // a partial read: the popup's last line (slots) not read, so ATT is unknown
  for (const world of ["windia", "zenith"]) {
    const W = world + " ";
    let r = await draw({ buy: ladder }, "desktop", world, world + "-01-ladder-0-to-20");
    ok(W + "1 9 ATT Work Gloves: own row, own price", row(r, 9) && /27M/.test(row(r, 9).text), JSON.stringify(row(r, 9)));
    ok(W + "2 10 ATT Work Gloves: own row, own price", row(r, 10) && /30M/.test(row(r, 10).text), JSON.stringify(row(r, 10)));
    const r1115 = [11, 12, 13, 14, 15].map((v) => row(r, v));
    ok(W + "4 11-15 ATT: one row each, each its own price", r1115.every((x, k) => x && new RegExp((33 + 3 * k) + "M").test(x.text)), JSON.stringify(r1115));
    const r1620 = [16, 17, 18, 19, 20].map((v) => row(r, v));
    ok(W + "5 16-20 ATT (legitimate, fully scrolled): kept, shown, own rows", r1620.every((x, k) => x && new RegExp((48 + 3 * k) + "M").test(x.text)), JSON.stringify(r1620));
    ok(W + "5 no cap and no \"or more\" group", !r.rows.some((x) => /or more|\+$/.test(x.v + " " + x.text)) && r.rows.length === 13, r.rows.map((x) => x.v).join(","));   // ("1 or more" slots left is a filter choice, not a stat group)
    const unread = r.copies.find((c) => /^2M/.test(c.price)) || {};
    ok(W + "8 0 ATT and unread ATT are different things", row(r, 0) && /150K/.test(row(r, 0).text) && !/2M/.test(row(r, 0).text) && /not read/i.test(unread.text || "") && !/^0 ATT/.test(unread.stat || ""), JSON.stringify({ zero: row(r, 0), unread }));
    // 3. the card's own "10+" filter (what the site search applies when you type "10+ att work gloves")
    r = await draw({ buy: ladder, state: { min: "10", minT: "10" } }, "desktop", world, world + "-03-filter-10plus");
    const stats = r.copies.map((c) => parseInt(c.stat, 10)).filter((x) => !isNaN(x));
    ok(W + "3 10+ ATT: only 10..20 listed, 20 included", stats.length === 11 && stats.every((x) => x >= 10) && stats.includes(20), JSON.stringify(stats));
    // 6. legitimate high MATT on gloves (04's table: MATT top 40)
    r = await draw({ buy: [{ u: 80e6, x: { ATT: 0, MATT: 33, SLOTS: 0, UP: 5 } }, { u: 120e6, x: { ATT: 0, MATT: 40, SLOTS: 0, UP: 5 } }], state: { k: "MATT" } }, "desktop", world, world + "-06-high-matt");
    ok(W + "6 high MATT (33, 40): own rows, 100M+ shown at full magnitude", row(r, 33) && row(r, 40) && /120M/.test(row(r, 40).text) && /120,000,000/.test(row(r, 40).text), JSON.stringify(r.rows));
    // 7. unknown stats: a read with no stats at all is never a clean 0 and never priced as one
    r = await draw({ buy: [{ u: 5e6, x: null }, { u: 9e6, x: { ATT: 9, SLOTS: 1 } }] }, "desktop", world, world + "-07-unknown-stats");
    ok(W + "7 unknown stats: shown as not read, not in the 0 row", !row(r, 0) && /not read/i.test(r.all) && row(r, 9), JSON.stringify(r.copies));
    // 9. several enhancement conditions at one value: each version priced on its own, no blended number
    const sold = (u, left, sel) => ({ u, s: sel, st: "sold", h: 30, x: { ATT: 9, SLOTS: left } });
    r = await draw({ sales: [sold(19e6, 0, "demo-a"), sold(20e6, 0, "demo-b"), sold(21e6, 0, "demo-c"), sold(40e6, 2, "demo-d"), sold(41e6, 2, "demo-e"), sold(42e6, 2, "demo-f")],
                     buy: [{ u: 25e6, x: { ATT: 9, SLOTS: 0 } }, { u: 44e6, x: { ATT: 9, SLOTS: 2 } }], pickAll: true }, "desktop", world, world + "-09-two-conditions");
    const r9 = row(r, 9);
    ok(W + "9 two conditions at 9 ATT: two versions, 20M and 41M, never 30.5M", r9 && r9.big.length === 0 && r9.versions.length === 2 && /20M/.test(r9.versions.join(" ")) && /41M/.test(r9.versions.join(" ")) && !/30\.5M|30,500,000/.test(r.all), JSON.stringify(r9));
    ok(W + "9 compare keeps each copy's own version", /20M/.test(r.cmp) && /41M/.test(r.cmp) && !/30\.5M/.test(r.cmp), r.cmp.slice(0, 300));
    // 10. no current listings: history only, nothing invented
    r = await draw({ sales: [sold(19e6, 0, "demo-a"), sold(20e6, 0, "demo-b")] }, "desktop", world, world + "-10-no-listings");
    ok(W + "10 no listings now: row kept, no estimate from 2 sales, no cheapest", row(r, 9) && /No|no estimate|not enough|insufficient/i.test(row(r, 9).text) && !/cheapest \d/i.test(row(r, 9).text), JSON.stringify(row(r, 9)));
    // 11. prices from 1 meso to the largest supported value keep their magnitude and their full number
    r = await draw({ buy: [{ u: 1, x: { ATT: 9, SLOTS: 1 } }, { u: 100e6, x: { ATT: 10, SLOTS: 1 } }, { u: MAX, x: { ATT: 11, SLOTS: 1 } }] }, "desktop", world, world + "-11-price-range");
    const pr = r.copies.map((c) => c.price);
    ok(W + "11 1 meso, 100M and 99.9B shown right with full numbers", pr.some((t) => /\b1\b(?! (?:slot|sale|shop|listed|copy|copies|version))/.test(t)) && pr.some((t) => /100M/.test(t) && /100,000,000/.test(t)) && pr.some((t) => /99,999,999,999/.test(t)), JSON.stringify(pr));
  }
  // 12. readability on desktop, tablet, phone: no sideways scroll, the stat first in each copy row
  for (const view of ["desktop", "tablet", "phone"]) {
    const r = await draw({ buy: ladder }, view, "windia", "windia-12-" + view);
    // a phone starts at 8 copies with a "Show N more" button (Dec 21 2026); larger screens start at 40
    const many = view === "phone" ? r.copies.length === 8 && /^Show \d+ more/.test(r.more) : r.copies.length > 10;
    ok("12 " + view + ": nothing wider than the screen, stat first", r.wide <= 1 && many && /^\d+ ATT/.test(r.copies[0].stat), JSON.stringify({ wide: r.wide, n: r.copies.length, more: r.more, first: r.copies[0] }));
  }
  // 14. worlds: the real board's copies for each world come only from that world's data
  for (const world of ["windia", "zenith"]) {
    const p = await open((world === "zenith" ? "/?w=zenith&equip=cur" : "/?equip=cur") + "#item=" + encodeURIComponent("Work Gloves"), "desktop");
    await p.waitForFunction(() => document.querySelector(".eqv .eq-vt"), null, { timeout: 40000 });
    const w = await p.evaluate(() => { const D = fmD(), i = D.byName["Work Gloves"], C = window.FMEQ._t.copies(i); const own = new Set([...(i.buy || []), ...(i.asks || []), ...(i.sales || [])]); return { n: C.length, foreign: C.filter((c) => !own.has(c.l)).length, world: D.world || null }; });
    ok("14 " + world + ": every copy on the card is this world's own", w.n > 0 && w.foreign === 0, JSON.stringify(w));
    await p.close();
  }
  await browser.close();
  const fail = results.filter((r) => !r[1]);
  console.log(fail.length ? results.length - fail.length + " passed, " + fail.length + " failed: " + fail.map((r) => r[0]).join(", ") : "all " + results.length + " passed");
  process.exit(fail.length ? 1 : 0);
})().catch((e) => { console.error("CRASH", e); process.exit(2); });
