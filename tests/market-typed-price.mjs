// The market reads a typed price one way, and a price that can mean two things is asked about, never guessed.
// node tests/market-typed-price.mjs      MARKET_HTML points it at another page
import fs from "node:fs"; import path from "node:path";
const ROOT = path.join(path.dirname(new URL(import.meta.url).pathname), "..");
const html = fs.readFileSync(process.env.MARKET_HTML || path.join(ROOT, "market.html"), "utf8"), cut = (re) => { const m = re.exec(html); if (!m) throw Error("the page's price reader wasn't found"); return m[0]; };
const page = new Function(cut(/  function amount\(x\) \{[\s\S]*?\n  \}/) + "; return amount;")();
let bad = 0, n = 0; const ok = (name, c, got) => { n++; if (!c) { bad++; console.log("FAIL " + name + " | " + got); } };
const T = { "15m": 15e6, "2.5 mil": 2.5e6, "800k": 8e5, "1b": 1e9, "1,5b": 15e8, "15,5m": 155e5, "15,000,000": 15e6, "1,234,567": 1234567, "649.5k": 649500, "0.5m": 5e5, "3": 3, "0": 0, "12.345m": 12345e3, "1.25M": 125e4,
  // three digits behind the point or comma
  "1,200k": 12e5, "15,500k": 155e5, "1,200": 1200, "15,000": 15000, "650,000": 65e4, "15.000.000": 15e6, "1.234.567": 1234567, "1,200,000k": 12e8,
  "1.250m": 125e4, "12.500m": 125e5, "1,250b": 125e7, "1.000b": 1e9, "0.500k": 500, "0,500m": 5e5, "1,234.5k": 1234500, "1,234.500k": 1234500, "15 000 000": 15e6, "1 200k": 12e5, " 2.5  m ": 25e5,
  "15kk": 15e6, "1.5kk": 15e5, "1,5 kk": 15e5, "1.250kk": 125e4,
  // these can be two prices a thousand times apart
  "1.250": NaN, "1.200": NaN, "12.500": NaN, "15.000": NaN, "650.000": NaN, " 1.250 ": NaN, "1.200k": NaN, "15.000k": NaN, "12.345K": NaN, "15.000m": NaN, "1.000m": NaN, "1,250m": NaN, "15,000m": NaN, "15.000kk": NaN,
  "1500.000": NaN, "15000,000": NaN, "1234,567k": NaN, "1500.000k": NaN, "1234.567m": 1234567e3,
  // a decimal without a letter, or a space where the point belongs: the letter or the point was forgotten
  "1.5": NaN, "1,5": NaN, "15.5": NaN, "2.0": NaN, "0.5": NaN, "0.500": NaN, "1.2500": NaN, "1,234.5": NaN, "1,234,567.5": NaN, "1 5m": NaN, "1 5": NaN, "15 5": NaN, "1 50k": NaN, "1 .5m": 15e5,
  "": NaN, "abc": NaN, "1.2.3m": NaN, "1.200,000": NaN, "1,200.000.000": NaN, "15 mm": NaN, "-5m": NaN, "5m each": NaN };
for (const [t, want] of Object.entries(T)) { const got = page(t); ok("\"" + t + "\" is " + (want !== want ? "asked about" : want), Object.is(got, want), got); }
// every other way to write a price with a letter, and every whole number, reads as it always did
const was = (s) => { s = String(s).trim().toLowerCase().replace(/\s+/g, ""); const m = /^(\d+(?:[.,]\d+)?)(k|m|mil|mill|million|b|bil|billion)?$/.exec(s.replace(/,(?=\d{3}(\D|$))/g, "")); return m ? Math.round(parseFloat(m[1].replace(",", ".")) * (!m[2] ? 1 : m[2] === "k" ? 1e3 : m[2][0] === "m" ? 1e6 : 1e9)) : NaN; };
let same = 0; for (const a of ["0", "1", "7", "15", "999", "1234", "15000000"]) for (const s of ["", ".", ","]) for (const d of s ? ["0", "5", "25", "75", "1234", "00000"] : [""]) for (const u of [...(s ? [] : [""]), "k", "m", "mil", " million", "b", "bil"]) { const t = a + s + d + u, w = was(t); same++; ok("\"" + t + "\" as before", Object.is(page(t), w), [w, page(t)]); }
ok("a whole number reads as itself", [1, 999, 1000, 1234567, 5e10].every((x) => page(x) === x && page(x.toLocaleString("en-US")) === x), "");
// the figures the site writes itself, typed back: never another price, so a copied one is safe
const meso = new Function(/  function meso\(n\) \{[^\n]*\}/.exec(html)[0] + "; return meso;")(); let off = 0; for (let x = 1; x < 9e10; x = Math.ceil(x * 1.0007)) if (!(Math.abs(page(meso(x)) / x - 1) < 0.006)) off = off || [x, meso(x), page(meso(x))];
ok("the site's own short figures read back as themselves", !off, off); console.log(bad ? bad + " of " + n + " failed" : "all " + n + " pass"); process.exit(bad ? 1 : 0);
