// Club FM accounts backup (Dec 22 2026). A Worker of its own, with no web address: it only wakes on a timer, once an hour.
// Reads the accounts store (ACCOUNTS) and the account tables in the database (INBOX_DB), and writes sealed copies to the
// private bucket (DATA). It never writes to the first two; tests/backup-worker.mjs checks that. No secret: it holds only
// the owner's PUBLIC recovery key. Runs without Claude, GitHub or anyone's computer. How to recover: RECOVERY.md.
import { RECOVERY_PUBLIC_KEY } from "./key.js";
import { makeCopy, leftOutOf, whole, listAll, ops, toDelete, makeId, idTime, Stop, ROOT, V1, STATUS, ACCEPT, HOUR, DAY } from "./copy.js";
import { sha256, fingerprint } from "./seal.js";
const EVERY = 6 * HOUR, SLACK = 10 * 60;      // a copy every 6 hours; a run that failed is tried again the next hour
const CHECK = 6;                              // stored copies re-read each hour

export default {
  async scheduled(ev, env) { await tick(env, { pub: RECOVERY_PUBLIC_KEY }); },
  async fetch() { return new Response("not found", { status: 404 }); },
};

export async function tick(env, { pub, now = () => Math.floor(Date.now() / 1000), log = console.log }) {
  ops.n = 0; const res = await run(env, { pub, now, log });
  await report(env, now(), res).catch(() => {});
  return res;
}

async function run(env, { pub, now, log }) {
  const t = now(), mark = (name) => env.DATA.put(STATUS + name, "").catch(() => {}), id = makeId(t), at = { step: "start" };
  try {
    if (!pub) throw new Stop("no_recovery_key");
    const files = await listAll(env.DATA, ROOT), copies = files.filter((f) => f.key.startsWith(V1) && f.key.endsWith("/manifest.json")).map((f) => f.key.slice(V1.length, -14)).filter(idTime).sort();
    if (copies.length && t - idTime(copies[copies.length - 1]) < EVERY - SLACK && !(await otherKey(env, copies[copies.length - 1], pub))) return await recheck(env, files, copies, t, mark, log);
    const accepted = files.filter((f) => f.key.startsWith(ACCEPT)).map((f) => f.key.slice(ACCEPT.length)).sort().pop();
    // records that stay unreadable: after two failed runs in a row, or a copy that already lacked more than a few
    const prev = await lastGood(env, copies, accepted), lasting = (prev && prev.unread > 5) || files.filter((f) => /\.failed-(kv_get|db_read)$/.test(f.key) && t - f.at < 2.5 * HOUR).length >= 2;
    const man = await makeCopy(env, { pub, now, id, prev, at, lasting });
    const lacks = leftOutOf(man); if (lacks.records || lacks.tables) await mark(id + ".left-" + lacks.records + "-" + lacks.tables);
    await mark(id + "." + man.state);
    log("copy " + man.state + ", " + man.records + " records, " + man.parts.length + " parts" + (man.unread ? ", " + man.unread + " records could not be read" : "") + ", " + ops.n + " requests, " + (man.finished - man.started) + " s");
    if (whole(man)) await tidy(env, files, copies, t);         // while copies lack something, every earlier one stays
    return man;
  } catch (e) {
    const why = e instanceof Stop ? e.why : "error_" + at.step; await mark(id + ".failed-" + why); log("copy failed: " + why);   // never the error's own words: they could hold a key's name
    return { state: "failed", why };
  }
}

// A new recovery key: the newest copy is still locked to the one before it, so the next one is due now, not after six hours.
async function otherKey(env, id, pub) {
  try { const m = await (await env.DATA.get(V1 + id + "/manifest.json")).json(), now = await fingerprint(pub); return /^[0-9a-f]{16}$/.test(m.key) && m.key !== now; } catch { return false; }
}

// status/last.json: how the last run went, for the owner's private totals page. Counts only. Nothing here decides by it.
async function report(env, t, res) {
  const key = STATUS + "last.json", o = await env.DATA.get(key), was = (o && await o.json().catch(() => null)) || {}, copy = !!res.parts;
  const ids = (await listAll(env.DATA, V1)).filter((f) => f.key.endsWith("/manifest.json")).map((f) => idTime(f.key.slice(V1.length, -14))).filter(Boolean).sort((a, b) => a - b);
  await env.DATA.put(key, JSON.stringify({ v: 1, at: t, state: res.state, why: res.why || (res.concerns || []).join("; "),
    last_copy: copy ? { at: res.finished, state: res.state, accounts: (res.kinds["acct:"] || { n: 0 }).n, records: res.records, left_out: leftOutOf(res), complete: whole(res), unread: res.unread, bytes: res.parts.reduce((n, p) => n + p.bytes, 0), seconds: res.finished - res.started, requests: ops.n } : was.last_copy || null,
    copies: ids.length, oldest: ids[0] || 0, last_check: res.state === "checked" ? { at: t, damaged: res.bad } : was.last_check || null }));
}

// the newest copy nothing was wrong with; or one a person accepted by hand (an empty file accept/<id> in the bucket)
async function lastGood(env, copies, accepted) {
  for (const id of [...copies].reverse()) { const o = await env.DATA.get(V1 + id + "/manifest.json"), m = o && await o.json().catch(() => null); if (m && m.id === id && (m.state !== "review" || id === accepted)) return m; }
  return null;
}

async function tidy(env, files, copies, t) {
  const names = new Set(files.map((f) => f.key)), lacking = new Set(files.filter((f) => f.key.startsWith(STATUS) && f.key.includes(".left-")).map((f) => f.key.slice(STATUS.length).split(".")[0]));
  const good = (id) => (names.has(STATUS + id + ".ok") || names.has(ACCEPT + id)) && !names.has(STATUS + id + ".damaged") && !lacking.has(id);
  const old = toDelete(copies, t, good).slice(0, 8), have = new Set(copies);       // at most 8 a run: a wrong clock can't empty the store
  const drop = async (keys) => { for (const k of keys) await env.DATA.delete(k).catch(() => {}); };
  for (const id of old) await drop([V1 + id + "/manifest.json", ...files.filter((f) => f.key.startsWith(V1 + id + "/part-")).map((f) => f.key)]);
  // parts of runs that never finished, and old markers. A stored copy keeps its markers: they say whether it is complete
  await drop(files.filter((f) => t - f.at > 32 * DAY && ((f.key.startsWith(V1) && !have.has(f.key.slice(V1.length).split("/")[0])) || (f.key.startsWith(STATUS) && !have.has(f.key.slice(STATUS.length).split(".")[0])))).map((f) => f.key).slice(0, 200));
}

// Between copies: are the stored ones still there, whole and unchanged? A few each hour, all of them in turn.
async function recheck(env, files, copies, t, mark, log) {
  const size = new Map(files.map((f) => [f.key, f.size])), hour = Math.floor(t / HOUR), others = copies.slice(0, -1), n = Math.min(CHECK, copies.length); let bad = 0;
  for (let i = 0; i < n; i++) {
    const id = i ? others[(hour * (CHECK - 1) + i - 1) % others.length] : copies[copies.length - 1], o = await env.DATA.get(V1 + id + "/manifest.json"), m = o && await o.json().catch(() => null);
    let ok = !!(m && m.id === id && Array.isArray(m.parts) && m.parts.length);
    for (const p of ok ? m.parts : []) {
      if (size.get(V1 + id + "/" + p.name) !== p.bytes) { ok = false; break; }
      const b = await env.DATA.get(V1 + id + "/" + p.name); if (!b || (await sha256(await b.arrayBuffer())) !== p.sha256) { ok = false; break; }
    }
    if (!ok) { bad++; await mark(id + ".damaged"); }
  }
  if (!bad) await mark("checked");
  log("re-read " + n + " copies, " + bad + " damaged"); return { state: "checked", n, bad };
}
