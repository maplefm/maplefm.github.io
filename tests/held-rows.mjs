// Rows the inbox turns away are kept privately so they can be replayed (Dec 21 2026, owner's Cycle 8 item 3). Before,
// /inbox/simple put a turned-away row (an item id not in our list, a wrong name, a bad price) only in its reply to
// the sender; nothing kept it, so rows turned away for an item missing from our list were lost. Now each is kept in
// heldrows with why and when it arrived, never on a board or a price, read back only with the pump's key.
// Made-up sender, shop and items. Run: node --experimental-sqlite tests/held-rows.mjs
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : ""));
const db = new DatabaseSync(":memory:");
db.exec("CREATE TABLE posts (id INTEGER PRIMARY KEY AUTOINCREMENT, t INTEGER NOT NULL, msg TEXT NOT NULL)");   // made by the inbox's setup in production
const D1 = { prepare: (sql) => { const st = { args: [], bind: (...a) => { st.args = a; return st; },
  all: async () => ({ results: db.prepare(sql).all(...st.args) }), first: async () => db.prepare(sql).get(...st.args) || null,
  run: async () => { const x = db.prepare(sql).run(...st.args); return { meta: { changes: x.changes } }; } }; return st; },
  batch: async (list) => { const out = []; db.exec("BEGIN"); try { for (const s of list) out.push(await s.run()); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; } return out; } };
const kv = new Map(); const KV = { get: async (k, t) => { const v = kv.get(k); return v == null ? null : t === "json" ? JSON.parse(v) : v; }, put: async (k, v) => { kv.set(k, v); }, list: async () => ({ keys: [] }), delete: async (k) => { kv.delete(k); } };
// the game's item list the inbox checks ids against (made-up ids)
const realFetch = globalThis.fetch;
globalThis.fetch = async (u) => String(u).includes("itemdb.json") ? new Response(JSON.stringify({ items: [["Synthetic Gloves", 1082002], ["Synthetic Potion", 2000000]] })) : realFetch(u);
const W = await import("../worker/src/index.js");
const env = { INBOX_DB: D1, ACCOUNTS: KV, INBOX_PULL_KEY: "pull-key-for-tests" };
const KEY = "ab".repeat(32);
const post = (items, extra) => W.default.fetch(new Request("https://api.maplefm.gg/inbox/simple", { method: "POST", headers: { "X-Source-Key": KEY, "Content-Type": "application/json", "CF-Connecting-IP": "203.0.113.9" },
  body: JSON.stringify(Object.assign({ source: "SynTool", world: "Windia", channel: 3, room: "FM 7", seller: "SynShop", items }, extra || {})) }), env, { waitUntil: () => {} });
let r = await post([
  { name: "Synthetic Gloves", price: 5000000, item_id: 1082002, stats: { watk: 9, slots: 0 } },
  { name: "Brand New Event Item", price: 1200000, item_id: 1999999 },
  { name: "Synthetic Potion", price: 50, item_id: 1082002 },
  { name: "Synthetic Potion", price: -5 },
]);
let j = await r.json().catch(() => ({}));
ok("the post went through (the check isn't of a refused post)", r.status === 200 && j.kept === 1, r.status + " kept " + j.kept);
ok("the sender is still told which rows were held", Array.isArray(j.held) && j.held.length === 3);
const tbl = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='heldrows'").get();
const rows = tbl ? db.prepare("SELECT * FROM heldrows ORDER BY rowid").all() : [];
ok("every held row is kept", rows.length === 3, rows.length + " kept");
const nw = rows.find((x) => x.item === "Brand New Event Item") || {};
ok("a row held for an id missing from our list keeps its id, price, shop and arrival time", nw.item_id === 1999999 && nw.price === "1200000" && nw.seller === "SynShop" && nw.ch === 3 && nw.world === "Windia" && Math.abs(nw.t - Date.now() / 1000) < 60, JSON.stringify(nw));
ok("its reason is grouped without the number", nw.reason === "item_id # is not in the game's item list", nw.reason);
ok("a wrong name for a known id is its own reason", rows.some((x) => x.item === "Synthetic Potion" && /^item_id # is Synthetic Gloves$/.test(x.reason)), rows.map((x) => x.reason).join(" | "));
const { createHash } = await import("node:crypto"); const sh = (x) => createHash("sha256").update(x).digest("hex");
const HID = sh("fm-inbox:" + sh("fm-simple:" + KEY).slice(0, 16)).slice(0, 16);
ok("the sender is kept as its hashed id (the one the fast lane and pay use), never its key", rows.length > 0 && rows.every((x) => x.hid === HID && !JSON.stringify(x).includes(KEY)) && j.tag === HID.slice(0, 4), rows.map((x) => x.hid).join(","));
ok("held rows never reach the posts the pump folds into boards", !db.prepare("SELECT msg FROM posts").all().some((x) => /Brand New Event Item/.test(x.msg)));
// a post where nothing is kept still keeps its rows
r = await post([{ name: "Another Unknown", price: 10, item_id: 1999998 }]);
const n2 = tbl || db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='heldrows'").get() ? db.prepare("SELECT COUNT(*) AS n FROM heldrows").get().n : 0;
ok("a post with nothing kept still keeps its held rows", n2 === 4, n2 + " in all");
// reading them back: the pump's key only
const get = (h) => W.default.fetch(new Request("https://api.maplefm.gg/inbox/held?after=0", { headers: h || {} }), env, { waitUntil: () => {} });
ok("no key: refused", (await get()).status === 403);
ok("a wrong key: refused", (await get({ Authorization: "Bearer pull-key-for-testx" })).status === 403);
const back = await (await get({ Authorization: "Bearer pull-key-for-tests" })).json().catch(() => ({}));
ok("the pump's key reads every held row with counts per day and reason", (back.rows || []).length === 4 && (back.counts || []).reduce((a, c) => a + c.n, 0) === 4, JSON.stringify(back.counts));
// duplicates: a retried post is folded in, never kept twice
const before = db.prepare("SELECT COUNT(*) AS n FROM heldrows").get().n;
await post([{ name: "Brand New Event Item", price: 1200000, item_id: 1999999 }, { name: "Synthetic Gloves", price: 5000000, item_id: 1082002, stats: { watk: 9, slots: 0 } }]);
await post([{ name: "Brand New Event Item", price: 1200000, item_id: 1999999 }, { name: "Brand New Event Item", price: 1200000, item_id: 1999999 }]);
const nw2 = db.prepare("SELECT n, last FROM heldrows WHERE item = 'Brand New Event Item'").all();
ok("a retried post keeps no second copy of a held row", db.prepare("SELECT COUNT(*) AS n FROM heldrows").get().n === before && nw2.length === 1, nw2.length + " rows");
ok("its sightings are counted on the one row", nw2[0] && nw2[0].n === 4, JSON.stringify(nw2));
await post([{ name: "Brand New Event Item", price: 1300000, item_id: 1999999 }]);
ok("the same item at another price is another row", db.prepare("SELECT COUNT(*) AS n FROM heldrows WHERE item = 'Brand New Event Item'").get().n === 2);
const day = new Date().toISOString().slice(0, 10);
const stat = (d) => db.prepare("SELECT stored, dup, over FROM heldstat WHERE day = ?").get(d) || {};
ok("the day's count says what was kept and what was folded in", stat(day).stored === 5 && stat(day).dup === 3 && stat("all").stored === 5, JSON.stringify(stat(day)));
// the limit: rows past it are counted, never kept, and nothing is deleted to make room
db.prepare("UPDATE heldstat SET stored = ? WHERE day = 'all'").run(W.HELD_CAP - 1);
await post([{ name: "Cap Item A", price: 10, item_id: 1999990 }, { name: "Cap Item B", price: 10, item_id: 1999991 }, { name: "Cap Item C", price: 10, item_id: 1999992 }]);
ok("at the limit: one more is kept, the rest are counted as not kept", db.prepare("SELECT COUNT(*) AS n FROM heldrows WHERE item LIKE 'Cap Item%'").get().n === 1 && stat(day).over === 2 && stat("all").stored === W.HELD_CAP, JSON.stringify(stat(day)));
ok("no row was deleted to make room", db.prepare("SELECT COUNT(*) AS n FROM heldrows").get().n === 6);
db.prepare("UPDATE heldstat SET stored = 5 WHERE day = 'all'").run(); db.prepare("UPDATE heldstat SET stored = ? WHERE day = ?").run(W.HELD_DAY, day);
await post([{ name: "Cap Item D", price: 10, item_id: 1999993 }]);
ok("a day's limit holds too", db.prepare("SELECT COUNT(*) AS n FROM heldrows WHERE item = 'Cap Item D'").get().n === 0 && stat(day).over === 3, JSON.stringify(stat(day)));
// watching it: counts only, by the pump's key, and a line in the owner's morning summary
const cnt = await (await W.default.fetch(new Request("https://api.maplefm.gg/inbox/held?count=1", { headers: { Authorization: "Bearer pull-key-for-tests" } }), env, { waitUntil: () => {} })).json();
ok("counts by the pump's key: kept, folded, not kept, the limit", cnt.counts && cnt.counts.total === 5 && cnt.counts.over === 3 && cnt.counts.cap === W.HELD_CAP && !("rows" in cnt), JSON.stringify(cnt.counts).slice(0, 120));
ok("counts without the key: refused", (await W.default.fetch(new Request("https://api.maplefm.gg/inbox/held?count=1"), env, { waitUntil: () => {} })).status === 403);
const hl = W.heldLine(cnt.counts, day);
ok("the morning summary line flags rows not kept", hl && hl.loud && /not kept: limit reached/.test(hl.text) && !/SynShop|Brand New/.test(hl.text), hl && hl.text);
ok("a quiet day under the limit doesn't flag", !W.heldLine({ total: 10, dup: 0, over: 0, cap: W.HELD_CAP, days: [{ day, stored: 2, dup: 1, over: 0 }] }, day).loud);
ok("the morning summary carries the line", /heldLine\(await heldCounts\(env\)/.test(readFileSync(new URL("../worker/src/index.js", import.meta.url), "utf8")));
ok("each row has a place to mark it replayed, so a replay takes it once", db.prepare("PRAGMA table_info(heldrows)").all().some((c) => c.name === "rp"));
// held rows never reach prices: nothing outside the Worker and its tests reads /inbox/held
const { execSync } = await import("node:child_process");
const users = execSync("git grep -l -e '/inbox/held' -- . ':!worker/src' ':!tests/held-rows.mjs' || true", { cwd: new URL("..", import.meta.url).pathname }).toString().trim();
ok("no pricing job, page or tool reads held rows", users === "", users);
// nothing deletes them
const src = readFileSync(new URL("../worker/src/index.js", import.meta.url), "utf8");
ok("nothing in the Worker deletes held rows", !/DELETE FROM heldrows/i.test(src) && !/DROP TABLE[^;]*heldrows/i.test(src));
console.log(log.join("\n")); const bad = log.filter((l) => l.startsWith("FAIL")).length;
console.log(bad ? bad + " failed" : "all passed"); process.exit(bad ? 1 : 0);
