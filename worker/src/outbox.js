// Private messages that must arrive: the owner's notes, supporters' thank-yous, scanners' claim messages, trade notices.
// dm.js sends and says what became of it. When Discord wouldn't take one just now ("later": nothing was delivered), it is
// kept here and tried again on the next 5-minute runs, further apart each time, for a day. A message that may have
// arrived ("unclear") is never sent again. Nothing here is written down as delivered before Discord took it.
import { dmSend } from "./dm.js";
const now = () => Math.floor(Date.now() / 1000), GIVE_UP = 86400;
let READY = false;
async function ready(env) {
  if (READY) return;
  await env.INBOX_DB.prepare("CREATE TABLE IF NOT EXISTS dmwait (key TEXT PRIMARY KEY, who TEXT NOT NULL, kind TEXT NOT NULL, body TEXT NOT NULL, note INTEGER, t INTEGER NOT NULL, next INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0)").run();
  await env.INBOX_DB.prepare("CREATE TABLE IF NOT EXISTS msgcount (day TEXT NOT NULL, kind TEXT NOT NULL, status TEXT NOT NULL, n INTEGER NOT NULL, late INTEGER NOT NULL DEFAULT 0, latest INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, kind, status))").run();
  READY = true;
}
const etDay = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(ms));

// How many messages of each kind Discord took, refused or left unclear, per Eastern day, and how many seconds after the
// thing they report. Totals only: no person, no item. A count that can't be written never stops a message.
export async function tally(env, kind, status, late) {
  try {
    if (!env.INBOX_DB) return;
    await ready(env);
    const s = Math.max(0, Math.min(86400, Math.round(Number(late) || 0)));
    await env.INBOX_DB.prepare("INSERT INTO msgcount (day, kind, status, n, late, latest) VALUES (?, ?, ?, 1, ?, ?) ON CONFLICT(day, kind, status) DO UPDATE SET n = n + 1, late = late + excluded.late, latest = MAX(latest, excluded.latest)").bind(etDay(Date.now()), String(kind).slice(0, 40), String(status).slice(0, 12), s, s).run();
  } catch (e) {}
}
export async function tallies(env, days) {
  await ready(env);
  return (await env.INBOX_DB.prepare("SELECT day, kind, status, n, late, latest FROM msgcount WHERE day >= ? ORDER BY day, kind, status").bind(etDay(Date.now() - (days || 40) * 86400e3)).all()).results || [];
}

// "sent", "waiting" (kept, will be tried again), "closed", "refused" or "unclear". With soft, a message that isn't kept
// says "later" when Discord was only busy, for a caller that tries again itself. kind groups the counts. replace: a
// newer message of this kind to the same person makes a waiting older one pointless (site problems).
export async function sendKept(env, id, body, key, kind, opts) {
  opts = opts || {};
  const r = await dmSend(env, id, body, { key });
  let status = r.status;
  if (env.INBOX_DB && opts.replace) try { await ready(env); await env.INBOX_DB.prepare("DELETE FROM dmwait WHERE who = ? AND kind = ? AND key != ?").bind(String(id), kind, key).run(); } catch (e) {}
  if (status === "later") {
    status = opts.soft ? "later" : "refused";
    if (env.INBOX_DB && opts.retry !== false && !(typeof FormData !== "undefined" && body instanceof FormData)) try {
      await ready(env);
      await env.INBOX_DB.prepare("INSERT OR IGNORE INTO dmwait (key, who, kind, body, t, next) VALUES (?, ?, ?, ?, ?, ?)").bind(key, String(id), kind, JSON.stringify(body), now(), now() + 600).run();
      status = "waiting";
    } catch (e) {}
  }
  await tally(env, kind, status);
  return status;
}
// the admin inbox line a waiting message belongs to, so it can say "sent" once it is
export async function linkNote(env, key, note) { try { await env.INBOX_DB.prepare("UPDATE dmwait SET note = ? WHERE key = ?").bind(note, key).run(); } catch (e) {} }

export async function flushKept(env) {
  if (!env.INBOX_DB || !env.DISCORD_BOT_TOKEN) return 0;
  await ready(env);
  const t = now(), rows = (await env.INBOX_DB.prepare("SELECT * FROM dmwait WHERE next <= ? ORDER BY t LIMIT 5").bind(t).all()).results || [];
  let sent = 0;
  for (const m of rows) {
    // taken by one run: a second run at the same moment finds next already moved and leaves it alone
    const wait = Math.min(7200, 600 * 2 ** (m.tries + 1));
    const mine = await env.INBOX_DB.prepare("UPDATE dmwait SET next = ?, tries = tries + 1 WHERE key = ? AND next = ?").bind(t + wait, m.key, m.next).run();
    if (!(mine && mine.meta && mine.meta.changes === 1)) continue;
    const r = await dmSend(env, m.who, JSON.parse(m.body), { key: m.key });
    if (r.status === "later" && t - m.t < GIVE_UP) { if (r.all) break; continue; }
    await env.INBOX_DB.prepare("DELETE FROM dmwait WHERE key = ?").bind(m.key).run();
    await tally(env, m.kind, r.status === "later" ? "gave up" : r.status, t - m.t);
    if (r.status === "sent") { sent++; if (m.note) await env.INBOX_DB.prepare("UPDATE ownerfeed SET pinged = 1 WHERE id = ?").bind(m.note).run().catch(() => {}); }
  }
  return sent;
}
