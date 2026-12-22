// One way to send a direct message from the Club FM bot, and an honest answer about what became of it (Dec 22 2026).
// Several senders counted a message as delivered without asking Discord, lost it when Discord was busy, or knocked on
// the same closed door every 5 minutes. Nothing here decides who gets a message; it only sends and reports.
//
//   const r = await dmSend(env, id, { embeds: [...] }, { key: "watch|" + id + "|" + deal, rest: true });
//
// r.status   sent      Discord took it (r.id is the message). The only answer that may be recorded or shown as delivered.
//            closed    this person takes no messages from the bot. With rest, nobody asks again for a day.
//            refused   Discord said no to this message. Nothing was delivered.
//            later     nothing was delivered, and trying again later is safe. r.limited: rate limited; r.all: for every
//                      message the bot sends, so stop the run.
//            unclear   no answer, or Discord failed part way. It may have arrived: never send it again.
// r.code     Discord's HTTP status (0: no answer).
//
// body: a message object, or a ready FormData (a picture attached). key: anything that names this message for good. An
// object with a key gets one more try after an unclear answer, under a nonce Discord checks, so it can't arrive twice.
// Only a short rate limit (up to WAIT_MAX seconds) is waited for.
const WAIT_MAX = 3, TIMEOUT = 8000, REST = 86400;
const base = (env) => env.DISCORD_API || "https://discord.com/api/v10";
const pause = (s) => new Promise((ok) => setTimeout(ok, s * 1000));

async function call(env, path, body, sleep) {
  const form = typeof FormData !== "undefined" && body instanceof FormData, H = { Authorization: "Bot " + env.DISCORD_BOT_TOKEN };
  if (!form) H["Content-Type"] = "application/json";
  for (let i = 0; ; i++) {
    let r, j = null;
    try { r = await fetch(base(env) + path, { method: "POST", headers: H, body: form ? body : JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT) }); } catch (e) { return { code: 0, j: {} }; }
    try { j = await r.json(); } catch (e) {}
    const out = { code: r.status, j: j || {} };
    if (r.status !== 429) return out;
    out.wait = Number(out.j.retry_after) || Number(r.headers && r.headers.get && r.headers.get("retry-after")) || 1;
    if (i || out.wait > WAIT_MAX) return out;
    await sleep(out.wait);
  }
}
async function nonceOf(key) {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(key))));
  return Array.from(h.slice(0, 12), (b) => b.toString(16).padStart(2, "0")).join("");      // 24 characters; Discord takes 25
}
// 50007: takes no messages from the bot; 50278: shares no server with it; 50033, 10013: no such person
const CLOSED = [50007, 50278, 50033, 10013];

export async function dmSend(env, id, body, opts) {
  opts = opts || {};
  const sleep = opts.sleep || pause, chans = opts.chans || {}, restKey = "dm-off:" + id;
  if (!env.DISCORD_BOT_TOKEN) return { status: "refused", code: 0, why: "no bot" };
  if (opts.rest && await env.ACCOUNTS.get(restKey).catch(() => null)) return { status: "closed", code: 0, resting: true };
  const no = async (r) => {
    if (r.code === 429) return { status: "later", code: 429, limited: true, all: !!r.j.global, wait: r.wait };
    if (CLOSED.includes(r.j.code) || (r.code === 403 && !r.j.code)) {
      if (opts.rest) await env.ACCOUNTS.put(restKey, "1", { expirationTtl: REST }).catch(() => {});
      return { status: "closed", code: r.code };
    }
    return { status: "refused", code: r.code };
  };
  if (!chans[id]) {
    const r = await call(env, "/users/@me/channels", { recipient_id: String(id) }, sleep);
    if (!r.j.id) return !r.code || r.code >= 500 ? { status: "later", code: r.code } : no(r);      // opening a channel delivers nothing
    chans[id] = r.j.id;
  }
  const form = typeof FormData !== "undefined" && body instanceof FormData, safe = !form && !!opts.key;
  const send = safe ? Object.assign({}, body, { nonce: await nonceOf(opts.key), enforce_nonce: true }) : body;
  for (let i = 0; ; i++) {
    const r = await call(env, "/channels/" + chans[id] + "/messages", send, sleep);
    if (r.code >= 200 && r.code < 300) return { status: "sent", code: r.code, id: r.j.id || "" };
    if (r.code && r.code < 500) return i && r.code === 429 ? { status: "unclear", code: r.code } : no(r);
    if (i || !safe) return { status: "unclear", code: r.code };
    await sleep(1);
  }
}
