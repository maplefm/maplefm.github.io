#!/usr/bin/env node
// Training prototype: freeze a public data snapshot so the prototype and its tests give the same answer every run.
// Reads only public files: the live branch's world.json and price summaries, and main's data/mobs.json and trainruns.json.
// Prices are cut down to what the training page needs. Usage: node proto/training/tools/snapshot.cjs <dir with the live files>
const fs = require("fs"), path = require("path");
const src = process.argv[2], out = path.join(__dirname, "..", "data"), root = path.join(__dirname, "..", "..", "..");
if (!src) { console.error("usage: snapshot.cjs <dir holding world.json, summary-public.json, summary-zenith-public.json>"); process.exit(2); }
const rd = f => JSON.parse(fs.readFileSync(f, "utf8"));
function prices(file, world) {
  const s = rd(path.join(src, file)), items = {};
  for (const r of s.rows || []) {
    if (!r || !r.item || !(r.typ > 0)) continue;
    items[r.item] = { typ: r.typ, lo: r.lo ?? null, hi: r.hi ?? null, n: r.n || 0, sales: r.salesN || 0, vol: r.vol || 0, basis: r.basis || "", conf: r.conf || "", equip: !!r.equip };
  }
  return { schema: "clubfm.proto.prices/1", world, at: new Date(s.at).toISOString(), source: "live branch data/" + file + " (public, after the members' hold)", items };
}
// thread 04's model reads the public summary rows themselves: keep only the fields its valuation uses (its
// create() comment and tests/training-model.cjs). daily is only read for its length, so its values are zeroed.
function summary(file) {
  const s = rd(path.join(src, file)), rows = [];
  for (const r of s.rows || []) {
    if (!r || !r.item || !(r.typ > 0)) continue;
    const x = { item: r.item, typ: r.typ, lo: r.lo ?? null, salesN: r.salesN || 0, n: r.n || 0, conf: r.conf || "", basis: r.basis || "", check: !!r.check, equip: !!r.equip };
    if (r.kind) x.kind = r.kind; if (r.cat) x.cat = r.cat;
    if (Array.isArray(r.lad)) { const lad = r.lad.map(g => [g[0], (g[1] || []).filter(q => q[0] === "Clean" && q[1] === "sold")]).filter(g => g[1].length); if (lad.length) x.lad = lad; }
    if (Array.isArray(r.dailyC) && r.dailyC.length) x.dailyC = r.dailyC.slice(-7);
    else if (Array.isArray(r.daily) && r.daily.length) x.daily = r.daily.map(() => 0);
    rows.push(x);
  }
  return { at: s.at, source: "live branch data/" + file + " (public, after the members' hold), trimmed", rows };
}
fs.mkdirSync(out, { recursive: true });
const w = rd(path.join(src, "world.json"));
fs.writeFileSync(path.join(out, "world.json"), JSON.stringify(w));
fs.writeFileSync(path.join(out, "prices-windia.json"), JSON.stringify(prices("summary-public.json", "Windia")));
fs.writeFileSync(path.join(out, "prices-zenith.json"), JSON.stringify(prices("summary-zenith-public.json", "Zenith")));
fs.writeFileSync(path.join(out, "summary-windia.json"), JSON.stringify(summary("summary-public.json")));
fs.writeFileSync(path.join(out, "summary-zenith.json"), JSON.stringify(summary("summary-zenith-public.json")));
// NPC sell prices (game data): [name, id, level, job, 0, kind, NPC price]. The model takes the first row for a name,
// so keep each name's first row, then drop the ones without a price (a missing name and a 0 price read the same)
const idb = rd(path.join(root, "data", "itemdb.json")), firstRow = {};
(idb.items || []).forEach(r => { if (r && r[0] && !(r[0] in firstRow)) firstRow[r[0]] = r; });
fs.writeFileSync(path.join(out, "itemdb.json"), JSON.stringify({ source: "main data/itemdb.json (game data via maplestory.io), first row per name, rows with an NPC price", items: Object.values(firstRow).filter(r => r[6] > 0) }));
fs.copyFileSync(path.join(root, "data", "mobs.json"), path.join(out, "mobs.json"));
fs.copyFileSync(path.join(root, "data", "trainruns.json"), path.join(out, "trainruns.json"));
fs.writeFileSync(path.join(out, "SNAPSHOT.json"), JSON.stringify({ taken: new Date().toISOString(), world_built: w.built, files: fs.readdirSync(out).filter(f => f !== "SNAPSHOT.json") }, null, 1));
console.log("snapshot written to", out);
