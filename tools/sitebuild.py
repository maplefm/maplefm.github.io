#!/usr/bin/env python3
"""Builds the folder the website should publish, from an explicit inventory (site-publish.json).

Today the site is published straight from the root of main, so every file in the repository has an address on
maplefm.gg. This builds a separate folder that holds only what the inventory approves. It is NOT wired to the live
site: nothing publishes from it until the owner changes the site's source, which this tool does not do.

  python3 tools/sitebuild.py check                    classify every tracked file; exit 3 if any is unclassified
  python3 tools/sitebuild.py build <out dir>          build, verify, then put in place; a failed build changes nothing
  python3 tools/sitebuild.py approve <path> [...]     add hand-made files to the inventory (then commit the change)
  python3 tools/sitebuild.py recover <out dir>        put the previous site back after an interrupted replacement

What is public (Stage 6, Dec 15 2026). A file is published only when one of these is true:
  1. its exact path is listed in public_exact, or
  2. it matches one public_generated pattern (a family a job makes, such as item pages) AND passes that family's
     check (a page must name its own address; an icon must be a picture).
A file that matches an internal pattern is kept out. Anything else is UNCLASSIFIED and stops the build: nothing is
published by default and nothing is skipped quietly. A public file that also matches a never_public pattern stops the
build too. Publishing less does not make the repository private.

Replacing an earlier build. The new site is built and verified in its own staging folder beside the destination. Only
then is the earlier site moved aside (kept as <out>.previous) and the new one moved in. Nothing is removed unless this
tool can prove it made it: a staging folder by the token it wrote into it, an earlier site by a build record whose
file list and hashes match the folder exactly. A folder it cannot prove is never removed; the build stops instead."""
import os, re, sys, json, glob, errno, fcntl, hashlib, shutil, secrets, tempfile, subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
RECORD = ".sitebuild.json"            # <out>.sitebuild.json: what a finished build holds, file by file
STAGE_MARK = ".sitebuild-stage"       # inside a staging folder: the token of the build that owns it
PNG = b"\x89PNG\r\n\x1a\n"

class BuildError(Exception): pass

def checkpoint(stage, **kw): pass     # tests replace this to make a build fail at an exact point
copyfile = shutil.copyfile            # tests replace this to make a copy fail

# ---------------------------------------------------------------- the inventory
def load_manifest(path=None):
    path = path or os.path.join(ROOT, "site-publish.json")
    try: j = json.load(open(path, encoding="utf-8"))
    except (OSError, ValueError) as e: raise BuildError("the inventory (site-publish.json) cannot be read: " + str(e)[:120])
    if not isinstance(j, dict) or j.get("version") != 2: raise BuildError("the inventory is not a version 2 inventory")
    for k, t in (("public_exact", list), ("public_generated", list), ("internal", list), ("never_public", list), ("required", list), ("site", str)):
        if not isinstance(j.get(k), t): raise BuildError(f"the inventory is missing its {k} section")
    exact = j["public_exact"]
    if not all(isinstance(p, str) and plain(p) for p in exact): raise BuildError("public_exact holds an entry that is not a plain relative path")
    if len(set(exact)) != len(exact): raise BuildError("public_exact lists a path twice")
    if len({p.lower() for p in exact}) != len(exact): raise BuildError("public_exact lists two paths that differ only by capital letters")
    try:
        gen = []
        for g in j["public_generated"]:
            if not isinstance(g, dict) or g.get("verify") not in ("canonical", "png") or not isinstance(g.get("name"), str): raise BuildError("a public_generated entry needs a name and a verify of canonical or png")
            pat = g["pattern"]
            if not (pat.startswith("^") and pat.endswith("$")): raise BuildError(f"the generated pattern for {g['name']} must be anchored at both ends")
            if g["verify"] == "canonical" and "{1}" not in g.get("canonical", ""): raise BuildError(f"{g['name']} needs the address its pages must name")
            gen.append((re.compile(pat), g))
        internal = [(re.compile(p), why) for p, why in j["internal"]]
        never = [(re.compile(p), why) for p, why in j["never_public"]]
    except (re.error, KeyError, TypeError, ValueError) as e: raise BuildError("the inventory holds a pattern that cannot be used: " + str(e)[:120])
    if not all(isinstance(p, str) for p in j["required"]): raise BuildError("the inventory's required list is malformed")
    for p in exact:
        n = next((w for rx, w in never if rx.search(p)), None)
        if n: raise BuildError(f"the inventory approves {p}, but it is {n}")
    return {"exact": set(exact), "generated": gen, "internal": internal, "never": never, "required": list(j["required"]), "site": j["site"].rstrip("/"), "raw": j, "path": path}

def plain(f):
    return bool(f) and f == os.path.normpath(f).replace(os.sep, "/") and not f.startswith(("/", "../", "./")) and f != ".." and "\\" not in f and "\0" not in f and not f.endswith("/")

def tracked(root):
    """[(path, git mode)] of every tracked file."""
    out = subprocess.run(["git", "-C", root, "ls-files", "-s", "-z"], capture_output=True)
    if out.returncode != 0: raise BuildError("the file list could not be read from git")
    rows = []
    for rec in out.stdout.decode("utf-8", "surrogateescape").split("\0"):
        if not rec: continue
        meta, path = rec.split("\t", 1); rows.append((path, meta.split(" ")[0]))
    return sorted(rows)

def classify(files, m):
    """({path: (kind, why)}, problems). kind is public or internal. A problem stops the build."""
    out, bad = {}, []
    files = [(f, "100644") if isinstance(f, str) else tuple(f) for f in files]
    seen = {}
    for f, mode in files:
        if f.lower() in seen and seen[f.lower()] != f: bad.append((f, f"differs from {seen[f.lower()]} only by capital letters"))
        seen.setdefault(f.lower(), f)
    for f, mode in files:
        if not plain(f): bad.append((f, "not a plain relative path")); continue
        if f in m["exact"]: hit = ("public", "approved by name")
        else:
            g = [(rx, spec) for rx, spec in m["generated"] if rx.search(f)]
            if len(g) > 1: bad.append((f, "matches two generated families")); continue
            if g: hit = ("public", g[0][1]["name"])
            else:
                why = next((w for rx, w in m["internal"] if rx.search(f)), None)
                if why is None:
                    bad.append((f, "is not classified: approve it by name (python3 tools/sitebuild.py approve <path>) or add it to an internal pattern in site-publish.json")); continue
                hit = ("internal", why)
        if hit[0] == "public":
            n = next((w for rx, w in m["never"] if rx.search(f)), None)
            if n: bad.append((f, "would be public but it is " + n)); continue
            if mode not in ("100644", "100755"): bad.append((f, "would be public but it is a link or a submodule, not a regular file")); continue
        out[f] = hit
    return out, bad

def generated_ok(f, body, m):
    """A file from a generated family must pass its family's check. Returns a reason, or None when it passes."""
    for rx, spec in m["generated"]:
        mm = rx.search(f)
        if not mm: continue
        if spec["verify"] == "png": return None if body.startswith(PNG) else "it is not a PNG picture"
        want = ('<link rel="canonical" href="' + m["site"] + spec["canonical"].replace("{1}", mm.group(1)) + '">').encode()
        return None if want in body[:65536] else "the page does not name its own address"
    return None

# ---------------------------------------------------------------- proof of ownership
def tree(d):
    """{relative path: sha256} of a folder; raises if it holds anything but regular files and folders."""
    out = {}
    for a, ds, ns in os.walk(d):
        for n in ds:
            if os.path.islink(os.path.join(a, n)): raise BuildError("the folder holds a linked folder: " + n)
        for n in ns:
            p = os.path.join(a, n)
            if os.path.islink(p) or not os.path.isfile(p): raise BuildError("the folder holds something that is not a regular file: " + n)
            out[os.path.relpath(p, d).replace(os.sep, "/")] = hashlib.sha256(open(p, "rb").read()).hexdigest()
    return out

def ours(d):
    """True only when a build record beside the folder lists exactly this folder's files and hashes."""
    if os.path.islink(d) or not os.path.isdir(d): return False
    try: have = tree(d)
    except (BuildError, OSError): return False
    base = os.path.basename(d).split(".previous")[0].split(".stage-")[0]
    for rec in glob.glob(os.path.join(glob.escape(os.path.dirname(d)), glob.escape(base) + "*" + RECORD)):
        try: j = json.load(open(rec))
        except (OSError, ValueError): continue
        if isinstance(j, dict) and j.get("made_by") == "sitebuild" and j.get("files") == have: return True
    return False

def remove_ours(d, token=None):
    """The only recursive removal in this tool. A staging folder needs this build's own token inside it; a site needs a matching record."""
    if os.path.islink(d) or not os.path.isdir(d): return False
    if token is not None:
        try: mine = open(os.path.join(d, STAGE_MARK)).read() == token
        except OSError: mine = False
        if not mine: return False
    elif not ours(d): return False
    shutil.rmtree(d); return True

def guard_destination(final, root):
    root = os.path.realpath(root); real = os.path.realpath(final); home = os.path.realpath(os.path.expanduser("~"))
    if os.path.islink(final): raise BuildError("the output folder is a link; choose a real folder")
    if real in ("/", home, root) or root.startswith(real + os.sep) or home.startswith(real + os.sep): raise BuildError("the output folder must not be the repository, the home folder or a folder that contains them")
    if real.startswith(root + os.sep):
        rel = os.path.relpath(real, root).replace(os.sep, "/")
        t = subprocess.run(["git", "-C", root, "ls-files", "--", rel], capture_output=True)
        if t.returncode == 0 and t.stdout.strip(): raise BuildError("the output folder holds files the repository tracks")
    if os.path.lexists(final):
        if not os.path.isdir(final): raise BuildError("the output path exists and is not a folder; it was not touched")
        if os.listdir(final) and not ours(final): raise BuildError("the output folder already exists and this tool did not make it; it was not touched. Choose another folder")

def recover(final):
    """An interrupted replacement leaves no site in place but the earlier one beside it: put it back. Returns what it did."""
    prev = final + ".previous"
    if os.path.lexists(final) or not os.path.isdir(prev): return "nothing to recover"
    if not ours(prev): raise BuildError("the earlier site beside the output folder cannot be proven to be this tool's; nothing was changed")
    os.rename(prev, final); return "the earlier site was put back in place"

# ---------------------------------------------------------------- build
def build(out_dir, root=ROOT, files=None, manifest_path=None):
    m = load_manifest(manifest_path)
    files = tracked(root) if files is None else files
    cls, bad = classify(files, m)
    if bad: raise BuildError("%d file(s) stop the build: " % len(bad) + "; ".join(f"{f} ({w})" for f, w in bad[:8]))
    plan = sorted(f for f, (k, _) in cls.items() if k == "public")
    for must in m["required"]:
        if must not in plan: raise BuildError("the site would be missing " + must)
    rroot = os.path.realpath(root)
    for f in plan:                                                # every check before the first byte is written
        src = os.path.join(root, f)
        if os.path.islink(src) or not os.path.isfile(src) or os.path.realpath(src) != os.path.join(rroot, f): raise BuildError(f"{f} is not a regular file inside the repository")
    final = os.path.abspath(out_dir); parent = os.path.dirname(final)
    guard_destination(final, root)
    os.makedirs(parent, exist_ok=True)
    lock = open(final + ".lock", "a")
    try: fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError: lock.close(); raise BuildError("another build is writing to this output folder; this one changed nothing")
    stage = None; token = secrets.token_hex(16)
    try:
        note = recover(final)
        guard_destination(final, root)
        stage = tempfile.mkdtemp(prefix=os.path.basename(final) + ".stage-", dir=parent)
        open(os.path.join(stage, STAGE_MARK), "w").write(token)
        site = os.path.join(stage, "site"); os.mkdir(site); man = {}
        for f in plan:
            body = open(os.path.join(root, f), "rb").read()
            why = generated_ok(f, body, m)
            if why: raise BuildError(f"{f} is in a generated family but {why}")
            dst = os.path.join(site, f); os.makedirs(os.path.dirname(dst), exist_ok=True)
            copyfile(os.path.join(root, f), dst); man[f] = hashlib.sha256(body).hexdigest()
        checkpoint("before_verify", site=site)
        # verify the folder itself, not the plan: exactly the planned files, byte for byte, and nothing the second lock refuses
        found = tree(site)
        if sorted(found) != plan: raise BuildError("the built folder does not hold exactly the planned files: " + ", ".join(sorted(set(found) ^ set(plan))[:4]))
        wrong = [f for f in plan if found[f] != man[f]]
        if wrong: raise BuildError("a built file does not match its source: " + wrong[0])
        leak = [f for f in found for rx, w in m["never"] if rx.search(f)]
        if leak: raise BuildError("the built folder holds a file that must never be public: " + leak[0])
        for must in m["required"]:
            if must not in found: raise BuildError("the built folder is missing " + must)
        record = {"made_by": "sitebuild", "files": man}
        checkpoint("before_promotion", site=site)
        promote(site, final, record, token)
        remove_ours(stage, token); stage = None
        summary = {"public": len(man), "internal": sum(1 for k, _ in cls.values() if k == "internal"), "files": man, "internal_by_reason": {}, "recovered": note,
                   "leftover_staging_folders": sorted(os.path.basename(p) for p in glob.glob(glob.escape(final) + ".stage-*"))}
        for f, (k, w) in cls.items():
            if k == "internal": summary["internal_by_reason"][w] = summary["internal_by_reason"].get(w, 0) + 1
        return summary
    except OSError as e:
        raise BuildError("the build could not write its files (" + (errno.errorcode.get(e.errno, "error") if e.errno else "error") + "); the earlier site was left as it was")
    finally:
        if stage: remove_ours(stage, token)
        fcntl.flock(lock, fcntl.LOCK_UN); lock.close()

def promote(site, final, record, token):
    """Move the verified site into place. The earlier site is renamed, never deleted, until the new one is in place."""
    prev = final + ".previous"; old = None; had = os.path.isdir(final) and bool(os.listdir(final))
    json.dump(record, open(final + ".new" + RECORD, "w"), sort_keys=True)
    if os.path.lexists(prev):
        old = prev + ".old-" + token[:8]; os.rename(prev, old)          # set aside by renaming; removed only at the end, and only if provably ours
    try:
        if had: os.rename(final, prev)
        elif os.path.isdir(final): os.rmdir(final)                      # an empty folder: rmdir cannot remove anything that holds a file
        checkpoint("mid_promotion", final=final)
        os.rename(site, final)
    except Exception:
        if had and not os.path.lexists(final) and os.path.isdir(prev): os.rename(prev, final)
        if old and not os.path.lexists(prev): os.rename(old, prev)
        try: os.remove(final + ".new" + RECORD)
        except OSError: pass
        raise
    if had and os.path.exists(final + RECORD): os.replace(final + RECORD, prev + RECORD)
    os.replace(final + ".new" + RECORD, final + RECORD)
    if old and not remove_ours(old):                                     # not provably ours: leave it, under a name that says so
        os.rename(old, final + ".unverified-" + token[:8])

def approve(paths, manifest_path=None, root=ROOT):
    path = manifest_path or os.path.join(ROOT, "site-publish.json"); m = load_manifest(path); j = m["raw"]; added = []
    have = dict(tracked(root))
    for p in paths:
        if not plain(p): raise BuildError(p + " is not a plain relative path")
        if p not in have: raise BuildError(p + " is not a tracked file; add and commit it first")
        if have[p] not in ("100644", "100755"): raise BuildError(p + " is a link, not a regular file")
        n = next((w for rx, w in m["never"] if rx.search(p)), None)
        if n: raise BuildError(p + " cannot be approved: it is " + n)
        if any(rx.search(p) for rx, _ in m["internal"]): raise BuildError(p + " is in an internal folder; public files do not live there")
        if any(q.lower() == p.lower() and q != p for q in j["public_exact"]): raise BuildError(p + " differs from an approved path only by capital letters")
        if p not in j["public_exact"]: j["public_exact"].append(p); added.append(p)
    j["public_exact"].sort(); write_manifest(j, path); return added

def write_manifest(j, path):
    head = {k: v for k, v in j.items() if k != "public_exact"}
    text = json.dumps(head, indent=1, ensure_ascii=False)[:-2] + ',\n "public_exact": [\n' + ",\n".join("  " + json.dumps(p, ensure_ascii=False) for p in j["public_exact"]) + "\n ]\n}\n"
    tmp = path + ".tmp"; open(tmp, "w", encoding="utf-8").write(text); os.replace(tmp, path)

if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    try:
        if cmd == "check":
            m = load_manifest(); rows = tracked(ROOT); cls, bad = classify(rows, m)
            for f, w in bad[:40]: print("STOP", f, "-", w)
            gone = sorted(m["exact"] - {f for f, _ in rows})
            for f in gone[:20]: print("NOTE", f, "- approved by name but no longer in the repository; remove it from site-publish.json")
            print(f"{sum(1 for k, _ in cls.values() if k == 'public')} public, {sum(1 for k, _ in cls.values() if k == 'internal')} internal, {len(bad)} stopping the build"); sys.exit(3 if bad else 0)
        elif cmd == "build" and len(sys.argv) > 2:
            s = build(sys.argv[2]); json.dump(s, open(os.path.join(os.path.dirname(os.path.abspath(sys.argv[2])), "site-manifest.json"), "w"), indent=0, sort_keys=True)
            print(f"built {s['public']} public files; {s['internal']} kept out:", json.dumps(s["internal_by_reason"]))
            if s["leftover_staging_folders"]: print("note: staging folders left by an earlier interrupted build were not removed:", ", ".join(s["leftover_staging_folders"]))
        elif cmd == "approve" and len(sys.argv) > 2:
            print("approved:", ", ".join(approve(sys.argv[2:])) or "nothing new", "- review and commit site-publish.json")
        elif cmd == "recover" and len(sys.argv) > 2: print(recover(os.path.abspath(sys.argv[2])))
        else: print("usage: sitebuild.py check | build <out dir> | approve <path>... | recover <out dir>"); sys.exit(2)
    except BuildError as e:
        print("BUILD STOPPED:", e); sys.exit(3)
