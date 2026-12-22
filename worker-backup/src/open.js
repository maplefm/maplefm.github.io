// Opening a copy and putting it back (Dec 22 2026). Used by recovery.html, tools/recover.mjs and the rehearsal.
// Nothing leaves a copy until every part of it has been checked. Putting back never deletes anything, is a dry run unless
// told otherwise, and skips records whose own expiry has passed.
import { keyKind, tableKind } from "./kinds.js";
import { unlock, openPart, sha256 } from "./seal.js";
import { FORMAT, VERSION, idTime } from "./copy.js";
const td = new TextDecoder();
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
// get(name) -> Uint8Array of that part, or null
export async function openCopy(m, get, recoveryKey) {
  checkManifest(m);
  const k = await unlock(recoveryKey, m.id, m.locks), out = [], kinds = {}, seen = new Set();
  for (const p of m.parts) {
    const b = await get(p.name); if (!b) bad("part_missing");
    if (b.length !== p.bytes || (await sha256(b)) !== p.sha256) bad("part_damaged");
    const plain = await openPart(k, m.id, p.name, b); if ((await sha256(plain)) !== p.plain) bad("part_damaged");
    const lines = td.decode(plain).split("\n"); if (lines.pop() !== "" || lines.length !== p.records) bad("part_damaged");
    for (const l of lines) {
      const r = JSON.parse(l); let kind;
      if (r.k != null) { const [name, what] = keyKind(r.k); if (what !== "copy" || typeof r.v !== "string" || seen.has(r.k)) bad("record_damaged"); seen.add(r.k); kind = name; }
      else { if (tableKind(r.t) !== "copy" || (!r.sql && !r.row)) bad("record_damaged"); kind = r.sql ? "d1.schema" : "d1." + r.t; }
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

const ident = (s) => (/^[A-Za-z_][A-Za-z0-9_]*$/.test(s) ? '"' + s + '"' : bad("record_damaged"));
// Compares a copy with a target and, with apply, writes what is missing or different. target = { ACCOUNTS, INBOX_DB }.
// fresh: a time. Saved settings go back with that save time, so every device takes them as the newest instead of
// putting its own older copy over them.
export async function putBack(records, target, { apply = false, now = Math.floor(Date.now() / 1000), fresh = 0 } = {}) {
  const rep = { looked: 0, same: 0, wrote: 0, would: 0, lapsed: 0 }, db = target.INBOX_DB;
  const have = new Set((await db.prepare("SELECT name FROM sqlite_master").all()).results.map((x) => x.name));
  for (const r of records.filter((x) => x.sql).sort((a, b) => /^CREATE (UNIQUE )?INDEX/i.test(a.sql) - /^CREATE (UNIQUE )?INDEX/i.test(b.sql))) {
    const name = (/^CREATE (?:UNIQUE )?(?:TABLE|INDEX) (?:IF NOT EXISTS )?["`\[]?([A-Za-z0-9_]+)/i.exec(r.sql) || [])[1] || bad("record_damaged");
    rep.looked++; if (have.has(name)) rep.same++; else if (!apply) rep.would++; else { await db.prepare(r.sql).run(); have.add(name); rep.wrote++; }
  }
  const pk = {};
  for (const r of records) {
    if (r.sql) continue; rep.looked++;
    if (r.k != null) {
      if (r.exp && r.exp <= now + 300) { rep.lapsed++; continue; }
      let v = r.v; if (fresh && r.k.startsWith("settings:")) { const j = JSON.parse(v); if (j && "updated" in j) { j.updated = fresh; if ("v" in j) j.v = fresh; v = JSON.stringify(j); } }
      const cur = await target.ACCOUNTS.getWithMetadata(r.k, { type: "text" });
      if (cur.value === v && JSON.stringify(cur.metadata ?? null) === JSON.stringify(r.meta ?? null)) { rep.same++; continue; }
      if (!apply) { rep.would++; continue; }
      await target.ACCOUNTS.put(r.k, v, { ...(r.exp ? { expiration: r.exp } : {}), ...(r.meta != null ? { metadata: r.meta } : {}) }); rep.wrote++;
    } else {
      const row = fresh && r.t === "settings" ? { ...r.row, updated: fresh, ...("mirrored" in r.row ? { mirrored: fresh } : {}) } : r.row, cols = Object.keys(row), t = ident(r.t), is = cols.map((c) => ident(c) + " IS ?").join(" AND ");
      const exists = have.has(r.t);
      if (exists && (await db.prepare(`SELECT 1 AS x FROM ${t} WHERE ${is} LIMIT 1`).bind(...cols.map((c) => row[c])).first())) {
        // a table without a key of its own (the pay log) can hold two equal rows: count them
        const n = (await db.prepare(`SELECT COUNT(*) AS n FROM ${t} WHERE ${is}`).bind(...cols.map((c) => row[c])).first()).n, key = r.t + JSON.stringify(row);
        pk[key] = (pk[key] || 0) + 1; if (pk[key] <= n) { rep.same++; continue; }
      } else pk[r.t + JSON.stringify(row)] = 1;
      if (!apply) { rep.would++; continue; }
      await db.prepare(`INSERT OR REPLACE INTO ${t} (${cols.map(ident).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).bind(...cols.map((c) => row[c])).run(); rep.wrote++;
    }
  }
  return rep;
}
