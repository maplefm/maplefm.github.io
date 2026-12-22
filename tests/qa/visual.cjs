// Visual regression for the main screens (UX directive sections 10-11, Dec 22 2026, thread 02).
//
//   shoot <dir>                       screenshots of SCREENS at QA_VIEWS on QA_ENGINE, recorded data, real icons
//   compare <baseline dir> <new dir> <diff dir>
//                                     per screen: share of pixels that changed, plus a diff picture (changed pixels in
//                                     magenta over a faded copy). Exit 1 when any screen changed or went missing
//   approve <new dir> <baseline dir>  copies new shots over the baseline. Refused unless VISUAL_APPROVED_BY and
//                                     VISUAL_REASON are set; each approval is appended to <baseline>/APPROVALS.json with
//                                     the file hashes, so the visual history is kept. CI never approves.
//
// What makes it repeatable: the recorded market pack and its clock (tests/fixture.cjs), animations off, the same fonts on
// the same runner image, and "x minutes ago" labels masked (they tick with the clock). Baselines are made on the CI
// runner, never a laptop: fonts differ between machines. A changed screenshot is reported, never accepted on its own.
"use strict";
const fs = require("fs"), path = require("path"), crypto = require("crypto"), E = require("./e2e.cjs");
const SCREENS = [
  ["board", "/", null], ["card-steely", "/", "Steely Throwing Knives"], ["card-work-gloves", "/", "Work Gloves"], ["deals", "/#deals", null], ["mega", "/", "@mega"],
  ["item-page", "/item/steely-throwing-knives/", null], ["equip-page", "/item/work-gloves/", null], ["market", "/market.html", null],
];
const VIEWS = (process.env.QA_VIEWS || "desktop,phone").split(",");
const MASK = [".lseen", "#mega-rows td:nth-child(6)", "#deal-rows td:last-child", "time", ".ago", "#ubar", ".upd", "#count"];
const MEGA = [{ item: "Work Gloves", p: 9000000, flip: 1200000, off: 0.4, typ: 15000000, s: "SynMegaA", where: "FM3 ch7", t: E.T() - 60, q: 1, roll: "" },
  { item: "Steel Slain", p: 450000, flip: 2500000, off: 0.85, typ: 2950000, s: "SynMegaD", where: "FM5 ch2", t: E.T() - 30, q: 1, roll: "" }];
const LIVE = () => E.bundle([{ s: "Brightmoss", i: "Steely Throwing Knives", p: 8800, q: 1, t: E.T() - 300, r: "FM3", c: 7 }, { s: "Kettleworth", i: "Steely Throwing Knives", p: 9500, q: 1, t: E.T() - 240, r: "FM5", c: 2 }]);
const name = (view, id) => E.ENGINE + "-" + view + "/" + id + ".png";
async function shoot(dir) {
  const S = await E.start(), N = "Steely Throwing Knives";
  for (const view of VIEWS) for (const [id, url, extra] of SCREENS) {
    const member = url === "/" || url.startsWith("/#");
    const p = await S.open(url, view, { member, mega: MEGA, live: LIVE() }, member ? "window.fmD && window.fmD() && (window.fmD().byName['" + N + "'] || {}).buy" : null);
    try {
      if (extra === "@mega") { await p.waitForFunction(() => !document.getElementById("tab-mega").hidden, null, { timeout: 30000 }); await p.click("#tab-mega"); await p.waitForTimeout(1200); }
      else if (extra) { await p.evaluate((n) => { location.hash = "#item=" + encodeURIComponent(n); }, extra); await p.waitForFunction((n) => { const ip = document.querySelector("#ip"); return ip && ip.dataset.item === n; }, extra, { timeout: 30000 }); }
      await p.waitForTimeout(3000);   // icons: the page's own retry waits 2.5 s
      const f = path.join(dir, name(view, id)); fs.mkdirSync(path.dirname(f), { recursive: true });
      await p.screenshot({ path: f, mask: MASK.map((m) => p.locator(m)), maskColor: "#808080", animations: "disabled" });
      console.log("shot " + name(view, id) + (p.errs.length ? " (script errors: " + p.errs.length + ")" : ""));
    } catch (e) { console.log("ERROR " + name(view, id) + ": " + String(e.message).split("\n")[0]); }
    await p.context().close();
  }
  await S.browser.close();
}
// pixel comparison inside the browser (no image library needed): canvas decodes both PNGs
async function compare(base, now, out) {
  const pw = require("playwright"), b = await pw.chromium.launch(), p = await b.newPage(); const rows = [];
  const list = (d) => fs.existsSync(d) ? fs.readdirSync(d, { recursive: true }).filter((f) => f.endsWith(".png")).map(String) : [];
  const all = [...new Set(list(base).concat(list(now)))].sort();
  for (const f of all) {
    const A = path.join(base, f), B = path.join(now, f);
    if (!fs.existsSync(A)) { rows.push({ f, status: "new (no approved baseline)" }); continue; }
    if (!fs.existsSync(B)) { rows.push({ f, status: "missing (screen not drawn)" }); continue; }
    const r = await p.evaluate(async ([a, c]) => {
      const load = (u) => new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = u; });
      const [x, y] = await Promise.all([load(a), load(c)]); const w = Math.max(x.width, y.width), h = Math.max(x.height, y.height);
      const g = (im) => { const cv = document.createElement("canvas"); cv.width = w; cv.height = h; const ctx = cv.getContext("2d"); ctx.fillStyle = "#000"; ctx.fillRect(0, 0, w, h); ctx.drawImage(im, 0, 0); return ctx.getImageData(0, 0, w, h); };
      const da = g(x), db = g(y), out = document.createElement("canvas"); out.width = w; out.height = h; const oc = out.getContext("2d"), od = oc.createImageData(w, h);
      let n = 0;
      for (let i = 0; i < da.data.length; i += 4) {
        const d = Math.abs(da.data[i] - db.data[i]) + Math.abs(da.data[i + 1] - db.data[i + 1]) + Math.abs(da.data[i + 2] - db.data[i + 2]);
        if (d > 48) { n++; od.data[i] = 255; od.data[i + 1] = 0; od.data[i + 2] = 255; od.data[i + 3] = 255; } else { const v = (db.data[i] + db.data[i + 1] + db.data[i + 2]) / 3; od.data[i] = od.data[i + 1] = od.data[i + 2] = 200 + v / 5; od.data[i + 3] = 255; }
      }
      oc.putImageData(od, 0, 0);
      return { size: [x.width, x.height, y.width, y.height], changed: n, share: n / (w * h), diff: out.toDataURL("image/png") };
    }, ["data:image/png;base64," + fs.readFileSync(A).toString("base64"), "data:image/png;base64," + fs.readFileSync(B).toString("base64")]);
    const sized = r.size[0] !== r.size[2] || r.size[1] !== r.size[3], status = sized ? "size changed" : r.share > 0.0005 ? "changed" : "same";
    if (status !== "same") { const d = path.join(out, f); fs.mkdirSync(path.dirname(d), { recursive: true }); fs.writeFileSync(d, Buffer.from(r.diff.split(",")[1], "base64")); }
    rows.push({ f, status, changed_pixels: r.changed, share: Math.round(r.share * 1e5) / 1e3 + "%" });
  }
  await b.close();
  fs.mkdirSync(out, { recursive: true }); fs.writeFileSync(path.join(out, "report.json"), JSON.stringify(rows, null, 1));
  for (const r of rows) console.log((r.status === "same" ? "ok    " : "DIFF  ") + r.f + " " + r.status + (r.share ? " (" + r.share + " of pixels)" : ""));
  const bad = rows.filter((r) => r.status !== "same"); console.log("visual: " + rows.length + " screens, " + bad.length + " differ from the approved baseline" + (bad.length ? "; diffs in " + out : ""));
  process.exitCode = bad.length ? 1 : 0;
}
function approve(now, base) {
  const who = process.env.VISUAL_APPROVED_BY, why = process.env.VISUAL_REASON;
  if (!who || !why || process.env.CI) { console.log("FAIL approval needs VISUAL_APPROVED_BY and VISUAL_REASON, and is never done by CI"); process.exitCode = 1; return; }
  const files = fs.readdirSync(now, { recursive: true }).filter((f) => String(f).endsWith(".png")).map(String), log = path.join(base, "APPROVALS.json");
  const hist = fs.existsSync(log) ? JSON.parse(fs.readFileSync(log, "utf8")) : [];
  const entry = { at: new Date().toISOString(), by: who, reason: why, files: {} };
  for (const f of files) { const d = path.join(base, f); fs.mkdirSync(path.dirname(d), { recursive: true }); fs.copyFileSync(path.join(now, f), d); entry.files[f] = crypto.createHash("sha256").update(fs.readFileSync(d)).digest("hex").slice(0, 16); }
  hist.push(entry); fs.writeFileSync(log, JSON.stringify(hist, null, 1)); console.log("approved " + files.length + " screens into " + base);
}
const [cmd, a, b2, c] = process.argv.slice(2);
if (cmd === "shoot") shoot(a); else if (cmd === "compare") compare(a, b2, c); else if (cmd === "approve") approve(a, b2);
else console.log("usage: visual.cjs shoot <dir> | compare <baseline> <new> <diffs> | approve <new> <baseline>");
