// Proof that tests/my-items.cjs notices: each fault below is planted in the served copy of the page (never in the files),
// the whole check runs, and it must fail on a named check. A crash, or a fault that no longer fits the code, is not a catch.
//   FIXTURE=market-a NODE_PATH=$(npm root -g) node tests/my-items-faults.cjs [numbers]
const J = "/my-items.js", C = "/my-items.css", B = "/board.min.js";
exports.FAULTS = [
  { n: "10 or more becomes 1", from: 'P.q = +m[1].replace(/,/g, "");', to: 'P.q = +m[1].replace(/,/g, "") > 9 ? 1 : +m[1];' },
  { n: "an unknown cost is saved as 0", from: "p: o.p == null ? null : o.p, t: o.t", to: "p: o.p || 0, t: o.t" },
  { n: "an unknown cost counts as 0 in the profit shown", from: "s + (l.p == null ? 0 : (ask", to: "s + ((ask" },
  { n: "an item without a price is hidden from the count", from: "if (g.v == null) { t.un++;", to: "if (g.v == null) { t.un += 0;" },
  { n: "the total leaves out listed items", from: "G.hold.concat(G.list).forEach(function (g) {\n      if", to: "G.hold.forEach(function (g) {\n      if" },
  { n: "Undo does nothing", from: "H.save(out); hideToast(); render(); say(kept", to: "hideToast(); render(); say(kept" },
  { n: "Undo takes back what another tab did", from: "return out.push(t); if (d[2] !== JSON.stringify(t)) { kept++; return out.push(t); }", to: "return; if (d[2] !== JSON.stringify(t)) { kept++; return out.push(t); }" },
  { n: "listing some loses the rest", from: "t.q -= k; var c =", to: "t.q = 0; var c =" },
  { n: "a listed part loses its cost", from: "c.q = k; c.ask = ask;", to: "c.q = k; c.p = null; c.ask = ask;" },
  { n: "removing also removes the sale's purchase", from: "if (!sold) return false; t.q = sold;", to: "return false; t.q = sold;" },
  { n: "editing a part sold purchase drops what was sold", from: "t.q = o.q + sold;", to: "t.q = o.q;" },
  { n: "a sale of more than is held goes through", from: 'if (!(q >= 1 && q <= g.q)) return fail(el, "You have " + num(g.q) + ".", i); if (!(v > 0))', to: "if (!(v > 0))" },
{ n: "slots left are taken as none used", from: 'if (k === "SLOTS" || K.need.indexOf(k) >= 0) need = need || k; return; }', to: 'if (k === "SLOTS") o.SLOTS = K.slots; else if (K.need.indexOf(k) >= 0) need = need || k; return; }' },
  { n: "a base stat left empty is filled in without a word", from: 'if (k === "SLOTS" || K.need.indexOf(k) >= 0) need = need || k; return; }', to: 'if (k === "SLOTS") need = need || k; else if (K.need.indexOf(k) >= 0) o[k] = K.base[k]; return; }' },
  { n: "a copy with a stat missing is priced as if at base", file: B, from: /\|\|\w+\(\w+,\w+\)\.length(?=\)\)return null;if\(\w+\.preview)/, to: "" },
  { n: "gloves with other stats join the same row", from: 'k = (on ? "l|" + tr.ask + "|" : "h|") + l.i + "|" + xkey(tr.x)', to: 'k = (on ? "l|" + tr.ask + "|" : "h|") + l.i + "|" + (tr.x ? tr.x.ATT : "")' },
  { n: "a second 11 sets becomes a row of its own", from: '(isEq(l.i) && !tr.x ? "|" + tr.id : "")', to: '"|" + tr.id' },
  { n: "a second 11 sets replaces the first", from: 'if (o.ask) t.ask = o.ask; L.push(t); return L;', to: 'if (o.ask) t.ask = o.ask; L = L.filter(function (z) { return z.i !== t.i; }); L.push(t); return L;' },
  { n: "the message says the number added as the number held", from: 'num(had + o.q) + " now"', to: 'num(o.q) + " now"' },
  { n: "what was sold is shown as a price fall", from: "o.di += (q1 - q0) * (q1 > q0 ? p1 : p0); if (q1 < q0)", to: "if (q1 > q0) o.di += (q1 - q0) * p1; else o.dp += (q1 - q0) * p0; if (q1 < q0)" },
  { n: "the graph keeps what was undone", from: "var s = step(W.prev || {}, now), R = Math.round;", to: "var s = step(W.prev || {}, now), R = Math.round; if (e[3] > s.di) s.di = e[3];" },
  { n: "unknown costs count as profit on what is unsold", from: "if (l.p == null) return; t.known += l.q;", to: "t.known += l.q;" },
  { n: "a price above other shops isn't said", from: "var b = ask ? p.low.filter(function (z) { return z.u < ask; }).length : 0, d", to: "var b = 0, d" },
  { n: "scanning is offered before it is ready", from: '<button type="submit" class="btn pri">Add</button>', to: '<button type="submit" class="btn pri">Add</button><button type="button" class="btn">Scan inventory</button>' },
  { n: "the hidden graph comes back by itself", from: 'H.put("fm-items-graph", ST.graph);', to: "" },
  { n: "an unclear name takes the first hit", from: "return all.length === 1 && all[0].n === f.n ? f.n : null;", to: "return f.n;" },
  { n: "200 stars are added without asking", from: 'return star && q >= 100 && !P.sets ? "Is "', to: 'return false ? "Is "' },
  { n: "the graph ends on another number", from: "e[1] = R(v);", to: "e[1] = R(v * 0.9);" },
  { n: "added items are shown as price changes", from: "o.dp += m * (p1 - p0); o.di += (q1 - q0) * (q1 > q0 ? p1 : p0);", to: "o.dp += m * (p1 - p0) + (q1 > q0 ? (q1 - q0) * p1 : 0);" },
  { n: "Profit no longer says before fees", from: '"% fee" : "before fees"; }', to: '"% fee" : ""; }' },
  { n: "an overruled removal is never asked about", from: "e && (e.mine || e.theirs) &&", to: "e && e.mine &&" },
  { n: "one drop made on two devices keeps the higher count", from: "if (t.id === now.id) t.q = left;", to: "if (t.id === now.id) t.q = e.mine.q;" },
  { n: "a set-aside entry is deleted once looked at", from: 'var mark = function (e) {', to: 'var mark = function (e) { H.put("fm-sync-left", []);' },
  { n: "a set-aside entry replaces the one in the list", from: "put(e, \"Put back\", function (L) { return L.filter(function (t) { return t.id !== m.id; }).concat(m); });", to: "put(e, \"Put back\", function (L) { return [m]; });" },
  { n: "the old sell list comes in on every visit", from: "return !ids[t.id]; }); S.forEach(function (s) { s.in = s.q || 1; });", to: "return !ids[t.id]; }); add.forEach(function (t) { t.id = uid(); t.i += ''; }); add = add.concat(add.map(function (t) { return Object.assign({}, t, { id: uid() }); }));" },
  { n: "an item already held is added again without asking", from: "&& (s.q || 1) > (s.in || 0) && !have[s.i]; }); if (!S.length)", to: "&& (s.q || 1) > (s.in || 0); }); if (!S.length)" },
  { n: "a full browser says added", from: "toast(H.room() || msg,", to: "toast(msg," },
  { n: "older entries are put in the world on screen", from: "if (!t.w) t.w = b.dataset.w;", to: "t.w = H.world();" },
  { n: "buttons too small for a thumb", file: C, from: ".mi .link { color: var(--accent-ink); font-weight: 700; min-height: 44px;", to: ".mi .link { color: var(--accent-ink); font-weight: 700; min-height: 24px;" },
  { n: "a price that fell is shown as a rise", from: '(c[1] > 0 ? "▲" : "▼")', to: '"▲"' },
  { n: "a day's move is called a week's", from: '(c[0] === 1 ? "24h" : c[0] + "d")', to: '"7d"' },
  { n: "Back leaves the page while an item is open", from: 'history.pushState({ fmitems: 1 }, "");', to: "" },
  { n: "closing an item leaves a step behind for Back", from: "BACKING = true; history.back();", to: "" },
  { n: "a slow download shows an empty page", file: B, from: "Opening My Items\\u2026", to: "" },
  { n: "a download that stops leaves the page waiting", file: B, from: /setTimeout\(function\(\)\{\(!window\.FMItems\|\|!window\.FMItems\.on\)&&\(\w+=!0,\w+\(\)\)\},2e4\)/, to: "0" },
  { n: "the page is wider than the phone", file: C, from: ".mi .grid { display: grid;", to: ".mi .grid { min-width: 900px; display: grid;" },
  { part: "a", n: "a list typed at once saves only its first item", from: "R.forEach(function (r) { OPS.add(J,", to: "R.slice(0, 1).forEach(function (r) { OPS.add(J," },
  { part: "a", n: "an unclear name in a list is guessed", from: "n = only(L, P); return pickLine(", to: "n = only(L, P) || (L[0] && L[0].n); return pickLine(" },
  { part: "a", n: "stats after a comma are taken for another item", from: "out.length && MORE.test(t)", to: "false" },
  { part: "a", n: "a misspelled name is added without asking", from: 'L[0].score >= 450 && L[0].why !== "close match"', to: "true" },
  { part: "a", n: "a price for all of them is saved as the price of each", from: "if (eq || (P.amb && q > 1)) return itemSheet(o);", to: "if (eq) return itemSheet(o);" },
  { part: "a", n: "a list with an unanswered line can be added", from: "if (r.n && r.q > 0) return false;", to: "return false;" },
  { part: "a", n: "lines of a pasted list run together", from: "q.onpaste = function (e) {", to: "q.onpaste = function (e) { return;" },
  { part: "a", n: "300 stars in a list count as 300 sets", from: 'r.ask = n ? askQ(n, r.P) : "";', to: 'r.ask = "";' },
  { part: "a", n: "gloves with a stat missing get a price in the list", from: "function needs(r) { return", to: "function needs(r) { return false &&" },
  { part: "a", n: "a screen reader hears nothing while typing", from: "say(all ? all.textContent", to: "void (all ? all.textContent" },
  { part: "b", n: "Back from the Price Board shows the price list", file: B, from: 'location.hash==="#items"&&', to: "false&&" },
  { part: "b", n: "Back from the Price Board loses the place", file: B, from: /\w+=window\.scrollY,(?=\w+\.openItem\()/, to: "" },
  { part: "b", n: "a sale from the market with two different copies takes neither", from: "if (C.length < 2) return sell(C[0]", to: "if (true) return sell(C.length < 2 && C[0]" },
  { part: "b", n: "a sale from the market takes the copy that was not picked", from: "sell(C[+b.dataset.c] ||", to: "sell(C[1 - b.dataset.c] ||" }
].map((f) => Object.assign({ file: J }, f));
if (require.main === module) {
  const { spawnSync } = require("child_process"), only = process.argv.slice(2).map(Number); let bad = 0;
  exports.FAULTS.forEach((f, i) => {
    if (only.length && !only.includes(i)) return; const r = spawnSync(process.execPath, [require("path").join(__dirname, "my-items.cjs")], { env: Object.assign({}, process.env, { FAULT: String(i) }, f.part ? { PART: f.part } : {}), encoding: "utf8", timeout: 240000 }), out = r.stdout || "", hit = (out.match(/^FAIL .*/m) || [""])[0];
    const caught = r.status === 1 && hit; if (!caught) bad++; console.log((caught ? "caught " : "MISSED ") + i + ". " + f.n + (caught ? "  <- " + hit.slice(5, 110) : " | exit " + r.status + " " + out.split("\n").filter((l) => /CRASH|NOT-PLANTED/.test(l)).join(" ").slice(0, 200)));
  });
  console.log(bad ? bad + " faults not caught" : "every planted fault was caught"); process.exit(bad ? 1 : 0);
}
