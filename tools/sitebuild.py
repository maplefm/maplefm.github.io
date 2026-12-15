#!/usr/bin/env python3
"""Builds the folder the website should publish, from explicit rules (site-publish.json). Stage 5, Dec 15 2026.

Today the site is published straight from the root of main, so every file in the repository has an address on
maplefm.gg: tests, tools, server code, anything committed by mistake. This builds a separate folder that holds only
what a rule says is public. It is NOT wired to the live site: nothing publishes from it until the owner switches the
site's source, which is a settings change this tool does not make.

  python3 tools/sitebuild.py build <out dir>     build, verify, write <out>/../site-manifest.json next to it
  python3 tools/sitebuild.py check               classify only; exit 3 if any tracked file matches no rule

Rules: every file must match exactly one rule (first match wins) as public or internal. No match fails the build.
A public match that also matches a never_public pattern fails the build too: two locks, so one mistaken rule cannot
publish a fixture. Publishing less does not make the repository private: what is internal here is still readable in
the public repository."""
import os, re, sys, json, hashlib, shutil, subprocess

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

class BuildError(Exception): pass

def load_rules(path=None):
    j = json.load(open(path or os.path.join(ROOT, "site-publish.json"), encoding="utf-8"))
    rules = [(re.compile(p), kind, why) for p, kind, why in j["rules"]]
    if any(k not in ("public", "internal") for _, k, _ in rules): raise BuildError("a rule's kind must be public or internal")
    return rules, [(re.compile(p), why) for p, why in j["never_public"]]

def tracked(root):
    out = subprocess.run(["git", "-C", root, "ls-files", "-z"], capture_output=True)
    if out.returncode != 0: raise BuildError("the file list could not be read from git")
    return sorted(f for f in out.stdout.decode("utf-8").split("\0") if f)

def classify(files, rules, never):
    """({path: (kind, why)}, problems). A problem is an unclassified file or a public file the second lock refuses."""
    out, bad = {}, []
    for f in files:
        if f != os.path.normpath(f).replace(os.sep, "/") or f.startswith(("/", "../")) or "/../" in f or "\\" in f:
            bad.append((f, "not a plain relative path")); continue
        hit = next(((k, w) for rx, k, w in rules if rx.search(f)), None)
        if hit is None: bad.append((f, "matches no rule: decide whether it is public or internal in site-publish.json")); continue
        if hit[0] == "public":
            n = next((w for rx, w in never if rx.search(f)), None)
            if n: bad.append((f, "a rule calls it public but it is " + n)); continue
        out[f] = hit
    return out, bad

def build(out_dir, root=ROOT, files=None, rules_path=None):
    rules, never = load_rules(rules_path)
    files = tracked(root) if files is None else files
    cls, bad = classify(files, rules, never)
    if bad: raise BuildError("%d file(s) stop the build: " % len(bad) + "; ".join(f"{f} ({w})" for f, w in bad[:8]))
    out_dir = os.path.abspath(out_dir)
    if out_dir == os.path.abspath(root) or os.path.abspath(root).startswith(out_dir + os.sep): raise BuildError("the output folder must not be the repository or contain it")
    for f, (kind, why) in sorted(cls.items()):                 # every check before the first byte is written
        src = os.path.join(root, f)
        if kind == "public" and (os.path.islink(src) or not os.path.isfile(src)): raise BuildError(f"{f} is not a regular file")
    final, out_dir = out_dir, out_dir + ".building"            # built beside its place and moved in whole, or not at all
    for d in (final, out_dir):
        if os.path.exists(d): shutil.rmtree(d)
    man = {}
    for f, (kind, why) in sorted(cls.items()):
        if kind != "public": continue
        src = os.path.join(root, f)
        dst = os.path.join(out_dir, f); os.makedirs(os.path.dirname(dst), exist_ok=True); shutil.copyfile(src, dst)
        man[f] = hashlib.sha256(open(dst, "rb").read()).hexdigest()
    # verify the folder itself, not the plan: exactly the planned files, and none the second lock refuses
    def stop(msg): shutil.rmtree(out_dir, ignore_errors=True); raise BuildError(msg)
    found = sorted(os.path.relpath(os.path.join(d, n), out_dir).replace(os.sep, "/") for d, _, ns in os.walk(out_dir) for n in ns)
    if found != sorted(man): stop("the built folder does not hold exactly the planned files")
    leak = [f for f in found for rx, w in never if rx.search(f)]
    if leak: stop("the built folder holds a file that must never be public: " + leak[0])
    for must in ("index.html", "CNAME", ".nojekyll", "404.html", "robots.txt", "sitemap.xml"):
        if must not in man: stop("the built folder is missing " + must)
    os.rename(out_dir, final)
    summary = {"public": len(man), "internal": sum(1 for k, _ in cls.values() if k == "internal"), "files": man,
               "internal_by_reason": {}}
    for f, (k, w) in cls.items():
        if k == "internal": summary["internal_by_reason"][w] = summary["internal_by_reason"].get(w, 0) + 1
    return summary

if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    try:
        if cmd == "check":
            rules, never = load_rules(); cls, bad = classify(tracked(ROOT), rules, never)
            for f, w in bad[:40]: print("STOP", f, "-", w)
            print(f"{sum(1 for k, _ in cls.values() if k == 'public')} public, {sum(1 for k, _ in cls.values() if k == 'internal')} internal, {len(bad)} stopping the build"); sys.exit(3 if bad else 0)
        elif cmd == "build" and len(sys.argv) > 2:
            s = build(sys.argv[2]); json.dump(s, open(os.path.join(os.path.dirname(os.path.abspath(sys.argv[2])), "site-manifest.json"), "w"), indent=0, sort_keys=True)
            print(f"built {s['public']} public files; {s['internal']} kept out:", json.dumps(s["internal_by_reason"]))
        else: print("usage: sitebuild.py check | build <out dir>"); sys.exit(2)
    except BuildError as e:
        print("BUILD STOPPED:", e); sys.exit(3)
