// Runs the defects thread's own checks of the approved designs on one browser engine.
// First copy overlay/ over a checkout of 3b2b0beb5 (PR 1039's head), then, from that checkout:
//   ENGINE=webkit|firefox|chromium NODE_PATH=$(npm root -g) node check.cjs [checkout]
// Emulated phones on a desktop engine: not a real iPhone.
const { spawn } = require("child_process"), path = require("path"), ROOT = path.resolve(process.argv[2] || "."), E = process.env.ENGINE || "webkit";
const JOBS = [["deals-list", "phone"], ["deals-list", "foldL"], ["deals-list", "desk"], ["phone-layout", "small,phone"], ["phone-layout", "phoneL,foldL"], ["phone-layout", "fold,tablet"], ["phone-layout", "desk"], ["sold-report", "phone"], ["sold-report", "desktop"]];
let bad = 0; const one = ([t, a]) => new Promise((done) => { let out = ""; const c = spawn("node", [path.join(ROOT, "tests", t + ".cjs"), a], { cwd: ROOT, env: Object.assign({}, process.env, { ENGINE: E, FIXTURE: "market-a", ROOT }) }); c.stdout.on("data", (d) => out += d); c.stderr.on("data", (d) => out += d); c.on("close", (x) => { if (x) bad++; console.log("\n== " + E + " " + t + " " + a + " exit " + x + "\n" + out); done(); }); });
(async () => { const run = async () => { while (JOBS.length) await one(JOBS.shift()); }; await Promise.all([run(), run()]); console.log(bad ? bad + " jobs failed" : "every job passed"); process.exit(bad ? 1 : 0); })();
