"""Check the preservation copy from a fresh clone: every file decrypts, fingerprints and counts match the manifest,
ids are unique and in order. Prints counts and PASS/FAIL only."""
import os, sys, json, gzip, hashlib, hmac, collections
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
D = sys.argv[1]
key = hmac.new((os.environ.get("INBOX_KEY") or "").encode(), b"clubfm-raw-posts-preserve-v1", hashlib.sha256).digest()
man = json.load(open(os.path.join(D, "raw-posts/MANIFEST.json")))
bad, posts, allids = [], 0, []
for d in man["days"]:
    gz = b""
    for k, p in enumerate(d["parts"]):
        ct = open(os.path.join(D, p["file"]), "rb").read()
        if hashlib.sha256(ct).hexdigest() != p["sha256_cipher"]: bad.append((d["day"], "cipher hash"))
        try: part = AESGCM(key).decrypt(ct[5:17], ct[17:], (d["day"] + ":" + str(k)).encode())
        except Exception: bad.append((d["day"], "decrypt")); continue
        if hashlib.sha256(part).hexdigest() != p["sha256_gz_part"]: bad.append((d["day"], "part hash"))
        gz += part
    try: raw = gzip.decompress(gz)
    except Exception: bad.append((d["day"], "gunzip")); continue
    if hashlib.sha256(raw).hexdigest() != d["sha256_plain"]: bad.append((d["day"], "plain hash"))
    ids = []
    for l in raw.splitlines():
        x = json.loads(l)
        if not (isinstance(x, list) and len(x) == 3 and str(x[0])[:10] == d["day"]): bad.append((d["day"], "line shape")); break
        ids.append(int(x[2]))
    if len(ids) != d["posts"]: bad.append((d["day"], "post count"))
    if ids != sorted(ids): bad.append((d["day"], "order"))
    posts += len(ids); allids += ids
    print(d["day"], "posts", len(ids), "ok" if not [b for b in bad if b[0] == d["day"]] else "PROBLEM")
dup = len(allids) - len(set(allids))
print("days", len(man["days"]), "posts", posts, "manifest posts", man["posts"], "duplicate ids", dup, "problems", len(bad), [b[1] for b in bad][:10])
print("VERIFY", "PASS" if not bad and posts == man["posts"] and dup == 0 else "FAIL")
sys.exit(0 if not bad and posts == man["posts"] and dup == 0 else 1)
