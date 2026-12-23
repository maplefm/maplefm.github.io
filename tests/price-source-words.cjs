// The line that says where a price is from is written twice: into the page (tools/itempages.py, Windia) and by the page's
// script (item/live.js, for a Zenith player). Given the same numbers, both must say the same words. Dec 2026.
//   node tests/price-source-words.cjs PAGES SUMMARY.json      PAGES built by tools/itempages.py from that summary
const pw = require("playwright"), fs = require("fs"), path = require("path"), ROOT = path.join(__dirname, ".."), [PAGES, SUM] = process.argv.slice(2);
const T = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png" };
const said = (t) => t.replace(/\s+/g, " ").trim();
(async () => {
  const j = JSON.parse(fs.readFileSync(SUM, "utf8")), kinds = {}, all = fs.readdirSync(path.join(PAGES, "item")).filter((s) => fs.existsSync(path.join(PAGES, "item", s, "index.html")));
  // up to eight pages of every wording the builder used
  for (const s of all) { const m = /<p class="note">((?:(?!<\/p>).)*how prices work)/.exec(fs.readFileSync(path.join(PAGES, "item", s, "index.html"), "utf8")); if (m) { const w = said(m[1].replace(/<[^>]+>/g, "")); (kinds[w] = kinds[w] || []).push(s); } }
  const pick = Object.entries(kinds).flatMap(([w, l]) => l.filter((x, i) => i % Math.max(1, Math.floor(l.length / 8)) === 0).slice(0, 8).map((s) => [w, s])), bad = [];
  const b = await pw.chromium.launch(), c = await b.newContext({ viewport: { width: 390, height: 844 } }); await c.addInitScript(() => localStorage.setItem("fm-world", "Zenith"));
  await c.route("**/*", (r) => {
    const u = new URL(r.request().url()), cors = { "access-control-allow-origin": "*" };
    if (/(summary|prices)-zenith/.test(u.pathname)) return r.fulfill({ contentType: "application/json", headers: cors, body: JSON.stringify({ ...j, world: "Zenith" }) });
    if (u.hostname !== "maplefm.gg") return r.fulfill({ status: 204, body: "" });
    const p = u.pathname.endsWith("/") ? u.pathname + "index.html" : u.pathname, f = [ROOT + p, PAGES + p][/\.html$/.test(p) ? 1 : 0];
    return fs.existsSync(f) && fs.statSync(f).isFile() ? r.fulfill({ contentType: T[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }) : r.fulfill({ status: 404, body: "" });
  });
  for (const [w, s] of pick) {
    const p = await c.newPage(); await p.goto(`https://maplefm.gg/item/${s}/`); await p.waitForFunction(() => /live as of/.test(document.body.innerText), null, { timeout: 8000 }).catch(() => {});
    const t = await p.evaluate(() => { const a = [...document.querySelectorAll('p.note a[href^="/how-it-works"]')].map((x) => x.closest("p")).filter((x) => x.id !== "owl")[0]; return a ? a.textContent : ""; });
    if (said(t) !== w || /·\s*·/.test(t)) bad.push([s, "page: " + w, "script: " + said(t)]); await p.close();
  }
  const two = Object.keys(kinds).filter((w) => /·\s*·|^·/.test(w));
  console.log(`${pick.length} pages, ${Object.keys(kinds).length} wordings: ${Object.keys(kinds).join(" | ")}`); console.log(two.length ? "FAIL two dots in a row in the built pages: " + two.join(" | ") : "ok   no empty part in the built pages");
  console.log(bad.length ? `FAIL ${bad.length} differ\n` + bad.slice(0, 6).map((x) => "     " + x.join("\n       ")).join("\n") : "ok   the script says the same words for the same numbers");
  await b.close(); process.exit(bad.length || two.length || pick.length < 20 ? 1 : 0);
})();
