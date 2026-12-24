import { shownName } from "./names.js";
import { MAX_S } from "./hold.js";

// the Eastern day (daylight time included), as tools/ranks.py counts it
const ETF = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
export function etDay(ms) { const d = ETF.format(new Date(ms)); return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : new Date(ms - 5 * 3600e3).toISOString().slice(0, 10); }

// Fast lane for new listings. A watcher's upload lands in the inbox at once, but the pump folds uploads into the
// board every few minutes (it rebuilds the whole board and commits it). New open shop listings from a verified upload
// are also kept here (D1 table fast) for a few minutes and served with /data/live as data/fast.json, so a deal
// reaches the board within seconds of the watcher sending it. Once the pump has pulled an upload twice it's in the
// board for sure, and its rows stop being served from here.

const KEEP_S = 20 * 60;            // only rows the watcher saw in the last 20 minutes
export const KEEP_PUB_S = 40 * 60; // visitors' copy: longer, or a listing that had to wait 25 minutes (hold.js) would never show
const SHOW_S = 60 * 60;            // a scanner's fast copy is sent (maybe empty) for an hour, so browsers drop old rows

let made = false;
async function ensure(env) {
  if (made) return;
  await env.INBOX_DB.batch([
    env.INBOX_DB.prepare("CREATE TABLE IF NOT EXISTS fast (h TEXT NOT NULL, k TEXT NOT NULL, posted INTEGER NOT NULL, row TEXT NOT NULL, nm TEXT, PRIMARY KEY (h, k))"),
    env.INBOX_DB.prepare("CREATE TABLE IF NOT EXISTS fastmeta (k TEXT PRIMARY KEY, v INTEGER NOT NULL)"),
    // Dec 8 2026: every read and every clean-up below goes by posted, and with no index each one walked the whole
    // table (36,000 rows): 7 billion rows read in two days, most of the Cloudflare bill.
    env.INBOX_DB.prepare("CREATE INDEX IF NOT EXISTS fast_posted ON fast (posted)"),
  ]);
  made = true;
}

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
async function sha(s) { return hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s))); }
async function sigOk(m) {
  const reg = String(m.reg || "");
  if (!/^[0-9a-f]{64}$/.test(reg)) return false;
  const key = await crypto.subtle.importKey("raw", new Uint8Array(reg.match(/../g).map((x) => parseInt(x, 16))), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const want = hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${m.id}|${m.seq}|${m.k}|${m.n}|${m.z}`)));
  return want === String(m.sig || "");
}
async function inflate(b64) {
  const bin = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
  const txt = await new Response(new Blob([bin]).stream().pipeThrough(new DecompressionStream("deflate"))).text();
  if (txt.length > 4e6) throw new Error("too big");
  return JSON.parse(txt);
}
const S = (v, n) => typeof v === "string" && v.length > 0 && v.length <= n;
const I = (v, lo, hi) => Number.isInteger(v) && v >= lo && v <= hi;
// the same fields and limits the pump keeps (tools/inbox.py clean)
function clean(r) {
  if (!r || !S(r.s, 24) || !S(r.i, 80) || !I(r.p, 1, Number.MAX_SAFE_INTEGER) || !I(r.q || 1, 1, 30000) || !I(r.t, 1e9, 4e9)) return null;
  if (r.k === "b") return null;                         // buy posts aren't listings
  // Zenith has its own fast lane (Nov 29 2026): its rows keep their world and are only ever served as Zenith's, never
  // Windia's. Any other world label is dropped.
  if (r.w && r.w !== "Windia" && r.w !== "Zenith") return null;
  const o = { s: r.s, i: r.i, p: r.p, q: r.q || 1, t: r.t };
  if (r.w === "Zenith") o.w = "Zenith";
  if (r.so) o.so = true;
  if (r.ns === 1) o.ns = 1;
  if (I(r._o, 0, 100)) o._o = r._o;
  if (S(r.r, 40)) o.r = r.r;
  if (I(r.c, 1, 40)) o.c = r.c;
  if (S(r.sh, 60)) o.sh = r.sh;
  if (I(r.sx, -100000, 100000) && I(r.sy, -100000, 100000)) { o.sx = r.sx; o.sy = r.sy; }
  if (r.x && typeof r.x === "object" && Object.keys(r.x).length <= 30 && Object.entries(r.x).every(([k, v]) => S(k, 12) && (I(v, -9999, 99999) || S(v, 40)))) o.x = r.x;
  return o;
}

// After a post is stored in the inbox: keep its new shop rows. Single-part, signed (v3) posts only; a blocked
// watcher is skipped. Never throws.
export const LASTW = new Map();
export async function fastPut(env, msg, blocked) {
  try {
    const m = JSON.parse(msg);
    if (!m || m.v !== 3 || m.n !== 1 || m.k !== 0 || !/^[0-9a-f]{16}$/.test(String(m.id || "")) || typeof m.z !== "string") return 0;
    const h = (await sha("fm-inbox:" + m.id)).slice(0, 16);
    if (blocked && (blocked.has(h) || blocked.has(m.id))) return 0;
    if (!(await sigOk(m))) return 0;
    const docs = await inflate(m.z);
    if (!Array.isArray(docs)) return 0;
    const now = Math.floor(Date.now() / 1000), rows = [];
    for (const d of docs) {
      // shop rows, and trade chat sell posts: a seller's name is enough to whisper, so those can't wait for the pump
      if (!d || (d.src !== "watcher-shop" && d.src !== "watcher-chat") || !Array.isArray(d.rows)) continue;
      const chat = d.src === "watcher-chat";
      for (const r of d.rows) { const c = clean(r); if (c && now - c.t <= KEEP_S && c.t <= now + 120) { if (chat) c.chat = 1; rows.push(c); } }
    }
    // the world this scanner reads, for the Earn page's character check (rows read in Zenith carry w)
    LASTW.set(h, rows.some((r) => r.w) ? "Zenith" : "Windia");
    if (!rows.length) return 0;
    await ensure(env);
    // nobody but the partner shows under the partner's names (worker/src/names.js, Dec 20 2026)
    const nm = String(await shownName(String(m.nm || m.ign || "").replace(/[^A-Za-z0-9 _.\-]/g, "").slice(0, 16), h, sha)).slice(0, 21);
    // a listing seen again keeps what the hold needs (hold.js) and nobody is sent. f: when it first came. y: every reading of
    // its stats so far, [when first read, the stats]. From 40 on, one older than the longest hold makes room
    const old = (f) => `json_extract(fast.row, '$.${f}')`, x = "json_extract(excluded.row, '$.x')", came = `COALESCE(${old("f")}, fast.posted)`;
    const had = `COALESCE(${old("y")}, CASE WHEN ${old("x")} IS NULL THEN '[]' ELSE json_array(json_array(${came}, json(${old("x")}))) END)`;
    const st = env.INBOX_DB.prepare(`INSERT INTO fast (h, k, posted, row, nm) VALUES (?, ?, ?, ?, ?) ON CONFLICT (h, k) DO UPDATE SET posted = excluded.posted, nm = excluded.nm, row = json_set(excluded.row,
      '$.f', ${came}, '$.y', json(CASE WHEN ${x} IS NULL OR EXISTS (SELECT 1 FROM json_each(${had}) e WHERE json_extract(e.value, '$[1]') = ${x}) THEN ${had}
      ELSE json_insert(CASE WHEN json_array_length(${had}) >= 40 AND json_extract(${had}, '$[1][0]') <= excluded.posted - ${MAX_S * 1000} THEN json_remove(${had}, '$[1]') ELSE ${had} END, '$[#]', json_array(excluded.posted, json(${x}))) END))`);
    const batch = rows.slice(0, 400).map((r) => st.bind(h, JSON.stringify((r.w ? ["Z"] : []).concat(r.chat ? ["c", r.s, r.i, r.p] : [r.s, r.i, r.p, r.q, r._o || 0])), Date.now(), JSON.stringify(r), nm));
    batch.push(env.INBOX_DB.prepare("DELETE FROM fast WHERE posted < ?").bind(Date.now() - 2 * SHOW_S * 1000));
    await env.INBOX_DB.batch(batch);
    return rows.length;
  } catch (e) { return 0; }
}

// The pump starts each pass with a full pull (after=0): remember when, so rows it has surely folded in stop here.
export async function fastPulled(env) {
  try {
    await ensure(env);
    const prev = await env.INBOX_DB.prepare("SELECT v FROM fastmeta WHERE k = 'pull1'").first();
    await env.INBOX_DB.batch([
      env.INBOX_DB.prepare("INSERT OR REPLACE INTO fastmeta (k, v) VALUES ('pull2', ?)").bind(prev ? prev.v : 0),
      env.INBOX_DB.prepare("INSERT OR REPLACE INTO fastmeta (k, v) VALUES ('pull1', ?)").bind(Date.now()),
    ]);
  } catch (e) {}
}

// data/fast.json: one document per scanner seen in the last hour, holding its rows not yet surely in the board.
// Each keeps the same key (inbox and day) from poll to poll, so a browser's copy is replaced, and empties out.
// world: "Windia" (the default, every older caller) gets only rows with no world label; "Zenith" only Zenith's.
let SEEN = null;
export function fastForget() { SEEN = null; }   // tests
// opts.publicKeys (visitors' /data/fast, Dec 20 2026): each document's inbox key becomes "pub-" and a hash of the whole
// hashed scanner id, so it stays one stable key per scanner (the board keeps a document's rows by it) without the
// 4-hex install tag that the plain "fast-" key carries. The pump's and members' copies keep the plain key.
export async function fastDocs(env, world, opts) {
  const zen = world === "Zenith";
  try {
    await ensure(env);
    const p2 = await env.INBOX_DB.prepare("SELECT v FROM fastmeta WHERE k = 'pull2'").first();
    const cut = p2 ? p2.v : 0, nowMs = Date.now();
    // Who was seen in the last hour (each gets a document, maybe empty, so browsers drop its old rows) changes slowly:
    // it is read once a minute and kept. The rows themselves are read every call, but only those that can still be
    // served: posted since the pump's second-last pull and within KEEP_S (a row is at most 2 minutes older than its
    // post), or since the kept list was made. That is a few hundred rows where it was the whole hour (18,000) each call.
    if (!SEEN || nowMs - SEEN.at > 60000 || SEEN.at > nowMs) {
      const all = await env.INBOX_DB.prepare("SELECT h, posted, row, nm FROM fast WHERE posted > ? ORDER BY posted").bind(nowMs - SHOW_S * 1000).all();
      const keys = {};
      for (const x of all.results || []) {
        let row; try { row = JSON.parse(x.row); } catch (e) { continue; }
        const z = row.w === "Zenith", chat = !!row.chat, id = (z ? "Z" : "W") + x.h + (chat ? "c" : "");
        const k = keys[id] || (keys[id] = { zen: z, chat, h: x.h, nm: x.nm, m: 0 });
        k.m = Math.max(k.m, x.posted);
      }
      SEEN = { at: nowMs, keys: Object.values(keys) };
    }
    const keep = (opts && opts.keepS) || KEEP_S, from = Math.min(SEEN.at - 1, Math.max(cut, nowMs - (keep + 180) * 1000));
    const r = await env.INBOX_DB.prepare("SELECT h, posted, row, nm FROM fast WHERE posted > ? ORDER BY posted").bind(from).all();
    const by = {}, day = etDay(nowMs);
    let ver = 0;
    const doc = (h, chat, nm) => { const key = h + (chat ? "c" : ""); return by[key] || (by[key] = Object.assign({ at: "", src: chat ? "watcher-chat" : "watcher-shop", who: nm || "Guest-" + h.slice(0, 4), inbox: "fast-" + h.slice(0, 4) + (chat ? "c" : ""), day, fast: 1, rows: [], _m: 0 }, zen ? { world: "Zenith" } : {})); };
    for (const k of SEEN.keys) {
      if (k.zen !== zen || k.m <= nowMs - SHOW_S * 1000) continue;
      const d = doc(k.h, k.chat, k.nm); d._m = Math.max(d._m, k.m); ver = Math.max(ver, k.m);
    }
    for (const x of r.results || []) {
      if (!(x.posted > nowMs - SHOW_S * 1000)) continue;
      let row; try { row = JSON.parse(x.row); } catch (e) { continue; }
      if (zen !== (row.w === "Zenith")) continue;
      const d = doc(x.h, !!row.chat, x.nm);
      d._m = Math.max(d._m, x.posted); ver = Math.max(ver, x.posted);
      if (x.posted <= cut) continue;
      if (nowMs / 1000 - row.t > keep) continue;
      Object.defineProperty(row, "came", { value: row.f || x.posted });      // for the hold only: not listed, so never sent
      Object.defineProperty(row, "reads", { value: Array.isArray(row.y) ? row.y : [] });
      delete row.f; delete row.y; delete row.chat; d.rows.push(row);
    }
    const docs = Object.values(by).map((d) => { d.at = new Date(d._m).toISOString(); d.u = Math.floor(d._m / 1000); delete d._m; return d; });
    if (opts && opts.publicKeys) {
      const pk = {};
      for (const [key, d] of Object.entries(by)) { const h = d.src === "watcher-chat" ? key.slice(0, -1) : key; d.inbox = "pub-" + (pk[h] || (pk[h] = (await sha("fm-fastpub:" + h)).slice(0, 12))) + (d.src === "watcher-chat" ? "c" : ""); }
    }
    return { docs, ver: ver > cut ? ver : 0 };
  } catch (e) { return { docs: [], ver: 0 }; }
}
