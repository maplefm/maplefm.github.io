// A made-up price change file (tools/daychange.py, data/daychange-<world>.json) for tests that open the front page on the
// recorded pack: real item names, invented prices. Every fifth item has no figure at all ("Too few sales") and every
// fifth one a day's price but no clear change, so both are on the screen with the risers, the fallers and the unchanged.
const FX = require("./fixture.cjs"), RAW = "https://raw.githubusercontent.com/maplefm/maplefm.github.io/live/data/";
function make(world, o = {}) {
  const ix = FX.load(FX.pack), e = ix.entries[RAW + "summary-public.json"], rows = JSON.parse(FX.body(ix, e).toString()).rows, zen = world === "Zenith", items = {}, mids = {};
  const day = new Date(ix.at - 5 * 36e5 - (o.old || 1) * 864e5).toISOString().slice(0, 10);   // the last full Eastern day
  rows.forEach((r, k) => {
    if (!(r.typ > 0) || k % 5 === 4) return; const way = [1, -1, 0][k % 3], end = Math.round(r.typ * (zen ? 0.9 : 1.02)), L = [0, 1, 2, 3, 4, 5, 6, 7].map((d) => Math.round(end * (1 - way * (7 - d) * (0.012 + (k % 7) * 0.006))));
    if (k % 2) L[2] = null;   // a day with too few sales in between: the small line goes past it
    const ch = (g) => { const a = L[7 - g]; if (!a) return null; const v = end / a - 1; return Math.abs(v) < 0.005 ? 0 : Math.round(v * 1e4) / 1e4; }, c = k % 5 === 3 ? [null, null, null, null] : [zen ? null : ch(1), zen ? null : ch(3), ch(7), null];
    items[r.item] = c; mids[r.item] = L;
  });
  return { world, day, items, mids };
}
const head = { "access-control-allow-origin": "*" };
// every world's file, for one browser context; none: the files are missing, as on a day the job didn't run
async function use(ctx, o = {}) {
  await ctx.route(/\/live\/data\/daychange-(windia|zenith)\.json/, (r) => { const w = /zenith/.test(r.request().url()) ? "Zenith" : "Windia"; return o.none ? r.fulfill({ status: 404, headers: head, body: "" }) : r.fulfill({ status: 200, contentType: "application/json", headers: head, body: JSON.stringify(make(w, o)) }); });
}
module.exports = { make, use };
