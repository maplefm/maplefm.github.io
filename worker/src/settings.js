// What a player saved on the price board (trades, sell list, watch list, settings), kept with their account (Dec 22 2026).
//
// 1. The database (D1) holds it. A save is answered "ok" only after the database has stored it, and never otherwise.
// 2. The page says which copy it started from (base, the "updated" it read). When another device saved since, the answer is
//    409 with the newer copy, and the page puts its changes on top of that and saves again.
// 3. A page opened before this change can't say that. Its copy may be hours old, and a trade it still lists may have been
//    deleted since, or a quantity sold down. Nothing in it shows which, so it never changes an account that has a copy: the
//    account stays as it is, and what the page sent is kept (settings_old). The page keeps its own copy in the browser too,
//    and once reloaded it says what it started from.
// 4. KV gets a second copy after every save, marked v = the version it holds. The daily messages and the watch alerts read
//    it, and it is what the previous Worker opens if we ever go back to it. A second copy that couldn't be written is
//    counted (saves-status, saved-check) and written again within five minutes.
// 5. The previous Worker saves to KV without the mark. That is how its saves are recognised when we go forward again,
//    whatever the clocks say.
import { inTurn } from "./keep.js";

export const SETTINGS_MAX = 1500000;   // bytes, about 12,000 to 15,000 trades (a database row holds 2 MB). It was 60,000, about 600 trades.
const DAY = 86400, HOUR = 3600, OLD_BYTES = 12e6, KEY = (id) => "settings:" + id, now = () => Math.floor(Date.now() / 1000), size = (s) => new TextEncoder().encode(s).length;
const LISTS = ["fm-trades", "fm-sell", "fm-watch", "fm-sell-hide", "fm-sold"];
const say = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

let made = null;
export async function settingsTables(env) {
  const db = env.INBOX_DB; if (made === db) return;
  await db.batch([
    // mirrored: the version KV is known to hold. kvseen: the copy without a mark that was last taken over from KV
    db.prepare("CREATE TABLE IF NOT EXISTS settings (id TEXT PRIMARY KEY, updated INTEGER NOT NULL, body TEXT NOT NULL, mirrored INTEGER NOT NULL DEFAULT 0, kvseen TEXT NOT NULL DEFAULT '')"),
    db.prepare("CREATE TABLE IF NOT EXISTS settings_old (id TEXT NOT NULL, k TEXT NOT NULL, at INTEGER NOT NULL, updated INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY (id, k))"),
    db.prepare("CREATE TABLE IF NOT EXISTS saves_log (day TEXT NOT NULL, k TEXT NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, k))"),
  ]);
  made = db;
}
const count = async (env, k) => { try { await env.INBOX_DB.prepare("INSERT INTO saves_log (day, k, n) VALUES (?, ?, 1) ON CONFLICT(day, k) DO UPDATE SET n = n + 1").bind(new Date(now() * 1000).toISOString().slice(0, 10), k).run(); } catch (e) {} };

// "<updated>.<length>.<sum>" of a KV copy that carries no mark
function sign(kv) { const s = JSON.stringify(kv.settings || {}); let a = 5381, b = 52711; for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = (a * 33) ^ c; b = (b * 31) ^ c; } return (Number(kv.updated) || 0) + "." + s.length + "." + (a >>> 0).toString(36) + (b >>> 0).toString(36); }

export async function readSettings(env, id) {
  await settingsTables(env); const DB = env.INBOX_DB;
  for (let i = 0; i < 4; i++) {
    const [row, kv] = await Promise.all([DB.prepare("SELECT updated, body, mirrored, kvseen FROM settings WHERE id = ?").bind(id).first(), env.ACCOUNTS.get(KEY(id), "json")]);
    const has = kv && kv.settings && typeof kv.settings === "object", at = has ? Number(kv.updated) || 0 : 0, mark = has && kv.v == null ? sign(kv) : "";
    if (!row) {
      if (!has) return { settings: {}, updated: 0 };
      // saved before this change, only in KV so far
      await DB.prepare("INSERT INTO settings (id, updated, body, mirrored, kvseen) VALUES (?1, ?2, ?3, ?2, ?4) ON CONFLICT(id) DO NOTHING").bind(id, at || 1, JSON.stringify(kv.settings), mark).run();
      continue;
    }
    // a copy without a mark, not the one taken over before and not an even older one: the previous Worker saved it
    if (mark && mark !== row.kvseen && at >= (parseInt(row.kvseen, 10) || 0)) {
      const behind = row.mirrored < row.updated;   // the previous Worker never saw our last save: both copies count, and this one is kept for the player
      if (JSON.stringify(kv.settings) !== row.body) await keep(env, id, (behind ? "split" : "back") + row.updated, row.updated, row.body);
      const updated = Math.max(at, row.updated + 1);
      const won = await DB.prepare("UPDATE settings SET updated = ?2, body = ?3, mirrored = ?2, kvseen = ?4 WHERE id = ?1 AND updated = ?5 RETURNING updated").bind(id, updated, JSON.stringify(kv.settings), mark, row.updated).first();
      if (won && behind) await count(env, "split");
      continue;
    }
    return { settings: JSON.parse(row.body), body: row.body, updated: row.updated };
  }
  throw new Error("busy");
}

// Earlier copies, so a mistake can be undone (nothing kept one before). Each kind has its own room, so many of one never
// push out another:
//   day...    the account before each day's first save, 14 days        hour...  before each hour's first save, 2 days
//   cut...    before a save that took off a lot at once, 14 days       page...  what an out-of-date page sent, one a sign-in and day, 14 days
//   back..., split...  the database's copy when the previous Worker's took over, 14 days
// Together at most 12 MB an account: past that the hourly ones go first, then the oldest.
const KINDS = { day: [14 * DAY, 15], hour: [2 * DAY, 48], cut: [14 * DAY, 10], page: [14 * DAY, 10], back: [14 * DAY, 5], split: [14 * DAY, 5] }, kindOf = (k) => (/^[a-z]+/.exec(k) || [""])[0];
async function keep(env, id, k, updated, body, replace) {
  const DB = env.INBOX_DB, t = now();
  const r = await DB.prepare("INSERT INTO settings_old (id, k, at, updated, body) VALUES (?, ?, ?, ?, ?) ON CONFLICT(id, k) " + (replace ? "DO UPDATE SET at = excluded.at, updated = excluded.updated, body = excluded.body" : "DO NOTHING") + " RETURNING k").bind(id, k, t, updated, body).first();
  if (!r) return;
  const rows = (await DB.prepare("SELECT k, at, LENGTH(CAST(body AS BLOB)) AS n FROM settings_old WHERE id = ? ORDER BY at DESC, updated DESC").bind(id).all()).results, seen = {}, drop = []; let sum = 0;
  const stay = rows.filter((x) => { const [age, max] = KINDS[kindOf(x.k)] || [14 * DAY, 5], n = seen[kindOf(x.k)] = (seen[kindOf(x.k)] || 0) + 1; if (x.k !== k && (x.at < t - age || n > max)) { drop.push(x.k); return false; } sum += x.n; return true; });
  for (const x of stay.filter((x) => kindOf(x.k) === "hour").reverse().concat(stay.filter((x) => kindOf(x.k) !== "hour").reverse())) { if (sum <= OLD_BYTES) break; if (x.k === k) continue; drop.push(x.k); sum -= x.n; }
  for (let i = 0; i < drop.length; i += 50) await DB.prepare("DELETE FROM settings_old WHERE id = ? AND k IN (" + drop.slice(i, i + 50).map(() => "?").join() + ")").bind(id, ...drop.slice(i, i + 50)).run();
}
const listOf = (v) => { try { const x = JSON.parse(v); return x && typeof x === "object" ? x : null; } catch (e) { return null; } };
const entries = (v) => { const x = listOf(v); return !x ? 0 : Array.isArray(x) ? x.length : Object.keys(x).length; };
async function keepBefore(env, id, cur, set) {
  const iso = new Date(now() * 1000).toISOString();
  await keep(env, id, "day" + iso.slice(0, 10), cur.updated, cur.body); await keep(env, id, "hour" + iso.slice(0, 13), cur.updated, cur.body);
  if (LISTS.slice(0, 3).some((k) => { const a = entries(cur.settings[k]), b = entries(set[k]); return a - b >= 20 || (a >= 4 && b < a * 0.75); })) await keep(env, id, "cut" + cur.updated, cur.updated, cur.body);
}

// The second copy: always the newest version, one at a time for an account, so an older one never lands on top.
async function mirror(env, id) {
  return inTurn(env, "mirror:" + id, async () => {
    const row = await env.INBOX_DB.prepare("SELECT updated, body, mirrored FROM settings WHERE id = ?").bind(id).first();
    if (!row || row.mirrored === row.updated) return true;
    await env.ACCOUNTS.put(KEY(id), JSON.stringify({ settings: JSON.parse(row.body), updated: row.updated, v: row.updated }));
    await env.INBOX_DB.prepare("UPDATE settings SET mirrored = ? WHERE id = ? AND mirrored < ?").bind(row.updated, id, row.updated).run();
    return true;
  });
}
// Every five minutes: second copies that failed are written again. Once an hour (check) the accounts saved in the last two
// days are compared with what KV really holds.
export async function repairMirrors(env, check) {
  await settingsTables(env); let fixed = 0; const DB = env.INBOX_DB;
  if (check) for (const r of (await DB.prepare("SELECT id, updated FROM settings WHERE mirrored = updated AND updated BETWEEN ? AND ? ORDER BY updated DESC LIMIT 200").bind(now() - 2 * DAY, now() - 120).all()).results) {
    const kv = await env.ACCOUNTS.get(KEY(r.id), "json");
    // without a mark it is the previous Worker's own save, which readSettings takes over
    if (!kv || (kv.v != null && kv.v !== r.updated)) await DB.prepare("UPDATE settings SET mirrored = 0 WHERE id = ? AND updated = ?").bind(r.id, r.updated).run();
  }
  for (const r of (await DB.prepare("SELECT id FROM settings WHERE mirrored < updated ORDER BY updated LIMIT 40").all()).results) try { if (await mirror(env, r.id)) { fixed++; await count(env, "secondfixed"); } } catch (e) {}
  return fixed;
}
// for the site's own watchdog, no account in it: how many second copies are late, and for how long the oldest has been
export async function savesStatus(env) {
  try { await settingsTables(env); const r = await env.INBOX_DB.prepare("SELECT COUNT(*) AS n, MIN(updated) AS t FROM settings WHERE mirrored < updated").first(), late = r.n ? Math.max(0, now() - r.t) : 0; return say({ ok: late < 1800, late: r.n, seconds: late }); }
  catch (e) { return say({ ok: false, error: "the database didn't answer" }, 503); }
}

export async function getSettings(env, a) {
  if (!a) return say({ signedIn: false });
  let s; try { s = await readSettings(env, a.id); } catch (e) { return say({ error: "try again" }, 503); }
  return say({ signedIn: true, id: a.id, settings: s.settings, updated: s.updated, now: now() });
}
// page: a short mark of the sign-in the save came from, to keep one out-of-date copy for each
export async function putSettings(req, env, a, page) {
  if (!a) return say({ error: "sign in first" }, 401);
  const raw = await req.text(), big = () => say({ error: "too big", max: SETTINGS_MAX }, 413);
  if (size(raw) > SETTINGS_MAX * 1.2) { await settingsTables(env).then(() => count(env, "toobig")).catch(() => {}); return big(); }
  let b; try { b = JSON.parse(raw); } catch (e) { return say({ error: "bad json" }, 400); }
  if (!b || !b.settings || typeof b.settings !== "object" || Array.isArray(b.settings) || Object.values(b.settings).some((v) => typeof v !== "string")) return say({ error: "bad body" }, 400);
  // the page belongs to one account and the browser has since signed in to another
  if (b.who != null && String(b.who) !== String(a.id)) return say({ error: "other account" }, 403);
  try {
    for (let i = 0; i < 4; i++) {
      const cur = await readSettings(env, a.id);
      // a setting the save doesn't mention stays as it was: the page never removes one (an emptied list is sent as "[]"),
      // and a browser that can't read its own storage sends none at all
      const set = { ...cur.settings, ...b.settings }, body = JSON.stringify(set), same = Object.keys(b.settings).every((k) => cur.settings[k] === b.settings[k]);
      if (cur.updated && same && (b.base == null || Number(b.base) === cur.updated)) return say({ ok: true, updated: cur.updated });
      if (b.base == null && cur.updated) {
        // no "updated" in this answer: the page would take it as proof that its copy is the newest
        await keep(env, a.id, "page" + page + new Date(now() * 1000).toISOString().slice(0, 10), cur.updated, JSON.stringify(b.settings), true); await count(env, "oldpage");
        return say({ error: "This page is out of date. Reload it to save.", reload: true }, 409);
      }
      if (b.base != null && Number(b.base) !== cur.updated) { await count(env, "conflict"); return say({ error: "changed", id: a.id, settings: cur.settings, updated: cur.updated, now: now() }, 409); }
      if (size(body) > SETTINGS_MAX) { await count(env, "toobig"); return big(); }
      // always later than the copy it replaces, so two saves in one second still differ
      const updated = Math.max(now(), cur.updated + 1);
      if (cur.updated) await keepBefore(env, a.id, cur, set);
      const won = await (cur.updated
        ? env.INBOX_DB.prepare("UPDATE settings SET updated = ?2, body = ?3 WHERE id = ?1 AND updated = ?4 RETURNING updated").bind(a.id, updated, body, cur.updated)
        : env.INBOX_DB.prepare("INSERT INTO settings (id, updated, body) VALUES (?1, ?2, ?3) ON CONFLICT(id) DO NOTHING RETURNING updated").bind(a.id, updated, body)).first();
      if (!won) continue;   // another device saved between the read and the write: look again
      // stored. From here on the save is safe whatever happens to the second copy
      const second = () => mirror(env, a.id);
      await second().catch(() => new Promise((r) => setTimeout(r, 1100)).then(second)).catch(() => count(env, "secondfailed"));   // KV takes one write a second for a key
      if (b.again) await count(env, "merged");
      return say({ ok: true, updated });
    }
  } catch (e) {}
  await count(env, "failed");
  return say({ error: "not saved, try again" }, 503);
}
