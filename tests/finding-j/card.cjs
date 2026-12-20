// Finding J, the card side: the real board (recorded market pack, offline) opens Work Gloves, then the equipment view is
// drawn for a synthetic copy of that item whose current listings, older asks and sales are all EMPTY and whose "ex"
// field is the public exact-stat file made by tests/finding-j/make_case.py. This is the reviewer's case: what the card
// says about 9 ATT when the only evidence is the public export.
//   NODE_PATH=$(npm root -g) node tests/finding-j/card.cjs PUBLIC.json [OUT.json]
"use strict";
const fs = require("fs"), path = require("path");
const S = require(path.join(__dirname, "..", "qa", "site.cjs"));
const pub = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
(async () => {
  const { browser, open } = await S.start();
  const p = await open("/#item=" + encodeURIComponent("Work Gloves"), "desktop");
  await p.waitForFunction(() => { const D = window.fmD && window.fmD(); return D && !D.preview && document.querySelector("#ip .ih"); }, null, { timeout: 40000 });
  await p.waitForFunction(() => document.querySelector(".eqv .eq-vt"), null, { timeout: 20000 });
  const out = await p.evaluate(async (PUB) => {
    const D = fmD(), base = D.byName["Work Gloves"], ex = PUB.items["Work Gloves"];
    const i = Object.assign({}, base, { buy: [], asks: [], sales: [], ex: ex });
    const host = document.createElement("div"); document.body.appendChild(host);
    await window.FMEQ.render(i, host);
    const T = window.FMEQ._t, LD = T.ladder(i, T.copies(i), "ATT"), r9 = LD.rows.filter((r) => r.v === 9)[0] || null;
    const so = r9 ? T.soldText(r9) : null;
    const tr = [...host.querySelectorAll(".eq-vt tbody tr")].find((t) => { const b = t.querySelector(".eq-vb"); return b && b.textContent === "9"; });
    return { row9: r9 && { exact: r9.exact, mixed: r9.mixed, lines: r9.lines.length }, soldText: so,
             rendered9: tr ? tr.innerText.replace(/\s+/g, " ").trim() : null,
             next: tr && tr.nextElementSibling && tr.nextElementSibling.classList.contains("eq-lnrow") ? tr.nextElementSibling.innerText.replace(/\s+/g, " ").trim() : null,
             all: host.innerText.slice(0, 1500) };
  }, pub);
  console.log(JSON.stringify(out, null, 1));
  if (process.argv[3]) fs.writeFileSync(process.argv[3], JSON.stringify(out, null, 1));
  await browser.close();
})().catch((e) => { console.error(e); process.exit(2); });
