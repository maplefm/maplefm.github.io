// Where to train (map.html), "My build": the "Edit my build" fold stays as the player left it while they change numbers,
// and the field they moved to keeps the focus (SA-83: every change redrew the card and snapped the fold shut).
// Serves this checkout; world data comes from the live branch, the way the page loads it. Made-up characters only.
// Run: NODE_PATH=$(npm root -g) node tests/build-form-open.cjs [phone|desktop]
const { chromium, devices } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = process.env.SITE_ROOT || path.join(__dirname, ".."), FORM = process.argv[2] || "desktop";
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".gif": "image/gif", ".webp": "image/webp" };
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(JSON.stringify(x)).slice(0, 300))); if (!c) fails++; };
const srv = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url.split("?")[0].split("#")[0]), f = path.join(ROOT, u.endsWith("/") ? u + "index.html" : u);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); }
  r.writeHead(200, { "Content-Type": TYPES[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(r);
});
(async () => {
  await new Promise((res) => srv.listen(0, res)); const base = "http://localhost:" + srv.address().port;
  const br = await chromium.launch();
  const ctxOpt = FORM === "phone" ? { ...devices["Pixel 7"] } : { viewport: { width: 1280, height: 900 } };
  const fold = (pg) => pg.evaluate(() => { const d = [...document.querySelectorAll("#v-train details.tmore")].find((x) => /Edit my build/.test((x.querySelector("summary") || {}).textContent || "")); return d ? d.open : null; });
  const focused = (pg) => pg.evaluate(() => (document.activeElement && document.activeElement.dataset && document.activeElement.dataset.build) || null);
  async function change(pg, key, val, how) {
    // two tries: the page also redraws once on its own when the quest list arrives, which can drop a number still being typed.
    // On a broken page the fold has snapped shut: open it again so the next step can still run and report.
    for (let t = 0; t < 3; t++) {
      if ((await fold(pg)) === false) await pg.locator("#v-train details.tmore > summary", { hasText: "Edit my build" }).first().click({ timeout: 5000 }).catch(() => {});
      const i = pg.locator(`#v-train [data-build="${key}"]`).first();
      const typed = await i.click({ timeout: 5000 }).then(() => i.fill(String(val), { timeout: 5000 })).then(() => true, () => false);
      if (!typed) continue;
      if (how === "tab") await pg.keyboard.press("Tab"); else await pg.keyboard.press("Enter");
      const done = await pg.waitForFunction(([k, v]) => { const n = document.querySelector(`#v-train [data-build="${k}"]`); return n && n.value === String(v); }, [key, val], { timeout: 5000 }).then(() => true, () => false);
      await pg.waitForTimeout(150);
      if (done) return true;
    }
    ok(`could not change ${key} to ${val}`, false); return false;
  }

  for (const [cls, lv] of [["Warrior", 30], ["Bowman", 35], ["Thief", 40]]) {
    const ctx = await br.newContext(ctxOpt), pg = await ctx.newPage();
    await pg.addInitScript(([c, l]) => { if (!sessionStorage.getItem("seeded")) { localStorage.clear(); localStorage.setItem("fm-map-me", JSON.stringify({ lv: l, cls: c })); sessionStorage.setItem("seeded", "1"); } }, [cls, lv]);
    await pg.route(/maplefm\.gg|classicrank|maplestory\.io|googletag|cloudflareinsights|google-analytics/, (r) => r.abort());
    const errs = []; pg.on("pageerror", (e) => errs.push(String(e)));
    await pg.goto(base + "/map.html#train", { waitUntil: "domcontentloaded" });
    await pg.waitForFunction(() => document.querySelector("table.tw tbody tr"), null, { timeout: 60000 });
    await pg.locator("#v-train button", { hasText: "My build" }).first().click();
    await pg.waitForFunction(() => document.querySelector('#v-train [data-build="str"]'), null, { timeout: 10000 });
    const tag = `${FORM} ${cls} ${lv}`;
    ok(`${tag}: a new build starts with "Edit my build" open`, (await fold(pg)) === true);
    await change(pg, "str", 120, "enter");
    ok(`${tag}: still open after changing STR`, (await fold(pg)) === true);
    await change(pg, "dex", 40, "tab");
    ok(`${tag}: still open after changing DEX and pressing Tab`, (await fold(pg)) === true);
    ok(`${tag}: Tab after DEX left the focus in the build form (on ${await focused(pg)})`, !!(await focused(pg)) && (await focused(pg)) !== "dex");
    await change(pg, "watk", 55, "enter");
    ok(`${tag}: still open after changing weapon attack`, (await fold(pg)) === true);
    // shut by the player: stays shut across a change made elsewhere on the page (sort buttons redraw the card too)
    await pg.locator("#v-train details.tmore > summary", { hasText: "Edit my build" }).first().click();
    await pg.waitForTimeout(100);
    await pg.locator("#v-train .tw-sort button", { hasText: "Most mesos" }).first().click();
    await pg.waitForTimeout(200);
    ok(`${tag}: shut by the player, still shut after another sort`, (await fold(pg)) === false);
    // a saved build opens folded on the next visit, as before
    await pg.reload({ waitUntil: "domcontentloaded" });
    await pg.waitForFunction(() => document.querySelector("#v-train details.tmore"), null, { timeout: 60000 });
    ok(`${tag}: a saved build starts folded on the next visit`, (await fold(pg)) === false);
    await pg.locator("#v-train details.tmore > summary", { hasText: "Edit my build" }).first().click();
    await change(pg, "luk", 9, "enter");
    ok(`${tag}: opened on a saved build, still open after a change`, (await fold(pg)) === true);
    const saved = await pg.evaluate(() => JSON.parse(localStorage.getItem("fm-build") || "null"));
    ok(`${tag}: the changes were saved (STR 120, DEX 40, LUK 9)`, saved && saved.str === 120 && saved.dex === 40 && saved.luk === 9, saved && { str: saved.str, dex: saved.dex, luk: saved.luk });
    ok(`${tag}: no script errors`, !errs.length, errs);
    await ctx.close();
  }
  await br.close(); srv.close();
  console.log(fails ? fails + " failed" : "all ok"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
