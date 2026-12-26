// The owner's admin page draws its menu as soon as the owner is known, and each part when its own answer is in: a slow
// overview must not hold back the other tabs. Serves this checkout; the Worker is mocked with made-up data.
// Run: NODE_PATH=$(npm root -g) node tests/admin-page.cjs [chromium|webkit]
const pw = require("playwright"), fs = require("fs"), path = require("path"), R = path.join(__dirname, "..");
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
// a part that never comes is a named failure and the test goes on, never a crash
const see = (p, sel, n) => p.waitForSelector(sel, { timeout: 8000 }).then(() => true, () => { ok(n, false, "never came: " + sel); return false; });
const press = (p, sel) => p.click(sel, { timeout: 4000 }).catch(() => ok("can be pressed: " + sel, false, "not there"));
const read = (p, sel) => p.innerText(sel, { timeout: 3000 }).catch(() => "");
const H = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true", "access-control-allow-headers": "Content-Type, Authorization", "content-type": "application/json" };
const HUB = { accounts: "/admin/accounts", tabs: [{ id: "site", title: "Site", blurb: "Site pages.", items: [{ name: "Live", what: "A page", page: "/admin/live/" }] }] };
const OVER = { at: Math.floor(Date.now() / 1000), nextPayday: 0, week: { start: "2026-12-21", end: "2026-12-27", credits: 12 }, claims: [], preview: { rows: [], note: "No finished week to pay yet." }, unlinked: [], rates: {}, log: [], dmOk: true, needs: [{ tab: "pay", text: "One claim to send" }],
  scanners: [{ acct: "222222222222222222", who: "Synth", username: "synth", owner: false, ign: "Synth", world: "Windia", typed: "", inDiscord: true, scanner: true, character: true, ready: true, offered: [], installs: 1, credits: 5, lastDay: "2026-12-22" }], counts: { accounts: 3, linked: 1, ready: 1, toSend: 0, toSendMesos: 0 } };
const FEED = { items: [{ id: 5, t: OVER.at, kind: "daily", title: "Morning summary", pinged: true, description: "Seen <@222222222222222222>", fields: [{ name: "A", value: "1" }, { name: "B", value: "2" }, { name: "C", value: "3" }] }], more: false, kinds: [{ id: "daily", name: "Morning", what: "x", quiet: false }], jobs: [] };
(async () => {
  const b = await pw[process.argv[2] || "chromium"].launch();
  // each answer is held back until the test lets it go: { overview: [status, body], ... }
  async function open(hash, opts = {}) {
    const c = await b.newContext(opts.phone ? pw.devices["iPhone 13"] : { viewport: { width: 1280, height: 800 } }), hold = {}, asked = {}, errs = [];
    const gate = (k) => { let go; const p = new Promise((r) => { go = r; }); hold[k] = go; return p; }, wait = { overview: gate("overview"), hub: gate("hub"), feed: gate("feed") };
    await c.route(/^https:\/\//, (r) => r.abort());
    await c.route(/^https:\/\/maplefm\.gg\/admin\/(#.*)?$/, (r) => r.fulfill({ status: 200, contentType: "text/html", body: fs.readFileSync(path.join(R, "admin/index.html")) }));
    await c.route(/^https:\/\/api\.maplefm\.gg\//, async (r) => { if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: H }); const k = new URL(r.request().url()).pathname.split("/")[2]; asked[k] = (asked[k] || 0) + 1; const [status, body] = await wait[k]; if (!status) return r.abort(); r.fulfill({ status, headers: H, body: JSON.stringify(body) }).catch(() => {}); });
    const p = await c.newPage(); if (opts.clock) await p.clock.install(); p.on("pageerror", (e) => errs.push(e.message)); await p.goto("https://maplefm.gg/admin/" + hash);
    return { c, p, hold, asked, errs, again: (k) => { wait[k] = gate(k); } };
  }
  const text = (p) => p.innerText("body");
  for (const phone of [false, true]) {
    const say = phone ? "phone: " : "computer: ", s = await open("#scanners", { phone }), p = s.p;
    ok(say + "says that it is opening", await p.isVisible("#wait") && !(await p.isVisible("#app")));
    s.hold.hub([200, HUB]); await see(p, "#side .tab", "the menu comes");
    ok(say + "the menu is there before the overview", (await p.$$("#side .tab")).length === 5 && /Loading/.test(await read(p, "#view")) && !(await p.isVisible("#wait")), await text(p));
    await press(p, "#side .tab:has-text('Site')"); ok(say + "a tab that needs no overview opens", /Site pages/.test(await read(p, "#view")));
    await press(p, "#side .tab:has-text('Home')"); ok(say + "Home already has its shortcuts", (await p.$$("#view .go")).length === 3);
    await press(p, "#side .tab:has-text('Inbox')"); s.hold.feed([200, FEED]); await see(p, ".note", "the message list comes");
    ok(say + "the inbox was asked for once", s.asked.feed === 1, s.asked);
    await press(p, ".note summary"); s.hold.overview([200, OVER]); await see(p, "#side .badge", "the menu shows what needs the owner"); await see(p, ".note:has-text('@Synth')", "the name in the message is filled in");
    ok(say + "the open message stays open, and its name is filled in", await p.$eval(".note details", (d) => d.open).catch(() => false) && /@Synth/.test(await read(p, ".note")), await read(p, ".note"));
    await press(p, "#side .tab:has-text('Scanners')"); ok(say + "the scanner list is there", /Synth · Windia/.test(await read(p, "#view")));
    ok(say + "no page errors", !s.errs.length, s.errs); await s.c.close();
  }
  let s = await open("#pay"); s.hold.hub([200, HUB]); s.hold.feed([200, FEED]); s.hold.overview([500, { error: "busy" }]); await see(s.p, "text=Try again", "a failed overview offers to try again");
  ok("a failed overview says so, and never asks for a sign-in", /Not available/.test(await read(s.p, "#fresh .pill.bad")) && /Not available[\s\S]*busy/.test(await read(s.p, "#view .gone")) && !(await s.p.isVisible("#gate")) && (await s.p.$$("#side .tab")).length === 5);
  s.again("overview"); await press(s.p, "text=Try again"); s.hold.overview([200, OVER]); await see(s.p, "text=All claimed pay is sent", "the pay part comes");
  ok("trying again brings it", s.asked.overview === 2 && s.asked.feed === 1, s.asked);
  s.again("overview"); s.again("feed"); await press(s.p, "#reload"); ok("Refresh keeps what is on the screen until the new answer", /All claimed pay is sent/.test(await text(s.p)));
  s.hold.feed([200, FEED]); s.hold.overview([200, Object.assign({}, OVER, { dmOk: false })]); ok("Refresh brings the new answer", /Off until you approve/.test(await text(s.p)) || await s.p.waitForSelector("text=Off until you approve", { timeout: 8000 }).then(() => true, () => false)); await s.c.close();
  for (const [who, st] of [["someone else", 403], ["a signed-out visitor", 401]]) {
    s = await open("#scanners"); for (const k of ["hub", "overview", "feed"]) s.hold[k]([st, { error: "admin only" }]); await see(s.p, "#gate:not([hidden])", "the sign-in note comes");
    ok(who + " sees only the sign-in note", !(await s.p.isVisible("#app")) && !(await s.p.isVisible("#wait")) && !s.errs.length, s.errs); await s.c.close();
  }
  s = await open("#scanners"); s.hold.hub([200, HUB]); await see(s.p, "#side .tab", "the menu comes"); s.hold.overview([403, {}]); await see(s.p, "#gate:not([hidden])", "the sign-in note comes"); ok("a sign-in that runs out on the way closes the page", !(await s.p.isVisible("#app"))); await s.c.close();
  // loading, up to date, old and not available each have a word and a look of their own
  const look = (p) => p.$eval("#fresh", (f) => { const x = f.firstElementChild; return (x ? x.className.replace("pill ", "") + ": " : "plain: ") + f.textContent; }).catch(() => "");
  const till = async (p, re) => { for (let i = 0; i < 80; i++) { if (re.test(await look(p))) return true; await new Promise((r) => setTimeout(r, 50)); } return false; };
  const is = async (p, n, re) => ok(n, await till(p, re), await look(p));
  s = await open("#pay", { clock: true }); s.hold.hub([200, HUB]); await see(s.p, "#side .tab", "the menu comes");
  ok("loading: a dashed card and no number", await look(s.p) === "plain: Loading" && /^Loading/.test(await read(s.p, "#view .card.wait")) && !(await s.p.$("#view .gone")), await look(s.p));
  await press(s.p, "#side .tab:has-text('Site')"); ok("a tab without numbers claims no time", await look(s.p) === "plain: ", await look(s.p)); await press(s.p, "#side .tab:has-text('Pay')");
  s.hold.overview([200, OVER]); s.hold.feed([200, FEED]); await is(s.p, "just loaded: up to date", /^plain: Updated just now$/);
  await s.p.clock.fastForward("05:00"); await is(s.p, "the age goes on by itself", /^plain: Updated 5 min ago$/);
  await s.p.clock.fastForward("06:00"); await is(s.p, "after ten minutes the numbers are called old", /^warn: Old numbers, from 11 min ago$/);
  s.again("overview"); s.again("feed"); await press(s.p, "#reload"); await is(s.p, "while refreshing it says which numbers these are", /^plain: Refreshing\. These numbers are from 11 min ago$/);
  const n0 = s.asked.overview; await press(s.p, "#reload"); ok("a second press asks nothing more", s.asked.overview === n0, s.asked);
  s.hold.overview([500, { error: "busy" }]); s.hold.feed([200, Object.assign({}, FEED, { items: [Object.assign({}, FEED.items[0], { id: 6, title: "Newer message" })] })]);
  await is(s.p, "a failed Refresh: old, and why", /^warn: Could not refresh\. Old numbers, from 11 min ago$/); ok("its numbers stay", /All claimed pay is sent/.test(await text(s.p)));
  await press(s.p, "#side .tab:has-text('Inbox')"); ok("the part that did come is new", /Newer message/.test(await text(s.p)) && /^plain: Updated/.test(await look(s.p)), await look(s.p));
  s.again("overview"); s.again("feed"); await press(s.p, "#reload"); s.hold.overview([200, OVER]); s.hold.feed([0]); await is(s.p, "the other way round: the inbox is old", /^warn: Could not refresh/); ok("its messages stay", /Newer message/.test(await text(s.p)));
  await press(s.p, "#side .tab:has-text('Pay')"); await is(s.p, "and pay is up to date again", /^plain: Updated just now$/); ok("no page errors on the way", !s.errs.length, s.errs); await s.c.close();
  s = await open("#inbox"); s.hold.hub([200, HUB]); s.hold.overview([200, OVER]); s.hold.feed([500, { error: "busy" }]); await is(s.p, "an inbox that can't be read is not available", /^bad: Not available$/);
  s.again("feed"); await press(s.p, "#view .gone button"); s.hold.feed([200, FEED]); await see(s.p, ".note", "trying the inbox again brings it"); ok("asked twice in all", s.asked.feed === 2, s.asked); await s.c.close();
  // the first question fails: nobody was refused, so no sign-in is asked for, and nothing private shows
  for (const [why, ans] of [["a server fault", [500, { error: "busy" }]], ["a bad gateway", [502, "<html>"]], ["no connection", [0]]]) {
    s = await open("#pay"); s.hold.overview([200, OVER]); s.hold.feed([200, FEED]); s.hold.hub(ans); await see(s.p, "#wait.gone", why + ": the page says so");
    ok(why + " is not a refused sign-in", /Not available/.test(await read(s.p, "#wait")) && !(await s.p.isVisible("#gate")) && !(await s.p.isVisible("#app")) && !/Synth|Morning/.test(await text(s.p)), await text(s.p));
    for (const k of ["hub", "overview", "feed"]) s.again(k); await press(s.p, "#wait button"); s.hold.hub([200, HUB]); s.hold.overview([200, OVER]); s.hold.feed([200, FEED]); await see(s.p, "text=All claimed pay is sent", why + ": trying again opens the page"); await s.c.close();
  }
  s = await open("#pay", { clock: true }); s.hold.hub([200, HUB]); s.hold.feed([200, FEED]); await see(s.p, "#view .wait", "loading"); await s.p.clock.fastForward("03:01"); await is(s.p, "an answer that never comes ends as not available", /^bad: Not available$/); await s.c.close();
  s = await open("#pay"); s.hold.hub([200, HUB]); s.hold.overview([200, OVER]); s.hold.feed([200, FEED]); await is(s.p, "open", /Updated/); s.again("overview"); s.again("feed"); await press(s.p, "#reload"); s.hold.overview([401, {}]); s.hold.feed([401, {}]);
  await is(s.p, "a sign-in that ran out makes the numbers old", /^warn: Could not refresh/); ok("and says why", /sign-in ran out/.test(await read(s.p, "#toast")), await read(s.p, "#toast")); await s.c.close();
  await b.close(); console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);
})();
