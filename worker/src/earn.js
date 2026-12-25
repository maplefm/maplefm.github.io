// Earn by scanning, paid in mesos (owner, Nov 30 2026; claude/meso-payouts-prompt-2026-11-30.md).
// Setup is three steps: sign in with Discord (which also joins the Club FM Discord), a scanner linked to the account
// (FM Watcher's made-for-you download, or the browser scanner while signed in), and a character the linked scanner
// has read off the status bar, confirmed once. A week's pay is worked out in mesos at that Friday's locked Cash Shop
// rate for the character's world, claimed in one tap (Discord DM button or the Earn page) within 7 days, and handed
// over in game by the owner, who marks it paid from /admin/payouts. No dollar figure leaves the server.

import { CREW_DEFAULTS, crewShares, unlockDepth, levelsBelow, lineOf } from "./crew.js";
import { dmSend } from "./dm.js";

export const MESO = {
  from: "2026-11-30",          // the first week paid in mesos (Monday, Eastern)
  earnersFrom: "2026-12-07",   // from this week on, only set-up scanners earn (credits.py, /public/earners)
  usdPer100: 0.25,             // half the old $0.50 per 100 credits, paid in mesos at the Cash Shop rate
  usdCap: 25,                  // the weekly most per person, in mesos at the same rate
  minClaim: 50000,             // smaller weeks roll into the next one instead of a claim
  budget: 250,                 // all meso pay in a week is worth at most this (credits.py's Ko-fi-led budget when it reports one)
  claimDays: 7,                // claim before the next payday
  sendDays: 3,                 // the owner's promise: sent within 3 days of claiming
  minItems: 15,                // Cash Shop items needed for a day's rate to count
  maxMove: 0.2,                // the locked rate moves at most 20% a week
};
const DAY = 86400;
export const CLAIM_TEXT = {
  // Every message the bot sends about pay. Nothing goes out until the owner approves these (KV earn:dm_ok).
  open: (c) => `Your Club FM pay for ${c.label} is ready: **${fmtM(c.mesos)} mesos** to **${c.ign}** on ${c.world}. Tap Claim by ${c.by}.` + (c.crew > 0 ? `\nYour scanning: ${fmtM(c.mesos - c.crew)} mesos · Your crew: ${fmtM(c.crew)} mesos` : ""),
  setup: (c) => `You earned **${fmtM(c.mesos)} mesos** scanning for Club FM (${c.label}). Finish the 3 quick setup steps at maplefm.gg/earn by ${c.by} to claim it.`,
  remind: (c) => `Last day tomorrow: your ${fmtM(c.mesos)} mesos for ${c.label} expire if they're not claimed. Tap Claim to keep them.`,
  expired: (c) => `Your ${fmtM(c.mesos)} mesos for ${c.label} weren't claimed in 7 days, so they've expired. This week's scans are already counting toward next Friday.`,
  claimed: (c) => `Claimed! Maya will send ${fmtM(c.mesos)} mesos to ${c.ign} on ${c.world} in game within ${MESO.sendDays} days. When are you usually on? Pick any, so you're easy to catch.`,
  sent: (c) => `Sent: ${fmtM(c.mesos)} mesos to ${c.ign}. Thanks for scanning. See you next Friday.`,
  welcome: (c) => `You're set up to earn on Club FM. Today 100 credits pays ${fmtM(c.per100)} mesos, and your pay arrives here every Friday to claim in one tap. Hovering equips so their stats are read pays the most.`,
};
const USUAL = [["morning", "Mornings"], ["afternoon", "Afternoons"], ["evening", "Evenings"], ["late", "Late nights"], ["weekend", "Weekends"]];
export function fmtM(n) { n = Number(n) || 0; if (n > 0 && n < 10 && Math.round(n) !== n) return String(Math.round(n * 100) / 100); n = Math.round(n); const t = (s) => (s.indexOf(".") < 0 ? s : s.replace(/0+$/, "").replace(/\.$/, "")); return n >= 999.5e6 ? t((n / 1e9).toFixed(2)) + "B" : n >= 999.5e3 ? t((n / 1e6).toFixed(n >= 9.95e6 ? 1 : 2)) + "M" : n >= 1e4 ? t((n / 1e3).toFixed(n >= 99.95e3 ? 0 : 1)) + "K" : n.toLocaleString("en-US"); }
const nowS = () => Math.floor(Date.now() / 1000);
const WORLDS = ["Windia", "Zenith"];

let made = false;
async function tables(env) {
  if (made) return;
  await env.INBOX_DB.batch([
    // names a linked scanner read off the status bar: one count per hour it was seen, per scanner and name
    env.INBOX_DB.prepare("CREATE TABLE IF NOT EXISTS hud (hid TEXT NOT NULL, ign TEXT NOT NULL, n INTEGER NOT NULL, t INTEGER NOT NULL, w TEXT, PRIMARY KEY (hid, ign))"),
    env.INBOX_DB.prepare("CREATE TABLE IF NOT EXISTS claims (week TEXT NOT NULL, acct TEXT NOT NULL, world TEXT NOT NULL, ign TEXT NOT NULL, credits REAL, mesos INTEGER NOT NULL, rate INTEGER NOT NULL, status TEXT NOT NULL, t_open INTEGER, t_claim INTEGER, t_paid INTEGER, usual TEXT, dm TEXT, note TEXT, PRIMARY KEY (week, acct))"),
    env.INBOX_DB.prepare("CREATE TABLE IF NOT EXISTS paylog (t INTEGER NOT NULL, who TEXT, what TEXT NOT NULL, acct TEXT, detail TEXT)"),
    env.INBOX_DB.prepare("CREATE TABLE IF NOT EXISTS nxrate (day TEXT NOT NULL, world TEXT NOT NULL, rate INTEGER NOT NULL, n INTEGER NOT NULL, PRIMARY KEY (day, world))"),
  ]);
  try { await env.INBOX_DB.prepare("ALTER TABLE claims ADD COLUMN crew INTEGER").run(); } catch (e) {}   // crew mesos inside mesos
  made = true;
}
async function plog(env, who, what, acct, detail) {
  try { await env.INBOX_DB.prepare("INSERT INTO paylog (t, who, what, acct, detail) VALUES (?, ?, ?, ?, ?)").bind(nowS(), String(who || ""), what, String(acct || ""), JSON.stringify(detail || {}).slice(0, 1000)).run(); } catch (e) {}
}

// ---------------------------------------------------------------- the name on the status bar
// FM Watcher reads its player's name off the status bar (5 matching reads) and sends it as "ign" with every upload.
// The browser scanner sends the name it read as "hn". Only scanners linked to an account are counted.
// One count per 5 minutes of play, and a name is offered at 3 counts: about 10 minutes (owner, Dec 10 2026; it was one
// count an hour, so 3 separate hours, which made setup take most of a day). The name still has to be read off the
// player's own status bar, a misread of a stronger name is still dropped, and confirming still checks the game's
// character lookup and that no other account holds the character.
const HUD_GAP = 300000;
export async function hudSeen(env, m, viaB, LASTW, sha256hex) {
  const raw = m.ign;   // FM Watcher and the browser scanner both send only the name read off the status bar here
  const ign = String(raw || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 13);
  const hid = (await sha256hex("fm-inbox:" + m.id)).slice(0, 16);
  if (!(await env.ACCOUNTS.get("watcher:" + hid, { cacheTtl: 300 }))) return;
  await tables(env);
  const t = Date.now(), w = (LASTW && LASTW.get(hid)) || null, key = ign.length >= 4 ? ign : "-";
  // "-": a scan with no name read, so the account still counts as having logged scans
  await env.INBOX_DB.prepare(`INSERT INTO hud (hid, ign, n, t, w) VALUES (?, ?, 1, ?, ?) ON CONFLICT(hid, ign) DO UPDATE SET n = n + (CASE WHEN ? - t > ${HUD_GAP} THEN 1 ELSE 0 END), t = CASE WHEN ? - t > ${HUD_GAP} THEN ? ELSE t END, w = COALESCE(?, w)`)
    .bind(hid, key, t, w, t, t, t, w).run();
}
function lev(a, b) { a = a.toLowerCase(); b = b.toLowerCase(); const d = Array.from({ length: a.length + 1 }, (_, i) => [i]); for (let j = 1; j <= b.length; j++) d[0][j] = j; for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length]; }
async function hudOf(env, a) {
  const hids = (a.watchers || []).map((w) => w.hid).filter((h) => /^[0-9a-f]{16}$/.test(h));
  if (!hids.length) return { scanned: false, names: [] };
  await tables(env);
  const r = await env.INBOX_DB.prepare(`SELECT ign, SUM(n) AS n, MAX(t) AS t, MAX(w) AS w FROM hud WHERE hid IN (${hids.map(() => "?").join(",")}) GROUP BY ign ORDER BY n DESC`).bind(...hids).all();
  const rows = (r.results || []);
  // a name read 3 times at least 5 minutes apart, and not a misread of a stronger name (within 2 letters of it)
  const names = [];
  for (const x of rows.filter((x) => x.ign !== "-")) {
    if (x.n < 3) continue;
    if (names.some((y) => lev(y.ign, x.ign) <= 2)) continue;
    names.push({ ign: x.ign, world: x.w || "", n: x.n, t: x.t });
  }
  return { scanned: rows.length > 0, names };
}
// the game's own character lookup (the site already uses it): true found, false not found, null couldn't ask
async function inGame(ign) {
  try {
    const r = await fetch("https://classicrank.com/api/v1/characters/" + encodeURIComponent(ign) + "?fields=name", { cf: { cacheTtl: 3600 } });
    if (r.status === 404) return false;
    if (!r.ok) return null;
    const j = await r.json().catch(() => null);
    return j && String(j.name || (j.data && j.data.name) || "").toLowerCase() === ign.toLowerCase() ? true : j ? false : null;
  } catch (e) { return null; }
}

// ---------------------------------------------------------------- setup status
export async function status(env, a, H) {
  const hud = await hudOf(env, a);
  const chars = (a.chars || []).filter((c) => c && c.ign);
  const pending = hud.names.filter((n) => !chars.some((c) => c.ign.toLowerCase() === n.ign.toLowerCase()) && !(a.notMine || []).includes(n.ign.toLowerCase()));
  const payTo = a.payTo && chars.find((c) => c.ign.toLowerCase() === String(a.payTo.ign || "").toLowerCase() && c.world === a.payTo.world) || chars[0] || null;
  const steps = { discord: a.inGuild === true, scanner: (a.watchers || []).length > 0, character: !!payTo };
  return { steps, ready: steps.discord && steps.scanner && steps.character, scanned: hud.scanned, pending, chars, payTo };
}
async function accts(env) {
  const out = [];
  let cursor;
  do {
    const page = await env.ACCOUNTS.list({ prefix: "acct:", cursor });
    out.push(...(await Promise.all(page.keys.map((k) => env.ACCOUNTS.get(k.name, "json").catch(() => null)))).filter(Boolean));
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  return out;
}

// ---------------------------------------------------------------- the Cash Shop rate
// What 1,000 NX of Cash Shop items sells for on the Free Market: the middle price per NX of items with 3+ sales,
// weighted by sales, the same way the price board shows it. One row a day per world; Friday locks the week's rate.
let NXP = null, NXP_AT = 0;
async function nxPrices(env) {
  if (NXP && Date.now() - NXP_AT < 3600e3) return NXP;
  const r = await fetch((env.SITE || "https://maplefm.gg") + "/data/nx_prices.json", { cf: { cacheTtl: 3600 } }).catch(() => null);
  const j = r && r.ok ? await r.json().catch(() => null) : null;
  if (j && j.prices) { NXP = {}; for (const [k, v] of Object.entries(j.prices)) NXP[k.toLowerCase()] = v; NXP_AT = Date.now(); }
  return NXP || {};
}
export function rateOf(rows, nx) {
  const pts = [];
  for (const i of rows || []) {
    const n = nx[String(i.item || "").toLowerCase()];
    if (!n || n < 1000 || !(i.typ > 0) || i.kind !== "sale" || (i.salesN || 0) < 3) continue;
    pts.push([i.typ / n * 1000, i.salesN]);
  }
  if (!pts.length) return { rate: 0, n: 0 };
  pts.sort((a, b) => a[0] - b[0]);
  const tot = pts.reduce((s, x) => s + x[1], 0); let run = 0, med = pts[0][0];
  for (const x of pts) { run += x[1]; if (run >= tot / 2) { med = x[0]; break; } }
  return { rate: Math.round(med), n: pts.length };
}
async function zRows() {
  const r = await fetch("https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/summary-zenith-public.json", { cf: { cacheTtl: 300, cacheEverything: true } }).catch(() => null);
  const j = r && r.ok ? await r.json().catch(() => null) : null;
  return j && Array.isArray(j.rows) ? j.rows : [];
}
async function snapRates(env, H) {
  const day = etDay(Date.now());
  await tables(env);
  const have = await env.INBOX_DB.prepare("SELECT world FROM nxrate WHERE day = ?").bind(day).all();
  const done = new Set((have.results || []).map((x) => x.world));
  if (done.size >= 2) return;
  const nx = await nxPrices(env);
  if (!Object.keys(nx).length) return;
  for (const w of WORLDS) {
    if (done.has(w)) continue;
    const rows = w === "Windia" ? await H.summaryRows(env).catch(() => []) : await zRows();
    const r = rateOf(rows, nx);
    if (r.rate) await env.INBOX_DB.prepare("INSERT OR REPLACE INTO nxrate (day, world, rate, n) VALUES (?, ?, ?, ?)").bind(day, w, r.rate, r.n).run();
  }
}
// the rate a week's pay uses: the middle of the last 7 days with 15+ items, moved at most 20% from last week's lock;
// a world with no good days keeps last week's rate, then falls back to Windia's, and says so
export async function rateNow(env, world) {
  await tables(env);
  const since = etDay(Date.now() - 7 * DAY * 1000);
  const r = await env.INBOX_DB.prepare("SELECT rate FROM nxrate WHERE world = ? AND day >= ? AND n >= ? ORDER BY rate").bind(world, since, MESO.minItems).all();
  const v = (r.results || []).map((x) => x.rate);
  const last = await env.ACCOUNTS.get("nxlock:" + world, "json");
  let rate = v.length ? v[Math.floor(v.length / 2)] : 0, why = v.length ? "" : "kept last week's rate: not enough Cash Shop sales this week";
  if (!rate && last && last.rate) rate = last.rate;
  if (!rate && world !== "Windia") { const wr = await rateNow(env, "Windia"); rate = wr.rate; why = "Windia's rate: not enough Zenith Cash Shop sales yet"; }
  if (rate && last && last.rate) { const lo = last.rate * (1 - MESO.maxMove), hi = last.rate * (1 + MESO.maxMove); if (rate < lo || rate > hi) { why = "moved at most 20% from last week"; rate = Math.round(Math.min(hi, Math.max(lo, rate))); } }
  return { rate: Math.round(rate || 0), why, days: v.length };
}
function etDay(ms) { return new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/New_York" }); }
function etNow() { const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", weekday: "short", hour: "numeric", minute: "numeric", hour12: false }).formatToParts(new Date(Date.now())).map((x) => [x.type, x.value])); return { wd: p.weekday, h: Number(p.hour) % 24, m: Number(p.minute) }; }
function perRate(rate) { return { per1kNX: rate, per100: Math.round(rate * MESO.usdPer100), cap: Math.round(rate * MESO.usdCap) }; }

// ---------------------------------------------------------------- credits (private: the archive, never the public site)
let CR = null, CR_AT = 0;
async function credits(env) {
  if (CR && Date.now() - CR_AT < 60e3) return CR;
  if (!env.ARCHIVE_READ) return CR;
  const r = await fetch("https://api.github.com/repos/maplefm/clubfm-archive/contents/data/credits.json?ref=live", { headers: { Authorization: "token " + env.ARCHIVE_READ, Accept: "application/vnd.github.raw", "User-Agent": "clubfm-worker" } }).catch(() => null);
  const j = r && r.ok ? await r.json().catch(() => null) : null;
  if (j && j.weeks) { CR = j; CR_AT = Date.now(); }
  return CR;
}
// One scanner's row pays one account (Dec 10 2026). A person with two installs is one row in credits.json, and each
// install can be linked to a different Discord account; without this both accounts matched the row, so the person
// showed twice in the daily report and payday would have made two claims for the same pay. With `all` (every account),
// the row goes to the account that linked one of its scanners first; the other account gets nothing from it.
// An account also holds a row that carries its own name (owner, Dec 10 2026: everything one person scans counts as that
// person, looking at meisvanni). credits.json already files every scanner linked to an account under the account's
// name, and pay.json same_person files a person's unlinked installs under it too, so a week scanned only on the
// unlinked installs has the account's name and none of its linked scanners. Before this that week matched no account
// and was held for the owner to assign by hand. The account still needs a linked scanner of its own.
function byTag(r, a) {
  const tags = new Set((a.watchers || []).map((w) => String(w.hid).slice(0, 4)));
  return tags.has(String(r.tag || "")) || (r.watchers || []).some((w) => tags.has(String(w).slice(-4)));
}
function byName(r, a) { return !!a.ign && (a.watchers || []).length > 0 && String(r.person || "").toLowerCase() === String(a.ign).toLowerCase(); }
function rowMatch(r, a) { return byTag(r, a) || byName(r, a); }
function firstLink(r, a) {
  const mine = (a.watchers || []).filter((w) => String(r.tag || "") === String(w.hid).slice(0, 4) || (r.watchers || []).some((x) => String(x).slice(-4) === String(w.hid).slice(0, 4)));
  return Math.min(...(mine.length ? mine : a.watchers || []).map((w) => Number(w.at) || 0));
}
export function rowHolder(r, all) {
  const c = (all || []).filter((a) => rowMatch(r, a));
  // an account that linked one of the row's own scanners comes before one that only shares the name
  c.sort((x, y) => (byTag(r, y) - byTag(r, x)) || firstLink(r, x) - firstLink(r, y) || String(x.id).localeCompare(String(y.id)));
  return c.length ? c[0] : null;
}
// every row more than one account is linked to: [{ name, holder, others: [account names] }], for the owner's report
export function sharedRows(week, all) {
  const out = [];
  for (const r of (week && week.rows) || []) {
    const c = (all || []).filter((a) => rowMatch(r, a));
    if (c.length > 1) { const h = rowHolder(r, all); out.push({ name: r.name, holder: h.name, others: c.filter((a) => a.id !== h.id).map((a) => a.name) }); }
  }
  return out;
}
function rowsFor(week, a, all) {
  return (week && week.rows || []).filter((r) => rowMatch(r, a) && (!all || rowHolder(r, all).id === a.id));
}

// the meso icon in bot messages (owner, Nov 30): the server's :meso: emoji, the same icon as the site, after every
// meso amount. Set up once with /admin/payouts/emoji; until then the text goes out as it is.
const GUILD_ID = "1562552872606892132";
let MZE = null, MZE_AT = 0;
export async function withMeso(env, text) {
  if (!MZE || Date.now() - MZE_AT > 600e3) { MZE = (await env.ACCOUNTS.get("earn:mesoemoji").catch(() => null)) || ""; MZE_AT = Date.now(); }
  if (!MZE) return text;
  return String(text).replace(/(\d[\d,.]*[KM]?)((?:\*\*)?) ((?:crew )?mesos)/g, (m, n, b, w) => `${n} <:meso:${MZE}>${b} ${w}`);
}
async function mesoEmoji(env) {
  const H = { Authorization: "Bot " + env.DISCORD_BOT_TOKEN, "Content-Type": "application/json" };
  const list = await (await fetch("https://discord.com/api/v10/guilds/" + GUILD_ID + "/emojis", { headers: H })).json().catch(() => null);
  let e = Array.isArray(list) && list.find((x) => x.name === "meso");
  if (!e) {
    const png = new Uint8Array(await (await fetch((env.SITE || "https://maplefm.gg") + "/assets/meso@2x.png")).arrayBuffer());
    let bin = ""; for (const b of png) bin += String.fromCharCode(b);
    const r = await fetch("https://discord.com/api/v10/guilds/" + GUILD_ID + "/emojis", { method: "POST", headers: H, body: JSON.stringify({ name: "meso", image: "data:image/png;base64," + btoa(bin) }) });
    e = await r.json().catch(() => null);
    if (!r.ok || !e || !e.id) return { error: "Discord said " + r.status + ": " + JSON.stringify(e).slice(0, 200) };
  }
  await env.ACCOUNTS.put("earn:mesoemoji", e.id); MZE = e.id; MZE_AT = Date.now();
  return { ok: true, id: e.id };
}

// ---------------------------------------------------------------- payday: Friday 8:30 AM Eastern
async function dm(env, userId, content, components) {
  if (!env.DISCORD_BOT_TOKEN || !(await env.ACCOUNTS.get("earn:dm_ok"))) return "held";
  content = await withMeso(env, content);
  const H = { Authorization: "Bot " + env.DISCORD_BOT_TOKEN, "Content-Type": "application/json" };
  const ch = await (await fetch("https://discord.com/api/v10/users/@me/channels", { method: "POST", headers: H, body: JSON.stringify({ recipient_id: userId }) })).json().catch(() => null);
  if (!ch || !ch.id) return "nodm";
  const r = await fetch("https://discord.com/api/v10/channels/" + ch.id + "/messages", { method: "POST", headers: H, body: JSON.stringify({ content, components: components || [], allowed_mentions: { parse: [] } }) }).catch(() => null);
  return r && r.ok ? "sent" : "nodm";   // 50007: DMs closed; the Earn page has the same Claim button
}
const claimBtn = (week) => [{ type: 1, components: [{ type: 2, style: 3, label: "Claim", custom_id: "fmclaim:" + week }] }];
function label(week) { const s = new Date(week.start + "T12:00:00Z"), e = new Date(week.end + "T12:00:00Z"); const f = (d) => d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }); return f(s) + " to " + f(e); }
function byDate(tOpen) { return new Date((tOpen + (MESO.claimDays - 1) * DAY) * 1000).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric", timeZone: "America/New_York" }); }
// Builds the week's claims once (idempotent). dry: works it out and returns it without saving or sending anything.
export async function payday(env, opts = {}) {
  await tables(env);
  const c = await credits(env);
  if (!c) return { error: "credits unavailable" };
  const week = (c.weeks || []).find((w) => !w.current && w.start >= MESO.from);
  if (!week) return { error: "no closed meso week yet" };
  const doneKey = "earn:payday:" + week.start;
  if (!opts.dry && await env.ACCOUNTS.get(doneKey)) return { done: true, week: week.start };
  const all = await accts(env), out = [], rates = {};
  for (const w of WORLDS) rates[w] = await rateNow(env, w);
  const used = new Set(), pend = [];
  for (const a of all) {
    const rows = rowsFor(week, a, all).filter((r) => !r.owner);
    if (!rows.length) continue;
    rows.forEach((r) => used.add(r.person));
    const usd = Math.min(MESO.usdCap, rows.reduce((s, r) => s + (Number(r.pays) || 0), 0));
    const st = await status(env, a);
    const world = st.payTo ? st.payTo.world : "Windia";
    pend.push({ a, usd, st, world, credits: rows.reduce((s, r) => s + (r.credits || 0), 0) });
  }
  // scanners with pay this week and no account: held for the owner to assign on the payout page (for the first meso week,
  // people who scanned before setup existed)
  for (const r of week.rows || []) {
    if (r.owner || used.has(r.person) || !(Number(r.pays) > 0)) continue;
    pend.push({ person: r, usd: Math.min(MESO.usdCap, Number(r.pays)), world: "Windia", credits: r.credits || 0 });
  }
  // Crew Pay (when pay.json crew.on, from crew.from): shares from each crew member's base pay, added on top
  const cs = await crewSettings(env), crewUsd = new Map();
  let watch = null;
  if (cs.on && week.start >= cs.from) {
    const admins = new Set(String(env.ADMIN_IDS || "").split(",").map((x) => x.trim()).filter(Boolean));
    const usdOf = (id) => { const x = pend.find((y) => y.a && y.a.id === id); return x ? x.usd : 0; };
    const { nodes, info } = await crewNodes(env, all, week, cs, usdOf, (id) => admins.has(id));
    const cr = crewShares(nodes, cs);
    for (const [id, v] of cr.crew) if (v > 0) crewUsd.set(id, v);
    watch = crewWatch(nodes, info, cr, cs);
    // shares across a held link wait in a bucket; a bucket pays out the first payday its link is clear, and is dropped
    // if the link was flagged or removed
    const hk = await env.ACCOUNTS.list({ prefix: "crewhold:" });
    for (const k of hk.keys) {
      // the bucket is keyed by the earner and the held link it waits on (the earner may sit several levels above)
      const [up, child] = k.name.slice(9).split("|"), st = nodes.get(child) && nodes.get(up) && lineOf(nodes, child).includes(up) ? nodes.get(child).link : "gone";
      if (st === "ok" && nodes.get(up).earns !== false) { crewUsd.set(up, (crewUsd.get(up) || 0) + (Number(await env.ACCOUNTS.get(k.name)) || 0)); if (!opts.dry) await env.ACCOUNTS.delete(k.name); }
      else if (st !== "held" && !opts.dry) await env.ACCOUNTS.delete(k.name);
    }
    watch.crewUsd = [...crewUsd.values()].reduce((t, v) => t + v, 0); watch.share = watch.base ? watch.crewUsd / watch.base : 0;   // with released buckets
    if (!opts.dry) {
      for (const [key, v] of cr.held) { const kk = "crewhold:" + key, old = Number(await env.ACCOUNTS.get(kk)) || 0; await env.ACCOUNTS.put(kk, String(old + v)); }
      for (const [id, x] of info) if (x.days.size) await env.ACCOUNTS.put("crewdays:" + id, JSON.stringify([...x.days].sort().slice(-60)));
    }
    // someone with crew pay but no scanning pay of their own this week still gets a claim (they were active, or
    // crew pay wouldn't reach them)
    for (const id of crewUsd.keys()) if (!pend.some((y) => y.a && y.a.id === id)) { const a = all.find((z) => z.id === id), st = await status(env, a); pend.push({ a, usd: 0, st, world: st.payTo ? st.payTo.world : "Windia", credits: 0 }); }
  }
  // Leftover dollar balances (owner, Dec 10 2026): what a scanner earned in the dollar weeks and never reached the old
  // $5 minimum with is paid once, in mesos at full dollar value at this payday's rate, on top of the week and outside
  // the weekly most and budget. Only for a balance whose scanner is linked to the account (never matched by name), once
  // per scanner (KV rollusd:<person>), and not for anyone in pay.json rollover.hold (waiting on the owner).
  const ro = await rolloverSettings(env), rollOf = new Map();
  if (ro.on) for (const a of all) {
    for (const bal of c.balances || []) {
      // the balance goes to the one account that holds its scanner (rowHolder), never to two
      const h = rowHolder(bal, all);
      if (bal.owner || bal.direct || !(Number(bal.owed) > 0) || !h || h.id !== a.id || ro.hold.has(String(bal.person).toLowerCase())) continue;
      if (await env.ACCOUNTS.get("rollusd:" + bal.person)) continue;
      const cur = rollOf.get(a.id) || { usd: 0, people: [] }; cur.usd += Number(bal.owed); cur.people.push(bal.person); rollOf.set(a.id, cur);
    }
  }
  for (const id of rollOf.keys()) if (!pend.some((y) => y.a && y.a.id === id)) { const a2 = all.find((z) => z.id === id), st = await status(env, a2); pend.push({ a: a2, usd: 0, st, world: st.payTo ? st.payTo.world : "Windia", credits: 0 }); }
  // the weekly budget (owner, Nov 30 2026): all meso pay together is worth at most the week's budget (the $250 base,
  // higher only when Ko-fi support grows, as credits.py works it out). A bigger week scales everyone by one fraction.
  const budget = Number(week.math && week.math.weekly_budget) > 0 ? Number(week.math.weekly_budget) : MESO.budget;
  // crew pay has its own slice (pay.json crew.slice, $50): over it, only crew pay is scaled; what it doesn't use goes
  // back to scanning pay, so solo scanners are never cut to pay crews
  const crewRaw = [...crewUsd.values()].reduce((a, b) => a + b, 0), slice = Math.min(Number(cs.slice) || 0, budget);
  const fc = crewRaw > slice ? (slice > 0 ? slice / crewRaw : 0) : 1, crewPaid = crewRaw * fc;
  const crewOf = (x) => ((x.a && crewUsd.get(x.a.id)) || 0) * fc;
  const baseTotal = pend.reduce((s, x) => s + x.usd, 0), baseBudget = budget - crewPaid;
  const f = baseTotal > baseBudget ? baseBudget / baseTotal : 1, total = baseTotal + crewPaid;
  for (const x of pend) {
    const rate = rates[x.world].rate;
    if (x.person) {
      const mesos = Math.floor(x.usd * f * rate);
      if (mesos > 0) out.push({ week: week.start, acct: "p:" + String(x.person.person).toLowerCase(), name: x.person.name || x.person.person, world: "Windia", ign: "", credits: x.credits, mesos, rate, scaled: f < 1, status: mesos < MESO.minClaim ? "rolled" : "unowned" });
      continue;
    }
    const carry = Number(await env.ACCOUNTS.get("carry:" + x.a.id)) || 0;
    const ru = rollOf.get(x.a.id), roll = ru ? Math.floor(ru.usd * rate) : 0;
    const crew = Math.floor(crewOf(x) * rate), mesos = Math.floor(x.usd * f * rate) + crew + carry + roll;
    if (mesos <= 0) continue;
    out.push({ week: week.start, acct: x.a.id, name: x.a.name, world: x.world, ign: x.st.payTo ? x.st.payTo.ign : "", credits: x.credits, mesos, crew, rate, roll, rollUsd: ru ? Math.round(ru.usd * 100) / 100 : 0, rollPeople: ru ? ru.people : [], why: rates[x.world].why, scaled: f < 1,
      status: mesos < MESO.minClaim ? "rolled" : x.st.ready ? "open" : "setup" });
  }
  if (opts.dry) return { week: week.start, label: label(week), rates, budget, total: Math.round(total * 100) / 100, scale: f, crewScale: fc, crewOn: !!(cs.on && week.start >= cs.from), crewUsd: Math.round(crewRaw * 100) / 100, crewPaid: Math.round(crewPaid * 100) / 100, watch, rows: out };
  const t = nowS();
  for (const r of out) {
    // the dollar balance is spent whether the mesos land in a claim or carry to next week
    for (const p of r.rollPeople || []) await env.ACCOUNTS.put("rollusd:" + p, JSON.stringify({ usd: r.rollUsd, mesos: r.roll, rate: r.rate, week: r.week, acct: r.acct, t }));
    if (r.roll) await plog(env, "cron", "rollover", r.acct, { week: r.week, usd: r.rollUsd, mesos: r.roll, rate: r.rate, people: r.rollPeople });
    if (r.status === "rolled") { if (!r.acct.startsWith("p:")) await env.ACCOUNTS.put("carry:" + r.acct, String(r.mesos)); continue; }
    if (!r.acct.startsWith("p:")) await env.ACCOUNTS.delete("carry:" + r.acct);
    await env.INBOX_DB.prepare("INSERT OR IGNORE INTO claims (week, acct, world, ign, credits, mesos, rate, status, t_open, crew) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").bind(r.week, r.acct, r.world, r.ign, r.credits, r.mesos, r.rate, r.status, t, r.crew || 0).run();
    if (r.acct.startsWith("p:")) continue;
    const ctx = { label: label(week), mesos: r.mesos, crew: r.crew || 0, ign: r.ign, world: r.world, by: byDate(t) };
    const how = await dm(env, r.acct, r.status === "open" ? CLAIM_TEXT.open(ctx) : CLAIM_TEXT.setup(ctx), r.status === "open" ? claimBtn(r.week) : []);
    await env.INBOX_DB.prepare("UPDATE claims SET dm = ? WHERE week = ? AND acct = ?").bind(how, r.week, r.acct).run();
  }
  for (const w of WORLDS) await env.ACCOUNTS.put("nxlock:" + w, JSON.stringify({ rate: rates[w].rate, week: week.start, why: rates[w].why }));
  await env.ACCOUNTS.put(doneKey, String(t));
  await plog(env, "cron", "payday", "", { week: week.start, n: out.length, rates, budget, total, scale: f, watch });
  // the owner's payday note (Part H of Crew Pay): only once Crew Pay is on, so nothing changes before then
  if (watch) {
    const wr = rates.Windia.rate, prev = new Date(Date.parse(week.start + "T12:00:00Z") - 7 * DAY * 1000).toISOString().slice(0, 10);
    const pc = await env.INBOX_DB.prepare("SELECT SUM(CASE WHEN status IN ('claimed', 'paid') THEN 1 ELSE 0 END) AS got, COUNT(*) AS n FROM claims WHERE week = ? AND status NOT IN ('rolled', 'unowned')").bind(prev).first();
    const paid = out.filter((r) => r.status !== "rolled" && !r.acct.startsWith("p:")), avg = (xs) => xs.length ? xs.reduce((t, r) => t + r.mesos, 0) / xs.length : 0;
    const crewers = paid.filter((r) => r.crew > 0), solos = paid.filter((r) => !(r.crew > 0));
    const lines = [`Payday for ${label(week)}: ${out.filter((r) => r.status !== "rolled").length} claims. Scanning pay used ${Math.round(Math.min(1, baseTotal / Math.max(1e-9, baseBudget)) * 100)}% of its pool${f < 1 ? `, scaled to ${Math.round(f * 100)}%` : ""}.`,
      `Crew pay: ${fmtM(crewPaid * wr)} mesos, ${Math.round(watch.share * 1000) / 10}% of scanning pay, ${Math.round(Math.min(1, crewRaw / Math.max(1e-9, slice)) * 100)}% of the crew pool${fc < 1 ? `, scaled to ${Math.round(fc * 100)}%` : ""}.`,
      `Biggest crew: ${watch.bigName} with ${watch.bigSize}. Biggest crew payout: ${fmtM(watch.topUsd * fc * wr)} to ${watch.topName}. Top 3 earners get ${Math.round(watch.top3 * 100)}% of crew pay.`,
      `Average pay: ${fmtM(avg(solos))} for people with no crew pay (${solos.length}), ${fmtM(avg(crewers))} with crew pay (${crewers.length}).`,
      `New recruits in the last 4 weeks: ${watch.newLinks}, ${watch.newActive} active this week.` + (pc && pc.n ? ` Last week's claims: ${pc.got || 0} of ${pc.n} claimed.` : "")]
      .concat(watch.same.length ? ["Same hours as their recruiter, worth a look: " + watch.same.join(", ") + "."] : [])
      .concat(watch.alerts.map((x) => "Watch: " + x));
    for (const id of String(env.ADMIN_IDS || "").split(",").map((x) => x.trim()).filter(Boolean)) await dm(env, id, lines.join("\n"));
  }
  return { week: week.start, rows: out };
}
// claims waiting on setup open once setup is done; reminders the day before; expiry after 7 days
async function sweep(env) {
  await tables(env);
  const t = nowS(), r = await env.INBOX_DB.prepare("SELECT * FROM claims WHERE status IN ('open', 'setup', 'unowned')").all();
  for (const c of r.results || []) {
    const ctx = { label: c.week, mesos: c.mesos, crew: c.crew || 0, ign: c.ign, world: c.world, by: byDate(c.t_open) };
    if (t - c.t_open > MESO.claimDays * DAY) {
      await env.INBOX_DB.prepare("UPDATE claims SET status = 'expired' WHERE week = ? AND acct = ?").bind(c.week, c.acct).run();
      await plog(env, "cron", "expired", c.acct, { week: c.week, mesos: c.mesos });
      if (!c.acct.startsWith("p:")) await dm(env, c.acct, CLAIM_TEXT.expired(ctx));
      continue;
    }
    if (c.status === "setup") {
      const a = await env.ACCOUNTS.get("acct:" + c.acct, "json"); if (!a) continue;
      const st = await status(env, a);
      if (st.ready) {
        await env.INBOX_DB.prepare("UPDATE claims SET status = 'open', world = ?, ign = ? WHERE week = ? AND acct = ?").bind(st.payTo.world, st.payTo.ign, c.week, c.acct).run();
        await dm(env, c.acct, CLAIM_TEXT.open(Object.assign(ctx, { ign: st.payTo.ign, world: st.payTo.world })), claimBtn(c.week));
      }
    }
    if (c.status === "open" && t - c.t_open > (MESO.claimDays - 1) * DAY && !/remind/.test(c.dm || "")) {
      await dm(env, c.acct, CLAIM_TEXT.remind(ctx), claimBtn(c.week));
      await env.INBOX_DB.prepare("UPDATE claims SET dm = ? WHERE week = ? AND acct = ?").bind((c.dm || "") + ",remind", c.week, c.acct).run();
    }
  }
}
// a recruit's link clearing its hold: tell the recruiter once (only links that pay, never flagged ones)
async function crewSweep(env) {
  const s = await crewSettings(env);
  if (!s.on || etDay(Date.now()) < s.from) return;
  const all = await accts(env), byId = new Map(all.map((a) => [a.id, a])), pairs = await healthPairs(), t = nowS();
  for (const a of all) {
    if (!a.crew || !a.crew.by || a.crew.toldClear || !byId.has(a.crew.by)) continue;
    if (linkState(a, byId.get(a.crew.by), s, pairs, t) !== "ok") continue;
    const up = byId.get(a.crew.by), st = await status(env, up), rate = (await rateNow(env, st.payTo ? st.payTo.world : "Windia")).rate;
    const held = Math.floor((Number(await env.ACCOUNTS.get("crewhold:" + up.id + "|" + a.id)) || 0) * rate);
    a.crew.toldClear = t; await env.ACCOUNTS.put("acct:" + a.id, JSON.stringify(a));
    await dm(env, up.id, CREW_TEXT.cleared({ name: crewName(a), held }));
    await plog(env, "cron", "crew-cleared", a.id, { up: up.id, held });
  }
}
// ---------------------------------------------------------------- the owner's daily scanner report (Dec 2 2026)
// One DM a night to the admins: what the linked scanners produced today and this week, in credits and mesos, and the
// few things worth a look. Linked means a scanner tied to a Discord account; the owner's own rows and the Partner
// (never paid, never ranked) are left out. dailyReport is the whole message from plain data, so a test can read it.
const fmtN = (n) => (Math.round(n * 10) / 10).toLocaleString("en-US");
const dayName = (d, opt) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", Object.assign({ timeZone: "UTC" }, opt || { weekday: "long" }));
export function dailyReport({ c, all, rate, claims, crewUsd, adminIds, now }) {
  const today = etDay(now * 1000), weeks = (c && c.weeks) || [], week = weeks.find((w) => w.current) || null;
  const prev = weeks.filter((w) => !w.current).sort((a, b) => String(b.start).localeCompare(String(a.start)))[0] || null;
  const admins = new Set(adminIds || []), math = (week && week.math) || {}, unlockAt = math.unlock_verified || 500;
  const per100 = Math.round(rate * MESO.usdPer100), hourNow = Math.floor(now / 3600);
  const people = [], used = new Set();
  for (const a of all || []) {
    if (admins.has(String(a.id)) || !(a.watchers || []).length) continue;
    const rows = rowsFor(week, a, all).filter((r) => !r.owner), old = rowsFor(prev, a, all).filter((r) => !r.owner);
    if (!rows.length && !old.length) continue;
    rows.forEach((r) => used.add(r));
    const sum = (k) => rows.reduce((t, r) => t + (Number(r[k]) || 0), 0);
    const wk = sum("credits"), td = rows.reduce((t, r) => t + (Number((r.days || {})[today]) || 0), 0);
    const usd = Math.min(MESO.usdCap, sum("pays")), mesos = Math.floor(usd * rate);
    const days = {}; rows.concat(old).forEach((r) => Object.keys(r.days || {}).forEach((d) => { if (r.days[d] > 0) days[d] = 1; }));
    const last = Object.keys(days).sort().pop() || "";
    const hours = new Set(); rows.forEach((r) => (r.hourset || []).forEach((h) => hours.add(h)));
    const bar = Math.max(0, ...rows.concat(old).map((r) => Number(r.bar != null ? r.bar : r.lifetime_verified) || 0));
    people.push({ id: a.id, name: (rows[0] || old[0]).name, td, wk, usd, mesos, tdMesos: wk > 0 ? Math.round(mesos * td / wk) : 0, sales: sum("verified"), hovers: sum("hovers"), hours: hours.size, hourset: hours,
      last, bar, unlocked: rows.concat(old).some((r) => r.unlocked), flags: [...new Set(rows.flatMap((r) => r.flags || []))], ghost: Math.max(0, ...rows.map((r) => Number(r.ghost) || 0)),
      linkedToday: (a.watchers || []).some((w) => w.at && etDay(w.at * 1000) === today), crew: Math.floor(((crewUsd && crewUsd.get(a.id)) || 0) * rate) });
  }
  people.sort((x, y) => y.td - x.td || y.wk - x.wk);
  const unlinked = ((week && week.rows) || []).filter((r) => !used.has(r) && !r.owner && (r.credits || 0) > 0);
  const T = (k) => people.reduce((t, x) => t + x[k], 0);
  const active = people.filter((x) => x.td > 0).length, budget = (math.weekly_budget || 0) * rate;
  const pad = (v, n, left) => { v = String(v); return left ? v.padEnd(n) : v.padStart(n); };
  const line = (n, a, b, cc, d) => pad(String(n).slice(0, 12), 12, true) + pad(a, 8) + pad(b, 10) + pad(cc, 9) + pad(d, 11);
  let table = line("Scanner", "Today", "Mesos", "Week", "Mesos") + "\n" + people.slice(0, 15).map((x) => line(x.name, fmtN(x.td), fmtN(x.tdMesos), fmtN(x.wk), fmtN(x.mesos))).join("\n");
  if (people.length > 15) table += "\n" + line("and " + (people.length - 15) + " more", "", "", "", "");
  table += "\n" + line("Total", fmtN(T("td")), fmtN(T("tdMesos")), fmtN(T("wk")), fmtN(T("mesos")));
  const work = line("Scanner", "Sales", "Hovers", "Hours", "Per sale") + "\n" + people.filter((x) => x.wk > 0).slice(0, 15).map((x) => line(x.name, fmtN(x.sales), fmtN(x.hovers), fmtN(x.hours), x.sales ? fmtN(Math.round(x.mesos / x.sales)) : "0")).join("\n");
  // worth a look: only lines that have something to say
  const look = [];
  const dAgo = (d) => Math.round((Date.parse(today + "T12:00:00Z") - Date.parse(d + "T12:00:00Z")) / 864e5);
  people.filter((x) => x.last && dAgo(x.last) >= 3).forEach((x) => look.push(`**${x.name}** has not scanned since ${dayName(x.last)} (${dAgo(x.last)} days).`));
  people.filter((x) => x.linkedToday).forEach((x) => look.push(`**${x.name}** linked a scanner today.`));
  people.filter((x) => !x.unlocked && x.bar >= unlockAt - 100 && x.bar < unlockAt).forEach((x) => look.push(`**${x.name}** is ${fmtN(unlockAt - x.bar)} credits from unlocking pay (${fmtN(x.bar)} of ${unlockAt}).`));
  people.filter((x) => x.flags.length || x.ghost >= 0.2).forEach((x) => look.push(`**${x.name}** is flagged: ${x.flags.join(", ") || Math.round(x.ghost * 100) + "% of sales nobody else confirmed"}.`));
  for (const d of sharedRows(week, all)) look.push(`${d.name}'s scanners are linked to ${d.others.length + 1} Discord accounts (${[d.holder].concat(d.others).join(", ")}). Pay and rank go to ${d.holder}, who linked first. Merge or unlink the other on the payout page.`);
  if (unlinked.length) look.push(`${unlinked.length} scanner${unlinked.length === 1 ? "" : "s"} with no linked account earned ${fmtN(unlinked.reduce((t, r) => t + r.credits, 0))} credits this week (${unlinked.slice(0, 4).map((r) => r.name).join(", ")}${unlinked.length > 4 ? "…" : ""}). No pay until they link.`);
  // the hours today no linked scanner was on (Eastern), as stretches
  const dayStart = Math.floor(Date.parse(today + "T00:00:00Z") / 3600e3) + 5, on = new Set();   // Eastern standard time; an hour off in summer changes no decision
  people.forEach((x) => x.hourset.forEach((h) => { if (h >= dayStart && h < dayStart + 24) on.add(h - dayStart); }));
  const upTo = Math.min(24, Math.max(1, hourNow - dayStart + 1)), gaps = []; let g0 = -1;
  for (let h = 0; h <= upTo; h++) { const off = h < upTo && !on.has(h); if (off && g0 < 0) g0 = h; if (!off && g0 >= 0) { gaps.push([g0, h]); g0 = -1; } }
  const hr = (h) => (h % 12 || 12) + (h % 24 < 12 ? " AM" : " PM");
  const cov = `Linked scanners were on ${on.size} of ${upTo} hours today.` + (gaps.length ? " Nobody linked: " + gaps.filter((g) => g[1] - g[0] >= 2).slice(0, 4).map((g) => hr(g[0]) + " to " + hr(g[1])).join(", ") + "." : "");
  // payday: last week's claims, and what this week owes so far
  const cl = claims || [], open = cl.filter((x) => x.status === "open"), claimed = cl.filter((x) => x.status === "claimed"), paid = cl.filter((x) => x.status === "paid");
  const sumM = (v) => fmtN(v.reduce((t, x) => t + (x.mesos || 0), 0));
  const pay = [];
  if (cl.length) pay.push(`Last week (${prev ? label(prev) : cl[0].week}): ${claimed.length} claimed and waiting on you (${sumM(claimed)} mesos), ${paid.length} paid, ${open.length} not claimed yet${open.length ? " (" + sumM(open) + " mesos, " + open.map((x) => x.ign).slice(0, 5).join(", ") + ")" : ""}.`);
  pay.push(`This week so far: ${fmtN(T("mesos"))} mesos owed to ${people.filter((x) => x.mesos > 0).length} scanner${people.filter((x) => x.mesos > 0).length === 1 ? "" : "s"}` + (T("crew") ? `, plus ${fmtN(T("crew"))} crew mesos` : ", no crew pay yet") + ".");
  const sales = T("sales");
  const fields = [
    { name: "Credits today", value: fmtN(T("td")), inline: true }, { name: "Mesos earned today", value: fmtN(T("tdMesos")) + " mesos", inline: true }, { name: "Scanners active", value: active + " of " + people.length, inline: true },
    { name: "Week so far", value: fmtN(T("wk")) + " credits", inline: true }, { name: "Mesos this week", value: fmtN(T("mesos")) + " mesos", inline: true }, { name: "Weekly pool used", value: budget ? (Math.round(T("mesos") / budget * 1000) / 10) + "%" : "n/a", inline: true },
    { name: "Today and the week", value: "```\n" + table.slice(0, 990) + "\n```" },
    { name: "The work behind it, this week", value: "```\n" + work.slice(0, 900) + "\n```" + (sales ? `Paid per sale caught: **${fmtN(Math.round(T("mesos") / sales))} mesos** (${fmtN(sales)} sales).` : "") },
    { name: "Payday", value: pay.join("\n").slice(0, 1000) },
    { name: "Coverage", value: cov.slice(0, 1000) },
  ];
  if (look.length) fields.splice(6, 0, { name: "Worth a look", value: look.slice(0, 8).map((x, k) => (k + 1) + ". " + x).join("\n").slice(0, 1000) });
  return { title: "Scanners today · " + dayName(today, { weekday: "short", month: "short", day: "numeric" }), color: 0x9b6bff,
    description: "Linked scanners only. The Partner and your own scans are left out.", fields,
    footer: { text: `Rate: 1,000 NX : ${fmtN(rate)} mesos · 100 credits pay ${fmtN(per100)} mesos` + (week ? " · Week of " + label(week) : "") },
    _people: people, _today: today };
}
// Sent once a day, in the last 10 minutes before midnight Eastern, the day's numbers being as full as they get.
export async function scannerDaily(env, H, opts = {}) {
  const now = Math.floor(Date.now() / 1000), today = etDay(now * 1000), key = "earn:daily:" + today;
  if (!opts.dry && (await env.ACCOUNTS.get(key))) return null;
  const c = await credits(env); if (!c) return null;
  const all = await accts(env), rate = (await rateNow(env, "Windia")).rate;
  const prev = (c.weeks || []).filter((w) => !w.current).sort((a, b) => String(b.start).localeCompare(String(a.start)))[0];
  const cl = prev ? (await env.INBOX_DB.prepare("SELECT acct, ign, mesos, status FROM claims WHERE week = ?").bind(prev.start).all()).results || [] : [];
  let crewUsd = new Map(); try { const cv = await crewWeek(env); crewUsd = (cv && cv.cr && cv.cr.crew) || new Map(); } catch (e) {}
  const adminIds = String(env.ADMIN_IDS || "").split(",").map((x) => x.trim()).filter(Boolean);
  const emb = dailyReport({ c, all, rate, claims: cl, crewUsd, adminIds, now });
  delete emb._people; delete emb._today;
  for (const f of emb.fields) f.value = await withMeso(env, f.value);
  if (opts.dry) return emb;
  await env.ACCOUNTS.put(key, "sending", { expirationTtl: 3 * DAY });
  const sent = H && H.dmAdmins ? await H.dmAdmins([emb]) : 0;
  await env.ACCOUNTS.put(key, "sent " + sent + " at " + now, { expirationTtl: 3 * DAY });
  return emb;
}
export async function earnCron(env, H) {
  if (!env.INBOX_DB) return;
  await snapRates(env, H).catch(() => {});
  const et = etNow();
  // before payday, so a payday that fails can't keep the reminder or a player's message from going out
  for (const job of [oweRemind, sentNotes]) await job(env).catch((e) => env.ACCOUNTS.put("earn:owed:err", String(e && e.stack || e).slice(0, 500)));
  if (et.wd === "Fri" && (et.h > 8 || (et.h === 8 && et.m >= 30))) await payday(env);
  if (et.m < 5 || et.m >= 30 && et.m < 35) { await sweep(env); await crewSweep(env).catch(() => {}); }   // twice an hour is plenty
  if (et.h === 23 && et.m >= 50) await scannerDaily(env, H).catch((e) => env.ACCOUNTS.put("earn:daily:err", String(e && e.stack || e).slice(0, 500)));
}
async function claim(env, acctId, week, via) {
  await tables(env);
  const c = await env.INBOX_DB.prepare("SELECT * FROM claims WHERE week = ? AND acct = ?").bind(week, acctId).first();
  if (!c) return { error: "Nothing to claim for that week." };
  if (c.status === "claimed" || c.status === "paid") return { ok: true, already: true, c };
  if (c.status !== "open") return { error: c.status === "expired" ? "That week's pay expired." : "Finish setup at maplefm.gg/earn first." };
  await env.INBOX_DB.prepare("UPDATE claims SET status = 'claimed', t_claim = ? WHERE week = ? AND acct = ? AND status = 'open'").bind(nowS(), week, acctId).run();
  await plog(env, acctId, "claimed", acctId, { week, via, mesos: c.mesos });
  return { ok: true, c: Object.assign(c, { status: "claimed" }) };
}
// ---------------------------------------------------------------- claims waiting on the owner (Dec 24 2026)
// Once a day from OWE.hour Eastern the admins get one message with every claim that is claimed and not yet sent, a Paid
// button for each. It stops on its own once nothing is waiting, however the claim was marked. Only a press records a
// payment: the button and the admin page share markPaid, and nothing on a timer calls it.
export const OWE = { hour: 10, max: 9, noteAfter: 600 };   // 9 claims fit in one message (Discord's limit: 40 parts)
const adminList = (env) => String(env.ADMIN_IDS || "").split(",").map((x) => x.trim()).filter((x) => /^\d{15,}$/.test(x));
const changed = (r) => !!(r && r.meta && r.meta.changes === 1);
const claimRow = (env, week, acct) => env.INBOX_DB.prepare("SELECT * FROM claims WHERE week = ? AND acct = ?").bind(week, acct).first();
// Marks a claim paid, once: of two presses at the same moment only one changes the row, and only that one is logged.
// later: the player's "Sent" message waits OWE.noteAfter seconds (sentNotes), so a wrong press can be taken back first.
async function markPaid(env, who, c, later) {
  const r = await env.INBOX_DB.prepare("UPDATE claims SET status = 'paid', t_paid = ?, dm = COALESCE(dm, '') || ? WHERE week = ? AND acct = ? AND " + (later ? "status = 'claimed'" : "status != 'paid'")).bind(nowS(), later ? ",tosend" : "", c.week, c.acct).run();
  if (!changed(r)) return false;
  await plog(env, who, "paid", c.acct, { week: c.week, mesos: c.mesos, ign: c.ign, world: c.world });
  return true;
}
// Takes a wrong press back: the claim waits again, and tomorrow's reminder has it. Says whether the player was already told.
async function unmarkPaid(env, who, c) {
  const r = await env.INBOX_DB.prepare("UPDATE claims SET status = 'claimed', t_paid = NULL WHERE week = ? AND acct = ? AND status = 'paid'").bind(c.week, c.acct).run();
  if (!changed(r)) return { ok: false };
  const now = await claimRow(env, c.week, c.acct), told = !/,(tosend|untold)/.test((now && now.dm) || "");
  await env.INBOX_DB.prepare("UPDATE claims SET dm = REPLACE(REPLACE(REPLACE(COALESCE(dm, ''), ',tosend', ''), ',told', ''), ',untold', '') WHERE week = ? AND acct = ? AND status = 'claimed'").bind(c.week, c.acct).run();
  await plog(env, who, "unpaid", c.acct, { week: c.week, mesos: c.mesos, ign: c.ign, world: c.world, told });
  return { ok: true, told };
}
const etDate = (t) => new Date(t * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });
const daysSince = (t) => Math.round((Date.parse(etDay(Date.now())) - Date.parse(etDay(t * 1000))) / 864e5);
// a claim in the owner's message: who, how much, and what matters next. Its own button sits beside it.
function oweLine(c) {
  const who = `**${c.ign || "No character name"}** \u00b7 ${c.world}`, amt = `**${Number(c.mesos).toLocaleString("en-US")}** mesos`;
  if (c.status === "paid") {
    const dm = String(c.dm || "");
    return `\u2705 ${who}\n${amt}\n` + (/,tosend/.test(dm) ? `Paid. They're told at <t:${c.t_paid + OWE.noteAfter}:t> unless you press Undo.` : /,untold/.test(dm) ? "Paid. Discord wouldn't take the message telling them." : /,told/.test(dm) ? "Paid, and they've been told." : "Paid.");
  }
  if (c.status !== "claimed") return `${who}\n${amt}\nNot waiting on you`;
  const usual = String(c.usual || "").split(",").map((v) => (USUAL.find((u) => u[0] === v) || [])[1]).filter(Boolean).join(", ").toLowerCase(), late = lateBy(c);
  return `${who}\n${amt}${late > 0 ? ` \u00b7 **${days(late)} late**` : `\nClaimed ${etDate(c.t_claim || c.t_open)}`}${usual ? `\nPlays ${usual}` : ""}\n[Open their Discord](https://discord.com/users/${c.acct})`;
}
const days = (n) => `${n} day${n === 1 ? "" : "s"}`;
const lateBy = (c) => (c.t_claim ? daysSince(c.t_claim) - MESO.sendDays : 0);
// the whole message from the claims it is about; more: claims waiting that didn't fit. Discord's newer message layout
// (flag 1 << 15), where a button can sit beside its own line; such a message has no content and no embeds.
export function oweMessage(rows, more, note) {
  const left = rows.filter((c) => c.status === "claimed"), sum = left.reduce((t, c) => t + c.mesos, 0), late = Math.max(0, ...left.map(lateBy));
  const text = (content) => ({ type: 10, content }), body = [];
  body.push(text(left.length ? `### ${left.length} Earn claim${left.length === 1 ? "" : "s"} to pay\n**${sum.toLocaleString("en-US")}** mesos${late > 0 && left.length > 1 ? `, the oldest ${days(late)} late` : ""}` : "### All paid\nNo more reminders until someone claims again."));
  if (note) body.push(text(note));
  for (const c of rows) {
    body.push({ type: 14 });
    const paid = c.status === "paid", id = c.week + ":" + c.acct;
    body.push(paid || c.status === "claimed" ? { type: 9, components: [text(oweLine(c))], accessory: { type: 2, style: paid ? 2 : 3, label: paid ? "Undo" : "Paid", custom_id: (paid ? "fmunpaid:" : "fmpaid:") + id } } : text(oweLine(c)));
  }
  if (left.length) body.push(text(`-# Trade the mesos in game, then press Paid. I'll ask again every day at ${OWE.hour} AM Eastern until you do.` + (more ? `\n-# ${more} more on the [admin page](https://maplefm.gg/admin/).` : "")));
  return { flags: 32768, components: [{ type: 17, accent_color: left.length ? 0x9b6bff : 0x2ecc71, components: body }], allowed_mentions: { parse: [] } };
}
// every part of a message, however deep it sits
const oweParts = (list) => (list || []).flatMap((x) => [x].concat(oweParts(x.components), x.accessory ? [x.accessory] : []));
const oweDress = async (env, m) => { for (const x of oweParts(m.components)) if (x.type === 10) x.content = await withMeso(env, x.content); return m; };
// One reminder a day for each admin. Only Discord's own yes counts as sent; anything else is tried again, 5 minutes
// later at first and then further apart, up to an hour. No answer at all gets one more try: twice beats never here.
async function oweRemind(env) {
  if (!env.DISCORD_BOT_TOKEN || etNow().h < OWE.hour) return;
  const day = etDay(Date.now()), t = nowS(); let rows = null;
  for (const id of adminList(env)) {
    const key = "earn:owed:" + id, was = (await env.ACCOUNTS.get(key, "json")) || {}, st = was.day === day ? was : { day, n: 0 };
    if (st.status === "sent" || (st.status === "unclear" && st.n > 1) || (st.next || 0) > t) continue;
    if (!rows) {
      await tables(env);
      rows = (await env.INBOX_DB.prepare("SELECT * FROM claims WHERE status = 'claimed' ORDER BY t_claim, week, acct").all()).results || [];
    }
    if (!rows.length) return;
    st.n++; st.next = t + Math.min(3600, 300 * 2 ** (st.n - 1)) - 30; st.status = "unclear";   // written first: a run cut short is an unclear one
    await env.ACCOUNTS.put(key, JSON.stringify(st));
    const r = await dmSend(env, id, await oweDress(env, oweMessage(rows.slice(0, OWE.max), Math.max(0, rows.length - OWE.max))), { key: "owed|" + id + "|" + day });
    await env.ACCOUNTS.put(key, JSON.stringify(Object.assign(st, { status: r.status, code: r.code, at: t })));
  }
}
// The player's "Sent" message for a claim marked paid by the button, once the time to undo it has passed
async function sentNotes(env) {
  await tables(env);
  const t = nowS(), r = await env.INBOX_DB.prepare("SELECT * FROM claims WHERE status = 'paid' AND t_paid < ? AND dm LIKE '%,tosend%'").bind(t - OWE.noteAfter).all();
  const mark = (c, a, b) => env.INBOX_DB.prepare("UPDATE claims SET dm = REPLACE(dm, ?, ?) WHERE week = ? AND acct = ? AND status = 'paid' AND dm LIKE ?").bind(a, b, c.week, c.acct, "%" + a + "%").run();
  for (const c of r.results || []) {
    if (!(await env.ACCOUNTS.get("earn:dm_ok")) || t - c.t_paid > DAY) { await mark(c, ",tosend", ",untold"); continue; }
    if (!changed(await mark(c, ",tosend", ",told"))) continue;   // undone, or another run has it
    const s = await dmSend(env, c.acct, { content: await withMeso(env, CLAIM_TEXT.sent({ mesos: c.mesos, ign: c.ign })), allowed_mentions: { parse: [] } }, { key: "sent|" + c.week + "|" + c.acct + "|" + c.t_paid });
    if (s.status === "later") await mark(c, ",told", ",tosend"); else if (s.status !== "sent" && s.status !== "unclear") await mark(c, ",told", ",untold");
  }
}
// a press on Paid or Undo: the presser is checked against ADMIN_IDS, and the message is redrawn from what is saved now
async function owePress(env, uid, kind, week, acct, message) {
  const say = (content) => ({ type: 4, data: { content, flags: 64 } });
  if (!adminList(env).includes(uid)) return say("Only the owner can mark pay as sent.");
  try {
    await tables(env);
    const c = await claimRow(env, week, acct);
    if (!c) return say("That claim isn't there any more. Nothing was changed.");
    let note = "";
    if (kind === "fmpaid") await markPaid(env, uid, c, true);
    else { const u = await unmarkPaid(env, uid, c); if (u.ok) note = `Undone. **${c.ign || "That claim"}** is waiting again.` + (u.told ? " They were already told it was sent, so let them know." : ""); }
    const ids = [], add = (w, a) => { if (w && a && !ids.some((x) => x[0] === w && x[1] === a)) ids.push([w, a]); };
    for (const b of oweParts(message && message.components)) { const [k, w, a] = String(b.custom_id || "").split(":"); if (k === "fmpaid" || k === "fmunpaid") add(w, a); }
    add(week, acct);
    const rows = (await Promise.all(ids.slice(0, OWE.max).map(([w, a]) => claimRow(env, w, a)))).filter(Boolean);
    return { type: 7, data: await oweDress(env, oweMessage(rows, 0, note)) };
  } catch (e) { return say("I couldn't confirm that was saved. Press it again: it never counts twice."); }
}
// the Discord button: only the account the pay belongs to can claim it (the button's user is checked, not the message)
export async function earnInteraction(env, it) {
  const uid = String((it.member && it.member.user && it.member.user.id) || (it.user && it.user.id) || "");
  const [kind, week, acct] = String(it.data.custom_id).split(":");
  if (kind === "fmpaid" || kind === "fmunpaid") return owePress(env, uid, kind, week, acct, it.message);
  if (kind === "fmclaim") {
    const r = await claim(env, uid, week, "discord");
    if (r.error) return { type: 4, data: { content: r.error, flags: 64 } };
    const c = r.c;
    return { type: 7, data: { content: await withMeso(env, CLAIM_TEXT.claimed({ mesos: c.mesos, ign: c.ign, world: c.world })), components: [{ type: 1, components: [{ type: 3, custom_id: "fmusual:" + week, placeholder: "Pick any (optional)", min_values: 0, max_values: USUAL.length, options: USUAL.map(([v, l]) => ({ label: l, value: v })) }] }] } };
  }
  if (kind === "fmusual") {
    const v = (it.data.values || []).filter((x) => USUAL.some((u) => u[0] === x)).join(",");
    await tables(env);
    await env.INBOX_DB.prepare("UPDATE claims SET usual = ? WHERE week = ? AND acct = ?").bind(v, week, uid).run();
    return { type: 7, data: { content: "Got it. Maya sends it in game within " + MESO.sendDays + " days.", components: [] } };
  }
  return { type: 4, data: { content: "Unknown button", flags: 64 } };
}

// ---------------------------------------------------------------- the made-for-you FM Watcher download
// The current FM Watcher zip with config.json carrying a fresh one-time link code: the watcher links itself on its
// first start (its existing link_account), so there's no code to copy. Stored zip entries, CRCs recomputed.
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }
export async function zipWithConfig(zip, edit) {
  const u8 = new Uint8Array(zip), dv = new DataView(zip);
  let eocd = -1; for (let i = u8.length - 22; i >= 0; i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("not a zip");
  const n = dv.getUint16(eocd + 10, true), cdOff = dv.getUint32(eocd + 16, true);
  const dec = new TextDecoder(), enc = new TextEncoder(), parts = [], central = [];
  let p = cdOff, off = 0;
  for (let k = 0; k < n; k++) {
    const nameLen = dv.getUint16(p + 28, true), extraLen = dv.getUint16(p + 30, true), comLen = dv.getUint16(p + 32, true);
    const name = dec.decode(u8.subarray(p + 46, p + 46 + nameLen)), lho = dv.getUint32(p + 42, true);
    const lNameLen = dv.getUint16(lho + 26, true), lExtraLen = dv.getUint16(lho + 28, true), csize = dv.getUint32(p + 20, true);
    let local = u8.slice(lho, lho + 30 + lNameLen + lExtraLen + csize), cent = u8.slice(p, p + 46 + nameLen + extraLen + comLen);
    if (/(^|\/)config\.json$/.test(name)) {
      const method = dv.getUint16(lho + 8, true), body = local.subarray(30 + lNameLen + lExtraLen);
      const old = method === 0 ? body : method === 8 ? new Uint8Array(await new Response(new Blob([body]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer()) : null;
      if (!old) throw new Error("config.json packed in an unknown way");
      const data = enc.encode(edit(dec.decode(old)));
      const nb = enc.encode(name), crc = crc32(data);
      local = new Uint8Array(30 + nb.length + data.length); const lv = new DataView(local.buffer);
      lv.setUint32(0, 0x04034b50, true); lv.setUint16(4, 20, true); lv.setUint16(6, 0, true); lv.setUint16(8, 0, true); lv.setUint32(10, dv.getUint32(lho + 10, true), true);
      lv.setUint32(14, crc, true); lv.setUint32(18, data.length, true); lv.setUint32(22, data.length, true); lv.setUint16(26, nb.length, true); lv.setUint16(28, 0, true);
      local.set(nb, 30); local.set(data, 30 + nb.length);
      const c2 = new Uint8Array(46 + nb.length); const cv = new DataView(c2.buffer); c2.set(cent.subarray(0, 46));
      cv.setUint16(10, 0, true); cv.setUint32(16, crc, true); cv.setUint32(20, data.length, true); cv.setUint32(24, data.length, true); cv.setUint16(28, nb.length, true); cv.setUint16(30, 0, true); cv.setUint16(32, 0, true);
      c2.set(nb, 46); cent = c2;
    }
    new DataView(cent.buffer, cent.byteOffset).setUint32(42, off, true);
    parts.push(local); central.push(cent); off += local.length;
    p += 46 + nameLen + extraLen + comLen;
  }
  const cdLen = central.reduce((s, c) => s + c.length, 0), end = new Uint8Array(22), ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); ev.setUint16(8, n, true); ev.setUint16(10, n, true); ev.setUint32(12, cdLen, true); ev.setUint32(16, off, true);
  const out = new Uint8Array(off + cdLen + 22); let q = 0;
  for (const x of parts.concat(central, [end])) { out.set(x, q); q += x.length; }
  return out;
}

// ---------------------------------------------------------------- crews: who brought whom (Crew Pay, Nov 30 2026)
// Every account has a crew code. Anyone can join anyone's crew at any time, by the invite link (kept through the
// Discord sign-in) or by typing the code. Once joined it's locked: only the admin can move someone. The line is a
// tree: nobody can join a crew they're above. Crew pay itself is worked out from this (built next); for now the
// links are recorded from day one so nobody loses who brought them in.
const CODEA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
export async function crewCode(env, a) {
  if (a.crewCode && await env.ACCOUNTS.get("ref:" + a.crewCode) === a.id) return a.crewCode;
  for (let k = 0; k < 8; k++) {
    const b = new Uint8Array(6); crypto.getRandomValues(b); const c = [...b].map((x) => CODEA[x % CODEA.length]).join("");
    if (await env.ACCOUNTS.get("ref:" + c)) continue;
    await env.ACCOUNTS.put("ref:" + c, a.id); a.crewCode = c; await env.ACCOUNTS.put("acct:" + a.id, JSON.stringify(a)); return c;
  }
  return "";
}
function crewName(a) { return (a.payTo && a.payTo.ign) || a.ign || a.name || "a scanner"; }
export async function crewWho(env, code) {
  const c = String(code || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  const id = c && await env.ACCOUNTS.get("ref:" + c);
  const a = id && await env.ACCOUNTS.get("acct:" + id, "json");
  return a ? { id: a.id, name: crewName(a), code: c } : null;
}
// joins me to the crew behind code; how: "link", "code" or "admin". Admin moves may also clear (code null).
export async function crewJoin(env, me, code, how, H) {
  if (me.crew && me.crew.by && how !== "admin") return { error: "You're already in a crew. Message Maya in the Discord to move." };
  if (H && H.isAdmin && H.isAdmin(me, H.env)) return { error: "The admin account isn't part of crews." };
  const who = code ? await crewWho(env, code) : null;
  if (code && !who) return { error: "That crew code wasn't found." };
  if (who && who.id === me.id) return { error: "That's your own crew code." };
  // no loops: walk up from the crew being joined; if it reaches me, I'm above them
  if (who) {
    let cur = who.id; for (let k = 0; k < 500 && cur; k++) { if (cur === me.id) return { error: "You can't join a crew you're above." }; const up = await env.ACCOUNTS.get("acct:" + cur, "json"); cur = up && up.crew && up.crew.by; }
  }
  const before = me.crew && me.crew.by || null;
  me.crew = who ? { by: who.id, at: nowS(), how } : null;
  await env.ACCOUNTS.put("acct:" + me.id, JSON.stringify(me));
  await tables(env); await plog(env, how === "admin" ? "admin" : me.id, "crew-" + (who ? "join" : "clear"), me.id, { by: who && who.id, before, how });
  if (who && how !== "admin") await dm(env, who.id, CREW_TEXT.joined({ name: crewName(me) })).catch(() => {});
  return { ok: true, crew: who ? { name: who.name } : null };
}

// ---------------------------------------------------------------- Crew Pay: settings, the tree, payday shares
let CS = null, CS_AT = 0;
// pay.json "rollover": {"on": true, "hold": ["person", ...]}
export async function rolloverSettings(env) {
  const r = await fetch((env.SITE || "https://maplefm.gg") + "/data/pay.json", { cf: { cacheTtl: 300 } }).catch(() => null);
  const j = r && r.ok ? await r.json().catch(() => null) : null, o = (j && j.rollover) || {};
  return { on: !!o.on, hold: new Set((o.hold || []).map((x) => String(x).toLowerCase())) };
}
export async function crewSettings(env) {
  if (CS && Date.now() - CS_AT < 300e3) return CS;
  const r = await fetch((env.SITE || "https://maplefm.gg") + "/data/pay.json", { cf: { cacheTtl: 300 } }).catch(() => null);
  const j = r && r.ok ? await r.json().catch(() => null) : null, c = (j && j.crew) || {};
  const map = { on: "on", from: "from", first: "first", active_credits: "activeCredits", hold_days: "holdDays", new_discord_days: "newDiscordDays", count_days: "countDays", slice: "slice", legs: "legs", weekly_most: "weeklyMost", match: "match", budget_share: "budgetShare", depth: "depth" };
  CS = Object.assign({}, CREW_DEFAULTS); for (const [k, v] of Object.entries(map)) if (c[k] !== undefined) CS[v] = c[k];
  CS_AT = Date.now(); return CS;
}
// two scanners the health check saw reading the same shops at the same minutes ("... (1a2b) and pebblo (3c4d) read
// the same 12 shops ..."): a crew link between their accounts is flagged
let HP = null, HP_AT = 0;
async function healthPairs() {
  if (HP && Date.now() - HP_AT < 600e3) return HP;
  const r = await fetch("https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/health.json", { cf: { cacheTtl: 300 } }).catch(() => null);
  const j = r && r.ok ? await r.json().catch(() => null) : null; HP = new Set();
  for (const f of (j && j.flags) || []) { const m = String(f).match(/\(([0-9a-f]{4})\)[^(]*\(([0-9a-f]{4})\)[^.]*read the same/); if (m) { HP.add(m[1] + "|" + m[2]); HP.add(m[2] + "|" + m[1]); } }
  HP_AT = Date.now(); return HP;
}
const tagsOf = (a) => (a.watchers || []).map((w) => String(w.hid).slice(0, 4));
// a link's state: "flagged" (admin flag, a Discord account under newDiscordDays old at joining, or the two accounts'
// scanners seen as one person), "held" (under holdDays old, not cleared), else "ok"
export function linkState(a, up, s, pairs, nowSec) {
  if (!a.crew || !a.crew.by) return "ok";
  if (a.crew.cleared) return "ok";
  if (a.crew.flag) return "flagged";
  if (a.discordCreated && a.crew.at && a.crew.at - a.discordCreated < s.newDiscordDays * DAY) return "flagged";
  if (up && pairs) for (const x of tagsOf(a)) for (const y of tagsOf(up)) if (pairs.has(x + "|" + y)) return "flagged";
  if (a.crew.at && nowSec - a.crew.at < s.holdDays * DAY) return "held";
  return "ok";
}
function linkWhy(a, up, s, pairs, nowSec) {
  const st = linkState(a, up, s, pairs, nowSec);
  if (st === "flagged") return a.crew.flag ? "flagged by Maya" : a.discordCreated && a.crew.at - a.discordCreated < s.newDiscordDays * DAY ? "new Discord account" : "same scanner as their recruiter";
  if (st === "held") return "held until " + new Date((a.crew.at + s.holdDays * DAY) * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/New_York" });
  return "";
}
async function scanDays(env, a, weekRows) {
  const have = new Set((await env.ACCOUNTS.get("crewdays:" + a.id, "json")) || []);
  for (const r of weekRows || []) for (const [d, v] of Object.entries(r.days || {})) if (Number(v) > 0) have.add(d);
  return have;
}
// the crew tree for a week: every account, its base pay (dollar terms, before the pool) and whether it's active,
// set up, counted and how its link stands. Owner (admin) accounts never earn.
async function crewNodes(env, all, week, s, usdOf, isAdminId) {
  const nodes = new Map(), byId = new Map(all.map((a) => [a.id, a])), pairs = await healthPairs(), t = nowS(), info = new Map();
  for (const a of all) {
    const mine = rowsFor(week, a, all), rows = mine.filter((r) => !r.owner), st = await status(env, a);
    const credits = rows.reduce((x, r) => x + (r.credits || 0), 0), days = await scanDays(env, a, rows);
    const hours = new Set(); for (const r of rows) for (const h of r.hourset || []) hours.add(h);
    const up = a.crew && a.crew.by && byId.has(a.crew.by) ? a.crew.by : null;
    const n = { up, usd: usdOf(a.id) || 0, active: st.ready && credits >= s.activeCredits, earns: !isAdminId(a.id) && !mine.some((r) => r.owner), counted: st.ready && days.size >= s.countDays, link: up ? linkState(a, byId.get(up), s, pairs, t) : "ok" };
    nodes.set(a.id, n); info.set(a.id, { a, st, credits, days, hours, why: up ? linkWhy(a, byId.get(up), s, pairs, t) : "" });
  }
  return { nodes, info };
}

// a softer alt check (outside review, Nov 30): a recruit and recruiter scanning in mostly the same hours of the week.
// Friends who play together do this too, so it's shown to the owner to look at, never a flag on its own.
export function sameHours(A, B) {
  if (!A || !B || A.size < 10 || B.size < 10) return 0;
  let n = 0; for (const h of A) if (B.has(h)) n++;
  return n / Math.min(A.size, B.size);
}
// Part H scale watch: what the owner sees each payday instead of caps
export function crewWatch(nodes, info, cr, s) {
  const base = [...nodes.values()].reduce((t, n) => t + (n.usd || 0), 0), crewUsd = [...cr.crew.values()].reduce((t, v) => t + v, 0);
  const kids = new Map(); for (const [id, n] of nodes) if (n.up) { if (!kids.has(n.up)) kids.set(n.up, []); kids.get(n.up).push(id); }
  const size = (id) => levelsBelow(nodes, id).reduce((t, l) => t + l.people, 0);
  let bigId = null, bigSize = 0; for (const id of kids.keys()) { const z = size(id); if (z > bigSize) { bigSize = z; bigId = id; } }
  let topId = null, topUsd = 0; for (const [id, v] of cr.crew) if (v > topUsd) { topUsd = v; topId = id; }
  const nm = (id) => id && info.get(id) ? crewName(info.get(id).a) : "nobody", alerts = [], week = Date.now() / 1000 - 7 * DAY;
  if (base && crewUsd / base > 0.15) alerts.push(`crew pay is ${Math.round(crewUsd / base * 100)}% of scanning pay (mark: 15%)`);
  for (const [id, v] of cr.crew) { const own = nodes.get(id).usd || 0; if (v > 3 * own) alerts.push(`${nm(id)} earned ${own ? Math.round(v / own * 10) / 10 + " times" : "crew pay with no"} their own scanning pay (mark: 3 times)`); }
  for (const [id, ks] of kids) {
    const fresh = ks.filter((k) => { const a = info.get(k).a; return a.crew && a.crew.at > week; }).length;
    if (fresh > 20) alerts.push(`${nm(id)}'s crew grew by ${fresh} this week (mark: 20)`);
    const fl = ks.filter((k) => nodes.get(k).link === "flagged").length;
    if (fl >= 3) alerts.push(`${fl} flagged links in ${nm(id)}'s crew`);
  }
  // first-month numbers (outside review): new recruits who became active, how concentrated crew pay is, and
  // recruits who scan the same hours as their recruiter
  const month = Date.now() / 1000 - 28 * DAY, fresh = [...nodes.entries()].filter(([k, n]) => n.up && info.get(k).a.crew && info.get(k).a.crew.at > month);
  const top3 = [...cr.crew.values()].sort((a, b) => b - a).slice(0, 3).reduce((t, v) => t + v, 0);
  const same = []; for (const [k, n] of nodes) if (n.up && info.get(k) && info.get(n.up)) { const x = sameHours(info.get(k).hours, info.get(n.up).hours); if (x >= 0.8) same.push(`${nm(k)} and ${nm(n.up)} (${Math.round(x * 100)}%)`); }
  return { base, crewUsd, share: base ? crewUsd / base : 0, bigName: nm(bigId), bigSize, topName: nm(topId), topUsd, alerts: alerts.slice(0, 8),
    newLinks: fresh.length, newActive: fresh.filter(([, n]) => n.active).length, top3: crewUsd ? top3 / crewUsd : 0, same: same.slice(0, 8) };
}
// the crew tree for the week now running, worked out the way payday will (before the weekly pool): for the Crew
// tab, /crew and the owner's crew page. Cached a minute.
let CV = null, CV_AT = 0;
export async function crewWeek(env) {
  if (CV && Date.now() - CV_AT < 60e3) return CV;
  const s = await crewSettings(env), c = await credits(env), all = await accts(env);
  const week = c && (c.weeks || []).find((w) => w.current) || null;
  const admins = new Set(String(env.ADMIN_IDS || "").split(",").map((x) => x.trim()).filter(Boolean));
  const usd = new Map();
  for (const a of all) { const rows = rowsFor(week, a, all).filter((r) => !r.owner); usd.set(a.id, Math.min(MESO.usdCap, rows.reduce((t, r) => t + (Number(r.pays) || 0), 0))); }
  const { nodes, info } = await crewNodes(env, all, week, s, (id) => usd.get(id) || 0, (id) => admins.has(id));
  const cr = crewShares(nodes, s);
  CV = { s, week: week && week.start, nodes, info, cr, byId: new Map(all.map((a) => [a.id, a])) }; CV_AT = Date.now();
  return CV;
}
// one person's crew, for the Crew tab and /crew: their direct recruits by name, deeper levels as counts only
export async function crewFor(env, me) {
  const v = await crewWeek(env), n = v.nodes.get(me.id);
  const st = await status(env, me), rate = (await rateNow(env, st.payTo ? st.payTo.world : "Windia")).rate;
  const kids = [...v.nodes.entries()].filter(([, x]) => x.up === me.id).map(([id]) => id);
  const recruits = kids.map((id) => { const x = v.nodes.get(id), i = v.info.get(id);
    const state = x.link === "flagged" ? "check" : x.link === "held" ? "held" : !i.st.ready ? "setup" : !x.counted ? "new" : x.active ? "active" : "quiet";
    return { name: crewName(i.a), state, why: i.why, credits: Math.round(i.credits), days: i.days.size, joined: i.a.crew && i.a.crew.at };
  }).sort((a, b) => b.credits - a.credits || String(a.name).localeCompare(String(b.name)));
  const heldUsd = [...v.cr.held.entries()].filter(([k]) => k.startsWith(me.id + "|")).reduce((t, [, x]) => t + x, 0);
  let bucket = 0; const hk = await env.ACCOUNTS.list({ prefix: "crewhold:" + me.id + "|" }); for (const k of hk.keys) bucket += Number(await env.ACCOUNTS.get(k.name)) || 0;
  const legs = v.cr.legs.get(me.id) || 0, depth = v.cr.depth.get(me.id) || 0;
  return {
    on: !!(v.s.on && v.week && v.week >= v.s.from), from: v.s.from, startsLabel: new Date(v.s.from + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }), code: await crewCode(env, me), week: v.week,
    settings: { first: v.s.first, activeCredits: v.s.activeCredits, holdDays: v.s.holdDays, countDays: v.s.countDays, levels: v.s.depth == null ? null : v.s.depth, legs: v.s.legs !== false },
    me: { active: !!(n && n.active), counted: !!(n && n.counted), credits: Math.round(v.info.get(me.id) ? v.info.get(me.id).credits : 0) },
    mesos: Math.floor((v.cr.crew.get(me.id) || 0) * rate), heldMesos: Math.floor((heldUsd + bucket) * rate),
    legs, depth: depth === Infinity ? "all" : depth, nextUnlock: legs >= 4 ? null : legs + 1,
    levels: levelsBelow(v.nodes, me.id).slice(0, v.s.depth == null ? 12 : v.s.depth), recruits,
  };
}

// /crew in Discord: your link and this week's crew, shown only to you
export const CREW_TEXT = {
  // the owner OK'd both, Nov 30
  joined: (c) => `New recruit: ${c.name} joined your crew. Once they've scanned on 3 separate days, their scans count toward your crew pay.`,
  cleared: (c) => `Link cleared: ${c.name} has been in your crew 14 days, so their scans now count toward your crew pay.` + (c.held > 0 ? ` The ${fmtM(c.held)} mesos held since they joined goes into Friday's claim.` : ""),
  none: () => "Crew Pay is for people who scan for Club FM. Set up at <https://maplefm.gg/earn> and your crew link shows here.",
  mine: (c) => `**Your crew link:** <https://maplefm.gg/earn?r=${c.code}>\n` + (c.on
    ? `Crew pay this week so far: **${fmtM(c.mesos)} mesos**${c.heldMesos > 0 ? ` (plus ${fmtM(c.heldMesos)} mesos waiting on new links)` : ""}\nActive recruits this week: **${c.legs}** · Levels unlocked: **${c.depth}**`
    : `Crew Pay starts ${c.startsLabel || "soon"}. Everyone who joins your crew now stays in it, and counts from the first Crew Pay week.`)
    + `\nMore at <https://maplefm.gg/earn#crew>`,
};
export async function crewCommand(env, it) {
  const uid = String((it.member && it.member.user && it.member.user.id) || (it.user && it.user.id) || "");
  const a = uid && await env.ACCOUNTS.get("acct:" + uid, "json");
  const st = a && await status(env, a);
  const content = await withMeso(env, a && st.scanned ? CREW_TEXT.mine(await crewFor(env, a)) : CREW_TEXT.none());
  return { type: 4, data: { content, flags: 64, allowed_mentions: { parse: [] } } };
}

// ---------------------------------------------------------------- routes
export async function earnRoute(req, env, url, H) {
  const p = url.pathname, me = await H.whoami(req, env);
  const J = H.json;
  // public: what 100 credits pays today, per world (in mesos; no dollar figure)
  if (p === "/earn/rate") {
    const out = {}; for (const w of WORLDS) { const r = await rateNow(env, w); out[w] = Object.assign(perRate(r.rate), { note: r.why || "" }); }
    return J(out, 200, { "Cache-Control": "public, max-age=600" });
  }
  // the tags of set-up scanners, for credits.py (only they earn from MESO.earnersFrom). credits.py reads only the keys,
  // so each value is just true: the payout character is individual payout information and never leaves the Worker
  // (Dec 21 2026; before, this public route paired each tag with its payout character's name)
  if (p === "/public/earners") {
    const tags = {};
    for (const a of await accts(env)) { const st = await status(env, a); if (!st.ready) continue; for (const w of a.watchers || []) tags[String(w.hid).slice(0, 4)] = true; }
    return J({ from: MESO.earnersFrom, tags }, 200, { "Cache-Control": "public, max-age=300" });
  }
  if (p === "/earn/crew/who") { const w = await crewWho(env, url.searchParams.get("code")); return J(w ? { name: w.name, code: w.code } : { error: "not found" }, w ? 200 : 404); }
  if (p.startsWith("/admin/payouts") || p === "/admin/overview") return admin(req, env, url, me, H);
  if (!me) return J({ signedIn: false }, 200);
  if (p === "/earn/status") {
    const st = await status(env, me);
    const rate = await rateNow(env, st.payTo ? st.payTo.world : "Windia");
    const c = await credits(env), out = { signedIn: true, name: me.name, avatar: me.avatar, steps: st.steps, ready: st.ready, scanned: st.scanned, pending: st.pending, chars: st.chars, payTo: st.payTo, rate: perRate(rate.rate), rateNote: rate.why };
    if (st.scanned && c) {
      const cur = (c.weeks || []).find((w) => w.current), rows = rowsFor(cur, me);
      const cr = rows.reduce((s, r) => s + (r.credits || 0), 0), usd = Math.min(MESO.usdCap, rows.reduce((s, r) => s + (Number(r.pays) || 0), 0));
      out.week = { start: cur && cur.start, credits: Math.round(cr), mesos: Math.round(usd * rate.rate), hovers: rows.reduce((s, r) => s + (r.hovers || 0), 0), sales: rows.reduce((s, r) => s + (r.verified || 0) + (r.self || 0), 0) };
      // how full this week's pool is so far (a share, never a dollar figure), worked out the way Friday will
      const budget = Number(cur && cur.math && cur.math.weekly_budget) > 0 ? Number(cur.math.weekly_budget) : MESO.budget;
      const base = ((cur && cur.rows) || []).filter((r) => !r.owner).reduce((t, r) => t + Math.min(MESO.usdCap, Number(r.pays) || 0), 0);
      let crewPaid = 0; const cs = await crewSettings(env);
      if (cs.on && cur && cur.start >= cs.from) { const v = await crewWeek(env); crewPaid = Math.min(Number(cs.slice) || 0, [...v.cr.crew.values()].reduce((a, b) => a + b, 0)); }
      out.pool = { used: Math.round(Math.min(1, (base + crewPaid) / budget) * 100), scale: base > budget - crewPaid ? Math.round((budget - crewPaid) / base * 100) : 100 };
      // the ranking, only for people who scan: names and this week's mesos so far
      out.board = ((cur && cur.rows) || []).filter((r) => !r.owner && r.credits > 0).sort((a, b) => b.credits - a.credits).slice(0, 25)
        .map((r) => ({ name: r.name, mesos: Math.round(Math.min(MESO.usdCap, Number(r.pays) || 0) * rate.rate), credits: Math.round(r.credits), sales: (r.verified || 0) + (r.self || 0), hovers: r.hovers || 0, me: rows.includes(r) }));
    }
    await tables(env);
    const cl = await env.INBOX_DB.prepare("SELECT week, world, ign, mesos, status, t_open, t_claim, t_paid FROM claims WHERE acct = ? ORDER BY week DESC LIMIT 6").bind(me.id).all();
    out.claims = (cl.results || []).map((x) => Object.assign(x, { by: byDate(x.t_open) }));
    out.crew = st.scanned ? await crewFor(env, me) : { code: await crewCode(env, me) };
    out.crew.in = null;
    if (me.crew && me.crew.by) { const up = await env.ACCOUNTS.get("acct:" + me.crew.by, "json"); out.crew.in = { name: up ? crewName(up) : "a scanner", at: me.crew.at }; }
    return J(out);
  }
  if (p === "/earn/character" && req.method === "POST") {
    const b = await req.json().catch(() => ({}));
    const ign = String(b.ign || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 13), world = WORLDS.includes(b.world) ? b.world : "";
    const st = await status(env, me);
    const cand = st.pending.find((x) => x.ign.toLowerCase() === ign.toLowerCase());
    if (b.mine === false) { me.notMine = Array.from(new Set((me.notMine || []).concat(ign.toLowerCase()))).slice(-20); await env.ACCOUNTS.put("acct:" + me.id, JSON.stringify(me)); return J({ ok: true }); }
    if (!cand) return J({ error: "Your scanner hasn't read that name yet. Play on that character with your scanner running." }, 400);
    if (!world) return J({ error: "Pick the world." }, 400);
    const found = await inGame(ign);
    if (found === false) return J({ error: `We couldn't find ${ign} in the game's character list. If you just made it, try again tomorrow.` }, 400);
    const key = "char:" + world + ":" + ign.toLowerCase(), owner = await env.ACCOUNTS.get(key);
    if (owner && owner !== me.id) { await plog(env, me.id, "char-taken", me.id, { ign, world, owner }); return J({ error: `${ign} on ${world} is already set up on another account. If it's yours, message Maya in the Discord.` }, 409); }
    await env.ACCOUNTS.put(key, me.id);
    me.chars = (me.chars || []).filter((c) => !(c.ign.toLowerCase() === ign.toLowerCase() && c.world === world)).concat([{ ign: cand.ign, world, at: nowS(), how: "screen", lookup: found }]);
    const first = !me.payTo; if (first) me.payTo = { ign: cand.ign, world };
    me.ign = me.payTo.ign;                                   // the name the site shows and credits.py pays under
    await env.ACCOUNTS.put("acct:" + me.id, JSON.stringify(me));
    await plog(env, me.id, "char-confirmed", me.id, { ign: cand.ign, world, lookup: found });
    const st2 = await status(env, me);
    if (st2.ready && !me.welcomed) { const r = await rateNow(env, world); await dm(env, me.id, CLAIM_TEXT.welcome({ per100: perRate(r.rate).per100 })); me.welcomed = nowS(); await env.ACCOUNTS.put("acct:" + me.id, JSON.stringify(me)); }
    return J({ ok: true, status: st2 });
  }
  if (p === "/earn/crew/join" && req.method === "POST") {
    const b = await req.json().catch(() => ({}));
    const r = await crewJoin(env, me, b.code, "code", Object.assign({ env }, H));
    return J(r, r.error ? 400 : 200);
  }
  if (p === "/earn/payto" && req.method === "POST") {
    const b = await req.json().catch(() => ({}));
    const c = (me.chars || []).find((x) => x.ign.toLowerCase() === String(b.ign || "").toLowerCase() && x.world === b.world);
    if (!c) return J({ error: "Set up that character first." }, 400);
    me.payTo = { ign: c.ign, world: c.world }; me.ign = c.ign;
    await env.ACCOUNTS.put("acct:" + me.id, JSON.stringify(me));
    await plog(env, me.id, "payto", me.id, me.payTo);
    return J({ ok: true });
  }
  if (p === "/earn/claim" && req.method === "POST") {
    const b = await req.json().catch(() => ({}));
    const r = await claim(env, me.id, String(b.week || ""), "site");
    if (r.error) return J({ error: r.error }, 400);
    if (b.usual) await env.INBOX_DB.prepare("UPDATE claims SET usual = ? WHERE week = ? AND acct = ?").bind(String(b.usual).slice(0, 80), b.week, me.id).run();
    return J({ ok: true });
  }
  if (p === "/earn/download") {
    const code = await H.newCode(env, me.id, me.code);
    me.code = code; await env.ACCOUNTS.put("acct:" + me.id, JSON.stringify(me));
    const z = await fetch((env.SITE || "https://maplefm.gg") + "/download/FMWatcher.zip", { cf: { cacheTtl: 300 } });
    if (!z.ok) return J({ error: "download unavailable" }, 502);
    const out = await zipWithConfig(await z.arrayBuffer(), (txt) => { let c = {}; try { c = JSON.parse(txt); } catch (e) {} c.link_code = code; return JSON.stringify(c, null, 2); });
    await plog(env, me.id, "download", me.id, {});
    return new Response(out, { headers: { "Content-Type": "application/zip", "Content-Disposition": 'attachment; filename="FMWatcher.zip"', "Cache-Control": "no-store" } });
  }
  return null;
}

// ---------------------------------------------------------------- the owner's pay list
// what a pay log row says, as a sentence
function logLine(r, names) {
  let d = {}; try { d = JSON.parse(r.detail || "{}"); } catch (e) {}
  const who = names[r.acct] || (r.acct || "").replace(/^p:/, "") || "someone", m = (n) => fmtM(n || 0) + " mesos";
  const T = {
    payday: () => `Payday ran for the week of ${d.week}: ${d.n || 0} ${d.n === 1 ? "person" : "people"} with pay`,
    rollover: () => `${who}: leftover $${d.usd} from before the meso switch added as ${m(d.mesos)}`,
    claimed: () => `${who} claimed ${m(d.mesos)}${d.ign ? " for " + d.ign : ""}`,
    paid: () => `You marked ${m(d.mesos)} to ${d.ign || who} as sent`,
    unpaid: () => `You took back "sent" for ${m(d.mesos)} to ${d.ign || who}: it's waiting again`,
    expired: () => `${who}'s claim for the week of ${d.week || ""} ran out unclaimed`,
    assigned: () => `You gave a held week (${d.week}) to ${who}`,
    "char-admin": () => `You confirmed ${d.ign} on ${d.world} for ${who} by hand`,
    "char-confirmed": () => `${who} confirmed the character ${d.ign || ""}${d.world ? " on " + d.world : ""}`,
    "char-taken": () => `${who} tried to confirm ${d.ign || "a character"}, which is on another account`,
    payto: () => `${who} set pay to go to ${d.ign || ""}${d.world ? " on " + d.world : ""}`,
    download: () => `${who} downloaded the scanner`,
    "crew-cleared": () => `${who}'s crew link was cleared`, "crew-move": () => `You moved ${who} to another crew`, "crew-remove": () => `You removed ${who} from a crew`,
    "meso-emoji": () => "The meso icon for bot messages was set",
  };
  const f = T[r.what] || (String(r.what).startsWith("crew-") ? () => `${who}: crew ${String(r.what).slice(5) || "change"}` : () => `${who}: ${r.what}`);
  let text; try { text = f(); } catch (e) { text = `${who}: ${r.what}`; }
  return { t: r.t, text, by: r.who === "cron" ? "the server" : "" };
}
function nextPaydayS() {
  // the next Friday 8:30 AM Eastern, as seconds
  for (let k = 0; k < 8; k++) {
    const day = etDay(Date.now() + k * 864e5), d = new Date(day + "T12:00:00Z");
    if (d.getUTCDay() !== 5) continue;
    for (const off of [5, 4]) { const t = Date.parse(day + "T" + String(8 + off).padStart(2, "0") + ":30:00Z"); if (new Date(t).toLocaleTimeString("en-US", { timeZone: "America/New_York", hour: "2-digit", minute: "2-digit", hour12: false }) === "08:30" && t > Date.now()) return Math.floor(t / 1000); }
  }
  return 0;
}
export async function adminOverview(env) {
  await tables(env);
  const all = await accts(env), c = await credits(env), weeks = (c && c.weeks) || [];
  const week = weeks.find((w) => w.current) || null, closed = weeks.find((w) => !w.current && w.start >= MESO.from) || null;
  const names = {}; for (const a of all) names[a.id] = a.name || "";
  const admins = new Set(String(env.ADMIN_IDS || "").split(",").map((x) => x.trim()).filter(Boolean));
  // claims: to send, waiting, held, and the last two weeks of sent ones
  const cr = await env.INBOX_DB.prepare("SELECT * FROM claims WHERE status IN ('claimed', 'open', 'setup', 'unowned') OR (status = 'paid' AND t_paid > ?) ORDER BY CASE status WHEN 'claimed' THEN 0 WHEN 'open' THEN 1 WHEN 'setup' THEN 2 WHEN 'unowned' THEN 3 ELSE 4 END, t_open DESC").bind(nowS() - 14 * DAY).all();
  const claims = (cr.results || []).map((x) => ({ week: x.week, acct: x.acct, who: names[x.acct] || x.acct.replace(/^p:/, ""), ign: x.ign || "", world: x.world, mesos: x.mesos, crew: x.crew || 0, status: x.status, usual: x.usual || "", claimBy: x.status === "open" || x.status === "setup" ? byDate(x.t_open) : "", paidAt: x.t_paid || 0, claimedAt: x.t_claim || 0 }));
  // what the next payday would pay right now
  let preview = { rows: [], note: "" };
  try {
    const d = await payday(env, { dry: true });
    if (d.error) preview.note = d.error === "no closed meso week yet" ? "No finished week to pay yet." : d.error;
    else if (d.done) preview.note = "Payday already ran for the week of " + d.week + ".";
    else preview = { week: d.week, label: d.label, total: d.total, scaled: d.scale < 1, note: "", rows: d.rows.map((r) => ({ who: r.name, ign: r.ign || "", world: r.world, mesos: r.mesos, credits: r.credits, leftoverUsd: r.rollUsd || 0, leftoverMesos: r.roll || 0, crew: r.crew || 0, status: r.status, noAccount: r.acct.startsWith("p:") })) };
  } catch (e) { preview.note = "Could not work out the preview: " + String(e && e.message || e).slice(0, 120); }
  if (closed && await env.ACCOUNTS.get("earn:payday:" + closed.start)) preview = { rows: [], note: "The week of " + label(closed) + " is already paid out. The next payday pays the week in progress." };
  // scanners: every account with a scanner linked, how far setup got, and this week's credits
  const scanners = [];
  for (const a of all) {
    if (!(a.watchers || []).length) continue;
    const st = await status(env, a), rows = rowsFor(week, a, all).filter((r) => !r.owner), days = {};
    rows.forEach((r) => Object.keys(r.days || {}).forEach((d) => { if (r.days[d] > 0) days[d] = 1; }));
    scanners.push({ acct: a.id, who: a.name || "", username: a.username || "", owner: admins.has(String(a.id)), ign: st.payTo ? st.payTo.ign : "", world: st.payTo ? st.payTo.world : "", typed: !st.payTo && a.ign ? a.ign : "",
      inDiscord: st.steps.discord, scanner: st.steps.scanner, character: st.steps.character, ready: st.ready, offered: (st.pending || []).map((x) => x.ign), installs: a.watchers.length, linkedAt: Math.max(...a.watchers.map((w) => Number(w.at) || 0)),
      credits: Math.round(rows.reduce((t, r) => t + (r.credits || 0), 0) * 10) / 10, lastDay: Object.keys(days).sort().pop() || "" });
  }
  scanners.sort((x, y) => (y.ready - x.ready) || (y.credits - x.credits) || (y.linkedAt - x.linkedAt));
  const unlinked = ((week && week.rows) || []).filter((r) => !r.owner && (r.credits || 0) > 0 && !all.some((a) => rowsFor(week, a, all).includes(r))).map((r) => ({ who: r.name, credits: r.credits }));
  const rates = {}; for (const w of WORLDS) { const r = await rateNow(env, w); rates[w] = { rate: r.rate, why: r.why || "", per100: perRate(r.rate).per100 }; }
  const lg = await env.INBOX_DB.prepare("SELECT * FROM paylog WHERE what != 'download' ORDER BY t DESC LIMIT 40").all();
  const log = (lg.results || []).map((r) => logLine(r, names));
  const dmOk = !!(await env.ACCOUNTS.get("earn:dm_ok"));
  // what needs the owner, most pressing first
  const needs = [], send = claims.filter((x) => x.status === "claimed"), held = claims.filter((x) => x.status === "unowned");
  if (send.length) needs.push({ tab: "pay", text: `${send.length} claim${send.length === 1 ? "" : "s"} to send in game, ${fmtM(send.reduce((t, x) => t + x.mesos, 0))} mesos` });
  if (held.length) needs.push({ tab: "pay", text: `${held.length} week${held.length === 1 ? "" : "s"} of pay with no account to send to` });
  for (const d of sharedRows(week, all)) needs.push({ tab: "scanners", text: `${d.name}'s scanners are linked to ${d.others.length + 1} Discord accounts (${[d.holder].concat(d.others).join(", ")}). Pay goes to ${d.holder}.` });
  const stuck = scanners.filter((x) => !x.owner && !x.ready && (x.credits > 0 || preview.rows.some((r) => r.who === x.who && r.status !== "rolled")));
  if (stuck.length) needs.push({ tab: "scanners", text: `${stuck.length} active scanner${stuck.length === 1 ? " hasn't" : "s haven't"} finished setup, so their scans earn nothing yet: ${stuck.slice(0, 5).map((x) => x.who).join(", ")}` });
  if (unlinked.length) needs.push({ tab: "scanners", text: `${unlinked.length} scanner${unlinked.length === 1 ? "" : "s"} with no Discord account scanned this week: ${unlinked.slice(0, 5).map((x) => x.who).join(", ")}` });
  if (!dmOk) needs.push({ tab: "pay", text: "Bot messages about pay are off until you approve their wording" });
  return { at: nowS(), nextPayday: nextPaydayS(), week: week ? { start: week.start, end: week.end, credits: Math.round(((week.math && week.math.total_credits) || 0) * 10) / 10 } : null,
    claims, preview, scanners, unlinked, rates, log, dmOk, needs,
    counts: { accounts: all.length, linked: scanners.length, ready: scanners.filter((x) => x.ready && !x.owner).length, toSend: send.length, toSendMesos: send.reduce((t, x) => t + x.mesos, 0) } };
}

async function admin(req, env, url, me, H) {
  const J = H.json;
  if (!H.isAdmin(me, env)) return J({ error: "admin only" }, 403);
  await tables(env);
  const p = url.pathname, b = req.method === "POST" ? await req.json().catch(() => ({})) : {};
  if (p === "/admin/payouts" && req.method === "GET") {
    const r = await env.INBOX_DB.prepare("SELECT c.*, 0 AS x FROM claims c WHERE status IN ('claimed', 'open', 'setup', 'unowned') OR (status = 'paid' AND t_paid > ?) ORDER BY CASE status WHEN 'claimed' THEN 0 WHEN 'open' THEN 1 WHEN 'setup' THEN 2 WHEN 'unowned' THEN 3 ELSE 4 END, world, t_claim").bind(nowS() - 14 * DAY).all();
    const rows = r.results || [];
    const names = {};
    for (const c of rows) if (!c.acct.startsWith("p:") && !names[c.acct]) { const a = await env.ACCOUNTS.get("acct:" + c.acct, "json"); names[c.acct] = a ? a.name : ""; }
    const tot = {}; for (const c of rows) { const t = tot[c.world] || (tot[c.world] = { toPay: 0, left: 0, paid: 0, n: 0, done: 0 }); if (c.status === "claimed") { t.left += c.mesos; t.n++; } if (c.status === "paid") { t.paid += c.mesos; t.done++; t.n++; } }
    const rates = {}; for (const w of WORLDS) rates[w] = Object.assign(await rateNow(env, w), { locked: await env.ACCOUNTS.get("nxlock:" + w, "json") });
    return J({ rows: rows.map((c) => Object.assign(c, { discord: names[c.acct] || "", by: byDate(c.t_open) })), totals: tot, rates, dmOk: !!(await env.ACCOUNTS.get("earn:dm_ok")), texts: Object.fromEntries(Object.entries(CLAIM_TEXT).map(([k, f]) => [k, f({ label: "Nov 30 to Dec 6", mesos: 795000, ign: "Zikk", world: "Windia", by: "Thursday, Dec 17", per100: 7955 })])) });
  }
  if (p === "/admin/payouts/paid" && req.method === "POST") {
    const c = await env.INBOX_DB.prepare("SELECT * FROM claims WHERE week = ? AND acct = ?").bind(String(b.week || ""), String(b.acct || "")).first();
    if (!c) return J({ error: "no such claim" }, 404);
    if (c.status === "paid") return J({ ok: true, already: true });
    if (!(await markPaid(env, me.id, c))) return J({ ok: true, already: true });
    if (!c.acct.startsWith("p:")) await dm(env, c.acct, CLAIM_TEXT.sent({ mesos: c.mesos, ign: c.ign }));
    return J({ ok: true });
  }
  if (p === "/admin/payouts/assign" && req.method === "POST") {
    // a held week from someone with no account: the owner gives it to the account it belongs to
    const c = await env.INBOX_DB.prepare("SELECT * FROM claims WHERE week = ? AND acct = ? AND status = 'unowned'").bind(String(b.week || ""), String(b.acct || "")).first();
    const a = await env.ACCOUNTS.get("acct:" + String(b.to || ""), "json");
    if (!c || !a) return J({ error: "claim or account not found" }, 404);
    const st = await status(env, a);
    await env.INBOX_DB.prepare("UPDATE claims SET acct = ?, status = ?, world = ?, ign = ?, note = ? WHERE week = ? AND acct = ?").bind(a.id, st.ready ? "open" : "setup", st.payTo ? st.payTo.world : c.world, st.payTo ? st.payTo.ign : "", "assigned from " + c.acct, c.week, c.acct).run();
    await plog(env, me.id, "assigned", a.id, { from: c.acct, week: c.week });
    return J({ ok: true });
  }
  if (p === "/admin/payouts/confirm" && req.method === "POST") {
    // the owner confirms a character by hand (he saw them in game), with a note. With payto the character also becomes
    // the one pay goes to; with drop, a character set up by mistake (a name the scanner misread) leaves the account and
    // is freed for whoever really plays it, and the misread is never offered to the player again. Claims not paid yet
    // follow the pay-to character, so a claim that opened before the correction never goes out under the old name.
    const a = await env.ACCOUNTS.get("acct:" + String(b.to || ""), "json"), ign = String(b.ign || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 13), world = WORLDS.includes(b.world) ? b.world : "";
    if (!a || !ign || !world) return J({ error: "account, name and world needed" }, 400);
    const same = (c, x) => c && x && String(c.ign || "").toLowerCase() === String(x.ign || "").toLowerCase() && c.world === x.world;
    const drop = b.drop ? { ign: String(b.drop.ign || "").replace(/[^A-Za-z0-9]/g, "").slice(0, 13), world: WORLDS.includes(b.drop.world) ? b.drop.world : "" } : null;
    // pressed again after a save whose claim update failed: the wrong one is already gone, so carry on without it
    const again = drop && drop.ign && drop.world && !(a.chars || []).some((c) => same(c, drop)) && same(a.payTo, { ign, world }) && (a.chars || []).some((c) => same(c, { ign, world }));
    if (drop && !again && (!drop.ign || !drop.world || !(a.chars || []).some((c) => same(c, drop)))) return J({ error: "the character to remove isn't on this account" }, 400);
    if (drop && same(drop, { ign, world })) return J({ error: "that's the same character" }, 400);
    const key = "char:" + world + ":" + ign.toLowerCase(), owner = await env.ACCOUNTS.get(key);
    if (owner && owner !== a.id) return J({ error: "that character is on another account" }, 409);
    await env.ACCOUNTS.put(key, a.id);
    a.chars = (a.chars || []).filter((c) => !same(c, { ign, world })).concat([{ ign, world, at: nowS(), how: "admin", note: String(b.note || "").slice(0, 120) }]);
    if (drop && !again) {
      a.chars = a.chars.filter((c) => !same(c, drop));
      const dk = "char:" + drop.world + ":" + drop.ign.toLowerCase();
      if ((await env.ACCOUNTS.get(dk)) === a.id) await env.ACCOUNTS.delete(dk);
      a.notMine = Array.from(new Set((a.notMine || []).concat(drop.ign.toLowerCase()))).slice(-20);
    }
    if (!a.payTo || b.payto === true || (drop && !again && same(a.payTo, drop))) a.payTo = { ign, world };
    a.ign = a.payTo.ign;
    await env.ACCOUNTS.put("acct:" + a.id, JSON.stringify(a));
    const r = await env.INBOX_DB.prepare("UPDATE claims SET world = ?, ign = ? WHERE acct = ? AND status IN ('setup', 'open', 'claimed') AND (ign != ? OR world != ?)").bind(a.payTo.world, a.payTo.ign, a.id, a.payTo.ign, a.payTo.world).run();
    const moved = Number((r && r.meta && r.meta.changes) || 0);
    await plog(env, me.id, "char-admin", a.id, { ign, world, note: b.note, payTo: a.payTo, drop: drop && !again ? drop : undefined, claims: moved });
    return J({ ok: true, payTo: a.payTo, claims: moved });
  }
  if (p === "/admin/payouts/crew" && req.method === "POST") {
    // move someone to another crew, or out of one (code null): the only way a locked crew changes
    const a = await env.ACCOUNTS.get("acct:" + String(b.acct || ""), "json");
    if (!a) return J({ error: "account not found" }, 404);
    const r = await crewJoin(env, a, b.code || null, "admin");
    if (!r.error) await plog(env, me.id, "crew-move", a.id, { to: b.code || null, note: String(b.note || "").slice(0, 120) });
    return J(r, r.error ? 400 : 200);
  }
  if (p === "/admin/payouts/crewtree") {
    const v = await crewWeek(env), rate = (await rateNow(env, "Windia")).rate, rows = [];
    let base = 0, crew = 0;
    for (const [id, n] of v.nodes) {
      const i = v.info.get(id); base += n.usd; crew += v.cr.crew.get(id) || 0;
      if (!n.up && !v.cr.legs.get(id) && ![...v.nodes.values()].some((x) => x.up === id)) continue;   // not in any crew
      rows.push({ id, name: i.a.name, ign: crewName(i.a), up: n.up, same: n.up ? Math.round(sameHours(i.hours, v.info.get(n.up).hours) * 100) : 0, upName: n.up ? crewName(v.info.get(n.up).a) : "", link: n.link, why: i.why, active: n.active, counted: n.counted, earns: n.earns, credits: Math.round(i.credits), mesos: Math.floor(n.usd * rate), crewMesos: Math.floor((v.cr.crew.get(id) || 0) * rate), legs: v.cr.legs.get(id) || 0, at: i.a.crew && i.a.crew.at, cleared: !!(i.a.crew && i.a.crew.cleared) });
    }
    return J({ on: !!v.s.on, from: v.s.from, week: v.week, settings: v.s, rate, baseMesos: Math.floor(base * rate), crewMesos: Math.floor(crew * rate), share: base ? crew / base : 0, rows });
  }
  if (p === "/admin/payouts/crewlink" && req.method === "POST") {
    // clear a held or flagged link (it pays from now, and its held bucket pays next Friday), flag one, or take
    // someone out of crews entirely (their recruits move up to the person above them)
    const a = await env.ACCOUNTS.get("acct:" + String(b.acct || ""), "json"), act = String(b.act || ""), note = String(b.note || "").slice(0, 120);
    if (!a) return J({ error: "account not found" }, 404);
    if (act === "clear" || act === "flag") {
      if (!a.crew || !a.crew.by) return J({ error: "not in a crew" }, 400);
      if (act === "clear") { a.crew.cleared = nowS(); delete a.crew.flag; } else { a.crew.flag = nowS(); delete a.crew.cleared; }
      await env.ACCOUNTS.put("acct:" + a.id, JSON.stringify(a));
    } else if (act === "remove") {
      const up = a.crew && a.crew.by || null, all = await accts(env), moved = [];
      for (const k of all) if (k.crew && k.crew.by === a.id) { k.crew = Object.assign({}, k.crew, { by: up, moved: nowS() }); if (!up) k.crew = null; await env.ACCOUNTS.put("acct:" + k.id, JSON.stringify(k)); moved.push(k.id); }
      a.crew = null; a.crewOut = nowS(); await env.ACCOUNTS.put("acct:" + a.id, JSON.stringify(a));
      const hk = await env.ACCOUNTS.list({ prefix: "crewhold:" }); for (const k of hk.keys) if (k.name.includes(a.id)) await env.ACCOUNTS.delete(k.name);
      await plog(env, me.id, "crew-remove", a.id, { up, moved, note });
      CV = null; return J({ ok: true, moved: moved.length });
    } else return J({ error: "act must be clear, flag or remove" }, 400);
    await plog(env, me.id, "crew-" + act, a.id, { note }); CV = null;
    return J({ ok: true });
  }
  if (p === "/admin/payouts/emoji" && req.method === "POST") { const r = await mesoEmoji(env); await plog(env, me.id, "meso-emoji", "", r); return J(r, r.error ? 502 : 200); }
  if (p === "/admin/payouts/run" && req.method === "POST") return J(await payday(env, { dry: !!b.dry }));
  if (p === "/admin/payouts/dmok" && req.method === "POST") { if (b.on) await env.ACCOUNTS.put("earn:dm_ok", String(nowS())); else await env.ACCOUNTS.delete("earn:dm_ok"); await plog(env, me.id, "dm_ok", "", { on: !!b.on }); return J({ ok: true }); }
  // The admin page's own data (Dec 10 2026): pay, Friday's preview, scanners and what needs the owner, already worked
  // out and named for display, so the page shows tables and sentences and never raw data.
  if (p === "/admin/overview" && req.method === "GET") return J(await adminOverview(env), 200, { "Cache-Control": "no-store" });
  if (p === "/admin/payouts/log") { const r = await env.INBOX_DB.prepare("SELECT * FROM paylog ORDER BY t DESC LIMIT 200").all(); return J(r.results || []); }
  return J({ error: "unknown" }, 404);
}
