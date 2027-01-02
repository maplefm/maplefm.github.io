// The quest log's search looks through every quest, also those for higher levels and those already done. The marked button says so (Dec 2026:
// "Open at Lv 12" stayed marked over a quest for level 15). Another button ends the search and shows its own list.
//   node tests/quest-search-tab.cjs [engine]
const pw = require("playwright"), fs = require("fs"), path = require("path"), R = path.join(__dirname, "..");
const Q = (id, n, lv) => ({ id, n, lv, g: "Sam", gid: 4, a: "Maple Island", rep: 0, jobs: [0], pre: [], need: [], kill: [], exp: 10, meso: 0, fame: 0, get: [], end: 4, town: "Amherst" });
const GUIDE = { items: {}, ids: {}, mobimg: {}, quests: [Q(1, "Blue Letter", 10), Q(2, "Blue Lamp", 15), Q(3, "Red Letter", 11)] };
const T = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".png": "image/png", ".json": "application/json" };
let bad = 0; const ok = (n, c, x) => { if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); };
(async () => {
  const b = await pw[process.argv[2] || "chromium"].launch();
  for (const [width, height] of [[390, 844], [1280, 900]]) {
    const c = await b.newContext({ viewport: { width, height }, serviceWorkers: "block" });
    await c.route("**/*", (r) => {
      const u = new URL(r.request().url());
      if (/itemguide\.json/.test(u.pathname)) return r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(GUIDE) });
      const f = path.join(R, decodeURIComponent(u.pathname)); if (u.hostname !== "maplefm.test" || !fs.existsSync(f) || !fs.statSync(f).isFile()) return r.fulfill({ status: 404, body: "" });
      return r.fulfill({ contentType: T[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) });
    });
    const p = await c.newPage(), errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.goto("http://maplefm.test/quests.html"); await p.waitForSelector("#tabs button");
    await p.fill("#lv", "12"); await p.locator("#lv").blur(); await p.waitForTimeout(300);
    const on = () => p.$$eval("#tabs button[aria-pressed=true]", (l) => l.map((e) => e.firstChild.data)), names = () => p.$eval("#qs", (e) => ["Blue Letter", "Blue Lamp", "Red Letter"].filter((n) => e.textContent.includes(n)));
    const at = " (" + width + " px)";
    ok("without a search the open list is marked" + at, (await on()).join() === "Open at Lv 12", await on());
    await p.fill("#s", "blue"); await p.waitForTimeout(400);
    ok("a search marks All Quests, and only that" + at, (await on()).join() === "All Quests", await on());
    ok("the marked button is in sight" + at, await p.$eval("#tabs button[aria-pressed=true]", (e) => { const r = e.getBoundingClientRect(), t = e.parentElement.getBoundingClientRect(); return r.left >= t.left - 1 && r.right <= Math.min(t.right, innerWidth) + 1; }), 0);
    ok("it finds the quest for a higher level too" + at, (await names()).join() === "Blue Letter,Blue Lamp", await names());
    await p.fill("#s", ""); await p.waitForTimeout(400);
    ok("without words the list from before is back" + at, (await on()).join() === "Open at Lv 12" && !(await names()).includes("Blue Lamp"), [await on(), await names()]);
    await p.fill("#s", "blue"); await p.waitForTimeout(400); await p.locator("#tabs button", { hasText: "Coming Up" }).click(); await p.waitForTimeout(400);
    ok("another button ends the search and shows its list" + at, (await on()).join() === "Coming Up" && (await p.inputValue("#s")) === "" && (await names()).join() === "Blue Lamp", [await on(), await names()]);
    await p.fill("#s", "letter"); await p.waitForTimeout(400); await p.locator("#tabs button", { hasText: "All Quests" }).click(); await p.waitForTimeout(300);
    ok("All Quests keeps the search" + at, (await p.inputValue("#s")) === "letter" && (await names()).join() === "Blue Letter,Red Letter", await names());
    await p.fill("#s", ""); await p.waitForTimeout(300); await p.locator("#tabs button", { hasText: "Started" }).click(); await p.fill("#s", "zzzz"); await p.waitForTimeout(400);
    ok("a search that finds nothing says so, also when it began under Started" + at, /No quests match/.test(await p.$eval("#qs", (e) => e.textContent)) && await p.$eval("#addq", (e) => e.hidden), await p.$eval("#qs", (e) => e.textContent.slice(0, 80)));
    await p.fill("#s", ""); await p.waitForTimeout(400); ok("and Started is back once it is cleared" + at, (await on()).join() === "Started", await on());
    // All Quests chosen itself: the row is drawn again with every search, and must stay where it was
    const seen = () => p.$eval("#tabs button[aria-pressed=true]", (e) => { const r = e.getBoundingClientRect(), t = e.parentElement.getBoundingClientRect(); return r.left >= t.left - 1 && r.right <= Math.min(t.right, innerWidth) + 1; });
    await p.locator("#tabs button", { hasText: "All Quests" }).click(); await p.waitForTimeout(400); const s1 = await seen(); await p.fill("#s", "blue"); await p.waitForTimeout(400); const s2 = await seen(); await p.fill("#s", ""); await p.waitForTimeout(400);
    ok("with All Quests chosen it stays in sight, during a search and after" + at, s1 && s2 && await seen(), [s1, s2, await seen()]);
    await p.locator("#tabs button", { hasText: "Started" }).click(); await p.waitForTimeout(300);
    await p.goto("http://maplefm.test/quests.html#q=blue"); await p.reload(); await p.waitForSelector("#tabs button"); await p.waitForTimeout(400); const l = [await on(), await names()];
    await p.fill("#s", ""); await p.waitForTimeout(400); ok("a link that searches marks All Quests, and clearing it gives the saved list" + at, l[0].join() === "All Quests" && l[1].join() === "Blue Letter,Blue Lamp" && (await on()).join() === "Started", [l, await on()]);
    ok("no script error" + at, !errs.length, errs); if (process.env.SHOT && width < 500) { await p.fill("#s", "blue"); await p.waitForTimeout(500); await p.screenshot({ path: process.env.SHOT }); }
    await c.close();
  }
  await b.close(); console.log(bad ? bad + " FAILED" : "ok   quest search"); process.exit(bad ? 1 : 0);
})();
