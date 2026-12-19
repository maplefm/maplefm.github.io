// GET /scan/hunt (Nov 30 2026): the pump's list as an array in the asked shape, no key, [] when empty, and a listing
// read in the fast lane since the pump's pass drops off at once. Defaults agreed with the partner: seen in the last
// hour, 100K or more, with minutes since seen, a clean copy's typical, read copies' middle price and the stat flag.
import { scanHunt } from "../worker/src/index.js";
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const NOW = 1796000000 + 600;
let file = { at: 1, items: [{ seller: "SomeName", channel: 5, room: 12, item: "Work Gloves", price: 2500000, seen: 1796000000, clean: 1825, read: 640000, statItem: true },
  { seller: "ReadNow", channel: 6, room: 3, item: "Work Gloves", price: 900000, seen: 1796000000, clean: 1825, read: 640000, statItem: true },
  { seller: "Cheap", channel: 7, room: 4, item: "Bamboo Hat", price: 99999, seen: 1796000000, clean: null, read: null, statItem: false },
  { seller: "Old", channel: 8, room: 5, item: "Blue Sauna Robe", price: 5000000, seen: 1796000000 - 3700, clean: null, read: null, statItem: false }] };
const fastRows = [{ s: "ReadNow", i: "Work Gloves", p: 900000, q: 1, t: 1796000100, x: { ATT: 4, SLOTS: 1 } }, { s: "SomeName", i: "Work Gloves", p: 2500000, q: 1, t: 1796000100, x: { SLOTS: 5 } }];
const D1 = { prepare: (sql) => { const st = { bind: () => st, first: async () => null, run: async () => ({}), all: async () => ({ results: /FROM fast/.test(sql) ? fastRows.map((r) => ({ h: "abcd1234abcd1234", posted: Date.now(), nm: "Brann", row: JSON.stringify(Object.assign({}, r, { t: Math.floor(Date.now() / 1000) - 30 })) })) : [] }) }; return st; }, batch: async () => [] };
const env = { INBOX_DB: D1 };
globalThis.fetch = async (url) => /hunt\.json/.test(url) ? new Response(JSON.stringify(file)) : new Response("", { status: 404 });
let r = await scanHunt(env, "Windia", { fresh: true, now: NOW }), j = await r.json();
ok("the asked shape, with ago, clean, read and statItem", JSON.stringify(j[0]) === JSON.stringify({ seller: "SomeName", channel: 5, room: 12, item: "Work Gloves", price: 2500000, seen: 1796000000, ago: 10, clean: 1825, read: 640000, statItem: true }), j);
ok("under 100K left off by default", !j.some((e) => e.seller === "Cheap"), j);
ok("seen over an hour ago left off by default", !j.some((e) => e.seller === "Old"), j);
j = await (await scanHunt(env, "Windia", { now: NOW, hours: 2, min: 0 })).json();
ok("?hours=2&min=0 brings both back", j.some((e) => e.seller === "Cheap") && j.some((e) => e.seller === "Old"), j);
j = await (await scanHunt(env, "Windia", { now: NOW })).json();
ok("read in the fast lane since the pass: gone at once", !j.some((e) => e.seller === "ReadNow"), j);
ok("slots alone isn't a read", j.some((e) => e.seller === "SomeName"), j);
ok("no key, open to anyone", r.status === 200 && r.headers.get("Access-Control-Allow-Origin") === "*");
file = { at: 2, items: [] }; j = await (await scanHunt(env, "Windia", { fresh: true })).json();
ok("[] when nothing needs a read", Array.isArray(j) && j.length === 0, j);
// Dec 1 2026: a fetch that fails is not an empty list
file = { at: 3, items: [{ seller: "Keep", channel: 5, room: 1, item: "Work Gloves", price: 2500000, seen: NOW - 60 }] };
globalThis.fetch = async (url) => /hunt\.json/.test(url) ? new Response(JSON.stringify(file)) : new Response("", { status: 404 });
await scanHunt(env, "Windia", { fresh: true, now: NOW });
globalThis.fetch = async () => new Response("", { status: 500 });
r = await scanHunt(env, "Windia", { fresh: true, now: NOW }); j = await r.json();
ok("GitHub failing: the last good list stays, not []", r.status === 200 && j.some((e) => e.seller === "Keep"), j);
globalThis.fetch = async () => { throw new Error("network"); };
r = await scanHunt(env, "Zenith", { fresh: true }); j = await r.json();
ok("never read yet and failing: 503 with Retry-After, not an empty 200", r.status === 503 && r.headers.get("Retry-After") === "30" && j.error, [r.status, j]);
process.exit(fails ? 1 : 0);
