// Loaded into every browser check with NODE_OPTIONS=--require (see .github/workflows/smoke.yml).
// Nov 29 2026: four smoke runs in one evening died on "page.goto: Timeout 30000ms exceeded" waiting for
// maplefm.gg's load event, while the same page loads in under 2 s before and after. A slow CDN fetch on the
// runner is not a site bug, so a navigation that times out gets one more try; a real outage still fails twice.
const path = require("path");
let Page;
try {
  const root = path.dirname(require.resolve("playwright-core/package.json"));
  Page = require(path.join(root, "lib/client/page.js")).Page;
} catch (e) {}
if (Page && !Page.prototype.__gotoRetry) {
  const goto = Page.prototype.goto;
  Page.prototype.goto = async function (url, opts) {
    try {
      return await goto.call(this, url, opts);
    } catch (e) {
      if (!e || e.name !== "TimeoutError") throw e;
      console.log(`note: ${url} did not finish loading in time, trying once more`);
      return await goto.call(this, url, opts);
    }
  };
  Page.prototype.__gotoRetry = true;
}
