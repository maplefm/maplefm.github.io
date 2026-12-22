// The members' head start is one policy, worker/src/hold.js. The board can't import it, so tools/bust.py copies its core into
// assets/board.js, and this fails when the two differ, when the built board is older, or when a time or the cut appears
// anywhere else as its own number. The approved times (owner, Dec 22 2026): 10 minutes from the post, 15 without one, 25 at most.
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import * as H from "../worker/src/hold.js";
const ROOT = new URL("..", import.meta.url).pathname, rd = (f) => readFileSync(ROOT + f, "utf8");
let bad = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) bad = 1; };
const core = (s) => { const a = s.indexOf("/* HOLD CORE"), z = s.indexOf("/* END HOLD CORE */"); return a < 0 || z < a ? "" : s.slice(a, z); };
const one = core(rd("worker/src/hold.js")), two = core(rd("assets/board.js"));
ok("the board carries the policy's core, letter for letter (else run tools/bust.py)", one.length > 2000 && one === two, [one.length, two.length]);
ok("each file has it once", [rd("worker/src/hold.js"), rd("assets/board.js")].every((s) => s.split("/* HOLD CORE").length === 2));
ok("the times are the approved ones: 10, 15 and 25 minutes, posts stop at 12", H.HOLD_S === 600 && H.WAIT_S === 900 && H.MAX_S === 1500 && H.WIN_S === 720, [H.HOLD_S, H.WAIT_S, H.MAX_S, H.WIN_S]);
ok("a post accepted at the last second still ends at 25 minutes, never later", (() => { for (let s = 0; s <= 3000; s += 1) { const e = H.holdEnd(1e6, { sent: 1e6 + s, maybe: 0 }, { asof: 1e6 + 5000, gaps: [] }); if (e > 1e6 + H.MAX_S || (s <= H.WAIT_S && e - (1e6 + s) !== H.HOLD_S)) return false; } return true; })());
ok("the pump's jobs read the same numbers", execFileSync("python3", ["-c", "import sys; sys.path.insert(0, sys.argv[1]); import hold; print(hold.HOLD_S, hold.WAIT_S, hold.WIN_S, hold.DEAL_OFF)", ROOT + "tools"], { encoding: "utf8" }).trim() === [H.HOLD_S, H.WAIT_S, H.WIN_S, 1 - H.DEAL_CUT].join(" "));
const uses = { "tools/discord.py": /\bhold\.ask\(/, "tools/hunt.py": /\bhold\.ask\(/, "tools/hold.mjs": /worker\/src\/hold\.js/, "worker/src/index.js": /from "\.\/hold\.js"/ };
for (const f in uses) ok(f + " asks the policy", uses[f].test(rd(f)));
console.log(bad ? "failed" : "all passed"); process.exit(bad);
