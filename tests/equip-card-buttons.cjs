// Every item card on the board carries Watch, Sell list and Log a trade, and equipment also Stat alert (a Mega Deals
// benefit). From Dec 22 2026 the B1 equipment card returned before those buttons were built, so equipment had none of
// them and a stat alert could be made nowhere (site audit SA-77). Recorded market pack, signed out, phone and computer.
// Run: FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/equip-card-buttons.cjs   (exit 1 on any failure, 2 on a crash)
const S = require("./qa/site.cjs");
const log = []; const ok = (n, c, x) => log.push((c ? "ok   " : "FAIL ") + n + (c || x === undefined ? "" : " | " + String(x).slice(0, 300)));
const WANT = ["Watch", "Sell list", "Stat alert", "Log a trade"];
(async () => {
  const site = await S.start();
  try {
    for (const view of ["phone", "desktop"]) {
      for (const [item, q, equip, which] of [["Steel Slain", "", true, "B1 equipment card"], ["Work Gloves", "", true, "B1 equipment card"], ["Steel Slain", "?equip=cur", true, "card before B1"], ["Iron Ore", "", false, "ordinary card"]]) {
        const c = await site.context(view), p = await c.newPage(); const errs = []; p.on("pageerror", (e) => errs.push(e.message));
        await p.goto("https://maplefm.gg/" + q + "#item=" + encodeURIComponent(item), { waitUntil: "load", timeout: 60000 });
        await p.waitForFunction(() => { const D = window.fmD && window.fmD(); return D && !D.preview && document.querySelector("#ip > .eqb1 .b2, #ip > .ih"); }, null, { timeout: 90000 }).catch(() => {});
        await p.waitForTimeout(800);
        // the card before B1 may keep them in its "More stats" fold, drawn when the fold is opened. Watch is at the top of
        // the window (Dec 23 2026): one button for it, not two
        if (!(await p.$("#ip .panelbtns")) && (await p.$("#ip .morew > .cfb"))) { await p.click("#ip .morew > .cfb"); await p.waitForTimeout(600); }
        const r = await p.evaluate(() => ({ b1: !!document.querySelector("#ip > .eqb1 .b2"), btns: [...document.querySelectorAll("#side .cstar, #ip .panelbtns .pbtn")].filter((b) => b.offsetWidth > 0).map((b) => b.textContent.trim()), n: document.querySelectorAll("#ip .panelbtns").length }));
        const tag = `${view}, ${item}${q ? " " + q : ""} (${which})`;
        if (which === "B1 equipment card") ok(`${tag}: the B1 card is drawn (or this proves nothing)`, r.b1, JSON.stringify(r));
        for (const w of WANT) {
          const has = r.btns.some((t) => t.includes(w));
          if (w === "Stat alert" && !equip) ok(`${tag}: no Stat alert on an item without stats`, !has, r.btns.join(", "));
          else ok(`${tag}: shows ${w}`, has, r.btns.join(", ") || "no buttons");
        }
        ok(`${tag}: one row of buttons, not two`, r.n === 1, r.n);
        if (equip) {
          await p.locator("#ip .panelbtns .pbtn", { hasText: "Stat alert" }).first().click({ timeout: 5000 }).catch(() => {});
          const d = await p.evaluate(() => { const d = document.getElementById("alertdlg"); return d && d.open ? d.innerText.split("\n")[0] : null; });
          ok(`${tag}: Stat alert opens the alert window for this item`, d && d.includes(item), d);
        }
        ok(`${tag}: no page errors`, !errs.length, errs.join(" | "));
        await c.close();
      }
    }
  } finally { await site.browser.close(); }
  console.log(log.join("\n")); const bad = log.filter((l) => l.startsWith("FAIL")).length;
  console.log(bad ? bad + " FAILED" : "all ok"); process.exit(bad ? 1 : 0);
})().catch((e) => { console.log(log.join("\n")); console.log("CRASH " + (e && e.stack || e)); process.exit(2); });
