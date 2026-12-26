// The scan page's "Which world are you in?" bar (Dec 26 2026, from the page checker's probe): at every width from a
// computer down to a window zoomed to 200%, light and dark, the bar shows before Start, nothing slides sideways, its
// words and both buttons reach 4.5:1 contrast, and a pick by keyboard leaves the keyboard's place on the World box.
// The scanner engine is the same stand-in as in tests/scan-first-ux.cjs.
// Run: NODE_PATH=$(npm root -g) node tests/scan-bar-looks.cjs [chromium|webkit|firefox]
const pw = require("playwright"), fs = require("fs"), path = require("path"), R = path.join(__dirname, "..") + "/";
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : ""));
const SHOTS = process.argv[3];
const STUB = `window.FMScan = (function () { var fns = [], S = { chan: null, gw: null, hold: null, counts: null }, world = "Windia", run = false, pick = window.__pick !== false;
  var F = { state: S, on: function (f) { fns.push(f); }, emit: function (k, d) { fns.forEach(function (f) { f(k, d); }); }, supported: function () { return true; }, chromium: function () { return true; },
    boot: function () { setTimeout(function () { F.emit("signed", null); F.emit("ready", {}); }, 0); }, start: function () { run = true; F.emit("started", { ready: true }); }, stop: function () { run = false; F.emit("stopped"); },
    running: function () { return run; }, isReady: function () { return true; }, name: function () { return ""; }, setName: function () {}, world: function () { return world; },
    picked: function () { return pick; },
    setWorld: function (x) { world = x; pick = true; if (S.hold === "pick") S.hold = null; F.calls.push("setWorld:" + x); }, useGameWorld: function () { world = S.gw; S.hold = null; F.calls.push("useGameWorld:" + S.gw); },
    sound: function () { return true; }, beeps: [], beep: function (k) { F.beeps.push(k); }, nextCounts: null, counts: function () { if (F.nextCounts) setTimeout(function () { F.emit("counts", F.nextCounts); }, 0); }, test: function (f) { F.calls.push("test:" + f.type); setTimeout(function () { F.emit("tested", F.nextTest); }, 0); }, calls: [], nextTest: { shop: false, fw: 800, fh: 600 } };
  return F; })();`;
const SUMMARY = JSON.stringify({ at: 1, rows: [
  { item: "Elixir", typ: 1000, kind: "sale", n: 50 }, { item: "Steel Ore", typ: 2000, kind: "sale", n: 50 }, { item: "Work Gloves", typ: 4200, kind: "sale", n: 50 },
  { item: "Power Elixir", typ: 5000, kind: "sale", n: 50 }, { item: "Mana Elixir", typ: 1000, kind: "sale", n: 50 }, { item: "Asked Only", typ: 9000, kind: "ask", n: 9 }] });
// Zenith's own board: other prices than Windia's, so the test can tell which one is shown
const ZSUMMARY = JSON.stringify({ at: 1, world: "Zenith", rows: [
  { item: "Elixir", typ: 800, kind: "sale", n: 20 }, { item: "Steel Ore", typ: 3000, kind: "sale", n: 20 }, { item: "Work Gloves", typ: 9000, kind: "sale", n: 20 },
  { item: "Power Elixir", typ: 5200, kind: "sale", n: 20 }, { item: "Mana Elixir", typ: 1200, kind: "sale", n: 20 }, { item: "Asked Only", typ: 9000, kind: "ask", n: 9 }] });
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".json": "application/json" };
async function open(b, opts, unpicked) {
  if (SHOTS && opts && opts.viewport && !opts.isMobile) opts = Object.assign({}, opts, { deviceScaleFactor: 2 });   // pictures for people
  const ctx = await b.newContext(opts);
  if (unpicked) await ctx.addInitScript(() => { window.__pick = false; });
  await ctx.route("**/*", (r) => {
    const u = new URL(r.request().url());
    if (/summary-zenith-public\.json/.test(u.pathname)) return r.fulfill({ status: 200, contentType: "application/json", body: ZSUMMARY });
    if (/summary-public\.json/.test(u.pathname)) return r.fulfill({ status: 200, contentType: "application/json", body: SUMMARY });
    if (u.hostname !== "maplefm.test") return r.fulfill({ status: 204, body: "" });
    if (u.pathname === "/scan/engine.js") return r.fulfill({ status: 200, contentType: "text/javascript", body: STUB });
    let f = R + u.pathname.replace(/^\//, ""); if (f.endsWith("/")) f += "index.html";
    if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: "" });
    r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) });
  });
  const p = await ctx.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message));
  await p.goto("https://maplefm.test/scan/", { waitUntil: "load" });
  return p;
}
const cls = (p, id) => p.evaluate((i) => document.getElementById(i).className, id);
const txt = (p, id) => p.evaluate((i) => document.getElementById(i).innerText.replace(/\s+/g, " ").trim(), id);
const emit = (p, k, d) => p.evaluate(([k, d]) => window.FMScan.emit(k, d), [k, d]);
const result = (p, out) => emit(p, "result", { out, ms: 40, avg: 40 });
(async () => {
  const E = process.argv[2] || "chromium", b = await pw[E].launch();
  const look=p=>p.evaluate(()=>{const L=c=>{const v=c.match(/[\d.]+/g).map(Number);return v.slice(0,3).map(x=>{x/=255;return x<=.03928?x/12.92:((x+.055)/1.055)**2.4}).reduce((a,x,i)=>a+x*[.2126,.7152,.0722][i],0)};const h=document.getElementById("hold"),r=h.getBoundingClientRect();const bg=getComputedStyle(h).backgroundColor;const cr=(a,b)=>{const x=L(a),y=L(b);return +((Math.max(x,y)+.05)/(Math.min(x,y)+.05)).toFixed(2)};const bs=["Windia","Zenith"].map(x=>{const e=document.getElementById("pick-"+x),q=e.getBoundingClientRect(),s=getComputedStyle(e);return[Math.round(q.width),Math.round(q.height),cr(s.color,s.backgroundColor)]});return{hid:h.hidden,top:Math.round(r.top),h:Math.round(r.height),sw:document.documentElement.scrollWidth-innerWidth,words:bg.startsWith("rgba")&&/, 0\)/.test(bg)?0:cr(getComputedStyle(h).color,bg),bs,seen:r.bottom<=innerHeight,world:document.getElementById("st-world").innerText.replace(/\s+/g," "),status:document.getElementById("status").innerText,f:document.activeElement.id||document.activeElement.tagName}});

  for (const [w, h] of [[1280, 900], [951, 585], [669, 867], [390, 844], [320, 568], [201, 434]]) for (const dark of [false, true]) {
    const p = await open(b, { viewport: { width: w, height: h }, colorScheme: dark ? "dark" : "light" }, true);
    await p.waitForFunction(() => /Ready/.test(document.getElementById("status").textContent));
    const x = await look(p), at = w + " px " + (dark ? "dark" : "light");
    ok(at + ": the bar shows before Start", !x.hid && /Not picked yet/.test(x.world), JSON.stringify(x));
    ok(at + ": nothing slides sideways", x.sw <= 1, x.sw);
    ok(at + ": the bar's words reach 4.5:1", x.words >= 4.5, x.words);
    ok(at + ": both buttons' words reach 4.5:1, and the buttons are at least 44 px tall", x.bs.every((q) => q[2] >= 4.5 && q[1] >= 44), JSON.stringify(x.bs));
    // the filled Start button (and Switch, the same style) reads in both themes too (white on light purple was 3.08)
    const st = await p.evaluate(() => { const L = (c) => c.match(/[\d.]+/g).map(Number).slice(0, 3).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }).reduce((a, v, i) => a + v * [0.2126, 0.7152, 0.0722][i], 0);
      const cs = getComputedStyle(document.getElementById("start")), a = L(cs.color), b = L(cs.backgroundColor); return +((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)).toFixed(2); });
    ok(at + ": the Start button's words reach 4.5:1", st >= 4.5, st);
    if (w === 1280 || w === 390) {
      await p.click("#start"); await result(p, { fw: 1920, fh: 1080, found: true, hold: "pick" });
      await p.focus("#pick-Zenith"); await p.keyboard.press("Enter"); await p.waitForTimeout(250);
      const y = await look(p);
      ok(at + ": a pick by keyboard: the bar goes, the box says Zenith and the keyboard's place is on the World box",
        y.hid && y.f === "world" && (await p.evaluate(() => document.getElementById("world").value)) === "Zenith", JSON.stringify(y));
    }
    ok(at + ": no page errors", p.errs.length === 0, p.errs.join("; "));
    await p.context().close();
  }
  // the same narrow widths with a wide fallback font (a computer without the page's own letters), with the name box open
  for (const [w, h] of [[320, 568], [201, 434]]) {
    const p = await open(b, { viewport: { width: w, height: h } }, true);
    await p.waitForFunction(() => /Ready/.test(document.getElementById("status").textContent));
    await p.addStyleTag({ content: '* { font-family: "DejaVu Sans", Verdana, sans-serif !important; }' });
    await p.evaluate(() => document.querySelectorAll("details").forEach((d) => { d.open = true; }));
    const sw = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
    ok(w + " px, wide letters, name box open: nothing slides sideways", sw <= 1, sw);
    await p.context().close();
  }
  await b.close();
  console.log(log.join("\n")); const bad = log.filter((l) => l.startsWith("FAIL")).length;
  console.log(bad ? bad + " failed" : "all ok"); process.exit(bad ? 1 : 0);
})();
