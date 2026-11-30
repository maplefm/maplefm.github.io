// GET /scan/hunt (Nov 30 2026): the pump's list as an array in the asked shape, no key, [] when empty, and a listing
// read in the fast lane since the pump's pass drops off at once.
import { scanHunt } from "../worker/src/index.js";
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
let file = { at: 1, items: [{ seller: "SomeName", channel: 5, room: 12, item: "Work Gloves", price: 2500000, seen: 1796000000 }, { seller: "ReadNow", channel: 6, room: 3, item: "Work Gloves", price: 900000, seen: 1796000000 }] };
const fastRows = [{ s: "ReadNow", i: "Work Gloves", p: 900000, q: 1, t: 1796000100, x: { ATT: 4, SLOTS: 1 } }, { s: "SomeName", i: "Work Gloves", p: 2500000, q: 1, t: 1796000100, x: { SLOTS: 5 } }];
const D1 = { prepare: (sql) => { const st = { bind: () => st, first: async () => null, run: async () => ({}), all: async () => ({ results: /FROM fast/.test(sql) ? fastRows.map((r) => ({ h: "abcd1234abcd1234", posted: Date.now(), nm: "Zik", row: JSON.stringify(Object.assign({}, r, { t: Math.floor(Date.now() / 1000) - 30 })) })) : [] }) }; return st; }, batch: async () => [] };
const env = { INBOX_DB: D1 };
globalThis.fetch = async (url) => /hunt\.json/.test(url) ? new Response(JSON.stringify(file)) : new Response("", { status: 404 });
let r = await scanHunt(env, "Windia", { fresh: true }), j = await r.json();
ok("the asked shape", JSON.stringify(j[0]) === JSON.stringify({ seller: "SomeName", channel: 5, room: 12, item: "Work Gloves", price: 2500000, seen: 1796000000 }), j);
ok("read in the fast lane since the pass: gone at once", !j.some((e) => e.seller === "ReadNow"), j);
ok("slots alone isn't a read", j.some((e) => e.seller === "SomeName"), j);
ok("no key, open to anyone", r.status === 200 && r.headers.get("Access-Control-Allow-Origin") === "*");
file = { at: 2, items: [] }; j = await (await scanHunt(env, "Windia", { fresh: true })).json();
ok("[] when nothing needs a read", Array.isArray(j) && j.length === 0, j);
globalThis.fetch = async () => new Response("", { status: 404 }); j = await (await scanHunt(env, "Zenith", { fresh: true })).json();
ok("[] when the list isn't there yet", Array.isArray(j) && j.length === 0, j);
process.exit(fails ? 1 : 0);
