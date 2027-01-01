// Record a pack (Dec 15 2026). The only way a pack is made.
//
//   node tests/record-pack.cjs market-a
//
// It asks the live site for the fixed list of addresses below, as a signed-out visitor, holds every answer in memory,
// rebuilds all of them under tests/privacy.cjs, and only then writes the pack. If one answer cannot be classified the
// run stops and nothing is written. No answer is written to disk, printed or logged as it came.
const fx = require("./fixture.cjs");
const RAW = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/", API = "https://api.maplefm.gg/", SITE = "https://maplefm.gg/";
const LIST = [
  ...["summary-public", "summary-zenith-public", "prices-windia", "prices-zenith", "ranks", "lifetime-public", "itemdb", "names", "itemguide", "nx_prices", "maintenance", "mapnames", "abbr", "stream-worlds-public"].map((n) => RAW + n + ".json"),
  ...["data/mobs.json", "i/missing.json", "download/version.json"].map((n) => SITE + n),
  ...["me", "public/stats", "public/scanners", "public/popular", "public/kofi-income", "public/gone", "public/supporters", "market?world=Windia", "market?world=Zenith",
    "data/snap?w=windia", "data/snap?w=zenith", "data/snap-status?w=windia", "data/snap-status?w=zenith", "data/fast", "data/fast?club=1", "data/fast?world=zenith"].map((n) => API + n),
];
(async () => {
  const pack = process.argv[2]; if (!/^[a-z0-9-]{2,30}$/.test(pack || "")) { console.log("usage: node tests/record-pack.cjs <pack>"); process.exit(2); }
  const at = Date.now(), raw = [];
  for (const url of LIST) {
    // no cookies, no credentials, no redirects followed: a signed-out visitor's read
    const res = await fetch(url, { redirect: "manual", credentials: "omit", headers: { Origin: "https://maplefm.gg" } });
    raw.push({ url: fx.norm(url), status: res.status, type: (res.headers.get("content-type") || "").split(";")[0], buf: Buffer.from(await res.arrayBuffer()) });
  }
  try { const rep = fx.writePack(pack, at, raw, "recorded by tests/record-pack.cjs"); console.log("recorded " + pack + ": " + JSON.stringify(rep)); }
  catch (e) { console.log("FAIL " + (e.reason ? e.message : "could not write the pack") + ". Nothing was written."); process.exit(1); }
})();
