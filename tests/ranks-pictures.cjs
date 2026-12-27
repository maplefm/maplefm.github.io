// The character pictures on the ranks belong to the scanner, or there is none (Dec 27 2026). They are looked up by name
// on classicrank.com, and a name alone can be somebody else's: a stream's name is a channel's, and the same name can be
// taken in the other world. Runs the page's own code (assets/board.js) with made-up names. No network.
// Run: node tests/ranks-pictures.cjs   (exit 1 on any failure)
const fs = require("fs"), path = require("path"), vm = require("vm");
const src = fs.readFileSync(process.env.BOARD || path.join(__dirname, "..", "assets", "board.js"), "utf8");
let fails = 0; const ok = (n, c, x) => { console.log((c ? "ok   " : "FAIL ") + n + (c ? "" : " | " + JSON.stringify(x))); if (!c) fails++; };
const from = src.indexOf("  // scanner pictures:"), to = src.indexOf("  function avatarPhoto(name) {");
if (from < 0 || to < from) { ok("the picture code is in board.js", false); process.exit(1); }
const code = src.slice(from, to);
const WHO = { Brann: {}, Tove: {}, Orvex: {}, Maya: {}, Foxglove: {}, Quillan: {} };
async function run(ranks, chars, names, o = {}) {
  const store = o.store || {}, asked = [], got = {};
  const box = { RANKS: ranks, scans: o.scans || [], Date, Object, String, Array, JSON, Error, Promise, encodeURIComponent,
    localStorage: { removeItem: (k) => delete store[k] }, loadLS: (k, d) => k in store ? JSON.parse(store[k]) : d, saveLSRaw: (k, v) => { store[k] = v; },
    setTimeout: (f) => { Promise.resolve().then(f); return 1; }, clearTimeout: () => {}, console,
    fetch: (u) => { asked.push(decodeURIComponent(u)); return Promise.resolve(o.down ? { ok: false } : { ok: true, json: () => Promise.resolve({ data: chars }) }); } };
  vm.createContext(box); vm.runInContext(code + "\nthis.charPhoto = charPhoto;", box);
  for (let round = 0; round < (o.rounds || 1); round++) {
    names.forEach((n) => box.charPhoto(n, (u) => { if (u) got[n] = u; }));
    for (let k = 0; k < 40; k++) await Promise.resolve();
  }
  return { got, asked: asked.join(" "), store };
}
const c = (name, world) => ({ name, world, photo: world + "/" + name });
(async () => {
  const base = { who: WHO, stream: ["Foxglove"], world: { Tove: "zenith", Quillan: "both" } };
  let r = await run(base, [c("Brann", "windia")], ["Brann"]);
  ok("a scanner's own character shows", r.got.Brann === "windia/Brann", r.got);
  r = await run(base, [c("Tove", "windia"), c("Tove", "zenith")], ["Tove"]);
  ok("two characters of that name: the one in the scanner's world", r.got.Tove === "zenith/Tove", r.got);
  r = await run(base, [c("Tove", "zenith"), c("Tove", "windia")], ["Tove"]);
  ok("in whatever order they come", r.got.Tove === "zenith/Tove", r.got);
  r = await run(base, [c("Tove", "windia")], ["Tove"]);
  ok("somebody else's character in the other world never shows", !r.got.Tove, r.got);
  r = await run(base, [c("Brann", "zenith")], ["Brann"]);
  ok("nor for a Windia scanner", !r.got.Brann, r.got);
  r = await run(base, [c("Quillan", "zenith")], ["Quillan"]);
  ok("a scanner in both worlds: the only character of that name", r.got.Quillan === "zenith/Quillan", r.got);
  r = await run(base, [c("Quillan", "zenith"), c("Quillan", "windia")], ["Quillan"]);
  ok("two of them: no picture", !r.got.Quillan, r.got);
  r = await run(base, [c("Foxglove", "windia"), c("Brann", "windia")], ["Foxglove", "Brann"]);
  ok("a stream's name is never looked up", !r.got.Foxglove && !/Foxglove/.test(r.asked) && r.got.Brann, r);
  r = await run(base, [c("Orvex", "windia")], ["Orvex"], { scans: [{ by: "orvex", rows: [] }] });
  ok("nor a stream only today's scans know", !r.got.Orvex, r.got);
  r = await run(base, [c("Maya", "windia")], ["Maya"]);
  ok("a picture known to be wrong stays away", !r.got.Maya && !/Maya/.test(r.asked), r);
  r = await run(base, [c("Brann", "windia")], ["Brann"], { store: { "fm-photos": JSON.stringify({ brann: { u: "old/wrong", t: Date.now() } }) } });
  ok("pictures remembered from before are not used", r.got.Brann === "windia/Brann" && !("fm-photos" in r.store), r);
  r = await run(base, [], ["Brann"], { down: true });
  ok("no answer is not remembered as no picture", !r.store["fm-photos2"] || !/brann/.test(r.store["fm-photos2"]), r.store);
  r = await run(base, [], ["Brann", "Tove"], { down: true, rounds: 5 });
  ok("no answer: the ranks drawn again ask nothing more", r.asked.split("api/v1").length - 1 === 1, r.asked);
  { // more names than one ask holds: after the pause every one of them is asked for again, also those that were still waiting
    const many = Array.from({ length: 25 }, (_, k) => "Made" + k), who = Object.fromEntries(many.map((n) => [n, {}]));
    let now = Date.now(), down = true, later = []; const asked = [], store = {};
    class Clock extends Date { static now() { return now; } }
    const box = { RANKS: { who, stream: [], world: {} }, scans: [], Date: Clock, Object, String, Array, JSON, Error, Promise, encodeURIComponent, console,
      localStorage: { removeItem: () => {} }, loadLS: (k, d) => d, saveLSRaw: (k, v) => { store[k] = v; },
      setTimeout: (f, ms) => { if (ms > 1000) later.push(f); else Promise.resolve().then(f); return 1; }, clearTimeout: () => { later = []; },
      fetch: (u) => { asked.push(...new URL(u).searchParams.get("names").split(",")); return Promise.resolve(down ? { ok: false } : { ok: true, json: () => Promise.resolve({ data: [] }) }); } };
    vm.createContext(box); vm.runInContext(code + "\nthis.charPhoto = charPhoto;", box);
    const round = async () => { many.forEach((n) => box.charPhoto(n, () => {})); for (let k = 0; k < 40; k++) await Promise.resolve(); const l = later; later = []; l.forEach((f) => f()); for (let k = 0; k < 40; k++) await Promise.resolve(); };
    await round(); await round(); const first = asked.length;
    now += 11 * 6e4; down = false; asked.length = 0; await round();
    ok("after ten minutes every name is asked for again", first === 20 && new Set(asked).size === 25, { first, again: new Set(asked).size });
  }
  r = await run(null, [c("Brann", "windia")], ["Brann"]);
  ok("before the ranks are in, nobody is looked up", !r.asked, r.asked);
  process.exit(fails ? 1 : 0);
})();
