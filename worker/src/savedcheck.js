// How many players' saves were hit by the faults found on Dec 22 2026: counts only, for the owner, on request.
// It reads and never writes, and its answer holds no name, id, item, price or address. Four parts, because one request
// may only read so many records: /admin/saved-check?part=settings | saves | accounts | alerts
import { settingsTables, SETTINGS_MAX } from "./settings.js";
const band = (o, k) => { o[k] = (o[k] || 0) + 1; };
async function names(env, prefix) {
  const out = []; let cursor;
  do { const p = await env.ACCOUNTS.list({ prefix, cursor }); out.push(...p.keys.map((k) => k.name.slice(prefix.length))); cursor = p.list_complete ? null : p.cursor; } while (cursor);
  return out;
}
const readAll = async (env, keys) => { const out = []; for (let i = 0; i < keys.length; i += 40) out.push(...await Promise.all(keys.slice(i, i + 40).map((k) => env.ACCOUNTS.get(k)))); return out; };
const J = (s) => { try { return JSON.parse(s || "null"); } catch (e) { return null; } };

export async function savedCheck(env, part) {
  if (part === "settings") {
    // how large the saved lists are: a list near the old 60,000 limit is one whose later trades were refused. The database
    // has every account opened since the update, KV the others
    const size = {}, trades = {}, out = { inventory: 0, trades: 0, nearLimit: 0 }, all = new Map(); await settingsTables(env);
    const db = (await env.INBOX_DB.prepare("SELECT id, body FROM settings").all()).results; for (const r of db) all.set(r.id, r.body);
    const left = (await names(env, "settings:")).filter((id) => !all.has(id)); (await readAll(env, left.map((x) => "settings:" + x))).forEach((v, i) => { if (v) all.set(left[i], JSON.stringify((J(v) || {}).settings || {})); });
    for (const s of all.values()) {
      const n = s.length, o = J(s) || {}, len = (k) => { const l = J(o[k]); return Array.isArray(l) ? l.length : 0; }, k = len("fm-trades");
      band(size, n >= 60000 ? "over 60,000" : n >= 54000 ? "54,000 to 59,999 (at the old limit)" : n >= 30000 ? "30,000 to 53,999" : "under 30,000");
      band(trades, k >= 500 ? "500 or more" : k >= 100 ? "100 to 499" : k ? "1 to 99" : "none");
      if (len("fm-sell")) out.inventory++; if (k) out.trades++; if (n >= SETTINGS_MAX * 0.8) out.nearLimit++;
    }
    return { part, accountsWithSavedSettings: all.size, withInventory: out.inventory, withTrades: out.trades, nearLimit: out.nearLimit, characters: size, trades };
  }
  if (part === "saves") {
    // what happened to saves in the last 30 days, and what could be put back
    await settingsTables(env); const DB = env.INBOX_DB, one = async (q, ...a) => (await DB.prepare(q).bind(...a).first()) || {}, days = {}, t = Math.floor(Date.now() / 1000);
    for (const r of (await DB.prepare("SELECT k, SUM(n) AS n FROM saves_log WHERE day >= ? GROUP BY k").bind(new Date((t - 30 * 86400) * 1000).toISOString().slice(0, 10)).all()).results) days[r.k] = r.n;
    const c = await one("SELECT COUNT(*) AS n, COUNT(DISTINCT id) AS a FROM settings_old"), open = await one("SELECT COUNT(DISTINCT id) AS a FROM settings_old WHERE k LIKE 'page%' OR k LIKE 'split%'"), late = await one("SELECT COUNT(*) AS n FROM settings WHERE mirrored < updated");
    // the backup Worker leaves this small file after every run, counts only
    let backup = null; try { const f = await env.DATA.get("accounts-backup/status/last.json"), b = f && JSON.parse(await f.text()); if (b && b.last_copy) backup = { at: b.last_copy.at, accounts: b.last_copy.accounts, late: t - b.last_copy.at > 8 * 3600, lastRun: b.state }; } catch (e) { /* no backup has run yet */ }
    return { part, days: 30, failed: (days.failed || 0) + (days.toobig || 0), conflicts: days.conflict || 0, settled: days.merged || 0, outOfDatePages: days.oldpage || 0, accountsWithACopyToLookAt: open.a || 0, secondCopiesLate: late.n || 0, secondCopiesFailed: days.secondfailed || 0, secondCopiesFixed: days.secondfixed || 0, earlierCopies: c.n || 0, accountsWithEarlierCopies: c.a || 0, backup };
  }
  if (part === "accounts") {
    // each link is written twice, on the account and under its own key: where the two disagree, an account save was undone
    const get = async (p) => { const n = await names(env, p); const v = await readAll(env, n.map((x) => p + x)); return n.map((x, i) => [x, v[i]]); };
    const accts = new Map((await get("acct:")).map(([id, v]) => [id, J(v) || {}])), out = { part, accounts: accts.size };
    const miss = (l, has) => ({ kept: l.length, missingFromTheAccount: l.filter(([k, id]) => !(accts.has(id) && has(accts.get(id), k))).length });
    out.scanners = miss(await get("watcher:"), (a, hid) => (a.watchers || []).some((w) => w.hid === hid));
    out.characters = miss(await get("char:"), (a, k) => (a.chars || []).some((c) => (c.world + ":" + c.ign).toLowerCase() === k.toLowerCase()));
    out.twitch = miss(await get("twitch:"), (a, k) => !!a.twitch && a.twitch.login === k);
    return out;
  }
  if (part === "alerts") {
    const ids = (await names(env, "alerts:")).filter((x) => /^\d+$/.test(x)), lists = await readAll(env, ids.map((x) => "alerts:" + x)), idx = J(await env.ACCOUNTS.get("alerts:index")) || {};
    let alerts = 0, silent = 0; const who = new Set();
    lists.forEach((l, i) => (J(l) || []).forEach((a) => { if (!a || !a.on || !a.item) return; alerts++; if (!(idx[a.item.toLowerCase()] || []).includes(ids[i])) { silent++; who.add(ids[i]); } }));
    return { part, accountsWithAlerts: ids.length, alertsSwitchedOn: alerts, neverSent: silent, accountsAffected: who.size };
  }
  return { error: "part must be settings, saves, accounts or alerts" };
}
