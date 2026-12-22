// How many players' saves were hit by the faults found on Dec 22 2026: counts only, for the owner, on request.
// It reads and never writes, and its answer holds no name, id, item, price or address. Three parts, because one request
// may only read so many records: /admin/saved-check?part=settings | accounts | alerts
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
    // how large the saved lists are: a list near the old 60,000 limit is one whose later trades were refused
    const raw = await readAll(env, (await names(env, "settings:")).map((x) => "settings:" + x)), size = {}, trades = {};
    for (const s of raw) {
      const n = s ? s.length : 0, t = J(((J(s) || {}).settings || {})["fm-trades"]), k = Array.isArray(t) ? t.length : 0;
      band(size, n >= 60000 ? "over 60,000" : n >= 54000 ? "54,000 to 59,999 (at the old limit)" : n >= 30000 ? "30,000 to 53,999" : "under 30,000");
      band(trades, k >= 500 ? "500 or more" : k >= 100 ? "100 to 499" : k ? "1 to 99" : "none");
    }
    return { part, accountsWithSavedSettings: raw.length, characters: size, trades };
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
  return { error: "part must be settings, accounts or alerts" };
}
