// The Shops page stands still while it loads: the search box and the foot keep their place from the first picture on, also
// when the page's script and the sign-in answer come late (slow lines). Before, the sign-in button and the hint pushed them
// down. Made-up answers, nothing leaves the machine.
// Run: NODE_PATH=$(npm root -g) node tests/shop-still.cjs [chromium|firefox|webkit]     PAGE=<other shop.html>
const pw = require("playwright"), fs = require("fs"), path = require("path"), R = path.join(__dirname, ".."), eng = process.argv[2] || "chromium", PAGE = process.env.PAGE || path.join(R, "shop.html");
let bad = 0; const ok = (n, c, x) => { if (!c) bad++; console.log((c ? "ok   " : "FAIL ") + n + (x === undefined ? "" : " | " + JSON.stringify(x))); };
const ME = { signedIn: true, me: { id: "1", name: "Made Up", ign: "MadeShop" } };
(async () => {
  const b = await pw[eng].launch();
  for (const [size, w, h] of [["narrow phone", 320, 700], ["phone", 390, 844], ["computer", 1440, 900]]) for (const who of ["signed out", "signed in"]) {
    const c = await b.newContext({ viewport: { width: w, height: h } }), p = await c.newPage(), errs = [], N = size + ", " + who + ": "; p.on("pageerror", (e) => errs.push(e.message));
    let answer; const held = new Promise((r) => { answer = r; });
    await c.route(/^https?:\/\//, async (r) => {
      const u = new URL(r.request().url()), f = path.join(R, decodeURIComponent(u.pathname));
      if (u.host === "api.maplefm.gg") { await held; return r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "https://maplefm.gg", "access-control-allow-credentials": "true" }, body: JSON.stringify(u.pathname === "/shop" ? { found: false, shops: [] } : who === "signed in" ? ME : { signedIn: false }) }).catch(() => {}); }
      if (u.host !== "maplefm.gg") return r.abort();
      // the page's own script waits for a word from the test, so the first picture is one without it
      if (u.pathname === "/shop.html") return r.fulfill({ contentType: "text/html", body: fs.readFileSync(PAGE, "utf8").replace("</main>\n<script>\n", '</main>\n<script src="/hold.js"></script>\n<script>\n') });
      if (u.pathname === "/hold.js") { await go; return r.fulfill({ contentType: "application/javascript", body: "window.HELD = 1;" }); }
      return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ path: f }) : r.fulfill({ status: 404, body: "" });
    });
    let letGo; const go = new Promise((r) => { letGo = r; });
    const at = () => p.evaluate(() => ["#q", ".foot"].map((q) => { const e = document.querySelector(q); return e ? Math.round(e.getBoundingClientRect().top) : null; }));
    const seen = () => p.evaluate(() => [...document.querySelectorAll("#who *, #view *")].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility === "visible").map((e) => e.textContent));
    await p.goto("https://maplefm.gg/shop.html", { waitUntil: "commit" }); await p.waitForFunction(() => document.querySelector(".foot") && document.styleSheets.length > 1 && getComputedStyle(document.querySelector("#q")).display !== "none");
    await p.waitForTimeout(300); const first = await at(), s0 = await seen();
    ok(N + "the first picture is one without the script", !(await p.evaluate(() => window.HELD)) && !s0.length, s0);
    letGo(); await p.waitForFunction(() => window.HELD); await p.waitForTimeout(200); const second = await at();
    ok(N + "the search box and the foot stay where they were when the script starts", first.join() === second.join(), [first, second]);
    answer(); await p.waitForFunction((t) => document.querySelector("#who").innerText.includes(t) && /Type an in-game name|No scanner has seen MadeShop/.test(document.querySelector("#view").innerText), who === "signed in" ? "My shop" : "Sign in with Discord"); const third = await at(), n = who === "signed in" ? 1 : 2;   // a member's own shop opens at once and is as long as it is: only the search box has to stay
    ok(N + "and when the sign-in answer comes, which brings the button and the hint", first.slice(0, n).join() === third.slice(0, n).join(), [first, third]);
    ok(N + "nothing is left over from the kept room", !(await p.evaluate(() => document.querySelectorAll(".later").length))); ok(N + "no script errors", !errs.length, errs);
    await c.close();
  }
  await b.close(); console.log(bad ? bad + " failed" : "all passed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log("FAIL the test itself stopped: " + e.message); process.exit(1); });
