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
  { n: "slots left are taken as none used", from: 'k === "SLOTS") need = need || i; return; }', to: "false) need = need || i; return; }" },
  { n: "an unclear name takes the first hit", from: "return all.length === 1 && all[0].n === f.n ? f.n : null;", to: "return f.n;" },
  { n: "200 stars are added without asking", from: "if (star && q >= 100 && !P.sets)", to: "if (false)" },
  { n: "the graph ends on another number", from: "W.d.push([today, Math.round(v),", to: "W.d.push([today, Math.round(v * 0.9)," },
  { n: "added items are shown as price changes", from: "o.dp += m * (p1 - p0); o.di += (q1 - q0) * (q1 > q0 ? p1 : p0);", to: "o.dp += m * (p1 - p0);" },
  { n: "Profit no longer says before fees", from: '"% fee" : "before fees"; }', to: '"% fee" : ""; }' },
  { n: "a slot in two pictures counts twice", from: "if (r.dup) { READ.dup++; return; }", to: "if (r.dup) { READ.dup++; }" },
  { n: "identical gloves become one", from: 'if (!r.n || !isStar(r.n) || r.ask) return true;', to: "if (!r.n || r.ask) return true;" },
  { n: "the scan says one more than it saved", from: "change(plural(k, \"item\") + \" added\"", to: "change(plural(k + 1, \"item\") + \" added\"" },
  { n: "an overruled removal is never asked about", from: "e && (e.mine || e.theirs) &&", to: "e && e.mine &&" },
  { n: "one drop made on two devices keeps the higher count", from: "if (t.id === now.id) t.q = left;", to: "if (t.id === now.id) t.q = e.mine.q;" },
  { n: "a set-aside entry is deleted once looked at", from: 'var mark = function (e) {', to: 'var mark = function (e) { H.put("fm-sync-left", []);' },
  { n: "a set-aside entry replaces the one in the list", from: "put(e, \"Put back\", function (L) { return L.filter(function (t) { return t.id !== m.id; }).concat(m); });", to: "put(e, \"Put back\", function (L) { return [m]; });" },
  { n: "the old sell list comes in on every visit", from: "return !ids[t.id]; }); S.forEach(function (s) { s.in = s.q || 1; });", to: "return !ids[t.id]; }); add.forEach(function (t) { t.id = uid(); t.i += ''; }); add = add.concat(add.map(function (t) { return Object.assign({}, t, { id: uid() }); }));" },
  { n: "an item already held is added again without asking", from: "&& (s.q || 1) > (s.in || 0) && !have[s.i]; }); if (!S.length)", to: "&& (s.q || 1) > (s.in || 0); }); if (!S.length)" },
  { n: "a full browser says added", from: "toast(H.room() || msg,", to: "toast(msg," },
  { n: "older entries are put in the world on screen", from: "if (!t.w) t.w = b.dataset.w;", to: "t.w = H.world();" },
  { n: "an NPC-low shop price is called Quick on any evidence", file: B, from: null },
  { n: "buttons too small for a thumb", file: C, from: ".mi .link { color: var(--accent-ink); font-weight: 700; min-height: 44px;", to: ".mi .link { color: var(--accent-ink); font-weight: 700; min-height: 24px;" },
  { n: "the page is wider than the phone", file: C, from: ".mi .pt { display: flex;", to: ".mi .pt { min-width: 900px; display: flex;" }
].filter((f) => f.from).map((f) => Object.assign({ file: J }, f));
if (require.main === module) {
  const { spawnSync } = require("child_process"), only = process.argv.slice(2).map(Number); let bad = 0;
  exports.FAULTS.forEach((f, i) => {
    if (only.length && !only.includes(i)) return; const r = spawnSync(process.execPath, [require("path").join(__dirname, "my-items.cjs")], { env: Object.assign({}, process.env, { FAULT: String(i) }), encoding: "utf8", timeout: 240000 }), out = r.stdout || "", hit = (out.match(/^FAIL .*/m) || [""])[0];
    const caught = r.status === 1 && hit; if (!caught) bad++; console.log((caught ? "caught " : "MISSED ") + i + ". " + f.n + (caught ? "  <- " + hit.slice(5, 110) : " | exit " + r.status + " " + out.split("\n").filter((l) => /CRASH|NOT-PLANTED/.test(l)).join(" ").slice(0, 200)));
  });
  console.log(bad ? bad + " faults not caught" : "every planted fault was caught"); process.exit(bad ? 1 : 0);
}
