// Visual quality check (Cycle 4, owner section 6): representative pages and states, at desktop, tablet, phone and a
// 320 px phone, on the recorded market pack, so a changed picture means changed code, not a changed market.
//
// For every state it does two things:
//   1. layout rules that need no baseline: sideways scroll, text cut off without "…", text sitting on other text,
//      broken images, controls smaller than 24 px, low contrast (axe), layout shift after load, script errors
//   2. a picture compared with the approved one in tests/qa/baseline/. A difference over 0.2% of pixels is "changed":
//      a person decides whether it is a regression or an intended change. Baselines change only with
//      --approve "<why>", which keeps the old picture in baseline/history/<date>/ and adds a line to baseline/HISTORY.md.
//
//   SITE_ROOT=<checkout> NODE_PATH=$(npm root -g) node tests/qa/visual.cjs [--only <name>] [--approve "<why>"] [--out <dir>]
// Exit 1 when a layout rule fails or a picture changed (or has no baseline yet).
"use strict";
const fs = require("fs"), path = require("path");
const S = require("./site.cjs");
let PNG, pixelmatch; try { PNG = require("pngjs").PNG; pixelmatch = require("pixelmatch"); } catch (e) { PNG = null; }
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const ONLY = arg("--only"), APPROVE = arg("--approve"), OUT = arg("--out") || "/tmp/qa-visual";
const BASE = path.join(__dirname, "baseline"), AXE = process.env.AXE || "";
const KNOWN = fs.existsSync(path.join(__dirname, "known-issues.json")) ? JSON.parse(fs.readFileSync(path.join(__dirname, "known-issues.json"), "utf8")).visual || {} : {};
fs.mkdirSync(OUT, { recursive: true });

const BOARD = "() => document.querySelectorAll('#rows tr[data-item]').length > 10";
const card = (item) => async (p) => { await p.evaluate((it) => { location.hash = "item=" + encodeURIComponent(it); }, item);
  await p.waitForFunction((it) => { const h = document.querySelector("#ip .ih"); return h && h.getBoundingClientRect().height > 0 && h.textContent.indexOf(it.split(":")[0]) >= 0; }, item, { timeout: 20000 }); await p.waitForTimeout(900); };
const search = (q) => async (p) => { await p.fill("#q", ""); await p.type("#q", q, { delay: 20 }); await p.waitForTimeout(1500); };
const scrollTo = (sel) => async (p) => { await p.evaluate((s) => { const e = document.querySelector(s); if (e) e.scrollIntoView({ block: "start" }); }, sel); await p.waitForTimeout(800); };
const world = (w) => async (p) => { await p.click('#worldsw button[data-world="' + w + '"]'); await p.waitForTimeout(2500); };

// [name, url, views, ready, action]. Pricing first (owner: pricing accuracy is the first priority).
const STATES = [
  ["board-top", "/", ["desktop", "tablet", "phone", "narrow"], BOARD],
  ["board-rows", "/", ["desktop", "phone"], BOARD, scrollTo("#rows")],
  ["board-zenith", "/", ["desktop", "phone"], BOARD, world("Zenith")],
  ["card-equipment", "/", ["desktop", "phone"], BOARD, card("Work Gloves")],
  ["card-many-listings", "/", ["desktop", "phone"], BOARD, card("Orange Potion")],
  ["card-long-name", "/", ["phone", "narrow"], BOARD, card("One-Handed Blunt Weapon Attack Scroll: Intermediate")],
  ["card-huge-price", "/", ["phone"], BOARD, card("Black Swimming Cap")],
  ["card-tiny-price", "/", ["phone"], BOARD, card("Arrows for Crossbows")],
  ["search-results", "/", ["desktop", "phone"], BOARD, search("glove")],
  ["search-nothing", "/", ["phone"], BOARD, search("zzqxv")],
  ["market", "/market.html", ["desktop", "phone"], null],
  ["item-page", "/item/work-gloves/", ["desktop", "phone"], null],
  ["items-hub", "/items/", ["desktop", "phone"], null],
  ["monster-page", "/monster/snail/", ["desktop", "phone"], null],
  ["map-page", "/map/henesys/", ["desktop", "phone"], null],
  ["training", "/training/", ["desktop", "phone"], null],
  ["quests", "/quests.html", ["phone"], null],
  ["earn", "/earn.html", ["phone"], null],
  ["not-found", "/no-such-page/", ["phone"], null],
];

// the layout rules, measured inside the page on what is on screen
function inspect(devW) {
  // on a phone a page wider than the screen widens the layout viewport itself (innerWidth grows), so the device's own width is the measure
  const vw = devW || innerWidth, vh = innerHeight, out = { overflowX: Math.max(0, document.documentElement.scrollWidth - vw, innerWidth - vw), wide: [], clipped: [], spills: [], truncated: 0, overlaps: [], broken: [], small: [], cls: window.__clsLoad != null ? window.__clsLoad : (window.__cls || 0) };
  const vis = (r) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < vh && r.left < vw;
  const shown = (e) => { const s = getComputedStyle(e); return s.visibility !== "hidden" && s.display !== "none" && +s.opacity > 0.05; };
  const srOnly = (e, s) => e.clientWidth <= 2 || e.clientHeight <= 2 || /rect\(0(px)?,? 0(px)?/.test(s.clip) || s.clipPath === "inset(50%)";
  const label = (e) => (e.tagName.toLowerCase() + (e.id ? "#" + e.id : "") + (e.className && typeof e.className === "string" ? "." + e.className.trim().split(/\s+/).slice(0, 2).join(".") : "") + " “" + (e.textContent || "").trim().slice(0, 30) + "”");
  const texts = [];
  for (const e of document.body.querySelectorAll("*")) {
    if (!shown(e)) continue; const r = e.getBoundingClientRect(); if (!vis(r)) continue;
    const s = getComputedStyle(e);
    const own = [...e.childNodes].filter((n) => n.nodeType === 3 && n.textContent.trim());
    if (own.length && !srOnly(e, s) && e.scrollWidth > e.clientWidth + 2 && (s.overflowX === "hidden" || s.overflowX === "clip")) { if (s.textOverflow === "ellipsis") out.truncated++; else out.clipped.push(label(e)); }
    // the boxes the letters really occupy, not the element's box
    for (const n of own) { const rg = document.createRange(); rg.selectNodeContents(n); for (const q of rg.getClientRects()) if (q.width > 2 && q.height > 2 && vis(q)) { texts.push([e, q]);
      // text that runs out of its own box into whatever is next to it (a block that can't wrap and doesn't clip)
      if (s.display !== "inline" && (s.overflowX === "visible") && (q.right > r.right + 4 || q.left < r.left - 4) && !srOnly(e, s)) out.spills.push(label(e)); } }
    // wider than the screen: past the right edge with nothing between it and the page that scrolls or clips it. With
    // overflow hidden on the page this is content cut off at the edge; without, it is the sideways scroll itself.
    if (r.right > vw + 1 && r.left < vw && out.wide.length < 6) { let a = e.parentElement, held = false;
      for (; a && a !== document.body && a !== document.documentElement; a = a.parentElement) { const o = getComputedStyle(a).overflowX; if (o !== "visible") {
          // a box that scrolls sideways holds it (fine); a box that hides overflow and itself ends inside the screen cuts it off
          held = o === "auto" || o === "scroll" || a.getBoundingClientRect().right > vw + 1 || a.hasAttribute("aria-live") || /marquee|ticker|strip|slide/i.test(a.className); break; }
        if (getComputedStyle(a).position === "fixed") break; }
      if (!held && !(e.parentElement && e.parentElement.getBoundingClientRect().right > vw + 1)) out.wide.push(label(e) + " to " + Math.round(r.right) + " px"); }
    if (e.tagName === "IMG" && e.complete && e.naturalWidth === 0 && e.getAttribute("src")) out.broken.push(e.getAttribute("src").slice(0, 80));
    if (e.matches("a[href],button,input,select,textarea,[role=button],[role=tab]") && !e.closest("p,li,td,small,label") && !srOnly(e, s) && (r.width < 24 || r.height < 24)) out.small.push(label(e) + " " + Math.round(r.width) + "×" + Math.round(r.height));
  }
  // text on text: letters of two elements share more than 3 px both ways, and nothing opaque sits between them there
  // opaque: its own background, or a ::before/::after layer painting one (a frosted sticky header does it that way)
  const solid = (s) => { if (!s || s.content === "none" && s !== null && s.display === "none") return false; const m = /rgba?\(([^)]+)\)/.exec(s.backgroundColor), a = m ? (m[1].split(",")[3] === undefined ? 1 : +m[1].split(",")[3]) : 0; return a > 0.6 || s.backgroundImage !== "none" || (s.backdropFilter && s.backdropFilter !== "none"); };
  const opaque = (el) => el.tagName === "IMG" || solid(getComputedStyle(el)) || ["::before", "::after"].some((ps) => { const s = getComputedStyle(el, ps); return s.content !== "none" && s.content !== "normal" && solid(s); });
  for (let i = 0; i < texts.length && out.overlaps.length < 8; i++) for (let j = i + 1; j < texts.length; j++) {
    const [a, ra] = texts[i], [b, rb] = texts[j]; if (a === b || a.contains(b) || b.contains(a)) continue;
    const L = Math.max(ra.left, rb.left), R = Math.min(ra.right, rb.right), T = Math.max(ra.top, rb.top), B = Math.min(ra.bottom, rb.bottom);
    if (R - L <= 3 || B - T <= 3) continue;
    const st = document.elementsFromPoint((L + R) / 2, (T + B) / 2);
    const ia = st.indexOf(a), ib = st.indexOf(b); if (ia < 0 || ib < 0) continue;      // one of them is not painted there at all
    // from the upper of the two down to just above the lower: anything opaque there (the upper's own background included) hides the lower text
    let covered = false; for (let k = Math.min(ia, ib); k < Math.max(ia, ib); k++) if (opaque(st[k])) { covered = true; break; }
    if (!covered) { out.overlaps.push(label(a) + " / " + label(b)); if (out.overlaps.length >= 8) break; }
  }
  out.clipped = [...new Set(out.clipped)].slice(0, 8); out.spills = [...new Set(out.spills)].slice(0, 8); out.small = [...new Set(out.small)]; out.broken = [...new Set(out.broken)]; out.overlaps = [...new Set(out.overlaps)];
  return out;
}
// every shift while loading counts: the test has not touched the page yet, and headless Chromium marks early shifts
// "after input" when no input happened (seen Dec 19), so that flag is not used
const CLS = "window.__cls=0;try{new PerformanceObserver(l=>{for(const e of l.getEntries())window.__cls+=e.value}).observe({type:'layout-shift',buffered:true})}catch(e){}";

function compare(name, file) {
  const base = path.join(BASE, name + ".png");
  if (!fs.existsSync(base)) return { status: "no baseline" };
  if (!PNG) return { status: "not compared (pngjs/pixelmatch missing)" };
  const a = PNG.sync.read(fs.readFileSync(base)), b = PNG.sync.read(fs.readFileSync(file));
  if (a.width !== b.width || a.height !== b.height) return { status: "changed", why: "size " + a.width + "×" + a.height + " → " + b.width + "×" + b.height };
  const d = new PNG({ width: a.width, height: a.height }), n = pixelmatch(a.data, b.data, d.data, a.width, a.height, { threshold: 0.1 });
  const pct = n / (a.width * a.height) * 100;
  if (pct > 0.2) { fs.writeFileSync(path.join(OUT, name + ".diff.png"), PNG.sync.write(d)); return { status: "changed", why: pct.toFixed(2) + "% of pixels" }; }
  return { status: "same", why: pct.toFixed(3) + "%" };
}

(async () => {
  const s = await S.start({ settle: 1500 }); const rows = [];
  for (const [name, url, views, ready, act] of STATES) for (const v of views) {
    const id = name + "-" + v; if (ONLY && id.indexOf(ONLY) < 0) continue;
    const ctx = await s.context(v); await ctx.addInitScript({ content: CLS }); const p = await ctx.newPage(); const errs = [];
    p.on("pageerror", (e) => errs.push(e.message));
    let note = "";
    try {
      await p.goto("https://maplefm.gg" + url, { waitUntil: "load", timeout: 60000 });
      if (ready) await p.waitForFunction(ready, null, { timeout: 60000 });
      await p.evaluate(() => document.fonts && document.fonts.ready); await p.waitForTimeout(1500);
      await p.evaluate(() => { window.__clsLoad = window.__cls || 0; });   // layout shift counts the loading, not what the test then does
      if (act) await act(p);
    } catch (e) { note = "state not reached: " + e.message.split("\n")[0]; }
    const m = await p.evaluate(inspect, S.VIEWS[v].viewport.width).catch((e) => ({ error: e.message }));
    let contrast = null;
    if (AXE && fs.existsSync(AXE)) { await p.addScriptTag({ path: AXE }); contrast = await p.evaluate(async () => { const r = await axe.run(document, { runOnly: ["color-contrast"], resultTypes: ["violations"] }); return r.violations.reduce((n, v) => n + v.nodes.length, 0); }); }
    const file = path.join(OUT, id + ".png"); await p.screenshot({ path: file });
    let cmp = compare(id, file);
    if (APPROVE && cmp.status !== "same") {
      const old = path.join(BASE, id + ".png"), day = new Date().toISOString().slice(0, 10);
      if (fs.existsSync(old)) { const h = path.join(BASE, "history", day); fs.mkdirSync(h, { recursive: true }); fs.copyFileSync(old, path.join(h, id + ".png")); }
      fs.mkdirSync(BASE, { recursive: true }); fs.copyFileSync(file, old);
      fs.appendFileSync(path.join(BASE, "HISTORY.md"), "- " + new Date().toISOString() + " " + id + ": " + cmp.status + (cmp.why ? " (" + cmp.why + ")" : "") + ". Approved: " + APPROVE + "\n");
      cmp = { status: "approved", why: APPROVE };
    }
    const fails = [];
    if (note) fails.push(note);
    if (m.error) fails.push("inspect failed: " + m.error);
    else {
      if (m.overflowX > 1) fails.push("sideways scroll " + m.overflowX + " px");
      if (m.wide.length) fails.push("wider than the screen: " + m.wide.join("; "));
      if (m.clipped.length) fails.push("text cut off: " + m.clipped.join("; "));
      if (m.spills.length) fails.push("text runs out of its box: " + m.spills.join("; "));
      if (m.overlaps.length) fails.push("text on text: " + m.overlaps.join("; "));
      if (m.broken.length) fails.push("broken images: " + m.broken.join(", "));
      if (m.cls > 0.1) fails.push("layout shift " + m.cls.toFixed(3));
    }
    if (errs.length) fails.push("script error: " + errs[0]);
    if (cmp.status === "changed" || cmp.status === "no baseline") fails.push("picture " + cmp.status + (cmp.why ? " (" + cmp.why + ")" : ""));
    // a rule already in the issue register for this state is reported as known, not raised again (owner section 12)
    // keys are "rule" or "rule|text in the finding"; only the listed findings are taken out, anything new in the same rule still fails
    const known = []; for (const [key, issue] of Object.entries(Object.assign({}, KNOWN[name + "-*"] || {}, KNOWN[id] || {}))) {
      const [rule, bit] = key.split("|");
      for (let i = fails.length - 1; i >= 0; i--) { if (fails[i].indexOf(rule) !== 0) continue;
        if (!bit) { known.push(issue + ": " + fails.splice(i, 1)[0]); continue; }
        const head = fails[i].slice(0, rule.length + 2), items = fails[i].slice(rule.length + 2).split("; "), rest = items.filter((x) => x.indexOf(bit) < 0);
        if (rest.length < items.length) { known.push(issue + ": " + rule + " " + bit); if (rest.length) fails[i] = head + rest.join("; "); else fails.splice(i, 1); } } }
    const advice = [];
    if (m.small && m.small.length) advice.push(m.small.length + " controls under 24 px: " + m.small.slice(0, 4).join("; "));
    if (contrast) advice.push(contrast + " low-contrast text elements (axe)");
    if (m.truncated) advice.push(m.truncated + " texts shortened with …");
    rows.push({ id, url, view: v, picture: cmp.status, fails, known, advice, cls: m.cls, overflowX: m.overflowX });
    console.log((fails.length ? "FAIL " : "ok   ") + id + (fails.length ? " | " + fails.join(" | ") : "") + (known.length ? "   [known: " + known.join("; ") + "]" : "") + (advice.length ? "   [note: " + advice.join("; ") + "]" : ""));
    await ctx.close();
  }
  fs.writeFileSync(path.join(OUT, "visual-report.json"), JSON.stringify({ at: new Date().toISOString(), pack: process.env.FIXTURE, site: S.R, outside: s.outside, missing: [...new Set(s.missing)], answered_signed_out_or_404: [...s.notInPack], rows }, null, 1));
  const nf = rows.filter((r) => r.fails.length).length;
  console.log((nf ? "FAILED " : "all passed ") + (rows.length - nf) + "/" + rows.length + "  (pictures in " + OUT + ")");
  await s.browser.close(); process.exit(nf ? 1 : 0);
})().catch((e) => { console.log("FAIL crashed: " + e.message); process.exit(1); });
