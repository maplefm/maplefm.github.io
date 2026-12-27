// Board rows draw without layers of their own (QA-005, Dec 21 2026). On every scrolled frame the browser checks what
// sits under the pointer and walks every drawing layer on the page to do it. A positioned, transformed, faded or
// filtered box inside a board row is one more layer per row, so that walk grew with the board: the icon box
// (".itc", position: relative for a tag no page uses) cost about a fifth of a slowed phone's frame, and the phone scroll
// check (tests/speed-budget.cjs) failed on about half its runs. On phones a box that cuts off what sticks out is such a layer
// too: with none left in a row, the browser reuses each row and each group of 80 as drawn (board.css, Dec 22 2026).
// Checks, on the recorded market pack (offline), phone and desktop, after the first rows and again after scrolling
// loads more: no element inside a board row's cells is positioned, transformed, faded, filtered, will-change or paint
// contained. The one allowed exception is img.cap (a crop shown a little larger; only a few items have one).
//   NODE_PATH=$(npm root -g) node tests/board-layers.cjs        (SITE_OVERLAY=<dir> plants a faulty file; exit 1 on any failure)
"use strict";
const S = require("./qa/site.cjs");
const log = []; const ok = (n, c, note) => { log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : "")); };
const COUNT = () => {
  const rows = [...document.querySelectorAll("#rows > tr[data-item], .rowg > tr[data-item]")], bad = {};
  rows.forEach((tr) => tr.querySelectorAll("td *").forEach((e) => {
    if (e.matches("img.cap")) return;
    const s = getComputedStyle(e), why = [];
    if (s.position !== "static") why.push(s.position);
    if (s.transform !== "none") why.push("transform");
    if (+s.opacity < 1) why.push("opacity");
    if (s.filter !== "none") why.push("filter");
    if (s.willChange !== "auto") why.push("will-change");
    if (/paint|strict|content/.test(s.contain)) why.push("contain");
    if (innerWidth < 1000 && s.overflow !== "visible" && e.tagName !== "IMG" && !(e.ownerSVGElement || e.tagName === "svg") && e.offsetHeight && !e.matches(".capb")) why.push("cut off");
    if (why.length) { const k = e.tagName.toLowerCase() + (typeof e.className === "string" && e.className ? "." + e.className.trim().split(/\s+/).join(".") : "") + " (" + why.join(", ") + ")"; bad[k] = (bad[k] || 0) + 1; }
  }));
  const T = document.getElementById("rows").parentNode, big = [...T.tBodies].filter((t) => t.rows.length > 81).length; if (big) bad["a group of more than 80 rows"] = big;
  return { rows: rows.length, bad };
};
(async () => {
  const { browser, open } = await S.start();
  for (const view of ["phone", "desktop"]) {
    const p = await open("/", view); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview && document.querySelectorAll("#rows tr[data-item]").length > 10, null, { timeout: 180000 });
    await p.waitForTimeout(1500);
    const a = await p.evaluate(COUNT);
    ok(view + ": first rows draw without layers of their own", a.rows > 10 && !Object.keys(a.bad).length, a.rows + " rows" + (Object.keys(a.bad).length ? ", " + JSON.stringify(a.bad) : ""));
    // scroll to the end of the loaded rows a few times, so the rows added are checked too (phones add them with Show more prices)
    for (let k = 0; k < 6; k++) { await p.evaluate(() => { const t = [...document.querySelectorAll("#rows > tr:last-child, .rowg > tr:last-child")].pop(); if (t) t.scrollIntoView({ block: "end" }); const m = document.querySelector(".rowmore"); if (m && m.offsetParent && innerWidth < 1000) m.click(); }); await p.waitForTimeout(500); }
    const b = await p.evaluate(COUNT);
    ok(view + ": rows added while scrolling draw without layers of their own", b.rows > a.rows && !Object.keys(b.bad).length, a.rows + " → " + b.rows + " rows" + (Object.keys(b.bad).length ? ", " + JSON.stringify(b.bad) : ""));
    ok(view + ": no script errors", !errs.length, errs.slice(0, 2).join("; "));
    await p.close();
  }
  console.log(log.join("\n")); await browser.close(); process.exit(log.some((x) => x.startsWith("FAIL")) ? 1 : 0);
})().catch((e) => { console.log(log.join("\n")); console.log("FAIL crashed: " + e.message); process.exit(1); });
