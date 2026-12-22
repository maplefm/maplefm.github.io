// The members' head start (Dec 22 2026): one answer to "may a visitor see this listing yet?", used by every public route.
//
// A Mega Deal is judged against the copy's own line on equipment (its slots, its passed scrolls and its stats, priced
// from that line's own sales) and against the item's price on everything else. The board works both prices out once
// (assets/board.js: dealLine, dealish) and saves them in the private summary: typ, and hl, the priced lines. This file
// asks the same question of a raw row, so a listing that can be a Mega Deal is never public before its time.
// tests/held-public.py checks that the two agree, tests/hold-shared.mjs the routes.
//
// The clock starts at the first scan that showed it could be a deal, and seeing it again never restarts it. Posted: public
// 10 minutes after Discord accepted the post. Not posted 15 minutes after that first scan: public then, for good. So
// nothing is held past 25 minutes, whatever fails (WAIT_S + HOLD_S). A copy whose stats are read later and turn out to
// be a deal on its own line starts its own clock at that scan. The pump keeps the first scans in the private summary
// ("held": "seller|item|price" to seconds, with "|x" for a deal on the copy's own line).
// It holds when in doubt. No prices to judge by, a name the board doesn't know, or a copy whose line can't be told
// apart: the row waits out the head start like a deal, because late is better than early.

export const HOLD_S = 600;       // how long members have a deal to themselves, from the moment it is posted for them
export const WAIT_S = 900;       // not posted yet: held this long from the scan. Posts stop at 12 minutes (DEAL_WIN in
                                 // tools/discord.py) and reach the feed file and this Worker within 3, so past this none is coming
export const HOLD_CUT = 0.8;     // held from 20% under, a little wider than the 25% a deal needs (the same as the board)

const nameKeys = (n) => {
  const a = String(n || "").toLowerCase();
  const b = String(n || "").replace(/ Scroll: (Lesser|Intermediate|Greater|Chaos|Superior)$/, (m, t) => " Scroll " + ({ Lesser: "100%", Intermediate: "60%", Greater: "10%", Chaos: "Chaos", Superior: "Superior" })[t]).toLowerCase();
  return a === b ? [a] : [a, b];
};
// rows, first: a world's private summary rows and its "held". null when there are no rows: the caller then holds everything fresh.
export function holdTable(rows, first) {
  if (!Array.isArray(rows) || !rows.length) return null;
  const t = new Map();
  for (const r of rows) {
    if (!r || !r.item) continue;
    const e = { typ: Math.max(r.typ || 0, r.typHead || 0), equip: !!r.equip, hl: Array.isArray(r.hl) ? r.hl : null,
      // a board saved before hl existed still has every line's price in rt
      top: Array.isArray(r.hl) ? 0 : Math.max(0, ...Object.values(r.rt || {}).map((v) => (v && v[0]) || 0)) };
    for (const k of nameKeys(r.item)) t.set(k, e);
  }
  t.first = first && typeof first === "object" ? first : {};
  return t.size ? t : null;
}
// could this open listing be a deal, whatever its age? 2: on the copy's own line, 1: on the item's price, 0: no. r: a raw row { i, p, q, x }
export function dealish(r, table) {
  if (!table) return 1;
  const e = table.get(String(r.i || "").toLowerCase());
  if (!e) return 1;
  const unit = (r.p || 0) / Math.max(1, r.q || 1);
  if (!(unit > 0)) return 0;
  const x = r.x && typeof r.x === "object" ? r.x : null;
  if (x && (!e.hl ? unit < e.top * HOLD_CUT : e.hl.some(([price, left, passed, tot]) => unit < price * HOLD_CUT
    && (x.SLOTS == null || x.SLOTS === left) && (x.UP == null || x.UP === passed)
    && Object.keys(tot || {}).every((k) => (x[k] || 0) === tot[k])))) return 2;
  return unit < e.typ * HOLD_CUT ? 1 : 0;
}
const postKey = (s, i, p) => String(s || "").toLowerCase() + "|" + String(i || "").toLowerCase() + "|" + p;
// feed: the members' own record of deals (data/discord_dealfeed*.json). An entry counts from "sent", when Discord
// accepted the post; one without it was queued, refused or never answered, and starts nothing. null: it couldn't be read.
export function postTimes(feed) {
  if (!Array.isArray(feed)) return null;
  const m = new Map();
  for (const d of feed) if (d && d.item && d.sent) { const k = postKey(d.s, d.item, d.p); m.set(k, Math.max(m.get(k) || 0, d.sent)); }
  return m;
}
// when a listing that could be a deal goes public (epoch seconds): the same rule as the board's heldUntil
export function heldUntil(r, table, posts, nowS) {
  const k = postKey(r.s, r.i, r.p), t = r.t || 0, first = Math.min(t, (table && table.first[dealish(r, table) === 2 ? k + "|x" : k]) || t);
  if (!posts) return first + WAIT_S + HOLD_S;
  const at = posts.get(k) || 0, open = first + WAIT_S;
  return at && at <= open && nowS - at < 86400 ? at + HOLD_S : open;      // a post after it went public takes nothing back
}
// table: holdTable(...), posts: postTimes(...), both of the row's own world
export function isHeld(r, table, posts, nowS) {
  if (!r || r.so || r.k === "b") return false;
  return !(nowS - (r.t || 0) >= WAIT_S + HOLD_S) && !!dealish(r, table) && nowS < heldUntil(r, table, posts, nowS);
}
// takes the held rows out of a list of upload documents, in place
export function holdDeals(docs, table, posts, nowMs) {
  if (!Array.isArray(docs)) return docs;
  const now = nowMs || Date.now(), nowS = Math.floor(now / 1000), old = now - (WAIT_S + HOLD_S) * 1000;
  for (const d of docs) {
    if (!d || !Array.isArray(d.rows) || Date.parse(d.at) <= old) continue;     // nothing in an older upload is this fresh
    const at = Math.floor((Date.parse(d.at) || now) / 1000);                  // a row without its own time has its upload's
    d.rows = d.rows.filter((r) => !isHeld(r && !r.t ? Object.assign({}, r, { t: at }) : r, table, posts, nowS));
  }
  return docs;
}
// A player's Sold mark names a listing by seller, item and price, and the list of marks is public. A mark younger than
// the longest hold on something that could be a deal stays out of it: the mark came after the scan, so an older mark
// is on a listing that is already public. k: "seller|item|price each"; tables: every world's
export function markHeld(k, firstMs, tables, nowMs) {
  if (nowMs - firstMs >= (WAIT_S + HOLD_S) * 1000) return false;
  const a = String(k || "").split("|"), i = a.slice(1, -1).join("|"), u = Number(a[a.length - 1]);
  return tables.some((t) => {
    if (!t) return true;
    const e = t.get(i.toLowerCase());
    return !!e && u < Math.max(e.typ, e.top, ...(e.hl || []).map((l) => l[0])) * HOLD_CUT;
  });
}
