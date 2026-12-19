"""Independent check of the emergency preservation copy of the Worker's raw inbox posts (owner approved M9, Cycle 7).

Written by thread 02 without reusing the creation job's code (.github/preserve/*) or the pump's reader
(tools/inbox.py). Read-only: it clones the private archive branch, decrypts in runner memory/tmp, and optionally
reads a sample of pages from the Worker's /inbox/pull with after >= 1 (the read-only call; after=0, which deletes,
is refused here). The job log prints aggregate counts, sizes and pass/fail only: never a post, a name, a scanner id,
a seller, a price or a post id.

Exit 0 = every check passed; 1 = a check failed; 2 = could not run (missing secret, clone failed).
"""
import os, sys, json, gzip, hashlib, hmac, base64, zlib, re, datetime, collections, urllib.request, time

COPY = sys.argv[1] if len(sys.argv) > 1 else "/tmp/copy"
KSRC = os.environ.get("INBOX_KEY") or ""
PULL = os.environ.get("INBOX_PULL_KEY") or ""
SAMPLE_PAGES = int(os.environ.get("SAMPLE_PAGES") or "12")
FAIL = []


def fail(msg):
    FAIL.append(msg); print("FAIL", msg)


def ok(msg):
    print("ok  ", msg)


def key():
    # derivation as documented in MANIFEST.json "encryption" (the document, not the creating code)
    return hmac.new(KSRC.encode(), b"clubfm-raw-posts-preserve-v1", hashlib.sha256).digest()


KNOWN_KEYS = {"rows", "rows_Windia", "rows_Zenith", "sold_rows", "sold_Windia", "sold_Zenith", "rows_with_stats", "rows_quantity_over_1",
              "posts_partner_endpoint", "posts_other", "docs_past_20_not_counted", "posts", "uploads_complete", "distinct_sold_listings", "docs_watcher-shop", "docs_watcher-chat"}


def safe(k):
    """a count's name goes in the public log only if it is a known field (a doc source could carry free text)"""
    return k if k in KNOWN_KEYS else "other field (name withheld)"


def stats_blank(x):
    """stats that carry no reading: only SLOTS/UP keys, all 0, no _ok/_ex mark (the pump drops these; counted apart)"""
    if not isinstance(x, dict) or x.get("_ok") or x.get("_ex"): return False
    ks = [k for k in x if not str(k).startswith("_")]
    return bool(ks) and set(ks) <= {"SLOTS", "UP"} and all(x[k] == 0 for k in ks)


def count_upload(c, pre, sid, u, sold_ids):
    try:
        docs = json.loads(zlib.decompress(base64.b64decode("".join(u["k"][i] for i in range(u["n"])))))
    except Exception:
        c[pre + "uploads_unreadable"] += 1; return
    c[pre + "uploads_complete"] += 1
    if not isinstance(docs, list):
        c[pre + "uploads_not_list"] += 1; return
    sh = hashlib.sha256(sid.encode()).hexdigest()[:8]
    if len(docs) > 20: c[pre + "docs_past_20_not_counted"] += len(docs) - 20
    for doc in docs[:20]:
        if not isinstance(doc, dict): continue
        c[pre + "docs_" + str(doc.get("src"))[:16]] += 1
        for r in (doc.get("rows") or []):
            if not isinstance(r, dict): continue
            c[pre + "rows"] += 1
            w = str(r.get("w") or "Windia")[:10]
            c[pre + "rows_" + w] += 1
            x = r.get("x")
            if stats_blank(x): c[pre + "rows_blank_stats"] += 1; x = None
            if isinstance(x, dict): c[pre + "rows_with_stats"] += 1
            q = r.get("q")
            if isinstance(q, (int, float)) and q > 1: c[pre + "rows_quantity_over_1"] += 1
            if r.get("so") is True:
                c[pre + "sold_rows"] += 1; c[pre + "sold_" + w] += 1
                sold_ids.add(json.dumps([sh, r.get("s"), r.get("i"), r.get("p"), r.get("q", 1), r.get("k", ""), r.get("_o", 0), w, x], sort_keys=True))


def main():
    if not KSRC:
        print("INBOX_KEY missing: could not run"); sys.exit(2)
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    man_p = os.path.join(COPY, "raw-posts", "MANIFEST.json")
    if not os.path.exists(man_p):
        print("manifest missing: could not run"); sys.exit(2)
    man = json.load(open(man_p))
    days = man.get("days") or []
    print("manifest days:", len(days), "posts:", man.get("posts"))
    want_days = int(os.environ.get("EXPECT_DAYS") or "0")
    if want_days and len(days) != want_days: fail("manifest lists %d days, expected %d" % (len(days), want_days))
    if not days or not man.get("posts"): fail("manifest lists no days or no posts")
    keys_compared = 0

    # 1. files: every listed file exists, nothing unlisted, size + ciphertext hash + header
    listed = {p["file"] for d in days for p in d["parts"]}
    present = {"raw-posts/" + f for f in os.listdir(os.path.join(COPY, "raw-posts")) if f != "MANIFEST.json"}
    if listed - present: fail("files listed but missing: %d" % len(listed - present))
    else: ok("all %d listed files exist" % len(listed))
    if present - listed: fail("files present but not listed: %d" % len(present - listed))
    else: ok("no unlisted files")

    A = AESGCM(key())
    all_ids, prev_last = [], None
    tot = collections.Counter()
    nonces = set()
    pending = {}          # (sid, seq) -> {"n":, "k":{}} upload parts, across days
    done = set()          # (sid, seq, generation) complete
    donepart = {}         # (sid, seq, generation, part) -> part hash
    gen = {}
    part_resends = 0
    uploads_done = 0
    uploads_cross_day = 0
    msg_hashes = collections.Counter()
    per_day = {}
    for d in days:
        day = d["day"]; c = collections.Counter(); sold_ids = set(); sold_ids_d = set(); dayparts = {}
        gz = b""
        for k, p in enumerate(d["parts"]):
            fp = os.path.join(COPY, p["file"])
            if not os.path.exists(fp): continue
            blob = open(fp, "rb").read()
            if len(blob) != p["bytes"]: fail("%s size differs" % day)
            if hashlib.sha256(blob).hexdigest() != p["sha256_cipher"]: fail("%s ciphertext hash differs" % day)
            if blob[:5] != b"CFMP1": fail("%s header wrong" % day); continue
            nonce = blob[5:17]
            if nonce in nonces: fail("%s nonce reused" % day)
            nonces.add(nonce)
            try:
                part = A.decrypt(nonce, blob[17:], (day + ":" + str(k)).encode())
            except Exception:
                fail("%s part %d does not decrypt (wrong key, tampered, or wrong day/part)" % (day, k)); continue
            if hashlib.sha256(part).hexdigest() != p["sha256_gz_part"]: fail("%s compressed part hash differs" % day)
            gz += part
        if len(gz) != d["bytes_gz"]: fail("%s compressed size differs" % day)
        try:
            raw = gzip.decompress(gz)
        except Exception:
            fail("%s does not decompress" % day); continue
        if len(raw) != d["bytes_plain"]: fail("%s plain size differs" % day)
        if hashlib.sha256(raw).hexdigest() != d["sha256_plain"]: fail("%s plain hash differs" % day)
        lines = raw.split(b"\n")
        if lines and lines[-1] == b"": lines.pop()
        ids = []
        bad_lines = wrong_day = 0
        for ln in lines:
            try:
                t, msg, pid = json.loads(ln)
                pid = int(pid)
            except Exception:
                bad_lines += 1; continue
            if not str(t).startswith(day): wrong_day += 1
            ids.append(pid)
            msg_hashes[hashlib.sha256(msg.encode()).digest()[:12]] += 1
            # the scanner's upload: {"v","id","seq","k","n","z",...}, z = base64(zlib(json docs)) split into n parts
            try:
                m = json.loads(msg)
            except Exception:
                c["posts_not_json"] += 1; continue
            if not isinstance(m, dict):
                c["posts_not_object"] += 1; continue
            if str(m.get("ver") or "").startswith("simple."): c["posts_partner_endpoint"] += 1
            else: c["posts_other"] += 1
            sid, seq, kk, n, z = m.get("id"), m.get("seq"), m.get("k"), m.get("n"), m.get("z")
            if not (isinstance(sid, str) and isinstance(seq, int) and isinstance(kk, int) and isinstance(n, int) and isinstance(z, str) and 1 <= n <= 8 and 0 <= kk < n):
                c["posts_not_upload_shape"] += 1; continue
            zh = hashlib.sha256(z.encode()).digest()[:12]
            # view P (the pump's documented rule, re-written here): per day, parts keyed by (id, seq), a later part
            # with the same number replaces the earlier one; an upload counts if all its parts are there at day end
            pp = dayparts.setdefault((sid, seq), {"n": n, "k": {}})
            pp["k"][kk] = z
            # view D (every distinct upload): a post for an (id, seq) already complete is a resend if its part is
            # identical, and a DIFFERENT upload under a reused key if not; that one is assembled and counted too
            g = gen.get((sid, seq), 0)
            if (sid, seq, g) in done:
                if donepart.get((sid, seq, g, kk)) == zh:
                    part_resends += 1; continue
                g += 1; gen[(sid, seq)] = g; c["reused_upload_key_new_content"] += 1
            u = pending.setdefault((sid, seq, g), {"n": n, "k": {}, "day0": day})
            if kk in u["k"]:
                part_resends += 1
                if u["k"][kk] != z: c["part_resend_differs"] += 1
                continue
            u["k"][kk] = z; donepart[(sid, seq, g, kk)] = zh
            if len(u["k"]) < u["n"]: continue
            del pending[(sid, seq, g)]; done.add((sid, seq, g))
            uploads_done += 1
            if u["day0"] != day: uploads_cross_day += 1
            count_upload(c, "D_", sid, u, sold_ids_d)
        for (sid, seq), pp in dayparts.items():          # view P, per day
            if len(pp["k"]) == pp["n"]:
                count_upload(c, "", sid, pp, sold_ids)
            else:
                c["P_incomplete_uploads"] += 1
        c["posts"] = len(ids); c["bad_lines"] = bad_lines; c["lines_outside_day"] = wrong_day
        c["distinct_sold_listings"] = len(sold_ids); c["D_distinct_sold_listings"] = len(sold_ids_d)
        if bad_lines: fail("%s has %d unparseable lines" % (day, bad_lines))
        if wrong_day: fail("%s has %d lines dated outside the day" % (day, wrong_day))
        if ids != sorted(ids): fail("%s ids not ascending" % day)
        if ids and (min(ids) != d["first_id"] or max(ids) != d["last_id"]): fail("%s first/last id differ from manifest" % day)
        if len(ids) != d["posts"]: fail("%s post count %d vs manifest %d" % (day, len(ids), d["posts"]))
        if prev_last is not None and ids and ids[0] != prev_last + 1: fail("%s does not continue the previous day (gap or overlap)" % day)
        if ids: prev_last = ids[-1]
        all_ids += ids
        # compare every count the manifest records
        mc = d.get("counts") or {}
        diffs = {k: (c.get(k, 0), v) for k, v in mc.items() if k not in ("drops",) and c.get(k, 0) != v}
        keys_compared += len([k for k in mc if k != "drops"])
        per_day[day] = {"mine": dict(c), "diffs_vs_manifest": diffs}
        print(day, "posts", len(ids), "rows", c["rows"], "sold", c["sold_rows"], "distinct sold", c["distinct_sold_listings"],
              "stats", c["rows_with_stats"], "uploads", c["uploads_complete"], "count diffs vs manifest:", len(diffs),
              "| every distinct upload: uploads", c["D_uploads_complete"], "rows", c["D_rows"], "sold", c["D_sold_rows"], "distinct sold", c["D_distinct_sold_listings"],
              "reused keys with new content", c["reused_upload_key_new_content"])
        for k, (a, b) in sorted(diffs.items()): print("      differs:", safe(k), "mine", a, "manifest", b)
        if diffs: fail("%s: %d recorded counts differ from this independent count" % (day, len(diffs)))
        tot.update(c)

    # 2. whole copy
    dup = len(all_ids) - len(set(all_ids))
    gaps = sum(1 for a, b in zip(all_ids, all_ids[1:]) if b - a > 1)
    if dup: fail("duplicate post ids: %d" % dup)
    else: ok("no duplicate post ids")
    if gaps: fail("post id gaps: %d" % gaps)
    else: ok("post ids contiguous")
    if len(all_ids) != man.get("posts"): fail("total posts %d vs manifest %d" % (len(all_ids), man.get("posts")))
    else: ok("total posts match manifest: %d" % len(all_ids))
    if all_ids and (all_ids[0] != man.get("first_id") or all_ids[-1] != man.get("last_id")): fail("first/last id differ from manifest")
    else: ok("first and last id match manifest")
    same_msg = sum(v - 1 for v in msg_hashes.values() if v > 1)
    print("identical post messages stored more than once (scanner resends, kept as received):", same_msg)
    print("upload parts sent again (same upload, same part):", part_resends, "of which content differs:", tot["part_resend_differs"])
    print("uploads completed:", uploads_done, "spanning two days:", uploads_cross_day, "incomplete at end of copy:", len(pending))
    print("posts not an upload:", tot["posts_not_json"] + tot["posts_not_object"] + tot["posts_not_upload_shape"], "uploads unreadable:", tot["uploads_unreadable"])
    print("TOTAL rows", tot["rows"], "Windia", tot["rows_Windia"], "Zenith", tot["rows_Zenith"], "sold", tot["sold_rows"],
          "Windia sold", tot["sold_Windia"], "Zenith sold", tot["sold_Zenith"], "distinct sold (sum of days)", tot["distinct_sold_listings"],
          "with stats", tot["rows_with_stats"], "blank stats", tot["rows_blank_stats"], "qty>1", tot["rows_quantity_over_1"],
          "partner posts", tot["posts_partner_endpoint"], "other posts", tot["posts_other"])
    print("recorded day counts compared:", keys_compared)
    if os.environ.get("REQUIRE_COUNTS") and not keys_compared: fail("the manifest records no counts to compare")
    mt = man.get("totals") or {}
    tdiff = {k: (tot.get(k, 0), v) for k, v in mt.items() if k != "drops" and tot.get(k, 0) != v}
    print("totals differing from manifest:", len(tdiff))
    print("EVERY DISTINCT UPLOAD: uploads", tot["D_uploads_complete"], "rows", tot["D_rows"], "Windia", tot["D_rows_Windia"], "Zenith", tot["D_rows_Zenith"],
          "sold", tot["D_sold_rows"], "Windia sold", tot["D_sold_Windia"], "Zenith sold", tot["D_sold_Zenith"], "distinct sold (sum of days)", tot["D_distinct_sold_listings"])
    print("posts reusing a finished upload's key with different content:", tot["reused_upload_key_new_content"],
          "| extra rows vs the pump's rule:", tot["D_rows"] - tot["rows"], "extra sold rows:", tot["D_sold_rows"] - tot["sold_rows"],
          "extra distinct sold:", tot["D_distinct_sold_listings"] - tot["distinct_sold_listings"])
    for k, (a, b) in sorted(tdiff.items()): print("      differs:", safe(k), "mine", a, "manifest", b)
    if tdiff: fail("%d recorded totals differ from this independent count" % len(tdiff))

    # 3. the source itself: sample pages from the Worker (read-only, after >= 1) and compare post for post
    if PULL and all_ids:
        byid = None
        lo, hi = all_ids[0], all_ids[-1]
        checked = same = differ = missing_in_copy = 0
        starts = [lo + (hi - lo) * i // SAMPLE_PAGES for i in range(SAMPLE_PAGES)] + [hi - 1000]
        want = {}; worker_bad = 0; pages_ok = pages_failed = 0
        for s in starts:
            after = max(1, s)
            assert after >= 1
            req = urllib.request.Request("https://api.maplefm.gg/inbox/pull?after=%d" % after, headers={"User-Agent": "maplefm-verify", "Authorization": "Bearer " + PULL})
            try:
                with urllib.request.urlopen(req, timeout=120) as r: j = json.load(r)
            except Exception as e:
                print("worker page failed:", type(e).__name__); pages_failed += 1; continue
            pages_ok += 1
            for row in j.get("rows") or []:
                try:
                    t, msg, pid = row; pid = int(pid); h = hashlib.sha256(str(msg).encode()).hexdigest()
                except Exception:
                    worker_bad += 1; continue
                if pid <= hi: want[pid] = (t, h)
            time.sleep(1)
        print("worker sample: posts read", len(want), "(the Worker deletes posts older than 15 days, so the oldest days can no longer be sampled)")
        if want:
            # second pass over the copy for just those ids
            for d in days:
                if not want: break
                gz = b""
                for k, p in enumerate(d["parts"]):
                    blob = open(os.path.join(COPY, p["file"]), "rb").read()
                    gz += A.decrypt(blob[5:17], blob[17:], (d["day"] + ":" + str(k)).encode())
                for ln in gzip.decompress(gz).split(b"\n"):
                    if not ln: continue
                    try:
                        t, msg, pid = json.loads(ln); pid = int(pid)
                    except Exception:
                        continue
                    w = want.pop(pid, None)
                    if w is None: continue
                    checked += 1
                    if w == (t, hashlib.sha256(msg.encode()).hexdigest()): same += 1
                    else: differ += 1
            missing_in_copy = len(want)
            print("worker sample vs copy: compared", checked, "identical", same, "different", differ, "in Worker but not in copy", missing_in_copy)
            if differ or missing_in_copy: fail("copy differs from the Worker's own posts")
            elif checked: ok("every sampled Worker post is in the copy, byte for byte")
        print("worker pages read", pages_ok, "failed", pages_failed, "rows unreadable", worker_bad)
        if pages_failed or worker_bad or checked < int(os.environ.get("MIN_COMPARED") or "1000"):
            print("worker comparison incomplete (pages failed or too few posts compared): could not run"); sys.exit(2) if not FAIL else None
    elif os.environ.get("REQUIRE_WORKER"):
        print("worker read key missing: could not run"); sys.exit(2)
    else:
        print("worker sample skipped (no read key)")

    json.dump({"days": per_day, "totals": dict(tot), "fails": FAIL}, open(os.environ.get("OUT") or "/tmp/verify-summary.json", "w"), indent=1)
    print("RESULT:", "PASS" if not FAIL else "FAIL (%d)" % len(FAIL))
    sys.exit(1 if FAIL else 0)


if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except BaseException as e:                 # never let a traceback put data in the public log
        print("could not run:", type(e).__name__); sys.exit(2)
