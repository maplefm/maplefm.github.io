// The ranks ladder leaves the owner's partner off by the name the Worker files his scans under, not by an install tag
// in this public site (Dec 19 2026, P7). Runs the two lines from assets/board.js on made-up scans.
const fs = require("fs"), path = require("path");
const src = fs.readFileSync(path.join(__dirname, "..", "assets", "board.js"), "utf8");
const table = src.match(/\n\s*var OFF_LADDER_WHO = \{[^}]*\};/), fn = src.match(/\n\s*function offLadder\(s\) \{[^\n]*\}/);
let fails = 0;
const ok = (n, c, note) => { console.log((c ? "ok   " : "FAIL ") + n + (note ? " | " + note : "")); if (!c) fails++; };
ok("board.js has the name table and the rule", !!(table && fn));
if (table && fn) {
  const offLadder = new Function(table[0] + fn[0] + "; return offLadder;")();
  const cases = [
    [{ who: "Partner", inbox: "9c9cabcd" }, true], [{ who: "VioletScanner", inbox: "fast-9c9cabcd" }, true],
    [{ who: "pebblo", inbox: "1a2b3c4d" }, false], [{ who: "Guest-9c9c", inbox: "9c9cabcd" }, false],
    [{ who: "partner" }, false], [{ who: "constructor" }, false], [{ who: "__proto__" }, false], [{}, false], [null, false],
  ];
  const bad = cases.filter(([s, want]) => offLadder(s) !== want);
  ok("the partner's scans are off the ladder, nobody else's (incl. a tag-only match and prototype names)", !bad.length, JSON.stringify(bad));
}
ok("no install-tag table in the site's code", !/OFF_LADDER\s*=\s*\{\s*"[0-9a-f]{4}"/.test(src) && !/OFF_LADDER\s*=\s*\{\s*"[0-9a-f]{4}"/.test(fs.readFileSync(path.join(__dirname, "..", "assets", "board.min.js"), "utf8")));
process.exit(fails ? 1 : 0);
