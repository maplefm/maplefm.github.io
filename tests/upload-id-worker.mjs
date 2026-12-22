// The Worker's own upload id (Development Cycle 8): seq never repeats within one instance, even in one millisecond, and
// every upload gets its own u, which /inbox/simple puts on every part and the admin live feed groups by. No network.
// Run: node tests/upload-id-worker.mjs
import { readFileSync } from "node:fs";
import { nextUpload } from "../worker/src/upload.js";
const log = []; const ok = (n, c, note) => log.push((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : ""));
const T = 1797700000000;
const a = [nextUpload(T), nextUpload(T), nextUpload(T), nextUpload(T - 5), nextUpload(T + 100)];
ok("seq never repeats, even for uploads in one millisecond or a clock that steps back", new Set(a.map((x) => x.seq)).size === a.length, a.map((x) => x.seq).join(","));
ok("seq never goes backwards", a.every((x, i) => i === 0 || x.seq > a[i - 1].seq));
ok("seq stays a millisecond time (tools/inbox.py checks one)", a.every((x) => Number.isInteger(x.seq) && Math.abs(x.seq - T) < 1000));
ok("seq follows the clock when it moves on", a[4].seq === T + 100);
ok("every upload has its own u, 32 hex (what tools/inbox.py accepts)", new Set(a.map((x) => x.u)).size === a.length && a.every((x) => /^[0-9a-f]{32}$/.test(x.u)));
const src = readFileSync(new URL("../worker/src/index.js", import.meta.url), "utf8");
const simple = src.slice(src.indexOf("async function inboxSimple("), src.indexOf("// ---------------------------------------------------------------- the admin live feed"));
ok("/inbox/simple stamps uploads with nextUpload(), not Date.now()", /\{ seq, u \} = nextUpload\(\)/.test(simple) && !/seq = Date\.now\(\)/.test(simple));
ok("/inbox/simple puts u on every part", /ver: "simple\.2", seq, u, k,/.test(simple));
ok("the signed text is unchanged (old pumps still verify new posts)", /hmacHexKey\(key, \[sid, seq, k, parts\.length, parts\[k\]\]\.join\("\|"\)\)/.test(simple));
ok("the admin live feed groups parts by u too", /const gk = m\.id \+ "\|" \+ m\.seq \+ "\|" \+ \(m\.u \|\| ""\)/.test(src));
console.log(log.join("\n")); const bad = log.filter((l) => l.startsWith("FAIL")).length;
console.log(bad ? bad + " failed" : "all passed"); process.exit(bad ? 1 : 0);
