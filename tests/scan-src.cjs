// tools/snapshot.py notes when the newest row of each kind of source was read ("src", for tools/scanwatch.py). This runs that very
// line of the file on made-up boards: the main feed must never pass for the players, nor streams for either.
const fs = require("fs"), path = require("path"), vm = require("vm");
const py = fs.readFileSync(path.join(__dirname, "..", "tools", "snapshot.py"), "utf8");
let bad = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) bad++; };
const lines = py.split("\n").filter((l) => /^\s*try: src = pg\.evaluate\("/.test(l));
ok("snapshot.py has the line once, as plain text", lines.length === 1 && !/\\/.test(lines[0]), lines.length);
const js = lines.length ? lines[0].slice(lines[0].indexOf('("') + 2, lines[0].lastIndexOf('")')) : "null";
const run = (D) => { const v = vm.runInNewContext(js, { window: D === undefined ? {} : { fmD: () => D } }); return v && JSON.parse(JSON.stringify(v)); };
const main = (t) => ({ who: "Partner", t }), player = (t, who = "Made-up") => ({ who, t }), stream = (t, who = "SomeStreamer") => ({ who, t, stream: true });
const is = (n, D, want) => { const got = run(D); ok(n, JSON.stringify(got) === JSON.stringify(want), got); };
is("each kind keeps its own newest time", { L: [main(100), main(900), player(500), player(300), stream(700)] }, { main: 900, players: 500, streams: 700 });
is("a busy main feed doesn't make the players look fresh", { L: [main(900), main(950), player(10)] }, { main: 950, players: 10, streams: 0 });
is("the main feed alone: no player time at all", { L: [main(900)] }, { main: 900, players: 0, streams: 0 });
is("streams alone: neither the main feed nor the players", { L: [stream(700)] }, { main: 0, players: 0, streams: 700 });
is("players alone, a guest and a scanner whose name only looks like the main feed's", { L: [player(400, "Guest"), player(450, "Partner-1a2b")] }, { main: 0, players: 450, streams: 0 });
is("a stream row under the main feed's name is still a stream", { L: [stream(800, "Partner"), player(5)] }, { main: 0, players: 5, streams: 800 });
is("the order of the rows doesn't matter", { L: [player(500), stream(700), main(900), player(300)] }, { main: 900, players: 500, streams: 700 });
is("a preview board tells nothing", { preview: true, L: [player(500)] }, null);
is("no board tells nothing", undefined, null);
// the main feed is told apart the same way where the report is made
const watch = fs.readFileSync(path.join(__dirname, "..", "tools", "scanwatch.py"), "utf8");
ok("scanwatch.py tells the main feed by the same name", /main = lambda d: d\.get\("who"\) == "Partner"/.test(watch));
ok("the private summary carries it", /\*\*\(\{"src": src\} if src else \{\}\)/.test(py));
console.log(bad + " failed"); process.exit(bad ? 1 : 0);
