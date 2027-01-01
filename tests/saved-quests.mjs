// The quest log and the training build are still there afterwards (Dec 22 2026, saved-data audit). Real pages, real Worker
// code, made-up accounts, storage and quests (tests/signedin/rig.mjs).
//
//   FIXTURE=market-a NODE_PATH=$(npm root -g) node --experimental-sqlite tests/saved-quests.mjs     ROOT=<checkout> its pages, ONLY=<case,case>; WORKER_ROOT=<checkout> pairs the pages with that Worker; ENGINE=firefox|webkit; SIGN=token|cookie; PART=marks|builds one half of the cases, for two runs side by side
import { createRequire } from "module"; import { fileURLToPath, pathToFileURL } from "url"; import fs from "fs"; import path from "path";
const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), SITE = process.env.ROOT || HERE;
const rq = createRequire(import.meta.url), pw = rq("playwright"), fx = rq("./fixture.cjs");
const { makeRig: rigFor, token, IDS } = await import(pathToFileURL(path.join(process.env.WORKER_ROOT || SITE, "tests/signedin/rig.mjs")).href);
// The server takes 60 saves of a build an hour from one account and counts them in this process, so the cases would use up each
// other's. Every made-up server gets accounts with ids of its own (the last two digits still say which one it is)
let rigs = 0; const makeRig = (o) => { rigs++; for (const k of Object.keys(IDS)) IDS[k] = "9" + String(rigs).padStart(15, "0") + IDS[k].slice(-2); return rigFor(o); };
if (fx.mode !== "replay") { console.log("FAIL saved-quests needs FIXTURE=<pack>"); process.exit(1); }
const ONLY = (process.env.ONLY || "").split(",").filter(Boolean); let n = 0, bad = 0;
const ok = (id, t, c, x) => { n++; if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + id + " " + t + (c ? "" : " | " + JSON.stringify(x))); };
// A check that only the server with versions (worker/src/settings.js) can pass. While the page is here without it, such a
// check says "later" and why. Once that file is in worker/src it counts like any other.
const VERSIONS = fs.existsSync(path.join(process.env.WORKER_ROOT || SITE, "worker/src/settings.js")), later = (id, t, c, x) => { if (c || VERSIONS) return ok(id, t, c, x); console.log("later " + id + " " + t + " (needs the server part)"); };
const TYPE = { ".html": "text/html", ".css": "text/css", ".js": "application/javascript", ".png": "image/png", ".json": "application/json" }, CORS = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true", "access-control-allow-headers": "content-type, authorization, x-cred" };
const AT = fx.now(), NOW = Date.now;   // a page's clock starts at the pack's moment when its browser is made
// a browser and a server whose clocks agree
const sameClock = async () => { Date.now = NOW; const off = AT - NOW(), x = await ctx(), r = await makeRig({}); r.clock.off = off; return [x, r]; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const Q = ["Quest A", "Quest B", "Quest C", "Quest D"], GUIDE = JSON.stringify({ items: { Apple: {} }, ids: {}, mobimg: {}, quests: Q.map((q, k) => ({ id: 1001 + k, n: q, lv: 1, g: "Roger", gid: 3, a: "Maple Island", rep: 0, jobs: [0], pre: [], need: [], kill: [], exp: 2, meso: 0, fame: 0, get: [], end: 3, town: "Amherst" })) });
const WORLD = { at: 1797000000, built: "2026-12-01", credit: "Made-up map data.", maps: { "Town A": { id: 1, name: "Town A", region: "Victoria Island", town: true, mobs: [], portals: [] } }, mobs: {}, cabs: [], vip: [], boats: [], scrolls: {}, pots: {}, first: {}, unreleased: 0 };
// Everything a page asks for is answered by this test. Whatever it does not answer goes nowhere: a page that is closed in the middle
// of a save still sends it, past the test, and that must not reach the real server
const b = fx.attach(await pw[process.env.ENGINE || "chromium"].launch({ proxy: { server: "http://127.0.0.1:9" } }));
async function ctx() {
  const c = await b.newContext({ viewport: { width: 1280, height: 900 } });
  await c.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' }));
  await c.route(/api\.maplefm\.gg\/(hit|speed)/, (r) => r.fulfill({ status: 204, body: "" }));
  await c.route(/live\/data\/itemguide\.json/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: GUIDE }));
  const json = (re, o) => c.route(re, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(o) }));
  await json(/live\/data\/(summary-public|prices-windia)\.json/, { rows: [] }); await json(/live\/data\/world\.json/, WORLD);
  await c.route(/^https:\/\/maplefm\.gg\//, (r) => { const u = new URL(r.request().url()), f = path.join(SITE, u.pathname); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) return r.fulfill({ status: 404, body: "" }); r.fulfill({ status: 200, contentType: TYPE[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }); });
  return c;
}
// Signing in the way it happens: the account's cookie changes first, then a page of the site opens with the sign-in's own
// token in its address, which assets/api.js keeps in the browser. Signing out takes both away. Each sign-in has a new token.
// SIGN=token: a browser that sends no cookies to the server (iPhones, Safari); SIGN=cookie: one without the token.
// st.sign: the same for one case, for what a page has to do when nothing tells it that someone else signed in.
// st.who = "club" signs in; st.landed is done once that page has opened and the tabs that were open have noticed.
const LAND = "https://maplefm.gg/signed-in-test.html"; let times = 0;
async function signs(c, st) {
  if (st.landed) return; const SIGN = st.sign || process.env.SIGN || "both"; let who = null, first = st.who; st.landed = Promise.resolve(); st.cookie = "";
  await c.addInitScript(() => { const f = window.fetch; window.fetch = (u, o) => { if (typeof u === "string" && /^https:\/\/api\.maplefm\.gg\/me/.test(u)) { o = Object.assign({}, o); const h = new Headers(o.headers || {}); h.set("X-Cred", o.credentials || "same-origin"); o.headers = h; } return f(u, o); }; });
  await c.route(/signed-in-test\.html/, (r) => r.fulfill({ status: 200, contentType: "text/html", body: '<script src="/assets/api.js"></script>' }));
  await c.route(/api\.maplefm\.gg\/logout/, (r) => r.fulfill({ status: 204, headers: CORS, body: "" }));
  const go = (w) => {
    who = w; const id = IDS[w]; st.landed = st.landed.then(async () => {
      const t = id ? await token(id, undefined, Math.floor(Date.now() / 1000) + 86400 + ++times) : ""; st.cookie = SIGN === "token" ? "" : t; if (SIGN === "cookie") return;
      const p = await c.newPage(); await p.goto(LAND + (t ? "#signed-in&fmt=" + encodeURIComponent(t) : "")); if (!t) await p.evaluate(() => fetch(window.FM_API + "/logout", { credentials: "include" }).then(() => 1, () => 0)); await p.close();
      if (!st.quick) { await wait(250); for (const x of c.pages()) await x.waitForLoadState("load").catch(() => {}); if (c.pages().length) await wait(600); }
    }).catch(() => {});
  };
  Object.defineProperty(st, "who", { get: () => who, set: go }); if (IDS[first]) go(first); else who = first; await st.landed;
}
// the server's own rule (sessTok): the cookie, or else the token sent with the call
const sent = (q, st) => { const h = q.headers(), t = (h["x-cred"] === "include" && st.cookie) || /^Bearer (.+)$/.exec(h.authorization || "")?.[1] || ""; return { t, who: Object.keys(IDS).find((k) => { try { return atob(t.split(".")[0]).split("|")[0] === IDS[k]; } catch (e) { return false; } }) || "visitor" }; };
async function link(c, rig, st) {
  await signs(c, st);
  await c.route(/^https:\/\/api\.maplefm\.gg\/me/, async (route) => {
    const q = route.request(), u = new URL(q.url()); if (q.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    if (st.mode === "off") return route.abort();
    if (st.mode === "hang") { await new Promise((r) => (st.held = st.held || []).push(r)); return route.abort().catch(() => {}); }
    if (st.nome && u.pathname === "/me") return route.fulfill({ status: 500, headers: CORS, body: "error code: 1101" });
    if (st.mode === "500" && q.method() === "POST") return route.fulfill({ status: 500, headers: CORS, body: "error code: 1101" });
    if (st.late && q.method() === "GET") await new Promise((r) => (st.held = st.held || []).push(r));   // the answer comes when the case lets it
    if (st.arrive && q.method() === "POST") await wait(st.arrive);   // a save that takes its time to get there
    const me = sent(q, st), res = await rig.call(u.pathname + u.search, "visitor", { method: q.method(), headers: Object.assign({ "Content-Type": "application/json" }, me.t ? { Authorization: "Bearer " + me.t } : {}), body: q.method() === "POST" ? q.postData() || "" : undefined });
    if (st.sees) st.sees(q.method() + " " + u.pathname, me.who); await route.fulfill({ status: res.status, headers: Object.assign({ "content-type": "application/json" }, CORS), body: await res.text() }).catch(() => {});
  });
}
const quests = async (c) => { const p = await c.newPage(); await p.goto("https://maplefm.gg/quests.html", { waitUntil: "load" }); await p.waitForFunction(() => document.getElementById("acct").textContent.length > 5 && document.querySelector('[id^="q-100"],[id^="w-100"]'), null, { timeout: 30000 }); await wait(400); return p; };
const done = async (p, q) => { const id = "#q-" + (1001 + Q.indexOf(q)); await p.evaluate((h) => { location.hash = ""; location.hash = h; }, id); await p.locator(id + " button.ok").first().click({ timeout: 8000 }); };
const here = (p) => p.evaluate(() => Object.keys((JSON.parse(localStorage.getItem("fm-qlog") || "{}").done) || {}));
const there = async (rig, who) => Object.keys((await (await rig.call("/me/quests", who || "member")).json()).done);
// what the page asks about marks or a build that nobody can say whose they are ("" when it doesn't ask)
const asks = (p, at) => p.evaluate((s) => { const e = document.querySelector(s); return e && !e.hidden ? e.innerText.replace(/\s+/g, " ").trim() : ""; }, at || "#whose");
// as today's page left it: no name on it, and nothing that says it was on an account
const two = async (rig) => { for (const [w, n] of [["member", 44], ["club", 55]]) await rig.call("/me/build", w, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ job: "Beginner", lv: 0, str: n }) }); }, ask = (p) => asks(p, "#v-train .whose"), bar = (p) => p.evaluate(() => { const e = document.getElementById("savebar"); return e.hidden ? "" : e.textContent; });
const age = (p) => p.evaluate(() => { const l = JSON.parse(localStorage.getItem("fm-qlog")); delete l.who; delete l.acct; delete l.signed; delete l.out; localStorage.setItem("fm-qlog", JSON.stringify(l)); });
// leaves the browser no room for one more character
const fill = (p) => p.evaluate(() => { let v = "", s = "x".repeat(1 << 22); while (s.length) try { localStorage.setItem("other", v + s); v += s; } catch (e) { s = s.slice(Math.ceil(s.length / 2)); if (s.length === 1 && v.length % 2) s = ""; } });
const setMarks = (rig, o, w) => rig.call("/me/quests", w || "member", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ set: o }) });
const build = async (c) => { const p = await c.newPage(); await p.goto("https://maplefm.gg/map.html#train", { waitUntil: "load" }); await p.waitForFunction(() => window.fmFillBuild && window.__CDATA && document.getElementById("v-train").children.length > 0, null, { timeout: 60000 }); await wait(1500); return p; };
const level = (p, str) => p.evaluate((s) => window.fmFillBuild({ str: s, updated: Date.now() }), str), str = (p) => p.evaluate(() => (JSON.parse(localStorage.getItem("fm-build") || "{}")).str), strThere = async (rig, who) => ((await (await rig.call("/me/build", who || "member")).json()).build || {}).str;

const CASES = {
  async marks(c) {
    const rig = await makeRig({}), st = { who: "member" }; await link(c[0], rig, st); const p = await quests(c[0]);
    for (const q of Q) await done(p, q); await wait(1500);
    ok("marks", "four quests marked quickly: all four on the account", same(await there(rig), Q), await there(rig));
  },
  async unmark(c) {
    const rig = await makeRig({}), a = { who: "member" }, z = { who: "member" }; await link(c[0], rig, a); await link(c[1], rig, z);
    const p = await quests(c[0]); await done(p, Q[0]); await done(p, Q[1]); await wait(1200); const q = await quests(c[1]); await done(q, Q[2]); await wait(1200);
    await p.reload(); await wait(1500); await done(p, Q[0]); await wait(1200); await q.reload(); await wait(2000);
    later("unmark", "a mark taken off on one device doesn't come back from another", same(await there(rig), [Q[1], Q[2]]) && same(await here(q), [Q[1], Q[2]]), { account: await there(rig), other: await here(q) });
  },
  async cleared(c) {
    const rig = await makeRig({}), a = { who: "member" }, z = { who: "member" }; await link(c[0], rig, a); await link(c[1], rig, z);
    const p = await quests(c[0]); await done(p, Q[0]); await done(p, Q[1]); await wait(1200); const q = await quests(c[1]); await wait(800); const had = await here(q);
    await done(p, Q[0]); await done(p, Q[1]); await wait(1200); await q.reload(); await wait(2000);
    later("cleared", "every mark taken off on one device: they don't come back from another", had.length === 2 && !(await there(rig)).length && !(await here(q)).length, { before: had, account: await there(rig), other: await here(q) });
  },
  // the server was away for a while and answers for another account than the log names: what was marked meanwhile is asked about
  async againother() {
    for (const mark2 of [false, true]) {
      const [x, rig] = await sameClock(), st = { sign: "cookie", who: "member" }, n = mark2 ? ", who marks one too" : ""; await link(x, rig, st); let p = await quests(x); await done(p, Q[1]); await wait(1200); await p.close(); st.mode = "off"; p = await quests(x); await done(p, Q[0]); await wait(300);
      st.who = "club"; await st.landed; await wait(500); if (mark2) await done(p, Q[2]); st.mode = ""; await wait(18000); const club = await there(rig, "club"), q = await asks(p);
      ok("againother", "another account answers" + n + ": nothing of the first player's goes to it", !club.includes(Q[0]) && !club.includes(Q[1]), club); ok("againother", "the player is asked about it" + n, new RegExp(Q[0]).test(q) && (!mark2 || new RegExp(Q[2]).test(q)), q);
      await p.close(); st.who = "member"; await st.landed; p = await quests(x); await wait(2500); const m = await there(rig); ok("againother", "the first player has theirs, or is asked" + n, m.includes(Q[1]) && (m.includes(Q[0]) || new RegExp(Q[0]).test(await asks(p))) && !m.includes(Q[2]), [m, await asks(p)]); await x.close();
    }
    // a browser that keeps the token knows who opened the page: theirs, and nothing to ask
    const [x, rig] = await sameClock(), st = { who: "member" }; await link(x, rig, st); let p = await quests(x); await wait(1000); await done(p, Q[1]); for (let k = 0; k < 40 && !(await there(rig)).length; k++) await wait(250); await p.close(); st.who = "club"; await st.landed; st.mode = "off"; p = await quests(x); await done(p, Q[0]); await wait(300); st.mode = ""; await wait(18000);
    ok("againother", "opened by the second player, with a token: theirs, nothing asked", same(await there(rig, "club"), [Q[0]]) && same(await there(rig), [Q[1]]) && !(await asks(p)), [await there(rig, "club"), await there(rig), await asks(p)]); await x.close();
  },
  // opened while the server doesn't answer, and marked then: it is asked again and sent without anyone touching the page
  async again(c) {
    const rig = await makeRig({}), st = { who: "member" }; await link(c[0], rig, st); const p = await c[0].newPage(); await p.clock.install(); let asked = 0; p.on("request", (r) => { if (/\/me\/quests/.test(r.url()) && r.method() === "GET") asked++; });
    const pass = async (s) => { for (let k = 0; k < s; k += 5) { await p.clock.fastForward(5000); await wait(40); } await wait(400); }, open = async () => { await p.goto("https://maplefm.gg/quests.html", { waitUntil: "load" }); await p.waitForFunction(() => document.querySelector('[id^="q-100"]'), null, { timeout: 30000 }); await wait(500); };
    await open(); await done(p, Q[1]); await wait(1000); st.mode = "off"; await open(); await p.evaluate(() => { window.__same = 1; }); await done(p, Q[0]); await wait(300); asked = 0; await pass(180); const n = asked;
    ok("again", "marked in an outage: the page goes on asking, a few times and not in a rush", n >= 2 && n <= 8, n); await done(p, Q[2]); await done(p, Q[2]); st.mode = ""; await pass(330); await wait(800);
    ok("again", "the server is back: the mark is sent by itself, no reload", same(await there(rig), [Q[1], Q[0]]) && (await p.evaluate(() => window.__same)) === 1 && /^Synced/.test(await p.innerText("#acct")), [await there(rig), await p.innerText("#acct")]);
  },
  async failed(c) {
    const rig = await makeRig({}), st = { who: "member" }; await link(c[0], rig, st); const p = await quests(c[0]); st.mode = "500"; await done(p, Q[0]); await wait(1200);
    const says = await p.innerText("#acct"); ok("failed", "the server failed the save: the page doesn't say it is on the account", !/^Synced/.test(says), says);
    // on a phone this line used to be hidden, so a failed save showed nothing at all (Dec 22 2026)
    await p.setViewportSize({ width: 390, height: 844 }); const bar = await p.evaluate(() => { const e = document.getElementById("savebar"), r = e.getBoundingClientRect(); return [e.textContent, r.height > 20 && r.top >= 0 && r.bottom <= innerHeight]; });
    ok("failed", "on a phone too: said where it can be seen, with Try again", /^Not saved to your account yet.*kept in this browser.*Try again$/.test(bar[0]) && bar[1], bar);
    st.mode = "off"; await p.reload(); await p.waitForSelector("#savebar:not([hidden])", { timeout: 9000 }).catch(() => {}); ok("failed", "the same after a refresh while the account can't be reached", /^Not saved to your account yet/.test(await p.textContent("#savebar")), await p.textContent("#savebar"));
    st.mode = "500"; await p.click("#savebar button").catch(() => {}); await wait(2500); ok("failed", "Try again while saving still fails: it doesn't say saved", /^Still not saved/.test(await p.textContent("#savebar")), await p.textContent("#savebar"));
    st.mode = ""; await p.click("#savebar button").catch(() => {}); await p.waitForSelector("#savebar.ok", { timeout: 9000 }).catch(() => {}); ok("failed", "Try again once it works: the account has it, and only then does it say saved", same(await there(rig), [Q[0]]) && (await p.textContent("#savebar")) === "Saved to your account", [await there(rig), await p.textContent("#savebar")]); await wait(4500); ok("failed", "and it is sent again by itself", same(await there(rig), [Q[0]]), await there(rig));
    ok("failed", "after which the page says so", /Synced/.test(await p.innerText("#acct")), await p.innerText("#acct"));
  },
  // "we keep trying" is true: the account couldn't be reached as the page opened, and nobody taps anything
  async asksagain(c) {
    const rig = await makeRig({}), a = { who: "member" }, z = { who: "member" }; await link(c[0], rig, a); await link(c[1], rig, z); const p = await quests(c[0]); await done(p, Q[0]); await wait(1200); const o = await quests(c[1]); await done(o, Q[2]); await wait(1200);
    a.mode = "off"; await done(p, Q[1]); await wait(600); await p.reload(); await p.waitForSelector("#savebar:not([hidden])", { timeout: 9000 }).catch(() => {}); const s = await p.textContent("#savebar"); a.mode = ""; await p.waitForSelector("#savebar.ok", { timeout: 20000 }).catch(() => {}); await wait(400);
    ok("asksagain", "saved by itself once the account answers, with what another device marked", /Changes to your quest marks are kept in this browser\. We keep trying\./.test(s) && same(await there(rig), [Q[0], Q[1], Q[2]]) && same(await here(p), [Q[0], Q[1], Q[2]]), [s, await there(rig), await here(p)]);
  },
  // no answer at all; long outages; what a screen reader is given
  async hang(c) {
    const rig = await makeRig({}), st = { who: "member" }; await link(c[0], rig, st); const p = await quests(c[0]), bar = () => p.textContent("#savebar"), until = async (re, ms) => { for (const t = Date.now(); Date.now() - t < ms && !re.test(await bar());) await wait(100); return bar(); };
    ok("hang", "the line for screen readers is there from the start, and empty", await p.evaluate(() => { const e = document.getElementById("savesay"); return e.getAttribute("role") === "alert" && e.textContent === "" && getComputedStyle(e).display !== "none"; }));
    st.mode = "hang"; await done(p, Q[0]); await p.fill("#lv", "31"); await p.dispatchEvent("#lv", "change"); let s = await until(/Not saved/, 15000); ok("hang", "no answer at all: said, with what waits", /^Not saved to your account yet.*quest marks and level are kept/.test(s), s); await wait(200); ok("hang", "and spoken", /^Not saved to your account yet\. Changes to your quest marks and level/.test(await p.textContent("#savesay")), await p.textContent("#savesay"));
    st.mode = ""; await p.click("#savebar button"); s = await until(/^Saved/, 9000); ok("hang", "Try again doesn't wait for the one that hangs: saved once it answers", s === "Saved to your account" && same(await there(rig), [Q[0]]), [s, await there(rig)]);
    st.mode = "500"; await done(p, Q[1]); await until(/Not saved/, 9000); await p.evaluate(() => localStorage.setItem("fm-qwait-at", String(Date.now() - 864e5 * 4))); st.mode = "off"; await p.reload(); s = await until(/since/, 15000); ok("hang", "days later: since when", /Waiting since \w+ \d+\./.test(s), s);
    st.mode = "hang"; const t = Date.now(); await p.reload(); await p.waitForFunction(() => document.querySelector('[id^="q-100"]'), null, { timeout: 30000 }).catch(() => {}); s = await until(/Not saved/, 9000); ok("hang", "opened while the account doesn't answer: the quests still come, and the warning", (await p.locator('[id^="q-100"]').count()) > 0 && /^Not saved/.test(s) && Date.now() - t < 28000, [s, Date.now() - t]);
    (st.held || []).forEach((f) => f()); st.mode = ""; await p.click("#savebar button"); await until(/^Saved/, 9000); ok("hang", "saved in the end, and the time is forgotten", same(await there(rig), [Q[0], Q[1]]) && await p.evaluate(() => localStorage.getItem("fm-qwait-at")) === null, await there(rig));
  },
  // a quest that got a new name: a mark under the earlier one moves over, also when the account answers late
  async renamed(c) {
    const rig = await makeRig({}), a = { who: "member" }, z = { who: "member" }; await link(c[0], rig, a); await link(c[1], rig, z);
    const p = await quests(c[0]); await done(p, Q[0]); await wait(1200); const o = await quests(c[1]); await done(o, Q[1]); await wait(1200); await o.close();
    const g = JSON.parse(GUIDE); g.quests[1].n = "Quest New"; g.quests[1].was = [Q[1]];
    for (const x of c) await x.route(/live\/data\/itemguide\.json/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(g) }));
    a.mode = "off"; await p.reload(); await p.waitForFunction(() => document.querySelector('[id^="q-100"]'), null, { timeout: 30000 }); await wait(400); a.mode = ""; for (const t = Date.now(); Date.now() - t < 20000 && !(await here(p)).includes("Quest New");) await wait(200); await wait(1500);
    ok("renamed", "the account answers late: the mark is under the new name, once, here and there", same(await there(rig), [Q[0], "Quest New"]) && same(await here(p), [Q[0], "Quest New"]), [await there(rig), await here(p)]);
    const q = await quests(c[1]); await wait(1200); ok("renamed", "and on the other device", same(await there(rig), [Q[0], "Quest New"]) && same(await here(q), [Q[0], "Quest New"]), [await there(rig), await here(q)]);
  },
  // the new name is no mark of the player's: it never makes a question, and a question shows it
  async renamedasks() {
    const g = JSON.parse(GUIDE); g.quests[1].n = "Quest New"; g.quests[1].was = [Q[1]]; const rename = (x) => x.route(/live\/data\/itemguide\.json/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(g) }));
    { const [x, rig] = await sameClock(), st = { who: "member" }; await link(x, rig, st); let p = await quests(x); await done(p, Q[0]); await done(p, Q[1]); await wait(1200); await p.close();
      await rename(x); st.who = "visitor"; await st.landed; p = await quests(x); await wait(600); const out = await here(p); await p.close(); st.who = "member"; await st.landed; p = await quests(x); await wait(1500);
      ok("renamedasks", "opened signed out: the new name shows, and nobody is asked about it", same(out, [Q[0], "Quest New"]) && !(await asks(p)) && same(await there(rig), [Q[0], "Quest New"]) && same(await here(p), [Q[0], "Quest New"]) && !(await p.evaluate(() => Object.keys(localStorage).some((k) => k.startsWith("fm-qlog-")))), [out, await asks(p), await there(rig), await here(p)]); await x.close(); }
    { const [x, rig] = await sameClock(), st = { who: "member" }; await link(x, rig, st); let p = await quests(x); await done(p, Q[1]); await wait(1200); await p.reload(); await wait(1200); await age(p); await p.close();
      await rename(x); p = await quests(x); await wait(1500); ok("renamedasks", "a log without a name, everything in it on the account under the earlier name: nothing to ask about", !(await asks(p)) && same(await there(rig), ["Quest New"]) && same(await here(p), ["Quest New"]), [await asks(p), await there(rig), await here(p)]); await x.close(); }
    { const [x, rig] = await sameClock(), st = { who: "member", mode: "500" }; await link(x, rig, st); let p = await quests(x); await done(p, Q[1]); await wait(800); await age(p); await p.close();
      st.who = "club"; await st.landed; st.mode = ""; p = await quests(x); await wait(1200); const q0 = await asks(p); await p.close(); await rename(x); p = await quests(x); await wait(1500); const q = await asks(p), t = await there(rig, "club"); ok("renamedasks", "somebody else's, set aside before the quest got its new name: asked under the new one, and nothing is sent", /Quest B/.test(q0) && /^Did you make this quest mark\?.*Quest New/.test(q) && !/Quest B|taken off/.test(q) && !t.length, [q0, q, t]);
      await p.click("#whose button.yes"); await wait(1500); ok("renamedasks", "added when the player says so, once", same(await there(rig, "club"), ["Quest New"]) && same(await here(p), ["Quest New"]) && !(await asks(p)), [await there(rig, "club"), await here(p)]); await x.close(); }
  },
  async offline(c) {
    const rig = await makeRig({}), st = { who: "member" }; await link(c[0], rig, st); const p = await quests(c[0]); await done(p, Q[0]); await done(p, Q[1]); await wait(1200);
    st.mode = "off"; await done(p, Q[0]); await done(p, Q[2]); await wait(500); await p.close(); st.mode = ""; const q = await quests(c[0]); await wait(1200);
    ok("offline", "one marked and one taken off with no connection, page closed: both reach the account next time", same(await there(rig), [Q[1], Q[2]]) && same(await here(q), [Q[1], Q[2]]), { account: await there(rig), browser: await here(q) });
  },
  async tabs(c) {
    const rig = await makeRig({}), st = { who: "visitor" }; await link(c[0], rig, st); const p = await quests(c[0]), q = await quests(c[0]); await done(p, Q[0]); await wait(300); await done(q, Q[1]); await wait(500);
    ok("tabs", "a quest marked in each of two tabs, signed out: both kept", same(await here(p), [Q[0], Q[1]]), await here(p));
  },
  async signin(c) {
    const rig = await makeRig({}), st = { who: "visitor" }; await link(c[0], rig, st); const p = await quests(c[0]); await done(p, Q[0]); await p.close(); st.who = "member"; await st.landed; const q = await quests(c[0]); await wait(1200);
    ok("signin", "a quest marked before signing in: asked, and nothing sent yet", /Quest A/.test(await asks(q)) && !(await there(rig)).length, [await asks(q), await there(rig)]);
    await q.click("#whose .yes"); await wait(1200); ok("signin", "Add to my account: it is there", same(await there(rig), [Q[0]]) && !(await asks(q)), [await there(rig), await asks(q)]);
    st.who = "club"; await st.landed; await q.close(); const s = await quests(c[0]); await wait(1200);
    ok("signin", "someone else signs in on the same browser: their account doesn't get it", !(await there(rig, "club")).length && !(await here(s)).length, { account: await there(rig, "club"), browser: await here(s) });
    await s.close(); st.who = "member"; await st.landed; const t = await quests(c[0]); ok("signin", "and the first person still has theirs", same(await here(t), [Q[0]]), await here(t));
  },
  // signing out can't drop a mark or a build that isn't in the account yet: it waits in this browser
  async signout(c) {
    const rig = await makeRig({}), st = { who: "member" }; await link(c[0], rig, st); let p = await quests(c[0]); await done(p, Q[0]); await wait(1200); st.mode = "off"; await done(p, Q[1]); await wait(400); st.mode = ""; st.who = "visitor"; await st.landed; await p.reload(); await wait(1800);
    ok("signout", "signed out with a mark unsent: it is still in this browser, and the account hasn't got it", same(await here(p), [Q[0], Q[1]]) && same(await there(rig), [Q[0]]), [await here(p), await there(rig)]);
    await p.close(); st.who = "member"; await st.landed; p = await quests(c[0]); await wait(1200); ok("signout", "signed in again: it reaches the account", same(await there(rig), [Q[0], Q[1]]) && same(await here(p), [Q[0], Q[1]]), [await there(rig), await here(p)]);
    st.mode = "off"; await done(p, Q[2]); await wait(400); st.mode = ""; await p.close(); st.who = "club"; await st.landed; p = await quests(c[0]); await wait(1200); ok("signout", "someone else signs in here instead: they don't get it", !(await there(rig, "club")).length, await there(rig, "club"));
    await p.close(); st.who = "member"; await st.landed; p = await quests(c[0]); await wait(1200); ok("signout", "and the first player's mark still reaches their own account", same(await there(rig), Q.slice(0, 3)), await there(rig)); await p.close();
  },
  async fullswitch(c) {
    const rig = await makeRig({}), a = { who: "member" }; await link(c[0], rig, a); const p = await quests(c[0]); await done(p, Q[0]); await wait(1200); a.mode = "off"; await done(p, Q[1]); await wait(400);
    await fill(p);
    a.mode = ""; a.who = "kofi"; await a.landed; await p.reload(); await wait(2000); await done(p, Q[2]); await wait(1200); const other = await there(rig, "kofi");
    a.who = "member"; await a.landed; await p.reload(); await wait(2500);
    ok("fullswitch", "a full browser, someone else signs in and marks a quest: it goes to their account only", same(other, [Q[2]]), other);
    ok("fullswitch", "the first person signs in again: the mark that was never saved reaches their account", same(await there(rig), [Q[0], Q[1]]) && same(await there(rig, "kofi"), [Q[2]]), { first: await there(rig), other: await there(rig, "kofi") });
  },
  // A log kept by an older version of the page, which didn't write down whose it is. It goes to no account by itself, however
  // well its times fit: the player is asked, and nothing is sent before they say so.
  async oldlog() {
    for (const [nome, plain, theirs] of [[0, 1, 0], [0, 0, 0], [1, 1, 1], [1, 0, 1], [0, 1, 1]]) {
      const [x, rig] = await sameClock(), t = [plain ? "marks at the account's own times" : "marks at this device's times", nome && "the server can't say who this is", theirs && "they have a log of their own"].filter(Boolean).map((y) => ", " + y).join(""), st = { who: "member" }; await link(x, rig, st);
      let p = await quests(x); await done(p, Q[0]); await wait(1200); if (plain) { await p.reload(); await wait(1500); } st.mode = "off"; await done(p, Q[1]); await wait(400); st.mode = ""; await age(p); await p.close();
      const own = theirs ? [Q[3]] : []; if (theirs) { await wait(1100); await setMarks(rig, { [Q[3]]: "done" }, "kofi"); }
      st.who = "kofi"; await st.landed; st.nome = nome; p = await quests(x); await wait(2000); ok("oldlog", "someone else signs in" + t + ": nothing of the first player's goes to them or shows as theirs", same(await there(rig, "kofi"), own) && same(await here(p), own), [await there(rig, "kofi"), await here(p)]);
      const q = await asks(p); ok("oldlog", "they are asked" + t, q.includes("Quest B") && !q.includes("Quest D"), q);
      await done(p, Q[2]); await wait(1200); await p.click("#whose button:not(.yes)"); await wait(200); const gone = await asks(p); await p.reload(); await wait(2000); ok("oldlog", "Not mine" + t + ": not added, and they aren't asked again", /^Not added/.test(gone) && (nome || !(await asks(p))) && same(await there(rig, "kofi"), [...own, Q[2]]), [gone, await asks(p), await there(rig, "kofi")]); await p.close();
      st.who = "member"; await st.landed; st.nome = 0; p = await quests(x); await wait(2000);
      { const w = await asks(p); ok("oldlog", "the first player again" + t + ": asked, and nothing sent yet", w.includes("Quest B") && same(await there(rig), [Q[0]]), [w, await there(rig)]); while (await asks(p)) { if ((await asks(p)).includes("Quest B")) await p.click("#whose .yes"); else break; await wait(1200); } }
      ok("oldlog", "the first player again" + t + ", after Add to my account: the mark that was waiting reaches their account", (await there(rig)).includes(Q[1]) && (await here(p)).includes(Q[1]) && !(await there(rig)).includes(Q[3]), [await there(rig), await here(p)]);
      ok("oldlog", "and the second player's account is as they left it" + t, same(await there(rig, "kofi"), [...own, Q[2]]), await there(rig, "kofi")); await x.close();
    }
  },
  // the same in a browser with no room left: nothing can be set aside, so the log stays where it is, whoever signs in
  async fulllog() {
    const [x, rig] = await sameClock(), st = { who: "member" }; await link(x, rig, st); let p = await quests(x); await done(p, Q[0]); await wait(1200); await p.reload(); await wait(1500); st.mode = "off"; await done(p, Q[1]); await wait(400); st.mode = ""; await age(p); await fill(p);
    st.who = "kofi"; await st.landed; await p.reload(); await wait(2000); const q = await asks(p); await done(p, Q[2]); await wait(1200); ok("fulllog", "a full browser, a log that names nobody, someone else signs in: asked, and only their own mark goes to them", /Quest B/.test(q) && same(await there(rig, "kofi"), [Q[2]]), [q, await there(rig, "kofi")]);
    await p.click("#whose button:not(.yes)"); await wait(300); await p.reload(); await wait(1500); ok("fulllog", "Not mine, and opened again: still not theirs", same(await there(rig, "kofi"), [Q[2]]) && same(await here(p), [Q[0], Q[1]]), [await there(rig, "kofi"), await here(p)]);
    st.who = "member"; await st.landed; await p.reload(); await wait(2500); const w = await asks(p), t0 = await there(rig); await p.click("#whose .yes"); await wait(1500); ok("fulllog", "the first player again: asked, nothing sent yet", /Quest B/.test(w) && same(t0, [Q[0]]), [w, t0]);
    ok("fulllog", "Add to my account: the mark that was waiting reaches their account, and only theirs", same(await there(rig), [Q[0], Q[1]]) && same(await there(rig, "kofi"), [Q[2]]), [await there(rig), await there(rig, "kofi")]); await x.close();
  },
  // the same for a player who is alone on their browser: asked about what waits, and only that
  async oldalone() {
    const off = { [Q[0]]: null, [Q[1]]: null };
    for (const [what, plain, elsewhere, quiet] of [["nothing changed elsewhere, marks at the account's times", 1, null, 0], ["nothing changed elsewhere, marks at this device's times", 0, null, 0], ["everything taken off on another device", 1, off, 0], ["one marked again on another device", 1, { [Q[0]]: "done" }, 0]]) {
      const [x, rig] = await sameClock(), st = { who: "member" }; await link(x, rig, st); let p = await quests(x); await done(p, Q[0]); await done(p, Q[1]); await wait(1200); if (plain) { await p.reload(); await wait(1500); }
      await wait(1100); if (elsewhere) await setMarks(rig, elsewhere); st.mode = "off"; await done(p, Q[3]); await wait(400); st.mode = ""; await age(p); await p.close(); p = await quests(x); await wait(1800);
      const q = await asks(p); ok("oldalone", what + (quiet ? ": they aren't asked" : ": they are asked, about what waits only, and nothing is sent yet"), quiet ? !q : /Did you make this quest mark\?/.test(q) && q.includes("Quest D") && !(await there(rig)).includes(Q[3]), [q, await there(rig)]);
      if (!quiet) { await p.click("#whose .yes"); await wait(1500); } const want = elsewhere === off ? [Q[3]] : [Q[0], Q[1], Q[3]]; ok("oldalone", what + ": it reaches their account and is on the page", same(await there(rig), want) && same(await here(p), want), [await there(rig), await here(p)]);
      await p.reload(); await wait(1800); ok("oldalone", what + ": and stays, and nothing is asked", same(await there(rig), want) && same(await here(p), want) && !(await asks(p)), [await there(rig), await here(p), await asks(p)]); await x.close();
    }
  },
  // marks made while nobody is signed in go to nobody by themselves, in a browser of one's own too: the player is asked
  async guest() {
    const [x, rig] = await sameClock(), st = { who: "visitor" }; await link(x, rig, st); let p = await quests(x); await done(p, Q[0]); await p.reload(); await wait(800); await done(p, Q[1]); await p.close();
    st.who = "kofi"; await st.landed; p = await quests(x); await wait(1500); ok("guest", "marked signed out on two visits, and the first to sign in is somebody else: asked, and nothing goes to them", /these 2 quest marks/.test(await asks(p)) && !(await there(rig, "kofi")).length && !(await here(p)).length, [await asks(p), await there(rig, "kofi"), await here(p)]);
    await p.click("#whose button:not(.yes)"); await wait(200); await p.reload(); await wait(1500); ok("guest", "Not mine: not asked again, and still nothing of it on their account", !(await asks(p)) && !(await there(rig, "kofi")).length, [await asks(p), await there(rig, "kofi")]); await p.close();
    st.who = "member"; await st.landed; p = await quests(x); await wait(1500); ok("guest", "the player who made them signs in: asked", /these 2 quest marks/.test(await asks(p)) && !(await there(rig)).length, [await asks(p), await there(rig)]);
    await p.click("#whose .yes"); await wait(1500); ok("guest", "Add to my account: both are there, and nothing is asked", same(await there(rig), [Q[0], Q[1]]) && same(await here(p), [Q[0], Q[1]]) && !(await asks(p)), [await there(rig), await here(p), await asks(p)]); await p.close();
    st.who = "visitor"; await st.landed; p = await quests(x); await done(p, Q[2]); await p.close(); st.who = "kofi"; await st.landed; p = await quests(x); await wait(1500);
    ok("guest", "marked in an account's log after signing out, then someone else signs in: asked about that mark only, and nothing sent", /Quest C/.test(await asks(p)) && !/Quest [ABD]/.test(await asks(p)) && !(await there(rig, "kofi")).length && !(await here(p)).length, [await asks(p), await there(rig, "kofi")]); await p.close();
    st.who = "member"; await st.landed; p = await quests(x); await wait(1500); ok("guest", "the account's owner again: asked too, their own marks untouched", /Quest C/.test(await asks(p)) && same(await there(rig), [Q[0], Q[1]]) && same(await here(p), [Q[0], Q[1]]), [await asks(p), await there(rig)]);
    await p.click("#whose .yes"); await wait(1500); ok("guest", "and it is theirs once they say so", same(await there(rig), Q.slice(0, 3)) && !(await asks(p)), [await there(rig), await asks(p)]);
    await p.close(); st.who = "visitor"; await st.landed; p = await quests(x); await done(p, Q[0]); await p.close(); st.who = "member"; await st.landed; p = await quests(x); await wait(1500); const w = await asks(p), left = Q.slice(0, 3);
    ok("guest", "a mark taken off signed out: asked, and still on until then", /Quest A \(mark taken off\)/.test(w) && same(await there(rig), left) && same(await here(p), left), [w, await there(rig), await here(p)]); await p.close(); await x.close();
    // the level goes the same way: shown, and never sent by itself
    const [y, r2] = await sameClock(), s2 = { who: "visitor" }; await link(y, r2, s2); p = await quests(y); await p.fill("#lv", "31"); await p.dispatchEvent("#lv", "change"); await wait(300); await p.close(); s2.who = "member"; await s2.landed; p = await quests(y); await wait(1500);
    const lv = async () => (await (await r2.call("/me/quests", "member")).json()).level || 0, box = () => p.inputValue("#lv"); ok("guest", "a level typed signed out: still in the box after signing in, and not sent", (await box()) === "31" && !(await lv()), [await box(), await lv()]);
    await p.fill("#lv", "32"); await p.dispatchEvent("#lv", "change"); await wait(1200); ok("guest", "typed again signed in: it is on the account", (await lv()) === 32, await lv()); await y.close();
  },
  // two accounts with the same quest marked at the very same second: the times say nothing about whose log it is
  async sametime() {
    for (const full of [0, 1]) {
      const [x, rig] = await sameClock(), st = { who: "member" }, t = full ? ", in a full browser" : ""; await link(x, rig, st); const D = Date.now, at = Math.ceil(D() / 1000 + 1) * 1000; Date.now = () => at;
      try { await setMarks(rig, { [Q[0]]: "done" }); await setMarks(rig, { [Q[0]]: "done" }, "kofi"); } finally { Date.now = D; }
      const T = async (w) => (await (await rig.call("/me/quests", w)).json()).done[Q[0]]; ok("sametime", "the two accounts have it at the same second" + t, (await T("member")) === (await T("kofi")) && (await T("member")) > 0, [await T("member"), await T("kofi")]);
      let p = await quests(x); await wait(600); st.mode = "off"; await done(p, Q[1]); await wait(400); st.mode = ""; await age(p); if (full) await fill(p); await p.close();
      st.who = "kofi"; await st.landed; p = await quests(x); await wait(1500); ok("sametime", "the other player signs in" + t + ": asked, and the first player's waiting mark doesn't go to them", /Quest B/.test(await asks(p)) && same(await there(rig, "kofi"), [Q[0]]) && same(await here(p), full ? [Q[0], Q[1]] : [Q[0]]), [await asks(p), await there(rig, "kofi"), await here(p)]); await p.close();
      st.who = "member"; await st.landed; p = await quests(x); await wait(1500); const w = await asks(p); await p.click("#whose .yes"); await wait(1500); ok("sametime", "the first player" + t + ": asked, and it reaches their account when they say so", /Quest B/.test(w) && same(await there(rig), [Q[0], Q[1]]) && same(await there(rig, "kofi"), [Q[0]]), [w, await there(rig), await there(rig, "kofi")]); await x.close();
    }
  },
  // the account answers late: what is marked before it does belongs to whoever is at the page now, not to the last player here
  async lateanswer() {
    for (const full of [0, 1]) {
      const [x, rig] = await sameClock(), st = { who: "member" }, t = full ? ", in a full browser" : ""; await link(x, rig, st); let p = await quests(x); await done(p, Q[0]); await wait(1200); st.mode = "off"; await done(p, Q[1]); await p.fill("#lv", "40"); await p.dispatchEvent("#lv", "change"); await wait(400); st.mode = "";
      const free = async () => { for (const r of st.held || []) r(); st.held = []; st.late = 0; await wait(2500); }, slow = async () => { st.late = 1; const q = await x.newPage(); q.goto("https://maplefm.gg/quests.html").catch(() => {}); await q.waitForFunction(() => document.getElementById("lv"), null, { timeout: 30000 }); return q; };
      await p.close(); st.who = "kofi"; await st.landed; p = await slow(); if (full) { await p.evaluate(() => localStorage.setItem("room", "x".repeat(400))); await fill(p); await p.evaluate(() => localStorage.removeItem("room")); }
      await p.fill("#lv", "22"); await p.dispatchEvent("#lv", "change"); await free(); const L = async (w) => (await (await rig.call("/me/quests", w)).json()).level || 0;
      ok("lateanswer", "someone else opens the page, sets a level before the account answers" + t + ": it is theirs", (await L("kofi")) === 22 && !(await there(rig, "kofi")).length, [await L("kofi"), await there(rig, "kofi")]); await p.close();
      st.who = "member"; await st.landed; p = await x.newPage(); await p.goto("https://maplefm.gg/quests.html"); await wait(3500); ok("lateanswer", "the first player again" + t + ": their own waiting mark and level, untouched, reach their account", same(await there(rig), [Q[0], Q[1]]) && (await L("member")) === 40 && !(await asks(p)), [await there(rig), await L("member"), await asks(p)]); await x.close();
    }
  },
  // marked while the account couldn't be reached, page closed: nobody can say who that was
  async outage() {
    const [x, rig] = await sameClock(), st = { sign: "cookie", who: "member" }; await link(x, rig, st); let p = await quests(x); await done(p, Q[0]); await wait(1200); st.mode = "off"; await done(p, Q[1]); await wait(300); await p.close();
    p = await quests(x); await done(p, Q[1]); await done(p, Q[2]); await wait(300); st.mode = ""; await p.close(); st.who = "kofi"; await st.landed; p = await quests(x); await wait(1500);
    const q0 = await asks(p); ok("outage", "someone else signs in: asked, and nothing sent", /Quest C/.test(q0) && !(await there(rig, "kofi")).length, [q0, await there(rig, "kofi")]); await p.click("#whose .yes"); await wait(1200); ok("outage", "theirs once they say so", (await there(rig, "kofi")).includes(Q[2]), await there(rig, "kofi")); await p.close();
    st.who = "member"; await st.landed; p = await quests(x); await wait(1800); ok("outage", "the first player: the mark they made signed in, which waited all along, reaches their account, and nothing of the other's", same(await there(rig), [Q[0], Q[1]]), await there(rig)); await p.close();
    // the same page still open when the account answers again: whose it is, is known then
    st.mode = "off"; p = await quests(x); await done(p, Q[3]); await wait(300); st.mode = ""; await p.evaluate(() => window.dispatchEvent(new Event("online"))); await wait(2500); ok("outage", "still open when the account answers: sent, and nothing asked", same(await there(rig), [Q[0], Q[1], Q[3]]) && !(await asks(p)), [await there(rig), await asks(p)]);
    // the same, by somebody else, under a quest the first player had a change waiting for
    st.mode = "off"; await done(p, Q[0]); await wait(300); await p.close(); st.who = "club"; await st.landed; p = await quests(x); await done(p, Q[0]); await done(p, Q[2]); await wait(300); st.mode = ""; await p.evaluate(() => window.dispatchEvent(new Event("online"))); await wait(2500);
    const q1 = await asks(p); ok("outage", "someone else marks quests before the account answers: asked, this browser can't tell who opened the page", /Quest A/.test(q1) && /Quest C/.test(q1) && !(await there(rig, "club")).length, [q1, await there(rig, "club")]); await p.click("#whose .yes"); await wait(1500);
    ok("outage", "theirs once they say so", same(await there(rig, "club"), [Q[0], Q[2]]) && same(await here(p), [Q[0], Q[2]]), [await there(rig, "club"), await here(p)]); await p.close(); st.who = "member"; await st.landed; p = await quests(x); await wait(2000);
    ok("outage", "and the first player's own change to the same quest still reaches their account", same(await there(rig), [Q[1], Q[3]]) && same(await here(p), [Q[1], Q[3]]), [await there(rig), await here(p)]); await x.close();
  },
  // two tabs, one of them opened signed out: what is marked there isn't sent by the other one, which still counts as signed in
  async twotabs() {
    const [x, rig] = await sameClock(), st = { who: "member" }; await link(x, rig, st); const p = await quests(x); await done(p, Q[0]); await wait(1200);
    st.who = "visitor"; await st.landed; const q = await quests(x); await done(q, Q[1]); await q.fill("#lv", "1"); await q.dispatchEvent("#lv", "change"); await wait(400); st.who = "member"; await st.landed; await done(p, Q[2]); await wait(1500); const L = (await (await rig.call("/me/quests", "member")).json()).level || 0;
    ok("twotabs", "the signed-in tab sends its own mark only", same(await there(rig), [Q[0], Q[2]]) && !L, [await there(rig), L]); await p.close(); await q.close();
    const r = await quests(x); await wait(1500); ok("twotabs", "opened again: asked about the other one", /Quest B/.test(await asks(r)) && !/Quest C/.test(await asks(r)) && same(await there(rig), [Q[0], Q[2]]), [await asks(r), await there(rig)]); await r.close();
    let m = await build(x); await level(m, 44); await wait(1300); st.who = "visitor"; await st.landed; const n = await build(x); await level(n, 77); await wait(400); st.who = "member"; await st.landed; await level(m, 55); await wait(1500); await m.close(); await n.close(); m = await build(x); await wait(1200);
    ok("twotabs", "the same for builds: the signed-in tab's is on the account, the other is kept and asked about", (await strThere(rig)) === 55 && (await str(m)) === 55 && /STR 77/.test(await asks(m, ".whose")), [await strThere(rig), await str(m), await asks(m, ".whose")]); await x.close();
  },
  // one kept log that can't be read doesn't hide the others, and isn't thrown away
  async damaged() {
    const [x, rig] = await sameClock(), st = { who: "visitor" }; await link(x, rig, st); let p = await quests(x); await done(p, Q[0]); await p.evaluate(() => { localStorage.setItem("fm-qlog-?1", '{"done":{"Quest C":17'); localStorage.setItem("fm-build-of-?1", '{"fm-bu'); }); await p.close(); st.who = "member"; await st.landed; p = await quests(x); await wait(1500);
    ok("damaged", "asked about the one that can be read, the other stays where it is", /Quest A/.test(await asks(p)) && (await p.evaluate(() => localStorage.getItem("fm-qlog-?1"))) === '{"done":{"Quest C":17', await asks(p)); await p.close(); st.who = "visitor"; await st.landed; p = await build(x); await level(p, 33); await wait(300); await p.close(); st.who = "member"; await st.landed; p = await build(x);
    ok("damaged", "the same for builds", /STR 33/.test(await asks(p, ".whose")) && (await p.evaluate(() => localStorage.getItem("fm-build-of-?1"))) === '{"fm-bu', await asks(p, ".whose")); await x.close();
  },
  async oldbuild() {
    const old = (p) => p.evaluate(() => localStorage.removeItem("fm-build-acct")), post = (rig, w, n) => rig.call("/me/build", w, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ job: "Assassin", str: n }) });
    for (const nome of [0, 1]) for (const has of [0, 1]) {
      const [x, rig] = await sameClock(), t = (has ? " who has a build" : "") + (nome ? ", and the server can't say who this is" : ""), st = { who: "member" }; if (has) await post(rig, "kofi", 11);
      const theirs = has ? 11 : undefined; await link(x, rig, st); await wait(1100); let p = await build(x); await level(p, 44); await wait(1300); st.mode = "off"; await level(p, 66); await wait(400); st.mode = ""; await old(p); await p.close();
      st.who = "kofi"; await st.landed; st.nome = nome; p = await build(x); await wait(1200); const q = await asks(p, ".whose"); await p.reload(); await wait(2000); ok("oldbuild", "someone else" + t + " signs in: asked, and the first player's build doesn't go to them", /Is this your training build\?/.test(q) && /STR 66/.test(q) && (await strThere(rig, "kofi")) === theirs && (await str(p)) === theirs, [q, await strThere(rig, "kofi"), await str(p)]);
      await p.click(".whose button:not(.yes)"); await wait(200); const l = await asks(p, ".whose"); await p.reload(); await wait(1500); ok("oldbuild", "Not mine: not used, and not asked again" + t, /^Not used/.test(l) && (nome || !(await asks(p, ".whose"))) && (await strThere(rig, "kofi")) === theirs, [l, await asks(p, ".whose")]); await p.close();
      st.who = "member"; await st.landed; st.nome = 0; p = await build(x); await wait(1500); const w = await asks(p, ".whose"), t0 = await strThere(rig); await p.click(".whose .yes"); await wait(1500); ok("oldbuild", "the first player again, after someone" + t + ": asked, nothing sent yet", /STR 66/.test(w) && t0 === 44, [w, t0]);
      ok("oldbuild", "Use this build" + t + ": their waiting change reaches their account", (await strThere(rig)) === 66 && (await str(p)) === 66 && (await strThere(rig, "kofi")) === theirs, [await strThere(rig), await str(p), await strThere(rig, "kofi")]); await p.close(); await x.close();
    }
    // a player who is alone here, with a build saved on another device in between
    let [x, rig] = await sameClock(), st = { who: "member" }; await link(x, rig, st); let p = await build(x); await level(p, 44); await wait(1300); await post(rig, "member", 55); await wait(1100);
    st.mode = "off"; await level(p, 66); await wait(400); st.mode = ""; await old(p); await p.close(); p = await build(x); await wait(1500);
    ok("oldbuild", "alone on their browser, a build saved elsewhere in between: asked, with the account's build in use until then", /STR 66/.test(await asks(p, ".whose")) && (await strThere(rig)) === 55 && (await str(p)) === 55, [await asks(p, ".whose"), await strThere(rig), await str(p)]);
    await p.click(".whose .yes"); await wait(1500); ok("oldbuild", "Use this build: it reaches their account, and nothing is asked", (await strThere(rig)) === 66 && (await str(p)) === 66 && !(await asks(p, ".whose")), [await strThere(rig), await str(p), await asks(p, ".whose")]); await x.close();
    // made signed out: to nobody by itself, whoever signs in first
    [x, rig] = await sameClock(); st = { who: "visitor" }; await link(x, rig, st); p = await build(x); await level(p, 33); await wait(400); await p.close(); st.who = "kofi"; await st.landed; p = await build(x); await wait(1200); ok("oldbuild", "made signed out, and somebody else is the first to sign in: asked, and it doesn't go to them", /STR 33/.test(await asks(p, ".whose")) && (await strThere(rig, "kofi")) === undefined && (await str(p)) === undefined, [await asks(p, ".whose"), await strThere(rig, "kofi"), await str(p)]); await p.close();
    st.who = "member"; await st.landed; p = await build(x); await wait(1200); await p.click(".whose .yes"); await wait(1500); ok("oldbuild", "the player who made it says so: on their account", (await strThere(rig)) === 33 && !(await asks(p, ".whose")), [await strThere(rig), await asks(p, ".whose")]); await wait(1100); st.mode = "off"; await level(p, 44); await wait(300); st.mode = ""; await p.close();
    st.who = "visitor"; await st.landed; p = await build(x); await level(p, 77); await wait(400); await p.close(); st.who = "kofi"; await st.landed; p = await build(x); await wait(1500); const a = await asks(p, ".whose"), k = await strThere(rig, "kofi"); await p.close(); st.who = "member"; await st.landed; p = await build(x); await wait(1500);
    ok("oldbuild", "changed signed out over a change that waited: the one that waited reaches its account, the other is asked about and goes to neither", /STR 77/.test(a) && k === undefined && /STR 77/.test(await asks(p, ".whose")) && (await strThere(rig)) === 44 && (await str(p)) === 44, [a, k, await asks(p, ".whose"), await strThere(rig), await str(p)]); await p.close();
    // the account answers late: the change made before it does is of whoever is at the page now
    await wait(1100); p = await build(x); st.mode = "off"; await level(p, 55); await wait(300); st.mode = ""; await p.close(); st.who = "club"; await st.landed; st.late = 1; p = await build(x); await level(p, 88); for (const f of st.held || []) f(); st.held = []; st.late = 0; await wait(2500); const c = await strThere(rig, "club"); await p.close(); st.who = "member"; await st.landed; p = await build(x); await wait(2000);
    ok("oldbuild", "someone else changes it before the account answers: it is theirs, and the first player's waiting change still reaches its own account", c === 88 && (await strThere(rig)) === 55 && (await str(p)) === 55, [c, await strThere(rig), await str(p)]); await x.close();
    // two accounts with a build saved at the very same second
    [x, rig] = await sameClock(); st = { who: "member" }; await link(x, rig, st); const D = Date.now, at = Math.ceil(D() / 1000 + 1) * 1000; Date.now = () => at; try { await post(rig, "member", 21); await post(rig, "kofi", 22); } finally { Date.now = D; }
    p = await build(x); await wait(1500); const mine = await str(p); st.mode = "off"; await level(p, 66); await wait(300); st.mode = ""; await old(p); await p.close(); st.who = "kofi"; await st.landed; p = await build(x); await wait(1500); ok("oldbuild", "saved at the same second on two accounts: the other player is asked, and keeps their own", mine === 21 && /STR 66/.test(await asks(p, ".whose")) && (await strThere(rig, "kofi")) === 22 && (await str(p)) === 22, [mine, await asks(p, ".whose"), await strThere(rig, "kofi"), await str(p)]); await x.close();
  },
  async buildsignout(c) {
    const rig = await makeRig({}), st = { who: "member" }; await link(c[0], rig, st); let p = await build(c[0]); await level(p, 44); await wait(1500); st.mode = "off"; await level(p, 66); await wait(500); await p.close(); st.mode = ""; st.who = "visitor"; await st.landed; p = await build(c[0]);
    ok("buildsignout", "signed out with a build unsent: it is still in this browser", (await str(p)) === 66, await str(p)); await p.close(); st.who = "member"; await st.landed; p = await build(c[0]); await wait(1200);
    ok("buildsignout", "signed in again: it is still here, never replaced by the older one", (await str(p)) === 66, await str(p)); ok("buildsignout", "and it reaches the account", (await strThere(rig)) === 66, await strThere(rig));
    await wait(1100); st.mode = "off"; await level(p, 77); await wait(500); await p.close(); st.mode = ""; st.who = "club"; await st.landed; p = await build(c[0]); await wait(1200); ok("buildsignout", "someone else signs in here instead: they don't get it", (await strThere(rig, "club")) === undefined, await strThere(rig, "club"));
    await p.close(); st.who = "member"; await st.landed; p = await build(c[0]); await wait(1200); ok("buildsignout", "and the first player's build reaches their own account", (await strThere(rig)) === 77 && (await str(p)) === 77, [await strThere(rig), await str(p)]);
  },
  async build(c) {
    const rig = await makeRig({}), a = { who: "member" }, z = { who: "member" }; await link(c[0], rig, a); await link(c[1], rig, z);
    const p = await build(c[0]); await level(p, 44); await wait(800); const q = await build(c[1]); ok("build", "a second device shows the account's build", (await str(q)) === 44, await str(q));
    await wait(1100); await level(q, 55); await wait(800); await p.reload(); await wait(3500);
    ok("build", "the first device, reopened, shows the newer build from the second", (await str(p)) === 55 && (await strThere(rig)) === 55, { browser: await str(p), account: await strThere(rig) });
  },
  async buildclock(c) {
    const rig = await makeRig({}), a = { who: "member" }, z = { who: "member" }; await link(c[0], rig, a); await link(c[1], rig, z);
    await c[0].addInitScript(() => { const D = Date, off = 36e5; window.Date = class extends D { constructor(...x) { if (x.length) super(...x); else super(D.now() - off); } static now() { return D.now() - off; } }; });   // an hour slow
    const p = await build(c[0]); await level(p, 44); await wait(1200); const q = await build(c[1]); await level(q, 55); await wait(1500);
    a.mode = "off"; await level(p, 66); await wait(500); await p.close(); a.mode = ""; const r = await build(c[0]); await wait(1200);
    later("buildclock", "a device whose clock is an hour slow made the last change, unsent: it isn't dropped for the older build", (await strThere(rig)) === 66 && (await str(r)) === 66, { account: await strThere(rig), browser: await str(r) });
  },
  async buildoffline(c) {
    const rig = await makeRig({}), a = { who: "member" }; await link(c[0], rig, a); const p = await build(c[0]); await level(p, 44); await wait(1500); a.mode = "off"; await level(p, 66); await wait(500); const said = await p.evaluate(() => (document.getElementById("bsave") || {}).textContent || "");
    ok("buildoffline", "a save that didn't reach the account isn't called saved there", !/account/.test(said), said); await p.close(); a.mode = ""; const q = await build(c[0]); await wait(800);
    ok("buildoffline", "and it reaches the account the next time", (await strThere(rig)) === 66 && (await str(q)) === 66, { account: await strThere(rig), browser: await str(q) });
    await q.close(); a.who = "club"; await a.landed; const s = await build(c[0]); await wait(800); ok("buildoffline", "someone else signs in on the same browser: their account doesn't get it", (await strThere(rig, "club")) === undefined, await strThere(rig, "club"));
  },
  // The account's newer build can be this browser's own earlier save, whose answer never came or that got there late: the
  // change made after it counts. A change that waited here while another device saved is asked about, not dropped
  async buildanswer() {
    for (const how of ["the page is opened again", "someone else signs in in between", "it gets there after the last one"]) {
      const other = how.startsWith("someone"), [x, rig] = await sameClock(), st = { who: "member", sign: other && process.env.SIGN === "cookie" ? "both" : "" };   // without the token nobody can tell who made the last change: asked, see opentabbuild
      await link(x, rig, st); let p = await build(x); await level(p, 44); await wait(1300);
      st.arrive = how.startsWith("it") ? 9000 : 2600; await level(p, 51); await wait(500); st.arrive = 0; await level(p, 54); await wait(100); let mid = 54;
      if (other) { st.who = "club"; await st.landed; await wait(3000); await p.close(); st.who = "member"; await st.landed; } else { await p.close(); if (how.startsWith("the")) await wait(3000); else { p = await build(x); await wait(1000); mid = await strThere(rig); await p.close(); await wait(7500); } }
      const had = await strThere(rig); p = await build(x); await wait(2000);
      ok("buildanswer", "two changes, the first one arrives late, and " + how + ": the last one is on the account and nothing is asked", mid === 54 && had === 51 && (await strThere(rig)) === 54 && (await str(p)) === 54 && !(await asks(p, ".whose")), [mid, had, await strThere(rig), await str(p), await asks(p, ".whose")]); await x.close();
    }
    // two tabs: one's change is on its way when the other sets it aside for the question and shows the account's build. That one isn't sent
    { const [x, rig] = await sameClock(), st = { who: "member" }, got = []; await link(x, rig, st); let p = await build(x); await level(p, 44); await wait(2500); await p.reload(); await wait(1500);
      const KEYS = () => Object.fromEntries(Object.keys(localStorage).filter((k) => /^fm-build/.test(k)).map((k) => [k, localStorage.getItem(k)])), old = await p.evaluate(KEYS), o = await x.newPage(); await o.goto(LAND);
      st.sees = (w) => { if (w === "POST /me/build") got.push(1); }; st.arrive = 1500; await level(p, 61); await wait(700); st.arrive = 0;
      await o.evaluate((k) => { localStorage.setItem("fm-build-of-?1", JSON.stringify({ "fm-build": localStorage.getItem("fm-build"), "fm-build-mode": "mine" })); Object.keys(localStorage).filter((n) => /^fm-build(?!-of)/.test(n)).forEach((n) => localStorage.removeItem(n)); Object.keys(k).forEach((n) => localStorage.setItem(n, k[n])); }, old);
      await wait(3500); ok("buildanswer", "the other tab shows the account's build while a change is on its way: the change stays on the account, and is shown", (await strThere(rig)) === 61 && got.length === 1 && (await str(p)) === 61, [await strThere(rig), got.length, await str(p)]); await x.close(); }
    // two tabs of one player, each with a change: the later change stays, whichever save gets there last
    for (const how of ["the first tab still asks who is signed in", "the first save arrives last", "the first save arrives last, in the same second, and its tab is closed"]) {
      const [x, rig] = await sameClock(), st = { who: "member" }, got = []; await link(x, rig, st); st.sees = (w) => { if (w === "POST /me/build") got.push(1); }; const p = await build(x); await level(p, 44); await wait(1500); const o = await build(x), shut = how.endsWith("closed"); got.length = 0;
      if (how.includes("asks")) { st.late = true; await level(p, 62); await wait(200); st.late = false; await level(o, 63); await wait(800); (st.held || []).splice(0).forEach((f) => f()); }
      else { if (shut) await wait(1000 - (Date.now() % 1000)); st.arrive = shut ? 650 : 2500; await level(p, 62); await wait(shut ? 150 : 400); st.arrive = 0; await level(o, 63); if (shut) { await wait(100); await p.close(); } }
      await wait(shut ? 1500 : 5000); const mid = await strThere(rig); if (shut) { await o.close(); await (await build(x)).waitForTimeout(1500); } const q = x.pages()[0];
      ok("buildanswer", "two tabs, a change in each, and " + how + ": the later change stays", (await strThere(rig)) === 63 && (await str(q)) === 63 && !(await asks(q, ".whose")) && (!shut || mid === 62) && (!how.includes("asks") || got.length === 1), [mid, await strThere(rig), await str(q), got.length, await asks(q, ".whose")]); await x.close();
    }
    // changed on a page that has just opened again, before its account answered, and the other tab was first to keep that for the question
    for (const no of process.env.SIGN !== "cookie" ? [false, true] : []) { const [x, rig] = await sameClock(), st = { who: "member" }; await link(x, rig, st); const p = await build(x); await level(p, 44); await wait(1500); const o = await x.newPage(); await o.goto(LAND);
      const old = await o.evaluate(() => localStorage.getItem("fm-build")), id = await o.evaluate(() => localStorage.getItem("fm-build-acct")); await o.evaluate(() => { localStorage.setItem("fm-build-acct", "someone"); }); st.late = true; await p.reload(); await level(p, 61); await wait(300);
      const out = await o.evaluate(([b, i, no]) => { if (no) localStorage.setItem("fm-build-nope", "fm-build-of-?1|" + i); const w = localStorage.getItem("fm-build-out"); localStorage.setItem("fm-build-of-?1", JSON.stringify({ "fm-build": localStorage.getItem("fm-build"), "fm-build-mode": "mine" })); localStorage.setItem("fm-build", b); localStorage.setItem("fm-build-acct", i); ["wait", "out", "dbt"].forEach((k) => localStorage.removeItem("fm-build-" + k)); return w; }, [old, id, no]);
      st.late = false; (st.held || []).splice(0).forEach((f) => f()); await wait(3000); const now = [out, await strThere(rig), await str(p), await asks(p, ".whose")];
      if (no) ok("buildanswer", "the same, and the player has answered Not mine: it isn't sent", same(now, ["1", 44, 44, ""]), now); else ok("buildanswer", "changed right after signing in, with a second tab open: the change is saved and nobody is asked", same(now, ["1", 61, 61, ""]), now); await x.close(); }
    // two tabs, and another device: a change on a page, a later one from another device, then another tab. The later one stays, the other is asked about if it wasn't on the account
    for (const first of [true, false]) {
      const [x, rig] = await sameClock(), st = { who: "member" }, own = []; await link(x, rig, st); let hold = first; const p0 = await build(x); await level(p0, 44); await wait(1500); await p0.close();
      const p = await x.newPage(); await p.route(/api\.maplefm\.gg\/me\/build$/, async (r) => { if (r.request().method() === "GET" && hold) await new Promise((z) => own.push(z)); await r.fallback(); }); await p.goto("https://maplefm.gg/map.html#train", { waitUntil: "load" }); if (!first) await wait(1500);
      await level(p, 61); await wait(1500); await rig.call("/me/build", "member", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ job: "Beginner", lv: 0, str: 70 }) });
      const o = await build(x); await wait(1500); const q = await asks(o, ".whose"); hold = false; own.forEach((z) => z()); await p.evaluate(() => window.dispatchEvent(new Event("online"))); await wait(3500); const now = await strThere(rig), q1 = await asks(p, ".whose");
      ok("buildanswer", "another device saves after a change made " + (first ? "before the page's account answered" : "and saved here") + ": the later one stays" + (first ? ", and the change here is asked about" : ""), now === 70 && (!first || own.length > 0 && /STR 61/.test(q) && /STR 61/.test(q1)), [now, q, q1, own.length]); await x.close();
    }
    // another tab writes over a change it had not seen yet, before that change was sent; or it kept it for the question, and that stands
    for (const how of ["puts the account's build back", "takes the note away that a change waits"]) {
      const [x, rig] = await sameClock(), st = { who: "member" }; await link(x, rig, st); const p = await build(x); await level(p, 44); await wait(1500); const o = await x.newPage(); await o.goto(LAND); const b44 = await o.evaluate(() => localStorage.getItem("fm-build"));
      st.late = true; await level(p, 61); await wait(200); await o.evaluate(([b, all]) => { if (all) localStorage.setItem("fm-build", b); localStorage.removeItem("fm-build-wait"); }, [b44, how.startsWith("puts")]); st.late = false; (st.held || []).splice(0).forEach((f) => f());
      if (process.env.SIGN !== "cookie") { await wait(2500); ok("buildanswer", "another tab " + how + " while a change is about to be sent: the change is saved all the same", (await strThere(rig)) === 61 && (await str(p)) === 61 && !(await asks(p, ".whose")), [await strThere(rig), await str(p), await asks(p, ".whose")]); } await x.close();
    }
    { const [x, rig] = await sameClock(), st = { who: "member" }; await link(x, rig, st); const p = await build(x); await level(p, 44); await wait(1500); st.mode = "off"; await level(p, 66); await wait(500); st.mode = "";
      await wait(1100); await rig.call("/me/build", "member", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ job: "Beginner", str: 55 }) }); const o = await build(x); await wait(1000); await p.evaluate(() => window.dispatchEvent(new Event("online"))); await wait(2000);
      ok("buildanswer", "another device saved later and another tab asks about the change that waited: the tab that made it doesn't send it again", (await strThere(rig)) === 55 && (await str(p)) === 55 && /STR 66/.test(await asks(o, ".whose")), [await strThere(rig), await str(p), await asks(o, ".whose")]); await x.close(); }
    // two tabs: one sends a change, the other puts the account's older build back in the browser before the answer. The older one isn't a later change
    { const [x, rig] = await sameClock(), st = { who: "member" }; await link(x, rig, st); let p = await build(x); await level(p, 44); await wait(2500); await p.reload(); await wait(1500);
      const KEYS = () => Object.fromEntries(Object.keys(localStorage).filter((k) => /^fm-build/.test(k)).map((k) => [k, localStorage.getItem(k)])), old = await p.evaluate(KEYS); st.arrive = 1500; await level(p, 61); await wait(700); const sent = await p.evaluate(() => localStorage.getItem("fm-build-sent")); await p.close(); await wait(2500); st.arrive = 0;
      p = await x.newPage(); await p.goto(LAND); await p.evaluate(([o, s]) => { Object.keys(localStorage).filter((k) => /^fm-build/.test(k)).forEach((k) => localStorage.removeItem(k)); Object.keys(o).forEach((k) => localStorage.setItem(k, o[k])); if (s) localStorage.setItem("fm-build-sent", s); }, [old, sent]); await p.close();
      const had = await strThere(rig); p = await build(x); await wait(2000); ok("buildanswer", "the account has the later change, the browser an older copy of the account's: the later one stays", had === 61 && (await strThere(rig)) === 61 && (await str(p)) === 61, [had, await strThere(rig), await str(p)]); await x.close(); }
    const [x, rig] = await sameClock(), st = { who: "member" }; await link(x, rig, st); let p = await build(x); await level(p, 44); await wait(1300); st.mode = "off"; await level(p, 66); await wait(400); st.mode = ""; await p.close(); await wait(1500);
    await rig.call("/me/build", "member", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ job: "Beginner", str: 55 }) }); p = await build(x); await wait(1500);
    ok("buildanswer", "another device saved after a change that waited here: the account's is in use, and the one from here is asked about", (await strThere(rig)) === 55 && (await str(p)) === 55 && /STR 66/.test(await asks(p, ".whose")), [await strThere(rig), await str(p), await asks(p, ".whose")]);
    await p.reload(); await wait(1500); await p.click(".whose .yes"); await wait(1500); ok("buildanswer", "Use this build: it reaches the account", (await strThere(rig)) === 66 && (await str(p)) === 66 && !(await asks(p, ".whose")), [await strThere(rig), await str(p)]); await x.close();
  },
  // a tab left open on a shared browser, and someone else signs in from another page meanwhile
  async opentab(c) {
    const rig = await makeRig({}), a = { who: "member", mode: "500" }; await link(c[0], rig, a); a.mode = ""; let p = await quests(c[0]);
    a.mode = "500"; await done(p, Q[0]); await wait(800); a.who = "club"; await a.landed; a.mode = ""; await wait(7000);
    ok("opentab", "a mark that didn't save, someone else signs in, the open tab tries again: they don't get it", !(await there(rig, "club")).length, await there(rig, "club"));
    ok("opentab", "and the open tab shows their log now, not the first player's", !(await here(p)).length && !(await asks(p)), { here: await here(p), asks: await asks(p) });
    await done(p, Q[1]); await wait(1200); ok("opentab", "a mark they make in it now goes to them", same(await there(rig, "club"), [Q[1]]), await there(rig, "club"));
    a.who = "member"; await a.landed; await p.close(); p = await quests(c[0]); await wait(1200);
    ok("opentab", "the first player signs in again: the mark reaches their own account, and nothing of the other's", same(await there(rig), [Q[0]]) && same(await here(p), [Q[0]]), { account: await there(rig), here: await here(p) });
  },
  async opentabmark(c) {
    const rig = await makeRig({}), a = { sign: "cookie", who: "member" }; await link(c[0], rig, a); let p = await quests(c[0]); await done(p, Q[2]); await wait(1200);
    a.mode = "500"; await done(p, Q[0]); await wait(800); a.mode = ""; a.who = "club"; await a.landed; await done(p, Q[1]); await wait(7000);
    ok("opentabmark", "someone else signs in and marks a quest in the first player's open tab: asked about that one only, nothing sent", !(await there(rig, "club")).length && same(await there(rig), [Q[2]]) && /this quest mark/.test(await asks(p)) && (await asks(p)).includes(Q[1]), { theirs: await there(rig, "club"), first: await there(rig), asks: await asks(p) });
    await p.click("#whose .yes"); await wait(1200); ok("opentabmark", "Add to my account: it is there, and only that one", same(await there(rig, "club"), [Q[1]]), await there(rig, "club"));
    a.who = "member"; await a.landed; await p.close(); p = await quests(c[0]); await wait(1200);
    ok("opentabmark", "the first player signs in again: their unsaved mark reaches their account, the other one doesn't", same(await there(rig), [Q[0], Q[2]]) && !(await asks(p)), { account: await there(rig), asks: await asks(p) });
  },
  async opentablevel(c) {
    const rig = await makeRig({}), a = { sign: "cookie", who: "member" }, lv = async (who) => (await (await rig.call("/me/quests", who)).json()).level || 0, type = async (p, v) => { await p.fill("#lv", String(v)); await p.dispatchEvent("#lv", "change"); }; await link(c[0], rig, a);
    let p = await quests(c[0]); await type(p, 30); await wait(1200); a.who = "club"; await a.landed; await type(p, 45); await wait(2500);
    ok("opentablevel", "someone else signs in and types a level in the first player's open tab: nothing sent to either, and the box shows what their account has", (await lv("club")) === 0 && (await lv("member")) === 30 && (await p.inputValue("#lv")) === "", { theirs: await lv("club"), first: await lv("member"), box: await p.inputValue("#lv") });
    await type(p, 45); await wait(1200); ok("opentablevel", "typed again: it is on their account", (await lv("club")) === 45 && (await lv("member")) === 30, { theirs: await lv("club"), first: await lv("member") });
    a.who = "member"; await a.landed; await p.close(); p = await quests(c[0]); await wait(1000); ok("opentablevel", "the first player signs in again: their own level is there", (await p.inputValue("#lv")) === "30" && (await lv("member")) === 30, { box: await p.inputValue("#lv"), account: await lv("member") });
  },
  async opentabfull(c) {
    const rig = await makeRig({}), a = { sign: "cookie", who: "member" }; await link(c[0], rig, a); let p = await quests(c[0]); await done(p, Q[2]); await wait(1200); a.mode = "500"; await done(p, Q[0]); await wait(800); await fill(p);
    a.mode = ""; a.who = "club"; await a.landed; await done(p, Q[1]); await wait(7000); const bar = await asks(p, "#savebar"), q = await asks(p);
    ok("opentabfull", "a full browser, someone else marks a quest in the first player's open tab: asked about it, nothing sent, and not called saved", !(await there(rig, "club")).length && q.includes(Q[1]) && !q.includes(Q[0]) && /out of space/.test(bar) && !/^Saved/.test(bar), { theirs: await there(rig, "club"), asks: q, bar });
    await p.click("#whose .yes"); await wait(1500); const after = await asks(p, "#savebar"); ok("opentabfull", "Add to my account: it is there, and the warning goes", same(await there(rig, "club"), [Q[1]]) && !/out of space/.test(after), { theirs: await there(rig, "club"), bar: after });
    a.who = "member"; await a.landed; await p.close(); p = await quests(c[0]); await wait(1500); ok("opentabfull", "the first player signs in again: their unsaved mark reaches their account, and nothing of the other's", same(await there(rig), [Q[0], Q[2]]), await there(rig));
  },
  // a yes to the question counts, also while an earlier mark on the same quest is still on its way
  async yeswins(c) {
    const rig = await makeRig({}), a = { who: "member", mode: "500" }; await link(c[0], rig, a); let p = await quests(c[0]); await done(p, Q[0]); await wait(800); await p.close();
    a.who = "visitor"; await a.landed; p = await quests(c[0]); await done(p, Q[0]); await wait(500); await p.close();
    a.who = "member"; await a.landed; p = await quests(c[0]); await wait(1500); const q = await asks(p); await p.click("#whose .yes"); await wait(500); a.mode = ""; await p.reload(); await wait(2500);
    ok("yeswins", "marked with saving down, taken off signed out, then Add to my account before the first mark was saved: it is off", q.includes(Q[0] + " (mark taken off)") && !(await there(rig)).length && !(await here(p)).length && !(await asks(p)), { asks: q, account: await there(rig), page: await here(p), after: await asks(p) });
  },
  // of two kept logs the later one counts
  async twokept(c) {
    const rig = await makeRig({}), a = { who: "member" }; await link(c[0], rig, a); let p = await quests(c[0]); await wait(800);
    await p.evaluate((q) => { const t = Date.now(); localStorage.setItem("fm-qlog-?" + (t - 9e5), JSON.stringify({ done: {}, doing: {}, wait: { set: { [q]: null } } })); localStorage.setItem("fm-qlog-?" + (t - 6e5), JSON.stringify({ done: { [q]: t - 6e5 }, doing: {}, wait: { set: { [q]: "done" } } })); }, Q[0]);
    await p.reload(); await wait(1500); const q = await asks(p); await p.click("#whose .yes"); await wait(1200); const again = await asks(p); await p.reload(); await wait(1500);
    ok("twokept", "taken off, then marked, both kept: asked once, and it is marked", q.includes(Q[0]) && !again && !(await asks(p)) && same(await there(rig), [Q[0]]), { asks: q, again, later: await asks(p), account: await there(rig) });
    await p.evaluate((q) => { const t = Date.now() - 3e5; localStorage.setItem("fm-qlog-?" + t, JSON.stringify({ done: { [q]: t }, doing: {}, wait: { set: { [q]: "done" } } })); }, Q[1]); await p.reload(); await wait(1500);
    a.mode = "500"; await done(p, Q[1]); await done(p, Q[1]); await p.click("#whose .yes"); await wait(400); a.mode = ""; await p.reload(); await wait(2500);
    ok("twokept", "marked and taken off here while the question is up, then Add to my account: what was done last stays", same(await there(rig), [Q[0]]) && same(await here(p), [Q[0]]), { account: await there(rig), page: await here(p) });
    await done(p, Q[3]); await wait(1200); await p.evaluate((q) => { const l = JSON.parse(localStorage.getItem("fm-qlog")), t = Date.now(); l.done[q] = t - 9e5; localStorage.setItem("fm-qlog", JSON.stringify(l)); localStorage.setItem("fm-qlog-?" + (t - 6e5), JSON.stringify({ done: { [q]: t - 6e5 }, doing: {}, wait: { set: { [q]: "done" } } })); localStorage.setItem("fm-qlog-?" + (t + 6e4), JSON.stringify({ done: {}, doing: {}, wait: { set: { [q]: null } } })); }, Q[3]);
    await p.reload(); await wait(1500); const off = await asks(p); await p.click("#whose .yes"); await wait(1200); ok("twokept", "marked, then taken off, both kept: asked once, and it is off", /Quest D \(mark taken off\)/.test(off) && !(await asks(p)) && !(await there(rig)).includes(Q[3]), { asks: off, again: await asks(p), account: await there(rig) });
  },
  // two tabs, and the news of the first one's mark hasn't reached the second yet
  async latenews(c) {
    const rig = await makeRig({}), a = { who: "visitor" }; await link(c[0], rig, a); const p = await quests(c[0]), p2 = await c[0].newPage();
    await p2.addInitScript(() => addEventListener("storage", (e) => e.stopImmediatePropagation(), true)); await p2.goto("https://maplefm.gg/quests.html"); await p2.waitForSelector("#qs .q"); await wait(500);
    await done(p, Q[0]); await wait(400); await done(p2, Q[1]); await wait(400); await p.close(); await p2.close(); a.who = "member"; await a.landed; const n = await quests(c[0]); await wait(1500); const q = await asks(n);
    ok("latenews", "a mark in each of two tabs, signed out: both are there and asked about, nothing sent", q.includes(Q[0]) && q.includes(Q[1]) && !(await there(rig)).length, { asks: q, account: await there(rig) });
  },
  // the answer to "who is signed in" is still on its way when another tab opens as the second player
  async raceopen(c) {
    const rig = await makeRig({}), a = { sign: "cookie", who: "member" }; await link(c[0], rig, a); const p = await quests(c[0]); await done(p, Q[0]); await wait(1200);
    let held = []; await p.route(/api\.maplefm\.gg\/me$/, async (r) => { await new Promise((z) => held.push(z)); await r.fallback(); }); a.who = "club"; await a.landed; await done(p, Q[1]); await wait(400); let n = await quests(c[0]); await wait(1200); const q = await asks(n);
    ok("raceopen", "a mark the page is still asking about, and the other player opens a tab: asked there, nothing sent", held.length > 0 && q.includes(Q[1]) && !(await there(rig, "club")).length, { held: held.length, asks: q, account: await there(rig, "club") });
    for (const z of held) z(); held.push = (z) => z(); await wait(1500); await p.close(); await n.close(); a.who = "member"; await a.landed; n = await quests(c[0]); await wait(1500);
    ok("raceopen", "the first player signs in again: it isn't theirs by itself", same(await there(rig), [Q[0]]) && (await asks(n)).includes(Q[1]), { account: await there(rig), asks: await asks(n) });
  },
  async raceopenbuild(c) {
    const rig = await makeRig({}), a = { sign: "cookie", who: "member" }; await link(c[0], rig, a); const p = await build(c[0]); await level(p, 44); await wait(1500);
    let held = []; await p.route(/api\.maplefm\.gg\/me$/, async (r) => { await new Promise((z) => held.push(z)); await r.fallback(); }); a.who = "club"; await a.landed; await level(p, 77); await wait(400); let n = await build(c[0]); await wait(1200); const q = await asks(n, "#v-train .whose");
    ok("raceopenbuild", "the same for a build: asked there, nothing sent", held.length > 0 && /STR 77/.test(q) && (await strThere(rig, "club")) === undefined, { held: held.length, asks: q, account: await strThere(rig, "club") });
    for (const z of held) z(); held.push = (z) => z(); await wait(1500); await p.close(); await n.close(); a.who = "member"; await a.landed; n = await build(c[0]); await wait(1500);
    ok("raceopenbuild", "the first player signs in again: their own build, and the other one is asked about once", (await strThere(rig)) === 44 && (await str(n)) === 44 && /STR 77/.test(await asks(n, "#v-train .whose")) && (await n.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("fm-build-of-?")).length)) === 1, { account: await strThere(rig), here: await str(n), asks: await asks(n, "#v-train .whose") });
    await n.close(); a.who = "club"; await a.landed; const slow = await c[0].newPage(); held = []; await slow.route(/api\.maplefm\.gg\/me\/build$/, async (r) => { if (r.request().method() === "GET") await new Promise((z) => held.push(z)); await r.fallback(); }); await slow.goto("https://maplefm.gg/map.html#train", { waitUntil: "load" }).catch(() => {}); await wait(800);
    n = await build(c[0]); await wait(1200); for (const z of held) z(); held.push = (z) => z(); await wait(2000);
    ok("raceopenbuild", "two tabs open as the second player at once: the first player's build goes to neither", held.length > 0 && (await strThere(rig, "club")) === undefined, { held: held.length, account: await strThere(rig, "club") });
  },
  // kept marks of two players in one place: the one that isn't asked about, because this player has it too, isn't thrown away
  async mixedkept(c) {
    const rig = await makeRig({}), a = { who: "club" }; await link(c[0], rig, a); await setMarks(rig, { [Q[0]]: "done" }, "club");
    let p = await quests(c[0]); await wait(800); await p.evaluate(([x, y]) => { const t = Date.now(); localStorage.setItem("fm-qlog-?" + t, JSON.stringify({ done: { [x]: t, [y]: t }, doing: {}, wait: { set: { [x]: "done", [y]: "done" } } })); }, [Q[0], Q[1]]);
    await p.reload(); await wait(1500); const q = await asks(p); await p.click("#whose .yes"); await wait(1200); const again = await asks(p); await p.close(); a.who = "member"; await a.landed; p = await quests(c[0]); await wait(1500); const m = await asks(p);
    ok("mixedkept", "Add to my account takes only what was asked about, the other mark is still there for its player", q.includes(Q[1]) && !q.includes(Q[0]) && !again && same(await there(rig, "club"), [Q[0], Q[1]]) && m.includes(Q[0]) && !m.includes(Q[1]), { asks: q, again, first: m, account: await there(rig, "club") });
  },
  // two tabs marked in the same moment, and the second one stored its log without the first one's mark
  async samemoment(c) {
    const rig = await makeRig({}), a = { who: "member" }; await link(c[0], rig, a); const p = await quests(c[0]), p2 = await quests(c[0]); await wait(500); a.mode = "500";
    const was = await p.evaluate(() => localStorage.getItem("fm-qlog")); await done(p, Q[0]); await p2.evaluate(([w, q]) => { const l = JSON.parse(w); l.done[q] = Date.now(); l.wait = { set: { [q]: "done" } }; localStorage.setItem("fm-qlog", JSON.stringify(l)); }, [was, Q[1]]);
    await wait(600); a.mode = ""; await p2.close(); await p.reload(); await wait(2500); ok("samemoment", "both marks are saved", same(await there(rig), [Q[0], Q[1]]), await there(rig));
  },
  // the Back button brings a page back as it was, and it slept through what another page saved
  async opentabback(c) {
    const rig = await makeRig({}), a = { sign: "cookie", who: "member" }; await link(c[0], rig, a); const p = await quests(c[0]); await done(p, Q[0]); await wait(1000);
    await p.evaluate(() => { window.addEventListener("storage", (e) => e.stopImmediatePropagation(), true); }); a.who = "club"; await a.landed; await p.evaluate((n) => localStorage.setItem("fm-qlog", JSON.stringify({ done: { [n]: 1 }, doing: {}, level: 0, who: "x", wait: { set: {} } })), Q[3]);
    await p.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }))); await wait(300); const on = async (q) => { const id = "#q-" + (1001 + Q.indexOf(q)); await p.evaluate((h) => { location.hash = ""; location.hash = h; }, id); await wait(200); return p.locator(id + " button.ok.on").count(); }, shows = [await on(Q[3]), await on(Q[0])];
    ok("opentabback", "a page brought back by the Back button shows the log this browser has now", same(await here(p), [Q[3]]) && shows[0] === 1 && shows[1] === 0, [await here(p), shows]);
    await done(p, Q[1]); await wait(1500); ok("opentabback", "and that log is still kept for its own player", await p.evaluate((n) => ((JSON.parse(localStorage.getItem("fm-qlog-x") || "{}").done) || {})[n] === 1, Q[3]), await p.evaluate(() => Object.keys(localStorage)));
    ok("opentabback", "and nothing of the first player's goes to who is signed in", !(await there(rig, "club")).includes(Q[0]), await there(rig, "club"));
  },
  // the page opened while the quest log couldn't be read, though it did learn who was signed in
  async opentabdown(c) {
    const rig = await makeRig({}), a = { who: "member" }; await link(c[0], rig, a); let p = await quests(c[0]); a.mode = "off"; await done(p, Q[0]); await wait(500); await p.close(); a.mode = "";
    let down = true; await c[0].route(/api\.maplefm\.gg\/me\/quests/, (r) => down ? r.abort() : r.fallback()); p = await quests(c[0]); await wait(1000); a.who = "club"; await a.landed; down = false; await wait(9000);
    ok("opentabdown", "opened while the log couldn't be read, then someone else signs in: they don't get the first player's waiting mark", !(await there(rig, "club")).length, await there(rig, "club"));
    a.who = "member"; await a.landed; await p.close(); p = await quests(c[0]); await wait(1200); ok("opentabdown", "and it reaches the first player's account", same(await there(rig), [Q[0]]), await there(rig));
    await setMarks(rig, { [Q[3]]: "done" }, "club"); await p.close(); down = true; p = await quests(c[0]); await wait(1000); a.who = "club"; await a.landed; down = false; await wait(9000); a.who = "member"; await a.landed; await p.close(); p = await quests(c[0]); await wait(1200);
    ok("opentabdown", "the other player's marks never end up under the first player's name", same(await there(rig), [Q[0]]) && same(await here(p), [Q[0]]), { account: await there(rig), here: await here(p) });
  },
  async opentabbuild(c) {
    const rig = await makeRig({}), a = { sign: "cookie", who: "member" }; await link(c[0], rig, a); let p = await build(c[0]); await level(p, 44); await wait(1200);
    a.mode = "500"; await level(p, 66); await wait(800); a.who = "club"; await a.landed; a.mode = ""; await wait(17000);
    ok("opentabbuild", "a build that didn't save, someone else signs in, the open tab tries again: they don't get it", (await strThere(rig, "club")) === undefined, await strThere(rig, "club"));
    a.who = "member"; await a.landed; await p.close(); p = await build(c[0]); await wait(1200); ok("opentabbuild", "the first player signs in again: it reaches their own account", (await strThere(rig)) === 66 && (await str(p)) === 66, { account: await strThere(rig), here: await str(p) });
    a.who = "club"; await a.landed; await level(p, 77); await wait(4000);
    ok("opentabbuild", "someone else signs in and changes the build in the first player's open tab: asked, and nothing sent to either", (await strThere(rig, "club")) === undefined && (await strThere(rig)) === 66 && /your training build/.test(await asks(p, "#v-train .whose")), { theirs: await strThere(rig, "club"), first: await strThere(rig), asks: await asks(p, "#v-train .whose") });
    await p.click("#v-train .whose .yes"); await wait(1200); ok("opentabbuild", "Use this build: it is on their account", (await strThere(rig, "club")) === 77 && (await strThere(rig)) === 66, { theirs: await strThere(rig, "club"), first: await strThere(rig) });
    a.who = "member"; await a.landed; await p.reload(); await wait(3500); ok("opentabbuild", "the first player signs in once more: their own build is still there", (await strThere(rig)) === 66 && (await str(p)) === 66, { account: await strThere(rig), here: await str(p) });
  },
  async opentabtwo(c) {
    const rig = await makeRig({}), a = { sign: "cookie", who: "member" }; await link(c[0], rig, a); const p = await build(c[0]); await level(p, 44); await wait(1200);
    a.who = "club"; await a.landed; const q = await build(c[0]); await level(q, 55); await wait(1200); await level(p, 66); await wait(4000);
    ok("opentabtwo", "a build changed in the first player's tab after someone else opened the page in another: neither account changes, and it is asked about", (await strThere(rig, "club")) === 55 && (await strThere(rig)) === 44 && /your training build/.test(await asks(p, "#v-train .whose")), { theirs: await strThere(rig, "club"), first: await strThere(rig), asks: await asks(p, "#v-train .whose") });
    await q.reload(); await wait(3000); ok("opentabtwo", "the other player's own build is still the one here", (await str(q)) === 55 && (await strThere(rig, "club")) === 55, { here: await str(q), account: await strThere(rig, "club") });
    const r = await build(c[0]); await level(r, 57); await wait(1200); a.who = "member"; await a.landed; const m = await build(c[0]); await level(m, 45); await wait(1200); a.mode = "off"; await level(r, 58); await wait(500); await r.close(); a.mode = ""; await m.reload(); await wait(3500);
    ok("opentabtwo", "changed in an open tab without a connection: the build of the player signed in now is not written over", (await str(m)) === 45 && (await strThere(rig)) === 45 && (await strThere(rig, "club")) === 57, { here: await str(m), first: await strThere(rig), theirs: await strThere(rig, "club") });
  },
  // Someone else signs in, or the same player again: a tab that was open opens again by itself, and what was changed in it before
  // that is asked about if nobody can say whose it is. With cookies, and in a browser that sends none
  async otherquests() {
    for (const sign of ["both", "token"]) { const how = sign === "token" ? ", no cookies" : "";
      { const [x, rig] = await sameClock(), a = { sign, who: "member" }; await link(x, rig, a); let p = await quests(x); await done(p, Q[2]); await wait(1200); a.mode = "500"; await done(p, Q[0]); await wait(600); a.mode = "";
        a.who = "club"; await a.landed; await wait(1500); const shown = await here(p); await done(p, Q[1]); await wait(1500);
        ok("otherquests", "the open tab shows the other player's log by itself, and their mark goes to them only" + how, !shown.length && same(await there(rig, "club"), [Q[1]]) && same(await there(rig), [Q[2]]) && !(await asks(p)), { shown, theirs: await there(rig, "club"), first: await there(rig), asks: await asks(p) });
        a.who = "member"; await a.landed; await wait(2000); ok("otherquests", "the first player again, in the same tab: their unsaved mark reaches their account, the other's doesn't" + how, same(await there(rig), [Q[0], Q[2]]) && same(await here(p), [Q[0], Q[2]]) && same(await there(rig, "club"), [Q[1]]), { first: await there(rig), here: await here(p), theirs: await there(rig, "club") }); await x.close(); }
      { const [x, rig] = await sameClock(), a = { sign, who: "member" }; await link(x, rig, a); let p = await quests(x); await done(p, Q[2]); await wait(1200);
        a.mode = "off"; a.who = "club"; await a.landed; await done(p, Q[1]); await wait(500); a.who = "member"; await a.landed; a.mode = ""; await p.reload(); await wait(2500);
        ok("otherquests", "the account can't be reached, someone else signs in, marks a quest in the open tab, and the first player signs in again: asked, not saved" + how, same(await there(rig), [Q[2]]) && !(await there(rig, "club")).length && (await asks(p)).includes(Q[1]), { first: await there(rig), theirs: await there(rig, "club"), asks: await asks(p) }); await x.close(); }
    }
    { const [x, rig] = await sameClock(), a = { sign: "both", who: "member" }; await link(x, rig, a); let p = await quests(x); await done(p, Q[0]); await wait(1200); a.mode = "off"; await done(p, Q[1]); await p.reload(); await wait(1500); await done(p, Q[1]); await done(p, Q[2]); await wait(300);
      a.mode = ""; a.who = "club"; await a.landed; await wait(1500); const q = await asks(p); a.who = "member"; await a.landed; await wait(2000);
      ok("otherquests", "marked while the account can't be reached, in a page opened then: the first player's, without a question, and the last mark counts", !q && !(await asks(p)) && same(await there(rig), [Q[0], Q[2]]) && same(await here(p), [Q[0], Q[2]]) && !(await there(rig, "club")).length, { asked: q, first: await there(rig), here: await here(p), theirs: await there(rig, "club") }); await x.close(); }
    for (const sign of ["both", "token"]) { const [x, rig] = await sameClock(), a = { sign, who: "member" }, got = []; await link(x, rig, a); const p = await quests(x); await done(p, Q[0]); await wait(1200); a.who = "visitor"; await a.landed; a.sees = (w, who) => { if (w.startsWith("POST")) got.push(who); }; await done(p, Q[1]); await wait(1500);
      ok("otherquests", "signed out in another tab: the open tab saves nothing with the sign-in it had, and says so" + (sign === "token" ? ", no cookies" : ""), !got.length && same(await there(rig), [Q[0]]) && /signed out/.test(await p.textContent("#savebar")), { got, first: await there(rig), bar: await p.textContent("#savebar") }); await x.close(); }
    for (const [how, made] of [["damaged", () => "zz"], ["unreadable", () => "%%.x"], ["another account's", () => token(IDS.kofi)], ["run out", () => token(IDS.member, undefined, 5)]]) { const [x, rig] = await sameClock(), a = { sign: "both", who: "member" }, got = []; await link(x, rig, a); const o = await x.newPage(); await o.goto(LAND); const t = await made(); await o.evaluate((v) => localStorage.setItem("fm-tok", v), t); await o.close();
      const p = await quests(x); a.sees = (w, who) => { if (w.startsWith("POST")) got.push(who); }; await done(p, Q[0]); await wait(1500); const bar = await p.textContent("#savebar"), kept = await here(p);
      ok("otherquests", "the token here is " + how + ": nothing is saved by the cookie instead, the mark stays, and the page says so", !(await there(rig)).length && !(await there(rig, "kofi")).length && got.every((w) => w === (how === "run out" ? "member" : "visitor")) && same(kept, [Q[0]]) && /signed out/.test(bar), { first: await there(rig), got, kept, bar }); await x.close(); }
    { const [x, rig] = await sameClock(), a = { sign: "both", who: "member" }, got = []; await link(x, rig, a); const p = await quests(x), other = await token(IDS.club); await wait(800);
      a.sees = (w, who) => { if (w === "GET /me") a.cookie = other; else if (w.startsWith("POST")) got.push(who); }; await done(p, Q[0]); await wait(1500);
      ok("otherquests", "someone else signs in between the page's question and its save: it reaches the account it was made for", same(await there(rig), [Q[0]]) && !(await there(rig, "club")).length && got[0] === "member", { first: await there(rig), theirs: await there(rig, "club"), got }); await x.close(); }
    { const [x, rig] = await sameClock(), a = { sign: "both", who: "member" }; await link(x, rig, a); const p = await quests(x), o = await x.newPage(); await o.goto("https://maplefm.gg/signed-in-test.html"); await wait(500); const t = await token(IDS.club);
      a.mode = "off"; await p.evaluate(() => { Object.defineProperty(navigator, "onLine", { get: () => false, configurable: true }); window.stayed = 1; }); await o.evaluate((v) => localStorage.setItem("fm-tok", v), t); a.cookie = t; await wait(800); const stayed = await p.evaluate(() => window.stayed === 1); await done(p, Q[1]); await wait(500);
      a.mode = ""; await p.evaluate(() => { delete navigator.onLine; Object.defineProperty(navigator, "onLine", { get: () => true, configurable: true }); window.dispatchEvent(new Event("online")); }); await wait(3500);
      ok("otherquests", "no connection when the tab notices: it stays, and opens again when there is one. What was marked is asked about", stayed && !(await there(rig)).length && !(await there(rig, "club")).length && (await asks(p)).includes(Q[1]), { stayed, first: await there(rig), theirs: await there(rig, "club"), asks: await asks(p) }); await x.close(); }
  },
  async otherbuild() {
    for (const sign of ["both", "token"]) { const how = sign === "token" ? ", no cookies" : "";
      { const [x, rig] = await sameClock(), a = { sign, who: "member" }; await two(rig); await link(x, rig, a); const p = await build(x); a.mode = "500"; await level(p, 46); await wait(600); a.mode = "";
        a.who = "club"; await a.landed; await wait(2500); const shown = await str(p); await level(p, 57); await wait(1500);
        ok("otherbuild", "the open tab shows the other player's build by itself, and their change goes to them only" + how, shown === 55 && (await strThere(rig, "club")) === 57 && (await strThere(rig)) === 44 && !(await ask(p)), { shown, theirs: await strThere(rig, "club"), first: await strThere(rig), asks: await ask(p) });
        a.who = "member"; await a.landed; await wait(3000); ok("otherbuild", "the first player again, in the same tab: their unsaved change reaches their account" + how, (await strThere(rig)) === 46 && (await str(p)) === 46 && (await strThere(rig, "club")) === 57, { first: await strThere(rig), here: await str(p), theirs: await strThere(rig, "club") }); await x.close(); }
      { const [x, rig] = await sameClock(), a = { sign, who: "member" }; await two(rig); await link(x, rig, a); const p = await build(x);
        a.mode = "off"; a.who = "club"; await a.landed; await wait(1200); await level(p, 57); await wait(500); a.who = "member"; await a.landed; a.mode = ""; await p.reload(); await wait(3500);
        ok("otherbuild", "the account can't be reached, someone else signs in, changes the build in the open tab, and the first player signs in again: asked, not saved" + how, (await strThere(rig)) === 44 && (await strThere(rig, "club")) === 55 && (await str(p)) === 44 && /STR 57/.test(await ask(p)), { first: await strThere(rig), theirs: await strThere(rig, "club"), here: await str(p), asks: await ask(p) }); await x.close(); }
    }
    { const [x, rig] = await sameClock(), a = { sign: "both", who: "member" }; await two(rig); await link(x, rig, a); const p = await build(x); a.mode = "off"; await level(p, 46); await p.reload(); await wait(1500); await level(p, 47); await wait(400);
      a.mode = ""; a.who = "club"; await a.landed; await wait(2500); const q = await ask(p), shown = await str(p); a.who = "member"; await a.landed; await wait(3000);
      ok("otherbuild", "changed while the account can't be reached, in a page opened then: the first player's, without a question, and the last change counts", !q && shown === 55 && !(await ask(p)) && (await strThere(rig)) === 47 && (await str(p)) === 47 && (await strThere(rig, "club")) === 55, { asked: q, shown, first: await strThere(rig), here: await str(p), theirs: await strThere(rig, "club") }); await x.close(); }
    for (const sign of ["both", "token"]) { const [x, rig] = await sameClock(), a = { sign, who: "member" }, got = []; await two(rig); await link(x, rig, a); const p = await build(x); a.who = "visitor"; await a.landed; await wait(1500); a.sees = (w, who) => { if (w.startsWith("POST")) got.push(who); }; await level(p, 46); await wait(1500);
      ok("otherbuild", "signed out in another tab: the open tab saves nothing with the sign-in it had, and says so" + (sign === "token" ? ", no cookies" : ""), !got.length && (await strThere(rig)) === 44 && /signed out/.test(await p.textContent("#savebar")), { got, first: await strThere(rig), bar: await p.textContent("#savebar") }); await x.close(); }
    for (const [how, made] of [["damaged", () => "zz"], ["unreadable", () => "%%.x"], ["another account's", () => token(IDS.kofi)], ["run out", () => token(IDS.member, undefined, 5)]]) { const [x, rig] = await sameClock(), a = { sign: "both", who: "member" }, got = []; await two(rig); await link(x, rig, a); const o = await x.newPage(); await o.goto(LAND); const t = await made(); await o.evaluate((v) => localStorage.setItem("fm-tok", v), t); await o.close();
      const p = await build(x); a.sees = (w, who) => { if (w.startsWith("POST")) got.push(who); }; await level(p, 46); await wait(1500); const bar = await p.textContent("#savebar");
      ok("otherbuild", "the token here is " + how + ": nothing is saved by the cookie instead, the change stays, and the page says so", (await strThere(rig)) === 44 && (await strThere(rig, "kofi")) === undefined && got.every((w) => w === (how === "run out" ? "member" : "visitor")) && (await str(p)) === 46 && /signed out/.test(bar), { first: await strThere(rig), got, here: await str(p), bar }); await x.close(); }
    { const [x, rig] = await sameClock(), a = { sign: "both", who: "member" }, got = []; await two(rig); await link(x, rig, a); const p = await build(x), other = await token(IDS.club);
      a.sees = (w, who) => { if (w === "GET /me") a.cookie = other; else if (w.startsWith("POST")) got.push(who); }; await level(p, 46); await wait(1500);
      ok("otherbuild", "someone else signs in between the page's question and its save: it reaches the account it was made for", (await strThere(rig)) === 46 && (await strThere(rig, "club")) === 55 && got[0] === "member", { first: await strThere(rig), theirs: await strThere(rig, "club"), got }); await x.close(); }
  },
  // changed without a connection in a browser that has no room for it, and a new sign-in in another tab: the change is only on this page.
  // It goes to its own player's account or to nobody's, and is never called saved before that account has it
  async buildfull() {
    const swap = async (o, a, id) => { const t = await token(id); await o.evaluate((v) => localStorage.setItem("fm-tok", v), t); a.cookie = t; await wait(800); };
    const net = (p, on) => p.evaluate((v) => { Object.defineProperty(navigator, "onLine", { get: () => v, configurable: true }); if (v) window.dispatchEvent(new Event("online")); }, on);
    for (const [how, steps] of [["the same player signs in again", ["change", "member"]], ["someone else signs in", ["change", "club"]], ["changed after the same player signed in again", ["member", "change"]], ["changed after someone else signed in", ["club", "change"]], ["someone else and back, then changed", ["club", "member", "change"]], ["the same player signs in again, and another device saved since", ["change", "device", "member"]], ["someone else signs in, and the browser has lost its note of whose build it is", ["nameless", "change", "club"]]]) {
      const [x, rig] = await sameClock(), a = { sign: "both", who: "member" }, got = [], mine = steps[0] === "change" && steps[1] === "member"; await two(rig); await link(x, rig, a); const p = await build(x), o = await x.newPage(); await o.goto(LAND); a.sees = (w, who) => { if (w === "POST /me/build") got.push(who); };
      await net(p, false); await p.evaluate(() => { window.stayed = 1; }); a.mode = "off"; if (steps[0] === "nameless") await p.evaluate(() => localStorage.removeItem("fm-build-acct")); await fill(p); for (const s of steps.filter((v) => v !== "nameless")) if (s === "change") { await level(p, 46); await wait(500); } else if (s === "device") { rig.step(5); await rig.call("/me/build", "member", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ job: "Beginner", lv: 0, str: 48 }) }); } else await swap(o, a, IDS[s]);
      const first = steps.includes("device") ? 48 : 44, off = await bar(p); a.mode = ""; await net(p, true); await wait(4000); const on = await bar(p), there = [await strThere(rig), await strThere(rig, "club")];
      ok("buildfull", how + ": " + (mine ? "it reaches their account" : "it goes to no account, and the page still says it isn't saved"), /out of space/.test(off) && (mine ? there[0] === 46 && !/lost/.test(on) : there[0] === first && !got.length && /lost if you close/.test(on)) && there[1] === 55, { off, on, there, got });
      if (!mine) { await o.evaluate(() => localStorage.removeItem("other")); await p.click("#savebar button"); await wait(4000); const q = await ask(p), t2 = [await strThere(rig), await strThere(rig, "club")];
        ok("buildfull", how + ", and then there is room: asked about, and not called saved", /STR 46/.test(q) && t2[0] === first && t2[1] === 55 && !/Saved/.test(await bar(p)), { q, t2, bar: await bar(p) }); }
      await x.close(); }
    // on a fast and on a slow connection
    for (const slow of [0, 1500]) { const n = slow ? ", a slow connection" : "", [x, rig] = await sameClock(), a = { sign: "both", who: "member" }; await two(rig); await link(x, rig, a); const p = await build(x), o = await x.newPage(); await o.goto(LAND); await net(p, false); await p.evaluate(() => { window.stayed = 1; }); a.mode = "off"; await level(p, 46); await wait(500); await swap(o, a, IDS.club);
      const stayed = await p.evaluate(() => window.stayed === 1); if (slow) await x.route(/maplefm\.gg\/map\.html/, async (r) => { await wait(slow); await r.fallback(); }); a.mode = ""; await net(p, true); await wait(3500 + slow); ok("buildfull", "with room, someone else signs in without a connection: the page doesn't open again before there is one, and shows theirs then" + n, stayed && (await str(p)) === 55 && (await strThere(rig)) === 44 && (await strThere(rig, "club")) === 55, { stayed, here: await str(p), there: [await strThere(rig), await strThere(rig, "club")] });
      await swap(o, a, IDS.member); await wait(3500 + slow); ok("buildfull", "the first player again: their change reaches their account" + n, (await strThere(rig)) === 46 && (await strThere(rig, "club")) === 55, { there: [await strThere(rig), await strThere(rig, "club")] }); await x.close(); }
  },
  // the server takes no more saves from this account for the rest of the hour: the page says so, keeps the change and sends it later
  async buildlimit() {
    const [x, rig] = await sameClock(), a = { who: "member" }; await link(x, rig, a); let last = 0;
    for (let k = 0; k < 60; k++) last = (await rig.call("/me/build", "member", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ job: "Beginner", lv: 0, str: 44 }) })).status;
    const p = await build(x); await level(p, 46); await wait(1500);
    ok("buildlimit", "refused: the page says it isn't saved, and the change stays in this browser", last === 200 && /^Not saved to your account yet.*kept in this browser/.test(await bar(p)) && (await str(p)) === 46 && (await strThere(rig)) === 44, { last, bar: await bar(p), here: await str(p), account: await strThere(rig) });
    await p.reload(); await wait(3500); ok("buildlimit", "the same after a refresh", /^Not saved to your account yet/.test(await bar(p)) && (await str(p)) === 46, { bar: await bar(p), here: await str(p) });
    rig.step(3600); for (const t = NOW(); NOW() - t < 40000 && (await strThere(rig)) !== 46;) await wait(500);
    ok("buildlimit", "the next hour: it reaches the account by itself, and the page says so", (await strThere(rig)) === 46 && (await str(p)) === 46 && !/^Not saved/.test(await bar(p)), { bar: await bar(p), here: await str(p), account: await strThere(rig) }); await x.close();
  },
  // an old change that was kept isn't offered over what the player did later
  async lateroverold() {
    const [x, rig] = await sameClock(), a = { who: "member" }; await link(x, rig, a); const p = await quests(x); await wait(600); await p.evaluate((q) => { const t = Date.now() - 6e5; localStorage.setItem("fm-qlog-?" + t, JSON.stringify({ done: {}, doing: {}, wait: { set: { [q[0]]: null, [q[1]]: "done" } } })); }, [Q[0], Q[1]]);
    await done(p, Q[0]); await wait(1200); await p.reload(); await wait(1500); const q = await asks(p); await p.click("#whose .yes"); await wait(1200);
    ok("lateroverold", "taken off and kept, then marked: only the other mark is asked about, and the later one stays", q.includes(Q[1]) && !q.includes(Q[0]) && same(await there(rig), [Q[0], Q[1]]), { asks: q, account: await there(rig) }); await x.close();
  },
};
// contexts first: the rig moves this process's clock
const PART = process.env.PART || "", half = { "": () => true, builds: (k) => /build/.test(k), marks: (k) => !/build/.test(k) }[PART];   // every case is in one of the two, also a new one
const run = half ? Object.keys(CASES).filter((k) => half(k) && (!ONLY.length || ONLY.includes(k))) : [], sets = {}; if (!run.length) { console.log("FAIL no case to run: PART=" + PART + " ONLY=" + ONLY); process.exit(1); }
for (const k of run) sets[k] = [await ctx(), await ctx()];
for (const k of run) { try { await CASES[k](sets[k]); } catch (e) { ok(k, "could not run", false, String(e.message || e).slice(0, 300)); } for (const c of sets[k]) await c.close().catch(() => {}); }
await b.close(); console.log(bad ? bad + " of " + n + " failed" : "all " + n + " ok"); process.exit(bad ? 1 : 0);
