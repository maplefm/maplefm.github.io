// The members' head start (Dec 22 2026): THE policy, in one place. Everything that has to know "may the public see this
// listing yet?" runs this file:
//   the Worker     imports it (index.js: /data/fast, /data/live, Sold marks, the live feed page)
//   the board      tools/bust.py copies the CORE part below into assets/board.js; tests/hold-core.mjs fails if they differ
//   the pump jobs  tools/hold.py runs it with node (the deals post, big sales, the stat hunt list)
// Change a time or a rule here, run tools/bust.py, and nothing else.
//
// THE RULES
// 1. What is protected: an open listing 20% or more under the price it would be judged by. On equipment with its stats
//    read that is its own line's price (slots, passed scrolls, stats); on everything else the item's. The 20% is a little
//    wider than the 25% a Mega Deal needs, because prices move between two builds.
// 2. Protection belongs to the listing (seller, item, price), not to its price comparison. Once it has begun it is written
//    down (the private summary's "held") and only its own clock or the end of the listing ends it. A typical price that
//    moves, a line that disappears, stats read again differently: none of these releases it.
// 3. The clock. It begins at the first scan that showed the listing could be a deal. Seeing it again changes nothing.
//      Posted to members by minute 15:       public 10 minutes after Discord accepted the post. So 25 minutes at the most.
//      Not posted:                           public at minute 15. Posts stop at minute 12 (WIN_S); the 3 minutes between
//                                            are for the record of a last-moment post to get here.
//      Accepted after minute 15 (a stall):   it is public already, and nothing is taken back.
//      Discord gave no clear answer:         it may have arrived, so the listing is held as if it had, and it is never
//                                            posted twice. It never counts as sent.
//      Nobody can say yet whether it was
//      posted (the posting job has not
//      reported since minute 12, or was
//      restarted in between):                held until it reports, or until minute 25.
//    Exactly at the minute: public (now >= end). A post accepted exactly at minute 15 still counts.
// 4. One listing gets one protection. Two things start a new one, after the first has ended and only if members were never
//    sent it: it becomes a real deal (25% under), or its stats are read and it is a real deal on its own line.
// 5. A copy that sold is public at once, unless the same seller still has another at the same price under protection.
// 6. When in doubt it holds: no prices to judge by, a name the board doesn't know yet, or stats read only in part.
// 7. The server judges a listing by prices it knows were the newest when the listing reached us (SURE below). While it
//    can't know (GitHub doesn't answer, the prices stopped coming), a new listing waits, whatever it looks like, until
//    newer prices or an answer arrive, and never longer than 25 minutes after it first reached us.

/* HOLD CORE: copied into assets/board.js by tools/bust.py. Plain old JavaScript, no imports. */
var HOLD_S = 600;                // members have a posted deal to themselves this long
var WAIT_S = 900;                // not posted: public this long after the first scan
var WIN_S = 720;                 // no post later than this after the first scan
var HOLD_CUT = 0.8, DEAL_CUT = 0.75;      // could be a deal; is a deal
var MAX_S = WAIT_S + HOLD_S;     // nothing is held longer
// what a listing looked like: COULD be a deal, a REAL one on the item's price, a REAL one on its own line
var B_COULD = 1, B_ITEM = 4, B_LINE = 8;
// one player, one name: scanners mix up look-alike letters (I l i, rn m, vv w, v w, t f), as the board's own merge does
function holdSeller(s) { return String(s || "").toLowerCase().replace(/rn/g, "m").replace(/vv/g, "w").replace(/[l|]/g, "i").replace(/t/g, "f").replace(/v/g, "w"); }
function holdKey(s, i, p) { return holdSeller(s) + "|" + String(i || "").toLowerCase() + "|" + p; }
// e: what the listing's item is judged by { typ, hl: priced lines [price, slots left, scrolls passed, {stat: total}], top },
// none = unknown. u: price each. x: the stats read, if any
function holdBits(e, u, x) {
  if (!(u > 0)) return 0;
  if (!e) return B_COULD;
  var b = 0;
  function by(price, bit) { if (u < price * HOLD_CUT) b |= B_COULD; if (price > 0 && u <= price * DEAL_CUT + 1) b |= bit; }
  by(e.typ || 0, B_ITEM);
  if (x && typeof x === "object") {
    if (!e.hl) by(e.top || 0, B_LINE);
    else e.hl.forEach(function (l) {
      if ((x.SLOTS == null || x.SLOTS === l[1]) && (x.UP == null || x.UP === l[2]) && Object.keys(l[3] || {}).every(function (k) { return (x[k] || 0) === l[3][k]; })) by(l[0], B_LINE);
    });
  }
  return b;
}
// The members' own record of deals (data/discord_dealfeed*.json) as { posts, byPrice, asof, gaps }; null when it can't be
// read. A post is { sent, maybe, start }: sent is when Discord accepted it, maybe when it may have (no clear answer), start
// when the listing's protection began. ask: the price asked for the whole listing, when p is the price each. The entry without an item is the posting job's own report: asof, when it last ran
// and wrote down everything it posted; gaps, times it was restarted, when a post could have gone unrecorded.
function holdPosts(feed, nowS) {
  if (!Array.isArray(feed)) return null;
  var out = { posts: {}, byPrice: {}, asof: 0, gaps: [] };
  feed.forEach(function (d) {
    if (!d) return;
    if (!d.item) { if (d.asof) { out.asof = Math.max(out.asof, d.asof); out.gaps = out.gaps.concat(d.gaps || []); } return; }
    // queued for another world's channel and no receipt yet: it may have gone out at any moment until the Worker drops it
    var until = d.until || (d.t || 0) + WIN_S;
    var p = { sent: d.sent || 0, maybe: d.sent ? 0 : d.maybe || (d.oid && !(d.asked >= until) ? until : 0), start: d.start || 0 };
    if (!(p.sent || p.maybe) || nowS - (p.sent || p.maybe) >= 86400) return;
    [[out.posts, holdKey(d.s, d.item, d.ask || d.p)], [out.byPrice, holdKey(d.s, "", d.ask || d.p)]].forEach(function (m) {
      var was = m[0][m[1]];                                     // sent twice: the first one counts
      if (!was || (p.sent && (!was.sent || p.sent < was.sent)) || (!p.sent && !was.sent && p.maybe > was.maybe)) m[0][m[1]] = p;
    });
  });
  return out;
}
// when protection that began at start ends. rec: holdPosts(...)
function holdEnd(start, post, rec) {
  var open = start + WAIT_S, maybe = post ? post.maybe : 0;
  if (!rec) return start + MAX_S;
  if (post && post.sent) return post.sent <= open ? post.sent + HOLD_S : open;
  if (rec.asof < start + WIN_S) return start + MAX_S;
  rec.gaps.forEach(function (g) { if (g[0] < start + WIN_S && g[1] > start) maybe = Math.max(maybe, Math.min(g[1], start + WIN_S)); });
  return maybe && maybe <= open ? Math.max(open, maybe + HOLD_S) : open;
}
// when a listing's protection began, 0 for none. seen: its line in "held", [start, bits so far, copies open], or none.
// bits: what it looks like now. t: the scan that showed it
function holdStart(seen, post, bits, t, rec) {
  var s = seen ? seen[0] : 0;
  if (post) return post.start || s || Math.min(t, post.sent || post.maybe);
  if (!s) return bits ? t : 0;
  return (bits & (B_ITEM | B_LINE) & ~seen[1]) && t >= holdEnd(s, null, rec) ? t : s;
}
// the line to write down for a listing. A real deal that shows up after the posting window has closed is left out of the
// bits, so its own protection can begin once this one ends
function holdNote(seen, post, bits, t, open, rec) {
  var s = holdStart(seen, post, bits, t, rec); if (!s) return null;
  if (post) bits |= B_COULD | B_ITEM | B_LINE;
  else if (seen && s === seen[0] && t > s + WIN_S && t < holdEnd(s, null, rec)) bits &= B_COULD;
  return [s, (seen ? seen[1] : 0) | bits, open];
}
/* END HOLD CORE */
export { HOLD_S, WAIT_S, WIN_S, MAX_S, HOLD_CUT, DEAL_CUT, B_COULD, B_ITEM, B_LINE, holdSeller, holdKey, holdBits, holdPosts, holdEnd, holdStart, holdNote };

// ---------------------------------------------------------------- the same policy, asked about raw scan rows
const nameKeys = (n) => {
  const a = String(n || "").toLowerCase();
  const b = String(n || "").replace(/ Scroll: (Lesser|Intermediate|Greater|Chaos|Superior)$/, (m, t) => " Scroll " + ({ Lesser: "100%", Intermediate: "60%", Greater: "10%", Chaos: "Chaos", Superior: "Superior" })[t]).toLowerCase();
  return a === b ? [a] : [a, b];
};
// v: a world's private summary { at, rows, held, heldNames, heldOld }. null when there are no rows: everything fresh is then
// held. heldNames: names as scanned that the board tidied, to the name it shows. heldOld: sellers of a held listing that
// older scans had seen too, so those older rows are looked at as well
export function holdTable(v) {
  if (!v || !Array.isArray(v.rows) || !v.rows.length) return null;
  const items = new Map();
  for (const r of v.rows) {
    if (!r || !r.item) continue;
    const e = { typ: Math.max(r.typ || 0, r.typHead || 0), hl: Array.isArray(r.hl) ? r.hl : null,
      // a board saved before hl existed still has every line's price in rt
      top: Array.isArray(r.hl) ? 0 : Math.max(0, ...Object.values(r.rt || {}).map((x) => (x && x[0]) || 0)) };
    for (const k of nameKeys(r.item)) items.set(k, e);
  }
  const obj = (o) => Object.assign(Object.create(null), o && typeof o === "object" && !Array.isArray(o) ? o : {});
  return items.size ? { at: v.at || 0, items, held: obj(v.held), names: obj(v.heldNames), old: new Set(Array.isArray(v.heldOld) ? v.heldOld : []) } : null;
}
export function itemOf(name, table) {
  const n = String(name || "").toLowerCase();
  return table.items.get(n) || (table.names[n] && table.items.get(table.names[n])) || null;
}
// everything the policy knows about one row, or null when it has nothing to do with it. looks: what every open row of the
// same listing tells (listings below)
function look(r, table, rec, nowS, looks) {
  const names = nameKeys(r.i), n0 = String(r.i || "").toLowerCase(), e = table ? itemOf(r.i, table) : null;
  if (table && table.names[n0]) names.push(table.names[n0]);
  let seen = null, post = null;
  for (const n of names) {
    const k = holdKey(r.s, n, r.p);
    if (!seen && table && table.held[k]) seen = table.held[k];
    if (!post && rec && rec.posts[k]) post = rec.posts[k];
  }
  if (!post && rec && !e) post = rec.byPrice[holdKey(r.s, "", r.p)] || null;      // a name nobody knows: any post of this seller at this price
  const u = (r.p || 0) / Math.max(1, r.q || 1), plain = holdBits(e, u, null), bits = holdBits(e, u, r.x), last = seenLast(r, looks, nowS);
  // The clock of something the prices' own build hasn't written down runs from the first look that showed it, not from the
  // newest scan: when the listing first reached us, or, if its stats make it more of a deal, when they were first read
  const more = bits & ~plain & (plain & B_ITEM ? 0 : plain ? B_LINE : B_LINE | B_COULD);
  let since = looks.came;
  if (more) since = Math.max(since, Math.min(...[...looks.stats.values()].filter((v) => (holdBits(e, u, v.x) & more) === more).map((v) => v.at)));
  let t = last;
  if (table && since) t = Math.min(last, Math.max(Math.floor(since / 1000), seen ? holdEnd(seen[0], null, rec) : 0));
  const start = holdStart(seen, post, bits, t, rec);
  return start ? { start, seen, end: holdEnd(start, post, rec) } : null;
}
// the newest scan that showed the listing, whichever look it was (s)
const seenLast = (r, looks, nowS) => Math.min(Math.max(r.t || nowS, looks.last), nowS);
// a row without its own time has its upload's
const ownTime = (r, d, nowS) => (r && !r.t ? Object.assign({}, r, { t: Math.floor((Date.parse(d.at) || nowS * 1000) / 1000) }) : r);
// The open rows of upload documents, by listing: when it first reached us (ms, by any scanner), when it was last scanned (s) and every reading of its
// stats { at, x } with the first moment we had it. One listing can be several copies with stats of their own, and the same
// copy can be read differently: what one reading protects is protected for all of them (rule 2).
// more: what listings() found in other documents
export function listings(docs, nowS, more) {
  const m = new Map();
  for (const d of docs) if (d && Array.isArray(d.rows)) for (const r of d.rows) {
    if (!r || r.so || r.k === "b" || nowS - ownTime(r, d, nowS).t >= 2 * MAX_S) continue;      // (older looks change nothing)
    const k = holdKey(r.s, r.i, r.p), t = ownTime(r, d, nowS).t, came = r.came || t * 1000; let o = m.get(k);
    if (!o) { const e = more && more.get(k); m.set(k, o = { came, last: 0, stats: new Map() }); if (e) Object.assign(o, e, { stats: new Map(e.stats) }); }
    o.came = Math.min(o.came, came); o.last = Math.max(o.last, t);
    addReads(o.stats, r, came);
  }
  return m;
}
function addReads(stats, r, came) {
  const put = (at, x) => { const j = JSON.stringify(x), was = stats.get(j); if (!was || at < was.at) stats.set(j, { at, x }); };
  let own = r.x && JSON.stringify(r.x);
  for (const [at, x] of r.reads || []) { put(at, x); if (JSON.stringify(x) === own) own = null; }
  if (own) put(came, r.x);
  return stats;
}
// what listings() found about this row
export const looksOf = (all, r) => (all && nameKeys(r.i).map((n) => all.get(holdKey(r.s, n, r.p))).find(Boolean)) || undefined;
const alone = (r) => ({ came: r.came || 0, last: 0, stats: addReads(new Map(), r, r.came || 0) });
// the row once for each way it was read
const readings = (r, looks) => [r.x ? r : null, ...[...looks.stats.values()].map((v) => v.x)].map((x) => (x === r ? r : Object.assign({}, r, { x })));
// when a listing goes public (epoch seconds), 0 for "it was never protected"
export function heldUntil(r, table, rec, nowS, looks) {
  looks = looks || alone(r);
  const end = Math.max(0, ...readings(r, looks).map((y) => (look(y, table, rec, nowS, looks) || { end: 0 }).end));
  return end || (unsure(r, table, nowS) ? nowS + 60 : 0);      // unsure: ask again in a minute
}
// may the public not see this row yet? table: holdTable(...), rec: holdPosts(...), both of the row's own world
export function isHeld(r, table, rec, nowS, came, looks) {
  if (!r || r.k === "b") return false;
  looks = looks || alone(r);
  return readings(r, looks).some((y) => held(y, r, table, rec, nowS, came, looks));
}
// r: the row with one reading of its stats, own: as it came
function held(r, own, table, rec, nowS, came, looks) {
  // a row this old with nothing written down is public, whatever it looks like
  if (nowS - seenLast(r, looks, nowS) >= MAX_S && !(table && table.old.has(r.s))) return false;
  const h = look(r, table, rec, nowS, looks), first = own.came || came, from = looks.came ? Math.min(first, looks.came) : first;
  // nor is one that came 25 minutes ago while nobody could be sure of the prices, however often it is scanned again. Only
  // stats read after that, which make it a deal, protect it anew (rule 4)
  if (first && (!table || first > table.sure) && nowS * 1000 - from >= MAX_S * 1000 && !(table && h && h.start * 1000 >= from + MAX_S * 1000)) return false;
  if (!h) return unsure(own, table, nowS, came);
  if (nowS >= h.end) return false;
  return !r.so || !!(h.seen && h.seen[2] > 0);
}
// Rule 7. table.sure: the moment (ms) up to which these prices are known to have been the newest. Without it (the pump,
// which makes the prices itself) every listing is judged as it looks.
// named: when GitHub named the commit these prices were read at (0: it didn't). was: the table used until now.
const STALE_MS = 30 * 60e3;            // builds come every 6 to 9 minutes. Older prices than this prove nothing
export function holdSure(table, was, named, nowMs) {
  const made = table.at > 0 && table.at <= nowMs + 60e3 ? Math.min(table.at, nowMs) : 0;      // a date in the future is no date
  table.sure = Math.max((was && was.sure) || 0, made, named && made ? Math.min(named, made + STALE_MS) : 0);
  return table;
}
// r.came: when the listing first reached us (ms, fast.js), r.reads: every reading of its stats, [when, stats]; came: when its document did; with neither, its scan's own time
function unsure(r, table, nowS, came) {
  if (!table || table.sure == null || r.so) return false;
  const at = r.came || came || (r.t || nowS) * 1000;
  return at > table.sure;
}
// takes the held rows out of a list of upload documents, in place
export function holdDeals(docs, table, rec, nowMs, more) {
  if (!Array.isArray(docs)) return docs;
  const nowS = Math.floor((nowMs || Date.now()) / 1000), open = new Map();
  const own = (r, d) => ownTime(r, d, nowS), all = listings(docs, nowS, more);
  for (const d of docs) if (d && Array.isArray(d.rows)) d.rows = d.rows.filter((r) => {
    if (!r || r.so) return true;
    const o = own(r, d), k = holdKey(r.s, r.i, r.p), h = isHeld(o, table, rec, nowS, Math.max(Date.parse(d.at) || 0, (d.u || 0) * 1000), all.get(k)); if (h) open.set(k, Math.max(open.get(k) || 0, o.t));
    return !h;
  });
  // the same seller sold one at that price and still has another under protection: seen open in the same look, or later
  for (const d of docs) if (d && Array.isArray(d.rows)) d.rows = d.rows.filter((r) => !r || !r.so || !(open.get(holdKey(r.s, r.i, r.p)) >= own(r, d).t || isHeld(own(r, d), table, rec, nowS)));
  return docs;
}
// Stream reads don't say their world and come with Windia's scans. Windia's rule has been applied to doc already; this is
// Zenith's, for every row of a channel that isn't known as Windia's, and for one that Zenith knows as a listing of its own.
// windia: the channels placed in Windia (the archive's stream-worlds.json), null when nobody can say. Without Zenith's
// prices (table null) nobody can say what Zenith knows either: every row is asked. In place
export function holdStreams(doc, windia, table, rec, nowMs, more) {
  if (!doc || !Array.isArray(doc.rows)) return doc;
  const known = (r) => looksOf(more, r) || nameKeys(r.i).some((n) => { const k = holdKey(r.s, n, r.p); return (table && table.held[k]) || (rec && rec.posts[k]); });
  const all = table && windia && windia.has(doc.by) ? doc.rows.filter((r) => r && known(r)) : doc.rows, asked = new Set(all);
  const left = new Set(holdDeals([Object.assign({}, doc, { rows: all })], table, rec, nowMs, more)[0].rows);
  doc.rows = doc.rows.filter((r) => !asked.has(r) || left.has(r));
  return doc;
}
// may an upload document hold a protected row? at: its newest row's time in ms. Spares reading every old day
const SELLER_RE = /"s":"((?:[^"\\]|\\.)*)"/g;
export function mayHold(text, at, table, nowMs) {
  if (!(at <= nowMs - MAX_S * 1000)) return true;
  if (!table || !table.old.size) return false;
  SELLER_RE.lastIndex = 0;
  let m; while ((m = SELLER_RE.exec(text))) if (table.old.has(m[1].includes("\\") ? JSON.parse('"' + m[1] + '"') : m[1])) return true;
  return false;
}
// A player's Sold mark names a listing by seller, item and price each, and the list of marks is public. A mark on anything
// that seller has under protection stays out of it, and so does a young mark on something that could be a deal.
// k: "seller|item|price each"; worlds: [{ table, posts }, ...], every world's
export function markHeld(k, firstMs, worlds, nowMs) {
  const a = String(k || "").split("|"), i = a.slice(1, -1).join("|"), u = Number(a[a.length - 1]), nowS = Math.floor(nowMs / 1000);
  const pre = holdKey(a[0], i, "");
  return worlds.some(({ table, posts }) => {
    if (table && [...marked(table, posts, nowS)].some((x) => x.startsWith(pre))) return true;
    if (nowMs - firstMs >= MAX_S * 1000) return false;
    if (!table || firstMs > table.sure) return true;      // (no sure, as in the pump: never)
    const e = itemOf(i, table);
    return !!e && u < Math.max(e.typ, e.top, ...(e.hl || []).map((l) => l[0])) * HOLD_CUT;
  });
}
// every listing under protection right now, by key
const MARKED = new WeakMap();
function marked(table, rec, nowS) {
  const c = MARKED.get(table); if (c && c.nowS === nowS && c.rec === rec) return c.keys;
  const keys = new Set();
  for (const k in table.held) if (nowS < holdEnd(holdStart(table.held[k], rec && rec.posts[k], 0, 0, rec), rec && rec.posts[k], rec)) keys.add(k);
  if (rec) for (const k in rec.posts) { const p = rec.posts[k]; if (nowS < holdEnd(p.start || p.sent || p.maybe, p, rec)) keys.add(k); }
  MARKED.set(table, { nowS, rec, keys });
  return keys;
}
// may members be sent this listing now, and when did its protection begin? For the posting job (tools/hold.py): nothing is
// posted once 12 minutes of a listing's protection have gone. line: judged on its own line
export function mayPost(r, table, rec, nowS, line) {
  const names = nameKeys(r.i), k = names.map((n) => holdKey(r.s, n, r.p)).find((x) => table && table.held[x]);
  const start = holdStart(k ? table.held[k] : null, null, line ? B_LINE : B_ITEM, Math.min(r.t || nowS, nowS), rec);
  return { start, ok: nowS <= start + WIN_S };
}
