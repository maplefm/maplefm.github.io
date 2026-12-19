// The morning summary's equipment-stats field (Nov 30 2026): overall, per tool, and each scanner over the bar by name
// with its items. Run: node tests/unread-audit-worker.mjs
import { unreadLines } from "../worker/src/index.js";
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const h = { bars: { unread: 0.5, min_eq: 20 }, unread: { eq24: 9116, equnread24: 2344, rate24: 0.257, tools: { "FM Watcher 2026.11.21.1": { eq24: 3040, equnread24: 2344, unread_rate24: 0.771 }, "partner tool": { eq24: 6076, equnread24: 0, unread_rate24: 0 } } },
  scanners: { pebblo: { eq24: 1894, equnread24: 1483, unread_rate24: 0.783, equnread_items: { "Emerald Earrings": 45, "Work Gloves": 33 } }, Good: { eq24: 500, equnread24: 50, unread_rate24: 0.1, equnread_items: { X: 1 } }, Few: { eq24: 10, equnread24: 9, unread_rate24: 0.9 } } };
const t = unreadLines(h);
ok("overall line first", /^1\. 26% of 9,116 equipment rows had no stats read/.test(t), t);
ok("each tool with its rate", /partner tool: 0% unread of 6,076/.test(t) && /FM Watcher 2026\.11\.21\.1: 77% unread of 3,040/.test(t), t);
ok("a scanner over half unread named with its items", /\*\*pebblo\*\* 78% unread \(1483 of 1894\)\. Most: Emerald Earrings 45, Work Gloves 33/.test(t), t);
ok("under the bar or too few rows not named", !/Good|Few/.test(t), t);
ok("no health file, no field", unreadLines(null) === "" && unreadLines({}) === "");
process.exit(fails ? 1 : 0);
