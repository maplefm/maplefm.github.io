// The pump's Python jobs ask the members' head start policy here (tools/hold.py runs this with node). The policy itself is
// worker/src/hold.js, the same file the server runs; nothing is decided in this one.
// stdin: { op, rows, summary: { rows, held, ... }, feed, now }, one answer per row on stdout.
//   post  may members be sent this listing now ({ start, ok }; row.line: a deal on its own line)
//   held  may the public not see it yet (true or false)
import { holdTable, holdPosts, isHeld, listings, looksOf, mayPost } from "../worker/src/hold.js";
let text = ""; for await (const c of process.stdin) text += c;
const q = JSON.parse(text), table = holdTable(q.summary), rec = holdPosts(q.feed, q.now);
if (rec && q.complete) rec.asof = q.now; // the pump's jobs run one after another, so right now the record on this disk is complete
const all = q.op === "post" ? null : listings([{ rows: q.rows }], q.now);
console.log(JSON.stringify(q.rows.map((r) => (q.op === "post" ? mayPost(r, table, rec, q.now, r.line) : isHeld(r, table, rec, q.now, 0, looksOf(all, r))))));
