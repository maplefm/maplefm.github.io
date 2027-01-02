// "Buyers in chat" on an item's card, the filter "Only items people are buying" and the sell list's advice (Dec 25 2026).
// They said "top offer 2.5M from 2 offers" for an offer nearly three days old, without its age, and "from 0 offers"
// once the server's copy of the board had left the old offer out. Now they count the offers of the time the filter
// names, and say how old the top one is. Made-up offers on the recorded pack market-a, on a computer and on a phone.
// Run: node tests/buy-offers.cjs [--faults]   (exit 1 on any failure; --faults plants faults, each must be noticed)
const fs = require("fs"), os = require("os"), path = require("path"), cp = require("child_process"), R = path.join(__dirname, "..");
process.env.FIXTURE = process.env.FIXTURE || "market-a";
if (process.argv.includes("--faults")) {
  const js = fs.readFileSync(path.join(R, "assets", "board.js"), "utf8"), F = {
    "old offers never leave": ["now - x.t <= OFFER_KEEP; }", "true; }"],
    "the filter counts every offer": ["(onlyBids && !offers(i).length)", "(onlyBids && !(i.bids || []).length)"],
    "the age of another offer": ['" · " + ago(top.t)', '" · " + ago(of[of.length - 1].t)'],
    "the lowest offer on top": ["x.u > m.u ||", "x.u < m.u ||"],
    "the count takes in old offers": [': of.length + " offers, top "', ': i.bids.length + " offers, top "'],
    "the advice forgets the age": ['" in chat " + ago(ad.bid.t)', '" in chat"'],
    "the advice takes any offer": ["return !mid || x.u <= mid * 2.5;", "return true;"],
    "the server's copy drops kept offers": [" || (l.b && T - l.t <= OFFER_KEEP)", ""] };
  let bad = 0;
  for (const n of Object.keys(F)) {
    const [a, b] = F[n]; if (js.split(a).length !== 2) { console.log("FAIL the planted fault has no place: " + n); bad++; continue; }
    // within the usual three days the server's copy never dropped them: that fault can only show when offers are kept longer
    if (/server's copy/.test(n) && /OFFER_KEEP = DAY;/.test(js)) { console.log("--   can't show with 24 hours: " + n); continue; }
    const d = fs.mkdtempSync(path.join(os.tmpdir(), "offers-")); fs.mkdirSync(d + "/assets"); fs.writeFileSync(d + "/assets/board.min.js", js.replace(a, b));
    const r = cp.spawnSync(process.execPath, [__filename], { env: Object.assign({}, process.env, { SITE_OVERLAY: d }), encoding: "utf8" }), red = (r.stdout || "").split("\n").filter((l) => /^FAIL/.test(l));
    fs.rmSync(d, { recursive: true }); const ran = /checks, /.test(r.stdout || "");
    if (!ran || !red.length) bad++; console.log((ran && red.length ? "ok   planted: " : "FAIL not noticed: ") + n + (red.length ? " -> " + red[0].slice(5, 110) : ran ? "" : " (the test didn't run) " + String(r.stderr).slice(0, 200)));
  }
  process.exit(bad ? 1 : 0);
}
const S = require(path.join(__dirname, "qa", "site.cjs"));
const log = []; const ok = (n, c, x) => log.push((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(x === undefined ? "" : typeof x === "string" ? x : JSON.stringify(x)).slice(0, 300)));
(async () => {
  const cap = /id="f-bids"><span>[^<]*<small>([^<]*)</.exec(fs.readFileSync(path.join(R, "index.html"), "utf8"))[1], m = /, last (\d+) (hours|days)$/.exec(cap);
  ok("the filter names its time", !!m, cap); const KEEP = m ? +m[1] * (m[2] === "days" ? 24 : 1) : 0;
  const { browser, context } = await S.start();
  try {
    for (const view of ["desktop", "phone"]) {
      const c = await context(view), p = await c.newPage(), errs = [], say = (n) => view + ": " + n; p.on("pageerror", (e) => errs.push(e.message));
      await p.goto("https://maplefm.gg/", { waitUntil: "domcontentloaded" });
      await p.waitForFunction(() => window.fmD && window.fmD() && !window.fmD().preview && window.fmD().list.length > 50 && document.querySelector("#rows tr[data-item]"), null, { timeout: 90000 });
      // [hours old, price as a share of typical], newest last
      const O = { a: [[67, 1.2], [11, 0.9]], b: [[67, 0.9]], c: [[142, 0.9]], d: [[200, 0.9]], e: [[200, 0.7], [20, 0.9], [3, 0.9], [22, 0.8]], f: [[5, 40]] };
      const N = await p.evaluate((O) => {
        const D = window.fmD(), I = D.list.filter((i) => !i.equip && i.typ > 1000 && i.typ < 5e6 && i.n >= 5 && i.cat !== "Cash" && i.kind === "sale" && !/[():]/.test(i.item) && D.byName[i.item] === i).slice(0, 6), N = {};
        D.list.forEach((i) => { i.bids = []; delete i.bid; });
        Object.keys(O).forEach((k, x) => { const i = I[x]; N[k] = { item: i.item, typ: i.typ }; O[k].forEach(([h, s]) => { const u = Math.round(i.typ * s), l = { i: i.item, s: "Testbuyer" + x, u, p: u, q: 1, n: 0, t: Date.now() - h * 36e5 - 6e4, b: true, chat: true, stream: true, mg: "sm", so: false, x: null, c: 0, r: "chat", who: "Test" }; i.bids.push(l); i.all.push(l); D.L.push(l); }); });
        return N;
      }, O);
      // "2.5M" within the rounding of a short number
      const near = (t, u) => { const x = /(?:offer,|top) ([\d.,]+)([KMB]?)/.exec(t), v = x && +x[1].replace(/,/g, "") * { "": 1, K: 1e3, M: 1e6, B: 1e9 }[x[2]]; return Math.abs(v - u) <= u * 0.06; };
      const card = async (k) => {
        await p.evaluate((n) => { location.hash = "item=" + encodeURIComponent(n); }, N[k].item);
        await p.waitForFunction((n) => { const h = document.querySelector("#ip .ih"); return h && h.innerText.indexOf(n) >= 0; }, N[k].item, { timeout: 15000 });
        await p.evaluate(() => { const f = document.querySelector("#ip .morew .cfb"); if (f && f.getAttribute("aria-expanded") !== "true") f.click(); }); await p.waitForTimeout(250);
        const t = await p.evaluate(() => { const b = document.querySelector("#ip .bids"); return b ? { t: b.innerText.replace(/\s+/g, " ").trim(), seen: !!b.offsetParent, wide: b.scrollWidth <= b.clientWidth + 1, lines: Math.round((b.clientHeight - 14) / (parseFloat(getComputedStyle(b).fontSize) * 1.5)),
          // GitHub's machines have none of the site's letters and draw a much wider one: there the line may take a second row
          row: (() => { const c = document.createElement("canvas").getContext("2d"), s = getComputedStyle(b), w = (f) => { c.font = s.fontWeight + " " + s.fontSize + " " + f; return c.measureText(b.innerText).width; }; return w(s.fontFamily) > 1.08 * w("'Liberation Sans', Arial") ? 2 : 1; })() } : null; });
        await p.evaluate(() => { location.hash = ""; }); await p.waitForTimeout(250); return t;
      };
      const kept = (k) => O[k].filter(([h]) => h < KEEP);
      for (const k of Object.keys(O)) {
        const got = await card(k), w = kept(k).sort((a, b) => b[1] - a[1] || a[0] - b[0]), top = w[0];
        const age = top && (top[0] < 48 ? top[0] + "h ago" : Math.round(top[0] / 24) + "d ago"), head = top && "Buyers in chat: " + (w.length === 1 ? "1 offer, " : w.length + " offers, top "), end = " · " + age;
        ok(say("offers " + O[k].map((x) => x[0] + "h").join(", ") + " old: " + (top ? "the card says " + head + "…" + end : "the card says nothing")), top ? got && got.t.indexOf(head) === 0 && got.t.endsWith(end) && near(got.t, N[k].typ * top[1]) && got.seen && got.wide && got.lines <= got.row : !got, got);
      }
      // the filter shows exactly the items whose card names an offer
      const list = () => p.evaluate(() => { const f = document.getElementById("f-bids"); if (!f.checked) f.click(); f.dispatchEvent(new Event("change", { bubbles: true })); return [...document.querySelectorAll("#rows tr[data-item]")].map((r) => r.dataset.item).sort(); });
      const names = (f) => Object.keys(O).filter(f).map((k) => N[k].item).sort().join();
      let L = await list(); await p.waitForTimeout(400); L = await list();
      ok(say("the filter lists exactly the items with an offer from the last " + KEEP + " hours"), L.join() === names((k) => kept(k).length), L);
      // the server's copy keeps every offer the page still counts, and an item without one never says "0 offers"
      const left = await p.evaluate(() => { const M = window.fmD(), was = M.snap; M.snap = 0; const j = window.fmSnap(); M.snap = was; const D = window.fmSnapDec(JSON.parse(j)), o = {}; D.list.forEach((i) => { if (i.bids && i.bids.length) o[i.item] = i.bids.length; }); return o; });
      ok(say("the server's copy holds every offer that counts"), Object.keys(O).every((k) => (left[N[k].item] || 0) >= kept(k).length), left);
      // the sell list's advice: the same offers, with the age, and not one far above the usual price
      await p.evaluate((n) => { const f = document.getElementById("f-bids"); if (f.checked) f.click(); }, 0);
      const why = {}; for (const k of ["a", "b", "f"]) {
        await p.evaluate((n) => { location.hash = "item=" + encodeURIComponent(n); }, N[k].item); await p.waitForFunction((n) => { const h = document.querySelector("#ip .ih"); return h && h.innerText.indexOf(n) >= 0; }, N[k].item);
        await p.evaluate(() => { const b = [...document.querySelectorAll("#ip .pbtn")].find((x) => x.textContent === "+ Sell list"); b.click(); }); await p.waitForTimeout(150); await p.evaluate(() => { location.hash = ""; }); await p.waitForTimeout(150);
      }
      await p.evaluate(() => { document.getElementById("tab-sell").click(); }); await p.waitForTimeout(600);
      const W = await p.evaluate(() => [...document.querySelectorAll("tr.whyrow")].map((r) => [(r.previousElementSibling || r).textContent, r.textContent.replace(/\s+/g, " ")]));
      for (const k of ["a", "b", "f"]) why[k] = (W.find((x) => x[0].indexOf(N[k].item) >= 0) || [])[1];
      ok(say("the sell list gives its advice"), why.a && why.b && why.f, W);
      ok(say("advice: the top offer that counts, with its age"), new RegExp("[aA] buyer offered .* in chat " + (KEEP > 67 ? "3d" : "11h") + " ago").test(why.a || ""), why.a);
      ok(say("advice: an offer that is too old isn't named"), /a buyer offered/i.test(why.b || "") === KEEP > 67, why.b);
      ok(say("advice: 40 times the usual price isn't an offer to count on"), why.f && !/a buyer offered/i.test(why.f), why.f);
      // a page left open: as time passes the offers leave by themselves
      await p.evaluate((h) => { window.fmD().list.forEach((i) => (i.bids || []).forEach((x) => { x.t -= h * 36e5; })); document.getElementById("tab-prices").click(); }, KEEP - 12);
      await p.waitForTimeout(400); L = await list(); await p.waitForTimeout(300); L = await list();
      ok(say("a page left open lets offers go when their time is up"), L.join() === names((k) => O[k].some(([h]) => h < 12)), L);
      ok(say("no script errors"), !errs.length, errs.join(" | ")); await c.close();
    }
  } finally { await browser.close(); }
  console.log(log.join("\n")); const bad = log.filter((l) => /^FAIL/.test(l)).length; console.log(log.length + " checks, " + bad + " failed"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
