#!/usr/bin/env node
// Turns thread 06's game database export into the page's record file, data/records.json. It reads the public layer
// (schema gamedb.public/1, Cycle 4: only sources cleared for public use, each with its credit) when present, else the
// full Cycle 3 export (gamedb/0.x). A fact marked "review" (newer evidence being checked) keeps its value and is shown
// as being rechecked.
// Game facts, links, sources and confidence come from the export unchanged. Three layers are added on top and kept
// apart, as the database design asks (game facts, market observations and calculations are separate):
//   market  - public market summaries (after the members' hold), as OBSERVED facts with date and sample size
//   patches - one record per update in tools/gamepatch.json, linked to what it changed (the export's history rows)
//   calc    - a few worked-out figures, each never above its weakest input
// Nothing is fetched.  node proto/gameinfo/tools/import-gamedb.cjs
"use strict";
const fs = require("fs"), path = require("path"), zlib = require("zlib");
const D = path.join(__dirname, "..", "data");
// the public layer when thread 06 provides one (what a public page would get), else the single Cycle 3 export
// GAMEDB_FILE=<path> reads another export (the full Cycle 3 one still holds open conflicts, which the public layer leaves out)
const PUB = path.join(D, "gamedb/gamedb-public.json.gz"), DBFILE = process.env.GAMEDB_FILE || (fs.existsSync(PUB) ? PUB : path.join(D, "gamedb/gamedb-current.json.gz"));
const db = JSON.parse(zlib.gunzipSync(fs.readFileSync(DBFILE)));
const hist = zlib.gunzipSync(fs.readFileSync(path.join(D, "gamedb/history.jsonl.gz"))).toString().split("\n").filter(Boolean).map(JSON.parse);
const patches = JSON.parse(fs.readFileSync(path.join(D, "gamepatch.json"), "utf8")).patches;
const market = { windia: JSON.parse(fs.readFileSync(path.join(D, "summary-windia.json"), "utf8")), zenith: JSON.parse(fs.readFileSync(path.join(D, "summary-zenith.json"), "utf8")) };
if (!/^gamedb\/0\.|^gamedb\.public\/1$/.test(db.schema)) throw new Error("expected gamedb/0.x or gamedb.public/1, got " + db.schema);
const PUBLIC = db.schema === "gamedb.public/1";
if (PUBLIC) {   // the public layer lists classes strongest first, without ranks; it has no open-conflict list (none are public)
  db.confidence_classes.forEach((c, i, a) => { if (c.rank == null) c.rank = a.length - i; });
  db.conflicts = db.conflicts || [];
  for (const e of Object.values(db.entities)) for (const f of Object.values(e.facts)) if (f && f.review) f.flags = (f.flags || []).concat("review");
  db.sources.forEach(s => { s.licence = s.licence || s.credit || undefined; s.approval = s.approval || "approved"; s.kind = s.kind || "source"; });
}

// the live site's address rules, so a record keeps today's URL (/monster/<slug>/, /quest/<slug>/, /item/<slug>/)
const slug = s => String(s).toLowerCase().replace(/'/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "x";
const itemSlug = s => String(s).toLowerCase().replace(/%/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "x";
const TYPE = { mob: "monster" };                       // the export's type -> the page's word
const RANK = {}; db.confidence_classes.forEach(c => { RANK[c.class] = c.rank; });
const weakest = cs => cs.reduce((a, c) => RANK[c] < RANK[a] ? c : a);

// ---- route keys: type + slug, the id added when two records of a type share a name (worldpages.quest_slugs does the same)
const ids = Object.keys(db.entities), seen = {}, ROUTE = {};
const base = id => { const e = db.entities[id], t = TYPE[e.type] || e.type; return t + ":" + (t === "item" ? itemSlug(e.name) : slug(e.name)); };
ids.forEach(id => { const b = base(id); seen[b] = (seen[b] || 0) + 1; });
// quests: every duplicate gets its id, as the live quest pages do. Other kinds: the record with the lowest game id keeps
// the plain address (the one today's item pages use), the others get their id added.
const gnum = id => { const g = db.entities[id].game_id; return typeof g === "number" ? g : Infinity; }, keeper = {};
ids.forEach(id => { const b = base(id); if (seen[b] > 1 && (!keeper[b] || gnum(id) < gnum(keeper[b]))) keeper[b] = id; });
ids.forEach(id => { const b = base(id), e = db.entities[id];
  ROUTE[id] = seen[b] === 1 || (keeper[b] === id && !b.startsWith("quest:")) ? b : b + "-" + (e.game_id != null ? e.game_id : id.split(":")[1].replace(/^cfm-/, "")); });

const E = {}, X = [];
const one = f => [f.v === undefined ? null : f.v, f.src, f.conf, f.note || "", f.ver || "", f.vs || "", f.flags || []];
for (const id of ids) {
  const e = db.entities[id], k = ROUTE[id], t = k.split(":")[0];
  const r = E[k] = { t, n: e.name, s: k.slice(t.length + 1), id, gid: e.game_id, st: e.status, f: {}, h: [] };
  for (const [attr, f] of Object.entries(e.facts)) {
    if (attr === "name") continue;
    if (Array.isArray(f)) r.f[attr] = [f.map(x => x.v), f.map(x => x.src).join(" + "), "CONFLICTING", "sources disagree; no value chosen", f.map(x => x.ver).join(" / "), "", []];
    else r.f[attr] = one(f);
  }
}
for (const x of db.edges) X.push([ROUTE[x.s], x.t, ROUTE[x.d], x.p || {}, x.src, x.conf, x.flags || []]);
// an open conflict shows every value the sources give, so the page never quietly picks one
for (const c of db.conflicts) { const r = E[ROUTE[c.entity]]; if (!r || c.status !== "open") continue;
  const f = r.f[c.attr] || [null, "", "CONFLICTING", "", "", "", []];
  f[0] = c.values; f[2] = "CONFLICTING"; f[3] = "sources disagree (" + (c.independent ? "independent sources" : "both trace back to the same original report") + "); no value chosen"; r.f[c.attr] = f; }

// ---- patches layer
const PK = {};
for (const p of patches) {
  const k = "patch:" + p.version.replace(/\./g, "-"); PK[p.version] = k;
  E[k] = { t: "patch", n: "Update " + p.version, s: k.slice(6), id: "patch:" + p.version, gid: null, st: "current", h: [], f: {
    date: [p.date, "nexon-notes", "VERIFIED", "", p.version, "", []],
    notes: [p.source || null, "nexon-notes", p.source ? "VERIFIED" : "UNKNOWN", "", p.version, "", []],
    summary: [p.about ? p.about.split(/\. /)[0].replace(/\.$/, "") + "." : null, "nexon-notes", p.about ? "VERIFIED" : "UNKNOWN", "", p.version, "", []],
    in_game_files: [p.version === db.newest_patch ? "Not yet" : "Yes", "io-mcw", "VERIFIED", p.version === db.newest_patch ? "maplestory.io still serves data set 1.2; values come from Nexon's notes until it updates" : "", "", "", []]
  } };
}
for (const h of hist) { const k = ROUTE[h.entity], pk = PK[h.new_ver]; if (!k || !pk) continue;
  E[k].h.push([h.attr, h.old, h.new, pk]); X.push([pk, "changed", k, { attr: h.attr }, "nexon-notes", "VERIFIED", []]); }
// changes Nexon states that could not be applied (no per-level table): the values shown are from before the update
for (const p of patches) for (const [label, why] of Object.entries(p.skills_not_applied || {})) for (const gid of (label.match(/\d{7}/g) || [])) {
  const k = ROUTE["skill:" + gid]; if (!k) continue;
  E[k].f.update_status = ["changed in " + p.version + ": " + why, "nexon-notes", "OUTDATED", "the per-level values on this page are from before " + p.version, p.version, "", ["overlay"]];
  X.push([PK[p.version], "changed", k, { attr: "not applied" }, "nexon-notes", "OUTDATED", []]);
}
// records the export marks provisional because they come from the newest notes or a client reading
for (const r of Object.values(E)) if (r.st === "provisional" && r.t !== "patch") { const pk = PK[db.newest_patch]; if (pk && !X.some(x => x[0] === pk && x[2] === r.t + ":" + r.s)) X.push([pk, "added", r.t + ":" + r.s, {}, "nexon-notes", "PROVISIONAL", []]); }

// ---- market layer (public summaries; names matched exactly to item records)
const BYNAME = {}; for (const r of Object.values(E)) if (r.t === "item" && !BYNAME[r.n]) BYNAME[r.n] = r;
const mAt = w => new Date(market[w].at).toISOString().slice(0, 10);
let priced = 0;
for (const w of ["windia", "zenith"]) for (const row of market[w].rows) { const r = BYNAME[row.item]; if (!r) continue;
  const v = row.typ || row.lo; if (!v) continue;
  r.f["price_" + w] = [v, "market-" + w, "OBSERVED", (row.salesN ? row.salesN + (row.salesN === 1 ? " sale, " : " sales, ") : "") + row.n + (row.n === 1 ? " listing" : " listings") + " in the last " + row.basis + " (" + row.conf + ")", mAt(w), "", ["overlay"]]; priced++; }

// ---- calculated layer: never above its weakest input
function calc(inputs, v, note) {
  if (inputs.some(f => !f || f[0] == null) || v == null || (!Array.isArray(v) && !isFinite(v))) return [null, "cfm-calc", "UNKNOWN", "an input is unknown: " + note, "", "", ["overlay"]];
  const w = weakest(inputs.map(f => f[2])); return [v, "cfm-calc", RANK[w] >= RANK.CALCULATED ? "CALCULATED" : w, note, "", "", ["overlay"]];
}
for (const r of Object.values(E)) if (r.t === "monster") r.f.exp_per_1000_hp = calc([r.f.exp, r.f.hp], r.f.hp && r.f.hp[0] ? Math.round(r.f.exp[0] / r.f.hp[0] * 10000) / 10 : null, "EXP ÷ HP × 1,000");
for (const r of Object.values(E)) if (r.t === "map") {
  const sp = X.filter(x => x[1] === "spawns_on" && x[2] === r.t + ":" + r.s);
  if (!sp.length) continue;
  const lvs = sp.map(x => E[x[0]] && E[x[0]].f.lv).filter(Boolean);
  r.f.monster_levels = calc(lvs.concat(sp.map(x => [1, x[4], x[5]])), lvs.length === sp.length ? [Math.min(...lvs.map(f => f[0])), Math.max(...lvs.map(f => f[0]))] : null, "lowest and highest level of the monsters that spawn here");
}

const SRC = {}; for (const s of db.sources) SRC[s.id] = { name: s.name, kind: s.kind, url: s.url, licence: s.licence, approval: s.approval, notes: s.notes, credit: s.credit };
// ---- source policy of Dec 19 (owner decisions G1-G3, Cycle 4): MeowDB is an approved research source and nothing is
// hidden because of where it came from. Its records keep their own confidence (a drop with no rate stays "rate unknown",
// unconfirmed stays unconfirmed); only the old "hide this" marks and the old wording go. Applied here until thread 06's
// export carries the new policy itself; a source the export already marks approved is left alone.
const POLICY = { "prohibited-lineage": "approved research source (owner, Dec 19)", "research-only": "approved research source (owner, Dec 19)" };
const RENAME = { "legacy-reported-drops": "MeowDB: drops players reported, no rates (tools/drops_reported.json)",
  "itemdb-carried-stats": "MeowDB: equipment stats carried in the item database (tools/itemdb)" };
const OLDMARKS = new Set(["prohibited-lineage", "replace-from-approved-source", "research-only-source", "lineage-uncertain"]);
let relabelled = 0;
for (const [id, s] of Object.entries(SRC)) { if (POLICY[s.approval]) { s.approval = POLICY[s.approval]; relabelled++; } if (RENAME[id] && !PUBLIC) s.name = RENAME[id]; }
const strip = fl => (fl || []).filter(x => !OLDMARKS.has(x));
for (const x of X) x[6] = strip(x[6]);
for (const r of Object.values(E)) for (const f of Object.values(r.f)) f[6] = strip(f[6]);
SRC["market-windia"] = { name: "Club FM market scans, Windia (public summary after the members' hold)", kind: "observation", approval: "approved", notes: "as of " + mAt("windia") };
SRC["market-zenith"] = { name: "Club FM market scans, Zenith (public summary after the members' hold)", kind: "observation", approval: "approved", notes: "as of " + mAt("zenith") };
SRC["cfm-calc"] = { name: "Club FM calculation shown on the page", kind: "calculation", approval: "approved", notes: "never rated above its weakest input" };

const out = { schema: "clubfm.gameinfo.page/1", from: { schema: db.schema, built_at: db.built_at, newest_patch: db.newest_patch }, built: new Date().toISOString(),
  classes: db.confidence_classes, sources: SRC, e: E, x: X };
// trailing empty fields are left off each fact and link to keep the file small (the adapter reads missing as empty)
// sources, versions and classes are written as numbers into small lists (SRCS, VERS, CLS); "carried-forward" is 1, "current-version" 2
const SRCS = [], VERS = [], CLS = db.confidence_classes.map(c => c.class), ix = (list, v) => { let i = list.indexOf(v); if (i < 0) { i = list.length; list.push(v); } return i; };
const pack = a => { a = a.slice(); a[1] = ix(SRCS, a[1]); a[2] = CLS.indexOf(a[2]); if (a.length > 4) a[4] = a[4] === "" ? "" : ix(VERS, a[4]); if (a.length > 5) a[5] = a[5] === "carried-forward" ? 1 : a[5] === "current-version" ? 2 : ""; return a; };
const trim = a => { a = a.slice(); while (a.length > 3 && (a[a.length - 1] === "" || (Array.isArray(a[a.length - 1]) && !a[a.length - 1].length) || (a[a.length - 1] && typeof a[a.length - 1] === "object" && !Array.isArray(a[a.length - 1]) && !Object.keys(a[a.length - 1]).length))) a.pop(); return a; };
for (const r of Object.values(E)) { for (const k of Object.keys(r.f)) r.f[k] = trim(pack(r.f[k])); if (!r.h.length) delete r.h; if (r.gid == null) delete r.gid; if (r.st === "current") delete r.st; }
out.x = X.map(x => { const y = x.slice(); y[4] = ix(SRCS, y[4]); y[5] = CLS.indexOf(y[5]); if (!y[6].length) y.pop(); if (y.length === 6 && !Object.keys(y[3]).length) y[3] = 0; return y; });
out.lists = { src: SRCS, ver: VERS, cls: CLS };
fs.writeFileSync(path.join(D, "records.json"), JSON.stringify(out));
const dangling = X.filter(x => !E[x[0]] || !E[x[2]]).length;
const byType = {}; for (const r of Object.values(E)) byType[r.t] = (byType[r.t] || 0) + 1;
console.log(JSON.stringify({ records: Object.keys(E).length, links: X.length, dangling, by_type: byType, priced_facts: priced, history_rows: hist.length, from: db.schema, review_facts: Object.values(db.entities).reduce((n, e) => n + Object.values(e.facts).filter(f => f && f.review).length, 0), kb: Math.round(fs.statSync(path.join(D, "records.json")).size / 1024) }));
