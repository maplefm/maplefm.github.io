// Shared links on the B1 equipment card (owner Dec 22 2026, review branch). On the recorded pack (FIXTURE=market-a),
// the real board with the B1 card drawn for a link in each state. Checks: the linked listing has its own box and is never
// in the sorted shops or counted twice; desktop opens the linked value; only equivalent copies are compared, and only
// fresh cheaper ones are pointed out; sold needs a recorded sale; a gone listing never borrows another's details; a held
// deal shows nothing about it; ordinary browsing has no box. Also a real deal link through the board's own landing.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/equip-b1-links.cjs   (exit 1 on any failure)
const path = require("path"); const S = require(path.join(__dirname, "qa/site.cjs"));
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : ""));
const ITEM = "Steel Slain";
(async () => {
  const { browser, open } = await S.start();
  for (const view of ["phone", "desktop"]) {
    const p = await open("/#item=" + encodeURIComponent(ITEM), view);
    await p.waitForFunction(() => { const D = window.fmD && window.fmD(); return D && !D.preview && document.querySelector("#ip > .eqb1 .b2") && window.FMEQB; }, null, { timeout: 90000 });
    ok(view + ": ordinary browsing has no link box", !(await p.$("#ip .b2-lk")));
    const C = await p.evaluate(async (ITEM) => {
      const m = await window.FMEQB.model(ITEM, {}), now = Date.now(), H = 3600e3;
      const key = (c) => [c.P, c.read.value, c.cond, c.left, JSON.stringify(Object.keys(c.stats).filter((k) => k !== "SLOTS" && k !== "UP").sort().map((k) => [k, c.stats[k]]))].join("|");
      const asks = m.copies.filter((c) => c.kind === "ask" && c.ign && c.read.value != null && c.cond !== "unknown"), sold = m.copies.filter((c) => c.kind === "sold" && c.ign && c.read.value != null);
      const eq = (c) => asks.filter((o) => o !== c && key(o) === key(c));
      const fresh = (c) => now - c.t < H;
      const pick = (c) => c && { s: c.ign.toLowerCase(), seller: c.ign, p: c.u, sold: false, t: Math.floor(c.t / 1000), ready: true, held: false, eq: eq(c).length, cheaperFresh: eq(c).filter((o) => o.u < c.u && fresh(o)).length, cheaperStale: eq(c).filter((o) => o.u < c.u && !fresh(o)).length };
      const ch = asks.filter((c) => fresh(c) && eq(c).some((o) => o.u < c.u && fresh(o))).sort((a, b) => b.u - a.u)[0];
      const stale = asks.filter((c) => eq(c).length && eq(c).every((o) => !(o.u < c.u && fresh(o))) && eq(c).some((o) => o.u < c.u)).sort((a, b) => b.u - a.u)[0];
      const sd = sold.find((c) => !asks.some((a) => a.ign === c.ign && a.u === c.u));
      return { cheaper: pick(ch), stale: pick(stale), sold: sd && Object.assign(pick(sd), { sold: true }) };
    }, ITEM);
    const draw = (link) => p.evaluate(([ITEM, view, link]) => window.FMEQB.render(ITEM, { host: document.querySelector("#ip > .eqb1"), view, fresh: true, link }).then(() => {
      const ip = document.querySelector("#ip"), lk = ip.querySelector(".b2-lk"), list = [...ip.querySelectorAll(".b2-list .b2-shop")];
      const st = window.FMEQB.state(), rows = window.FMEQB.rows(), row = rows && rows.find((o) => o.k === st.sel);
      return { box: lk ? lk.innerText.replace(/\s+/g, " ") : null, boxCls: lk ? lk.className : "", sel: st.sel, rowAsks: row ? row.asks.length : null, count: (ip.querySelector(".b2-count") || {}).innerText || "",
        inList: list.filter((li) => link && li.innerText.toLowerCase().includes(link.s) && li.innerText.includes(window.FMEQB.fmt ? "" : "")).length, listN: list.length, listTxt: list.map((li) => li.innerText.replace(/\s+/g, " ")) };
    }), [ITEM, view, link]);
    if (!C.cheaper) ok(view + ": the pack has a listing with a cheaper equivalent seen within the hour", false);
    else {
      const r = await draw(C.cheaper);
      ok(view + ": live link: its own box, labelled", !!r.box && /From your link/.test(r.box), (r.box || "").slice(0, 90));
      ok(view + ": the cheaper equivalent is pointed out, without a count the list could contradict", /Cheaper: /.test(r.box || "") && !/\d+ cheaper/.test(r.box), (r.box.match(/Cheaper: [^×]*?ago/) || [""])[0]);
      if (view === "desktop") {
        ok("desktop: the linked value is opened beside the table", r.sel != null && r.rowAsks != null);
        ok("desktop: the linked listing is not in the sorted shops", !r.listTxt.some((t) => t.toLowerCase().includes(C.cheaper.s) && t.includes(String(C.cheaper.p).slice(0, 2))), "");
        ok("desktop: the count says 'other' and never counts the link twice", r.count.startsWith((r.rowAsks - 1) + " other shop"), r.count + " / row has " + r.rowAsks);
      } else {
        ok("phone: the box offers the equivalent listings with an accurate count", new RegExp(C.cheaper.eq + " other listings? like this from").test(r.box), C.cheaper.eq + " equivalent");
        await p.click("#ip .b2-lk-go"); await p.waitForTimeout(300);
        const r2 = await p.evaluate(() => { const ip = document.querySelector("#ip"); return { count: (ip.querySelector(".b2-inline .b2-count") || {}).innerText || "", n: ip.querySelectorAll(".b2-inline .b2-shop").length }; });
        ok("phone: one tap opens the equivalent listings, the linked one not repeated", r2.count.startsWith(C.cheaper.eq + " other shop"), r2.count);
      }
    }
    if (C.stale) { const r = await draw(C.stale); ok(view + ": a cheaper copy not seen within the hour is never called a saving", !/Cheaper: /.test(r.box || ""), (r.box || "").slice(0, 120)); }
    if (C.sold) { const r = await draw(C.sold); ok(view + ": a sale link with a recorded sale says sold, with when", /^Sold \S+ ago/.test(r.box || ""), (r.box || "").slice(0, 60)); }
    { const r = await draw({ s: "nobodyhere", seller: "NobodyHere", p: 1234567, sold: true, t: 0, ready: true, held: false }); ok(view + ": a sale link with no recorded sale never says sold", !!r.box && !/Sold/.test(r.box), (r.box || "").slice(0, 60)); }
    { const r = await draw({ s: "nobodyhere", seller: "NobodyHere", p: 1234567, sold: false, t: 0, ready: true, held: false });
      ok(view + ": a gone listing says so and borrows no other copy's details", /No longer listed/.test(r.box || "") && !/like this|Ch \d/.test(r.box || ""), (r.box || "").slice(0, 120)); }
    // a gone listing whose link carries its stats (&x=): those stats, and equivalents only when the condition is known
    { const r = await draw({ s: "nobodyhere", seller: "NobodyHere", p: 1234567, sold: false, t: Math.floor(Date.now() / 1000) - 7200, ready: true, held: false, x: { ATT: 35, SLOTS: 7, UP: 0 } });
      ok(view + ": a gone listing with stats in its link shows them, clean, and listings like it", /No longer listed/.test(r.box || "") && /35 \(\+1\)/.test(r.box) && /clean/.test(r.box) && (view === "phone" ? /listings? like this from/.test(r.box) : r.sel != null && /^\d+ shops?,/.test(r.count)) && !/Ch \d/.test(r.box), (r.box || "").slice(0, 140) + " / " + r.count); }
    { const r = await draw({ s: "nobodyhere", seller: "NobodyHere", p: 1234567, sold: false, t: 0, ready: true, held: false, x: { ATT: 35 } });
      ok(view + ": stats without slots never make listings 'like this'", /35 \(\+1\)/.test(r.box || "") && !/like this/.test(r.box), (r.box || "").slice(0, 140)); }
    { const r = await draw({ s: "nobodyhere", seller: "NobodyHere", p: 1234567, sold: false, t: 0, ready: true, held: false, x: { ATT: 39, SLOTS: 7, UP: 0 } });
      ok(view + ": a link's unconfirmed odd reading (clean 39) is never shown", !/39/.test(r.box || ""), (r.box || "").slice(0, 140)); }
    // thread 02 review: a held link whose seller and price match another public copy, or a recorded sale, still says nothing
    for (const [nm, c] of [["a public copy", C.cheaper], ["a recorded sale", C.sold]]) if (c) {
      const r = await draw(Object.assign({}, c, { sold: false, held: true, t: Math.floor(Date.now() / 1000) }));
      ok(view + ": a held link matching " + nm + " by the same seller and price still shows nothing about it", !!r.box && /can\u2019t be shown yet/.test(r.box) && !/Sold|may have|likely|Ch \d|like this/.test(r.box) && !r.box.toLowerCase().includes(c.s), r.box);
    }
    { const r = await draw({ s: "nobodyhere", seller: "NobodyHere", p: 1234567, sold: false, t: Math.floor(Date.now() / 1000), ready: true, held: true, x: { ATT: 35, SLOTS: 7, UP: 0 } });
      ok(view + ": a held deal shows nothing about it (price, seller, place, stats, count)", !!r.box && !/NobodyHere|1\.23M|1,234,567|Ch \d|listings? like|35/.test(r.box), r.box); }
    { const r = await draw({ s: "nobodyhere", seller: "NobodyHere", p: 1234567, sold: false, t: 0, ready: false, held: false }); ok(view + ": still looking says so", /Looking for this listing/.test(r.box || "")); }
    ok(view + ": no page errors", p.errs.length === 0, p.errs.join(" | ").slice(0, 200));
    await p.close();
  }
  // the board's own landing: a deal link to an equipment listing lands on the B1 card's box
  for (const view of ["desktop", "phone"]) {
    let p = await open("/", view); await p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview, null, { timeout: 90000 });
    const L = await p.evaluate((ITEM) => { const b = (window.fmD().byName[ITEM].buy || []).filter((l) => l.s && !l.nu && !l.ns && l.st !== "gone" && l.st !== "sold").sort((a, c) => a.u - c.u); const l = b[Math.min(3, b.length - 1)]; return { s: l.s, p: l.u }; }, ITEM);
    await p.close();
    p = await open("/?q=" + encodeURIComponent(ITEM) + "&s=" + encodeURIComponent(L.s) + "&p=" + L.p + "&w=windia", view);
    await p.waitForFunction(() => { const b = document.querySelector("#ip .b2-lk"); return b && /From your link|No longer|Sold/.test(b.innerText); }, null, { timeout: 60000 }).catch(() => {});
    const r = await p.evaluate((L) => { const b = document.querySelector("#ip .b2-lk"); return { box: b ? b.innerText.replace(/\s+/g, " ") : null, stage: window.fmLink && window.fmLink() ? window.fmLink().stage : null }; }, L);
    ok(view + ": a real deal link lands on the B1 card with the listing in its box", !!r.box && /From your link/.test(r.box) && r.box.includes(L.s), JSON.stringify(r).slice(0, 160));
    await p.close();
  }
  console.log(log.join("\n")); await browser.close(); process.exit(log.some((x) => x.startsWith("FAIL")) ? 1 : 0);
})().catch((e) => { console.log(log.join("\n")); console.log("FAIL crashed: " + e.message); process.exit(1); });
