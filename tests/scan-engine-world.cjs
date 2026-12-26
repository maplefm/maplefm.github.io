// The browser scanner engine's world (Dec 26 2026): which world it tells the reader, whether this browser
// ever picked one, the game's world saved when it names one first, a pick made elsewhere on the site heard, and what
// was read before picking sent once the world is known. The worker is a stand-in. Run: node tests/scan-engine-world.cjs
const fs = require("fs"), path = require("path"), vm = require("vm");
const SRC = fs.readFileSync(path.join(__dirname, "..", "scan", "engine.js"), "utf8");
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (c || note === undefined ? "" : " | " + JSON.stringify(note)));
function load(saved) {
  const store = {}; if (saved !== undefined) store["fm-world"] = saved;
  const posted = [];
  class Worker { constructor() { W.w = this; } postMessage(m) { posted.push(m); } }
  const W = {};
  const win = { location: { hostname: "maplefm.gg" }, addEventListener() {}, FM_API: "https://api.test" };
  const ctx = { window: win, location: win.location, addEventListener() {}, navigator: { mediaDevices: { getDisplayMedia() {} } },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } },
    fetch: () => Promise.reject(new Error("offline")), Worker, OffscreenCanvas: function () {}, setTimeout, clearTimeout, console, Date, Math, JSON, String, Promise };
  ctx.self = ctx; vm.createContext(ctx); vm.runInContext(SRC, ctx);
  const F = win.FMScan; F.boot();
  const msg = (m) => W.w.onmessage({ data: m });
  msg({ type: "ready", hid: "" });
  return { F, posted, store, msg, events: [] };
}
const last = (p, type) => p.filter((m) => m.type === type).pop();
const result = (t, out) => t.msg({ type: "result", ms: 10, out: out || {} });

// a look before anything is held, so the ten-minute timer has just sent (as it would have since Start)
const fresh = (t) => { result(t, {}); return t.posted.filter((m) => m.type === "publish").length; };
let t = load(undefined);
ok("never picked: the reader is told Windia, not picked", last(t.posted, "init").picked === false && last(t.posted, "init").world === "Windia", last(t.posted, "init"));
ok("never picked: picked() says so", t.F.picked() === false);
result(t, { hold: "pick" });
ok("held: the engine knows it", t.F.state.hold === "pick");
t = load(undefined); let n0 = fresh(t); result(t, { hold: "pick" });
t.F.send();
ok("held: Send sends nothing", t.posted.filter((m) => m.type === "publish").length === n0);
const evs = []; t.F.on((k, d) => evs.push([k, d]));
result(t, { gw: "Zenith", auto: "Zenith" });
ok("the game names Zenith first: saved as this browser's world", t.store["fm-world"] === "Zenith" && t.F.picked() === true && t.F.world() === "Zenith", t.store);
ok("the page hears it", evs.some((e) => e[0] === "world" && e[1] === "Zenith"), evs);
ok("the hold lifted: what was read goes up at once, not ten minutes later", t.posted.filter((m) => m.type === "publish").length === n0 + 1, t.posted.map((m) => m.type));

t = load(undefined); n0 = fresh(t); result(t, { hold: "pick" });
t.F.setWorld("Zenith");
ok("picked by hand while held: the reader is told, as picked", last(t.posted, "who").world === "Zenith" && last(t.posted, "who").picked === true, last(t.posted, "who"));
ok("picked by hand while held: what was read goes up right away", t.posted.filter((m) => m.type === "publish").length === n0 + 1);
result(t, {});
ok("and not twice when the next look shows no hold", t.posted.filter((m) => m.type === "publish").length === n0 + 1);

t = load(undefined); n0 = fresh(t); result(t, { hold: "pick" });
t.store["fm-world"] = "Windia";                     // the board's World button, in this tab
const nWho = t.posted.filter((m) => m.type === "who").length;
result(t, { hold: "pick" });
ok("a pick made elsewhere on the site is heard on the next look", t.posted.filter((m) => m.type === "who").length === nWho + 1 && last(t.posted, "who").picked === true && last(t.posted, "who").world === "Windia", last(t.posted, "who"));
result(t, {});
ok("then what was read goes up", t.posted.filter((m) => m.type === "publish").length === n0 + 1);

t = load("zenith");                                 // how the Player Market saves it
ok("saved as 'zenith' (the Player Market): read as Zenith, picked", last(t.posted, "init").world === "Zenith" && last(t.posted, "init").picked === true, last(t.posted, "init"));
t = load("Zenith");
ok("saved as 'Zenith' (the board): Zenith, picked", t.F.world() === "Zenith" && t.F.picked());
t = load("windia");
ok("saved as 'windia': Windia, picked", t.F.world() === "Windia" && t.F.picked());
t = load("Mars");
ok("anything else: not picked", t.F.picked() === false && t.F.world() === "Windia");
t = load("Windia"); result(t, {}); const nP = t.posted.filter((m) => m.type === "publish").length; t.F.send();
ok("picked before: Send sends as before", t.posted.filter((m) => m.type === "publish").length === nP + 1);
const nW = t.posted.filter((m) => m.type === "who").length; result(t, {}); result(t, {});
ok("no new message to the reader on every look", t.posted.filter((m) => m.type === "who").length === nW);
// Stop while held, then a pick: the reader is told the world first, then sends
t = load(undefined); n0 = fresh(t); result(t, { hold: "pick" });
const before = t.posted.length; t.F.setWorld("Zenith");
const after = t.posted.slice(before).map((m) => m.type + (m.type === "who" ? ":" + m.world + ":" + m.picked : ""));
ok("not reading (stopped) and held, then a pick: the reader hears Zenith as picked, then one sending follows it",
  after.indexOf("who:Zenith:true") >= 0 && after.lastIndexOf("publish") > after.indexOf("who:Zenith:true") && t.F.state.hold === null && t.posted.filter((m) => m.type === "publish").length === n0 + 1, after);
console.log(log.join("\n")); const bad = log.filter((l) => l.startsWith("FAIL")).length;
console.log(bad ? bad + " failed" : "all ok"); process.exit(bad ? 1 : 0);
