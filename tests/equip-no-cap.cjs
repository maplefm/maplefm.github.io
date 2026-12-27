// Scrolled equipment above the old fixed window still counts (owner, Dec 21 2026, section 4: no artificial limits).
// The board threw away any roll outside -6..15 over base (HP/MP -40..300), so 16-20 ATT scrolled gloves and 17+ M.ATT
// wands never reached Price by roll, and a scrolled sale above the window counted as a plain one in Last 3. Now a reading
// outside the window is kept when the board's own misread check (scrollSplit: reachable from base with the item's slots
// and scrolls) says it can exist; a reading it rejects stays out, as before.
// Synthetic rows only, built by the page itself with the code the pump runs.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/equip-no-cap.cjs [print]
const pw = require("playwright"), fs = require("fs"), R = require("path").join(__dirname, "..") + "/", fx = require("./fixture.cjs");
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note !== undefined && note !== "" ? " | " + note : ""));
if (fx.mode !== "replay") { console.log("FAIL equip-no-cap needs FIXTURE=<pack>: it only makes sense on controlled data"); process.exit(1); }
const ix = fx.load(fx.pack), T = Math.floor(ix.at / 1000);
const GL = "Work Gloves", CR = "Cromi", SL = "Steel Slain";
const row = (i, s, p, o) => Object.assign({ s, i, p, q: 1, t: T - 600, _o: 0, r: "FM3", c: 7 }, o || {});
const rows = [
  // gloves: 5 slots, every one used; 17 and 20 ATT are scrolled copies (sold, so they count for prices)
  row(GL, "SynthHigh17", 40000000, { so: 1, x: { ATT: 17, CRIT: 1, SLOTS: 0, UP: 5 } }),
  row(GL, "SynthHigh20", 90000000, { so: 1, x: { ATT: 20, CRIT: 1, SLOTS: 0, UP: 5 } }),
  row(GL, "SynthLow5", 2000000, { so: 1, x: { ATT: 5, CRIT: 1, SLOTS: 2, UP: 3 } }),
  // gloves with every slot still free cannot have 17 ATT: a misread, kept out as before
  row(GL, "SynthMisread", 1000, { so: 1, x: { ATT: 17, CRIT: 1, SLOTS: 5, UP: 0 } }),
  // a wand: base 83 M.ATT, 7 slots all used, +18 M.ATT
  row(CR, "SynthWand", 20000000, { so: 1, x: { ATT: 58, MATT: 101, SLOTS: 0, UP: 7 } }),
  // a claw: base 34 ATT with all 7 slots free cannot read 60 ATT
  row(SL, "SynthClaw", 500, { so: 1, x: { ATT: 60, SLOTS: 7, UP: 0 } }),
];
const doc = (rows, who, at) => ({ at: new Date(at || ix.at).toISOString(), src: "watcher-shop", who: who || "Partner", inbox: "fast-fixture", day: new Date(ix.at).toISOString().slice(0, 10), fast: 1, rows });
const nul = () => "null";
fx.attach.override = { "https://api.maplefm.gg/data/snap": nul, "https://api.maplefm.gg/data/snap?w=zenith": nul, "https://api.maplefm.gg/data/sig": () => ({ v: 1 }),
  "https://api.maplefm.gg/data/fast": () => ({ at: ix.at, docs: [] }), "https://api.maplefm.gg/data/fast?world=zenith": () => ({ at: ix.at, docs: [] }),
  "https://api.maplefm.gg/data/live": () => ({ "data/inbox.json": [doc(rows, "Partner", ix.at - 600e3)] }),
  "https://api.maplefm.gg/data/live?world=zenith": () => ({ "data/inbox-zenith.json": [] }) };
const local = (ctx) => ctx.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/(board\.min\.js|board\.min\.css|nav\.css|navback\.js|front\.js|front\.css|deals\.js|equip-roll\.js|equip-b1\.js|equip-b1\.css|deals\.css)/, (r) => { const u = new URL(r.request().url()); const f = u.pathname === "/" ? "index.html" : u.pathname.slice(1); r.fulfill({ status: 200, contentType: f.endsWith(".html") ? "text/html" : f.endsWith(".css") ? "text/css" : "application/javascript", body: fs.readFileSync(R + f) }); });
(async () => {
  const b = fx.attach(await pw.chromium.launch()), ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  await ctx.route(/api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" })); await ctx.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' })); await local(ctx);
  const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto("https://maplefm.gg/", { waitUntil: "load" });
  await p.waitForFunction((n) => window.fmD && window.fmD() && !window.fmD().snap && !window.fmD().preview && window.fmD().byName[n] && window.fmD().L, GL, { timeout: 90000 });
  const got = await p.evaluate((names) => {
    const D = window.fmD(), out = {};
    names.forEach((n) => { const it = D.byName[n] || {}; out[n] = { rolls: (it.rolls || []).filter((r) => /^Synth/.test(r.l.s)).map((r) => r.l.s + ":" + r.g).sort(), bad: (it.all || []).filter((l) => /^Synth/.test(l.s) && l.xodd).map((l) => l.s), grades: Object.keys(it.gradeMed || {}).sort((a, b) => a - b) }; });
    return out;
  }, [GL, CR, SL]);
  if (process.argv[2] === "print") console.log(JSON.stringify(got, null, 1));
  const has = (n, s) => got[n].rolls.some((r) => r.startsWith(s + ":"));
  ok("gloves 17 ATT, all 5 slots used: counted in Price by roll", has(GL, "SynthHigh17"), JSON.stringify(got[GL].rolls));
  ok("gloves 20 ATT, all 5 slots used: counted in Price by roll", has(GL, "SynthHigh20"), JSON.stringify(got[GL].grades));
  ok("gloves 5 ATT (inside the old window): still counted", has(GL, "SynthLow5"));
  ok("gloves 17 ATT with every slot free: kept out (a misread)", !has(GL, "SynthMisread"), JSON.stringify(got[GL].rolls));
  ok("wand +18 M.ATT, all 7 slots used: counted", has(CR, "SynthWand"), JSON.stringify(got[CR].rolls));
  ok("claw 60 ATT with all 7 slots free: kept out (a misread)", !has(SL, "SynthClaw"), JSON.stringify(got[SL].rolls));
  await b.close(); console.log(log.join("\n")); process.exit(log.some((l) => l.startsWith("FAIL")) ? 1 : 0);
})().catch((e) => { console.error("FAIL equip-no-cap crashed: " + e.message); process.exit(2); });
