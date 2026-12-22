// A unique id for every upload the Worker stamps itself (the partner's /inbox/simple posts; Development Cycle 8).
// seq stays a millisecond time, because tools/inbox.py checks that it is one and orders uploads by it, but it never
// repeats within one Worker instance. u is a random id carried on every part of the upload, so two uploads handled
// in the same millisecond, even by two instances, are told apart: tools/inbox.py groups an upload's parts by
// (id, seq, u). Before, seq = Date.now() alone, and two posts handled in the same millisecond shared it (PR 977 works
// around that on the pump's side; this removes the cause).
let LAST = 0;
export function nextUpload(now = Date.now()) {
  const seq = Math.max(Math.floor(now), LAST + 1);
  LAST = seq;
  return { seq, u: crypto.randomUUID().replace(/-/g, "") };
}
