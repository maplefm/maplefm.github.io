// Opens stored scan, stream or raw-post copies with the owner's recovery key: no GitHub, no Worker, no other secret.
//   node tools/keycopy/open-backup.mjs SEALED.json OUT_DIR FILE.enc [FILE.enc ...]
// FILEs keep the names they have in the store. The recovery key is asked for and not shown (or piped in on stdin). It
// writes one readable .jsonl per file and never prints a key. Existing files in OUT_DIR are not replaced.
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { basename, join } from "node:path";
import { openSealed, openStored } from "./keycopy.mjs";
const [sealed, out, ...files] = process.argv.slice(2);
const WORDS = { bad_recovery_key: "that isn't a complete recovery key", other_recovery_key: "this recovery key doesn't open the sealed copy", not_a_key_copy: "the first file isn't a sealed key copy", does_not_open: "does not open with this key", damaged: "damaged", not_a_copy: "not a stored copy", name_unknown: "needs its original file name" };
async function ask() {
  const i = process.stdin; let s = "";
  if (i.isTTY) { process.stderr.write("Recovery key (not shown): "); i.setRawMode(true); }
  for await (const c of i) { s += c; if (s.includes("\u0003")) process.exit(130); if (i.isTTY && /[\r\n]/.test(s)) break; }
  if (i.isTTY) { i.setRawMode(false); process.stderr.write("\n"); }
  return s;
}
if (!files.length) { console.error("usage: open-backup.mjs SEALED.json OUT_DIR FILE.enc ..."); process.exit(2); }
let key, failed = 0;
try { key = await openSealed(JSON.parse(readFileSync(sealed, "utf8")), await ask()); } catch (e) { console.error("stopped: " + (WORDS[e.message] || "the sealed copy could not be opened")); process.exit(1); }
mkdirSync(out, { recursive: true });
for (const f of files) {
  try { const lines = await openStored(key, basename(f), new Uint8Array(readFileSync(f))); writeFileSync(join(out, basename(f).replace(/\.gz\.enc$/, "")), lines.join("\n") + "\n", { flag: "wx" }); console.log(basename(f) + ": opened, " + lines.length + " lines"); }
  catch (e) { failed++; console.log(basename(f) + ": " + (e.code === "EEXIST" ? "already in the folder, left as it is" : WORDS[e.message] || "could not be opened")); }
}
process.exit(failed ? 1 : 0);
