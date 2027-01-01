// The owner's list of recent uploads (admin/live) leaves out the site's own hourly test scan (tools/scantest.py): it is
// nobody's scan, so it is in no list and no count. Made-up data only.
// Run: NODE_PATH=$(npm root -g) node tests/admin-live.cjs [chromium|webkit]
const pw = require("playwright"), fs = require("fs"), path = require("path"), crypto = require("crypto"), R = path.join(__dirname, "..");
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const id = eval(fs.readFileSync(path.join(R, "tools/scanstages.py"), "utf8").match(/^TEST_ID = ("0") \* 16/m)[1]).repeat(16);
const TEST = crypto.createHash("sha256").update("fm-inbox:" + id).digest("hex").slice(0, 4), now = Date.now();
const post = (id, tag, tool) => ({ id, t: now - 60000 + id, name: "Guest-" + tag, tag, tool, ver: "1", error: "", unk: [], sd: [], rows: 1, kinds: ["shops"], worlds: ["Windia"], chs: [1], rooms: ["FM1"], sellers: 1, sellerTop: ["test"], stores: [], flags: { live: 1 } });
const who = (tag, tool) => ({ name: "Guest-" + tag, tag, tool, uploads: 2, rows: 2, last: now - 60000, active: true });
const H = { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true", "content-type": "application/json" };
(async () => {
  const b = await pw[process.argv[2] || "chromium"].launch();
  for (const [name, real] of [["beside a player's", true], ["alone", false]]) {
    const c = await b.newContext(), asked = [], errs = [], p = await c.newPage(); p.on("pageerror", (e) => errs.push(e.message)); await p.clock.install();
    await c.route(/^https:\/\//, (r) => r.abort());
    await c.route("https://maplefm.gg/admin/live/", (r) => r.fulfill({ contentType: "text/html", body: fs.readFileSync(path.join(R, "admin/live/index.html")) }));
    await c.route(/live-feed/, (r) => { asked.push(r.request().url()); r.fulfill({ status: 200, headers: H, body: JSON.stringify({ at: now, posts: asked.length > 1 ? [] : [post(9, TEST, "watcher"), post(8, TEST, "browser")].concat(real ? [post(7, "ab12", "watcher")] : []),
      scanners: [who(TEST, "watcher"), who(TEST, "browser")].concat(real ? [who("ab12", "watcher")] : []), rejects: [], accuracy: null }) }); });
    await p.goto("https://maplefm.gg/admin/live/"); await p.waitForFunction(() => /checked/.test(document.getElementById("status").textContent), null, { timeout: 8000 }).catch(() => {});
    const t = await p.innerText("body"), n = real ? 1 : 0;
    ok("a test scan " + name + ": not in the list, not among those scanning, not counted", !t.includes(TEST) && (await p.$$("#feed .up")).length === n && (await p.$$("#strip .sc")).length === n && new RegExp(n + " uploads").test(t), t.slice(0, 400));
    await p.clock.runFor(5200); await p.waitForTimeout(200);
    ok("it asks only for what came after the newest, test scans too", /after=9/.test(asked[1] || ""), asked); ok("no page errors", !errs.length, errs); await c.close();
  }
  await b.close(); console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);
})();
