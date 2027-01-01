// Where to train, used like a person: every map has its EXP, mesos and potions an hour, called estimates; the three orders
// work; a saved build survives a look at levels 1 to 9; and a player's own defense changes the potions.
//   NODE_PATH=$(npm root -g) node tests/training-page.cjs WORLD.json [chromium|webkit|firefox]
const pw = require("playwright"), fs = require("fs"), path = require("path"), R = path.join(__dirname, "..");
const T = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml" };
let bad = 0; const ok = (n, c, x) => { if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x === undefined ? "" : x).slice(0, 400))); };
const MINE = { lv: 45, job: "Assassin", type: "assassin", generic: false, w: "Claw", str: 4, dex: 40, int: 4, luk: 197, gear: { Claw: { watk: 33, spd: 4, ammoAtk: 21, name: "My own claw", ammo: "Steely" } }, skills: { 4001003: 20, 4000000: 20 }, updated: 1 };
(async () => {
  const W = fs.readFileSync(process.argv[2] || "/tmp/world.json", "utf8"), b = await pw[process.argv[3] || "chromium"].launch();
  async function open(width, lv, cls, build) {
    const c = await b.newContext({ viewport: { width, height: 900 }, serviceWorkers: "block" }), p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(String(e)));
    await p.addInitScript(([l, k, m]) => { if (sessionStorage.x) return; sessionStorage.x = 1; localStorage.setItem("fm-map-me", JSON.stringify({ lv: l, cls: k })); if (m) { localStorage.setItem("fm-build", JSON.stringify(m)); localStorage.setItem("fm-build-mode", "mine"); } }, [lv, cls, build || null]);
    await p.route("**/*", (r) => {
      const u = new URL(r.request().url()), f = path.join(R, decodeURIComponent(u.pathname));
      if (/\/world\.json$/.test(u.pathname)) return r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: W });
      if (u.hostname === "maplefm.test" && fs.existsSync(f) && fs.statSync(f).isFile()) return r.fulfill({ contentType: T[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) });
      return r.abort();
    });
    await p.goto("http://maplefm.test/map.html#train"); await p.waitForSelector("table.tw tr.tw-r", { timeout: 60000 }); return p;
  }
  const num = (s) => { const m = /(−?)([\d.,]+)\s*([KMB]?)/.exec(s) || []; return (m[1] ? -1 : 1) * parseFloat((m[2] || "NaN").replace(/,/g, "")) * ({ K: 1e3, M: 1e6, B: 1e9 }[m[3]] || 1); };
  const table = (p) => p.$$eval("tr.tw-r", (l) => l.map((t) => ({ map: t.dataset.map, m: t.querySelector(".tw-num.m b").textContent, e: t.querySelector(".tw-num.e b").textContent, pot: t.querySelector(".tw-pot").textContent })));
  for (const w of [390, 1280]) {
    for (const [cls, lv] of [["Assassin", 45], ["Warrior", 12], ["Cleric", 62], ["Beginner", 5], ["Magician", 9], ["Assassin", 4]]) {
      const p = await open(w, lv, cls), say = ` (${cls} ${lv}, ${w} px)`, shown = lv < 10 ? "Beginner" : cls;
      const head = await p.$eval(".tw-top h2", (e) => e.textContent); ok("the heading says the class once" + say, head.toLowerCase().split(shown.toLowerCase()).length === 2, head);
      for (const [name, key] of [["Most EXP", "e"], ["Most mesos", "m"], ["Fewest potions", "pot"]]) {
        await p.getByRole("button", { name, exact: true }).first().click(); await p.waitForTimeout(80);
        ok(name + ": the keyboard stays on the button" + say, (await p.evaluate(() => document.activeElement.textContent)) === name);
        const t = await table(p), v = t.map((r) => num(r[key])), up = key === "pot" ? v.slice(1) : v.slice(1).map((x) => -x);   // the first may be moved up: a map with no known way is never first
        ok(name + ": every map has its numbers, in that order" + say, t.length > 4 && t.every((r) => [num(r.m), num(r.e), num(r.pot)].every(Number.isFinite)) && up.every((x, i) => !i || x >= up[i - 1] - Math.abs(up[i - 1]) * 0.02 - 1), t.slice(0, 5));
      }
      await p.getByRole("button", { name: "Most EXP", exact: true }).first().click(); await p.waitForTimeout(80); if (!(await p.$("tr.tw-r.open"))) await p.locator("tr.tw-r").first().click();
      const t = await p.$eval("#v-train", (e) => e.innerText);
      ok("one line says they are estimates, and no range is shown" + say, t.split("All numbers an hour are estimates for steady hunting, without trips to town.").length === 2 && !/Estimate, from|No range yet/.test(t) && /EXP an hour: [\d,]+ × [\d,]+ EXP a kill = [\d,]+ \(estimate\)/.test(await p.$eval("#v-train", (e) => e.textContent)), t.length);
      if (shown !== cls) ok("it says why a job below level 10 gets a Beginner's maps" + say, t.includes("Below level 10 this shows a Beginner's maps. " + cls + " maps start at level 10."));
      const wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); ok("nothing is wider than the screen, no script error" + say, wide <= 0 && !p.errs.length, [wide, p.errs]); await p.context().close();
    }
    // a look at level 4 with a saved Assassin build
    const p = await open(w, 45, "Assassin", MINE), lv = async (v) => { await p.fill("#lv", v); await p.keyboard.press("Tab"); await p.waitForTimeout(500); }, saved = () => p.evaluate(() => JSON.parse(localStorage.getItem("fm-build")));
    await lv("4"); const top = await p.$eval(".tw-top", (e) => e.innerText), low = await saved();
    ok(`level 4: the saved build is kept, and nothing there can write over it (${w} px)`, low.job === "Assassin" && low.gear.Claw.name === "My own claw" && /Your saved Assassin build is kept/.test(top) && !(await p.locator(".bld .mode button, .bld [data-build]").count()), [low, top]);
    await lv("46"); const back = await p.$eval(".bld", (e) => e.innerText), s46 = await saved(); ok(`level 46 again: the saved build counts (${w} px)`, /Your build/.test(back) && /My own claw/.test(back) && s46.gear.Claw.watk === 33, back);
    // the player's own defense
    const pots = async () => Object.fromEntries((await table(p)).map((r) => [r.map, num(r.pot)])), before = await pots();
    await p.evaluate(() => { document.querySelector(".bld details").open = true; }); await p.fill('[data-build="wdef"]', "600"); await p.keyboard.press("Tab"); await p.waitForTimeout(400);
    const after = await pots(), same = Object.keys(before).filter((k) => k in after), less = same.filter((k) => after[k] < before[k]);
    ok(`600 defense: fewer potions (${w} px)`, less.length > same.length / 2 && !same.some((k) => after[k] > before[k]), [before, after]);
    ok(`and the saved build is as it was (${w} px)`, (await saved()).gear.Claw.name === "My own claw");
    await p.getByRole("button", { name: "Typical gear", exact: true }).click(); await p.waitForTimeout(200); await p.getByRole("button", { name: "My build", exact: true }).click(); await p.waitForTimeout(200);
    ok(`the defense is still there after a look at typical gear (${w} px)`, (await p.inputValue('[data-build="wdef"]')) === "600" && !p.errs.length, p.errs);
    const txt = async () => { if (!(await p.$("tr.tw-r.open"))) { await p.locator("tr.tw-r").first().click(); await p.waitForTimeout(150); } return p.$eval("#v-train", (e) => e.textContent); }, mine = await txt(); await p.evaluate(() => { document.querySelector(".bld details").open = true; }); await p.getByRole("button", { name: "Start over from typical" }).click(); await p.waitForTimeout(300); const fresh = await txt();
    ok(`the math says whose defense counts, and starting over takes typical gear again (${w} px)`, /Touch from .*your 600 defense/.test(mine) && !/typical gear for your class/.test(mine) && !/your 600 defense/.test(fresh) && /typical gear for your class/.test(fresh) && (await p.inputValue('[data-build="wdef"]')) === "", [mine.match(/Touch from .{0,120}/), fresh.match(/Touch from .{0,120}/)]); await p.context().close();
  }
  await b.close(); console.log(bad ? bad + " FAILED" : "ok   training page"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
