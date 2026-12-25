// The inventory picture reader (assets/inv-read.js) on made-up pictures: our own item icons and the game's lettering, drawn
// here. No game screenshot, no player's name or items. Each check stands for a mistake once made on a real picture.
//   node tests/inv-read.cjs              the reader as it is
//   node tests/inv-read.cjs --selftest   put each old mistake back, one at a time: the check named for it has to fail
//   READER=file node tests/inv-read.cjs  another copy of the reader
const pw = require("playwright"), http = require("http"), fs = require("fs"), path = require("path"), A = path.join(__dirname, "..", "assets");
const SRC = fs.readFileSync(process.env.READER || path.join(A, "inv-read.js"), "utf8");

// ---- runs in the page: draws the pictures
function painter(sheet, icons, text) {
  const by = {}; icons.items.forEach(r => { const n = r[0].replace(/\u00a0/g, " "); by[n] = by[n] || r; });
  const P = {
    make(w, h, bg) { const c = document.createElement("canvas"); c.width = w; c.height = h; const g = c.getContext("2d", { willReadFrequently: true }); g.fillStyle = bg || "rgb(70,110,90)"; g.fillRect(0, 0, w, h); return c; },
    icon(g, name, x, y, tint, part) {   // tint 1 or 2 swaps red with green or blue: the whole icon, or only a round patch of it
      const r = by[name], k = r[2], w = icons.sz[k][0], h = icons.sz[k][1], t = P.make(w, h), u = t.getContext("2d"); u.clearRect(0, 0, w, h);
      u.drawImage(sheet, k % icons.cols * 40, Math.floor(k / icons.cols) * 40, w, h, 0, 0, w, h);
      if (tint) { const d = u.getImageData(0, 0, w, h); for (let i = 0; i < d.data.length; i += 4) { if (part && Math.hypot(i / 4 % w - w / 2, Math.floor(i / 4 / w) - h * 0.6) > part) continue; const a = d.data[i]; d.data[i] = d.data[i + tint]; d.data[i + tint] = a; } u.putImageData(d, 0, 0); }
      g.drawImage(t, x + Math.max(0, Math.round((32 - w) / 2 + 0.01)), y + 32 - h);
    },
    stamp(g, pic, x, y) { const t = P.make(pic.w, pic.h), u = t.getContext("2d"), d = u.createImageData(pic.w, pic.h); pic.p.forEach((p, i) => { for (let c = 0; c < 4; c++) d.data[i * 4 + c] = c < 3 || p.length > 3 ? p[c] : 255; }); u.putImageData(d, 0, 0); g.drawImage(t, x, y); },
    // letters are kept as rows of 0-9: how strongly each dot is inked
    letters(g, set, keys, x, y, ink, gap) { const d = g.getImageData(0, 0, g.canvas.width, g.canvas.height); keys.forEach(k => { if (k === " ") { x += gap; return; } const o = set[k]; if (!o) throw new Error("no letter " + k); const X = x + (o.l || 0); o.p.forEach((row, j) => [...row].forEach((v, i) => { const q = ((y + j) * d.width + X + i) * 4; for (let c = 0; c < 3; c++) d.data[q + c] += (ink[c] - d.data[q + c]) * v / 9; })); x += o.a + (o.l || 0); }); g.putImageData(d, 0, 0); return x; },
    bag(tab, items, o) {
      o = o || {}; const c = P.make(209, 289, "rgb(245,246,247)"), g = c.getContext("2d"), R = (x, y, w, h, s) => { g.fillStyle = s; g.fillRect(x, y, w, h); };
      R(0, 0, 209, 23, "rgb(120,150,190)"); R(3, 44, 203, 2, "rgb(204,34,51)"); for (let j = 0; j < 6; j++) R(5 + 34 * j, 25, 31, 19, j === tab ? "rgb(204,51,68)" : "rgb(170,175,185)");
      for (let s = 0; s < 30; s++) {
        const x = 8 + 36 * (s % 5), y = 50 + 34 * Math.floor(s / 5), it = items[s]; R(x, y, 34, 33, "rgb(206,201,190)"); R(x + 1, y + 1, 33, 32, "rgb(225,223,213)"); if (!it) continue;
        P.icon(g, it[0], x, y, it[2], it[4]); if (it[1] != null) { let X = x; for (const z of String(it[1])) { P.stamp(g, text.digits[+z], X, y + 21); X += text.digits[+z].w; } } if (it[3]) P.stamp(g, text.clock, x, y);
      }
      if (o.cover) R(-0, o.cover[0], 209, o.cover[1], "rgb(38,52,96)");
      return c;
    },
    popup(name, lines, behind) {   // behind: what shines through the panel, [x, y, w, h, colour]
      const c = P.make(330, 300, "rgb(34,48,92)"), g = c.getContext("2d"); (behind || []).forEach(b => { g.fillStyle = b[4]; g.fillRect(b[0], b[1], b[2], b[3]); }); g.fillStyle = "rgb(200,200,214)"; g.fillRect(16, 40, 68, 68);
      P.letters(g, text.text.name, [...name], 23, 18, [255, 255, 255], 4);
      lines.forEach((l, k) => {
        const y = 40 + 103 + 16 * k, lab = text.text.labels.find(t => t[0] === l[0]), W = [255, 255, 255]; g.fillStyle = "rgb(255,120,20)"; g.fillRect(17, y + 7, 4, 4); let x = 22;
        if (lab[3]) { P.letters(g, { z: { a: lab[2], p: lab[3] } }, ["z"], x, y, W, 3); x += lab[2]; } else x = P.letters(g, text.text.line, [...l[0]].map(z => z === " " ? " " : "r" + z), x, y, W, 3);
        P.letters(g, text.text.line, [...l[1]].map(z => "b" + z), x + 3, y, W, 3);
      });
      return c;
    },
    shop(rows) {
      const c = P.make(243, 330, "rgb(246,246,246)"), g = c.getContext("2d"); [10, 30].forEach(y => { g.fillStyle = "rgb(238,140,40)"; g.fillRect(147, y, 76, 14); });
      rows.forEach((r, k) => { const y = 72 + 40 * k; g.fillStyle = "rgb(225,223,213)"; g.fillRect(8, y + 1, 34, 34); P.icon(g, r[0], 8, y + 3);
        P.letters(g, text.font, [...r[0]], 50, y + 4, [40, 40, 40], 4); P.letters(g, text.font, [...(r[1] + " for " + r[2].toLocaleString("en-US") + " mesos")], 50, y + 21, [40, 40, 40], 4);
        if (r[3]) { const d = g.getImageData(4, y, 210, 38); for (let i = 0; i < d.data.length; i++) if (i % 4 < 3) d.data[i] = 187 + d.data[i] * 68 / 255; g.putImageData(d, 4, y); } });
      return c;
    },
    stats(len, pitch, red) {   // a red line lying over a window of pale rows
      const c = P.make(420, 420, "rgb(120,100,90)"), g = c.getContext("2d"), R = (x, y, w, h, s) => { g.fillStyle = s; g.fillRect(x, y, w, h); };
      R(100, 90, 220, 300, "rgb(245,246,247)");
      for (let k = 0; k < 16; k++) { const y = Math.round(96 + pitch * k), h = Math.floor(pitch - 2); R(106, y, 40, h, "rgb(70,120,180)"); R(148, y, 160, h, "rgb(206,201,190)"); R(149, y + 1, 159, h - 1, "rgb(225,223,213)"); P.letters(g, text.font, [...String(k * 37 + 5)], 152, y, [40, 40, 40], 4); }
      R(110 + red, 86, len, 3, "rgb(204,34,51)"); return c;
    },
    async out(c, o) {   // on a game-coloured ground, then cut, resized or compressed like a player's picture
      o = o || {}; const k = o.cut || [0, 0, 0], w = c.width - k[0], h = c.height - k[1] - k[2], t = P.make(w + (k[0] ? 20 : 40), h + (k[1] || k[2] ? 10 : 30));
      t.getContext("2d").drawImage(c, k[0], k[1], w, h, k[0] ? 0 : 20, k[1] ? 0 : 15 - (k[2] ? 5 : 0), w, h);
      const z = o.zoom || 1, u = P.make(Math.round(t.width * z), Math.round(t.height * z)), g = u.getContext("2d"); g.imageSmoothingQuality = "medium"; g.drawImage(t, 0, 0, u.width, u.height);
      if (!o.jpeg) return g.getImageData(0, 0, u.width, u.height);
      const i = new Image(); i.src = u.toDataURL("image/jpeg", o.jpeg); await i.decode(); g.drawImage(i, 0, 0); return g.getImageData(0, 0, u.width, u.height);
    }
  };
  return P;
}

const USE = [["Red Potion", 10], ["Orange Potion", 131], ["White Potion", 8], ["Blue Potion", 100], ["Magic Potion", 11], ["Lemon", 63], ["Meat", 79], ["Pet Food", 136], ["Arrows for Bows", 2410], ["Sniper Potion", 10], ["Warrior Potion", 4], ["Dexterity Potion", 1], null, ["Subi Throwing Stars", 0]];
const names = r => r.rows.filter(x => x.state === "sure").map(x => x.name);
const at = (r, s) => r.rows.find(x => x.slot === s) || {};
const wrong = (r, items) => r.rows.filter(x => x.state === "sure" && x.slot != null && (!items[x.slot] || items[x.slot][0] !== x.name)).map(x => x.slot + " " + x.name);
const counts = (r, items) => r.rows.filter(x => x.qSure && x.left == null && items[x.slot] && x.q !== items[x.slot][1]).map(x => x.name + " " + x.q);
const EQ = [["Mithril Buckler"], ["Green Woodsman Boots"], ["Blue Training Shirt"], ["Work Gloves"]];

const ODD = ["Red Potion", "Orange Potion", "Lemon", "Meat", "Turkey Egg", "Magic Potion", "Sniper Potion", "Warrior Potion"].map(n => [n, 5, /Sniper|Warrior/.test(n) ? 1 : 2, 0, 5]);   // those two are purple: red and blue swapped would look the same

// name, what to draw, what must hold. A string back is the reason it failed.
const CASES = [
  ["a plain inventory: every item and count", ["bag", 1, USE], null, r => r.kind !== "bag" ? "found " + r.kind : wrong(r, USE).join() || counts(r, USE).join() || (names(r).length < 10 ? "only " + names(r).length + " sure" : "")],
  ["the tabs and top hidden behind something: still found", ["bag", 1, USE.concat(USE.slice(0, 12)), { cover: [0, 48] }], null, r => r.kind !== "bag" ? "not found" : wrong(r, USE.concat(USE.slice(0, 12))).join() || (r.rows.length < 20 ? r.rows.length + " rows" : "")],
  ["a picture cut off at the top: White Potion is not taken for another tab's item", ["bag", 1, USE], { cut: [0, 47, 0] }, r => { const z = at(r, 2); return r.kind !== "bag" ? "not found" : wrong(r, USE).join() || (z.state === "sure" && z.name === "White Potion" || (z.choices || []).some(c => c.name === "White Potion") ? "" : "White Potion not offered: " + z.name); }],
  ["a picture cut off at the bottom", ["bag", 1, USE], { cut: [0, 0, 139] }, r => r.kind !== "bag" ? "not found" : wrong(r, USE).join() || counts(r, USE).join()],
  ["a count of 10 is not read as 31, also in a resized picture", ["bag", 1, USE], { zoom: 1.25 }, r => { const n = [at(r, 0).q, at(r, 9).q]; return n.join() === "10,10" ? counts(r, USE).join() : "read " + n; }],
  ["no stars left reads as 0 left, one item", ["bag", 1, USE], null, r => at(r, 13).left === 0 && at(r, 13).q === 1 ? "" : JSON.stringify([at(r, 13).name, at(r, 13).left, at(r, 13).q])],
  ["a time-limited item is marked, others are not", ["bag", 1, [["Red Potion", 3, 0, 1], ["Red Potion", 3], ["Lemon", 5, 0, 1], ["Lemon", 5]]], null, r => [0, 1, 2, 3].map(s => +!!at(r, s).timed).join("") === "1010" ? "" : [0, 1, 2, 3].map(s => at(r, s).timed).join()],
  ["a time-limited item is marked in a resized picture too", ["bag", 1, [["Red Potion", 3, 0, 1], ["Red Potion", 3], ["Lemon", 5, 0, 1], ["Lemon", 5], ["Meat", 2], ["Blue Potion", 9]]], { zoom: 1.25 }, r => [0, 1, 2, 3].map(s => +!!at(r, s).timed).join("") === "1010" ? "" : [0, 1, 2, 3].map(s => at(r, s).timed).join()],
  ["an item we have no picture of, in another item's shape, is never sure", ["bag", 1, [["Magic Potion", 5, 2], ["Lemon", 5, 2], ["Meat", 5, 2], ["Red Potion", 5, 1], ["Blue Potion", 5]]], null, r => names(r).filter(n => n !== "Blue Potion").join()],
  ["an unknown item that differs from a known one only in a small patch is never sure", ["bag", 1, ODD.concat([["Blue Potion", 5]])], null, r => names(r).filter(n => n !== "Blue Potion").join()],
  ["a compressed picture: nothing wrong", ["bag", 1, USE], { jpeg: 0.7 }, r => r.kind !== "bag" ? "not found" : wrong(r, USE).join() || counts(r, USE).join() || (names(r).length < 6 ? "only " + names(r).length + " sure" : "")],
  ["scrolls that share one picture are asked about, with every name", ["bag", 1, [["Hat HP Scroll: Lesser", 1], ["Red Potion", 1]]], null, r => at(r, 0).state === "pick" && !at(r, 0).name && at(r, 0).choices.length > 5 && at(r, 0).choices.some(c => c.name === "Hat HP Scroll: Lesser") ? "" : at(r, 0).state + " " + at(r, 0).name],
  ["equipment from its picture alone has no stats, and is not called clean", ["bag", 0, EQ], null, r => wrong(r, EQ).join() || (r.rows.length === 4 && r.rows.every(x => x.stats === null && x.slots === null && !x.statsSure) ? "" : JSON.stringify(r.rows.map(x => [x.name, x.stats])))],
  ["a popup: name, stats and slots", ["popup", "Work Gloves", [["Type:", ""], ["DEX:", "+3"], ["Weapon Attack:", "+10"], ["Weapon Def.:", "+2"], ["Remaining Enhancements:", "4"]]], null, r => { const z = r.rows[0] || {}; return z.name === "Work Gloves" && JSON.stringify(z.stats) === '{"DEX":3,"ATT":10,"WDEF":2}' && z.slots === 4 && z.statsSure ? "" : JSON.stringify([z.name, z.stats, z.slots, z.statsSure]); }],
  ["a DEX scroll's popup is not read as DEF", ["popup", "Overall Armor DEX Scroll: Lesser", []], null, r => { const z = r.rows[0] || {}; return z.name === "Overall Armor DEX Scroll: Lesser" ? "" : z.state === "sure" ? z.name : "not sure: " + JSON.stringify((z.choices || []).slice(0, 2)); }],
  ["a popup with something red behind it is still found", ["popup", "Coconut", [], [[0, 20, 60, 40, "rgb(76,55,69)"]]], null, r => (r.rows[0] || {}).name === "Coconut" ? "" : r.kind + " " + JSON.stringify(r.rows[0] || null)],
  ["the popup's own frame is not part of a long name", ["popup", "Bottomwear DEF Scroll: Intermediate", [], [[292, 22, 4, 9, "rgb(230,230,240)"]]], null, r => (r.rows[0] || {}).name === "Bottomwear DEF Scroll: Intermediate" ? "" : JSON.stringify((r.rows[0] || {}).choices || null)],
  ["a bright thing above a long name is not its first line", ["popup", "Pet Equip Jump Scroll: Lesser", [], [[60, 6, 60, 3, "rgb(250,250,250)"]]], null, r => (r.rows[0] || {}).name === "Pet Equip Jump Scroll: Lesser" ? "" : JSON.stringify((r.rows[0] || {}).choices || null)],
  ["a short name under a bright line is not taken for the whole name", ["popup", "Face Accessory", [], [[60, 6, 60, 3, "rgb(250,250,250)"]]], null, r => (r.rows[0] || {}).state === "sure" ? "sure: " + r.rows[0].name : ""],
  ["a DEF scroll's popup is not read as DEX", ["popup", "Overall Armor DEF Scroll: Lesser", []], null, r => { const z = r.rows[0] || {}; return z.name === "Overall Armor DEF Scroll: Lesser" ? "" : z.state === "sure" ? z.name : "not sure: " + JSON.stringify((z.choices || []).slice(0, 2)); }],
  ["a shop: names, bundles, prices, and which row is sold", ["shop", [["Red Potion", 1, 1500], ["Lemon", 100, 14999], ["Lemona", 1, 14999], ["Work Gloves", 1, 3200000, 1], ["Blue Potion", 11, 71000]]], null, r => { const w = "Red Potion/1/1500/0 Lemon/100/14999/0 Lemona/1/14999/0 Work Gloves/1/3200000/1 Blue Potion/11/71000/0", g = r.rows.map(x => [x.name, x.per, x.price, +!!x.sold].join("/")).join(" "); return r.kind === "shop" && g === w ? "" : r.kind + " " + g + JSON.stringify(r.rows.filter(x => !x.name).map(x => [x.state, x.choices.slice(0, 3)])); }],
  ["a shop in a resized picture", ["shop", [["Red Potion", 1, 1500], ["Lemon", 100, 14999], ["Blue Potion", 11, 71000]]], { zoom: 1.25 }, r => { const bad = r.rows.filter((x, i) => x.state === "sure" && x.name !== ["Red Potion", "Lemon", "Blue Potion"][i] || x.price != null && x.price !== [1500, 14999, 71000][i]); return r.kind === "shop" && r.rows.length === 3 && !bad.length ? "" : r.kind + JSON.stringify(r.rows.map(x => [x.name, x.price])); }],
  ["an inventory of nothing but unknown items is still shown, each to be named", ["bag", 1, ODD], null, r => r.kind === "bag" && r.rows.length === ODD.length && !names(r).length ? "" : r.kind + " " + r.rows.length + " " + names(r).join()],
  ["the Character Stat window's pale rows are not an inventory", ["stats", 160, 13.5, 0], null, r => r.kind === "none" && !r.rows.length ? "" : r.kind + " with " + r.rows.length + " rows"],
  ["a picture with nothing in it: no items, and says so", ["make", 300, 300], null, r => r.kind === "none" && !r.rows.length && r.why ? "" : r.kind + r.rows.length]
];

// each old mistake, put back into a copy of the reader: [what, text to find, text to put, the check that has to fail]
const FAULTS = [
  ["any pale rows taken for an inventory", "w.side > 15", "w.side > -99", "the Character Stat window's pale rows are not an inventory"],
  ["the unknown-item rule left out", "function worstPatch(sl, A, N, a, clk) {", "function worstPatch(sl, A, N, a, clk) { return 0;", "an unknown item that differs from a known one only in a small patch is never sure"],
  ["the slot finder left out", "function lattice(d0, W0, H0, f) {", "function lattice(d0, W0, H0, f) { return null;", "the tabs and top hidden behind something: still found"],
  ["the clock mark's old limit", /(<|>) 60(;| \?|\))/, null, "a time-limited item is marked in a resized picture too"],
  ["shared pictures no longer asked about", "\"pick\" : \"sure\"", "\"sure\" : \"sure\"", "scrolls that share one picture are asked about, with every name"],
  ["sold rows not told apart", "sold: L.N.fg > 150", "sold: false", "a shop: names, bundles, prices, and which row is sold"],
  ["equipment without a popup called clean", "stats: null, slots: null, statsSure: false", "stats: {}, slots: null, statsSure: true", "equipment from its picture alone has no stats, and is not called clean"],
  ["the popup's panel only seen where it is blue", "b - r > -26", "b - r > 9", "a popup with something red behind it is still found"],
  ["stars left counted as items", "r.left = r.qSure ? r.q : null; r.q = 1;", "", "no stars left reads as 0 left, one item"]
];

async function run(src, only, away) {
  const asked = [], srv = http.createServer((q, r) => {
    const u = q.url.split("?")[0]; if (u === "/") { r.setHeader("content-type", "text/html"); return r.end("<script src=/assets/inv-read.js></script>"); }
    if (u === "/assets/inv-read.js") { r.setHeader("content-type", "text/javascript"); return r.end(src); }
    const f = path.join(__dirname, "..", path.normalize(u)); if (!fs.existsSync(f)) { r.statusCode = 404; return r.end(); } if (f.endsWith(".webp")) r.setHeader("content-type", "image/webp"); r.end(fs.readFileSync(f));
  });
  await new Promise(k => srv.listen(0, "127.0.0.1", k)); const base = "http://127.0.0.1:" + srv.address().port, b = await pw[process.env.ENGINE || "chromium"].launch(process.env.BROWSER_EXE ? { executablePath: process.env.BROWSER_EXE } : {}), L = CASES.filter(c => !only || only.includes(c[0])), res = {}; let k = 0;
  await Promise.all([0, 1, 2].slice(0, L.length).map(async () => {
    const p = await b.newPage(); p.on("request", q => { if (!/^(blob|data):/.test(q.url())) asked.push(q.method() + " " + q.url()); }); p.on("pageerror", e => asked.push("ERROR " + e.message)); await p.goto(base);
    await p.evaluate(async s => { const j = u => fetch(u).then(r => r.json()), i = new Image(); i.src = "/assets/inv-icons.webp"; await i.decode(); window.P = (0, eval)("(" + s + ")")(i, await j("/data/inv-icons.json"), await j("/assets/inv-read.json")); await ItemRead.load("/assets/"); }, painter.toString());
    while (k < L.length) { const c = L[k++]; let r; try { r = await p.evaluate(async ([d, o]) => ItemRead.read(await P.out(P[d[0]](...d.slice(1)), o)), [c[1], c[2]]); res[c[0]] = c[3](r); } catch (e) { res[c[0]] = "CRASH " + e.message.split("\n")[0]; } }
  }));
  // the same picture read in the page and on a thread of its own: same answer, and the page is not held up
  if (away) { const p = await b.newPage(); p.on("request", q => { if (!/^(blob|data):/.test(q.url())) asked.push(q.method() + " " + q.url()); }); await p.goto(base); res.away = await p.evaluate(async ([s, items]) => {
    const j = u => fetch(u).then(r => r.json()), i = new Image(); i.src = "/assets/inv-icons.webp"; await i.decode(); const P = (0, eval)("(" + s + ")")(i, await j("/data/inv-icons.json"), await j("/assets/inv-read.json")), im = await P.out(P.bag(1, items)), plain = JSON.stringify;
    let last = performance.now(), held = 0, on = true; (function tick() { const n = performance.now(); held = Math.max(held, n - last); last = n; if (on) setTimeout(tick, 5); })();
    const a = await ItemRead.readAway(im, "/assets/"); on = false; const inWorker = ItemRead.away(); await ItemRead.load("/assets/"); const b = ItemRead.read(im);
    return plain(a) !== plain(b) ? "different answers" : !inWorker ? "read in the page" : held > 400 ? "page held for " + Math.round(held) + " ms" : ""; }, [painter.toString(), away]); }
  await b.close(); srv.close(); return { res, asked, base };
}

(async () => {
  let bad = 0; const say = (ok, n, why) => { if (!ok) bad++; console.log(ok ? "ok  " : "FAIL", n, ok ? "" : "| " + why); };
  if (process.argv.includes("--selftest")) {
    for (const [what, a, z, name] of FAULTS) {
      const src = z == null ? SRC.replace(/(clockOn[\s\S]{0,900}?)\b60\b/, "$126") : SRC.replace(a, z); if (src === SRC) { say(false, what, "the text to change is gone from the reader: update this fault"); continue; }
      const why = (await run(src, [name])).res[name]; say(why && !why.startsWith("CRASH"), "caught: " + what, why || "the check still passed");
    }
  } else {
    const o = await run(SRC, null, USE); for (const c of CASES) say(!o.res[c[0]], c[0], o.res[c[0]]);
    const out = o.asked.filter(u => !u.startsWith("GET " + o.base + "/")); say(!out.length, "nothing sent and no other site asked: the picture stays on the device", out.slice(0, 3).join(" "));
    say(!o.res.away, "read on a thread of its own: same answer, and the page keeps moving", o.res.away);
    const net = SRC.match(/https?:\/\/|XMLHttpRequest|sendBeacon|WebSocket|localStorage|indexedDB|importScripts/g); say(!net, "the reader has no outside address and stores nothing", net);
  }
  console.log(bad ? bad + " failed" : "all passed"); process.exit(bad ? 1 : 0);
})();
