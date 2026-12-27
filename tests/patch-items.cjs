// Equipment from a game update that the item list doesn't have yet gets its stats from Nexon's notes on the board
// (assets/board.js PATCH_ITEMS, Dec 9 2026), and a row in the item list always wins over it.
// Run: NODE_PATH=$(npm root -g) node tests/patch-items.cjs
const pw = require("playwright"), fs = require("fs"), R = require("path").join(__dirname, "..") + "/";
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : ""));
(async () => {
  const b = require("./fixture.cjs").attach(await pw.chromium.launch()), ctx = await b.newContext({ viewport: { width: 1280, height: 800 } });
  await ctx.route(/api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" }));
  await ctx.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/(board\.min\.js|board\.min\.css|nav\.css|navback\.js|front\.js|front\.css|deals\.js|equip-roll\.js|equip-b1\.js|equip-b1\.css|deals\.css)/, (r) => { const u = new URL(r.request().url()), f = u.pathname === "/" ? "index.html" : u.pathname.slice(1); r.fulfill({ body: fs.readFileSync(R + f), contentType: f.endsWith(".js") ? "application/javascript" : f.endsWith(".css") ? "text/css" : "text/html" }); });
  const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto("https://maplefm.gg/?pbsdebug=1", { waitUntil: "load", timeout: 90000 });
  await p.waitForFunction(() => window.__base && window.__pbsNames && window.__pbsNames().length > 50, null, { timeout: 120000 });
  // the item list arrives on its own request after the board's names do (Dec 15 2026): wait for it, so a slow answer is not read as "no stats"
  await p.waitForFunction(() => { try { return window.__base("Pan Lid").base.s.WDEF > 0; } catch (e) { return false; } }, null, { timeout: 120000 });
  const patch = JSON.parse(fs.readFileSync(R + "tools/gamepatch.json", "utf8")).patches.find((x) => x.version === "3.0.0").equipment;
  const got = await p.evaluate((names) => Object.fromEntries(names.map((n) => [n, window.__base(n)])), Object.keys(patch).concat(["Pan Lid", "Blue Counter"]));
  for (const [n, e] of Object.entries(patch)) {
    const g = got[n], k = e.ATT ? "ATT" : "WDEF";
    ok(n + ": base " + k + " " + e[k] + " as Nexon's notes give it", g.base.s[k] === e[k] && g.base.src[k] === "data", JSON.stringify(g.base.s));
    if (e.SLOTS) ok(n + ": " + e.SLOTS + " slots", g.base.s.SLOTS === e.SLOTS, JSON.stringify(g.base.s));
    ok(n + ": " + (e.ATT ? "prices as a weapon" : "prices as a shield"), e.ATT ? g.weapon : !g.weapon && g.kind === "Shield", g.kind);
    ok(n + ": no icon is asked for under a made-up id", !g.icon.some((u) => /\/0(\.png|\/icon)/.test(u)), g.icon.join(" "));
  }
  ok("an item the list has keeps the list's stats", got["Pan Lid"].base.s.WDEF === 44 && got["Blue Counter"].base.s.ATT === 57);
  ok("no page errors", !errs.length, errs.join(" | "));
  console.log(log.join("\n")); await b.close(); process.exit(log.some((l) => /^FAIL/.test(l)) ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
