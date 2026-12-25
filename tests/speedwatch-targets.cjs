// The daily speed watch's verdict (tools/speedwatch.cjs) with made-up numbers and limits: quick passes, slow or missing is
// named, only the second bad run in a row fails the job, and the words in the public log carry no numbers.
//   node tests/speedwatch-targets.cjs
const assert = require("assert"), { LEARN, pastTargets, goodTargets, judge, say, WAITS, WORDS } = require("../tools/speedwatch.cjs");
const T = { listed: [100, 200] }; for (const p of Object.keys(WAITS)) T[p] = Object.fromEntries(WAITS[p].map((m) => [m, [1000, 2000]]));
const good = () => { const o = {}; for (const w of ["Windia", "Zenith"]) for (const p of Object.keys(WAITS)) { o[w + " " + p] = { n: 5 }; for (const m of WAITS[p]) o[w + " " + p][m] = { mid: 1000, slow: 2000 }; } return o; };
const quick = { Windia: { n: 40, mid: 100, slow: 200 }, Zenith: { n: 3 } }, copy = (x) => JSON.parse(JSON.stringify(x));
let n = 0; const ok = (name, a, b) => { assert.deepStrictEqual(a, b, name); n++; console.log("ok " + name); };
ok("everything exactly at its limit passes, and too few new shops is no verdict", pastTargets(good(), quick, T), []);
for (const p of Object.keys(WAITS)) for (const m of WAITS[p]) {
  let v = good(); v["Zenith " + p][m].mid++; ok(p + " " + m + ": a slow middle is named", pastTargets(v, quick, T), ["Zenith " + p + ": " + m]);
  v = good(); v["Windia " + p][m].slow++; ok(p + " " + m + ": one very slow visit is named", pastTargets(v, quick, T), ["Windia " + p + ": " + m]);
  v = good(); delete v["Windia " + p][m]; ok(p + " " + m + ": no answer at all is named", pastTargets(v, quick, T), ["Windia " + p + ": no " + m]);
}
ok("no visit could be finished: every wait is named", pastTargets({ "Zenith phone": { n: 0 } }, {}, T).length, WAITS.phone.length);
ok("scanned shops show late", pastTargets(good(), { Windia: { n: 40, mid: 101, slow: 150 } }, T), ["Windia: listed"]);
ok("some scanned shops show very late", pastTargets(good(), { Zenith: { n: 40, mid: 10, slow: 201 } }, T), ["Zenith: listed"]);
// the limits file
ok("a complete limits file is taken", goodTargets(T), true); ok("no limits file is refused", goodTargets(null), false);
for (const bad of [(x) => delete x.listed, (x) => delete x.phone, (x) => delete x.desktop.hover, (x) => { x.phone.search = [5]; }, (x) => { x.phone.search = [5, "a"]; }, (x) => { x.phone.search = [9, 5]; }]) { const x = copy(T); bad(x); ok("a limits file with a gap is refused: " + bad, goodTargets(x), false); }
// run after run
const pages = (ms) => Object.fromEntries([...Array(12).keys()].map((i) => ["chromium phone /p" + i, { load: ms, cls: 0 }]));
const week = [...Array(LEARN).keys()].map((i) => ({ at: i, visits: {} }));
const run = (prev, more) => judge(Object.assign({ now: pages(1000), visits: good(), quick, base: { at: 1, pages: pages(1000) }, prev: Object.assign({ history: week }, prev), T, rebase: false, at: 5 }, more));
const slow = good(); slow["Windia phone"].search.mid = 1500;
let a = run({}); ok("a good run passes", [a.fail, a.state.over, a.words], [false, [], "everything within its limits"]);
a = run({}, { visits: slow }); ok("one slow run is only noted", [a.fail, a.state.streak], [false, { "target Windia phone: search": 1 }]);
let b = run(copy(a.state), { visits: slow }); ok("the second slow run in a row fails, in words", [b.fail, b.words.split("\n")[1]], [true, "Windia phone: search"]);
b = run(copy(a.state)); ok("a good run in between starts the count again", [b.fail, b.state.streak], [false, {}]);
b = run(copy(run({}, { visits: slow, rebase: true }).state), { visits: slow, rebase: true }); ok("a new baseline doesn't excuse a fixed limit", b.fail, true);
a = run({}, { now: pages(90000) }); b = run(copy(a.state), { now: pages(90000) }); ok("a page far over its baseline fails on the second run", [a.fail, b.fail, b.state.over.length], [false, true, 12]);
a = {}; for (let i = 0; i < LEARN; i++) { a = run(i ? copy(a.state) : { history: [] }, { visits: slow }); assert(!a.fail && !Object.keys(a.state.streak).length && /first week/.test(a.words), "run " + i); }
ok("the first week only writes down", a.state.history.length, LEARN); a = run(copy(a.state), { visits: slow }); b = run(copy(a.state), { visits: slow }); ok("after it two slow runs fail", [a.fail, b.fail], [false, true]);
a = run({ history: [] }, { now: pages(90000) }); b = run(copy(a.state), { now: pages(90000) }); ok("a page far over its baseline is told in the first week too", [a.fail, b.fail], [false, true]);
a = run({}); ok("the history keeps the visits, the new shops and every page's loading time", (({ visits, quick, load }) => [!!visits["Zenith phone"], quick.Windia.n, load["chromium phone /p3"]])(a.state.history.slice(-1)[0]), [true, 40, 1000]);
a = run({ history: Array(450).fill({ at: 1, visits: {} }) }); ok("and more than a year of runs", a.state.history.length, 400);
a = run({ history: [1], streak: { x: 1 } }, { now: {} }); ok("one run that couldn't look is noted and loses nothing", [a.fail, a.state], [false, { history: [1], streak: { x: 1 }, blind: 1 }]);
b = run(copy(a.state), { now: {} }); ok("the second in a row fails", b.fail, true);
a = run(copy(a.state)); ok("a run that could look ends that count", [a.fail, a.state.blind], [false, undefined]);
a = run({}, { base: null }); ok("the first run records the baseline", [a.fail, a.base.pages, /^first run/.test(a.words)], [false, pages(1000), true]);
const more = pages(1000); more["chromium phone /new"] = { load: 7, cls: 0 }; a = run({}, { now: more }); ok("a new page joins the baseline, the others keep theirs", [a.base.at, a.base.pages["chromium phone /new"].load, a.fail], [1, 7, false]);
for (const m of Object.keys(WORDS)) for (const x of ["Windia phone: " + m, "Windia phone: no " + m]) assert(!/\d/.test(say(x)), x);
ok("in words", [say("Zenith phone: search"), say("Zenith phone: no price"), say("Windia: listed")], ["Zenith phone: search", "Zenith phone: first prices never came", "Windia: a scanned shop reaching the quick list"]);
b = run(copy(run({}, { visits: slow, quick: { Windia: { n: 40, mid: 777, slow: 888 } } }).state), { visits: slow, quick: { Windia: { n: 40, mid: 777, slow: 888 } } }); ok("the public words carry no number", [b.fail, /\d/.test(b.words)], [true, false]);
console.log(n + " ok");
