// Changing a stored record without undoing someone else's change to it (Dec 22 2026, saved-data audit).
//
// KV has no "change only if it's still what I read": the last write to a key wins. Code that reads a record, does
// something slow (asks Discord, looks up a character) and then writes the whole record back therefore undoes every
// save made in between, although that save was answered "ok". Two rules stop it:
//   inTurn()    changes to one key happen one after another, across every running copy of the Worker. The turn is a row in
//               D1, because a D1 statement is all or nothing. A turn left behind by a crash ends by itself.
//   saveAcct()  reads the account again inside its turn and changes only the fields it is meant to change.
// Left over, and written down on purpose: Cloudflare may show another place a KV value up to 60 seconds late, so two
// changes to one record from two parts of the world within a minute can still miss each other.
const HOLD = 5000, WAIT = 7000;   // a turn lasts at most HOLD ms; waiting longer than that always gets one
let made = null;
const table = (db) => made === db ? null : db.prepare("CREATE TABLE IF NOT EXISTS turns (k TEXT PRIMARY KEY, who TEXT NOT NULL, until INTEGER NOT NULL)").run().then(() => { made = db; });

export async function inTurn(env, key, change) {
  const who = crypto.randomUUID(), start = Date.now(); let mine = false, nap = 20;
  try {
    await table(env.INBOX_DB);
    while (!mine && Date.now() - start < WAIT) {
      const t = Date.now();
      const r = await env.INBOX_DB.prepare("INSERT INTO turns (k, who, until) VALUES (?, ?, ?) ON CONFLICT(k) DO UPDATE SET who = excluded.who, until = excluded.until WHERE turns.until < ? RETURNING who").bind(key, who, t + HOLD, t).first();
      mine = !!r && r.who === who;
      // quick at first, then slower: about 35 tries at most, as a request may only make so many database calls
      if (!mine) { await new Promise((ok) => setTimeout(ok, nap * (0.5 + Math.random()))); nap = Math.min(250, nap * 1.6); }
    }
  } catch (e) { /* the database didn't answer: save without a turn, as before, rather than refuse the player's save */ }
  try { return await change(); }
  finally { if (mine) await env.INBOX_DB.prepare("DELETE FROM turns WHERE k = ? AND who = ?").bind(key, who).run().catch(() => {}); }
}

// what: the names of the fields of `a` to store, or a function that changes the stored account (false: nothing to store).
// `a` ends up as the account is stored, so the caller goes on with what is really there.
export async function saveAcct(env, a, what) {
  const key = "acct:" + a.id;
  return inTurn(env, key, async () => {
    const kept = (await env.ACCOUNTS.get(key, "json")) || JSON.parse(JSON.stringify(a));
    let store = true;
    if (typeof what === "function") store = what(kept) !== false;
    else for (const f of what) { if (a[f] === undefined) delete kept[f]; else kept[f] = a[f]; }
    if (store) await env.ACCOUNTS.put(key, JSON.stringify(kept));
    for (const f of Object.keys(a)) if (!(f in kept)) delete a[f];
    return Object.assign(a, kept);
  });
}
