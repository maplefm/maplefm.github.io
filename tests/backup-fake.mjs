// In-memory stand-ins for the three stores the backup Worker is bound to, with made-up accounts (Dec 22 2026).
// Every write to the accounts store or the database is counted, so a test can prove the backup makes none.
import { DatabaseSync } from "node:sqlite";
export const A = (i) => String(900000000000000000n + BigInt(i));
export function fakeEnv(clock) {
  const writes = { kv: 0, db: 0 }, fail = {}, text = (v) => (typeof v === "string" ? v : new TextDecoder().decode(v)), as = (v, o) => { const t = (o && o.type) || o; return t === "arrayBuffer" ? (typeof v === "string" ? new TextEncoder().encode(v) : v.slice()).buffer : t === "json" ? JSON.parse(text(v)) : text(v); };
  const boom = (k) => { if (fail[k] && fail[k]-- > 0) throw new Error("made-up outage naming acct:" + A(1)); };
  const m = new Map(), KV = { m,
    async list({ cursor, limit = 1000, prefix = "" } = {}) { boom("list"); const all = [...m.keys()].filter((k) => k.startsWith(prefix)).sort(), at = Number(cursor || 0), some = all.slice(at, at + limit); return { keys: some.map((name) => ({ name, ...(m.get(name).exp ? { expiration: m.get(name).exp } : {}), ...(m.get(name).meta != null ? { metadata: m.get(name).meta } : {}) })), list_complete: at + limit >= all.length, cursor: String(at + limit) }; },
    async get(k, o) { boom("get"); if (KV.bad && [k].flat().some((x) => KV.bad.has(x))) throw new Error("made-up: acct:" + A(1) + " can't be read"); if (Array.isArray(k)) { if (k.length > 100) throw new Error("too many keys"); const r = new Map(k.map((x) => [x, m.has(x) ? text(m.get(x).v) : null])); if ([...r.values()].reduce((n, v) => n + (v ? v.length : 0), 0) > 25e6) throw new Error("413"); if (KV.onGet) KV.onGet(k); return r; } return m.has(k) ? as(m.get(k).v, o) : null; },
    async getWithMetadata(k, o) { const x = m.get(k); return { value: x ? as(x.v, o) : null, metadata: x && x.meta != null ? x.meta : null }; },
    async put(k, v, o = {}) { if (KV.refuse && KV.refuse(k)) throw new Error("made-up refusal"); writes.kv++; m.set(k, { v, exp: o.expiration, meta: o.metadata }); }, async delete(k) { writes.kv++; m.delete(k); } };
  const sq = new DatabaseSync(":memory:"), st = (sql, a) => ({ all: async () => { boom("db"); const results = sq.prepare(sql).all(...a).map((x) => ({ ...x })); if (DB.bad && results.some(DB.bad)) throw new Error("made-up: a row can't be read"); return { results }; }, first: async () => sq.prepare(sql).get(...a) || null, run: async () => { writes.db++; sq.prepare(sql).run(...a); return {}; } });
  const DB = { sq, prepare: (sql) => ({ ...st(sql, []), bind: (...a) => st(sql, a) }) };
  const b = new Map(), DATA = { b, deletes: 0, over: 0,
    async list({ prefix = "", cursor, limit = 1000 }) { boom("blist"); const all = [...b.keys()].filter((k) => k.startsWith(prefix)).sort(), at = Number(cursor || 0); return { objects: all.slice(at, at + limit).map((key) => ({ key, size: b.get(key).u.length, uploaded: new Date(b.get(key).at * 1000) })), truncated: at + limit < all.length, cursor: String(at + limit) }; },
    async get(k) { const o = b.get(k); if (!o) return null; return { arrayBuffer: async () => o.u.slice().buffer, json: async () => JSON.parse(new TextDecoder().decode(o.u)), text: async () => new TextDecoder().decode(o.u) }; },
    async put(k, v, o = {}) { if (fail.put && /part-/.test(k)) { boom("put"); } const lost = fail.lost && /part-/.test(k) && fail.lost-- > 0; if (o.onlyIf && o.onlyIf.get("If-None-Match") === "*" && b.has(k)) return null; if (b.has(k) && k.includes("/v1/")) DATA.over++; b.set(k, { u: typeof v === "string" ? new TextEncoder().encode(v) : new Uint8Array(v), at: clock.t }); if (DATA.onPut) DATA.onPut(k); if (lost) throw new Error("answer lost"); return { key: k }; },
    async delete(k) { DATA.deletes++; b.delete(k); } };
  return { env: { ACCOUNTS: KV, INBOX_DB: DB, DATA }, writes, fail };
}

export const ODD = new Uint8Array([0xff, 0xfe, 0, 0x80, 0xef, 0xbf, 0xbd, 0x41]);     // not text: no string gives these bytes
export const trades = (n, tag = "t") => JSON.stringify(Array.from({ length: n }, (_, i) => ({ id: tag + i, i: i % 2 ? "Steely Throwing-Knives" : "Work Gloves", q: 1 + i % 9, p: 100000 + i, t: 1797000000 + i, n: "ünï ✓ \"quoted\"\nline" })));
export const SQL = ["CREATE TABLE settings (id TEXT PRIMARY KEY, updated INTEGER NOT NULL, body TEXT NOT NULL, mirrored INTEGER NOT NULL DEFAULT 0, kvseen TEXT NOT NULL DEFAULT '')",
  "CREATE TABLE settings_old (id TEXT NOT NULL, k TEXT NOT NULL, at INTEGER NOT NULL, updated INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (id, k))",
  "CREATE TABLE saves_log (day TEXT NOT NULL, k TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, k))",
  "CREATE TABLE turns (k TEXT PRIMARY KEY, who TEXT NOT NULL, until INTEGER NOT NULL)",
  "CREATE TABLE claims (week TEXT NOT NULL, acct TEXT NOT NULL, world TEXT NOT NULL, ign TEXT NOT NULL, credits REAL, mesos INTEGER NOT NULL, rate INTEGER NOT NULL, status TEXT NOT NULL, note TEXT, PRIMARY KEY (week, acct))",
  "CREATE TABLE paylog (t INTEGER NOT NULL, who TEXT, what TEXT NOT NULL, acct TEXT, detail TEXT)",
  "CREATE TABLE market_listings (id TEXT PRIMARY KEY, seller_id TEXT, seller_name TEXT, item TEXT, status TEXT, price INTEGER)",
  "CREATE INDEX market_seller ON market_listings (seller_id)",
  "CREATE TABLE posts (id INTEGER PRIMARY KEY, t INTEGER, msg TEXT)",
  "CREATE TABLE signin (id TEXT, day TEXT, t INTEGER, PRIMARY KEY (id, day))"];
// n made-up accounts, two of them with very long histories. put(k, v, o) and run(sql, ...values) write to the target.
export async function fill(put, run, t, n = 60, big = [600, 9000]) {
  for (const s of SQL) await run(s);
  for (let i = 1; i <= n; i++) {
    const id = A(i), T = trades(i <= big.length ? big[i - 1] : i % 7), set = { "fm-trades": T, "fm-night": "1" };
    await put("acct:" + id, JSON.stringify({ id, name: i === 3 ? "Synth\ufffdtic 3" : "Synthetic " + i, links: ["hid" + i], pay: { ign: "Synth" + i } }));
    await put("watcher:hid" + i, id); await put("settings:" + id, JSON.stringify({ settings: set, updated: t - 50, v: t - 50 }));
    if (i % 2) await put("quests:" + id, JSON.stringify({ done: { "Synthetic quest": t }, doing: {}, level: i, updated: t }));
    if (i % 3 === 0) await put("build:" + id, JSON.stringify({ job: "Cleric", lv: i })); if (i % 5 === 0) await put("alerts:" + id, JSON.stringify([{ id: "a" + i, i: "Work Gloves", s: ">=10" }]));
    if (i % 4) await run("INSERT INTO settings (id, updated, body, mirrored) VALUES (?, ?, ?, ?)", id, t - 50, JSON.stringify(set), t - 50);
    if (i % 10 === 0) { await run("INSERT INTO settings_old VALUES (?, ?, ?, ?, ?)", id, "day2026-12-22", t - 3600, t - 4000, JSON.stringify({ "fm-trades": trades(3, "old") })); await run("INSERT INTO settings_old VALUES (?, ?, ?, ?, ?)", id, "day2026-12-12", t - 10 * 86400, t - 11 * 86400, "{}"); }
    if (i % 6 === 0) await run("INSERT INTO claims (week, acct, world, ign, credits, mesos, rate, status) VALUES ('2026-12-14', ?, 'Windia', ?, 12.5, 1000, 10, 'open')", id, "Synth" + i);
    if (i % 8 === 0) await run("INSERT INTO market_listings VALUES (?, ?, ?, 'Work Gloves', 'open', ?)", "L" + i, id, "Synthetic " + i, 5000000 + i);
  }
  for (const w of ["a", "b", "b"]) await run("INSERT INTO paylog (t, who, what, acct, detail) VALUES (?, 'owner', 'paid', ?, ?)", t - 100, A(6), w);   // two equal rows on purpose
  await run("INSERT INTO saves_log VALUES ('2026-12-22', 'saved', 12)"); await run("INSERT INTO turns VALUES ('acct:x', 'me', 1)"); await run("INSERT INTO posts (t, msg) VALUES (1, 'a scanner post')"); await run("INSERT INTO signin VALUES (?, '2026-12-22', 1)", A(1));
  await put("earn:dm_ok", "1", { metadata: { by: "owner" } }); await put("kofi-tx:x1", "1", { expiration: t + 90 * 86400 }); await put("code:123456", A(1), { expiration: t + 600 }); await put("tb:apptoken", "{\"t\":\"made-up\"}"); await put("tb:bot", "{}"); await put("hit:skip:1", "3"); await put("snap:board", "x".repeat(1000)); await put("feed:bytes", ODD); await put("tipimg:0123", "\ufffdPNG");
}
