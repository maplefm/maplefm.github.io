// Synthetic signed-in test rig (Cycle 6, engineering item 4). Offline only: no real accounts, no network.
//
// The real Worker (worker/src/index.js) runs in this Node process against made-up storage:
//   - accounts and sessions: an in-memory KV with synthetic accounts, signed with a test-only secret;
//   - the private archive and the public live branch: synthetic files answered from memory instead of GitHub;
//   - the fast lane: an in-memory SQLite table filled with synthetic rows;
//   - Cloudflare's cache: an in-memory map.
// Every outside request is answered 404 and recorded in rig.outside, so a test can prove nothing left the process.
// Archive or live-branch files the scenario did not supply are answered 404 locally and listed in rig.missing.
// The clock is the rig's own (rig.clock, real speed from a chosen start), so module-level caches in the Worker can be
// stepped past between scenarios with rig.step(seconds).
//
// Accounts are made up: ids 9000000000000000xx, names "Synthetic ...". A real account id, name or token never enters.
//
//   import { makeRig } from "./rig.mjs";
//   const rig = await makeRig({ now, archive: { "data/inbox.json": [...] }, live: { "data/summary-public.json": {...} } });
//   const r = await rig.call("/data/live", "club");          // who: visitor | member | club | admin | locked | forged | expired
//   rig.routeBrowser(context, "club")                         // a Playwright context whose api.maplefm.gg is this Worker
//
// Run with: node --experimental-sqlite <test>.mjs
import { DatabaseSync } from "node:sqlite";

export const SECRET = "synthetic-session-secret-not-real";
export const IDS = { member: "900000000000000001", club: "900000000000000002", admin: "900000000000000003", locked: "900000000000000004", kofi: "900000000000000005",
  tiger: "900000000000000006", both: "900000000000000007", tierOnly: "900000000000000008", small: "900000000000000009" };
export const CLUB_ROLE = "900000000000000099", MEGA_ROLE = "900000000000000098", TIGER_ROLE = "900000000000000097", SMALL_ROLE = "900000000000000096";
// the server's roles as Discord lists them: the Worker finds the ones that open the deals by name
const ROLES = [["Club", CLUB_ROLE], ["Mega Deals", MEGA_ROLE], ["Tiger", TIGER_ROLE], ["curryishott", SMALL_ROLE]].map(([name, id]) => ({ name, id }));
const ARCH = /^https:\/\/raw\.githubusercontent\.com\/maplefm\/clubfm-archive\/([^/]+)\/(.+)$/;
const LIVE = /^https:\/\/raw\.githubusercontent\.com\/maplefm\/maplefm\.github\.io\/live\/(.+)$/;
const REAL_NOW = Date.now.bind(Date);

function kvStore() {
  const m = new Map();
  return { m, get: async (k, t) => { const v = m.get(k); if (v == null) return null; return (t === "json" || (t && t.type === "json")) ? JSON.parse(v) : v; },
    put: async (k, v) => { m.set(k, typeof v === "string" ? v : JSON.stringify(v)); }, delete: async (k) => { m.delete(k); },
    list: async (o) => ({ keys: [...m.keys()].filter((k) => k.startsWith((o && o.prefix) || "")).map((name) => ({ name })), list_complete: true }) };
}
function d1() {
  const sq = new DatabaseSync(":memory:");
  const mk = (sql, a) => ({ run: async () => { sq.prepare(sql).run(...a); return { meta: {} }; }, all: async () => ({ results: sq.prepare(sql).all(...a) }), first: async () => sq.prepare(sql).get(...a) || null });
  return { sq, prepare: (sql) => Object.assign(mk(sql, []), { bind: (...a) => mk(sql, a) }), batch: async (l) => { for (const s of l) await s.run(); return []; } };
}
async function hmacHex(secret, msg) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return [...new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(msg)))].map((b) => b.toString(16).padStart(2, "0")).join("");
}
export async function token(id, secret = SECRET, exp) {
  const p = id + "|" + (exp == null ? Math.floor(Date.now() / 1000) + 3600 : exp);
  return btoa(p) + "." + await hmacHex(secret, p);
}

let n = 0;
export async function makeRig(o = {}) {
  // the rig's clock runs at real speed from o.now (so Playwright's own timers, which share this process, keep working)
  const clock = { off: o.now ? o.now - REAL_NOW() : 0, get now() { return REAL_NOW() + this.off; } };
  Date.now = () => clock.now;
  const files = new Map(), live = new Map(), outside = [], missing = [];
  for (const [k, v] of Object.entries(o.archive || {})) files.set(k, typeof v === "string" ? v : JSON.stringify(v));
  for (const [k, v] of Object.entries(o.live || {})) live.set(k, typeof v === "string" ? v : JSON.stringify(v));
  const sha = () => ("a".repeat(28) + String(++n).padStart(12, "0")).slice(-40);
  let SHA = sha();
  globalThis.fetch = async (u) => {
    const url = String(u && u.url || u);
    if (/^https:\/\/api\.github\.com\/repos\/maplefm\/clubfm-archive\/commits\/live/.test(url)) return new Response(SHA, { status: 200 });
    let m = ARCH.exec(url); if (m) { if (files.has(m[2])) return new Response(files.get(m[2]), { status: 200, headers: { "Content-Type": "application/json" } }); missing.push("archive:" + m[2]); return new Response("", { status: 404 }); }
    m = LIVE.exec(url); if (m) { if (live.has(m[1])) return new Response(live.get(m[1]), { status: 200, headers: { "Content-Type": "application/json" } }); missing.push("live:" + m[1]); return new Response("", { status: 404 }); }
    if (o.env && o.env.DISCORD_BOT_TOKEN && /^https:\/\/discord\.com\/api\/v10\/guilds\/\d+\/roles$/.test(url)) return new Response(JSON.stringify(ROLES), { status: 200 });
    outside.push(url); return new Response("", { status: 404 });
  };
  const cache = new Map();
  globalThis.caches = { default: { match: async (k) => { const v = cache.get(String(k.url || k)); return v ? v.clone() : undefined; }, put: async (k, r) => { cache.set(String(k.url || k), r.clone ? r.clone() : r); } } };
  const KV = kvStore(), DB = d1();
  const acct = (id, x) => KV.put("acct:" + id, JSON.stringify(Object.assign({ id, name: "Synthetic " + id.slice(-2), username: "synthetic" + id.slice(-2), watchers: [], created: 1790000000 }, x)));
  await acct(IDS.member, {});
  await acct(IDS.club, { roles: [CLUB_ROLE] });
  await acct(IDS.admin, {});
  await acct(IDS.locked, { roles: [CLUB_ROLE], locked: true });
  await acct(IDS.kofi, { kofiTotal: 1e6 });                               // $100 or more in total, and no role
  await acct(IDS.tiger, { roles: [TIGER_ROLE, MEGA_ROLE] });              // an active Ko-fi Tiger: Discord holds both roles
  await acct(IDS.both, { roles: [CLUB_ROLE, TIGER_ROLE, MEGA_ROLE] });    // access from two sides
  await acct(IDS.tierOnly, { roles: [TIGER_ROLE] });                      // the tier role came, Mega Deals didn't
  await acct(IDS.small, { roles: [SMALL_ROLE] });                         // a Ko-fi tier without Mega Deals
  if (!(o.env && o.env.DISCORD_BOT_TOKEN)) await KV.put("clubroles2", JSON.stringify([CLUB_ROLE]));
  const env = Object.assign({ SITE: "https://maplefm.gg", ACCOUNTS: KV, FM: KV, KV, INBOX_DB: DB, MARKET_DB: DB, DB, SESSION_SECRET: SECRET, ADMIN_IDS: IDS.admin, ARCHIVE_READ: "synthetic-read-only-not-real" }, o.env || {});
  const W = (await import("../../worker/src/index.js")).default;
  const ctx = { waitUntil: () => {}, passThroughOnException: () => {} };
  const toks = {};
  async function tok(who) {
    if (who === "visitor" || !who) return "";
    if (toks[who]) return toks[who];
    if (who === "forged") return toks[who] = await token(IDS.club, "guessed-secret");
    if (who === "expired") return toks[who] = await token(IDS.club, SECRET, Math.floor(clock.now / 1000) - 60);
    if (!IDS[who]) throw new Error("unknown synthetic account " + who);
    return toks[who] = await token(IDS[who], SECRET, Math.floor(clock.now / 1000) + 30 * 86400);
  }
  let ip = 0;
  async function call(path, who = "visitor", opts = {}) {
    const t = await tok(who);
    const h = Object.assign({ Origin: "https://maplefm.gg", "CF-Connecting-IP": "203.0.113." + (++ip % 250) }, t ? { Cookie: "fm_session=" + encodeURIComponent(t) } : {}, opts.headers || {});
    return W.fetch(new Request("https://api.maplefm.gg" + path, { method: opts.method || "GET", headers: h, body: opts.body }), env, ctx);
  }
  async function fastRows(list) {          // [{ h, nm, row, postedAgoS }] straight into the fast lane's table
    await DB.batch([DB.prepare("CREATE TABLE IF NOT EXISTS fast (h TEXT NOT NULL, k TEXT NOT NULL, posted INTEGER NOT NULL, row TEXT NOT NULL, nm TEXT, PRIMARY KEY (h, k))"),
      DB.prepare("CREATE TABLE IF NOT EXISTS fastmeta (k TEXT PRIMARY KEY, v INTEGER NOT NULL)")]);
    for (const x of list) DB.sq.prepare("INSERT OR REPLACE INTO fast (h, k, posted, row, nm) VALUES (?, ?, ?, ?, ?)").run(x.h || "f0f0f0f0f0f0f0f0", JSON.stringify([x.row.s, x.row.i, x.row.p, x.row.q || 1]), clock.now - (x.postedAgoS || 0) * 1000, JSON.stringify(x.row), x.nm || "Synthetic Feed");
  }
  return {
    env, KV, DB, clock, outside, missing, call, tok, fastRows,
    setArchive(path, v) { files.set(path, typeof v === "string" ? v : JSON.stringify(v)); SHA = sha(); },
    setLive(path, v) { live.set(path, typeof v === "string" ? v : JSON.stringify(v)); },
    // step the clock past every module-level cache in the Worker (the fast lane's 60 s list, 10 s copies, 60 s typicals)
    step(s = 120) { clock.off += s * 1000; },
    restore() { Date.now = REAL_NOW; },
    // a Playwright context whose requests to api.maplefm.gg are answered by this Worker as the given synthetic account
    async routeBrowser(context, who) {
      const t = await tok(who);
      await context.route(/^https:\/\/api\.maplefm\.gg\//, async (route) => {
        const rq = route.request(), url = new URL(rq.url());
        const h = Object.assign({ Origin: "https://maplefm.gg", "CF-Connecting-IP": "198.51.100.7" }, t ? { Cookie: "fm_session=" + encodeURIComponent(t) } : {});
        const res = await W.fetch(new Request(url.href, { method: rq.method(), headers: h, body: ["GET", "HEAD"].includes(rq.method()) ? undefined : rq.postData() }), env, ctx);
        const hd = {}; res.headers.forEach((v, k) => { hd[k] = v; });
        hd["access-control-allow-origin"] = "https://maplefm.gg"; hd["access-control-allow-credentials"] = "true";
        await route.fulfill({ status: res.status, headers: hd, body: Buffer.from(await res.arrayBuffer()) });
      });
    },
  };
}
