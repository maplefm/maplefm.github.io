// /data/live?after= streams only the uploads and day copies newer than the cut (Dec 8 2026: built whole in memory, it
// ran the Worker out on most calls).
import { pipeFile } from "../worker/src/index.js";
import { holdTable, holdPosts } from "../worker/src/hold.js";
let bad = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) bad = 1; };
const now = Date.now(), iso = (h) => new Date(now - h * 36e5).toISOString(), s = (h) => Math.floor((now - h * 36e5) / 1000);
const docs = [
  { at: iso(50), src: "watcher-shop", rows: [{ t: s(50), i: 'A "quoted" ],"who" {x}', p: 1 }], who: "old day", inbox: "aaaa", day: "d", u: s(40), ver: "1" },
  { at: iso(50), src: "watcher-shop", rows: [{ t: s(50), i: "B", p: 2 }], who: "late row", inbox: "bbbb", day: "d", u: s(1), hv: { got: 1 } },
  { at: iso(3), src: "stream-shop", rows: [], by: "new upload" },
  { at: iso(90), src: "stream-shop", rows: [{ t: s(90), i: "C", p: 3 }], by: "old upload" },
  { at: iso(0.05), src: "watcher-shop", rows: [{ t: s(0.05), i: "Deal", p: 10 }, { t: s(0.05), i: "Fair", p: 100 }], who: "held", inbox: "cccc", day: "e", u: s(0.05) },
];
async function run(ak, hp) {
  let out = ""; const dec = new TextDecoder();
  await pipeFile(new Response(JSON.stringify(docs)), { write: async (b) => { out += dec.decode(b, { stream: true }); } }, new TextEncoder(), hp, null, ak);
  return JSON.parse(out);
}
const who = (a) => a.map((d) => d.who || d.by).join(",");
let g = await run(0, null); ok("no cut: every doc, unchanged", JSON.stringify(g) === JSON.stringify(docs), who(g));
g = await run(now - 30 * 36e5, null); ok("30 hours: new uploads and days with a late row, nothing else", who(g) === "late row,new upload,held", who(g));
g = await run(now + 1000, null); ok("nothing newer: an empty list", g.length === 0, g);
g = await run(now - 36e5 / 2, { table: holdTable({ rows: [{ item: "Deal", typ: 100 }, { item: "Fair", typ: 100 }] }), posts: holdPosts([], now / 1000) }); ok("a fresh deal is still held back", g.length === 1 && g[0].rows.length === 1 && g[0].rows[0].i === "Fair", g);
process.exit(bad);
