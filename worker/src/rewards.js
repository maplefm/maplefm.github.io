// Quest reward reports: signed-in players say what a quest really gave them, and the site trusts each field by who
// said it. The owner's word is final. A Club member's report goes live on its own. Anyone else needs a second
// player reporting the same value, a matching stream read, or the owner's approval. Nothing here names a player in
// public output.
//
// KV (env.ACCOUNTS):  qrep:<qid>:<uid>  one report per player per quest (metadata holds it, so a list is enough)
//                     qrep:ok:<qid>     {field: value-key} values the owner approved
//                     qrep:stream:<qid> {n, exp, meso, fame, get} facts the stream reader has for this quest
//                     qrep:live         the public answer, rebuilt after every change
export const FIELDS = ["exp", "meso", "fame", "get"];
const LIMITS = { exp: 5e7, meso: 1e8, fame: 100 };
const DAY = 86400;

// ---- pure rules (tests/quest-reports.mjs) -------------------------------------------------------------------
export function cleanReport(b) {
  if (!b || typeof b !== "object") return null;
  const qid = String(b.qid == null ? "" : b.qid).replace(/[^0-9]/g, "").slice(0, 9);
  const n = String(b.n || "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!qid || n.length < 2) return null;
  const f = {};
  for (const k of ["exp", "meso", "fame"]) {
    if (b[k] === undefined || b[k] === null || b[k] === "") continue;
    const v = Number(b[k]);
    if (!Number.isFinite(v) || Math.round(v) !== v) return null;
    if (k === "fame" ? Math.abs(v) > LIMITS.fame : (v < 0 || v > LIMITS[k])) return null;
    f[k] = v;
  }
  if (b.get !== undefined && b.get !== null) {
    if (!Array.isArray(b.get) || b.get.length > 8) return null;
    const rows = [];
    for (const r of b.get) {
      const name = String((Array.isArray(r) ? r[0] : r && r.n) || "").replace(/[\u0000-\u001f<>]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
      const c = Number(Array.isArray(r) ? r[1] : r && r.c);
      if (name.length < 2 || !Number.isFinite(c) || Math.round(c) !== c || c < 1 || c > 9999) return null;
      rows.push([name, c]);
    }
    f.get = rows.sort((a, b) => a[0].toLowerCase() < b[0].toLowerCase() ? -1 : 1);
  }
  if (!Object.keys(f).length) return null;
  return { qid, n, f };
}

// one comparable key per value: item lists ignore order and letter case
export function vkey(field, v) {
  if (field !== "get") return String(v);
  return JSON.stringify((v || []).map((r) => [String(r[0]).toLowerCase(), Number(r[1])]).sort((a, b) => a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]));
}

const RANK = { owner: 3, club: 2, member: 1 };
// reports: [{uid, tier: "owner"|"club"|"member", n, f, t}] for ONE quest. approved: {field: vkey}. stream: {field: value}
// -> {n, live: {field: {v, by}}, pending: {field: [{v, uids, tiers}]}}
export function decide(reports, approved, stream) {
  approved = approved || {}; stream = stream || {};
  const out = { n: "", live: {}, pending: {} };
  if (!reports.length) return out;
  // the quest name most reporters used (they all come from the same page, so this is normally unanimous)
  const names = new Map(); for (const r of reports) names.set(r.n, (names.get(r.n) || 0) + 1);
  out.n = [...names].sort((a, b) => b[1] - a[1])[0][0];
  for (const fld of FIELDS) {
    const rs = reports.filter((r) => r.n === out.n && r.f && r.f[fld] !== undefined);
    if (!rs.length) continue;
    const groups = new Map();
    for (const r of rs) {
      const k = vkey(fld, r.f[fld]); let g = groups.get(k);
      if (!g) groups.set(k, g = { k, v: r.f[fld], uids: new Set(), top: 0, t: 0 });
      g.uids.add(String(r.uid)); g.top = Math.max(g.top, RANK[r.tier] || 1); g.t = Math.max(g.t, r.t || 0);
    }
    const gs = [...groups.values()];
    const pick = (test) => gs.filter(test).sort((a, b) => b.t - a.t)[0];
    let g, by;
    if ((g = pick((x) => x.top === 3))) by = "owner";
    else if (approved[fld] !== undefined && (g = pick((x) => x.k === approved[fld]))) by = "approved";
    else if ((g = pick((x) => x.top === 2))) by = "club";
    else if ((g = gs.filter((x) => x.uids.size >= 2).sort((a, b) => b.uids.size - a.uids.size || b.t - a.t)[0])) {
      // two players agreeing only counts when no other value has as many players behind it
      if (gs.filter((x) => x.uids.size === g.uids.size).length > 1) g = null; else by = "players";
    }
    if (!g && stream[fld] !== undefined && (g = pick((x) => x.k === vkey(fld, stream[fld])))) by = "stream";
    if (g) out.live[fld] = { v: g.v, by, t: g.t };
    const rest = gs.filter((x) => x !== g);
    if (rest.length && (!g || by === "players" || by === "stream")) out.pending[fld] = rest.map((x) => ({ v: x.v, uids: [...x.uids], n: x.uids.size }));
    if (!g) out.pending[fld] = gs.map((x) => ({ v: x.v, uids: [...x.uids], n: x.uids.size }));
  }
  return out;
}

const BYWORD = { owner: "the owner, in game", approved: "a player, checked by the owner", club: "a Club member, in game", players: "two players, in game", stream: "a player, matched on a stream" };
// the same shape as tools/quests_seen.json "quests", so the guide build applies it with the code it already trusts
export function publicEntry(d) {
  const flds = FIELDS.filter((f) => d.live[f]);
  if (!flds.length) return null;
  const e = { n: d.n, fields: flds };
  let t = 0, rank = 9;
  const order = ["owner", "approved", "club", "players", "stream"];
  for (const f of flds) { e[f] = d.live[f].v; t = Math.max(t, d.live[f].t || 0); rank = Math.min(rank, order.indexOf(d.live[f].by)); }
  e.seen = new Date(t || 0).toISOString().slice(0, 10);
  e.by = BYWORD[order[Math.max(0, rank)]];   // the most trusted source behind any field of this quest
  return e;
}

// ---- storage ------------------------------------------------------------------------------------------------
async function reportsFor(env, qid) {
  const out = []; let cursor;
  do {
    const r = await env.ACCOUNTS.list({ prefix: "qrep:" + qid + ":", cursor });
    for (const k of r.keys) if (k.metadata) out.push(k.metadata);
    cursor = r.list_complete ? null : r.cursor;
  } while (cursor);
  return out;
}
async function rebuild(env, qid) {
  const [reps, ok, st, live] = await Promise.all([reportsFor(env, qid), env.ACCOUNTS.get("qrep:ok:" + qid, "json"), env.ACCOUNTS.get("qrep:stream:" + qid, "json"), env.ACCOUNTS.get("qrep:live", "json")]);
  const d = decide(reps, ok || {}, st || {});
  const L = live && live.quests ? live : { quests: {}, pending: {} };
  const e = publicEntry(d);
  if (e) L.quests[qid] = e; else delete L.quests[qid];
  const pend = Object.keys(d.pending);
  if (pend.length) L.pending[qid] = { n: d.n, fields: pend }; else delete L.pending[qid];
  L.at = Date.now();
  await env.ACCOUNTS.put("qrep:live", JSON.stringify(L));
  return d;
}
const show = (fld, v) => fld === "get" ? (v || []).map((r) => r[1] + " " + r[0]).join(", ") || "no items" : Number(v).toLocaleString("en-US") + (fld === "exp" ? " EXP" : fld === "meso" ? " mesos" : " fame");

// H: {whoami, isAdmin, isClub, json, overLimit, dmAdmins}
export async function rewardRoute(req, env, url, H) {
  const p = url.pathname, J = H.json, CORS = { "Access-Control-Allow-Origin": "*" };
  if (p === "/public/quest-reports" && req.method === "GET") {
    const L = (await env.ACCOUNTS.get("qrep:live", "json")) || { quests: {} };
    return J({ at: L.at || 0, quests: L.quests || {} }, 200, Object.assign({ "Cache-Control": "public, max-age=300" }, CORS));
  }
  const me = await H.whoami(req, env);
  if (p === "/quest/report" && req.method === "POST") {
    if (!me) return J({ error: "sign in" }, 401);
    if (me.locked) return J({ error: "locked" }, 403);
    if (H.overLimit("qr:" + me.id, 30, 3600)) return J({ error: "slow down" }, 429);
    let b; try { b = JSON.parse(await req.text()); } catch (e) { return J({ error: "bad" }, 400); }
    const c = cleanReport(b);
    if (!c) return J({ error: "bad" }, 400);
    const day = new Date().toISOString().slice(0, 10), ck = "qrepcnt:" + day + ":" + me.id, n = Number(await env.ACCOUNTS.get(ck) || 0);
    if (n >= 60) return J({ error: "limit" }, 429);
    await env.ACCOUNTS.put(ck, String(n + 1), { expirationTtl: 2 * DAY });
    const tier = H.isAdmin(me, env) ? "owner" : (await H.isClub(me, env)) ? "club" : "member";
    const rec = { qid: c.qid, n: c.n, uid: String(me.id), who: String(me.name || me.username || "").slice(0, 40), tier, f: c.f, t: Date.now() };
    if (new TextEncoder().encode(JSON.stringify(rec)).length > 1000) return J({ error: "too long" }, 400);
    await env.ACCOUNTS.put("qrep:" + c.qid + ":" + me.id, "1", { metadata: rec });
    const d = await rebuild(env, c.qid);
    const status = {}; for (const f of Object.keys(c.f)) status[f] = d.live[f] && vkey(f, d.live[f].v) === vkey(f, c.f[f]) ? "live" : "waiting";
    const waiting = Object.keys(status).filter((f) => status[f] === "waiting");
    if (waiting.length && H.dmAdmins) {
      const dk = "qrepdm:" + day, dn = Number(await env.ACCOUNTS.get(dk) || 0);
      if (dn < 20) {
        await env.ACCOUNTS.put(dk, String(dn + 1), { expirationTtl: 2 * DAY });
        try { await H.dmAdmins("**" + c.n + "** (quest " + c.qid + ")\n" + waiting.map((f) => show(f, c.f[f])).join("\n") + "\nFrom " + rec.who + ". Waiting for a second matching report.\nApprove or reject: https://maplefm.gg/admin/quest-reports/", "Quest reward report"); } catch (e) {}
      }
    }
    return J({ ok: true, status });
  }
  if (p === "/quest/reports/mine" && req.method === "GET") {
    if (!me) return J({ error: "sign in" }, 401);
    const qid = String(url.searchParams.get("qid") || "").replace(/[^0-9]/g, "");
    if (!qid) return J({ error: "bad" }, 400);
    const r = await env.ACCOUNTS.getWithMetadata("qrep:" + qid + ":" + me.id);
    if (!r || !r.metadata) return J({ report: null }, 200, { "Cache-Control": "no-store" });
    const d = decide(await reportsFor(env, qid), (await env.ACCOUNTS.get("qrep:ok:" + qid, "json")) || {}, (await env.ACCOUNTS.get("qrep:stream:" + qid, "json")) || {});
    const status = {}; for (const f of Object.keys(r.metadata.f)) status[f] = d.live[f] && vkey(f, d.live[f].v) === vkey(f, r.metadata.f[f]) ? "live" : "waiting";
    return J({ report: { f: r.metadata.f, t: r.metadata.t }, status }, 200, { "Cache-Control": "no-store" });
  }
  if (p === "/admin/quest-reports") {
    if (!H.isAdmin(me, env)) return J({ error: "admin only" }, 403);
    if (req.method === "GET") {
      const L = (await env.ACCOUNTS.get("qrep:live", "json")) || { quests: {}, pending: {} };
      const out = [];
      for (const qid of Object.keys(L.pending || {}).slice(0, 100)) {
        const reps = await reportsFor(env, qid);
        const d = decide(reps, (await env.ACCOUNTS.get("qrep:ok:" + qid, "json")) || {}, (await env.ACCOUNTS.get("qrep:stream:" + qid, "json")) || {});
        const who = new Map(reps.map((r) => [String(r.uid), r.who || r.uid]));
        for (const f of Object.keys(d.pending)) for (const g of d.pending[f]) out.push({ qid, n: d.n, field: f, value: g.v, text: show(f, g.v), key: vkey(f, g.v), from: g.uids.map((u) => who.get(u) || u), live: d.live[f] ? show(f, d.live[f].v) : null });
      }
      return J({ pending: out, live: Object.keys(L.quests || {}).length }, 200, { "Cache-Control": "no-store" });
    }
    if (req.method === "POST") {
      let b; try { b = JSON.parse(await req.text()); } catch (e) { return J({ error: "bad" }, 400); }
      const qid = String(b.qid || "").replace(/[^0-9]/g, ""), fld = String(b.field || "");
      if (!qid || !FIELDS.includes(fld) || typeof b.key !== "string") return J({ error: "bad" }, 400);
      if (b.ok) {
        const ok = (await env.ACCOUNTS.get("qrep:ok:" + qid, "json")) || {}; ok[fld] = b.key;
        await env.ACCOUNTS.put("qrep:ok:" + qid, JSON.stringify(ok));
      } else {
        // a rejected value is taken out of every report that carries it; a report left with nothing is deleted
        for (const r of await reportsFor(env, qid)) {
          if (!r.f || r.f[fld] === undefined || vkey(fld, r.f[fld]) !== b.key) continue;
          delete r.f[fld];
          if (Object.keys(r.f).length) await env.ACCOUNTS.put("qrep:" + qid + ":" + r.uid, "1", { metadata: r });
          else await env.ACCOUNTS.delete("qrep:" + qid + ":" + r.uid);
        }
      }
      const d = await rebuild(env, qid);
      return J({ ok: true, live: d.live, pending: d.pending });
    }
  }
  return null;
}

// the stream reader's facts for one quest (step 6 of the quest build calls this through /inbox with its own key)
export async function streamFact(env, qid, fact) {
  qid = String(qid).replace(/[^0-9]/g, ""); if (!qid) return null;
  await env.ACCOUNTS.put("qrep:stream:" + qid, JSON.stringify(fact));
  return rebuild(env, qid);
}
