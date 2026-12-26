// The Mega Deals list never says a deal is still up when no scanner has been back to the shop: it gives the time the listing
// was last seen. Runs the page's own function on made-up listings.
// Run: node tests/mega-seen.mjs            BOARD=<file> checks another copy of assets/board.js
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { spawnSync } from "node:child_process"; import { fileURLToPath } from "node:url";
const ME = fileURLToPath(import.meta.url), SRC = path.join(path.dirname(ME), "../assets/board.js"), js = fs.readFileSync(process.env.BOARD || SRC, "utf8");
const part = (name) => { const i = js.indexOf("  function " + name + "("), e = js.indexOf("\n", i); return js.slice(i, e).trimEnd().endsWith("}") ? js.slice(i, e + 1) : js.slice(i, js.indexOf("\n  }\n", i) + 5); };
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const NOW = 2000000000000, min = 60000;
const now = (deal, buy, sales) => { const r = new Function("D", "H", "mySold", "Date", part("ageSt") + part("copySt") + part("megaNow") + "return megaNow(" + JSON.stringify(deal) + ");")(
  { byName: { "Work Gloves": { buy: buy || [], sales: sales || [] } } }, 36e5, () => false, { now: () => NOW }); return r.st + " " + Math.round((NOW - r.seen) / min); };
const deal = (m) => ({ item: "Work Gloves", s: "MossyPebbles", p: 900000, t: (NOW - m * min) / 1000 }), at = (m, o) => Object.assign({ s: "mossypebbles", u: 900000, t: NOW - m * min }, o);
const is = (n, got, want) => ok(n, got === want, { got, want });
is("posted 40 minutes ago, nobody back since: seen 40 minutes ago", now(deal(40), [at(41)]), "recent 40");
is("posted 40 minutes ago, seen again 5 minutes ago", now(deal(40), [at(5)]), "up 5");
is("over two hours: maybe, with its age", now(deal(200), [at(201)]), "maybe 200");
is("reported sold", now(deal(40), [at(5, { st: "sold", sold: 2 })]), "reported 5");
is("gone from its shop", now(deal(40), [at(5, { st: "gone" })]), "gone 5");
is("a sale of it since the post", now(deal(40), [], [at(10)]), "sold 10");
is("another copy's older sale isn't this one's", now(deal(40), [], [at(90)]), "recent 40");
is("another seller's or another price isn't it", now(deal(40), [at(5, { s: "someone" }), at(5, { u: 800000 })]), "recent 40");
if (!process.env.BOARD) { const f = path.join(os.tmpdir(), "board-" + process.pid + ".js"), a = "st: open ? ageSt(last) : copySt(x), seen: last", bad = js.replace(a, 'st: open ? "up" : copySt(x), seen: Date.now()'); fs.writeFileSync(f, bad);
  const o = spawnSync(process.execPath, [ME], { env: { ...process.env, BOARD: f }, encoding: "utf8" }).stdout; fs.unlinkSync(f); ok("planted: always up and just seen", bad !== js && o.includes("FAIL posted 40 minutes ago, nobody back"), o); }
console.log(fails ? "FAILED" : "all passed"); process.exit(fails ? 1 : 0);
