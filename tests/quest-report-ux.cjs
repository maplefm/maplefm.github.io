// Quest reward reports on the quests page (Dec 5 2026): signed out shows a sign-in pill, signed in shows the form
// filled with what the site lists now, a send posts the right body, and each answer shows a plain message. The
// trust rules are covered by tests/quest-reports.mjs.
// Run: NODE_PATH=$(npm root -g) node tests/quest-report-ux.cjs [chromium|webkit] [shots dir]
const pw = require("playwright"), fs = require("fs"), path = require("path"), R = path.join(__dirname, "..") + "/";
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : ""));
const SHOTS = process.argv[3];
const GUIDE = JSON.stringify({ items: { Apple: {}, "Red Potion": {} }, ids: {}, mobimg: {}, quests: [
  { id: 1002, n: "Roger's Apple", lv: 1, g: "Roger", gid: 3, a: "Maple Island", rep: 0, jobs: [0], pre: [], need: [], kill: [], exp: 2, meso: 0, fame: 0, get: [["Apple", 3]], end: 3, town: "Mushroom Town", seen: { fields: ["exp", "get"], date: "2026-12-03", by: "the owner, in game" } },
  { id: 2000, n: "A Second Quest", lv: 2, g: "Sam", gid: 4, a: "Maple Island", rep: 0, jobs: [0], pre: [], need: [], kill: [], exp: 10, meso: 50, fame: 0, get: [], end: 4, town: "Amherst" }] });
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".json": "application/json" };
async function open(b, signed, answer, opts) {
  const ctx = await b.newContext(opts || { viewport: { width: 1200, height: 900 } }); const sent = [];
  await ctx.route("**/*", async (r) => {
    const u = new URL(r.request().url()), J = (o, s) => r.fulfill({ status: s || 200, contentType: "application/json", headers: { "Access-Control-Allow-Origin": "http://maplefm.test", "Access-Control-Allow-Credentials": "true" }, body: JSON.stringify(o) });
    if (u.pathname === "/data/play.json") return r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ q: {}, npc: { Roger: [["Mushroom Town", "mushroom-town"]] } }) });
    if (/itemguide\.json/.test(u.pathname)) return r.fulfill({ status: 200, contentType: "application/json", body: GUIDE });
    if (u.hostname === "api.maplefm.gg") {
      if (r.request().method() === "OPTIONS") return r.fulfill({ status: 204, headers: { "Access-Control-Allow-Origin": "http://maplefm.test", "Access-Control-Allow-Credentials": "true", "Access-Control-Allow-Headers": "authorization,content-type" } });
      if (u.pathname === "/me/quests") return J(signed ? { signedIn: true, done: {}, doing: {}, level: 0 } : { signedIn: false });
      if (u.pathname === "/quest/report") { sent.push(JSON.parse(r.request().postData())); return J(answer.j, answer.s); }
      return J({ signedIn: false });
    }
    if (u.hostname !== "maplefm.test") return r.fulfill({ status: 204, body: "" });
    let f = R + u.pathname.replace(/^\//, ""); if (f.endsWith("/")) f += "index.html";
    if (!fs.existsSync(f)) return r.fulfill({ status: 404, body: "" });
    r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) });
  });
  const p = await ctx.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message)); p.sent = sent;
  await p.goto("http://maplefm.test/quests.html#q-1002", { waitUntil: "load" });
  await p.waitForSelector("#q-1002 .qrep", { timeout: 15000 });
  return p;
}
(async () => {
  const b = await pw[process.argv[2] || "chromium"].launch();
  // signed out
  let p = await open(b, false, {});
  ok("signed out: a sign-in pill, no form", await p.locator(".qrep a.qrep-open").count() >= 1 && !(await p.locator(".qrep-box").count()));
  ok("the pill is a button-style link, not underlined", await p.locator(".qrep a.qrep-open").first().evaluate((e) => getComputedStyle(e).textDecorationLine === "none"));
  ok("no underlined text link in a quest's notes (the Start place is a pill)", await p.locator("#q-1002 .qbody p.pre a").evaluateAll((a) => a.length >= 2 && a.every((e) => getComputedStyle(e).textDecorationLine === "none")));
  ok("the quest says who confirmed its rewards", await p.getByText("checked by the owner, in game").count() >= 1);
  await p.context().close();
  // signed in, an ordinary player
  p = await open(b, true, { j: { ok: true, status: { exp: "waiting", meso: "waiting", fame: "waiting", get: "waiting" } } });
  const q = p.locator(".qrep").first();
  ok("signed in: the report button shows", await q.locator("button.qrep-open").count() === 1);
  await q.locator("button.qrep-open").click();
  const vals = await q.locator(".qrep-box input").evaluateAll((a) => a.map((i) => i.value));
  ok("the form starts with what the site lists", vals.join("|") === "2|0|0|3|Apple", vals.join("|"));
  await q.locator("#qrep-exp-1002").fill("5");
  await q.locator(".qrep-add").click(); const rows = q.locator(".qrep-box input.i"); await rows.nth(1).fill("Red Potion");
  if (SHOTS) await q.screenshot({ path: path.join(SHOTS, "quest-report-form.png") });
  await q.locator(".qrep-send").click(); await p.waitForFunction(() => /Saved/.test(document.querySelector(".qrep-msg").textContent));
  ok("the post carries the quest and the edited values", p.sent.length === 1 && p.sent[0].qid === 1002 && p.sent[0].n === "Roger's Apple" && p.sent[0].exp === 5 && JSON.stringify(p.sent[0].get) === '[["Apple",3],["Red Potion",1]]', JSON.stringify(p.sent[0]));
  ok("an ordinary player is told it waits for a second report", /second player/.test(await q.locator(".qrep-msg").textContent()));
  await q.locator("#qrep-exp-1002").fill("-4"); await q.locator(".qrep-send").click();
  ok("a bad number is caught before sending", p.sent.length === 1 && /Check the EXP/.test(await q.locator(".qrep-msg").textContent()));
  ok("no script errors", !p.errs.length, p.errs.join(" ; "));
  await p.context().close();
  // signed in, trusted
  p = await open(b, true, { j: { ok: true, status: { exp: "live", meso: "live", fame: "live", get: "live" } } });
  await p.locator(".qrep button.qrep-open").first().click(); await p.locator(".qrep-send").first().click();
  await p.waitForFunction(() => /Saved/.test(document.querySelector(".qrep-msg").textContent));
  ok("a trusted report is told it's confirmed", /confirmed/.test(await p.locator(".qrep-msg").first().textContent()));
  await p.context().close();
  p = await open(b, true, { s: 429, j: { error: "slow down" } });
  await p.locator(".qrep button.qrep-open").first().click(); await p.locator(".qrep-send").first().click();
  await p.waitForFunction(() => document.querySelector(".qrep-msg").textContent.length > 8);
  ok("too many reports gets a plain message", /Try again in an hour/.test(await p.locator(".qrep-msg").first().textContent()));
  await p.context().close();
  // phone
  p = await open(b, true, { j: { ok: true, status: {} } }, { viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true });
  await p.locator(".qrep button.qrep-open").first().click();
  ok("phone: the form fits the screen with no sideways scroll", await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1 && document.querySelector(".qrep-box").getBoundingClientRect().right <= window.innerWidth));
  if (SHOTS) await p.locator(".qrep").first().screenshot({ path: path.join(SHOTS, "quest-report-phone.png") });
  await b.close();
  console.log(log.join("\n")); const bad = log.filter((l) => l.startsWith("FAIL")).length; console.log(bad ? bad + " FAILED" : "all " + log.length + " passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
