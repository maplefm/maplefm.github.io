// The names the site takes as the owner's partner feed (Dec 20 2026, P8). The board (sure() and OFF_LADDER_WHO),
// tools/accuracy.py, tools/health.py and tools/sourcewatch.py treat scans filed under "Partner" or "VioletScanner" as
// the partner's: taken as fact, kept off the ladder and out of scanner pay. So nobody else may post under them: any
// other scanner that sends one gets "-<tag>" added, the way tools/inbox.py treats the crew's names.
// The partner's install is found by a fingerprint of its hashed id, sha256("clubfm-show-as:" + hid), never by its
// install tag: this file is public and holds no tag. tools/inbox.py keeps the same table; tests/partner-name.py checks
// that the two agree.
export const FEED_NAMES = new Set(["partner", "violetscanner"]);
export const SHOW_AS = { "c68cd4de8b5f0b8bc6d689d3fa0dd29aa76f7dba0a0e7180437bc78d50935b32": "Partner" };   // fingerprint -> the name its scans are filed under (owner's call, Nov 28 2026)

// nm: the name a post came with. hid: the scanner's hashed id (sha256("fm-inbox:" + id), first 16). sha: hex SHA-256.
export async function shownName(nm, hid, sha) {
  const fp = await sha("clubfm-show-as:" + hid);
  if (Object.prototype.hasOwnProperty.call(SHOW_AS, fp)) return SHOW_AS[fp];
  const clean = String(nm == null ? "" : nm).replace(/[^A-Za-z0-9 _.\-]/g, "").trim();
  if (FEED_NAMES.has(clean.toLowerCase())) return clean + "-" + String(hid).slice(0, 4);
  return nm;
}
