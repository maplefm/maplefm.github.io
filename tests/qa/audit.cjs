// Site usability audit (Cycle 5, thread 01, owner section 10): every page template's representative page, desktop and
// phone, offline on the recorded market pack. Per page it measures what a person meets without hovering:
//   hover_only   facts only in a title tooltip (the element's own text doesn't say it): a phone never shows them
//   tiny_text    visible text smaller than 12 px
//   small_taps   (phone) buttons and links under 24 px tall or wide (WCAG 2.2 target size), and under 44 px
//   jargon       words from the site's own vocabulary a new player may not know, with how often each appears
//   axe          accessibility rule failures (WCAG 2 A and AA), by rule
//   overflow     sideways scroll in px
// It judges nothing; findings and the backlog are in dev-cycle-5/01/15-website-usability-audit.md.
//   NODE_PATH=$(npm root -g):/tmp/work/node_modules node tests/qa/audit.cjs [out dir]
"use strict";
const fs = require("fs"), path = require("path"), S = require("./site.cjs");
const OUT = process.argv[2] || "/tmp/qa-audit"; fs.mkdirSync(OUT, { recursive: true });
let axe = null; try { axe = fs.readFileSync(require.resolve("axe-core/axe.min.js"), "utf8"); } catch (e) { axe = null; }
const PAGES = [
  ["board", "/"], ["item-card", "/#item=Work%20Gloves"], ["world-pages", "/zenith/"], ["items-hub", "/items/"], ["item-page", "/item/work-gloves/"],
  ["market", "/market.html"], ["training", "/training/"], ["map-page", "/map/henesys/"], ["monster-page", "/monster/snail/"], ["monsters-hub", "/monsters/"],
  ["quests", "/quests.html"], ["quest-page", "/quest/a-blacksmith-in-my-own-right/"], ["crafting", "/crafting/"], ["builds", "/builds/"], ["guides", "/guides/"],
  ["recap", "/recap/"], ["earn", "/earn.html"], ["help", "/how-it-works.html"], ["not-found", "/no-such-page/"],
];
// words a new player may not know; each is reported with a sample so a person can judge it
const JARGON = ["Roll avg", "HOVER IT", "Sold?", "grade", "grades", "Good buy under", "List at", "Sells for", "Typical", "line", "lines", "basis", "Mega Deal", "head start", "held", "W.DEF", "M.DEF", "Clean", "passed", "used", "odd", "pick", "unread", "Unread", "tl", "scaled", "spot"];
(async () => {
  const { browser, open } = await S.start(); const report = {};
  for (const [id, url] of PAGES) for (const view of ["desktop", "phone"]) {
    const p = await open(url, view);
    await p.waitForTimeout(id === "board" || id === "item-card" ? 6000 : 2500);
    const r = await p.evaluate(([JARGON, view]) => {
      const vis = (e) => { const s = getComputedStyle(e); if (s.visibility === "hidden" || s.display === "none") return false; const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
      const all = [...document.querySelectorAll("body *")].filter(vis);
      const hover = all.filter((e) => e.title && e.title.trim().length > 3 && e.textContent.trim().indexOf(e.title.trim()) < 0).map((e) => e.title.trim().replace(/\s+/g, " ").slice(0, 100));
      const uniqHover = [...new Set(hover)];
      const tiny = all.filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && parseFloat(getComputedStyle(e).fontSize) < 12).length;
      const taps = all.filter((e) => e.matches("a, button, select, input, [role=button]")).map((e) => e.getBoundingClientRect());
      const text = document.body.innerText;
      const jar = {}; JARGON.forEach((w) => { const m = text.match(new RegExp("(^|[^A-Za-z])" + w.replace(/[?.]/g, "\\$&") + "(?![A-Za-z])", "g")); if (m) jar[w] = m.length; });
      return { title: document.title, hover_only: uniqHover.length, hover_samples: uniqHover.slice(0, 40), tiny_text: tiny,
        small_taps_24: view === "phone" ? taps.filter((b) => b.height < 24 || b.width < 24).length : null, small_taps_44: view === "phone" ? taps.filter((b) => b.height < 44).length : null, taps: taps.length,
        jargon: jar, overflow: document.documentElement.scrollWidth - innerWidth, words: text.split(/\s+/).length };
    }, [JARGON, view]);
    if (axe) { try { await p.addScriptTag({ content: axe }); r.axe = await p.evaluate(async () => (await window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa"] })).violations.map((v) => ({ id: v.id, nodes: v.nodes.length }))); } catch (e) { r.axe = "not run: " + String(e).slice(0, 80); } }
    report[id + "-" + view] = r;
    console.log((id + "-" + view).padEnd(22), "hover-only " + String(r.hover_only).padStart(3), "tiny " + String(r.tiny_text).padStart(4), view === "phone" ? "taps<24 " + r.small_taps_24 + "/" + r.taps + " <44 " + r.small_taps_44 : "", "overflow " + r.overflow, "axe " + (Array.isArray(r.axe) ? r.axe.map((v) => v.id + ":" + v.nodes).join(",") : r.axe));
    await p.close();
  }
  await browser.close();
  fs.writeFileSync(path.join(OUT, "audit-report.json"), JSON.stringify(report, null, 1));
})().catch((e) => { console.error(e); process.exit(2); });
