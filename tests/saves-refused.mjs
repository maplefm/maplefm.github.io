// A save the server turns down is noticed without anybody looking. The page's own assets/api.js reports it, the real
// Worker counts it, and the real check in tools/watchdog.py says it. Made-up accounts and visitors.
//   node --experimental-sqlite tests/saves-refused.mjs      SITE_ROOT=<checkout> runs that checkout's page and watchdog
import fs from "fs"; import path from "path"; import vm from "vm"; import { spawnSync } from "child_process"; import { fileURLToPath, pathToFileURL } from "url";
const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), SITE = process.env.SITE_ROOT || HERE, API = "https://api.maplefm.gg", J = JSON.stringify;
const { makeRig } = await import(pathToFileURL(path.join(HERE, "tests/signedin/rig.mjs")).href);
const code = fs.readFileSync(path.join(SITE, "assets/api.js"), "utf8"), dog = fs.readFileSync(path.join(SITE, "tools/watchdog.py"), "utf8");
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + J(x))); if (!c) fails++; };

// a page: assets/api.js with a made-up browser around it. answer(url, options) is the server.
function page(answer, more) {
  const sent = [], clock = { t: Date.now() }, store = {};
  const w = { fetch: async (u, o) => answer(u, o || {}) }, D = class extends Date { static now() { return clock.t; } };
  const ctx = vm.createContext({ window: w, navigator: { webdriver: false, sendBeacon: (u, d) => { sent.push([u, d]); return true; }, ...more }, document: { querySelectorAll: () => [], addEventListener() {} }, location: { hash: "", pathname: "/", search: "" }, history: { replaceState() {} },
    localStorage: { getItem: (k) => (k in store ? store[k] : null), setItem: (k, v) => { store[k] = String(v); }, removeItem: (k) => { delete store[k]; } }, Blob, Headers, Date: D, Object, JSON, String });
  vm.runInContext(code, ctx);
  return { post: (p, body) => w.fetch(API + p, { method: "POST", body: body || "{}" }), get: (p) => w.fetch(API + p), sent, clock, texts: () => Promise.all(sent.map(async ([u, d]) => [u, await d.text()])) };
}
const says = (status) => async () => new Response(J({ error: "no" }), { status });
// the real check, given the server's answer (a status and a text) and what the watchdog wrote the time before
const watchdog = (answer, name, status = 200, before = "") => {
  const py = `import json,sys,tempfile,os\nsrc=sys.stdin.read()\nblock=src[src.index("# 2d. Real visitors"):src.index("# 2e.")]\nchecks=[]\nout=os.path.join(tempfile.mkdtemp(),"wd.json")\njson.dump({"checks":[{"name":"Saves refused","ok":True,"detail":${J(before)}}]},open(out,"w"))\ndef check(n,g,detail="",ms=None,fix=None):\n checks.append({"name":n,"ok":bool(g),"detail":detail})\nns={"json":json,"OUT":out,"checks":checks,"get":lambda u:(${status},${J(typeof answer === "string" ? answer : J(answer))},9),"check":check}\nexec(compile(block,"watchdog.py","exec"),ns)\nfail=[l for l in src.splitlines() if l.startswith("failing = ")][0]\nexec(fail,ns)\nprint(json.dumps([checks,ns["failing"]]))`;
  const r = spawnSync("python3", ["-c", py], { input: dog, encoding: "utf8" }); if (r.status) { console.log(r.stderr); return [name, "crashed", ""]; }
  const [all, failing] = JSON.parse(r.stdout), c = all.find((x) => x.name === name); return c ? [name, c.ok, c.detail, failing.includes(name)] : [name, "no such check", ""];
};

const rig = await makeRig({}); let visitor = 0;
const deliver = async (p, ip) => { for (const [u, d] of await p.texts()) await rig.call(u.slice(API.length), null, { method: "POST", headers: { "Content-Type": "text/plain", "User-Agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/140.0", "CF-Connecting-IP": ip || "203.0.113." + ++visitor }, body: d }); };
const counts = async () => (await rig.call("/public/beacons?m=60", null)).json();

let r = watchdog(await counts(), "Saves refused"); ok("nothing refused: green, and it says so", r[1] === true && /none refused/.test(r[2]), r);
// the real server refuses a save that is too big, the page hands the answer on and reports it
const big = page(async (u, o) => rig.call(u.slice(API.length), "member", { method: "POST", headers: { "Content-Type": "application/json" }, body: o.body }));
const a = await big.post("/me/settings", J({ settings: { "fm-trades": "x".repeat(9e6) }, base: 0 })), txt = await big.texts();
ok("a save that is too big: the page still gets the server's answer", a.status === 413 && !!(await a.json()).error, a.status);
ok("and reports which save and the number, once", txt.length === 1 && txt[0][0] === API + "/hit" && J(JSON.parse(txt[0][1])) === J({ p: "#jserr:save-big:413 /me/settings", r: "", q: "" }), txt);
await big.post("/me/settings", J({ settings: { a: "x".repeat(9e6) } })); ok("again right after: not reported twice", big.sent.length === 1, big.sent.length);
big.clock.t += 11 * 60e3; await big.post("/me/settings", J({ settings: { a: "x".repeat(9e6) } })); ok("still refused after ten minutes: reported again", big.sent.length === 2, big.sent.length);
await deliver(big, "203.0.113.200"); const c1 = await counts(); r = watchdog(c1, "Saves refused");
ok("one player refused as too big: the watchdog says so, with the save's name", r[1] === false && /413 \/me\/settings/.test(r[2]) && !/visitor/.test(r[2]), [r, c1]);
r = watchdog(c1, "Visitors' browsers"); ok("and it isn't called a script error or a crash", r[1] === true, r);

// what is not a refused save
const quiet = async (n, status, call) => { const p = page(says(status)); await call(p); ok(n, p.sent.length === 0, await p.texts()); };
await quiet("a save that went through isn't reported", 200, (p) => p.post("/me/settings")); await quiet("signed out isn't reported", 401, (p) => p.post("/me/settings"));
await quiet("another device saved first isn't reported", 409, (p) => p.post("/me/settings")); await quiet("an offer the market turns down isn't reported", 400, (p) => p.post("/market/offer"));
await quiet("reading something isn't a save", 500, (p) => p.get("/me")); await quiet("the counter's own calls aren't reported", 500, (p) => p.post("/hit"));
{ const p = page(says(413), { webdriver: true }); await p.post("/me/settings"); ok("a test browser reports nothing", p.sent.length === 0, p.sent.length); }
{ const p = page(says(503), { sendBeacon: undefined }); const x = await p.post("/me/settings"); ok("a browser that can't report still gets the answer", x.status === 503, x.status); }
{ const p = page(async () => { throw new Error("offline"); }); let e = 0; await p.post("/me/settings").catch(() => { e = 1; }); ok("no connection: the page is told, nothing is reported", e === 1 && !p.sent.length, [e, p.sent.length]); }
{ const p = page(says(500)); await p.post("/market/listing/ab12-secret99?key=abc"); const t = JSON.parse((await p.texts())[0][1]).p; ok("a listing's own number or code is never sent", t === "#jserr:save:500 /market/listing", t); }

// the counts can't be read: unknown, never a pass; a second time in a row is a failure
for (const [n, a, s] of [["the server is down", "", 0], ["an error page", "<html>", 502], ["an error page that says 200", "<html>", 200], ["the counter's own database failed", { m: 60, boot: {}, crash: {}, jserr: {}, errs: [], error: "x" }, 200], ["an answer without counts", {}, 200]]) {
  r = watchdog(a, "Saves refused", s); ok(n + ": unknown, neither a pass nor a failure", r[1] === null && /^unknown/.test(r[2]) && r[3] === false, r);
  r = watchdog(a, "Saves refused", s, "unknown: the counts couldn't be read"); ok(n + ", twice in a row: red", r[1] === false && r[3] === true, r); }
r = watchdog({ m: 60, boot: {}, crash: {}, jserr: {}, errs: [] }, "Saves refused", 200, "unknown: the counts couldn't be read"); ok("read again and nothing refused: green", r[1] === true && r[3] === false, r);

// the server's own faults: may pass by itself, so three players
const f = () => page(says(503)), one = f(); await one.post("/me/quests"); await deliver(one); const two = f(); await two.post("/me/quests"); await deliver(two);
const only = async () => { const c = await counts(); delete c.jserr["save-big"]; return { ...c, errs: c.errs.filter((e) => e.dev !== "save-big") }; };
r = watchdog(await only(), "Saves refused"); ok("a server fault for two players: shown, still green", r[1] === true && /503 \/me\/quests/.test(r[2]), r);
const three = f(); await three.post("/me/quests"); await deliver(three); r = watchdog(await only(), "Saves refused"); ok("for three: red", r[1] === false && /503 \/me\/quests/.test(r[2]), r);
r = watchdog({ m: 60, jserr: { save: 3 }, errs: [] }, "Saves refused"); ok("server faults that aren't among the ten most common errors still count", r[1] === false, r);
// one refused save in an hour full of other errors: the server's list holds the ten most common, its totals are complete
for (let e = 0; e < 12; e++) for (let v = 0; v < 4; v++) await rig.call("/hit", null, { method: "POST", headers: { "Content-Type": "text/plain", "User-Agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/140.0", "CF-Connecting-IP": "198.51.100." + (e * 4 + v) }, body: J({ p: "#jserr:desktop:made up error " + String.fromCharCode(97 + e), r: "", q: "" }) });
const full = await counts(); ok("(twelve commoner errors push it off the server's list)", full.errs.length === 10 && !full.errs.some((x) => /^save/.test(x.dev)), full);
delete full.jserr.save; r = watchdog(full, "Saves refused"); ok("one refused save among many other errors: still red", full.jserr["save-big"] === 1 && r[1] === false && r[3] === true && /413/.test(r[2]), [r, full.jserr]);
// a refused save is no script error: the check for broken pages leaves it out, and still names the error behind it
const saves = [{ dev: "save-big", msg: "413 /me/settings", n: 9, u: 5 }, { dev: "save", msg: "503 /me/quests", n: 4, u: 4 }];
const seen = (errs) => watchdog({ m: 15, boot: { desktop: 40 }, crash: {}, jserr: {}, errs }, "Visitors' browsers");
r = seen(saves); ok("refused saves aren't counted as page errors", r[1] === true && /40 visits/.test(r[2]) && !/413|503|script error/.test(r[2]), r);
r = seen([...saves, { dev: "desktop", msg: "made up error", n: 3, u: 3 }]); ok("a real page error behind them is still red, and named", r[1] === false && /script error on 3 desktop: made up error/.test(r[2]), r);
// a check that turns unknown, or can be read again, is published at once: "twice in a row" is judged by what was published
{ const py = `import json,sys\nsrc=sys.stdin.read()\nblock=src[src.index("# 5. Status"):src.index("out = {")]\ndef run(now,was):\n mk=lambda v:[{"name":"Saves refused","ok":v}]\n ns={"checks":mk(now),"old":{"checks":mk(was),"failing":[],"beat":1000,"history":[]},"repairs":[],"qa_loud":[],"posts":{},"posts_new":0,"NOW":1060}\n exec(block,ns)\n return ns["changed"]\nprint(json.dumps([run(None,True),run(True,None),run(True,True),run(None,None)]))`;
  const r = spawnSync("python3", ["-c", py], { input: dog, encoding: "utf8" }); ok("a check that turns unknown or can be read again is published at once, and only then", r.stdout.trim() === "[true, true, false, false]", r.stdout + r.stderr); }
console.log(fails ? fails + " FAILED" : "all ok"); process.exit(fails ? 1 : 0);
