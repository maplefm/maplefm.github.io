#!/usr/bin/env node
// Checks for the game database prototype, in a real browser (Playwright, Chromium).
//   node proto/gameinfo/tests/ui.cjs [--url http://localhost:8765/proto/gameinfo/index.html] [--fault F1] [--quick]
// Serve the repository root first (python3 -m http.server 8765). --fault plants one known mistake in the page code
// (see FAULTS) so a reviewer can see which named check catches it. Exit 1 when any check fails.
"use strict";
const { chromium, devices } = require("playwright");
const fs = require("fs"), path = require("path");
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const URL = arg("--url", "http://localhost:8765/proto/gameinfo/index.html"), FAULT = arg("--fault", ""), QUICK = process.argv.includes("--quick");
const AXE = process.env.AXE || "/tmp/work/node_modules/axe-core/axe.min.js";

// each fault: file, text to find, text to put instead. The check that should catch it is named after "->".
const FAULTS = {
  F1: ["app.js", 'function dropKind(l) { var d = l.a.drop_status;', 'function dropKind(l) { return ""; var d = l.a.drop_status;'],                                  // -> drops-labelled
  F2: ["app.js", "if (v === null || v === undefined) return '<span class=\"unk\">Unknown</span>';", "if (v === null || v === undefined) return '0';"],              // -> unknown-not-zero
  F3: ["adapter.js", "function inc(k, rel) { return (IN[k] || [])", "function inc(k, rel) { return ([])"],                                                          // -> links-both-ways
  F4: ["adapter.js", "a[0] - b[0] || a[2].cash - b[2].cash || (b[2].deg > 0) - (a[2].deg > 0) || a[1] - b[1] ||", "a[0] - b[0] || a[1] - b[1] || -1 ||"],          // -> search-keyboard (two items named Red Potion: the one with the plain address must open)
  F5: ["app.js", 'if (f.conf === "CONFLICTING" && Array.isArray(v)) return', 'if (false) return'],                                                                    // -> conflicts-shown
  F6: ["app.js", 'var up = GI.fact(e, "update_status"); if (up)', 'var up = GI.fact(e, "update_status"); if (false)'],                                              // -> outdated-banner
  F7: ["app.js", 'function href(k) { var i = k.indexOf(":"); return "#/" + k.slice(0, i) + "/" + k.slice(i + 1); }', 'function href(k) { var i = k.indexOf(":"); return "#/" + k.slice(0, i) + "/" + k.slice(i + 1).replace(/-/, "_"); }'], // -> links-resolve
  F8: ["app.js", 'tag(f.conf) + rv(f) + "</dd>"', '"</dd>"'],
  F9: ["app.js", 'function rv(f) { return f && f.flags', 'function rv(f) { return false && f.flags']                                                                                                                    // -> labels-on-key-facts
};

let fails = 0, passes = 0;
let skips = 0;
const ok = (name, cond, info) => { if (cond) { passes++; console.log("ok - " + name); } else { fails++; console.log("FAIL - " + name + (info ? ": " + info : "")); } };

(async () => {
  const b = await chromium.launch();
  async function open(ctxOpt) {
    const ctx = await b.newContext(ctxOpt || { viewport: { width: 1280, height: 900 } });
    const p = await ctx.newPage(); p.errs = [];
    p.on("pageerror", e => p.errs.push(e.message)); p.on("console", m => { if (m.type() === "error") p.errs.push(m.text()); });
    if (FAULT) { const [file, from, to] = FAULTS[FAULT]; await p.route("**/" + file, async r => { const res = await r.fetch(); const body = await res.text();
      if (!body.includes(from)) throw new Error("fault " + FAULT + " target not found in " + file); await r.fulfill({ response: res, body: body.replace(from, to) }); }); }
    await p.goto(URL + "#/", { waitUntil: "load" }); await p.waitForSelector("main .tiles", { timeout: 20000 });
    return p;
  }
  const go = async (p, h) => { await p.evaluate(x => { location.hash = x; }, h); await p.waitForFunction(x => location.hash === x && document.querySelector("main h1"), h); };
  const p = await open();

  // records-render: every record page renders with its own name as the heading and no script error
  const r = await p.evaluate(async (quick) => {
    const keys = GI.keys(), bad = [], step = quick ? 25 : 1;
    for (let i = 0; i < keys.length; i += step) { const k = keys[i], e = GI.get(k);
      location.hash = "#/" + k.replace(":", "/"); await new Promise(res => setTimeout(res, 0));
      const h1 = document.querySelector("main h1"); if (!h1 || h1.textContent !== e.n) bad.push(k); }
    return { n: Math.ceil(keys.length / step), bad: bad.slice(0, 5), nbad: bad.length };
  }, QUICK);
  ok("records-render (" + r.n + " pages)", r.nbad === 0 && !p.errs.length, JSON.stringify(r.bad) + " " + p.errs.slice(0, 2).join(" | "));

  // links-resolve: every in-page link on a sample of pages opens a record that exists
  const lr = await p.evaluate(async () => {
    const pick = ["monster:snail", "item:red-potion", "map:henesys", "map:the-hill-east-of-henesys", "quest:mais-training", "npc:heena", "skill:lucky-seven", "class:thief", "patch:3-0-0", "region:victoria-island", "recipe:" + GI.all("recipe")[0].k.split(":")[1]];
    const bad = []; let n = 0;
    for (const k of pick) { location.hash = "#/" + k.replace(":", "/"); await new Promise(res => setTimeout(res, 0));
      document.querySelectorAll("main a[href^='#/']").forEach(a => { const h = decodeURIComponent(a.getAttribute("href").slice(2)); if (!h || /^(browse|search)/.test(h)) return; n++;
        const i = h.indexOf("/"); if (!GI.get(h.slice(0, i) + ":" + h.slice(i + 1))) bad.push(k + " -> " + h); }); }
    return { n, bad: bad.slice(0, 5), nbad: bad.length };
  });
  ok("links-resolve (" + lr.n + " links on 11 pages)", lr.nbad === 0 && lr.n > 100, JSON.stringify(lr.bad));

  // links-both-ways: for each shown link, the page at each end links to the other end (sampled across every relation)
  const bw = await p.evaluate(async () => {
    const rels = {}; GI.keys().forEach(k => GI.out(k).forEach(l => { (rels[l.rel] = rels[l.rel] || []).push(l); }));
    const bad = []; let n = 0;
    for (const rel of Object.keys(rels)) { const ls = rels[rel]; for (let j = 0; j < Math.min(6, ls.length); j++) { const l = ls[Math.floor(j * ls.length / 6)];
      for (const [here, there] of [[l.from, l.to], [l.to, l.from]]) { location.hash = "#/" + here.replace(":", "/"); await new Promise(res => setTimeout(res, 0));
        document.querySelectorAll("details.sec").forEach(d => { d.open = true; d.querySelectorAll(".xtra").forEach(x => { x.hidden = false; }); });
        n++; const want = "#/" + there.replace(":", "/"); if (![...document.querySelectorAll("main a")].some(a => a.getAttribute("href") === want)) bad.push(rel + ": " + here + " should link " + there); } } }
    return { n, bad: bad.slice(0, 6), nbad: bad.length, rels: Object.keys(rels).length };
  });
  ok("links-both-ways (" + bw.n + " ends, " + bw.rels + " kinds of link)", bw.nbad === 0, JSON.stringify(bw.bad));

  // drops-labelled (Cycle 4 policy): every drop is shown and linked, each says what kind of claim it is, and one with no
  // published rate says "rate unknown", never a number; the section says how many have no rate
  await go(p, "#/monster/snail");
  const dl = await p.evaluate(() => { const sec = document.getElementById("s-drops-out"); const all = GI.out("monster:snail", "drops");
    const rows = [...sec.querySelectorAll("tbody tr")];
    const unlinked = all.filter(l => !sec.querySelector('a[href="#/' + l.to.replace(":", "/") + '"]')).length;
    const unlabelled = rows.filter(tr => !/^(Confirmed|Measured|Reported) drop/.test(tr.children[1].textContent.trim())).length;
    const norate = all.filter(l => l.a.rate_pct == null || l.a.rate_status === "unknown").length;
    const badrate = rows.filter(tr => /Reported drop/.test(tr.children[1].textContent) && !/rate unknown/.test(tr.children[1].textContent)).length;
    const note = /The other (\d+) are known to drop/.exec(sec.textContent);
    return { all: all.length, rows: rows.length, unlinked, unlabelled, norate, badrate, note: note && +note[1], reported: all.filter(l => l.conf === "PROVISIONAL").length }; });
  ok("drops-labelled (Snail: " + dl.all + " drops, " + dl.reported + " reported with no rate, all shown with their kind)", dl.all > 0 && dl.reported > 0 && dl.rows === dl.all && dl.unlinked === 0 && dl.unlabelled === 0 && dl.badrate === 0 && dl.note === dl.norate, JSON.stringify(dl));

  // unknown-not-zero: a fact with no value reads Unknown, never 0 (every null fact on a sample of pages)
  const uz = await p.evaluate(async () => {
    const bad = []; let n = 0;
    const ks = GI.keys().filter(k => { const e = GI.get(k); return ["monster", "map", "item", "patch"].includes(e.t) && GI.facts(e).some(f => f.v == null); }).slice(0, 60);
    for (const k of ks) { location.hash = "#/" + k.replace(":", "/"); await new Promise(res => setTimeout(res, 0));
      const e = GI.get(k); document.querySelectorAll("details.sec").forEach(d => { d.open = true; });
      const rows = [...document.querySelectorAll("#all-facts tbody tr")];
      n += GI.facts(e).filter(f => f.v == null).length;
      rows.forEach(tr => { const v = tr.children[1].textContent.trim(); const unk = tr.children[2].textContent.indexOf("Unknown") === 0; if (unk && !/^Unknown/.test(v)) bad.push(k + ": " + tr.children[0].textContent + " = " + v); });
      document.querySelectorAll(".key").forEach(d => { if (/Unknown/.test(d.querySelector(".c") ? d.querySelector(".c").textContent : "") && !/^Unknown/.test(d.querySelector("dd").textContent.trim())) bad.push(k + " tile " + d.querySelector("dt").textContent); }); }
    return { pages: ks.length, n, bad: bad.slice(0, 5), nbad: bad.length };
  });
  ok("unknown-not-zero (" + uz.n + " unknown facts on " + uz.pages + " pages)", uz.nbad === 0 && uz.n > 20, JSON.stringify(uz.bad));

  // conflicts-shown: an open conflict shows every value and the "Sources disagree" label, with no winner
  const hasCf = await p.evaluate(() => GI.keys().some(k => GI.facts(GI.get(k)).some(f => f.conf === "CONFLICTING" && Array.isArray(f.v))));
  if (!hasCf) { skips++; console.log("SKIP - conflicts-shown: this export has no open conflicts (the public layer leaves disputed values out); run on the full export to check it"); }
  else {
    const cf = await p.evaluate(async () => { const k = GI.keys().find(k => GI.facts(GI.get(k)).some(f => f.conf === "CONFLICTING" && Array.isArray(f.v)));
        location.hash = "#/" + k.replace(":", "/"); await new Promise(res => setTimeout(res, 0)); const f = GI.facts(GI.get(k)).find(f => f.conf === "CONFLICTING");
        const tile = [...document.querySelectorAll(".key, .facts tr")].find(x => /Sources disagree/.test(x.textContent)); return { k, n: f.v.length, text: tile ? tile.textContent : "", ors: tile ? (tile.textContent.match(/ or /g) || []).length : -1 }; });
      ok("conflicts-shown (" + cf.k + ")", cf.ors === cf.n - 1 && cf.n > 1, JSON.stringify(cf));
  }

  // outdated-banner: a skill whose last update could not be applied says so above its numbers
  await go(p, "#/skill/steal");
  const ob = await p.evaluate(() => { const b = document.querySelector(".banner"); return b ? b.textContent : ""; });
  ok("outdated-banner (Steal)", /Out of date/.test(ob) && /3\.0\.0/.test(ob), ob.slice(0, 120));

  // review-shown: a value the database marks for review (newer evidence being checked) says so wherever it is shown
  const rvw = await p.evaluate(async () => { const ks = GI.keys().filter(k => GI.facts(GI.get(k)).some(f => f.flags.indexOf("review") >= 0));
    if (!ks.length) return { n: 0 }; const k = ks[0]; location.hash = "#/" + k.replace(":", "/"); await new Promise(res => setTimeout(res, 50));
    const all = document.getElementById("all-facts"); if (all) all.open = true; const n = GI.facts(GI.get(k)).filter(f => f.flags.indexOf("review") >= 0).length;
    return { k, pages: ks.length, n, shown: document.querySelectorAll("#all-facts .c-review").length }; });
  if (!rvw.n) { skips++; console.log("SKIP - review-shown: no fact in this export is marked for review"); }
  else ok("review-shown (" + rvw.k + ": " + rvw.n + " of its facts being rechecked; " + rvw.pages + " pages have one)", rvw.shown >= rvw.n, JSON.stringify(rvw));

  // labels-on-key-facts: every key fact that is not confirmed carries its plain label (Seen, Worked out, Unknown...)
  await go(p, "#/monster/snail");
  const lk2 = await p.evaluate(() => { const t = [...document.querySelectorAll(".key")].map(d => [d.querySelector("dt").textContent, d.querySelector(".c") ? d.querySelector(".c").textContent : ""]); return t; });
  const exp = lk2.find(x => /EXP per/.test(x[0])), mes = lk2.find(x => /Mesos/.test(x[0]));
  ok("labels-on-key-facts (Snail: worked-out and seen figures are labelled)", exp && exp[1] === "Worked out" && mes && mes[1] === "Seen", JSON.stringify(lk2));

  // calc-inherits: worked-out figures are CALCULATED only when every input is confirmed or seen
  const ci = await p.evaluate(() => { const bad = [], weaker = []; let n = 0; GI.keys().forEach(k => { const e = GI.get(k); ["exp_per_1000_hp", "monster_levels"].forEach(fk => { const f = GI.fact(e, fk); if (!f) return; n++;
    // expected class: UNKNOWN without a value; else CALCULATED when every input ranks at least CALCULATED, else the weakest input
    const rank = c => ["UNKNOWN", "OUTDATED", "CONFLICTING", "PROVISIONAL", "ESTIMATED", "CALCULATED", "OBSERVED", "CORROBORATED", "VERIFIED"].indexOf(c);
    const ins = fk === "exp_per_1000_hp" ? [GI.fact(e, "exp"), GI.fact(e, "hp")] : GI.inc(k, "spawns_on").map(l => GI.fact(GI.get(l.from), "lv")).concat(GI.inc(k, "spawns_on").map(l => ({ conf: l.conf })));
    const w = ins.reduce((a, x) => rank(x.conf) < rank(a) ? x.conf : a, "VERIFIED"), want = f.v == null ? "UNKNOWN" : rank(w) >= rank("CALCULATED") ? "CALCULATED" : w;
    if (f.conf !== want) bad.push(k + " " + fk + " " + f.conf + " want " + want); else if (want !== "CALCULATED" && want !== "UNKNOWN") weaker.push(k + " " + fk + " " + want); }); }); return { n, bad: bad.slice(0, 4), nbad: bad.length, weaker }; });
  ok("calc-inherits (" + ci.n + " worked-out figures; " + ci.weaker.length + " inherit a weaker input: " + ci.weaker.join(", ") + ")", ci.nbad === 0 && ci.n > 300, JSON.stringify(ci.bad));

  // search-best-match: one box finds every kind; exact names, ids, and the right record first
  await go(p, "#/");
  const sq = async (q, t) => p.evaluate(([q, t]) => GI.search(q, t, 10).map(r => r.k), [q, t]);
  const s1 = await sq("snail"), s2 = await sq("2000000"), s3 = await sq("rush", "skill"), s4 = await sq("henesys"), s5 = await sq("lucky seven");
  ok("search-best-match", s1[0] === "monster:snail" && s2[0] === "item:red-potion" && s3.length === 3 && s3.every(k => k.startsWith("skill:rush")) && s4[0] === "map:henesys" && s5[0] === "skill:lucky-seven", JSON.stringify([s1[0], s2[0], s3, s4[0], s5[0]]));

  // search-keyboard: "/" focuses the box, arrows move, Enter opens, Escape closes; result list is a labelled listbox
  await p.keyboard.press("/"); const focused = await p.evaluate(() => document.activeElement.id);
  await p.keyboard.type("red potion"); await p.waitForSelector("#sres:not([hidden])");
  const lb = await p.evaluate(() => ({ role: document.getElementById("sres").getAttribute("role"), exp: document.getElementById("q").getAttribute("aria-expanded"), first: document.querySelector("#sres [role=option] b").textContent }));
  await p.keyboard.press("ArrowDown"); await p.keyboard.press("Enter"); await p.waitForTimeout(300); const landed = await p.evaluate(() => location.hash);
  await p.focus("#q"); await p.keyboard.type("hen"); await p.keyboard.press("Escape"); const closed = await p.evaluate(() => document.getElementById("sres").hidden);
  ok("search-keyboard", focused === "q" && lb.role === "listbox" && lb.exp === "true" && lb.first === "Red Potion" && landed === "#/item/red-potion" && closed, JSON.stringify({ focused, lb, landed, closed }));

  // search-chips: limiting to one kind only returns that kind
  await p.fill("#q", ""); await p.click('#chips button[data-t="quest"]'); await p.keyboard.type("snail");
  const chipKinds = await p.evaluate(() => [...document.querySelectorAll("#sres [role=option] small")].map(s => s.textContent.split(" · ")[0]));
  ok("search-chips (Quests only)", chipKinds.length > 0 && chipKinds.every(k => k === "Quest"), JSON.stringify(chipKinds.slice(0, 5)));
  await p.click('#chips button[data-t=""]'); await p.fill("#q", "");

  // patch-reach: an update page lists what it changed and, one step away, the pages that show those things
  await go(p, "#/patch/2-0-0");
  const pr = await p.evaluate(() => { const d = [...document.querySelectorAll("details.sec")].find(x => /Also affects/.test(x.textContent)); return { changed: GI.out("patch:2-0-0", "changed").length, reach: d ? +d.querySelector(".n").textContent : 0 }; });
  ok("patch-reach (2.0.0)", pr.changed > 10 && pr.reach > pr.changed, JSON.stringify(pr));

  // a11y and phone layout
  const axeSrc = fs.existsSync(AXE) ? fs.readFileSync(AXE, "utf8") : null;
  for (const [label, opt] of [["desktop", null], ["phone", { ...devices["iPhone 13"] }]]) {
    const q = label === "desktop" ? p : await open(opt);
    const res = [];
    for (const h of ["#/", "#/monster/snail", "#/item/red-potion", "#/map/henesys", "#/quest/mais-training", "#/skill/lucky-seven", "#/class/thief", "#/patch/3-0-0", "#/browse/monster", "#/search?q=snail"]) {
      await go(q, h); await q.evaluate(() => document.querySelectorAll("details.sec").forEach(d => { d.open = true; }));
      const wide = await q.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      let v = []; if (axeSrc) { await q.addScriptTag({ content: axeSrc }); v = await q.evaluate(async () => (await axe.run(document, { resultTypes: ["violations"] })).violations.filter(x => ["serious", "critical"].includes(x.impact)).map(x => x.id + "(" + x.nodes.length + ")")); }
      res.push([h, wide, v]);
    }
    ok("no-sideways-scroll (" + label + ", 10 pages)", res.every(x => x[1] <= 1), JSON.stringify(res.filter(x => x[1] > 1).map(x => x.slice(0, 2))));
    ok("accessibility (" + label + ", axe-core, no serious or critical issues on 10 pages)", !!axeSrc && res.every(x => !x[2].length), axeSrc ? JSON.stringify(res.filter(x => x[2].length).map(x => [x[0], x[2]])) : "axe-core not found at " + AXE);
  }
  ok("no-script-errors", !p.errs.length, p.errs.slice(0, 3).join(" | "));
  await b.close();
  console.log((fails ? "FAILED " : "all passed ") + passes + "/" + (passes + fails) + (skips ? ", " + skips + " skipped" : "") + (FAULT ? " (fault " + FAULT + " planted)" : ""));
  process.exit(fails ? 1 : 0);
})().catch(e => { console.log("CRASH - " + e.message); process.exit(2); });
