// The fixture tool itself (Dec 15 2026): what it must hold for the market checks to mean anything. No browser.
// Run: node tests/fixture-selftest.cjs
const fs = require("fs"), path = require("path"), zlib = require("zlib"), crypto = require("crypto");
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : ""));
const fx = require("./fixture.cjs"), ix = fx.load("market-a");
const E = ix.entries, keys = Object.keys(E);
ok("the pack exists and says when it was recorded", ix.at > 1.79e12 && keys.length >= 25, keys.length + " answers, recorded " + new Date(ix.at).toISOString());
ok("every answer's file is present and unpacks to the size recorded", keys.every((k) => { try { return !E[k].bytes || zlib.gunzipSync(fs.readFileSync(path.join(ix.dir, E[k].file))).length === E[k].bytes; } catch (e) { return false; } }));
ok("no file in the pack is unlisted", fs.readdirSync(ix.dir).filter((f) => f.endsWith(".gz")).every((f) => keys.some((k) => E[k].file === f)));
const need = ["https://api.maplefm.gg/data/snap", "https://api.maplefm.gg/data/snap?w=zenith", "https://api.maplefm.gg/data/fast", "https://api.maplefm.gg/data/fast?world=zenith", "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/summary-public.json", "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/itemdb.json"];
ok("both worlds' boards, both fast lanes, the summary and the item list are in it", need.every((k) => E[k] && E[k].bytes > 100), need.filter((k) => !E[k]).join());
// what the three market checks need the market to hold, read from the pack itself
const snap = JSON.parse(fx.body(ix, E["https://api.maplefm.gg/data/snap"]).toString()), W = snap.words.i || [];
const has = (n) => W.indexOf(n) >= 0;
ok("the Windia board in the pack lists Pan Lid and Work Gloves", has("Pan Lid") && has("Work Gloves"));
const zs = JSON.parse(fx.body(ix, E["https://api.maplefm.gg/data/snap?w=zenith"]).toString());
ok("the Zenith board in the pack has listings", zs.n > 1000, zs.n + " rows");
ok("the pack holds no sign-in, key or token", !keys.some((k) => /token|key=|session|secret/i.test(k)) && JSON.parse(fx.body(ix, E["https://api.maplefm.gg/me"]).toString()).signedIn !== true, fx.body(ix, E["https://api.maplefm.gg/me"]).toString().slice(0, 40));
// address matching: clock and cache parameters never matter, meaningful ones do
ok("cache and clock parameters are ignored", fx.norm("https://api.maplefm.gg/data/live?after=123&world=zenith&t=9") === "https://api.maplefm.gg/data/live?world=zenith" && fx.norm("https://maplefm.gg/i/missing.json?d=2026-12-15") === "https://maplefm.gg/i/missing.json");
ok("a world or an item in the address still matters", fx.norm("https://api.maplefm.gg/data/snap?w=zenith") !== fx.norm("https://api.maplefm.gg/data/snap") && fx.norm("https://api.maplefm.gg/market?world=Windia") !== fx.norm("https://api.maplefm.gg/market?world=Zenith"));
ok("only data addresses are replayed, never the page or its scripts", fx.DATA.test("https://api.maplefm.gg/data/fast") && fx.DATA.test("https://maplefm.gg/data/abbr.json") && !fx.DATA.test("https://maplefm.gg/assets/board.min.js") && !fx.DATA.test("https://maplefm.gg/") && !fx.DATA.test("https://classicrank.com/api/v1/characters"));
// the page clock
const mk = (at) => { const sandbox = { Date, self: null }; sandbox.self = sandbox; new Function("self", "Date", fx.clock(at).replace(/^\(\(\) => \{/, "{").replace(/\}\)\(\);$/, "}"))(sandbox, Date); return sandbox.Date; };
const D2 = mk(ix.at), d0 = D2.now();
ok("the page clock starts at the pack's moment", Math.abs(d0 - ix.at) < 2000, String(d0 - ix.at));
ok("it behaves like the real one: new Date(), Date(), a given date, parse and UTC", Math.abs(new D2().getTime() - ix.at) < 2000 && typeof D2() === "string" && new D2(2020, 0, 1).getFullYear() === 2020 && new D2(0) instanceof Date && D2.parse("2026-01-01T00:00:00Z") === Date.UTC(2026, 0, 1) && D2.UTC(2026, 0, 1) === Date.UTC(2026, 0, 1));
const t1 = D2.now(); const until = Date.now() + 60; while (Date.now() < until) {}
ok("and it runs on from there at normal speed", D2.now() - t1 >= 50 && D2.now() - t1 < 500, String(D2.now() - t1));
ok("with no pack named, tests run live as before", fx.mode === "live" && fx.attach({ newContext: 1 }).newContext === 1);
// Dec 15 2026: nothing that names a person outside the game is kept in a pack
{
  const m = fx.scrub("https://api.maplefm.gg/market?world=Windia", Buffer.from(JSON.stringify({ at: 5, listings: [{ id: "abc123", item: "Pan Lid", qty: 1, price: 67, ign: "RealName", note: "dm me", thread: "https://discord.com/channels/1/2", url: "https://maplefm.gg/market.html#l=abc123", shot: "x.png", detail: "d", seller: { id: "786434885438144542", name: "realuser", avatar: "https://cdn.discordapp.com/avatars/1/a.png", trades: 3 } }] }))).toString();
  ok("scrub: a market listing keeps its item, price and count and loses the seller's id, name, picture, note and thread", /"item":"Pan Lid"/.test(m) && /"price":67/.test(m) && /"trades":3/.test(m) && !/RealName|realuser|786434885438144542|discordapp|discord\.com|dm me|abc123|x\.png/.test(m), m);
  const sp = fx.scrub("https://api.maplefm.gg/public/supporters", Buffer.from(JSON.stringify([{ ign: "RealIgn", name: "Real Name", tier: "Tiger", lifetime: true }]))).toString();
  ok("scrub: a supporter keeps the tier and loses the name", sp === '[{"ign":"Supporter1","name":"Supporter 1","tier":"Tiger","lifetime":true}]', sp);
  ok("scrub: an answer it cannot read is saved empty, never as it came", fx.scrub("https://api.maplefm.gg/market?world=Windia", Buffer.from("not json realuser")).toString() === '{"at":0,"listings":[]}' && fx.scrub("https://api.maplefm.gg/public/supporters", Buffer.from("<html>Real Name")).toString() === "[]");
  ok("scrub: board data is left exactly as it was", fx.scrub("https://api.maplefm.gg/data/fast", Buffer.from('{"docs":[1]}')).toString() === '{"docs":[1]}');
  const pk = fx.load("market-a"); const left = [];
  for (const [k, e] of Object.entries(pk.entries)) { if (!e.file) continue; const t = fx.body(pk, e).toString("latin1"); if (/cdn\.discordapp\.com|discord\.com\/channels|"seller":\{"id":"\d/.test(t)) left.push(k); }
  ok("the committed pack holds no Discord id, picture address or thread address", !left.length, left.join(", "));
  const sup = JSON.parse(fx.body(pk, pk.entries["https://api.maplefm.gg/public/supporters"]).toString());
  ok("the committed pack's supporters are placeholders", sup.every((x, i) => x.name === "Supporter " + (i + 1)), JSON.stringify(sup).slice(0, 120));
}
console.log(log.join("\n")); process.exit(log.some((l) => l.startsWith("FAIL")) ? 1 : 0);
