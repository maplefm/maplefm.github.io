// A save that fails is never silent: the warning is in view on a phone and a computer, the change
// stays in the browser, "Try again" is safe, and "saved" is only said once the server has confirmed it. Real page, real
// Worker code, made-up accounts.
//
//   FIXTURE=market-a NODE_PATH=$(npm root -g) node --experimental-sqlite tests/save-warning.mjs [case ...]
//   SERVER_ROOT=<checkout>  that checkout's server under this page     PAGE_ROOT=<checkout>  that checkout's page
//   ENGINE=firefox|webkit   another browser engine                     PHONE=0|1             only that screen
import { createRequire } from "module"; import { fileURLToPath, pathToFileURL } from "url"; import fs from "fs"; import path from "path";
const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), SITE = process.env.PAGE_ROOT || HERE;
const rq = createRequire(import.meta.url), pw = rq("playwright"), fx = rq("./fixture.cjs");
const { makeRig } = await import(pathToFileURL(path.join(process.env.SERVER_ROOT || HERE, "tests/signedin/rig.mjs")).href);
if (fx.mode !== "replay") { console.log("FAIL save-warning needs FIXTURE=<pack>"); process.exit(1); }
let fails = 0, id = "", phone = false; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + id + (phone ? " (phone)" : "") + ": " + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const TYPE = { ".html": "text/html", ".css": "text/css", ".js": "application/javascript", ".png": "image/png", ".json": "application/json" };
const b = fx.attach(await pw[process.env.ENGINE || "chromium"].launch()), wait = (ms) => new Promise((r) => setTimeout(r, ms)), A = "Work Gloves", B = "Steel Slain", C = "Pan Lid";
const HEAD = (x) => ({ "content-type": "application/json", "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true", ...x });

// st.mode: "" works, "off" no connection, "down" 500, "paused" 503, "big" 413 on a save, "out" the sign-in has ended,
// "nome" the server can't say who this is, "deaf" the save arrives but its answer is lost, "hang" no answer, neither yes nor no,
// "noread" signed in, but the lists can't be read. st.dark: the stat alerts can't be read.
// st.slow holds a save back.
async function browser(rig, st) {
  const c = await b.newContext({ viewport: phone ? { width: 390, height: 844 } : { width: 1280, height: 900 }, hasTouch: phone, isMobile: phone && process.env.ENGINE !== "firefox", acceptDownloads: true });
  await c.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' }));
  await c.route(/api\.maplefm\.gg\/(hit|speed)/, (r) => r.fulfill({ status: 204, body: "" }));
  await c.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/(assets\/|data\/((itemdb|abbr|mapnames|nx_prices|fmrooms)\.json|fmmini\/))/, (r) => { const u = new URL(r.request().url()), f = path.join(SITE, u.pathname === "/" ? "index.html" : u.pathname); return fs.existsSync(f) ? r.fulfill({ status: 200, contentType: TYPE[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" }); });
  await c.route(/^https:\/\/api\.maplefm\.gg\/(me|logout)/, async (route) => {
    const q = route.request(), u = new URL(q.url()), post = q.method() === "POST", set = /settings/.test(u.pathname), say = (status, o) => route.fulfill({ status, headers: HEAD(), body: JSON.stringify(o) });
    if (set) (st.asked = st.asked || []).push(q.method());
    if (st.mode === "hang") { await new Promise((r) => (st.held = st.held || []).push(r)); return route.abort().catch(() => {}); }
    if (st.mode === "off" || st.mode === "nome" && u.pathname === "/me" && !st.known) return st.mode === "off" ? route.abort() : say(500, { error: "x" });
    if (st.dark && /alerts/.test(u.pathname) && !post) return route.abort();
    if (st.mode === "down" && /alerts/.test(u.pathname) && post) return route.fulfill({ status: 500, headers: HEAD(), body: "error code: 1101" });
    if (st.mode === "down" && set) return say(500, { error: "x" });
    if (st.mode === "noread" && set && !post) return say(500, { error: "x" });
    if (st.mode === "paused" && set && post) return say(503, { error: "paused" });
    if (st.mode === "big" && set && post) return say(413, { error: "too much" });
    if (st.mode === "out") return say(200, { signedIn: false });
    if (u.pathname === "/logout") st.who = "visitor";
    const res = await rig.call(u.pathname + u.search, st.who, { method: q.method(), headers: { "Content-Type": "application/json" }, body: post ? q.postData() || "" : undefined });
    if (st.mode === "deaf" && (set || /alerts/.test(u.pathname)) && post) return route.abort();
    if (st.slow && set && post) await wait(st.slow);
    await route.fulfill({ status: res.status, headers: HEAD(), body: await res.text() });
  });
  return c;
}
// the page notes small things of its own while it opens, and each of them also starts a save: off, so a retry is really a retry
const still = (p) => p.addInitScript(() => Object.defineProperty(window, "syncTouch", { configurable: true, get: () => undefined, set: () => {} }));
const ready = (p) => p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview && window.fmD().list.length > 50, null, { timeout: 60000 }).then(() => p.waitForTimeout(700));
const open = async (c) => { const p = await c.newPage(); await p.goto("https://maplefm.gg/#positions", { waitUntil: "load" }); await ready(p); await p.waitForTimeout(1200); await ready(p); return p; };
const trade = async (p, n) => { await p.evaluate(() => document.getElementById("tab-pos").click()); await p.fill("#pos-item", n); await p.fill("#pos-paid", "1m"); await p.click("#pos-add"); };
const acct = async (rig) => { const s = (await (await rig.call("/me/settings", "member")).json()).settings || {}, v = s["fm-trades"]; return ((typeof v === "string" ? JSON.parse(v) : v) || []).map((t) => t.i).sort().join(); };
const here = (p) => p.evaluate(() => JSON.parse(localStorage.getItem("fm-trades") || "[]").map((t) => t.i).sort().join());
// what the player sees: the words when the bar is really in view (inside the window, not under something else), or ""
const sees = (p) => p.evaluate(() => {
  const e = document.getElementById("savebar"); if (!e || e.hidden) return ""; const r = e.getBoundingClientRect(); if (r.height < 20 || r.top < 0 || r.bottom > innerHeight + 1) return "(outside the window) " + e.textContent;
  for (const x of e.querySelectorAll("p, .sbtn, .sbx")) { const q = x.getBoundingClientRect(), t = document.elementFromPoint(q.left + q.width / 2, q.top + q.height / 2); if (!t || !e.contains(t)) return "(covered by " + (t && (t.id || t.className)) + ") " + e.textContent; }
  return e.textContent;
});
const until = async (p, re, ms = 9000) => { const t = Date.now(); let s; do { s = await sees(p); if (re.test(s)) return s; await wait(80); } while (Date.now() - t < ms); return s; };
const press = (p, n) => p.click("#savebar >> text=" + n);
const start = async (st = {}) => { const rig = await makeRig({}); st.who = "member"; st.mode = ""; const c = await browser(rig, st), p = await open(c); await trade(p, A); for (let i = 0; i < 60 && (await acct(rig)) !== A; i++) await wait(150); await wait(300); return { rig, st, c, p }; };

const CASES = {
  // stat alerts are saved on their own, from their own window: it says so there
  async alerts() {
    const rig = await makeRig({}), st = { who: "club", mode: "" }, c = await browser(rig, st), p = await c.newPage(), mine = async () => ((await (await rig.call("/me/alerts", "club")).json()).alerts || []);
    const add = await rig.call("/me/alerts", "club", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ alerts: [{ item: A, stats: [{ k: "ATT", min: 8 }], on: true }], was: [] }) }); if (add.status !== 200) return ok("an alert to start with", false, add.status);
    await p.clock.install(); await p.goto("https://maplefm.gg/#item=" + encodeURIComponent(B), { waitUntil: "load" }); await p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview, null, { timeout: 60000 }); await wait(800);
    const err = p.locator("#alertdlg .aerr"), said = async () => { await err.waitFor({ timeout: 4000 }).catch(() => {}); return (await err.count()) ? await err.first().textContent() : ""; }, plain = (s, mode) => (mode !== "down" ? /^Club FM didn't answer\. Reload to see/ : /didn't save/).test(s) && !/Failed to fetch|JSON|Unexpected/.test(s);
    const go = async (b, mode) => { st.mode = mode; await b.click(); if (mode === "hang") { await wait(300); await p.clock.fastForward(31000); await wait(300); await p.clock.fastForward(11000); await wait(300); } return said(); };
    await p.evaluate(() => { document.getElementById("walerts").hidden = false; document.getElementById("walerts").click(); }); await p.locator("#alertdlg .arow").waitFor();
    for (const mode of ["off", "down", "hang"]) {
      const s = await go(p.locator("#alertdlg button", { hasText: "Pause" }), mode); ok(mode + ": a pause that didn't save says so in plain words, out loud too, and the alert still shows as on", plain(s, mode) && (await err.first().getAttribute("role")) === "alert" && (await p.locator("#alertdlg button", { hasText: "Pause" }).count()) === 1 && (await mine())[0].on, s);
      await p.evaluate(() => document.querySelector("#alertdlg .aerr").remove());
    }
    st.mode = ""; await p.locator("#alertdlg button", { hasText: "Pause" }).click(); await p.locator("#alertdlg button", { hasText: "Resume" }).waitFor({ timeout: 4000 }).catch(() => {}); ok("pressed again it is paused", !(await mine())[0].on, 0);
    await p.locator("#alertdlg button", { hasText: "×" }).click(); const open = p.locator("#ip button", { hasText: "Stat alert" }).first(); await open.waitFor({ timeout: 5000 }).catch(() => {});
    await open.click(); const sv = p.locator("#alertdlg button", { hasText: "Save alert" }); await sv.waitFor(); await p.locator("#alertdlg .astat input").first().fill("9");
    for (const mode of ["off", "down", "hang"]) { const s = await go(sv, mode); await wait(200); ok(mode + ": a new alert that didn't save says so, keeps what was typed and can be saved again", plain(s, mode) && await sv.isEnabled() && (await p.locator("#alertdlg .astat input").first().inputValue()) === "9", s); await p.evaluate(() => document.querySelector("#alertdlg .aerr").remove()); }
    st.mode = "deaf"; await sv.click(); await wait(1200); ok("saved, the answer lost: shown as saved, and it's there once", !(await err.count()) && (await mine()).filter((a) => a.item === B).length === 1 && (await p.locator("#alertdlg .arow").count()) === 1, await mine()); await c.close();
  },
  // the four buttons under an equipment card, signed in, next to what the player already had: the older stat alert, the
  // price alert and the sell list line stay as they were, and each new thing reaches the account once
  async cardbuttons() {
    const rig = await makeRig({}), st = { who: "club", mode: "" }, J = JSON.stringify, post = (at, o) => rig.call(at, "club", { method: "POST", headers: { "Content-Type": "application/json" }, body: J(o) });
    const mine = async () => ((await (await rig.call("/me/alerts", "club")).json()).alerts || []), set = async () => { const s = (await (await rig.call("/me/settings", "club")).json()).settings || {}, o = {}; for (const k of ["fm-watch", "fm-sell", "fm-trades"]) o[k] = typeof s[k] === "string" ? JSON.parse(s[k]) : s[k]; return o; };
    const W0 = { t: 1760000000000, under: 250000 }, S0 = { i: C, q: 2, p: 90000 }; const s0 = await post("/me/alerts", { alerts: [{ item: A, stats: [{ k: "ATT", min: 8 }], on: true }], was: [] }), s1 = await post("/me/settings", { settings: { "fm-watch": J({ [C]: W0 }), "fm-sell": J([S0]) } });
    if (s0.status !== 200 || s1.status !== 200) return ok("lists and an alert to start with", false, [s0.status, s1.status]); const old = (await mine())[0];
    const c = await browser(rig, st), p = await c.newPage(); await p.goto("https://maplefm.gg/", { waitUntil: "load" }); await ready(p); await p.evaluate((n) => document.querySelector(`#rows tr[data-item="${n}"] td:nth-child(2)`).click(), A).catch(() => p.evaluate((n) => { location.hash = "#item=" + encodeURIComponent(n); }, A)); await p.waitForSelector("#ip .panelbtns .pbtn"); await wait(900);
    const btn = (t) => t === "Watch" ? p.locator("#side .cstar") : p.locator("#ip .panelbtns .pbtn", { hasText: t }).first();   // Watch stands at the top of the window
    await btn("Stat alert").click(); await p.locator("#alertdlg .arow").waitFor({ timeout: 6000 }).catch(() => {}); ok("Stat alert lists the alert this item already has", (await p.locator("#alertdlg .arow").count()) === 1 && /8\+ Attack/.test(await p.locator("#alertdlg .arow").first().textContent()), await p.locator("#alertdlg").textContent());
    await p.locator("#alertdlg .astat input").first().fill("11"); await p.locator("#alertdlg button", { hasText: "Save alert" }).click(); await p.waitForFunction(() => document.querySelectorAll("#alertdlg .arow").length === 2, null, { timeout: 6000 }).catch(() => {}); let al = await mine();
    ok("a second one is saved, the first is as it was", al.length === 2 && J(al.find((a) => a.id === old.id)) === J(old) && al.some((a) => a.item === A && a.stats[0].min === 11 && a.on), al); await p.keyboard.press("Escape"); await wait(200);
    await btn("Watch").click(); await wait(200); await btn("Sell list").click(); await wait(200); await btn("Log a trade").click(); await wait(600);
    const top = await p.evaluate(() => { const e = document.getElementById("pos-paid"), r = e.getBoundingClientRect(); return document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === e && document.getElementById("pos-item").value; }); ok("Log a trade: the form is in front, for this item", top === A, top);
    await p.fill("#pos-paid", "1m"); await p.click("#pos-add"); let s; for (let i = 0; i < 60; i++) { s = await set(); if ((s["fm-trades"] || []).length && (s["fm-watch"] || {})[A]) break; await wait(150); }
    ok("the account has the trade, the watched item and the sell list line, once each", (s["fm-trades"] || []).length === 1 && s["fm-trades"][0].i === A && !!s["fm-watch"][A] && s["fm-sell"].filter((x) => x.i === A).length === 1, s);
    ok("the price alert and the sell list line from before are as they were", J(s["fm-watch"][C]) === J(W0) && J(s["fm-sell"].find((x) => x.i === C)) === J(S0), s);
    await p.goBack(); await p.waitForSelector("#ip .panelbtns .pbtn", { timeout: 8000 }).catch(() => {}); await wait(900); ok("Back: the same item, watched and in the sell list", (await p.evaluate(() => decodeURIComponent(location.hash))).includes(A) && /Watching/.test(await btn("Watch").textContent()) && (await btn("In sell list").count()) === 1, await p.evaluate(() => location.hash));
    await btn("Stat alert").click(); await p.waitForFunction(() => document.querySelectorAll("#alertdlg .arow").length === 2, null, { timeout: 6000 }).catch(() => {}); ok("and both stat alerts are still listed", (await p.locator("#alertdlg .arow").count()) === 2 && J((await mine()).find((a) => a.id === old.id)) === J(old), await mine()); await c.close();
  },
  // the whole way in one go, with a long history: saves that fail, tries that fail, a refresh, someone else on this browser,
  // then the first player again. Every trade, position, sell list line, watched item and setting is there, once
  async survive() {
    const rig = await makeRig({}), st = { who: "member", mode: "" }, J = JSON.stringify, IT = [A, B, C], N = 400, post = (who, settings) => rig.call("/me/settings", who, { method: "POST", headers: { "Content-Type": "application/json" }, body: J({ settings, base: 0 }) });
    const tr = Array.from({ length: N }, (_, k) => ({ id: "t" + k, i: IT[k % 3], side: "buy", q: 1 + k % 2, p: 1000 + k, t: 1790000000000 + k * 1000 })), SET = { "fm-trades": J(tr), "fm-sell": J([{ i: C, q: 3, t: 1790000000000 }]), "fm-watch": J({ [A]: { t: 1 } }), "fm-watch-th": "20" };
    const s0 = (await post("member", SET)).status; if (s0 !== 200) return ok("an account with " + N + " trades to start with", false, s0); const got = async (who) => { const s = (await (await rig.call("/me/settings", who)).json()).settings || {}, o = {}; for (const k of Object.keys(s)) o[k] = typeof s[k] === "string" ? s[k] : J(s[k]); return o; };
    const loc = (p) => p.evaluate(() => { const o = {}; for (let i = 0; i < localStorage.length; i++) o[localStorage.key(i)] = localStorage.getItem(localStorage.key(i)); return o; });
    // every position is there, as many and at the price the trades say (they are all buys)
    const right = (o) => { const t = JSON.parse(o["fm-trades"] || "[]"), ids = t.map((x) => x.id), w = {}; for (const x of t) { const e = w[x.i] || (w[x.i] = { q: 0, c: 0 }); e.q += x.q; e.c += x.q * x.p; } let v = []; try { v = JSON.parse(o["fm-pos"]); } catch (e) {}
      return { trades: t.length === N + 2 && new Set(ids).size === N + 2 && tr.every((x) => t.some((y) => y.id === x.id && y.q === x.q && y.p === x.p)), positions: v.length === 3 && v.every((l) => w[l.i] && l.q === w[l.i].q && l.paid === Math.round(w[l.i].c / w[l.i].q)), sell: J(JSON.parse(o["fm-sell"] || "[]").map((x) => [x.i, x.q])) === J([[C, 3]]), watch: A in JSON.parse(o["fm-watch"] || "{}"), setting: o["fm-watch-th"] === "20" }; };
    const yes = (r) => Object.values(r).every(Boolean), signIn = async (p, who) => { st.who = who; await p.reload(); await ready(p); await wait(1500); await ready(p); };
    const c = await browser(rig, st), p = await open(c); for (let i = 0; i < 40 && !(await loc(p))["fm-trades"]; i++) await wait(150);
    st.mode = "down"; await trade(p, A); await until(p, /Not saved/); await press(p, "Try again"); await until(p, /^Still/); st.mode = "off"; await trade(p, B); await press(p, "Try again"); await until(p, /^Still/); const one = right(await loc(p)); ok("two trades logged while every save and every try fails: all of it is in the browser", yes(one), one);
    st.mode = "down"; await p.reload(); await ready(p); await wait(800); const two = right(await loc(p)); ok("and after a refresh", yes(two), two); st.mode = "";
    st.mode = "out"; await p.reload(); await ready(p); await wait(500); st.mode = ""; await signIn(p, "club"); const l2 = await loc(p), a2 = await got("club"); ok("someone else signs in on this browser: they see none of it and get none of it", !JSON.parse(l2["fm-trades"] || "[]").length && !JSON.parse(l2["fm-sell"] || "[]").length && !JSON.parse(a2["fm-trades"] || "[]").length && !JSON.parse(a2["fm-sell"] || "[]").length, [(l2["fm-trades"] || "").length, (a2["fm-trades"] || "").length]);
    await signIn(p, "member"); let a3 = right(await got("member")); for (let i = 0; i < 80 && !yes(a3); i++) { await wait(200); a3 = right(await got("member")); } const l3 = right(await loc(p)); ok("the first player again: every trade, position, sell list line, watched item and setting is there once, in the browser and on the account", yes(l3) && yes(a3), [l3, a3]); await c.close();
  },
  // a new alert: what's typed survives a reload, for this player only, and it is never saved twice
  async newalert() {
    const rig = await makeRig({}), st = { who: "club", mode: "" }, c = await browser(rig, st), p = await c.newPage(), mine = async () => ((await (await rig.call("/me/alerts", "club")).json()).alerts || []);
    const form = async (go) => { await go(); await p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview, null, { timeout: 60000 }); const o = p.locator("#ip button", { hasText: "Stat alert" }).first(); await o.waitFor(); await wait(800); await o.click(); await p.locator("#alertdlg button", { hasText: "Save alert" }).waitFor(); };
    const val = () => p.evaluate(() => [...document.querySelectorAll("#alertdlg .aform select, #alertdlg .aform input")].map((x) => x.value).join()), save = () => p.locator("#alertdlg button", { hasText: "Save alert" }).click(), said = async () => { const e = p.locator("#alertdlg .aerr"); await e.waitFor({ timeout: 6000 }).catch(() => {}); return (await e.count()) ? e.first().textContent() : ""; };
    const card = () => p.goto("https://maplefm.gg/#item=" + encodeURIComponent(B), { waitUntil: "load" }); await card(); await p.locator("#ip button", { hasText: "Stat alert" }).first().waitFor({ timeout: 20000 }).catch(() => {});
    await form(() => p.reload()); const empty = await val();
    await p.locator("#alertdlg button", { hasText: "+ another stat" }).click(); await p.locator("#alertdlg .astat input").nth(0).fill("9"); await p.locator("#alertdlg .astat select").nth(2).selectOption({ index: 1 }); await p.locator("#alertdlg .astat input").nth(1).fill("4"); await p.locator("#alertdlg .arow2 select").selectOption("clean"); await p.locator("#alertdlg .arow2 input").fill("2m");
    const typed = await val(); st.mode = "off"; await save(); const s = await said(); ok("a new alert, no connection: the page can't tell, and says to reload and see", /^Club FM didn't answer\. Reload to see if it went through before you try again\.$/.test(s) && !(await mine()).length, s);
    st.mode = ""; await form(() => p.reload()); ok("reloaded: everything typed is still there", typed !== empty && (await val()) === typed, [typed, await val()]);
    st.who = "admin"; await form(() => p.reload()); ok("someone else signs in here: the form is empty", (await val()) === empty, await val()); st.who = "club"; await form(() => p.reload()); ok("the first player signs in again: it is still there", (await val()) === typed, await val());
    st.mode = "deaf"; st.dark = true; await save(); const t = await said(); ok("saved, the answer lost, and the page can't look: it says to reload and see", /Reload to see/.test(t) && (await mine()).length === 1, t);
    st.mode = ""; await p.locator("#alertdlg .arow2 input").fill("3m"); await save(); await wait(900); ok("pressed again with another price: still one alert, with the new price", (await mine()).length === 1 && (await mine())[0].max === 3e6, await mine());
    st.dark = false; await form(() => p.reload()); ok("reloaded: the alert is listed once and the form is empty", (await val()) === empty && (await p.locator("#alertdlg .arow").count()) === 1, await val()); await c.close();
  },
  async works() {
    const { rig, p } = await start(); ok("a save that works shows no warning", (await acct(rig)) === A && (await sees(p)) === "" && !(await p.locator("#signpill.unsaved").count()), [await acct(rig), await sees(p)]);
  },
  // the connection fails, the server fails, saving is paused: seen, kept, tried again
  async failed() {
    for (const mode of ["off", "down", "paused"]) {
      const { rig, st, c, p } = await start(); st.mode = mode; await trade(p, B); const s = await until(p, /Not saved/);
      ok(mode + ": the warning is in view, says where the change is, and the change is there", /^Not saved to your account yet/.test(s) && /Changes to your trades are kept in this browser/.test(s) && (await here(p)) === B + "," + A && (await acct(rig)) === A, [s, await here(p), await acct(rig)]);
      ok(mode + ": the name at the top says it too", /Not saved/.test(await p.evaluate(() => getComputedStyle(document.getElementById("signpill"), "::after").content)), 0);
      await p.evaluate(() => scrollTo(0, document.body.scrollHeight)); await wait(400); ok(mode + ": still in view at the foot of the page, and nothing lies under it", /^Not saved/.test(await sees(p)) && await p.evaluate(() => { const e = document.getElementById("savebar").getBoundingClientRect(), l = [...document.querySelectorAll("footer, .clubfoot, nav.toplinks")].filter((x) => x.offsetHeight).pop(); return !l || l.getBoundingClientRect().bottom <= e.top + 1; }), await sees(p));
      await press(p, "Try again"); ok(mode + ": Try again while it still fails says so, and never says saved", /^Still not saved/.test(await until(p, /^Still/)), await sees(p));
      st.mode = ""; await press(p, "Try again"); const w = await until(p, /Saved to your account/); ok(mode + ": Try again when it works: saved, once, and only then does it say so", w === "Saved to your account" && (await acct(rig)) === B + "," + A && (await here(p)) === B + "," + A, [w, await acct(rig)]);
      await wait(4600); ok(mode + ": then the bar leaves", (await sees(p)) === "" && !(await p.locator("#signpill.unsaved").count()), await sees(p)); await c.close();
    }
  },
  // no tap needed: the page tries by itself, and says so when it worked
  async alone() {
    const { rig, st, p } = await start(); st.mode = "down"; await trade(p, B); await until(p, /Not saved/); st.mode = ""; const w = await until(p, /Saved to/, 26000); ok("it is saved without a tap", w === "Saved to your account" && (await acct(rig)) === B + "," + A, [w, await acct(rig)]);
  },
  async offline() {
    const { rig, st, c, p } = await start(); st.mode = "off"; await c.setOffline(true); await trade(p, B); const s = await until(p, /offline/); ok("offline: it says so", /^You're offline/.test(s) && /kept in this browser/.test(s) && (await here(p)) === B + "," + A, s);
    st.mode = ""; await c.setOffline(false); const w = await until(p, /Saved to/, 12000); ok("back online: saved at once, without a tap", w === "Saved to your account" && (await acct(rig)) === B + "," + A, [w, await acct(rig)]);
  },
  // the answer is lost: the page can't know, so it doesn't say saved, and trying again doesn't save it twice
  async lostanswer() {
    const { rig, st, p } = await start(); st.mode = "deaf"; await trade(p, B); const s = await until(p, /Not saved/); st.mode = ""; await press(p, "Try again"); await until(p, /Saved to/);
    ok("the answer to a save is lost: a warning, and after Try again the trade is there once", /^Not saved/.test(s) && (await acct(rig)) === B + "," + A && (await here(p)) === B + "," + A, [s, await acct(rig), await here(p)]);
  },
  async toobig() {
    const { rig, st, p } = await start(); st.mode = "big"; await trade(p, B); const s = await until(p, /no room/); ok("the account refuses it as too much: said, and kept", /only in this browser/.test(s) && (await here(p)) === B + "," + A, s);
    const [d] = await Promise.all([p.waitForEvent("download"), press(p, "Download a copy")]), f = fs.readFileSync(await d.path(), "utf8"); ok("the copy holds every trade", f.includes(A) && f.includes(B) && /^list,date,item/.test(f), f);
    st.mode = ""; await press(p, "Try again"); ok("and once it fits it is saved", /Saved to/.test(await until(p, /Saved to/)) && (await acct(rig)) === B + "," + A, await acct(rig));
  },
  async signedout() {
    const { rig, st, c, p } = await start(); st.mode = "out"; await trade(p, B); let s = await until(p, /signed out/); ok("the sign-in ended: said, with a way back in, and the change is kept", /^You're signed out/.test(s) && (await p.getAttribute("#savebar a", "href")).includes("/login") && (await here(p)) === B + "," + A, s);
    await p.reload(); await ready(p); s = await until(p, /signed out/); ok("the same after a refresh", /^You're signed out/.test(s) && (await here(p)) === B + "," + A, s);
    st.mode = ""; await p.reload(); await ready(p); for (let i = 0; i < 40 && (await acct(rig)) === A; i++) await wait(200); ok("signed in again: it arrives", (await acct(rig)) === B + "," + A && !/signed out/.test(await sees(p)), [await acct(rig), await sees(p)]); await c.close();
  },
  // signing out on purpose isn't a fault, unless a change is still waiting
  async signout() {
    const { st, c, p } = await start(); await p.evaluate(() => document.getElementById("m-acct").click()); await wait(700); await trade(p, B); await wait(3200); ok("signed out on purpose: no warning", (await sees(p)) === "", await sees(p)); await p.reload(); await ready(p); await trade(p, C); await wait(3200); ok("nor after a refresh", (await sees(p)) === "", await sees(p)); await c.close();
    const two = await start(); two.st.mode = "down"; await trade(two.p, B); await until(two.p, /Not saved/); two.st.mode = ""; await two.p.evaluate(() => document.getElementById("m-acct").click()); const s = await until(two.p, /signed out/); ok("signed out with a change still waiting: said", /^You're signed out/.test(s) && /only in this browser/.test(s), [s, st.mode]);
  },
  // signing out can't drop a change that isn't in the account yet: it waits in this browser, never goes to someone
  // else who signs in there, and reaches its own account at the next sign-in. With no connection, no answer, and one on its way
  async signoutkeeps() {
    const acctOf = async (rig, who) => { const s = (await (await rig.call("/me/settings", who)).json()).settings || {}; return JSON.parse(s["fm-trades"] || "[]").map((t) => t.i).sort().join(); }, both = [A, B].sort().join();
    const signIn = async (p, st, who) => { st.who = who; await p.reload(); await ready(p); await wait(1500); await ready(p); }, out = (p) => p.evaluate(() => document.getElementById("m-acct").click());
    for (const mode of ["down", "paused", "timer"]) {
      const { rig, st, c, p } = await start(); if (mode !== "timer") st.mode = mode; await trade(p, B); if (mode !== "timer") await until(p, /Not saved/); st.mode = ""; await out(p); const s = await until(p, /signed out/);
      ok(mode + ": signed out before it was saved: said, and the change is still in this browser", /^You're signed out/.test(s) && (await here(p)) === both && st.who === "visitor", [s, await here(p)]);
      await signIn(p, st, "club"); ok(mode + ": someone else signs in here: they don't see it, and it isn't put in their account", (await here(p)) === "" && (await acctOf(rig, "club")) === "", [await here(p), await acctOf(rig, "club")]);
      await trade(p, C); for (let i = 0; i < 60 && (await acctOf(rig, "club")) !== C; i++) await wait(150); await out(p); await wait(700);
      await signIn(p, st, "member"); for (let i = 0; i < 60 && (await acct(rig)) !== both; i++) await wait(150);
      ok(mode + ": the first player signs in again: the change is back, and in their account", (await here(p)) === both && (await acct(rig)) === both && (await acctOf(rig, "club")) === C, [await here(p), await acct(rig), await acctOf(rig, "club")]); await c.close();
    }
    const { rig, st, c, p } = await start(); st.mode = "off"; await trade(p, B); await until(p, /Not saved/); await out(p); await wait(700); st.mode = ""; await p.close(); const q = await open(c); for (let i = 0; i < 60 && (await acct(rig)) !== both; i++) await wait(150);
    ok("signing out with no connection: nothing is lost, page closed and opened again", (await here(q)) === both && (await acct(rig)) === both, [await here(q), await acct(rig)]); await c.close();
  },
  // the page used to look signed out, and say nothing, when the server couldn't be reached as it opened
  async unreachable() {
    for (const mode of ["off", "nome"]) {
      const { rig, st, c, p } = await start(); st.mode = mode; await p.reload(); await ready(p); await wait(500); const quiet = await sees(p); await trade(p, B); const s = await until(p, /Not saved/); ok(mode + ": the account can't be reached as the page opens: quiet until something changes, then said", quiet === "" && /^Not saved/.test(s) && (await here(p)) === B + "," + A, [quiet, s]);
      st.mode = ""; st.slow = 900; await press(p, "Try again"); const said = []; for (let i = 0; i < 60 && !/^Saved/.test(said[said.length - 1] || ""); i++) { const x = await sees(p); if (x !== said[said.length - 1]) said.push(x); await wait(60); } st.slow = 0; ok(mode + ": and doesn't call it failed while it is on its way", !said.some((x) => /^Still/.test(x)), said);
      const w = await until(p, /^Saved to/); ok(mode + ": Try again signs in and saves; it says saved only then", w === "Saved to your account" && (await acct(rig)) === B + "," + A, [w, await acct(rig)]); await c.close();
    }
  },
  // a browser with no room: the one case where the change is really lost
  async full() {
    const { rig, c, p } = await start(); await p.evaluate(() => { let s = "x".repeat(1 << 20), n = 0; while (s.length) { try { localStorage.setItem("junk" + n++, s); } catch (e) { s = s.slice(0, s.length >> 1); } } });
    await trade(p, B); const s = await until(p, /out of space/); ok("no room: said, and that it will be lost", /lost if you close/.test(s) && (await here(p)) === A, s);
    let asked = ""; p.on("dialog", (d) => { asked = d.type(); d.accept(); });
    const [d] = await Promise.all([p.waitForEvent("download"), press(p, "Download a copy")]), f = fs.readFileSync(await d.path(), "utf8"); ok("the copy holds the trade that has nowhere to go", f.includes(B) && f.includes(A), f);
    await press(p, "Try again"); ok("still no room: said again", /^Still not saved/.test(await until(p, /^Still/)), await sees(p));
    await p.evaluate(() => { for (const k of Object.keys(localStorage)) if (/^junk/.test(k)) localStorage.removeItem(k); }); await press(p, "Try again"); const w = await until(p, /^Saved/); for (let i = 0; i < 40 && (await acct(rig)) === A; i++) await wait(200);
    ok("room again: kept in the browser, and in the account", /^Saved/.test(w) && (await here(p)) === B + "," + A && (await acct(rig)) === B + "," + A, [w, await here(p), await acct(rig)]);
    await p.evaluate(() => { localStorage.setItem("fm-qguide", "x".repeat(600000)); let s = "x".repeat(1 << 20), n = 0; while (s.length) { try { localStorage.setItem("junk" + n++, s); } catch (e) { s = s.slice(0, s.length >> 1); } } }); await trade(p, C); await wait(3500);
    ok("the quest guide's spare copy makes way: nothing to warn about", (await sees(p)) !== undefined && !/out of space/.test(await sees(p)) && (await here(p)).includes(C) && (await acct(rig)).includes(C), [await sees(p), await here(p)]); await c.close(); void asked;
  },
  // the file holds all that was typed in: trades, the sell list, and the watchlist with its alert prices
  async copy() {
    const { st, p } = await start(); await p.evaluate((n) => { const t = Date.UTC(2026, 11, 1); localStorage.setItem("fm-sell", JSON.stringify([{ i: n[2], q: 7, t }])); localStorage.setItem("fm-watch", JSON.stringify({ [n[1]]: { t, under: 1234567, underT: "1,234,567" }, [n[2]]: { t } })); }, [A, B, C]); await p.reload(); await ready(p); await wait(1500);
    st.mode = "big"; await trade(p, B); await until(p, /no room/); const [d] = await Promise.all([p.waitForEvent("download"), press(p, "Download a copy")]), f = fs.readFileSync(await d.path(), "utf8"), day = "2026-12-01T00:00:00.000Z";
    const rows = f.split("\n"), want = ["to sell," + day + "," + C + ",,7,,", "watchlist," + day + "," + B + ",,,1234567,", "watchlist," + day + "," + C + ",,,,"];   // the last column is the world: only a trade, or an alert set in one, has it
    ok("the copy holds both trades with what was paid and their world, the sell list, and the alert price", rows.length === 6 && [A, B].every((n) => rows.some((r) => r.startsWith("trades,") && r.endsWith("," + n + ",buy,1,1000000,Windia"))) && want.every((r) => rows.includes(r)), f);
  },
  // two tabs of one browser: when one of them gets it saved, the other stops warning
  async tabs() {
    const { rig, st, c, p } = await start(), q = await open(c); st.mode = "down"; await trade(p, B); await until(p, /Not saved/); st.mode = ""; await q.bringToFront(); await trade(q, C); const all = [A, B, C].sort().join(); for (let i = 0; i < 80 && (await acct(rig)) !== all; i++) await wait(150);
    ok("the other tab's save takes this tab's trade along", (await acct(rig)) === all, await acct(rig)); const w = await until(p, /^Saved|^$/, 9000); await wait(4700); const e = await sees(p);
    ok("the other tab saved it: this one stops warning, and it doesn't come back", /^Saved to your account$|^$/.test(w) && e === "", [w, e]);
  },
  // two devices: Try again brings both changes together and drops neither
  async devices() {
    const { rig, st, p } = await start(), s2 = { who: "member", mode: "" }, q = await open(await browser(rig, s2)); st.mode = "off"; await trade(p, B); await until(p, /Not saved/); await trade(q, C); for (let i = 0; i < 40 && !(await acct(rig)).includes(C); i++) await wait(200);
    st.mode = ""; await press(p, "Try again"); await until(p, /^Saved/); ok("Try again keeps what another device saved meanwhile", (await acct(rig)) === [A, B, C].sort().join() && (await here(p)) === [A, B, C].sort().join(), [await acct(rig), await here(p)]);
  },
  async hammer() {
    const { rig, st, p } = await start(); st.mode = "down"; await trade(p, B); await until(p, /Not saved/); st.mode = ""; st.slow = 400; st.asked = []; await p.evaluate(() => { for (let i = 0; i < 12; i++) { const x = document.querySelector("#savebar .sbtn"); if (x) x.click(); } }); ok("while it is on its way the button says Trying", /Trying/.test(await sees(p)), await sees(p)); await until(p, /^Saved/); await wait(1500);
    ok("twelve quick taps are one save", st.asked.filter((m) => m === "POST").length === 1 && (await acct(rig)) === B + "," + A, st.asked);
  },
  // a connection that hangs says neither yes nor no
  async hang() {
    const { rig, st, p } = await start(); st.mode = "hang"; const t = Date.now(); await trade(p, B); const s = await until(p, /Not saved/, 20000), ms = Date.now() - t; ok("no answer at all: said within 15 seconds, not never", /^Not saved/.test(s) && ms < 15000 && (await here(p)) === B + "," + A, [s, ms]);
    await press(p, "Try again"); ok("Try again while it still hangs: an answer comes, and it isn't saved", /^Still not saved/.test(await until(p, /^Still/, 15000)), await sees(p));
    st.mode = ""; await press(p, "Try again"); const w = await until(p, /^Saved/, 12000); ok("once it answers: Try again doesn't wait for the one that hangs, and it is saved once", w === "Saved to your account" && (await acct(rig)) === B + "," + A, [w, await acct(rig)]);
    st.mode = "hang"; await p.reload().catch(() => {}); await ready(p); await trade(p, C); const o = await until(p, /Not saved/, 20000); ok("the page opened while nothing answers: a change is still said", /^Not saved/.test(o) && (await here(p)).includes(C), o); (st.held || []).forEach((f) => f());
  },
  // the server never answers a save, for more than a minute: the page gives that one up by itself, so later changes aren't
  // stuck behind it. Takes a minute and a half, so only once
  async givesup() {
    if (phone) return; const { rig, st, p } = await start(); st.mode = "hang"; await trade(p, B); await until(p, /Not saved/, 20000); st.mode = ""; await trade(p, C); const all = [A, B, C].sort().join(), t = Date.now();
    for (; Date.now() - t < 110000 && (await acct(rig)) !== all;) await wait(300); ok("a save that never gets an answer is given up, and both changes are saved without a tap", (await acct(rig)) === all, [await acct(rig), Math.round((Date.now() - t) / 1000)]);
    ok("and it says saved", /^Saved|^$/.test(await until(p, /^Saved|^$/, 6000)), await sees(p));
  },
  // which lists, in words
  async names() {
    const { st, p } = await start(); st.mode = "down"; await p.evaluate(() => { localStorage.setItem("fm-watch", JSON.stringify({ "Pan Lid": { p: 5, t: Date.now() } })); syncTouch("fm-watch"); }); let s = await until(p, /Not saved/); ok("only the watchlist waits: it says the watchlist, and not the trades", /Changes to your watchlist are kept/.test(s) && !/trades/.test(s), s);
    await trade(p, B); s = await until(p, /trades/); ok("and then a trade: both", /Changes to your trades and watchlist are kept/.test(s), s);
    await p.evaluate(() => { localStorage.setItem("fm-sell", JSON.stringify([{ i: "Pan Lid", q: 1, t: Date.now() }])); syncTouch("fm-sell"); }); s = await until(p, /sell list/); ok("three lists in one line, and the page still grows with it", /trades, sell list and watchlist/.test(s) && await p.evaluate(() => parseFloat(getComputedStyle(document.body).paddingBottom) >= document.getElementById("savebar").offsetHeight - 1), s);
  },
  // what else a player sets: the ranking name, the club code, a setting
  async settings() {
    for (const [k, v, say] of [["fm-me", "SynthName", "ranking name"], ["fm-club", "synthetic-code", "club code"], ["fm-night", "true", "settings"]]) { const { rig, st, c, p } = await start(); st.mode = "down"; await p.evaluate(([a, b]) => { localStorage.setItem(a, b); syncTouch(a); }, [k, v]); const s = await until(p, /Not saved/); if (!/Not saved/.test(s)) { ok("a change to the " + say + " that isn't saved is said", false, s); await c.close(); continue; } st.mode = ""; await press(p, "Try again"); await until(p, /^Saved/);
      ok("a change to the " + say + " that isn't saved is said, and saved with Try again", new RegExp("Changes to your " + say + " are kept").test(s) && (await (await rig.call("/me/settings", "member")).json()).settings[k] === v, s); await c.close(); }
  },
  // saved is about everything: not while a newer change is still on its way
  async newer() {
    const { rig, st, p } = await start(); st.mode = "down"; await trade(p, B); await until(p, /Not saved/); st.mode = ""; st.slow = 2500; st.asked = []; await press(p, "Try again"); for (let i = 0; i < 60 && !st.asked.includes("POST"); i++) await wait(50); await trade(p, C); let early = "";
    for (let i = 0; i < 90; i++) { const [s, l] = await p.evaluate(() => [document.getElementById("savebar").textContent, localStorage.getItem("fm-trades-base") || ""]), n = JSON.parse(l || "[]").length; if (/^Saved/.test(s) && n < 3) early = s + " " + n; if (n === 3) break; await wait(60); }
    st.slow = 0; for (let i = 0; i < 40 && !(await acct(rig)).includes(C); i++) await wait(150); ok("a newer change is still on its way: it doesn't say saved", early === "" && (await acct(rig)) === [A, B, C].sort().join(), [early, await acct(rig)]);
  },
  // another tab's save says nothing about a change that is only in this one
  async othertab() {
    const { st, p } = await start(); st.mode = "down"; await trade(p, B); await until(p, /Not saved/); await p.evaluate(() => dispatchEvent(new StorageEvent("storage", { key: "fm-sync-at", newValue: "1" }))); await wait(300); ok("another tab saved something else: the warning stays", /^Not saved/.test(await sees(p)), await sees(p));
  },
  // signed in, but the lists can't be read as the page opens
  async noread() {
    const { rig, st, c, p } = await start(); st.mode = "down"; await trade(p, B); await until(p, /Not saved/); st.mode = "noread"; await still(p); await p.reload(); await ready(p); const s = await until(p, /Not saved/); st.mode = ""; const w = await until(p, /^Saved/, 26000); ok("a change waits and the account can't be read: said, and saved by itself later", /^Not saved/.test(s) && w === "Saved to your account" && (await acct(rig)) === B + "," + A, [s, w]);
    st.mode = "noread"; await p.reload(); await ready(p); await wait(300); const quiet = await sees(p), other = await open(await browser(rig, { who: "member", mode: "" })); await trade(other, C); for (let i = 0; i < 60 && !(await acct(rig)).includes(C); i++) await wait(150); st.mode = ""; for (let i = 0; i < 150 && !(await here(p)).includes(C); i++) await wait(200); ok("nothing waits: no warning, and it is read again by itself", quiet === "" && (await here(p)).includes(C), [quiet, await here(p)]); await c.close();
  },
  // closed and opened again, in a long outage, and back after days in which another device went on
  async reopen() {
    const { rig, st, c, p } = await start(); st.mode = "down"; await trade(p, B); await until(p, /Not saved/); ok("a new failure doesn't say since when, but the time is noted", !/since/.test(await sees(p)) && await p.evaluate(() => Math.abs(Date.now() - Number(localStorage.getItem("fm-unsent-at"))) < 6e4), await sees(p)); await p.close();
    const q = await open(c); let s = await until(q, /Not saved/); ok("closed and opened again: the change is there, and so is the warning, with nothing tapped", /^Not saved/.test(s) && (await here(q)) === B + "," + A, s);
    await q.evaluate(() => localStorage.setItem("fm-unsent-at", String(Date.now() - 36e5 * 3))); await q.reload(); await ready(q); s = await until(q, /since/); ok("hours later: since when", /We keep trying\. Waiting since (\d+:\d\d|\w+ \d+)/.test(s), s); ok("and it is all in view", !/^\(/.test(s) && await q.evaluate(() => { const e = document.querySelector("#savebar p"); return e.scrollWidth <= e.clientWidth + 1; }), s);
    await q.close(); const s2 = { who: "member", mode: "" }, other = await open(await browser(rig, s2)); await trade(other, C); for (let i = 0; i < 60 && !(await acct(rig)).includes(C); i++) await wait(150);
    const r = await c.newPage(); st.mode = "off"; await r.goto("https://maplefm.gg/#positions"); await ready(r); await r.evaluate(() => { const old = String(Date.now() - 864e5 * 9); localStorage.setItem("fm-unsent-at", old); localStorage.setItem("fm-sync-at", String(Math.min(Number(localStorage.getItem("fm-sync-at")), Number(old)))); }); await r.reload(); await ready(r); s = await until(r, /since/); ok("days later: the day", /Waiting since \w+ \d+\./.test(s), s);
    st.mode = ""; await press(r, "Try again"); const w = await until(r, /^Saved/); ok("back after nine days: this change and what the other device saved since are both there, once", w === "Saved to your account" && (await acct(rig)) === [A, B, C].sort().join() && (await here(r)) === [A, B, C].sort().join(), [w, await acct(rig), await here(r)]);
    ok("saved: the time is forgotten", await r.evaluate(() => localStorage.getItem("fm-unsent-at")) === null);
  },
  // the tab was in the background for long: tried at once when the player looks at it again
  async lookback() {
    const { rig, st, p } = await start(); st.mode = "down"; await trade(p, B); await until(p, /Not saved/); await press(p, "Try again"); await until(p, /^Still/); await wait(400); st.mode = ""; await p.evaluate(() => { window.syncTouch = () => {}; const n = Date.now; Date.now = () => n() + 36e5; Object.defineProperty(document, "hidden", { get: () => false, configurable: true }); document.dispatchEvent(new Event("visibilitychange")); });
    const w = await until(p, /^Saved/, 6000); ok("back in the tab after an hour: saved without a tap", w === "Saved to your account" && (await acct(rig)) === B + "," + A, [w, await acct(rig)]);
  },
  // what a screen reader is given: a line that is on the page from the start, with new words for every new state
  async spoken() {
    const { st, p } = await start(), say = () => p.evaluate(() => { const e = document.getElementById("savesay"); return [e.getAttribute("role"), getComputedStyle(e).display !== "none" && getComputedStyle(e).visibility !== "hidden", e.textContent]; }); let v = await say(); ok("the line is there before anything fails, and empty", v[0] === "alert" && v[1] && v[2] === "", v);
    await p.evaluate(() => { window.__said = []; new MutationObserver(() => { const t = document.getElementById("savesay").textContent; if (t) __said.push(t); }).observe(document.getElementById("savesay"), { childList: true, characterData: true, subtree: true }); });
    st.mode = "down"; await trade(p, B); await until(p, /Not saved/); await wait(200); await press(p, "Try again"); await until(p, /^Still/); await wait(300); await press(p, "Try again"); await until(p, /Trying/); await until(p, /^Still/); await wait(1200); st.mode = ""; await press(p, "Try again"); await until(p, /^Saved/); await wait(300);
    const l = await p.evaluate(() => __said); ok("failed, still failed twice, saved: each is spoken, and nothing else", l.length === 4 && /^Not saved to your account yet\. Changes to your trades are kept/.test(l[0]) && /^Still not saved/.test(l[1]) && /^Still not saved/.test(l[2]) && /^Saved to your account/.test(l[3]), l);
    ok("the strip has a name, and its buttons too", await p.evaluate(() => { const e = document.getElementById("savebar"); return e.getAttribute("role") === "region" && !!e.getAttribute("aria-label"); }));
  },
  // closing it: gone until the next change that isn't saved. The mark beside the name stays
  async close() {
    const { st, p } = await start(); st.mode = "down"; await trade(p, B); await until(p, /Not saved/); await p.click("#savebar .sbx"); ok("closed: the bar goes, the mark beside the name stays", (await sees(p)) === "" && (await p.locator("#signpill.unsaved").count()) === 1, await sees(p)); await trade(p, C); ok("the next change that isn't saved brings it back", /^Not saved/.test(await until(p, /Not saved/)), await sees(p));
    // by keyboard: focus stays in the bar through a failed try
    await p.focus("#savebar .sbtn"); await p.keyboard.press("Enter"); await until(p, /^Still/); ok("by keyboard: after a try the focus is still on the button", await p.evaluate(() => document.activeElement.textContent === "Try again"), await p.evaluate(() => document.activeElement.outerHTML.slice(0, 90)));
  },
};
const want = process.argv.slice(2), names = Object.keys(CASES).filter((n) => !want.length || want.includes(n));
for (phone of [false, true].filter((x) => process.env.PHONE == null || x === (process.env.PHONE === "1"))) for (id of names) try { await CASES[id](); } catch (e) { ok("ran to its end", false, String(e.message).slice(0, 400)); } finally { for (const c of b.contexts ? b.contexts() : []) await c.close().catch(() => {}); }
await b.close(); console.log(fails ? fails + " failed" : "all ok"); process.exit(fails ? 1 : 0);
