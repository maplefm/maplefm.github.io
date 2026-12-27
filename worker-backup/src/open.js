// Opening a copy and putting it back (Dec 22 2026). Used by the recovery page, tools/recover.mjs and the rehearsal. The
// backup Worker never imports this file: it is the only one here that can write to the accounts store or the database.
// Nothing leaves a copy until every part of it has been checked. Putting back is a dry run unless told otherwise, skips
// records whose own expiry has passed, removes nothing the copy doesn't have, and writes over something only after what
// was there has been kept.
import { keyKind, matchKind } from "./kinds.js";
import { unlock, openPart, sealPart, lockTo, fingerprint, sha256 } from "./seal.js";
import { FORMAT, VERSION, idTime, makeId, exact, stored } from "./copy.js";
const td = new TextDecoder(), te = new TextEncoder();
const bad = (why) => { throw new Error(why); };

export function checkManifest(m) {
  const int = (x) => Number.isInteger(x) && x >= 0, hex = (x) => typeof x === "string" && /^[0-9a-f]{64}$/.test(x);
  if (!m || m.format !== FORMAT) bad("not_a_backup");
  if (m.version !== VERSION) bad("other_version");
  if (typeof m.id !== "string" || !idTime(m.id) || !["ok", "review", "incomplete"].includes(m.state)) bad("manifest_damaged");
  if (!Array.isArray(m.parts) || !m.parts.length || !m.parts.every((p, i) => p && p.name === "part-" + String(i + 1).padStart(4, "0") && int(p.records) && int(p.bytes) && hex(p.sha256) && hex(p.plain))) bad("manifest_damaged");
  if (!int(m.records) || m.parts.reduce((n, p) => n + p.records, 0) !== m.records || Object.values(m.kinds || {}).reduce((n, k) => n + k.n, 0) !== m.records) bad("manifest_damaged");
  if (!Array.isArray(m.locks) || !m.locks.length) bad("manifest_damaged");
  return m;
}
// does this recovery key open this copy at all? Needs only the manifest file.
export async function testKey(m, recoveryKey) {
  checkManifest(m);
  const k = await unlock(recoveryKey, m.id, m.locks);
  return td.decode(await openPart(k, m.id, "test", Uint8Array.from(atob(m.test), (c) => c.charCodeAt(0)))) === "Club FM recovery test " + m.id;
}
// the names of the records that could not be read when the copy was made
export async function leftOut(m, recoveryKey) {
  if (!m.left) return [];
  return JSON.parse(td.decode(await openPart(await unlock(recoveryKey, m.id, m.locks), m.id, "left", Uint8Array.from(atob(m.left), (c) => c.charCodeAt(0)))));
}
// get(name) -> Uint8Array of that part, or null
export async function openCopy(m, get, recoveryKey) {
  checkManifest(m);
  // The kinds are the ones this copy names itself, not today's list: a page saved years ago has to open tomorrow's copy.
  const k = await unlock(recoveryKey, m.id, m.locks), out = [], kinds = {}, seen = new Set(), names = Object.keys(m.kinds).filter((x) => !x.startsWith("d1."));
  for (const p of m.parts) {
    const b = await get(p.name); if (!b) bad("part_missing");
    if (b.length !== p.bytes || (await sha256(b)) !== p.sha256) bad("part_damaged");
    const plain = await openPart(k, m.id, p.name, b); if ((await sha256(plain)) !== p.plain) bad("part_damaged");
    const lines = td.decode(plain).split("\n"); if (lines.pop() !== "" || lines.length !== p.records) bad("part_damaged");
    for (const l of lines) {
      const r = JSON.parse(l); let kind;
      if (r.k != null) { const name = matchKind(r.k, names); if (!name || keyKind(r.k)[1] === "code" || typeof r.v !== "string" || (r.enc !== undefined && r.enc !== "base64") || seen.has(r.k)) bad("record_damaged"); seen.add(r.k); kind = name; }
      else { if (typeof r.t !== "string" || /^(sqlite_|_cf_|d1_)/.test(r.t) || (!r.sql && !r.row) || (!r.sql && !m.kinds["d1." + r.t])) bad("record_damaged"); kind = r.sql ? "d1.schema" : "d1." + r.t; }
      kinds[kind] = (kinds[kind] || 0) + 1; out.push(r);
    }
  }
  if (out.length !== m.records || Object.keys({ ...kinds, ...m.kinds }).some((x) => kinds[x] !== (m.kinds[x] || {}).n)) bad("count_differs");
  return out;
}

// Everything in a copy that belongs to one account (for putting one person's things back, never the whole store).
// The primary records only: links that sit on somebody else's record are listed for a person to look at.
export function oneAccount(records, id) {
  const own = new Set(["acct:", "settings:", "quests:", "build:", "alerts:"].map((p) => p + id)), cols = { settings: "id", settings_old: "id", claims: "acct", paylog: "acct", market_listings: "seller_id", market_offers: "buyer_id" };
  const mine = [], linked = [];
  for (const r of records) {
    if (r.k != null) { if (own.has(r.k)) mine.push(r); else if (r.k.split(":").includes(id) || r.v === id || r.v === JSON.stringify(id)) linked.push(r); }
    else if (r.row && cols[r.t] && String(r.row[cols[r.t]]) === id) mine.push(r);
  }
  return { mine, linked };
}

// What a player saved: lists, quests, builds and alerts. The rest of an account (pay, claims, shop listings) moves on
// with other people and must not be turned back together with a list.
const LISTS = new Set(["settings:", "quests:", "build:", "alerts:", "settings", "settings_old"]), kindOf = (r) => (r.k != null ? r.k.slice(0, r.k.indexOf(":") + 1) : r.t);
export function savedLists(mine) { const lists = [], rest = new Map(); for (const r of mine) { const k = kindOf(r); if (LISTS.has(k)) lists.push(r); else rest.set(k, [...(rest.get(k) || []), r]); } return { lists, rest }; }

// The trades and the sell list a player keeps are lists too, so going back to a copy also takes back what was written in
// them since. How many entries of now (added or changed, in either store) the copy doesn't have: the restore asks first.
const NOTED = ["fm-trades", "fm-sell"], tidy = (x) => (Array.isArray(x) ? x.map(tidy) : x && typeof x === "object" ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, tidy(x[k])])) : x);
function noted(records) {
  const out = new Set(), read = (x) => { try { return typeof x === "string" ? JSON.parse(x) : x; } catch { return null; } };
  for (const r of records) { const k = kindOf(r); if (k !== "settings:" && k !== "settings") continue; const b = read(r.k != null ? r.v : r.row && r.row.body), s = r.k != null ? b && b.settings : b; if (s && typeof s === "object") for (const n of NOTED) { const l = read(s[n]); if (Array.isArray(l)) for (const e of l) out.add(n + JSON.stringify(tidy(e))); } }
  return out;
}
export function newer(lists, now) { const was = noted(lists); return [...noted(now)].filter((x) => !was.has(x)).length; }

const ident = (s) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(s) ? '"' + s + '"' : bad("record_damaged"));
// What writing this record would replace, in the copy's own form. A database row is replaced when it shares any unique key.
async function current(r, target, keys) {
  if (r.k != null) {
    const c = await target.ACCOUNTS.getWithMetadata(r.k, { type: "arrayBuffer" }); if (c.value == null) return [];
    const l = r.exp ? (await target.ACCOUNTS.list({ prefix: r.k, limit: 1 })).keys.find((x) => x.name === r.k) : null;
    return [{ k: r.k, ...exact(c.value), ...(l && l.expiration ? { exp: l.expiration } : {}), ...(c.metadata != null ? { meta: c.metadata } : {}) }];
  }
  const db = target.INBOX_DB, t = ident(r.t), out = new Map();
  if (!keys.has(r.t)) {
    const cols = (await db.prepare(`PRAGMA table_info(${t})`).all()).results.filter((c) => c.pk).map((c) => c.name), sets = cols.length ? [cols] : [];
    for (const x of (await db.prepare(`PRAGMA index_list(${t})`).all()).results.filter((x) => x.unique)) { const c = (await db.prepare(`PRAGMA index_info(${ident(x.name)})`).all()).results.map((y) => y.name); if (!c.length || !c.every(Boolean)) continue;
      // unique for some rows only (... WHERE state = 'open'): two rows outside that rule can share the value, neither replaces the other
      const sql = x.partial ? ((await db.prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = ?").bind(x.name).first()) || {}).sql : ""; sets.push(Object.assign(c, { only: x.partial ? /\bWHERE\b([\s\S]*)$/i.exec(sql || "")?.[1] || bad("record_damaged") : "" })); }
    keys.set(r.t, sets);
  }
  for (const set of keys.get(r.t)) {
    if (set.some((c) => r.row[c] == null)) continue;
    if (set.only) { const cols = Object.keys(r.row); if (!(await db.prepare(`SELECT 1 AS yes FROM (SELECT ${cols.map((c) => "? AS " + ident(c)).join(", ")}) WHERE ${set.only}`).bind(...cols.map((c) => r.row[c])).first())) continue; }
    for (const row of (await db.prepare(`SELECT * FROM ${t} WHERE ${set.map((c) => ident(c) + " = ?").join(" AND ")}${set.only ? ` AND (${set.only})` : ""}`).bind(...set.map((c) => r.row[c])).all()).results) out.set(JSON.stringify(row), { t: r.t, row });
  }
  return [...out.values()];
}
// Compares a copy with a target and, with apply, writes what is missing or different. target = { ACCOUNTS, INBOX_DB }.
// fresh: a time. Saved settings go back with that save time, so every device takes them as the newest instead of
// putting its own older copy over them.
// show(records): called with everything that would be written over, before anything is, also without apply. It may throw.
// keep(records): called once, before the first write, with everything that would be written over (a player may have saved
// since the copy). It must store them or throw. Without it nothing is written over. A record that changes again after
// that is left alone and counted as moved, one a store refuses is counted as failed.
export async function putBack(records, target, { apply = false, now = Math.floor(Date.now() / 1000), fresh = 0, keep = null, show = null } = {}) {
  const rep = { looked: 0, same: 0, wrote: 0, would: 0, over: 0, moved: 0, lapsed: 0, failed: 0 }, db = target.INBOX_DB, make = [], todo = [], keys = new Map(), count = {};
  const have = new Set((await db.prepare("SELECT name FROM sqlite_master").all()).results.map((x) => x.name));
  for (const r of records.filter((x) => x.sql).sort((a, b) => /^CREATE (UNIQUE )?INDEX/i.test(a.sql) - /^CREATE (UNIQUE )?INDEX/i.test(b.sql))) {
    const name = (/^CREATE (?:UNIQUE )?(?:TABLE|INDEX) (?:IF NOT EXISTS )?["`\[]?([A-Za-z0-9_]+)/i.exec(r.sql) || [])[1] || bad("record_damaged");
    rep.looked++; if (have.has(name)) rep.same++; else make.push(r.sql);
  }
  for (const r0 of records) {
    if (r0.sql) continue; rep.looked++; let r = r0;
    if (r.k != null) {
      if (r.exp && r.exp <= now + 300) { rep.lapsed++; continue; }
      if (fresh && !r.enc && r.k.startsWith("settings:")) { let j = null; try { j = JSON.parse(r.v); } catch {} if (j && typeof j === "object" && "updated" in j) { j.updated = fresh; if ("v" in j) j.v = fresh; r = { ...r, v: JSON.stringify(j) }; } }
      const old = await current(r, target, keys);
      if (old.length && old[0].v === r.v && old[0].enc === r.enc && JSON.stringify(old[0].meta ?? null) === JSON.stringify(r.meta ?? null)) { rep.same++; continue; }
      todo.push({ r, old });
    } else {
      if (fresh && r.t === "settings") r = { ...r, row: { ...r.row, updated: fresh, ...("mirrored" in r.row ? { mirrored: fresh } : {}) } };
      const cols = Object.keys(r.row), is = cols.map((c) => ident(c) + " IS ?").join(" AND "), t = ident(r.t);
      if (!have.has(r.t)) { todo.push({ r, old: [] }); continue; }
      // a table without a key of its own (the pay log) can hold two equal rows: count them
      const n = (await db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE ${is}`).bind(...cols.map((c) => r.row[c])).first()).n, key = r.t + JSON.stringify(r.row);
      count[key] = (count[key] || 0) + 1; if (count[key] <= n) { rep.same++; continue; }
      todo.push({ r, old: await current(r, target, keys) });
    }
  }
  const over = [...new Map(todo.flatMap((x) => x.old).map((x) => [JSON.stringify(x), x])).values()];
  rep.would = make.length + todo.length; rep.over = over.length; if (show) await show(over); if (!apply) return rep;
  if (over.length) { if (!keep) bad("nothing_kept"); await keep(over); }
  for (const q of make) { await db.prepare(q).run(); rep.wrote++; }
  for (const { r, old } of todo) {
    if (JSON.stringify(await current(r, target, keys)) !== JSON.stringify(old)) { rep.moved++; continue; }
    try { if (r.k != null) await target.ACCOUNTS.put(r.k, stored(r), { ...(r.exp ? { expiration: r.exp } : {}), ...(r.meta != null ? { metadata: r.meta } : {}) });
    else { const cols = Object.keys(r.row); await db.prepare(`INSERT OR REPLACE INTO ${ident(r.t)} (${cols.map(ident).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).bind(...cols.map((c) => r.row[c])).run(); } } catch (e) { if (++rep.failed > 20) throw e; continue; }      // one record a store refuses can't keep the rest from coming back
    rep.wrote++;
  }
  return rep;
}
// What a restore is about to write over, sealed like any copy, so the same key and the same command open it and put it
// back. Returns [name, bytes] pairs, the manifest last.
export async function sealKept(records, pub, now = Math.floor(Date.now() / 1000)) {
  const id = makeId(now), k = crypto.getRandomValues(new Uint8Array(32)), files = [], parts = [], kinds = {};
  for (let i = 0; i < records.length;) {
    const lines = []; for (let size = 0; i < records.length && (!lines.length || size < 6e6); i++) { const l = JSON.stringify(records[i]) + "\n"; lines.push(l); size += l.length; const r = records[i], kind = r.k == null ? "d1." + r.t : keyKind(r.k)[1] === "unknown" ? r.k.replace(/:.*/s, ":") : keyKind(r.k)[0], c = kinds[kind] || (kinds[kind] = { n: 0, size: 0 }); c.n++; c.size += l.length; }
    const name = "part-" + String(parts.length + 1).padStart(4, "0"), plain = te.encode(lines.join("")), blob = await sealPart(k, id, name, plain);
    parts.push({ name, records: lines.length, bytes: blob.length, sha256: await sha256(blob), plain: await sha256(plain) }); files.push([name, blob]);
  }
  const test = await sealPart(k, id, "test", te.encode("Club FM recovery test " + id));
  const man = { format: FORMAT, version: VERSION, id, started: now, finished: now, records: records.length, parts, kinds, skipped: {}, locks: [await lockTo(pub, id, k)], key: await fingerprint(pub), test: btoa(String.fromCharCode(...test)), previous: null, concerns: [], state: "ok", why: "before a restore" };
  files.push(["manifest.json", te.encode(JSON.stringify(man, null, 1))]);
  return { id, man, files };
}
