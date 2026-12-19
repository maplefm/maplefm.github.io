#!/usr/bin/env node
// Opens the standalone file from disk with every network request blocked and checks it works: home, a record page,
// search, and no script errors.   node offline.cjs <file.html>
"use strict";
const { chromium } = require("playwright"), path = require("path");
(async () => {
  const f = path.resolve(process.argv[2]); const b = await chromium.launch(); const ctx = await b.newContext({ offline: true }); const p = await ctx.newPage();
  const errs = [], net = []; p.on("pageerror", e => errs.push(e.message)); p.on("request", r => { if (!r.url().startsWith("file:") && !r.url().startsWith("data:")) net.push(r.url()); });
  await p.goto("file://" + f + "#/"); await p.waitForSelector("main .tiles", { timeout: 20000 });
  const r = [];
  r.push(["home-loads", await p.locator(".tile").count() === 10]);
  await p.evaluate(() => { location.hash = "#/monster/snail"; }); await p.waitForFunction(() => document.querySelector("main h1") && document.querySelector("main h1").textContent === "Snail");
  r.push(["record-page", (await p.locator("#s-spawns_on-out a").count()) > 10]);
  await p.fill("#q", "lucky"); r.push(["search", (await p.locator("#sres [role=option]").first().textContent()).includes("Lucky Seven")]);
  r.push(["no-network", net.length === 0]); r.push(["no-script-errors", errs.length === 0]);
  r.forEach(([n, okk]) => console.log((okk ? "ok - " : "FAIL - ") + n)); console.log(net.slice(0, 3).join(" "), errs.slice(0, 2).join(" "));
  await b.close(); process.exit(r.every(x => x[1]) ? 0 : 1);
})();
