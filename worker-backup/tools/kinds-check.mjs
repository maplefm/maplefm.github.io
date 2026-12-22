// Does the backup know every kind of record the live stores hold? Read only: names, never a value (Dec 22 2026).
//   npx wrangler kv key list --namespace-id ID --remote > keys.json
//   npx wrangler d1 execute NAME --remote --json --command "SELECT name, sql FROM sqlite_master WHERE type = 'table'" > tables.json
//   node worker-backup/tools/kinds-check.mjs keys.json tables.json        then delete the two files
// keys.json holds account ids. What this prints doesn't: counts per known kind, and for an unknown record only the part of
// its name before the first ":" (all of it when it has none), every digit shown as #.
import { readFileSync } from "node:fs";
import { keyKind, tableKind } from "../src/kinds.js";
const read = (f) => { const b = readFileSync(f), s = b[0] === 0xff && b[1] === 0xfe ? b.toString("utf16le") : b.toString("utf8"), i = s.search(/\[\s*(\{|\])/); return JSON.parse(s.slice(i, s.lastIndexOf("]") + 1)); };
const count = new Map(), odd = new Map(), up = (m, k) => m.set(k, (m.get(k) || 0) + 1);
for (const { name } of read(process.argv[2])) { const [p, kind] = keyKind(name); if (kind === "unknown") up(odd, name.split(":")[0].replace(/\d/g, "#").slice(0, 24)); else up(count, kind + "  " + p); }
for (const [k, n] of [...count].sort()) console.log(k.padEnd(28) + n);
console.log("kinds of record the backup doesn't know: " + ([...odd].map(([k, n]) => k + " (" + n + ")").join(", ") || "none"));
if (process.argv[3]) { const t = read(process.argv[3])[0].results; console.log("tables: " + t.length + ", not known: " + (t.filter((x) => tableKind(x.name) === "unknown").map((x) => x.name).join(", ") || "none") + ", copied ones without a row number: " + (t.filter((x) => tableKind(x.name) === "copy" && /WITHOUT\s+ROWID/i.test(x.sql || "")).map((x) => x.name).join(", ") || "none")); }
