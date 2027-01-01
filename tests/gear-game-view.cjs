// On a gear page a listing opens the item as the game shows it: with the mouse on its line, or a tap on a phone. The gear
// view had lost this on Dec 21 2026, every other list still had it. It opens only when asked for, and only on a copy that
// was read in full, so each number in it is that copy's own. Never on Report sold, a shop's place, or while comparing.
// Run: NODE_PATH=$(npm root -g) node tests/gear-game-view.cjs [phone|desktop]
"use strict";
const S = require("./qa/site.cjs"), J = JSON.stringify;
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + String(J(x)).slice(0, 500))); if (!c) fails++; };
// the popup's words for each stat; magic defense is shown nowhere, weapon defense only on items without another stat
const WORD = { STR: "STR", DEX: "DEX", INT: "INT", LUK: "LUK", HP: "MaxHP", MP: "MaxMP", ATT: "Weapon Attack", MATT: "Magic Attack", ACC: "Accuracy", AVOID: "Evasion", SPEED: "Speed", JUMP: "Jump", CRIT: "Critical Rate", CRITDMG: "Critical Damage" };
(async () => {
  const site = await S.start();
  for (const v of ["phone", "desktop"]) if (!process.argv[2] || process.argv[2] === v) {
    const say = (n, c, x) => ok(v + ": " + n, c, x), c = await site.context(v), p = await c.newPage(), errs = [], touch = v === "phone"; p.on("pageerror", (e) => errs.push(e.message)); p.setDefaultTimeout(40000);
    const tip = () => p.evaluate(() => { const t = document.querySelector("#gtip"); return t && !t.hidden ? t.innerText : ""; });
    const away = async () => { if (touch) await p.locator("#ip .b2-same, #ip .b2-h, #ip h2, #ip .b2").first().tap({ position: { x: 2, y: 2 } }); else await p.mouse.move(1, 1); await p.waitForTimeout(120); };
    // the list is drawn again when new prices arrive, which can take a line away just as it is scrolled to: once more then
    const on = async (k, sel, again) => { const e = p.locator("#ip .b2-shop").nth(k).locator(sel); try { await e.evaluate((n) => n.scrollIntoView({ block: "center" })); await p.waitForTimeout(80); await (touch ? e.tap({ timeout: 5000 }) : e.hover({ timeout: 5000 })); } catch (x) { if (again || !/attached|Timeout/.test(x.message)) throw x; return on(k, sel, true); } await p.waitForTimeout(150); };
    const show = async (w, item) => { await p.goto("about:blank"); await p.goto("https://maplefm.gg/?w=" + w + "#item=" + encodeURIComponent(item)); await p.waitForFunction((n) => window.fmD && fmD() && !fmD().preview && window.FMEQB && FMEQB.current() && FMEQB.current().name === n && document.querySelector("#ip .b2-shop"), item); await p.waitForTimeout(600); };
    let read = 0, not = 0;
    for (const [w, item] of [["windia", "Work Gloves"], ["windia", "Green Napoleon"], ["windia", "Pan Lid"], ["zenith", "Red Viper"]]) {
      await show(w, item); say(item + ", " + w + ": nothing opens by itself", (await tip()) === "", await tip());
      for (let i = 0; i < 2 && await p.locator('#ip [data-act="more"]').count(); i++) { const m = p.locator('#ip [data-act="more"]').first(); await (touch ? m.tap() : m.click()); await p.waitForTimeout(200); }
      const L = await p.evaluate(() => { const m = FMEQB.current(), B = m.rg.base, r = FMEQB.listings(); return [...document.querySelectorAll("#ip .b2-shop")].map((e, k) => { const x = r[k].l.x || {}; return { k, x, u: r[k].u, who: e.querySelector(".b2-who").textContent, whole: x.SLOTS != null && Object.keys(B).every((s) => !B[s] || s === "SLOTS" || s === "MDEF" || x[s] != null), able: e.classList.contains("gtipable") }; }); });
      const no = L.filter((l) => !l.whole), yes = L.filter((l) => l.able); say(item + ", " + w + ": no copy that wasn't read in full can be opened (" + no.length + " of " + L.length + ")", no.every((l) => !l.able), no.filter((l) => l.able)); say(item + ", " + w + ": the others can", yes.length > 2 && yes.length >= (L.length - no.length) * 0.8, [yes.length, L.length - no.length]);
      for (const l of yes.filter((_, i) => i % Math.ceil(yes.length / 4) === 0)) {
        await on(l.k, ".b2-pr"); const t = await tip(); read++;
        const lines = Object.fromEntries(t.split("\n").map((s) => /^([A-Za-z ]+): \+(\d+)/.exec(s)).filter(Boolean).map((m) => [m[1], +m[2]])), want = Object.fromEntries(Object.keys(WORD).filter((s) => l.x[s] != null).map((s) => [WORD[s], l.x[s]])), def = lines["Weapon Def."]; delete lines["Weapon Def."];
        say(item + ", " + w + ", line " + (l.k + 1) + ": its own stats and slots, all of them and no other", J(Object.entries(lines).sort()) === J(Object.entries(want).sort()) && (def === undefined || def === l.x.WDEF) && t.includes("Remaining Enhancements: " + l.x.SLOTS) && !/not read|Not hovered|base stats|Magic Def/i.test(t), [l, t]);
        await away(); say(item + ", line " + (l.k + 1) + ": it goes away again", (await tip()) === "", await tip());
      }
      for (const l of no.slice(0, 2)) { not++; await on(l.k, ".b2-pr"); say(item + ", " + w + ", line " + (l.k + 1) + ": not read in full, nothing opens", (await tip()) === "", await tip()); await away(); }
    }
    say("copies of both kinds were tried", read > 8 && not > 0, [read, not]);
    await show("windia", "Work Gloves"); const i = await p.evaluate(() => [...document.querySelectorAll("#ip .b2-shop")].findIndex((e) => e.classList.contains("gtipable")));
    if (!touch) { await on(i, ".b2-rep"); say("Report sold opens no item", (await tip()) === "", await tip()); await away(); }
    await on(i, ".pin"); say("a shop's place opens its map, not the item", (await tip()) === "" && await p.locator(".pinpop").count() === 1, await tip()); await p.keyboard.press("Escape"); await p.waitForTimeout(300);
    const cmp = p.locator('#ip [data-act="cmp"]').first(); await (touch ? cmp.tap() : cmp.click()); await p.waitForSelector("#ip .b2-pick"); await on(0, ".b2-pr"); say("while comparing a press only ticks the copy", (await tip()) === "" && await p.locator("#ip .gtipable").count() === 0, await tip());
    say("no sideways scrolling", await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 0); say("no page error", !errs.length, errs); await c.close();
  }
  await site.browser.close(); console.log(fails ? fails + " FAILED" : "all ok"); process.exit(fails ? 1 : 0);
})().catch((e) => { console.log("FAIL crashed: " + e.message); process.exit(1); });
