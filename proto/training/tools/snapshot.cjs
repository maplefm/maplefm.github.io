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
fs.mkdirSync(out, { recursive: true });
const w = rd(path.join(src, "world.json"));
fs.writeFileSync(path.join(out, "world.json"), JSON.stringify(w));
fs.writeFileSync(path.join(out, "prices-windia.json"), JSON.stringify(prices("summary-public.json", "Windia")));
fs.writeFileSync(path.join(out, "prices-zenith.json"), JSON.stringify(prices("summary-zenith-public.json", "Zenith")));
fs.copyFileSync(path.join(root, "data", "mobs.json"), path.join(out, "mobs.json"));
fs.copyFileSync(path.join(root, "data", "trainruns.json"), path.join(out, "trainruns.json"));
fs.writeFileSync(path.join(out, "SNAPSHOT.json"), JSON.stringify({ taken: new Date().toISOString(), world_built: w.built, files: fs.readdirSync(out).filter(f => f !== "SNAPSHOT.json") }, null, 1));
console.log("snapshot written to", out);
