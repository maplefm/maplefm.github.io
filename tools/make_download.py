"""Build and sign an FM Watcher release: download/FMWatcher.zip and download/version.json.

Replaces the old make_download.py, which lived outside the repository and is lost. Run it on the PC that holds the
release key, from the repository folder, after setting VERSION in download/source/watcher.py:

    python tools/make_download.py --key C:\\path\\to\\release_private.pem --notes "What changed, in one sentence."

It never prints, copies or uploads the key. Only Python's standard library is used (no openssl, no packages).

What goes in the zip (as in every release so far): every file of download/source; the data files the watcher reads
from scan/py (the .json files and tiers.png, the browser scanner's own files left out); and config.json, the
players' starting settings, carried over unchanged from the release being replaced (it isn't kept in the repository).

Checks before anything is written, each one stops the build:
  - download/source/watcher.py and scan/py/watcher.py are the same file (the browser scanner runs the same code)
  - VERSION is higher than the version now published (the launcher installs only a higher version)
  - the key is the release key every installed launcher trusts (RELEASE_KEY_N in download/source/launcher.py),
    unless --test-key is given for a rehearsal with a throwaway key
  - the new version.json passes the launcher's own release_ok() check
--check-only runs every check and writes nothing.
"""
import argparse, base64, datetime, hashlib, io, json, os, re, sys, zipfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
SRC = os.path.join(ROOT, "download", "source")
PY = os.path.join(ROOT, "scan", "py")
ZIP = os.path.join(ROOT, "download", "FMWatcher.zip")
VJSON = os.path.join(ROOT, "download", "version.json")
DATA_FROM_PY = ("reference.json", "items.json", "chat_names.json", "statfit.json", "glyphs.json", "tipglyphs.json",
                "names.json", "maps.json", "tiers.png")
DI = bytes.fromhex("3031300d060960864801650304020105000420")       # SHA-256 DigestInfo prefix


def stop(msg):
    print("STOPPED: " + msg); sys.exit(1)


# ---------------------------------------------------------------- the key (PEM, PKCS#1 or PKCS#8, not encrypted)

def _der(b, i):
    tag = b[i]; n = b[i + 1]; i += 2
    if n & 0x80:
        k = n & 0x7F; n = int.from_bytes(b[i:i + k], "big"); i += k
    return tag, b[i:i + n], i + n


def _ints(seq):
    out, i = [], 0
    while i < len(seq):
        tag, v, i = _der(seq, i)
        if tag == 0x02: out.append(int.from_bytes(v, "big"))
    return out


def load_key(path):
    text = open(path, encoding="ascii", errors="replace").read()
    if "ENCRYPTED" in text: stop("the key file is protected by a passphrase; this tool can't use it")
    m = re.search(r"-----BEGIN (RSA )?PRIVATE KEY-----(.+?)-----END", text, re.S)
    if not m: stop("the key file isn't a PEM private key")
    der = base64.b64decode("".join(m.group(2).split()))
    tag, body, _ = _der(der, 0)
    if not m.group(1):                                   # PKCS#8: version, algorithm, then the PKCS#1 key inside
        i = 0
        _, _, i = _der(body, i); _, _, i = _der(body, i); _, inner, _ = _der(body, i)
        _, body, _ = _der(inner, 0)
    v = _ints(body)
    if len(v) < 4: stop("the key file couldn't be read")
    return v[1], v[3]                                    # n, d  (version, n, e, d, ...)


def sign(n, d, msg):
    k = (n.bit_length() + 7) // 8
    em = b"\x00\x01" + b"\xff" * (k - 3 - len(DI) - 32) + b"\x00" + DI + hashlib.sha256(msg).digest()
    return pow(int.from_bytes(em, "big"), d, n).to_bytes(k, "big").hex()


def message(info):
    return (str(info["version"]) + "|" + str(info["sha256"]) + "|" + json.dumps(info.get("pip") or [], separators=(",", ":"))).encode()


# ---------------------------------------------------------------- the launcher's own check

def launcher_check(info, n_override=None):
    src = open(os.path.join(SRC, "launcher.py"), encoding="utf-8").read()
    src = src.split("\n# A VPN or proxy app")[0]          # the update part only; the rest starts the watcher
    g = {"__file__": os.path.join(SRC, "launcher.py"), "__name__": "make_download_check"}
    exec(compile(src, "launcher.py", "exec"), g)
    if n_override: g["RELEASE_KEY_N"] = n_override
    return g["release_ok"](info), g["RELEASE_KEY_N"], g.get("ver_tuple")


def version_of(text):
    m = re.search(r'^VERSION = "([0-9.]+)"', text, re.M)
    return m.group(1) if m else None


def build_zip(old_zip):
    names = sorted(f for f in os.listdir(SRC) if os.path.isfile(os.path.join(SRC, f)) and not f.endswith(".pyc"))
    try: cfg = zipfile.ZipFile(io.BytesIO(old_zip)).read("FMWatcher/config.json")
    except KeyError: stop("the release being replaced has no config.json to carry over")
    b = io.BytesIO(); z = zipfile.ZipFile(b, "w", zipfile.ZIP_DEFLATED)
    stamp = datetime.datetime.now(datetime.timezone.utc).timetuple()[:6]
    def put(name, data):
        zi = zipfile.ZipInfo("FMWatcher/" + name, stamp); zi.compress_type = zipfile.ZIP_DEFLATED; zi.external_attr = 0o644 << 16
        z.writestr(zi, data)
    for f in names: put(f, open(os.path.join(SRC, f), "rb").read())
    for f in DATA_FROM_PY:
        if f in names: continue
        p = os.path.join(PY, f)
        if not os.path.isfile(p): stop("scan/py/%s is missing" % f)
        put(f, open(p, "rb").read())
    put("config.json", cfg)
    z.close(); return b.getvalue()


def main():
    ap = argparse.ArgumentParser(description="Build and sign an FM Watcher release.")
    ap.add_argument("--key", required=True, help="path to the release private key (PEM); never copied or printed")
    ap.add_argument("--notes", required=True, help="one plain sentence on what changed, shown to players")
    ap.add_argument("--check-only", action="store_true", help="run every check, write nothing")
    ap.add_argument("--test-key", action="store_true", help="rehearsal: accept a key that isn't the release key")
    a = ap.parse_args()

    w = open(os.path.join(SRC, "watcher.py"), "rb").read()
    if not os.path.isfile(os.path.join(PY, "watcher.py")) or open(os.path.join(PY, "watcher.py"), "rb").read() != w:
        stop("scan/py/watcher.py differs from download/source/watcher.py (run tools/scanpack.py --src download/source)")
    new_v = version_of(w.decode("utf-8"))
    if not new_v: stop("no VERSION line in download/source/watcher.py")
    old = json.load(open(VJSON, encoding="utf-8")) if os.path.isfile(VJSON) else {}
    n, d = load_key(a.key)
    ok_now, trusted_n, ver_tuple = launcher_check({"version": "", "sha256": "", "sig": "0"})
    if n != trusted_n and not a.test_key:
        stop("this key is not the release key the installed launchers trust; nothing was written")
    if ver_tuple and old.get("version") and not ver_tuple(new_v) > ver_tuple(old["version"]):
        stop("VERSION %s is not higher than the published %s; players would never get it" % (new_v, old["version"]))
    zbytes = build_zip(open(ZIP, "rb").read())
    info = {"version": new_v, "date": datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat(),
            "notes": a.notes.strip(), "sha256": hashlib.sha256(zbytes).hexdigest(), "size": len(zbytes),
            "pip": old.get("pip") or []}
    # the release being replaced goes on top of the list of earlier releases (the Earn page shows it, the health report
    # counts its versions); the signature covers version, sha256 and pip only, as the launcher checks
    if old.get("version"):
        info["history"] = [{k: old[k] for k in ("version", "date", "notes") if k in old}] + [h for h in (old.get("history") or []) if isinstance(h, dict)]
    info["sig"] = sign(n, d, message(info))
    good, _, _ = launcher_check(info, n if a.test_key else None)
    if not good: stop("the signed version.json fails the launcher's own check; nothing was written")
    print("version %s, zip %d bytes, sha256 %s, signature checked by the launcher" % (new_v, len(zbytes), info["sha256"][:16]))
    if a.check_only:
        print("check only: nothing written"); return
    open(ZIP, "wb").write(zbytes)
    with open(VJSON, "w", encoding="utf-8") as f: json.dump(info, f, indent=1); f.write("\n")
    print("written: download/FMWatcher.zip and download/version.json. Next: a pull request with these two files.")


if __name__ == "__main__":
    main()
