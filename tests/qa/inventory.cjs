// Page and user-journey inventory (Cycle 4, owner section 5), built from a checkout so it never goes stale by hand.
// For every public page template: how many pages it has, one representative address, the scripts and data it reads,
// its interactive parts, and which existing checks in tests/ (and tests/qa) touch it, with whether a workflow runs them.
// Journeys (pricing first) are listed with their steps and the checks that cover them; gaps are listed at the end.
//   SITE_ROOT=<checkout> node tests/qa/inventory.cjs <out.json>
"use strict";
const fs = require("fs"), path = require("path");
const R = path.resolve(process.env.SITE_ROOT || path.join(__dirname, "..", "..")), OUT = process.argv[2] || "/tmp/site-inventory.json";
const rd = (f) => { try { return fs.readFileSync(path.join(R, f), "utf8"); } catch (e) { return ""; } };
const count = (dir) => { let n = 0; const walk = (d) => { for (const x of fs.readdirSync(d, { withFileTypes: true })) { if (x.isDirectory()) walk(path.join(d, x.name)); else if (x.name === "index.html") n++; } }; if (fs.existsSync(path.join(R, dir))) walk(path.join(R, dir)); return n; };
const first = (dir) => { const d = path.join(R, dir); if (!fs.existsSync(d)) return null; const x = fs.readdirSync(d, { withFileTypes: true }).filter((y) => y.isDirectory()).map((y) => y.name).sort()[0]; return x ? "/" + dir + "/" + x + "/" : null; };

// [id, area, path pattern, file for the representative page, pages, representative URL, what it is for]
const T = [
  ["board", "pricing", "/", "index.html", 1, "/", "the price board: search, popular items, every item's typical price, item cards, worlds"],
  ["item-card", "pricing", "/#item=<name>", "index.html", 1, "/#item=Work%20Gloves", "one item's prices: cheapest now, typical, last sold, where to buy, recent sales, price by stat, chart"],
  ["world-pages", "pricing", "/windia/, /zenith/", "windia/index.html", 2, "/zenith/", "a world's price list as a static page (for search engines and links)"],
  ["items-hub", "pricing", "/items/ and /items/<category>/", "items/index.html", count("items"), "/items/", "price lists by category and class"],
  ["item-page", "pricing", "/item/<slug>/", first("item") ? first("item").replace(/^\//, "").replace(/\/$/, "/index.html") : "", count("item"), "/item/work-gloves/", "one item's static page: price, stats, where it drops, quests"],
  ["share-card", "pricing", "/c/<slug>/", "", count("c"), first("c"), "share pages that link a single item price (social previews)"],
  ["market", "pricing", "/market.html, /market/", "market.html", 2, "/market.html", "the player market: members' buy and sell posts"],
  ["training", "game", "/training/ and /training/<levels>/", "training/index.html", count("training"), "/training/", "where to train by level"],
  ["map-page", "game", "/map/<slug>/", "", count("map"), "/map/henesys/", "a map: monsters, exits, minimap, directions, NPCs, quests"],
  ["map-tool", "game", "/map.html, /maps/", "map.html", 2, "/map.html", "the world map and route finder"],
  ["monster-page", "game", "/monster/<slug>/", "", count("monster"), "/monster/snail/", "a monster: stats, maps, drops with prices"],
  ["monsters-hub", "game", "/monsters/", "monsters/index.html", 1, "/monsters/", "all monsters"],
  ["quests", "game", "/quests.html, /quests/<group>/", "quests.html", 1 + count("quests"), "/quests.html", "the quest tracker and quest lists"],
  ["quest-page", "game", "/quest/<slug>/", "", count("quest"), first("quest"), "a quest: steps, items, rewards"],
  ["crafting", "game", "/crafting/", "crafting/index.html", count("crafting"), "/crafting/", "crafting recipes with costs"],
  ["builds", "game", "/builds/", "builds/index.html", count("builds"), "/builds/", "class builds"],
  ["guides", "game", "/guides/", "guides/index.html", count("guides"), "/guides/", "guides"],
  ["recap", "community", "/recap/", "recap/index.html", count("recap"), "/recap/", "market recaps"],
  ["earn", "earn", "/earn.html, /scan/, /download/", "earn.html", 3, "/earn.html", "Earn by scanning: FM Watcher download, pay, ranks"],
  ["help", "site", "how-it-works, contribute, report, shortcuts, streamers, shop, terms", "how-it-works.html", 7, "/how-it-works.html", "help and policy pages"],
  ["not-found", "site", "/404.html", "404.html", 1, "/no-such-page/", "the page for an address that does not exist"],
];
const PRIVATE = ["admin/", "niru/", "bot/", "sk/", "i/"];   // not public templates: listed so nobody adds them by mistake

// tests: which files mention each template, and which are run by a workflow
const TD = path.join(R, "tests"), tests = fs.readdirSync(TD).filter((f) => /\.(cjs|mjs|js|py|sh)$/.test(f));
const wf = fs.readdirSync(path.join(R, ".github/workflows")).map((f) => rd(".github/workflows/" + f)).join("\n");
const wired = new Set(tests.filter((f) => wf.indexOf("tests/" + f) >= 0));
const src = {}; for (const f of tests) src[f] = fs.readFileSync(path.join(TD, f), "utf8");
const NEEDLE = {
  board: [/maplefm\.gg\/["'`]|maplefm\.gg\/\(|#rows|index\.html/], "item-card": [/#ip\b|item=/], "world-pages": [/\/zenith\/|\/windia\//], "items-hub": [/\/items\//],
  "item-page": [/\/item\//], "share-card": [/\/c\//], market: [/market\.html|\/market\//], training: [/\/training\//], "map-page": [/\/map\//], "map-tool": [/map\.html|\/maps\//],
  "monster-page": [/\/monster\//], "monsters-hub": [/\/monsters\//], quests: [/quests\.html|\/quests\//], "quest-page": [/\/quest\//], crafting: [/\/crafting\//], builds: [/\/builds\//],
  guides: [/\/guides\//], recap: [/\/recap\//], earn: [/earn\.html|\/scan\/|\/download\//], help: [/how-it-works|contribute\.html|shortcuts\.html|terms\.html/], "not-found": [/404/],
};
const reads = (html) => [...new Set((html.match(/(?:src|href)="(\/?assets\/[^"?#]+\.(?:js|css))/g) || []).map((x) => x.replace(/^(src|href)="\/?/, "")))];
const datas = (txt) => [...new Set((txt.match(/(?:\/data\/|live\/data\/)[a-z0-9_-]+\.json|api\.maplefm\.gg\/[a-z/-]+/gi) || []))].slice(0, 25);
const parts = (html) => { const n = (re) => (html.match(re) || []).length; return { buttons: n(/<button\b/g), inputs: n(/<input\b/g), selects: n(/<select\b/g), links: n(/<a\b/g), forms: n(/<form\b/g) }; };

const templates = T.map(([id, area, pattern, file, pages, url, what]) => {
  const html = file ? rd(file) : "";
  const js = reads(html).filter((f) => f.endsWith(".js")).map((f) => rd(f)).join("\n");
  const cov = tests.filter((f) => (NEEDLE[id] || []).some((re) => re.test(src[f])));
  return { id, area, pattern, pages, representative: url, purpose: what, scripts: reads(html), data_reads: datas(html + js), interactive: html ? parts(html) : null,
    checks: cov.map((f) => ({ file: "tests/" + f, in_workflow: wired.has(f) })), checks_in_workflow: cov.filter((f) => wired.has(f)).length };
});

// journeys: the player tasks of owner section 7, pricing first. covered_by = existing checks that walk the same steps
const J = [
  ["find-price", "pricing", "Find an item and see its current price", ["open /", "type the name", "pick the suggestion", "read typical and cheapest on the card"], ["search-ux.cjs", "frontdoor-ux.cjs", "quickcard-ux.cjs", "qa/usability.cjs"]],
  ["is-it-fair", "pricing", "Tell whether a price is reasonable", ["open the item card", "compare cheapest, typical, last sold and the 24h change", "open the chart"], ["qa/usability.cjs"]],
  ["cheapest-listing", "pricing", "Find the cheapest listing and where it is", ["open the item card", "Where to buy, sorted by price", "read channel and FM room"], ["cheapest-now-shared.cjs", "qa/usability.cjs"]],
  ["equipment-by-stats", "pricing", "Price equipment by its stats", ["open an equipment card", "Price by stat", "enter stats"], ["price-by-stat-ux.cjs", "advsearch-ux.cjs"]],
  ["switch-world", "pricing", "Switch between Windia and Zenith", ["press Zenith", "the same item's Zenith price"], ["world-ux.cjs", "worlds-switch.cjs", "market-worlds-ux.cjs", "qa/usability.cjs"]],
  ["price-history", "pricing", "Review an item's price history", ["open the item card", "the chart and 24h / 7d change"], ["qa/usability.cjs"]],
  ["share-price", "pricing", "Share a price link and land on the same item", ["copy the link", "open it fresh"], ["link-landing-ux.cjs"]],
  ["find-monster", "game", "Find a monster and its drops", ["site search", "monster page", "drops with prices"], ["sitesearch-ux.cjs", "pages-ux.cjs", "qa/usability.cjs"]],
  ["training-map", "game", "Find a training map for my level", ["Training", "level range", "map page", "Directions"], ["wayfinding.cjs", "maple-island-ux.cjs", "qa/usability.cjs"]],
  ["go-back", "site", "Go back to where I was", ["open a card or page", "Back"], ["wayfinding.cjs", "drawer-ux.cjs"]],
  ["phone-nav", "site", "Get around on a phone", ["bottom menu", "every section", "home"], ["getting-around.cjs", "pages.cjs"]],
];
const journeys = J.map(([id, area, task, steps, cov]) => ({ id, area, task, steps, checks: cov.map((f) => ({ file: "tests/" + f, exists: fs.existsSync(path.join(TD, f)), in_workflow: wired.has(f) })) }));

const gaps = [];
for (const t of templates) if (!t.checks_in_workflow) gaps.push({ template: t.id, area: t.area, pages: t.pages, gap: t.checks.length ? "checked only by scripts no workflow runs: " + t.checks.map((c) => c.file).join(", ") : "no check mentions it" });
for (const j of journeys) if (!j.checks.some((c) => c.exists && c.in_workflow)) gaps.push({ journey: j.id, area: j.area, gap: "no workflow-run check walks this task" });
gaps.push({ all: true, gap: "no check used a tablet viewport before tests/qa/visual.cjs (thread 02 found the same)" });

const out = { schema: "clubfm.site-inventory/1", built_from: R, commit: (() => { try { return require("child_process").execSync("git -C " + JSON.stringify(R) + " rev-parse --short=11 HEAD", { encoding: "utf8" }).trim(); } catch (e) { return null; } })(),
  pages_total: templates.reduce((n, t) => n + t.pages, 0), templates, not_public: PRIVATE, journeys, tests: { files: tests.length, in_workflow: wired.size }, gaps };
fs.writeFileSync(OUT, JSON.stringify(out, null, 1));
console.log(JSON.stringify({ templates: templates.length, pages: out.pages_total, journeys: journeys.length, tests: out.tests, gaps: gaps.length }));
