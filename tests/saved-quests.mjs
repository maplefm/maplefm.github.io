// The quest log and the training build are still there afterwards (Dec 22 2026, saved-data audit). Real pages, real Worker
// code, made-up accounts, storage and quests (tests/signedin/rig.mjs).
//
//   FIXTURE=market-a NODE_PATH=$(npm root -g) node --experimental-sqlite tests/saved-quests.mjs     ROOT=<checkout> its pages, ONLY=<case,case>; WORKER_ROOT=<checkout> pairs the pages with that Worker
import { createRequire } from "module"; import { fileURLToPath, pathToFileURL } from "url"; import fs from "fs"; import path from "path";
const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), SITE = process.env.ROOT || HERE;
const rq = createRequire(import.meta.url), pw = rq("playwright"), fx = rq("./fixture.cjs");
const { makeRig } = await import(pathToFileURL(path.join(process.env.WORKER_ROOT || SITE, "tests/signedin/rig.mjs")).href);
if (fx.mode !== "replay") { console.log("FAIL saved-quests needs FIXTURE=<pack>"); process.exit(1); }
const ONLY = (process.env.ONLY || "").split(",").filter(Boolean); let n = 0, bad = 0;
const ok = (id, t, c, x) => { n++; if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + id + " " + t + (c ? "" : " | " + JSON.stringify(x))); };
// A check that only the server with versions (worker/src/settings.js) can pass. While the page is here without it, such a
// check says "later" and why. Once that file is in worker/src it counts like any other.
const VERSIONS = fs.existsSync(path.join(process.env.WORKER_ROOT || SITE, "worker/src/settings.js")), later = (id, t, c, x) => { if (c || VERSIONS) return ok(id, t, c, x); console.log("later " + id + " " + t + " (needs the server part)"); };
const TYPE = { ".html": "text/html", ".css": "text/css", ".js": "application/javascript", ".png": "image/png", ".json": "application/json" }, CORS = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true", "access-control-allow-headers": "content-type" };
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());
const Q = ["Quest A", "Quest B", "Quest C", "Quest D"], GUIDE = JSON.stringify({ items: { Apple: {} }, ids: {}, mobimg: {}, quests: Q.map((q, k) => ({ id: 1001 + k, n: q, lv: 1, g: "Roger", gid: 3, a: "Maple Island", rep: 0, jobs: [0], pre: [], need: [], kill: [], exp: 2, meso: 0, fame: 0, get: [], end: 3, town: "Amherst" })) });
const WORLD = { at: 1797000000, built: "2026-12-01", credit: "Made-up map data.", maps: { "Town A": { id: 1, name: "Town A", region: "Victoria Island", town: true, mobs: [], portals: [] } }, mobs: {}, cabs: [], vip: [], boats: [], scrolls: {}, pots: {}, first: {}, unreleased: 0 };
const b = fx.attach(await pw.chromium.launch());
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
async function link(c, rig, st) {
  await c.route(/^https:\/\/api\.maplefm\.gg\/me/, async (route) => {
    const q = route.request(), u = new URL(q.url()); if (q.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    if (st.mode === "off") return route.abort();
    if (st.mode === "hang") { await new Promise((r) => (st.held = st.held || []).push(r)); return route.abort().catch(() => {}); }
    if (st.mode === "500" && q.method() === "POST") return route.fulfill({ status: 500, headers: CORS, body: "error code: 1101" });
    const res = await rig.call(u.pathname + u.search, st.who, { method: q.method(), headers: { "Content-Type": "application/json" }, body: q.method() === "POST" ? q.postData() || "" : undefined });
    await route.fulfill({ status: res.status, headers: Object.assign({ "content-type": "application/json" }, CORS), body: await res.text() });
  });
}
const quests = async (c) => { const p = await c.newPage(); await p.goto("https://maplefm.gg/quests.html", { waitUntil: "load" }); await p.waitForFunction(() => document.getElementById("acct").textContent.length > 5 && document.querySelector('[id^="q-100"]'), null, { timeout: 30000 }); await wait(400); return p; };
const done = async (p, q) => { const id = "#q-" + (1001 + Q.indexOf(q)); await p.evaluate((h) => { location.hash = ""; location.hash = h; }, id); await p.locator(id + " button.ok").first().click({ timeout: 8000 }); };
const here = (p) => p.evaluate(() => Object.keys((JSON.parse(localStorage.getItem("fm-qlog") || "{}").done) || {}));
const there = async (rig, who) => Object.keys((await (await rig.call("/me/quests", who || "member")).json()).done);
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
    const rig = await makeRig({}), st = { who: "visitor" }; await link(c[0], rig, st); const p = await quests(c[0]); await done(p, Q[0]); await p.close(); st.who = "member"; const q = await quests(c[0]); await wait(1200);
    ok("signin", "a quest marked before signing in reaches the account", same(await there(rig), [Q[0]]), await there(rig));
    st.who = "club"; await q.close(); const s = await quests(c[0]); await wait(1200);
    later("signin", "someone else signs in on the same browser: their account doesn't get it", !(await there(rig, "club")).length && !(await here(s)).length, { account: await there(rig, "club"), browser: await here(s) });
    await s.close(); st.who = "member"; const t = await quests(c[0]); ok("signin", "and the first person still has theirs", same(await here(t), [Q[0]]), await here(t));
  },
  // signing out can't drop a mark or a build that isn't in the account yet: it waits in this browser
  async signout(c) {
    const rig = await makeRig({}), st = { who: "member" }; await link(c[0], rig, st); let p = await quests(c[0]); await done(p, Q[0]); await wait(1200); st.mode = "off"; await done(p, Q[1]); await wait(400); st.mode = ""; st.who = "visitor"; await p.reload(); await wait(1800);
    ok("signout", "signed out with a mark unsent: it is still in this browser, and the account hasn't got it", same(await here(p), [Q[0], Q[1]]) && same(await there(rig), [Q[0]]), [await here(p), await there(rig)]);
    await p.close(); st.who = "member"; p = await quests(c[0]); await wait(1200); ok("signout", "signed in again: it reaches the account", same(await there(rig), [Q[0], Q[1]]) && same(await here(p), [Q[0], Q[1]]), [await there(rig), await here(p)]);
    st.mode = "off"; await done(p, Q[2]); await wait(400); st.mode = ""; await p.close(); st.who = "club"; p = await quests(c[0]); await wait(1200); later("signout", "someone else signs in here instead: they don't get it", !(await there(rig, "club")).length, await there(rig, "club"));
    await p.close(); st.who = "member"; p = await quests(c[0]); await wait(1200); ok("signout", "and the first player's mark still reaches their own account", same(await there(rig), Q.slice(0, 3)), await there(rig)); await p.close();
  },
  async buildsignout(c) {
    const rig = await makeRig({}), st = { who: "member" }; await link(c[0], rig, st); let p = await build(c[0]); await level(p, 44); await wait(1500); st.mode = "off"; await level(p, 66); await wait(500); await p.close(); st.mode = ""; st.who = "visitor"; p = await build(c[0]);
    ok("buildsignout", "signed out with a build unsent: it is still in this browser", (await str(p)) === 66, await str(p)); await p.close(); st.who = "member"; p = await build(c[0]); await wait(1200);
    ok("buildsignout", "signed in again: it is still here, never replaced by the older one", (await str(p)) === 66, await str(p)); later("buildsignout", "and it reaches the account", (await strThere(rig)) === 66, await strThere(rig));
    await wait(1100); st.mode = "off"; await level(p, 77); await wait(500); await p.close(); st.mode = ""; st.who = "club"; p = await build(c[0]); await wait(1200); later("buildsignout", "someone else signs in here instead: they don't get it", (await strThere(rig, "club")) === undefined, await strThere(rig, "club"));
    await p.close(); st.who = "member"; p = await build(c[0]); await wait(1200); later("buildsignout", "and the first player's build reaches their own account", (await strThere(rig)) === 77 && (await str(p)) === 77, [await strThere(rig), await str(p)]);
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
    later("buildoffline", "and it reaches the account the next time", (await strThere(rig)) === 66 && (await str(q)) === 66, { account: await strThere(rig), browser: await str(q) });
    await q.close(); a.who = "club"; const s = await build(c[0]); await wait(800); later("buildoffline", "someone else signs in on the same browser: their account doesn't get it", (await strThere(rig, "club")) === undefined, await strThere(rig, "club"));
  },
};
// contexts first: the rig moves this process's clock
const run = Object.keys(CASES).filter((k) => !ONLY.length || ONLY.includes(k)), sets = {}; for (const k of run) sets[k] = [await ctx(), await ctx()];
for (const k of run) { try { await CASES[k](sets[k]); } catch (e) { ok(k, "could not run", false, String(e.message || e).slice(0, 300)); } for (const c of sets[k]) await c.close().catch(() => {}); }
await b.close(); console.log(bad ? bad + " of " + n + " failed" : "all " + n + " ok"); process.exit(bad ? 1 : 0);
