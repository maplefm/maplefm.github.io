
// the Eastern day (daylight time included), as tools/ranks.py counts it
const ETF = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" });
function etDay(ms) { const d = ETF.format(new Date(ms)); return /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : new Date(ms - 5 * 3600e3).toISOString().slice(0, 10); }

// ---------------------------------------------------------------- daily stat accuracy report
// Once a day, from the board the pump uploads: which items show a base stat our item list doesn't have (so the list
// can be fixed), how many hovers were thrown out as another item's popup, and how many requirement lines were read
// as bonuses. The owner gets a DM only when the report has something new in it.
const SIXK = ["ATT", "MATT", "STR", "DEX", "INT", "LUK", "WDEF", "ACC"];
const STATS = ["ATT", "MATT", "STR", "DEX", "INT", "LUK", "HP", "MP", "WDEF", "MDEF", "ACC", "AVOID", "SPEED", "JUMP"];

let DB = null;
export async function itemdb(env) {
  if (DB) return DB;
  const r = await fetch(env.ITEMDB_URL || "https://maplefm.gg/data/itemdb.json", { cf: { cacheTtl: 86400, cacheEverything: true } }).catch(() => null);
  const d = r && r.ok ? await r.json().catch(() => null) : null;
  DB = {};
  // a name can have two rows (Black Cat Gloves: the real 1082008 with its stats and an empty 1087027); the row with
  // stats wins, as on the board, or the report lists every stat of the item as missing (Nov 29 2026)
  if (d && d.items) d.items.forEach((x) => {
    const k = String(x[0]).toLowerCase(), base = x[7] && typeof x[7] === "object" ? x[7] : {};
    if (DB[k] && Object.keys(DB[k].base).length && !Object.keys(base).length) return;
    DB[k] = { kind: d.kinds[x[5]] || "", base };
  });
  return DB;
}

// the board may send a mostly-empty column as gaps and values ({g, v}); spread it back out to one value per row
export function densify(snap) {
  if (!snap || !snap.cols) return snap;
  Object.keys(snap.cols).forEach((k) => {
    const c = snap.cols[k];
    if (!c || Array.isArray(c)) return;
    const a = new Array(snap.n).fill(0); let at = -1;
    for (let q = 0; q < c.g.length; q++) { at += c.g[q]; a[at] = c.v[q]; }
    snap.cols[k] = a;
  });
  return snap;
}
export function auditSnapshot(snap, db) {
  densify(snap);
  const c = snap.cols || {}, w = snap.words || {}, n = snap.n || 0;
  const word = (k, i) => (c[k] && c[k][i] && w[k] ? w[k][c[k][i] - 1] : "");
  const missing = {}, foreign = {}, dropped = {}, byWho = {}, slotsOff = {}, copies = new Set(), six = {};
  let withStats = 0;
  for (let i = 0; i < n; i++) {
    const item = word("i", i); if (!item) continue;
    const x = c.x ? c.x[i] : 0, bad = c.xbad ? c.xbad[i] : 0, who = word("who", i);
    const e = db[item.toLowerCase()];
    if (!e || !/^Equip/.test(e.kind)) continue;
    // An unscrolled copy reading exactly 6 off base (owner, Dec 8 2026). The board trusts a drop's roll up to 5 off
    // (on a base of 40 or more) and leaves anything further out of prices as a misread. The owner believes 6 may
    // exist: each one is listed for him to check in game, and nothing changes until he confirms one.
    [x, bad].forEach((y) => {
      if (!y || typeof y !== "object" || y._why === "other item" || y.UP !== 0 || e.base.SLOTS == null || y.SLOTS !== e.base.SLOTS) return;
      SIXK.forEach((k) => {
        const b0 = y[k + "_b"] != null ? y[k + "_b"] : e.base[k];
        if (!(b0 >= 40) || typeof y[k] !== "number" || Math.abs(y[k] - b0) !== 6) return;
        const seller = word("s", i), key = item + "|" + k + "|" + y[k] + "|" + seller.toLowerCase();
        if (!six[key]) six[key] = { item, stat: k, base: b0, read: y[k], seller, price: c.p ? c.p[i] : 0, by: who, reads: 0 };
        six[key].reads++;
      });
    });
    if (x && typeof x === "object") {
      withStats++;
      // a stat kept on the board that our item list doesn't carry as a base: the list may be missing it
      // A read without the game's own base in brackets only counts when the copy is unscrolled (no scroll passed, every
      // slot left): on a scrolled copy the number is the scrolls' gain, and the report listed Pansy Earrings LUK 4, 6,
      // 8 and 10 and Squishy Shoes SPEED 3 and 5 as missing bases when every one was a scrolled copy (Nov 29 2026)
      const clean = x.UP === 0 && e.base.SLOTS != null && x.SLOTS === e.base.SLOTS;
      STATS.forEach((k) => {
        if (!x[k] || e.base[k] != null) return;
        if (x[k + "_b"] == null && !clean) return;
        const b = x[k + "_b"] != null ? x[k + "_b"] : x[k];
        if (b !== x[k]) return;                       // a roll on top of a base we don't know isn't evidence of the base
        // one copy seen again and again is one read: Blue Jester "3 reads" was one listing hovered three times
        const key = item + "|" + k + "|" + b, copy = key + "|" + word("s", i).toLowerCase() + "|" + (c.p ? c.p[i] : 0);
        if (copies.has(copy)) return; copies.add(copy);
        missing[key] = (missing[key] || 0) + 1;
      });
    }
    if (bad && typeof bad === "object" && bad._why === "slots") { slotsOff[item] = (slotsOff[item] || 0) + 1; continue; }
    if (bad && typeof bad === "object") {
      if (x == null || x === 0) { foreign[item] = (foreign[item] || 0) + 1; if (who) byWho[who] = (byWho[who] || 0) + 1; }
      else STATS.forEach((k) => { if (bad[k] && !(x && x[k])) { const key = item + "|" + k + " " + bad[k]; dropped[key] = (dropped[key] || 0) + 1; } });
    }
  }
  const top = (o, m) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, m);
  return {
    withStats,
    missing: top(missing, 40).filter((x) => x[1] >= 3).map(([k, v]) => { const [item, stat, b] = k.split("|"); return { item, stat, base: +b, reads: v }; }),
    foreign: top(foreign, 15).map(([item, v]) => ({ item, reads: v })),
    dropped: top(dropped, 15).map(([k, v]) => ({ what: k.replace("|", ": "), reads: v })),
    scanners: top(byWho, 5).map(([who, v]) => ({ who, foreign: v })),
    slotsOff: top(slotsOff, 15).map(([item, v]) => ({ item, reads: v })),
    six: Object.values(six).sort((a, b) => b.reads - a.reads).slice(0, 40),
  };
}

export async function statReport(env, opts) {
  opts = opts || {};
  const day = etDay(Date.now());
  if (!opts.force && (await env.ACCOUNTS.get("stataudit:day")) === day) return { skipped: "done today" };
  // after 8 AM Eastern, once the night's scans are in, so it's ready for the 8:30 morning summary
  if (!opts.force && +new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", hour: "numeric", hourCycle: "h23" }).format(new Date()) < 8) return { skipped: "too early" };
  const gz = await env.ACCOUNTS.get("snap:board.gz", "arrayBuffer");
  const body = gz ? await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream("gzip"))).text() : await env.ACCOUNTS.get("snap:board");
  if (!body) return { skipped: "no board" };
  let snap; try { snap = JSON.parse(body); } catch (e) { return { error: "bad board" }; }
  const rep = auditSnapshot(snap, await itemdb(env));
  rep.day = day;
  await env.ACCOUNTS.put("stataudit:day", day);
  await env.ACCOUNTS.put("stataudit:last", JSON.stringify(rep));
  // only what's new since the last report goes in the DM
  const seen = new Set((await env.ACCOUNTS.get("stataudit:seen", "json")) || []);
  const fresh = rep.missing.filter((m) => !seen.has(m.item + "|" + m.stat));
  const foreignN = rep.foreign.reduce((a, f) => a + f.reads, 0);
  const lines = [];
  if (fresh.length) lines.push("**Base stats our item list is missing** (kept on the board because several reads agree):\n" + fresh.slice(0, 12).map((m) => "1. " + m.item + ": " + m.stat + " " + m.base + " (" + m.reads + " reads)").join("\n"));
  if (foreignN >= 5) lines.push("**Hovers thrown out as another item's popup:** " + foreignN + " (" + rep.foreign.slice(0, 5).map((f) => f.item + " " + f.reads).join(", ") + ")" + (rep.scanners.length ? "\nMost from: " + rep.scanners.map((s) => s.who + " " + s.foreign).join(", ") : ""));
  // one line per copy, once: the same listing seen again tomorrow isn't news
  const sixKey = (m) => "six|" + m.item + "|" + m.stat + "|" + m.read + "|" + String(m.seller).toLowerCase();
  const sixNew = (rep.six || []).filter((m) => !seen.has(sixKey(m)));
  if (sixNew.length) lines.push("**Unscrolled copies reading 6 off base** (left out of prices as misreads; if one is real in game, say so and the limit goes to 6):\n" + sixNew.slice(0, 10).map((m) => "1. " + m.item + ": " + m.stat + " " + m.read + ", base " + m.base + " (" + (m.read > m.base ? "+6" : "-6") + "), seller " + (m.seller || "?") + (m.price ? ", " + Number(m.price).toLocaleString() + " mesos" : "") + (m.by ? ", scanned by " + m.by : "") + (m.reads > 1 ? ", read " + m.reads + " times" : "")).join("\n"));
  const slotsN = rep.slotsOff.reduce((a, f) => a + f.reads, 0);
  if (slotsN >= 3) lines.push("**Upgrades-left reads that can't be right, set aside:** " + slotsN + " (" + rep.slotsOff.slice(0, 6).map((f) => f.item + " " + f.reads).join(", ") + ")");
  // accuracy of every source, from the pump's hourly report: only a source under 99% (or a cross-check under half)
  // goes in the DM, with the counts that put it there
  const acc = opts.acc ? await opts.acc().catch(() => null) : null;
  if (acc && acc.sources) {
    rep.accuracy = { made: acc.made, off: acc.off || [] };
    const off = (acc.off || []).filter((w) => !/cross-check/.test(w));
    if (off.length) lines.push("**Sources under 99% accurate** (last " + (acc.hours || 24) + " hours, rows the board holds back as likely wrong):\n" + off.map((w) => {
      const c = acc.sources[w] || {};
      return "1. " + w + ": " + (100 * (c.accuracy || 0)).toFixed(2) + "% (" + (c.wrong || 0) + " of " + (c.rows || 0).toLocaleString() + " rows: " + ["low", "stack"].filter((k) => c[k]).map((k) => c[k] + " " + k).join(", ") + ")";
    }).join("\n"));
    const cx = (acc.off || []).filter((w) => /cross-check/.test(w)).map((w) => w.replace(" (cross-check)", ""));
    if (cx.length) lines.push("**Cross-check under half:** " + cx.map((w) => { const x = (acc.cross || {})[w] || {}; return w + " " + x.matched + " of " + x.compared + " rows seen by another scanner"; }).join(", "));
  } else if (opts.acc) lines.push("**Accuracy report missing:** the pump's data/accuracy.json couldn't be read, so accuracy wasn't checked today.");
  if (!lines.length) return Object.assign({ dm: false }, rep);
  fresh.forEach((m) => seen.add(m.item + "|" + m.stat)); sixNew.forEach((m) => seen.add(sixKey(m)));
  await env.ACCOUNTS.put("stataudit:seen", JSON.stringify([...seen].slice(-2000)));
  const sent = opts.dm ? await opts.dm("Stat accuracy report, " + day + "\n\n" + lines.join("\n\n") + "\n\nNothing here changes prices on its own: impossible stats and likely-wrong prices are already kept off the board.") : 0;
  return Object.assign({ dm: !!sent }, rep);
}
