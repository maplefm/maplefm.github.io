// Every button that saves something for a player says so when it didn't save, close to where it was pressed, keeps what
// was typed, can be pressed again, and only says "saved" once the server has (the standard of
// the save warning, "for every feature that saves player information"). Real pages, a made-up server, made-up people.
// The price board's lists and the quest log have their own: save-warning.mjs, saved-quests.mjs.
//
//   NODE_PATH=$(npm root -g) node tests/save-everywhere.mjs [case ...]
//   PAGE_ROOT=<checkout>  that checkout's pages     ENGINE=firefox|webkit  another engine     PHONE=0|1  only that screen
import { createRequire } from "module"; import { fileURLToPath } from "url"; import fs from "fs"; import path from "path";
const HERE = path.join(path.dirname(fileURLToPath(import.meta.url)), ".."), SITE = process.env.PAGE_ROOT || HERE;
const pw = createRequire(import.meta.url)("playwright"), engine = process.env.ENGINE || "chromium";
const [PW, PH] = (process.env.SIZE || "390x844").split("x").map(Number);   // SIZE=594x368: a phone held sideways, with the menu at its side
let fails = 0, id = "", phone = false; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + id + (phone ? " (phone)" : "") + ": " + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const TYPE = { ".html": "text/html", ".css": "text/css", ".js": "application/javascript", ".png": "image/png", ".json": "application/json", ".webp": "image/webp" };
const b = await pw[engine].launch(), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const HEAD = { "content-type": "application/json", "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true", "access-control-allow-headers": "content-type" };

// st.api(path, body) gives the server's answer: an object, or [status, object]. st.mode, for saves only: "" works, "off" no
// connection, "down" an error page, "hang" no answer at all, "deaf" the save arrives but its answer is lost, "out" signed out.
// "blind": as "deaf", and after it nothing can be read either. The made-up server refuses a repeat the way the real one does.
async function open(st, url) {
  const c = await b.newContext({ viewport: phone ? { width: PW, height: PH } : { width: 1280, height: 900 }, hasTouch: phone, isMobile: phone && engine !== "firefox" }), p = await c.newPage();
  p.setDefaultTimeout(6000); await p.clock.install(/^contribute/.test(url) ? { time: "2026-12-30T17:00:00Z" } : undefined);   // the Earn page on a day with pay and crews (tests/pay-end.cjs has the days after)
  await c.route(/.*/, (r) => r.abort());
  await c.route(/^https:\/\/maplefm\.gg\//, (r) => { const u = new URL(r.request().url()), f = path.join(SITE, u.pathname); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) return r.fulfill({ status: 404, body: "" }); r.fulfill({ status: 200, contentType: TYPE[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }); });
  await c.route(/live\/data\/(summary-public|prices-windia)\.json/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ rows: [{ item: "Work Gloves", typ: 1e6, kind: "sale" }] }) }));
  await c.route(/live\/data\/world\.json/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(WORLD) }));
  await c.route(/^https:\/\/api\.maplefm\.gg\//, async (route) => {
    const q = route.request(), u = new URL(q.url()), post = q.method() === "POST", say = (s, o) => route.fulfill({ status: s, headers: HEAD, body: typeof o === "string" ? o : JSON.stringify(o) }).catch(() => {});
    if (q.method() === "OPTIONS") return say(204, "");
    if (/^\/(hit|speed|r)$/.test(u.pathname)) return say(204, "");
    let body; try { body = post ? JSON.parse(q.postData() || "{}") : undefined; } catch (e) { body = {}; }
    if (post) (st.sent = st.sent || []).push([u.pathname, body]);
    if (st.mode === "blind" && !post && st.lost) return route.abort();
    if (post || st.all) {
      if (st.mode === "off") return route.abort();
      if (st.mode === "down") return say(500, "error code: 1101");
      if (st.mode === "hang") return;
      if (st.mode === "out") return st.out ? say(...st.out) : say(200, { signedIn: false });
    }
    const a = await st.api(u.pathname + u.search, body, post); if (post && (st.mode === "deaf" || st.mode === "blind")) { st.lost = true; return route.abort(); }
    Array.isArray(a) ? say(a[0], a[1]) : say(a ? 200 : 404, a || {});
  });
  await p.addInitScript((o) => { for (const k of Object.keys(o)) if (localStorage.getItem(k) == null) localStorage.setItem(k, o[k]); }, st.local || {});
  p.on("pageerror", (e) => (st.errors = st.errors || []).push(String(e)));
  await p.goto("https://maplefm.gg/" + url, { waitUntil: "load" }); return p;
}
const WORLD = { at: 1797000000, built: "2026-12-01", credit: "Made-up map data.", maps: { "Town A": { id: 1, name: "Town A", region: "Victoria Island", town: true, mobs: [], portals: [] } }, mobs: {}, cabs: [], vip: [], boats: [], scrolls: {}, pots: {}, first: {}, unreleased: 0 };
// the words of a message that can really be seen: inside the window and with nothing over it
const seen = (p, sel) => p.evaluate((s) => {
  for (const e of document.querySelectorAll(s)) { const t = e.textContent.trim(); if (!t || e.hidden) continue; const r = e.getBoundingClientRect(); if (r.height < 8) continue;
    if (r.top < 0 || r.bottom > innerHeight + 1) return "(outside the window) " + t; const x = document.elementFromPoint(r.left + Math.min(30, r.width / 2), r.top + r.height / 2); return x && (e.contains(x) || x.contains(e)) ? t : "(covered) " + t; }
  return "";
}, sel);
const until = async (p, sel, re, ms = 5000) => { const t = Date.now(); let s; do { s = await seen(p, sel); if (re.test(s)) return s; await wait(60); } while (Date.now() - t < ms); return s; };
const says = (p, sel) => p.evaluate((s) => [...document.querySelectorAll(s)].some((e) => e.textContent.trim() && !e.hidden && e.closest('[role="alert"],[role="status"],[aria-live]')), sel);
const FAIL = /didn't|couldn't|not saved|nothing changed|not in your account/i, MODES = ["off", "down", "hang"];
const late = async (p, mode) => { if (mode === "hang") { await wait(300); await p.clock.fastForward(65000); } };

// ---- Earn by scanning
const CHARS = [{ ign: "MadeUpOne", world: "Windia" }, { ign: "MadeUpTwo", world: "Zenith" }];
const earn = (o = {}) => { const E = { claims: [{ week: "2026-12-11", world: "Windia", ign: "MadeUpOne", mesos: 120000, status: "open", by: "Dec 25" }], payTo: CHARS[0], in: null, asked: [{ ign: "MadeUpNew", world: "Windia" }], ...o };
  return { E, mode: "", api(u, body, post) {
    if (u === "/earn/rate") return { Windia: { per100: 5000, cap: 500000, per1kNX: 1000000 } };
    if (/^\/earn\/crew\/who/.test(u)) return { name: "Made Up Friend", code: "ABC234" };
    if (u === "/earn/status") return { signedIn: true, name: "made up", steps: { discord: true, scanner: true, character: !E.fresh }, ready: !E.fresh, scanned: !E.fresh, pending: E.fresh ? E.asked : [], chars: E.fresh ? [] : CHARS, payTo: E.fresh ? null : E.payTo, rate: { per100: 5000, cap: 500000 }, week: { mesos: 1, credits: 1, hovers: 1 }, claims: E.fresh ? [] : E.claims, board: [], crew: { code: "ZZZ999", in: E.in } };
    if (!post) return null;
    if (u === "/earn/claim") { E.claims[0].status = "claimed"; return { ok: true }; }
    if (u === "/earn/payto") { E.payTo = { ign: body.ign, world: body.world }; return { ok: true }; }
    if (u === "/earn/crew/join") { if (E.in) return [400, { error: "You're already in a crew. Message Maya in the Discord to move." }]; E.in = { name: "Made Up Friend" }; return { ok: true }; }
    if (u === "/earn/character") { if (body.mine === false) { E.asked = []; return { ok: true }; } if (!E.fresh) return [400, { error: "Your scanner hasn't read that name yet. Play on that character with your scanner running." }]; E.fresh = false; return { ok: true }; }
  } }; };
const red = (p, sel) => p.evaluate((s) => { const e = [...document.querySelectorAll(s)].find((x) => x.textContent.trim()), t = document.createElement("i"); t.style.color = "var(--no)"; e.appendChild(t); const a = getComputedStyle(e).color === getComputedStyle(t).color; t.remove(); return a; }, sel);
const PAY = "#mine .err, #claimbox .err, #paytobox .err", CREW = "#crewjoin .err", CHAR = "#a3 .err";

const CASES = {
  async claim() {
    for (const mode of MODES) {
      const st = earn(), p = await open(st, "contribute.html"); const btn = p.locator("#claimbox button"); await btn.waitFor(); await btn.scrollIntoViewIfNeeded(); st.mode = mode; await btn.click(); await late(p, mode);
      const s = await until(p, PAY, FAIL); ok(mode + ": a claim that didn't go through says so beside the button, out loud too", FAIL.test(s) && !/^\(/.test(s) && await says(p, PAY), s);
      ok(mode + ": the amount keeps its meso coin", await p.locator("#claimbox .mz").count() === 1, await p.locator("#claimbox").innerHTML());
      ok(mode + ": the keyboard is still on the button", await p.evaluate(() => (document.activeElement || {}).textContent === "Claim"), 0);
      ok(mode + ": the button works again, and the week isn't called claimed", await btn.isEnabled().catch(() => false) && !/claimed/.test(await p.textContent("#claimbox .claims")), 0);
      st.mode = ""; await btn.click().catch(() => {}); await p.waitForFunction(() => /claimed, Maya/.test(document.getElementById("claimbox").textContent), null, { timeout: 4000 }).catch(() => {});
      ok(mode + ": pressed again it is claimed, once, and the message is gone", /claimed, Maya/.test(await p.textContent("#claimbox")) && (await seen(p, PAY)) === "" && st.E.claims.length === 1, await p.textContent("#claimbox")); await p.context().close();
    }
  },
  // the server did it and its answer got lost: the page looks before it says anything, so nothing false is said and nobody
  // is told "didn't save" about something that is done. When it can't look either, it says so and doesn't guess.
  async lost() {
    const LOOK = /^Club FM didn't answer\. Reload to see if it went through before you try again\.$/;
    const world = (p, w) => p.locator("#a3 .ask").first().getByRole("radio", { name: w });   // the player says which world first; "Yes" waits for it
    const all = [
      ["claim", {}, "#claimbox button", PAY, (p) => p.click("#claimbox button"), (p) => /claimed, Maya/.test(document.getElementById("claimbox").textContent), (E) => E.claims[0].status === "claimed"],
      ["paid to", {}, "#paytobox select", PAY, (p) => p.selectOption("#paytobox select", "MadeUpTwo|Zenith"), () => { const s = document.querySelector("#paytobox select"); return s && s.value === "MadeUpTwo|Zenith"; }, (E) => E.payTo.ign === "MadeUpTwo"],
      ["crew code", {}, "#crewjoin input", CREW, async (p) => { await p.fill("#crewjoin input", "ABC234"); await p.click("#crewjoin button"); }, () => document.getElementById("crewjoin").hidden, (E) => !!E.in],
      ["Yes, that's me", { fresh: true }, "#a3 button", CHAR, async (p) => { await world(p, "Zenith").click(); await p.locator("#a3 button", { hasText: "Yes, that's me" }).click(); }, () => !document.querySelector("#a3 .ask"), (E) => !E.fresh],
      ["No", { fresh: true }, "#a3 button", CHAR, (p) => p.locator("#a3 button", { hasText: /^No$/ }).click(), () => !document.querySelector("#a3 .ask"), (E) => !E.asked.length],
    ];
    for (const [name, o, first, sel, act, shown, did] of all) {
      let st = earn(o), p = await open(st, "contribute.html"); await p.locator(first).first().waitFor(); await p.locator(first).first().scrollIntoViewIfNeeded(); st.mode = "deaf"; await act(p);
      await p.waitForFunction(shown, null, { timeout: 5000 }).catch(() => {}); await wait(300); ok(name + ": done, the answer lost: the page shows it as done and says nothing false", did(st.E) && await p.evaluate(shown) && (await seen(p, sel)) === "", [await seen(p, sel), st.E]); await p.context().close();
      st = earn(o); p = await open(st, "contribute.html"); await p.locator(first).first().waitFor(); await p.locator(first).first().scrollIntoViewIfNeeded(); st.mode = "blind"; await act(p); const s = await until(p, sel, LOOK);
      ok(name + ": and when the page can't look either: it says to reload and see, and doesn't guess", did(st.E) && LOOK.test(s) && await says(p, sel), s); await p.context().close();
    }
    const st = earn(), p = await open(st, "contribute.html"); await p.locator("#claimbox button").waitFor(); await p.locator("#claimbox button").scrollIntoViewIfNeeded(); st.all = true; st.mode = "off"; await p.context().setOffline(true); await p.click("#claimbox button"); const s = await until(p, PAY, FAIL);
    ok("the device is offline: nothing was sent, and it says it didn't save", /so that didn't save/.test(s) && !st.E.sent, s); await p.context().close();
  },
  async signedout() {
    const st = earn(), p = await open(st, "contribute.html"), btn = p.locator("#claimbox button"); await btn.waitFor(); await btn.scrollIntoViewIfNeeded(); st.mode = "out"; await btn.click(); const s = await until(p, PAY, /sign/i);
    ok("the sign-in has run out: it says to sign in again, with a link", /sign/i.test(s) && !!(await p.locator("#claimbox .err a, #mine .err a").count()), s); await p.context().close();
  },
  async payto() {
    for (const mode of MODES) {
      const st = earn(), p = await open(st, "contribute.html"), sel = p.locator("#paytobox select"); await sel.waitFor(); await sel.scrollIntoViewIfNeeded(); st.mode = mode; await sel.selectOption("MadeUpTwo|Zenith"); await late(p, mode);
      const s = await until(p, PAY, FAIL); ok(mode + ": the pay character didn't change: it says so and says who is paid", FAIL.test(s) && /MadeUpOne/.test(s) && !/^\(/.test(s) && await says(p, PAY), s);
      ok(mode + ": the list shows the character that is really paid", (await sel.inputValue()) === "MadeUpOne|Windia", await sel.inputValue());
      st.mode = ""; await sel.selectOption("MadeUpTwo|Zenith"); await p.waitForFunction(() => /MadeUpTwo on Zenith/.test(document.getElementById("setupnote").textContent), null, { timeout: 4000 }).catch(() => {});
      ok(mode + ": chosen again it changes, and the message is gone", (await sel.inputValue()) === "MadeUpTwo|Zenith" && st.E.payTo.ign === "MadeUpTwo" && (await seen(p, PAY)) === "", [await sel.inputValue(), st.E.payTo]); await p.context().close();
    }
  },
  async crew() {
    for (const mode of MODES) {
      const st = earn(), p = await open(st, "contribute.html"), inp = p.locator("#crewjoin input"), btn = p.locator("#crewjoin button"); await inp.waitFor(); await inp.fill("ABC234"); st.mode = mode; await btn.click(); await late(p, mode);
      const s = await until(p, CREW, FAIL); ok(mode + ": joining a crew didn't go through: it says so", FAIL.test(s) && !/^\(/.test(s) && await says(p, CREW), s); ok(mode + ": the code is still there", (await inp.inputValue()) === "ABC234", 0);
      st.mode = ""; await btn.click(); await p.waitForFunction(() => document.getElementById("crewjoin").hidden, null, { timeout: 4000 }).catch(() => {}); ok(mode + ": pressed again they're in", !!st.E.in && await p.evaluate(() => document.getElementById("crewjoin").hidden), st.E.in); await p.context().close();
    }
    const st = earn({ fresh: true }), p = await open(st, "contribute.html"), inp = p.locator("#crewjoin input"); await inp.waitFor(); await inp.pressSequentially("ABC"); await p.clock.fastForward(31000); await wait(500);
    ok("the page looks for news twice a minute: a half-typed code stays", (await inp.inputValue()) === "ABC", await inp.inputValue()); await p.context().close();
  },
  // what's typed or picked survives a reload, for this player only, and is gone once it's done
  async drafts() {
    const st = earn(), p = await open(st, "contribute.html"), inp = p.locator("#crewjoin input"), base = st.api; let who = "made up"; st.api = (u, body, post) => { const a = base(u, body, post); return u === "/earn/status" ? { ...a, name: who } : a; };
    await inp.waitFor(); await inp.fill("ABC234"); st.mode = "off"; await p.locator("#crewjoin button").click(); await until(p, CREW, FAIL); await p.reload(); await inp.waitFor(); ok("a crew code that didn't go through is still there after a reload", (await inp.inputValue()) === "ABC234", await inp.inputValue());
    who = "someone else"; await p.reload(); await inp.waitFor(); ok("someone else signs in here: they don't see it", (await inp.inputValue()) === "", await inp.inputValue()); who = "made up"; await p.reload(); await inp.waitFor(); ok("the first player again: it is there", (await inp.inputValue()) === "ABC234", await inp.inputValue());
    st.mode = "blind"; await p.locator("#crewjoin button").click(); await until(p, CREW, /Reload to see/); st.mode = ""; st.lost = false; await p.reload(); await p.waitForFunction(() => /MadeUp|Made Up Friend/.test(document.body.textContent) && document.getElementById("crewjoin").hidden).catch(() => {}); ok("joined with the answer lost: after the reload they're in, once", await p.evaluate(() => document.getElementById("crewjoin").hidden) && st.sent.filter((x) => x[0] === "/earn/crew/join").length === 2 && !!st.E.in, st.sent); await p.context().close();
    const s2 = earn({ fresh: true }), q = await open(s2, "contribute.html"), zen = q.locator("#a3 .ask").first().getByRole("radio", { name: "Zenith" }), on = () => zen.getAttribute("aria-checked"); await zen.waitFor(); const before = await on(); await zen.click(); s2.mode = "off"; await q.locator("#a3 button", { hasText: "Yes, that's me" }).click(); await until(q, CHAR, FAIL); await q.reload(); await zen.waitFor(); ok("the world picked for a character is still picked after a reload", before === "false" && (await on()) === "true", [before, await on()]); await q.context().close();
  },
  async character() {
    for (const which of ["Yes, that's me", "No"]) for (const mode of MODES) {
      const st = earn({ fresh: true }), p = await open(st, "contribute.html"), btn = p.locator("#a3 button", { hasText: which }).first(); await btn.waitFor(); await btn.scrollIntoViewIfNeeded(); if (which !== "No") await p.locator("#a3 .ask").first().getByRole("radio", { name: "Zenith" }).click(); st.mode = mode; await btn.click(); await late(p, mode);
      const s = await until(p, CHAR, FAIL); ok(mode + ": \"" + which + "\" didn't go through: it says so and can be pressed again", FAIL.test(s) && !/^\(/.test(s) && await says(p, CHAR) && await red(p, CHAR) && await btn.isEnabled().catch(() => false), s);
      st.mode = ""; await btn.click().catch(() => {}); await wait(500); ok(mode + ": pressed again it works", which === "No" ? !st.E.asked.length : !st.E.fresh, st.E); await p.context().close();
    }
  },

  // ---- the training page's build
  async build() {
    const B = ".est.me2", BAR = "#savebar p", ready = (p) => p.waitForFunction(() => window.fmFillBuild && window.__CDATA && document.getElementById("v-train").children.length > 0, null, { timeout: 60000 }), str = (p, v) => p.evaluate((s) => window.fmFillBuild({ str: s, updated: Date.now() }), v);
    const mk = () => { const st = { mode: "", b: null, local: { "fm-map-me": JSON.stringify({ lv: 40, cls: "Assassin" }) }, api(u, body, post) { if (u !== "/me/build") return u === "/me" ? { signedIn: true, account: { id: "1", name: "made up" } } : null; if (post) st.b = { ...body, updated: Math.floor(Date.now() / 1000) }; return post ? { ok: true, build: st.b } : { signedIn: true, id: "1", build: st.b, now: Date.now() / 1000 }; } }; return st; };
    const see = async (p) => { await p.locator(".est.me2").scrollIntoViewIfNeeded().catch(() => {}); await wait(60); };
    for (const mode of MODES) {
      const st = mk(), p = await open(st, "map.html#train"); await ready(p); await wait(600); await str(p, 44); await see(p); ok(mode + ": a build that saved says so", /saved to your account/.test(await until(p, B, /saved to your account/)) && !FAIL.test(await seen(p, B)), await seen(p, B));
      st.mode = "hang"; await str(p, 55); await wait(250); await see(p); ok(mode + ": while a change is on its way it isn't called saved to the account", !/and to your Discord account|saved to your account/i.test(await p.evaluate(() => document.querySelector(".bld").textContent)), await seen(p, B));
      if (mode !== "hang") { st.mode = mode; await p.clock.fastForward(65000); await wait(300); } else await late(p, mode);
      await see(p); const s = await until(p, BAR, FAIL); ok(mode + ": a build that didn't reach the account says so, and where it is", FAIL.test(s) && /kept in this browser/.test(s) && !/^\(/.test(s) && await until(p, B, /not in your account yet/) && (await wait(150), await p.evaluate(() => /Not saved/.test(document.getElementById("savesay").textContent))), s);
      await p.evaluate(() => scrollTo(0, document.body.scrollHeight)); await wait(200); ok(mode + ": it is in view at the foot of the page too", FAIL.test(await seen(p, BAR)) && !/^\(/.test(await seen(p, BAR)), await seen(p, BAR));
      if (mode === "off") { await p.click("#savebar button"); ok(mode + ": Try again while it still fails says so", /^Still not saved/.test(await until(p, BAR, /^Still/)), await seen(p, BAR)); }
      ok(mode + ": the change is in the browser", (await p.evaluate(() => JSON.parse(localStorage.getItem("fm-build")).str)) === 55, 0);
      st.mode = ""; const again = p.locator("#savebar button"); if (await again.count()) await again.click(); await wait(500); await see(p); ok(mode + ": Try again saves it, and only then does it say so", st.b.str === 55 && /saved to your account/.test(await until(p, B, /saved to your account/)) && /^Saved to your account$/.test(await until(p, BAR, /^Saved/)), [st.b.str, await seen(p, B), await seen(p, BAR)]);
      await p.clock.fastForward(5000); await wait(200); ok(mode + ": then the strip leaves", (await seen(p, BAR)) === "", await seen(p, BAR)); await p.context().close();
    }
    const st = mk(), p = await open(st, "map.html#train"); await ready(p); await wait(600); st.mode = "off"; await str(p, 66); await wait(400); st.mode = ""; await p.clock.fastForward(130000); await wait(600); ok("left alone it tries again by itself", st.b && st.b.str === 66, st.b && st.b.str); await p.context().close();
    const s2 = mk(); s2.mode = "off"; s2.all = true; const q = await open(s2, "map.html#train"); await q.evaluate(() => localStorage.setItem("fm-build-acct", "1")); await q.reload(); await ready(q); await str(q, 77); await wait(500); await see(q); ok("the account can't be reached at all: a known player's change isn't quietly \"saved\"", FAIL.test(await seen(q, BAR)), await seen(q, BAR));
    s2.mode = ""; await q.clock.fastForward(130000); await wait(800); ok("and it goes there when the account is back, without a reload", s2.b && s2.b.str === 77, s2.b); await q.context().close();
    const s3 = mk(); s3.api = (u) => (u === "/me/build" ? { signedIn: false } : null); const v = await open(s3, "map.html#train"); await ready(v); await str(v, 33); await wait(400); await see(v); ok("a visitor who isn't signed in sees no warning", /^Your build · saved on this device$/.test(await seen(v, B)) && (await seen(v, BAR)) === "", await seen(v, B)); await v.context().close();
  },

  async fold() {
    const st = { mode: "", local: { "fm-map-me": JSON.stringify({ lv: 40, cls: "Assassin" }), "fm-build-mode": "typical" }, api: (u) => (u === "/me/build" ? { signedIn: false } : null) }, p = await open(st, "map.html#train");
    await p.waitForFunction(() => window.__CDATA && document.querySelector(".bld .mode button"), null, { timeout: 30000 }); await p.locator(".bld .mode button", { hasText: "My build" }).click(); const f = p.locator(".bld details"); await f.waitFor(); if (!(await f.evaluate((e) => e.open))) await f.locator("summary").click(); await wait(200);
    for (const [k, v] of [["luk", "120"], ["dex", "60"]]) { await p.locator(`[data-build=${k}]`).fill(v); await p.locator(`[data-build=${k}]`).blur(); await wait(200); }
    ok("two numbers changed one after the other: the form stays open, both are kept", await f.evaluate((e) => e.open) && (await p.evaluate(() => { const b = JSON.parse(localStorage.getItem("fm-build")); return b.luk + " " + b.dex; })) === "120 60", 0); await p.context().close();
  },

  // ---- quest rewards a player reports
  async report() {
    for (const mode of MODES) {
      const got = [], st = { mode: "", api: (u, body) => { if (!body) return null; /* the header's own questions */ got.push(body); return { ok: true, status: { exp: "live" } }; } }, p = await open(st, "404.html"); await p.addScriptTag({ path: path.join(SITE, "assets/questreport.js") });
      await p.evaluate(() => { document.body.textContent = ""; document.body.appendChild(window.FMQuestReport({ id: 1001, n: "Quest A", exp: 2, meso: 0, fame: 0, get: [] }, { signed: true, acct: "https://api.maplefm.gg" })); });
      await p.click(".qrep-open"); await p.fill("#qrep-exp-1001", "77"); st.mode = mode; await p.click(".qrep-send"); await late(p, mode);
      const s = await until(p, ".qrep-msg", FAIL); ok(mode + ": a quest report that didn't go through says so, keeps the numbers and can be sent again", FAIL.test(s) && !/check the numbers/i.test(s) && (await p.inputValue("#qrep-exp-1001")) === "77" && await p.isEnabled(".qrep-send"), s);
      st.mode = ""; await p.click(".qrep-send"); ok(mode + ": sent again it is saved", /^Saved/.test(await until(p, ".qrep-msg", /^Saved/)) && got.length === 1 && got[0].exp === 77, got); await p.context().close();
    }
  },

  // ---- the player market: buy, offer, list, the owner's buttons
  async market() {
    const L = (o) => ({ id: "aaaaaaaaaa", item: "Work Gloves", price: 1000000, qty: 1, status: "active", world: "Windia", created: 1797000000, updated: 1797000000, expires: 1899999999, seller: { name: "Made Up Seller" }, ign: "MadeUpOne", offers: [], ...o });
    const me = { ok: true, ign: "MadeUpTwo", name: "made up" }, mk = (l) => { const st = { mode: "", l, api(u, body, post) { if (u.startsWith("/market?mine")) return { signedIn: true, me, listings: l.mine ? [l] : [], buying: [], offers: [], worlds: ["Windia"] }; if (u.startsWith("/market?")) return { listings: [l] }; if (!post) return Object.assign({ iAmBuyer: false, myOffers: [], reported: false }, l); st.did = (st.did || 0) + 1; return { ok: true, dm: true, listing: l, offer: {} }; } }; return st; };
    // the listing was read again and it isn't there: it didn't go through. After a long wait it may still arrive: reload and see
    const WHAT = (mode) => (mode === "hang" ? /^Club FM didn't answer\. Reload to see if it went through before you try again\.$/ : /^That didn't go through\. Try again in a minute\.$/);
    for (const mode of MODES) {
      let st = mk(L({})), p = await open(st, "market.html#l=aaaaaaaaaa"); const buy = p.locator("button.go", { hasText: /Buy it now|Tap again/ }); await buy.waitFor(); await buy.click(); st.mode = mode; await buy.click(); await late(p, mode);
      let s = await until(p, "#view .msg.err", FAIL); ok(mode + ": a purchase that didn't go through says so and the button works again", WHAT(mode).test(s) && await buy.isEnabled(), s);
      const off = p.locator("button", { hasText: "Send offer" }); await p.locator("#view form input[inputmode]").fill("900k"); await off.click(); await late(p, mode); await p.waitForFunction(() => [...document.querySelectorAll("#view button")].some((x) => x.textContent === "Send offer" && !x.disabled)).catch(() => {}); s = await until(p, "#view .msg.err", FAIL); ok(mode + ": an offer that didn't go through says so, and the price typed is still there", WHAT(mode).test(s) && await off.isEnabled() && (await p.locator("#view form input[inputmode]").inputValue()) === "900k", s); await p.context().close();
      st = mk(L({ mine: true, iAmSeller: true })); p = await open(st, "market.html#l=aaaaaaaaaa"); await p.locator("#view button", { hasText: /take it down|cancel|remove/i }).first().waitFor(); st.mode = mode; const x = p.locator("#view button", { hasText: /take it down|cancel|remove/i }).first(); await x.click(); if (!st.sent) await x.click().catch(() => {}); await late(p, mode);
      s = await until(p, "#view .msg.err", FAIL); ok(mode + ": taking a listing down didn't go through: it says so, and the button works again", FAIL.test(s) && await x.isEnabled(), s); await p.context().close();
      st = mk(L({ iAmBuyer: true, status: "sold", confirmed: 0, dealPrice: 1000000 })); p = await open(st, "market.html#l=aaaaaaaaaa"); const y = p.locator("#view button", { hasText: "Yes, I got it" }); await y.waitFor(); st.mode = mode; await y.click(); await late(p, mode);
      s = await until(p, "#view .msg.err", FAIL); ok(mode + ": \"Yes, I got it\" didn't go through: it says so, and the button works again", FAIL.test(s) && await y.isEnabled(), s); await p.context().close();
    }
  },
};
const want = process.argv.slice(2);
for (const ph of process.env.PHONE ? [process.env.PHONE === "1"] : [false, true]) { phone = ph; for (const k of want.length ? want : Object.keys(CASES)) { id = k; try { await CASES[k](); } catch (e) { ok("ran to the end", false, String(e).slice(0, 1200)); } } }
await b.close(); console.log(fails ? fails + " FAILED" : "all pass"); process.exit(fails ? 1 : 0);
