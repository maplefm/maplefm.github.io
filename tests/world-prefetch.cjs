// The first switch to the other world must not download that world's board a second time, and must still pick up a
// newer board when the server has one (Stage 5, Dec 15 2026).
// Before: the page fetched the other world's board ahead of time but kept no record of which board it was, so the first
// switch asked the server "anything newer?" and downloaded the same board again right behind the switch.
// Three cases, each a fresh page on the live Windia board with Zenith's board and status answered from here:
//   same     the status describes the board already held        -> no second download after the first switch
//   newer    the server has a newer board by the time of the switch -> it is downloaded once and shown
//   unknown  the status could not be read when the board was fetched -> one download on the first switch, as before
// Run: NODE_PATH=$(npm root -g) node tests/world-prefetch.cjs      (exit 1 on any failure; nothing is posted)
const pw = require("playwright"), fs = require("fs"), R = require("path").join(__dirname, "..") + "/", A = (process.env.ASSETS || R).replace(/\/?$/, "/");
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note !== undefined && note !== "" ? " | " + note : ""));
const local = (ctx) => ctx.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/(board\.min\.js|board\.min\.css|nav\.css|sitesearch\.js|advsearch\.js|hscroll\.js|kofigoal\.js)/, (r) => { const u = new URL(r.request().url()); const f = u.pathname === "/" ? "index.html" : u.pathname.slice(1); r.fulfill({ status: 200, contentType: f.endsWith(".html") ? "text/html" : f.endsWith(".css") ? "text/css" : "application/javascript", body: fs.readFileSync(A + f) }); });
const CORS = { "Access-Control-Allow-Origin": "*" };
(async () => {
  const b = await pw.chromium.launch();
  const rq = await pw.request.newContext(); const zr = await rq.get("https://api.maplefm.gg/data/snap?w=zenith"); const ztxt = await zr.text(); await rq.dispose();
  let zat = 0; try { zat = JSON.parse(ztxt).at; } catch (e) {}
  ok("Zenith's board was read once for the test", zat > 0 && ztxt.length > 100000, ztxt.length + " bytes");
  if (!zat) { console.log(log.join("\n")); process.exit(1); }
  const newer = ztxt.replace('"at":' + zat, '"at":' + (zat + 300000)); const nat = zat + 300000;
  const run = async (name) => {
    const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } }); await local(ctx);
    await ctx.route(/api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" })); await ctx.route(/classicrank\.com/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: '{"data":[]}' }));
    const st = { switched: false, boards: 0, boardsAfter: 0, statuses: 0 };
    await ctx.route(/api\.maplefm\.gg\/data\/snap-status\?w=zenith/, (r) => { st.statuses++;
      if (name === "unknown" && !st.switched) return r.fulfill({ status: 503, headers: CORS, body: "" });
      const at = name === "newer" && st.switched ? nat + 2000 : zat + 2000;   // the server stamps the status about 2 seconds after the board
      r.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify({ at, ok: true, bytes: ztxt.length }) }); });
    await ctx.route(/api\.maplefm\.gg\/data\/snap\?w=zenith/, (r) => { st.boards++; if (st.switched) st.boardsAfter++;
      r.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: name === "newer" && st.switched ? newer : ztxt }); });
    await ctx.route(/api\.maplefm\.gg\/data\/fast\?world=zenith/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify({ at: zat, docs: [] }) }));
    const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.goto("https://maplefm.gg/", { waitUntil: "load" });
    await p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview && document.querySelectorAll("#rows tr[data-item]").length > 10, null, { timeout: 180000 });
    // the board for the other world is fetched when the page is idle: wait until it has been
    const t0 = Date.now(); while (st.boards < 1 && Date.now() - t0 < 30000) await p.waitForTimeout(250); await p.waitForTimeout(2500);
    const held = st.boards;
    st.switched = true; await p.locator('#worldsw button[data-world="Zenith"]').click();
    await p.waitForFunction(() => document.body.classList.contains("altworld") && document.querySelectorAll("#rows tr[data-item]").length > 5, null, { timeout: 30000 });
    await p.waitForTimeout(6000);
    const at = await p.evaluate(() => window.fmD().snapAt), rows = await p.evaluate(() => document.querySelectorAll("#rows tr[data-item]").length);
    await ctx.close(); return { held, after: st.boardsAfter, at, rows, errs };
  };
  const same = await run("same");
  ok("same: the other world's board was fetched ahead of time, once", same.held === 1, same.held + " downloads before the switch");
  ok("same: the first switch does not download it again", same.after === 0, same.after + " downloads after the switch");
  ok("same: Zenith's board is shown", same.at === zat && same.rows > 5, same.at + " rows " + same.rows);
  const nw = await run("newer");
  ok("newer: a board the server published since is downloaded, once", nw.after === 1, nw.after + " downloads after the switch");
  ok("newer: and it is the one shown", nw.at === nat, "showing " + nw.at + ", newer is " + nat);
  const un = await run("unknown");
  ok("unknown: with no status at fetch time, the first switch checks by downloading once, as before", un.after === 1 && un.at === zat, un.after + " downloads, showing " + un.at);
  ok("no script errors", !same.errs.length && !nw.errs.length && !un.errs.length, same.errs.concat(nw.errs, un.errs).slice(0, 2).join("; "));
  await b.close(); console.log(log.join("\n")); const f = log.filter((l) => l.startsWith("FAIL")).length; console.log((log.length - f) + " passed, " + f + " failed"); process.exit(f ? 1 : 0);
})().catch((e) => { console.log(log.join("\n")); console.log("FAIL crashed: " + e.message.slice(0, 300)); process.exit(1); });
