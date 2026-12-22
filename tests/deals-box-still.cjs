// The deals box above the board keeps one size (Dec 7 2026, the owner: a new listing filling a line in it shook the
// whole page). Loads the live board with this branch's files as a member (a test key swapped into the served script),
// then feeds the box 0, 1, 2, 3, 5 and 9 deals and checks its height and where the board under it sits never change,
// that nothing in it wraps or spills, and that the browser records no layout shift.
// Run: NODE_PATH=$(npm root -g) node tests/deals-box-still.cjs [desktop|phone|phone360] [shot.png]
// phone360 is a 360 px Android-size phone, the narrowest the owner asked the price labels to be checked at (Dec 22 2026)
const pw = require("playwright"), fs = require("fs"), crypto = require("crypto"), R = require("path").join(__dirname, "..") + "/";
const P360 = process.argv[2] === "phone360", PHONE = process.argv[2] === "phone" || P360, SHOT = process.argv[3];
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : ""));
(async () => {
  const b = require("./fixture.cjs").attach(await pw.chromium.launch()), ctx = await b.newContext(PHONE ? Object.assign({}, pw.devices[P360 ? "Galaxy S8" : "iPhone 13"]) : { viewport: { width: 1440, height: 900 }, deviceScaleFactor: SHOT ? 2 : 1 });
  const KEY = "test-key", HASH = crypto.createHash("sha256").update("maplefm-club:" + KEY).digest("hex");
  await ctx.route(/api\.maplefm\.gg\/hit/, (r) => r.fulfill({ status: 204, body: "" }));
  await ctx.route(/^https:\/\/maplefm\.gg\/(\?[^#]*)?$|^https:\/\/maplefm\.gg\/assets\/(board\.min\.js|board\.min\.css|nav\.css)/, (r) => {
    const u = new URL(r.request().url()), f = u.pathname === "/" ? "index.html" : u.pathname.slice(1); let body = fs.readFileSync(R + f, "utf8");
    // the test's own key, and a hook to hand the box its deals
    if (/board\.min\.js$/.test(f)) { const real = /CLUB_HASH = "([0-9a-f]{64})"/.exec(fs.readFileSync(R + "assets/board.js", "utf8"))[1]; if (body.indexOf(real) < 0) throw new Error("club hash not found in the script"); body = body.split(real).join(HASH); }
    r.fulfill({ body, contentType: f.endsWith(".js") ? "application/javascript" : f.endsWith(".css") ? "text/css" : "text/html" });
  });
  await ctx.addInitScript((k) => { try { localStorage.setItem("fm-club", k); } catch (e) {}
    window.__ls = []; new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__ls.push(e.value); }).observe({ type: "layout-shift", buffered: true }); }, KEY);
  const p = await ctx.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
  await p.goto("https://maplefm.gg/", { waitUntil: "load", timeout: 90000 });
  await p.waitForFunction(() => document.body.classList.contains("club") && document.querySelector("#rows tr, #prices-view tr"), null, { timeout: 120000 });
  await p.waitForTimeout(6000);
  ok("a member sees the deals box even with no deal", await p.evaluate(() => !document.getElementById("alert").hidden));
  // the box drawn the way renderAlert draws it, for n deals (the real rows' markup, long names and all)
  const draw = (n) => p.evaluate((n) => {
    const a = document.getElementById("alert"), ul = document.getElementById("alert-list"), mk = (t, c, x) => { const e = document.createElement(t); e.className = c; e.textContent = x; return e; };
    const N = matchMedia("(max-width: 640px)").matches ? 2 : 3; a.classList.toggle("none", !n); ul.textContent = "";
    document.getElementById("alert-count").textContent = n ? "💰 " + n + " flips ready · best +1,234,567 profit and a long tail of words to fill the line on a phone" : "No flips right now";
    const fee = document.getElementById("alert-fee"); if (fee) { fee.textContent = ""; fee.hidden = !n; if (n) { fee.appendChild(mk("span", "sep", "· ")); fee.appendChild(mk("span", "", "best +1,234,567 est. profit before fees")); } }
    if (!n) ul.appendChild(mk("span", "alert-row more", "New ones show here the moment they're listed."));
    for (let k = 0; k < Math.min(n, N); k++) { const li = mk("span", "alert-row", ""); li.dataset.k = k;
      li.appendChild(mk("span", "n", "3m ago")); li.appendChild(mk("span", "it", "Ink-and-Wash Thought Bubble Ring Coupon of Great Length ×" + (k + 1)));
      li.appendChild(mk("span", "pr", "1,234,567 ea")); const pc = mk("span", "pc", ""); pc.appendChild(mk("b", "mz", "+456K")); pc.appendChild(mk("span", "", " 31% under typical")); pc.appendChild(mk("em", "chkt", "roll unknown · hover it before buying")); li.appendChild(pc);
      li.appendChild(mk("span", "wh", "SomeLongSellerName, CH 12, Free Market 14")); ul.appendChild(li); }
    if (n > N) ul.appendChild(mk("span", "alert-row more", "+" + (n - N) + " more on the Best deals tab"));
    document.getElementById("alert-new").hidden = !n;
    const r = a.getBoundingClientRect(), nx = document.querySelector(".main") || a.nextElementSibling, lr = ul.getBoundingClientRect();
    const spill = [...ul.querySelectorAll(".alert-row > span, .alert-row.more")].filter((e) => { const q = e.getBoundingClientRect(); return q.width && (q.bottom > lr.bottom + 1 || q.right > r.right + 1); }).length;
    return { h: Math.round(r.height * 10) / 10, next: Math.round(nx.getBoundingClientRect().top * 10) / 10, spill, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, head: Math.round(a.querySelector(".alert-head").getBoundingClientRect().height),
      fee: fee && !fee.hidden ? (() => { const q = fee.getBoundingClientRect(), h = a.querySelector(".alert-head").getBoundingClientRect(); return q.width > 0 && document.getElementById("alert-count").clientWidth >= 120 && fee.scrollWidth <= fee.clientWidth + 1 && q.right <= r.right + 1 && q.bottom <= h.bottom + 1 && q.top >= h.top - 1; })() : null };
  }, n);
  await p.evaluate(() => { window.scrollTo(0, 0); window.__ls.length = 0; });
  const got = []; for (const n of [0, 1, 2, 3, 5, 9, 1, 0, 9]) { got.push(Object.assign({ n }, await draw(n))); await p.waitForTimeout(250); }
  if (SHOT) { await draw(9); await p.evaluate(() => document.getElementById("alert").scrollIntoView({ block: "center" })); await p.waitForTimeout(300); await p.screenshot({ path: SHOT.replace(".png", "-9.png") }); await draw(1); await p.screenshot({ path: SHOT.replace(".png", "-1.png") }); await draw(0); await p.screenshot({ path: SHOT.replace(".png", "-0.png") }); }
  const hs = [...new Set(got.map((g) => g.h))], ns = [...new Set(got.map((g) => g.next))];
  ok("the box is one height for 0 to 9 deals", hs.length === 1, JSON.stringify(got.map((g) => g.n + ":" + g.h)));
  ok("the board under it never moves", ns.length === 1, ns.join(","));
  ok("nothing spills out of the box", got.every((g) => !g.spill), JSON.stringify(got.map((g) => g.spill)));
  ok("the headline keeps one height", new Set(got.map((g) => g.head)).size === 1);
  // CF-029 part 4 (Dec 22 2026): "est. profit before fees" is never cut off or pushed out of the headline, phone or computer,
  // and never squeezes the deal count and best profit beside it to nothing
  ok("\"est. profit before fees\" shows whole whenever a profit does", got.every((g) => g.fee !== false) && got.some((g) => g.fee === true), JSON.stringify(got.map((g) => g.fee)));
  ok("no sideways scroll", got.every((g) => g.sw <= g.cw + 1));
  const ls = await p.evaluate(() => window.__ls.reduce((a, v) => a + v, 0));
  ok("the browser saw no layout shift while deals came and went", ls < 0.001, "shift " + ls.toFixed(4));
  // the real thing: a live refresh redraws the box through renderAlert and it is still that height
  await p.waitForTimeout(20000);
  const live = await p.evaluate(() => { const a = document.getElementById("alert"); return { h: Math.round(a.getBoundingClientRect().height * 10) / 10, hidden: a.hidden, text: document.getElementById("alert-count").textContent.slice(0, 60), rows: a.querySelectorAll(".alert-row[data-k]").length }; });
  ok("after a live refresh the box is still up and the same height", !live.hidden && live.h === hs[0], JSON.stringify(live));
  ok("at most " + (PHONE ? 2 : 3) + " deals shown", live.rows <= (PHONE ? 2 : 3));
  ok("no page errors", !errs.length, errs.join(" | "));
  console.log(log.join("\n")); await b.close(); process.exit(log.some((l) => /^FAIL/.test(l)) ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
