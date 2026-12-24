// One backup copy of the accounts (Dec 22 2026): read, seal, store, read back, only then list it.
//   accounts-backup/v1/<id>/part-0001 ...     sealed records, never written over (create-only)
//   accounts-backup/v1/<id>/manifest.json     written last. Without it the copy never happened. Counts only, no names.
//   accounts-backup/status/...                empty marker files whose NAMES say how it went: the watchdog reads only names
//   accounts-backup/before/<id>/...           what a restore wrote over (tools/recover.mjs puts it there, never this Worker)
// The prefix is outside archive/ and public/, the only two the site server's /store routes read or write, so the job key
// kept in GitHub can list these files' names but can neither open nor replace one.
//
// What a copy is: every record that existed for the whole run, each read at some moment inside it. Not one instant.
// Ids start with the UTC time and never repeat, so there is no "latest" pointer that an older run could move back.
import { keyKind, tableKind, CORE } from "./kinds.js";
import { sealPart, openPart, lockTo, sha256, fingerprint } from "./seal.js";
export const ROOT = "accounts-backup/", V1 = ROOT + "v1/", STATUS = ROOT + "status/", ACCEPT = ROOT + "accept/", BEFORE = ROOT + "before/";
export const FORMAT = "clubfm-accounts-backup", VERSION = 1, HOUR = 3600, DAY = 86400;
const PART = 6e6;              // characters of records per part, so a run never holds much of the store in memory
const OLD_ROWS = 26 * HOUR;    // settings_old: earlier versions of players' lists. Each copy takes the ones made in the last 26 hours, and copies are 6 hours apart, so every one is in several
const te = new TextEncoder(), create = () => ({ onlyIf: new Headers({ "If-None-Match": "*" }) });
export class Stop extends Error { constructor(why) { super(why); this.why = why; } }
const UNREAD = 5;              // records that can't be read are left out and counted, so one of them can't cost everybody else the copy. More than this looks like an outage: no copy, try again next hour. When it lasts, index.js lets a tenth of all records be missing: most of the accounts is better than none
export const ops = { n: 0 };   // requests to the stores in this run, for the log
const again = async (what, fn) => { for (let i = 0; ; i++) try { ops.n++; return await fn(); } catch (e) { if (e instanceof Stop) throw e; if (i >= 2) throw new Stop(what); await new Promise((r) => setTimeout(r, 300 * (i + 1))); } };

// A stored value exactly: { v } when its bytes are text, { v, enc: "base64" } when they aren't. The mark U+FFFD in a text
// answer means either that somebody saved that very character, or that bytes were lost in reading: only the bytes tell.
const strict = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
export function exact(buf) {
  const u = new Uint8Array(buf); try { return { v: strict.decode(u) }; } catch {}
  let s = ""; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); return { v: btoa(s), enc: "base64" };
}
export const stored = (r) => (r.enc === "base64" ? Uint8Array.from(atob(r.v), (c) => c.charCodeAt(0)) : r.v);

export async function listAll(bucket, prefix) {
  const out = []; let cursor;
  do { const l = await again("bucket_list", () => bucket.list({ prefix, cursor, limit: 1000 })); out.push(...l.objects.map((o) => ({ key: o.key, size: o.size, at: Math.floor(new Date(o.uploaded).getTime() / 1000) }))); cursor = l.truncated ? l.cursor : null; } while (cursor);
  return out;
}
async function listKeys(kv) {
  const out = new Map(); let cursor;
  do { const l = await again("kv_list", () => kv.list({ cursor, limit: 1000 })); for (const k of l.keys) out.set(k.name, k); cursor = l.list_complete ? null : l.cursor; } while (cursor);
  return out;
}

export async function makeCopy(env, { pub, now, id, prev, at = {}, lasting = false }) {
  if (!pub) throw new Stop("no_recovery_key");
  const mark = await fingerprint(pub).catch(() => { throw new Stop("no_recovery_key"); }), t0 = now(), base = V1 + id + "/";
  const dataKey = crypto.getRandomValues(new Uint8Array(32)), kinds = {}, skipped = {}, parts = [];
  let buf = [], size = 0, records = 0;
  const flush = async () => {
    if (!buf.length && parts.length) return;
    const name = "part-" + String(parts.length + 1).padStart(4, "0"), plain = te.encode(buf.join("")), blob = await sealPart(dataKey, id, name, plain);
    const p = { name, records: buf.length, bytes: blob.length, sha256: await sha256(blob), plain: await sha256(plain) }; buf = []; size = 0;
    // a write that was stored but whose answer was lost is refused the second time: then what is there must be this part
    await again("save", async () => { if (!(await env.DATA.put(base + name, blob, create()))) { const o = await env.DATA.get(base + name); if (!o || (await sha256(await o.arrayBuffer())) !== p.sha256) throw new Stop("already_there"); } });
    parts.push(p);
  };
  const add = async (kind, rec) => {
    const line = JSON.stringify(rec) + "\n"; const c = kinds[kind] || (kinds[kind] = { n: 0, size: 0 }); c.n++; c.size += line.length; records++;
    if (size + line.length > PART && buf.length) await flush();
    buf.push(line); size += line.length;
  };
  let unread = 0, most = UNREAD; const left = [], miss = (why, name) => { left.push(name); if (++unread > most) throw new Stop(why); };
  const skip = (k) => { skipped[k] = (skipped[k] || 0) + 1; };

  // ---- the accounts store
  at.step = "accounts";
  const first = await listKeys(env.ACCOUNTS), seen = new Set(), win = { added: 0, gone: 0, lapsed: 0 };
  // one answer holds at most 25 MB: a group that fails is asked for in halves, down to the single record that can't be read
  const lost = new Set(), leave = (n) => { lost.add(n); miss("kv_get", n); return new Map(); };
  const ask = (some) => env.ACCOUNTS.get(some, { type: "text", cacheTtl: 30 });
  const many = async (some) => { if (some.length === 1) return again("kv_get", () => ask(some)).catch(() => leave(some[0])); try { ops.n++; return await ask(some); } catch { const h = some.length >> 1; return new Map([...await many(some.slice(0, h)), ...await many(some.slice(h))]); } };
  const read = async (names, from) => {
    const by = new Map();
    for (const n of names) { const [p, kind] = keyKind(n); if (kind !== "copy") { skip(kind); continue; } if (!by.has(p)) by.set(p, []); by.get(p).push(n); }
    for (const [p, list] of by) {
      const step = p === "settings:" ? 8 : 50;      // one bulk answer holds 25 MB; a settings record can be 1.5 MB
      for (let i = 0; i < list.length; i += step) {
        const some = list.slice(i, i + step), got = await many(some);
        for (const n of some) {
          const k = from.get(n), t = got.get(n), odd = t != null && t.includes("\ufffd"), b = odd ? await again("kv_get", () => env.ACCOUNTS.get(n, { type: "arrayBuffer" })).catch(() => leave(n)) : null;
          if (lost.has(n)) continue;
          const x = odd && b ? exact(b) : { v: t };
          if (t == null || (odd && !b)) { win.gone++; continue; }                                  // deleted or lapsed since the listing
          if (k.expiration && k.expiration <= now()) { win.lapsed++; continue; }
          seen.add(n); await add(p, { k: n, ...x, ...(k.expiration ? { exp: k.expiration } : {}), ...(k.metadata != null ? { meta: k.metadata } : {}) });
        }
      }
    }
  };
  if (lasting) most = Math.max(UNREAD, Math.floor([...first.keys()].filter((n) => keyKind(n)[1] === "copy").length / 10));
  await read([...first.keys()], first);
  const second = await listKeys(env.ACCOUNTS), late = [...second.keys()].filter((n) => !first.has(n));
  win.added = late.length; await read(late, second);
  if (!seen.size) throw new Stop("empty_store");

  // ---- the database: each table's own definition, then its rows
  at.step = "tables";
  const master = (await again("db_list", () => env.INBOX_DB.prepare("SELECT name, type, tbl_name, sql FROM sqlite_master WHERE type IN ('table','index')").all())).results;
  for (const t of master.filter((x) => x.type === "table")) {
    const kind = tableKind(t.name); if (kind !== "copy") { if (!/^(sqlite_|_cf_|d1_)/.test(t.name)) skip(kind === "unknown" ? "unknown_table" : kind); continue; }
    for (const x of master.filter((m) => m.tbl_name === t.name && m.sql)) await add("d1.schema", { t: t.name, sql: x.sql });
    const where = t.name === "settings_old" ? " AND at >= " + (t0 - OLD_ROWS) : "", step = /^settings/.test(t.name) ? 8 : 500;
    for (let at = -1; ;) {
      const ask = (what, how, v) => again("db_read", () => env.INBOX_DB.prepare(`SELECT ${what} FROM "${t.name}" WHERE ${how}`).bind(v).all()).then((x) => x.results), next = `rowid > ?${where} ORDER BY rowid LIMIT ${step}`;
      let rows; try { rows = await ask("rowid AS _r, *", next, at); } catch {      // one by one, leaving out what can't be read
        rows = await ask("rowid AS _r", next, at); for (let i = 0; i < rows.length; i++) rows[i] = await ask("rowid AS _r, *", "rowid = ?", rows[i]._r).then((x) => x[0] || { _r: rows[i]._r, _gone: 1 }, () => { miss("db_read", t.name + " row " + rows[i]._r); return { _r: rows[i]._r, _gone: 1 }; });
      }
      for (const { _r, _gone, ...row } of rows) {
        at = _r; if (_gone) continue;
        if (Object.values(row).some((v) => v !== null && typeof v === "object")) { unread++; left.push(t.name + " row " + _r); continue; }      // raw bytes: no table here holds any, and written as text they would come back wrong. No outage, so not held against the limit
        await add("d1." + t.name, { t: t.name, row });
      }
      if (rows.length < step) break;
    }
  }
  await flush(); at.step = "reading_back";

  // ---- read back what was stored, open it, and count it, before anything lists it
  let n = 0;
  for (const p of parts) {
    const o = await again("read_back", () => env.DATA.get(base + p.name)); if (!o) throw new Stop("read_back");
    const blob = new Uint8Array(await o.arrayBuffer()); if ((await sha256(blob)) !== p.sha256) throw new Stop("read_back");
    const plain = await openPart(dataKey, id, p.name, blob).catch(() => { throw new Stop("read_back"); }); if ((await sha256(plain)) !== p.plain) throw new Stop("read_back");
    n += plain.reduce((c, x) => c + (x === 10), 0);
  }
  if (n !== records) throw new Stop("read_back");
  const lock = await lockTo(pub, id, dataKey), test = await sealPart(dataKey, id, "test", te.encode("Club FM recovery test " + id));
  const man = { format: FORMAT, version: VERSION, id, started: t0, finished: now(), records, parts, kinds, skipped, unread, window: win, locks: [lock], key: mark, test: btoa(String.fromCharCode(...test)), previous: prev ? prev.id : null };
  // which records were left out: sealed like the records, because names hold account ids
  if (left.length) man.left = btoa(String.fromCharCode(...await sealPart(dataKey, id, "left", te.encode(JSON.stringify(left.slice(0, 1000))))));
  man.concerns = prev ? concerns(prev, man) : [];
  man.state = man.concerns.length ? "review" : skipped.unknown || skipped.unknown_table || unread ? "incomplete" : "ok";
  if (!(await again("save", () => env.DATA.put(base + "manifest.json", JSON.stringify(man, null, 1), create())))) { const o = await env.DATA.get(base + "manifest.json"), j = o && await o.json(); if (!j || JSON.stringify(j) !== JSON.stringify(man)) throw new Stop("already_there"); }
  return man;
}

// Reasons this copy looks wrong next to the last good one. The copy is kept either way; nothing old is deleted meanwhile.
// What a copy lacks: records that couldn't be read or are of a kind nobody classified, and whole tables nobody classified.
export function leftOutOf(m) { const s = m.skipped || {}; return { records: (m.unread || 0) + (s.unknown || 0), tables: s.unknown_table || 0 }; }
export const whole = (m) => { const l = leftOutOf(m); return m.state === "ok" && !l.records && !l.tables; };

export function concerns(prev, man) {
  const out = [];
  for (const k of CORE) {
    const a = prev.kinds[k] || { n: 0, size: 0 }, b = man.kinds[k] || { n: 0, size: 0 };
    if (a.n >= 5 && !b.n) out.push(k + " is empty");
    else if (a.n >= 20 && b.n < a.n * 0.9) out.push(k + " has over 10% fewer records");
    else if (a.size > 50000 && b.size < a.size * 0.75) out.push(k + " holds over 25% less");
  }
  return out;
}

// Which copies stay: every one for 31 days, then one of each week for 26 weeks, and always the newest 8. The week's one is
// its first complete, undamaged copy (good); only a week without any keeps its first.
export const KEEP_ALL = 31 * DAY, KEEP_WEEKLY = 26 * 7 * DAY;
export const idTime = (id) => { const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z-[0-9a-f]{8}$/.exec(id); return m ? Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6]) / 1000 : null; };
export const makeId = (t) => new Date(t * 1000).toISOString().replace(/[-:]|\.\d+/g, "") + "-" + [...crypto.getRandomValues(new Uint8Array(4))].map((x) => x.toString(16).padStart(2, "0")).join("");
export function toDelete(ids, t, good = () => true) {
  const week = new Map(), out = [], of = (id) => Math.floor((idTime(id) / DAY + 3) / 7);
  for (const id of [...ids].sort()) { if (idTime(id) == null) continue; const w = of(id), k = week.get(w); if (!k || (!good(k) && good(id))) week.set(w, id); }
  for (const id of [...ids].sort()) {
    const at = idTime(id); if (at == null) continue;
    const keeper = week.get(of(id)) === id;
    if (t - at > KEEP_ALL && !(keeper && t - at <= KEEP_WEEKLY)) out.push(id);
  }
  const newest = new Set([...ids].sort().slice(-8));
  return out.filter((x) => !newest.has(x));
}
