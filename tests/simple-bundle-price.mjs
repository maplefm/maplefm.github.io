// /inbox/simple bundle_price (Jan 2 2027): a shop sells items in bundles and core.player_shop gives the price per bundle.
// FM Scanner 9.7 sends quantity = items per bundle and bundle_price = the shop's exact price, so the stored row is
// p = bundle_price for q items, with no rounding. Without bundle_price nothing changes. Made-up sender, shop and items.
// Run: node --experimental-sqlite tests/simple-bundle-price.mjs
import { DatabaseSync } from "node:sqlite";
import { inflateSync } from "node:zlib";
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : ""));
const db = new DatabaseSync(":memory:");
db.exec("CREATE TABLE posts (id INTEGER PRIMARY KEY AUTOINCREMENT, t INTEGER NOT NULL, msg TEXT NOT NULL)");
const D1 = { prepare: (sql) => { const st = { args: [], bind: (...a) => { st.args = a; return st; },
  all: async () => ({ results: db.prepare(sql).all(...st.args) }), first: async () => db.prepare(sql).get(...st.args) || null,
  run: async () => { const x = db.prepare(sql).run(...st.args); return { meta: { changes: x.changes } }; } }; return st; },
  batch: async (list) => { const out = []; db.exec("BEGIN"); try { for (const s of list) out.push(await s.run()); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; } return out; } };
const kv = new Map(); const KV = { get: async (k, t) => { const v = kv.get(k); return v == null ? null : t === "json" ? JSON.parse(v) : v; }, put: async (k, v) => { kv.set(k, v); }, list: async () => ({ keys: [] }), delete: async (k) => { kv.delete(k); } };
const realFetch = globalThis.fetch;
globalThis.fetch = async (u) => String(u).includes("itemdb.json") ? new Response(JSON.stringify({ items: [["Synthetic Gloves", 1082002], ["Synthetic Potion", 2000000], ["Synthetic Star", 2070000]] })) : realFetch(u);
const W = await import("../worker/src/index.js");
const env = { INBOX_DB: D1, ACCOUNTS: KV, INBOX_PULL_KEY: "pull-key-for-tests" };
const KEY = "cd".repeat(32);
let n = 0;
const post = (items) => W.default.fetch(new Request("https://api.maplefm.gg/inbox/simple", { method: "POST", headers: { "X-Source-Key": KEY, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.7" },
  body: JSON.stringify({ source: "SynTool", world: "Windia", channel: 3, room: "FM 7", seller: "SynShop" + (n++), items }) }), env, { waitUntil: () => {} });
const stored = () => {   // every row in every stored post, decoded the way tools/inbox.py reads them
  const out = [];
  for (const { msg } of db.prepare("SELECT msg FROM posts ORDER BY id").all()) {
    const m = JSON.parse(msg); const z = m.z || (m.parts || []).join("");
    if (!z) continue;
    for (const b of JSON.parse(inflateSync(Buffer.from(z, "base64")).toString())) out.push(...b.rows);
  }
  return out;
};
const last = async (items) => { const before = stored().length; const r = await post(items); const j = await r.json().catch(() => ({})); return { r, j, rows: stored().slice(before) }; };
let x = await last([{ name: "Synthetic Gloves", price: 5000000, item_id: 1082002 }]);
ok("a single item is stored as before (q 1, p = price)", x.r.status === 200 && x.rows.length === 1 && x.rows[0].q === 1 && x.rows[0].p === 5000000, JSON.stringify(x.rows));
x = await last([{ name: "Synthetic Potion", price: 50, quantity: 100 }]);
ok("without bundle_price, price x quantity as before", x.rows[0] && x.rows[0].q === 100 && x.rows[0].p === 5000, JSON.stringify(x.rows));
x = await last([{ name: "Synthetic Potion", price: 50, quantity: 100, bundle_price: 5000 }]);
ok("100 for 5,000: p 5,000, q 100", x.rows[0] && x.rows[0].q === 100 && x.rows[0].p === 5000, JSON.stringify(x.rows));
x = await last([{ name: "Synthetic Potion", price: 27272, quantity: 11, bundle_price: 299999 }]);
ok("11 for 299,999 keeps the exact 299,999 (no rounding)", x.rows[0] && x.rows[0].q === 11 && x.rows[0].p === 299999, JSON.stringify(x.rows));
x = await last([{ name: "Synthetic Potion", price: 1, quantity: 300, bundle_price: 100 }]);
ok("a bundle cheaper than 1 each keeps its exact price", x.rows[0] && x.rows[0].q === 300 && x.rows[0].p === 100, JSON.stringify(x.rows));
x = await last([{ name: "Synthetic Star", price: 3000, item_id: 2070000, quantity: 800 }]);
ok("stars without bundle_price: set price as before", x.rows[0] && x.rows[0].p === 3000 && x.rows[0].q === 800, JSON.stringify(x.rows));
x = await last([{ name: "Synthetic Star", price: 3, item_id: 2070000, quantity: 800, bundle_price: 3000 }]);
ok("stars with bundle_price: the set's price", x.rows[0] && x.rows[0].p === 3000 && x.rows[0].q === 800, JSON.stringify(x.rows));
x = await last([{ name: "Synthetic Potion", price: 700, bundle_price: 700 }]);
ok("bundle_price without quantity: one item at that price", x.rows[0] && x.rows[0].q === 1 && x.rows[0].p === 700, JSON.stringify(x.rows));
x = await last([{ name: "Synthetic Potion", price: 50, quantity: 100, bundle_price: 0 }, { name: "Synthetic Potion", price: 50, quantity: 100, bundle_price: 12.5 }, { name: "Synthetic Gloves", price: 9, item_id: 1082002 }]);
ok("a bad bundle_price is held back with a reason", x.rows.length === 1 && (x.j.held || []).length === 2 && x.j.held.every((h) => h.why.some((w) => /bundle_price/.test(w))), JSON.stringify(x.j.held));
x = await last([{ name: "Synthetic Potion", price: 50, quantity: 100, bundle_price: 5000 }]);
ok("bundle_price is not reported as an unknown field", !JSON.stringify(x.j).includes("bundle_price"), JSON.stringify(x.j).slice(0, 300));
console.log(log.join("\n"));
const bad = log.filter((l) => l.startsWith("FAIL")).length;
console.log(bad ? bad + " FAILED" : "all " + log.length + " passed");
process.exit(bad ? 1 : 0);
