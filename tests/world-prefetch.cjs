// The first switch to the other world must not download that world's board a second time, and must still pick up a
// newer board when the server has one (Stage 5, Dec 15 2026).
// Before: the page fetched the other world's board ahead of time but kept no record of which board it was, so the first
// switch asked the server "anything newer?" and downloaded the same board again right behind the switch.
// Three cases, each a fresh page on the live Windia board with Zenith's board and status answered from here:
//   same     the status describes the board already held        -> no second download after the first switch
//   newer    the server has a newer board by the time of the switch -> it is downloaded once and shown
//   unknown  the status could not be read when the board was fetched -> one download on the first switch, as before
// Stage 6 adds the cases where the time rule alone would be wrong or cannot decide, each on a page whose clock the test
// moves forward (no real waiting):
//   two-in-a-minute   two boards built 40 seconds apart; the page holds the first and reads the second's status
//                     -> the guess is checked by one download two minutes later and the newer board is shown
//   id-same           the server names the board its status is for, and it is the one held -> no download, ever
//   id-other          the server names a different board -> downloaded on the first switch and shown
//   reordered         the status is older than the board held -> not adopted; one download on the switch, board kept
//   stale             the board came from a 30-second cache, the status is minutes newer -> the newer board is fetched
//   rapid             six switches in a row -> no script error, the newest board is shown, nothing downloaded twice
// Run: NODE_PATH=$(npm root -g) node tests/world-prefetch.cjs      (exit 1 on any failure; nothing is posted)
const pw = require("playwright"), fs = require("fs"), R = require("path").join(__dirname, "..") + "/", A = (process.env.ASSETS || R).replace(/\/?$/, "/");
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note !== undefined && note !== "" ? " | " + note : ""));
const local = (ctx) => ctx.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/(board\.min\.js|board\.min\.css|nav\.css|navback\.js|front\.js|front\.css|deals\.js|equip-roll\.js|equip-b1\.js|equip-b1\.css|deals\.css|sitesearch\.js|advsearch\.js|hscroll\.js|kofigoal\.js)/, (r) => { const u = new URL(r.request().url()); const f = u.pathname === "/" ? "index.html" : u.pathname.slice(1); r.fulfill({ status: 200, contentType: f.endsWith(".html") ? "text/html" : f.endsWith(".css") ? "text/css" : "application/javascript", body: fs.readFileSync(A + f) }); });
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
    const B40 = ztxt.replace('"at":' + zat, '"at":' + (zat + 40000));      // a second board built 40 seconds after the first
    await ctx.route(/api\.maplefm\.gg\/data\/snap-status\?w=zenith/, (r) => { st.statuses++;
      if (name === "unknown" && !st.switched) return r.fulfill({ status: 503, headers: CORS, body: "" });
      let at = name === "newer" && st.switched ? nat + 2000 : zat + 2000, board;   // the server stamps the status about 2 seconds after the board
      if (name === "two-in-a-minute") at = zat + 45000;                    // the second board's status, read while the first board is held
      if (name === "id-same") board = zat;
      if (name === "id-other") { at = zat + 45000; board = zat + 40000; }
      if (name === "reordered") at = zat - 300000;
      if (name === "stale") at = nat + 2000;
      r.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify(Object.assign({ at, ok: true, bytes: ztxt.length }, board ? { board } : {})) }); });
    await ctx.route(/api\.maplefm\.gg\/data\/snap\?w=zenith/, (r) => { st.boards++; if (st.switched) st.boardsAfter++;
      const body = (name === "newer" && st.switched) || (name === "stale" && st.switched) ? newer : ((name === "two-in-a-minute" || name === "id-other") && st.switched) ? B40 : ztxt;
      r.fulfill({ status: 200, contentType: "application/json", headers: CORS, body }); });
    await ctx.route(/api\.maplefm\.gg\/data\/fast\?world=zenith/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: CORS, body: JSON.stringify({ at: zat, docs: [] }) }));
    const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
    await p.clock.install();                                               // the page's timers can be moved forward; time still runs by itself
    await p.goto("https://maplefm.gg/", { waitUntil: "load" });
    await p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview && document.querySelectorAll("#rows tr[data-item]").length > 10, null, { timeout: 180000 });
    // the board for the other world is fetched when the page is idle: wait until it has been
    const t0 = Date.now(); while (st.boards < 1 && Date.now() - t0 < 30000) await p.waitForTimeout(250); await p.waitForTimeout(2500);
    const held = st.boards;
    st.switched = true; await p.locator('#worldsw button[data-world="Zenith"]').click();
    await p.waitForFunction(() => document.body.classList.contains("altworld") && document.querySelectorAll("#rows tr[data-item]").length > 5, null, { timeout: 30000 });
    await p.waitForTimeout(6000);
    const at = await p.evaluate(() => window.fmD().snapAt), rows = await p.evaluate(() => document.querySelectorAll("#rows tr[data-item]").length);
    let later = null; const afterSwitch = st.boardsAfter;
    if (/two-in-a-minute|id-same|reordered/.test(name)) {
      // four minutes on: the 90-second refresh has run at least twice, and a guess older than two minutes has been checked
      for (let k = 0; k < 8; k++) { await p.clock.fastForward(30000); await p.waitForTimeout(700); }
      later = { after: st.boardsAfter, at: await p.evaluate(() => window.fmD().snapAt) };
    }
    if (name === "rapid") {
      for (const w of ["Windia", "Zenith", "Windia", "Zenith", "Windia", "Zenith"]) { await p.locator('#worldsw button[data-world="' + w + '"]').click(); await p.waitForTimeout(350); }
      await p.waitForFunction(() => document.body.classList.contains("altworld") && document.querySelectorAll("#rows tr[data-item]").length > 5, null, { timeout: 30000 }); await p.waitForTimeout(4000);
      later = { after: st.boardsAfter, at: await p.evaluate(() => window.fmD().snapAt), world: await p.evaluate(() => window.fmD().world || (document.body.classList.contains("altworld") ? "Zenith" : "Windia")) };
    }
    await ctx.close(); return { held, after: afterSwitch, at, rows, errs, later };
  };
  if (process.env.ONLY) { const r = await run(process.env.ONLY); console.log(JSON.stringify(r)); await b.close(); process.exit(0); }
  const same = await run("same");
  ok("same: the other world's board was fetched ahead of time, once", same.held === 1, same.held + " downloads before the switch");
  ok("same: the first switch does not download it again", same.after === 0, same.after + " downloads after the switch");
  ok("same: Zenith's board is shown", same.at === zat && same.rows > 5, same.at + " rows " + same.rows);
  const nw = await run("newer");
  ok("newer: a board the server published since is downloaded, once", nw.after === 1, nw.after + " downloads after the switch");
  ok("newer: and it is the one shown", nw.at === nat, "showing " + nw.at + ", newer is " + nat);
  const un = await run("unknown");
  ok("unknown: with no status at fetch time, the first switch checks by downloading once, as before", un.after === 1 && un.at === zat, un.after + " downloads, showing " + un.at);
  const two = await run("two-in-a-minute");
  ok("two boards in one minute: the switch itself still downloads nothing (the time rule is used as a guess)", two.after === 0 && two.at === zat, two.after + " downloads, showing " + two.at);
  ok("two boards in one minute: the guess is checked two minutes later, once, and the newer board is then shown", two.later && two.later.after === 1 && two.later.at === zat + 40000, JSON.stringify(two.later));
  const ids = await run("id-same");
  ok("server names the board held: no download on the switch", ids.after === 0 && ids.at === zat, ids.after + " downloads");
  ok("server names the board held: and none four minutes later either (nothing to check)", ids.later && ids.later.after === 0 && ids.later.at === zat, JSON.stringify(ids.later));
  const ido = await run("id-other");
  ok("server names a different board: it is downloaded on the first switch and shown, whatever the times say", ido.after === 1 && ido.at === zat + 40000, ido.after + " downloads, showing " + ido.at);
  const ro = await run("reordered");
  ok("a status older than the board held is not adopted: one download on the switch, the board held stays", ro.after === 1 && ro.at === zat, ro.after + " downloads, showing " + ro.at);
  ok("and after that one check nothing more is downloaded", ro.later && ro.later.after === 1, JSON.stringify(ro.later));
  const sl = await run("stale");
  ok("a status minutes newer than the board held is not adopted: the newer board is downloaded and shown", sl.after === 1 && sl.at === nat, sl.after + " downloads, showing " + sl.at);
  const rp = await run("rapid");
  ok("six switches in a row: the board ends on Zenith's, with no download repeated", rp.later && rp.later.at === zat && rp.later.after === 0, JSON.stringify(rp.later));
  const all = [same, nw, un, two, ids, ido, ro, sl, rp];
  ok("no script errors", all.every((x) => !x.errs.length), [].concat(...all.map((x) => x.errs)).slice(0, 2).join("; "));
  await b.close(); console.log(log.join("\n")); const f = log.filter((l) => l.startsWith("FAIL")).length; console.log((log.length - f) + " passed, " + f + " failed"); process.exit(f ? 1 : 0);
})().catch((e) => { console.log(log.join("\n")); console.log("FAIL crashed: " + e.message.slice(0, 300)); process.exit(1); });
