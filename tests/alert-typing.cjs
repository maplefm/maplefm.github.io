// The price alert box in the watch list: what is being typed there stays, whatever draws the list again meanwhile
// (the prices arriving, new prices, another tab), the keyboard's place stays, and the price typed is the one saved.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/alert-typing.cjs [phone|desktop]
"use strict";
const S = require("./qa/site.cjs"), J = JSON.stringify;
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(J(x)).slice(0, 400))); if (!c) fails++; };
const A = "Steely Throwing Knives", B = "Work Gloves", C = "Tree Branch";
(async () => {
  const site = await S.start();
  for (const v of process.argv[2] ? [process.argv[2]] : ["phone", "desktop"]) {
    const say = (n, c, x) => ok(v + ": " + n, c, x), box = (n) => '#watch-rows tr[data-item="' + n + '"] .under-in';
    const open = async (watch) => {
      const c = await site.context(v), p = await c.newPage(); p.errs = []; p.on("pageerror", (e) => p.errs.push(e.message)); p.setDefaultTimeout(20000);
      await p.addInitScript((w) => { if (location.protocol === "about:" || localStorage.getItem("t-set")) return; localStorage.setItem("t-set", "1"); localStorage.setItem("fm-watch", w); }, J(watch || { [A]: { t: 1 }, [B]: { t: 2 }, [C]: { t: 3 } }));
      return p;
    };
    const ready = (p) => p.waitForFunction(() => window.fmD && fmD() && !fmD().preview && fmD().list.length > 100, null, { timeout: 40000 });
    const saved = (p) => p.evaluate(() => JSON.parse(localStorage.getItem("fm-watch"))), now = (p, n) => p.evaluate((s) => { const e = document.querySelector(s); return { value: e && e.value, here: !!e && document.activeElement === e, bad: !!e && e.classList.contains("bad"), told: !!e && e.getAttribute("aria-invalid") === "true" }; }, box(n));
    const redraw = (p) => p.evaluate(() => { const s = document.getElementById("watch-th"); s.dispatchEvent(new Event("change")); });

    // ---- the prices arrive while a price is being typed
    let p = await open(); await p.goto("https://maplefm.gg/#positions"); await p.waitForSelector(box(A), { state: "visible", timeout: 40000 });
    const early = await p.evaluate(() => !window.fmD || !fmD() || !!fmD().preview);
    await p.focus(box(A)); await p.keyboard.type("1234567", { delay: 170 }); await ready(p); let n = await now(p, A);
    say("typed while the list still loads (" + (early ? "before" : "after") + " the prices): every digit is there", n.value === "1234567" && n.here, n);
    await p.keyboard.press("Tab"); await p.waitForTimeout(150); let w = await saved(p);
    say("  and that price is saved", w[A].under === 1234567 && w[A].underT === "1234567", w[A]);

    // ---- any later drawing of the list
    await p.focus(box(B)); await p.keyboard.type("50"); await redraw(p); await p.keyboard.type("0k"); await redraw(p); n = await now(p, B);
    say("the list drawn again halfway keeps the words and the keyboard's place", n.value === "500k" && n.here, n);
    w = await saved(p); say("  half a price is never saved", w[B].under === undefined, w[B]);
    await p.evaluate(() => document.activeElement.blur()); w = await saved(p); say("  leaving the box saves it", w[B].under === 500000 && w[B].underT === "500k", w[B]);
    say("  and the row says for which world", /Windia only/.test(await p.evaluate((s) => document.querySelector(s).closest("tr").innerText, box(B))));

    // ---- several boxes one after another
    await p.focus(box(A)); await p.keyboard.press("ControlOrMeta+a"); await p.keyboard.type("2m"); const at = await p.evaluate((s) => { const e = document.querySelector(s); e.scrollIntoView({ block: "center" }); const r = e.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, box(C));
    if (v === "phone") await p.touchscreen.tap(...at); else await p.mouse.click(...at); await p.waitForTimeout(150); n = await now(p, C); say("one press on the next box is enough to type there", n.here, n);
    await p.keyboard.type("45"); await p.keyboard.press("Enter"); await p.waitForTimeout(100); w = await saved(p); n = await now(p, C);
    say("  both prices are saved, the second one with Enter", w[A].under === 2e6 && w[C].under === 45, w); say("  and Enter leaves the keyboard where it was", n.here && n.value === "45", n);

    // ---- a price that can't be read, and one taken away
    await p.keyboard.press("ControlOrMeta+a"); await p.keyboard.type("1,5m"); await p.keyboard.press("Enter"); await p.waitForTimeout(100); n = await now(p, C); w = await saved(p);
    say("a price that can't be read stays in the box, marked, and changes nothing", n.bad && n.told && n.value === "1,5m" && w[C].under === 45, [n, w[C]]);
    await p.keyboard.press("ControlOrMeta+a"); await p.keyboard.type("60"); await p.keyboard.press("Enter"); await p.waitForTimeout(100); n = await now(p, C); w = await saved(p);
    say("  a good one takes the mark away", !n.bad && !n.told && w[C].under === 60, [n, w[C]]);
    await p.keyboard.press("ControlOrMeta+a"); await p.keyboard.type(" 70 "); await p.keyboard.press("Enter"); await p.waitForTimeout(100); n = await now(p, C); w = await saved(p); say("  and with a space around it the box shows what was saved", n.value === "70" && w[C].under === 70, [n, w[C]]);
    await p.keyboard.press("ControlOrMeta+a"); await p.keyboard.press("Backspace"); await p.keyboard.press("Enter"); await p.waitForTimeout(100); w = await saved(p); say("an emptied box takes the alert away", w[C] && w[C].under === undefined && w[C].uw === undefined, w[C]);

    // ---- another tab of the same browser
    const q = await p.context().newPage(); q.setDefaultTimeout(20000); await q.goto("https://maplefm.gg/#positions"); await ready(q); await q.waitForSelector(box(A), { state: "visible" });
    await p.bringToFront(); await p.focus(box(A)); await q.evaluate((s) => { const e = document.querySelector(s); e.focus(); e.value = "3m"; e.dispatchEvent(new Event("change")); }, box(A)); await p.waitForTimeout(500);
    n = await now(p, A); say("an untouched box shows the price another tab saved", n.value === "3m", n);
    await p.keyboard.press("ControlOrMeta+a"); await p.keyboard.type("4"); await q.evaluate((s) => { const e = document.querySelector(s); e.focus(); e.value = "7k"; e.dispatchEvent(new Event("change")); }, box(B)); await p.waitForTimeout(500); await p.keyboard.type("m"); n = await now(p, A);
    say("a change there doesn't touch what is being typed here", n.value === "4m" && n.here, n); await p.keyboard.press("Tab"); await p.waitForTimeout(150); w = await saved(p); say("  and both are saved", w[A].under === 4e6 && w[B].under === 7000, w);
    await p.focus(box(A)); await p.keyboard.type("9"); await q.evaluate((s) => document.querySelector(s).closest("tr").querySelector(".rm").click(), box(A)); await p.waitForTimeout(500);
    say("an item another tab stopped watching leaves the list, also while its box is in use", !(await p.$(box(A)))); w = await saved(p); say("  and doesn't come back", !w[A], w);
    say("removing an item here takes its row away", await p.evaluate((s) => { const r = document.querySelector(s).closest("tr"); r.querySelector(".rm").click(); return !document.querySelector(s); }, box(B)));
    // the drawing alone: whatever comes, goes or changes places, the row in use is never moved, or its box would close
    const src = require("fs").readFileSync(require("path").join(__dirname, "..", "assets/board.js"), "utf8"), i0 = src.indexOf("  function stayRows("), fn = src.slice(i0, src.indexOf("\n  }\n", i0) + 4);
    const bad = await p.evaluate((fn) => {
      const stay = new Function(fn + "; return stayRows;")(), out = [], mk = (n) => { const r = document.createElement("tr"); r.dataset.item = n; r.innerHTML = "<td>" + n + "</td><td><input></td>"; r.querySelector("input")._was = ""; return r; };
      const t = document.createElement("table"), b = document.createElement("tbody"); t.appendChild(b); document.body.prepend(t);
      for (const [was, use, now] of [["abc", "c", "bca"], ["abc", "a", "cba"], ["abcd", "b", "dcba"], ["abc", "b", "xbyz"], ["ab", "", "ba"], ["", "", "ab"], ["abc", "b", "b"], ["abc", "a", "a"], ["abcd", "d", "dabc"]]) {
        b.textContent = ""; stay(b, [...was].map(mk)); const u = use && b.querySelector('[data-item="' + use + '"] input'); if (u) { u.focus({ preventScroll: true }); u.value = "12"; }
        stay(b, [...now].map(mk)); const got = [...b.children].map((r) => r.dataset.item).join(""); if (got !== now || (u && (document.activeElement !== u || u.value !== "12"))) out.push([was, use, now, got]);
      } t.remove(); return out; }, fn);
    say("rows that come, go or change places never move the one in use", !bad.length, bad);
    say("no page error", !p.errs.length, p.errs); await p.context().close();
  }
  await site.browser.close(); console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("CRASH " + e.message); process.exit(2); });
