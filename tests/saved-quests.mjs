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
    st.mode = ""; await wait(6500); ok("failed", "and it is sent again by itself", same(await there(rig), [Q[0]]), await there(rig));
    ok("failed", "after which the page says so", /Synced/.test(await p.innerText("#acct")), await p.innerText("#acct"));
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
