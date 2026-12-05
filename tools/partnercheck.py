"""Weekly check of a partner app's public code (Leafline, Dec 5 2026): it may link to maplefm.gg, opened in the
player's own browser, and must not pull data from it. Reads a checkout of the partner's public repository and fails
(exit 1, which the watchdog reports) when any line makes a program request to maplefm.gg, or when the links have lost
the ref tag that lets us count the visitors they send.

  python3 tools/partnercheck.py <checkout dir> <ref tag> [out.json]
"""
import os, re, sys, json

ROOT, TAG = sys.argv[1], sys.argv[2]
OUT = sys.argv[3] if len(sys.argv) > 3 else ""
SKIP = {".git", "node_modules", "target", "dist", "build"}
TEXT = (".js", ".ts", ".tsx", ".jsx", ".rs", ".json", ".html", ".md", ".toml", ".vue", ".svelte", ".css", ".py", ".yml", ".yaml")
HOST = re.compile(r"maplefm\.gg", re.I)
# a program reading our site or its API: any request call on a line that names us, or our API and data addresses at all
PULL = re.compile(r"\b(fetch|reqwest|ureq|axios|XMLHttpRequest|http\.get|invoke\s*\(\s*['\"]fetch|curl|wget|requests\.(get|post)|urlopen|tauri-plugin-http|\.get\s*\()", re.I)
DATA = re.compile(r"api\.maplefm\.gg|maplefm\.gg/(data|prices|public|i|assets)/|raw\.githubusercontent\.com/maplefm|maplefm\.github\.io", re.I)

mentions, pulls, links, tagged = [], [], 0, 0
for d, dirs, files in os.walk(ROOT):
    dirs[:] = [x for x in dirs if x not in SKIP]
    for f in files:
        if not f.lower().endswith(TEXT): continue
        p = os.path.join(d, f)
        try:
            if os.path.getsize(p) > 3_000_000: continue
            lines = open(p, encoding="utf-8", errors="replace").read().split("\n")
        except Exception: continue
        rel = os.path.relpath(p, ROOT)
        for n, ln in enumerate(lines, 1):
            if not HOST.search(ln) and not DATA.search(ln): continue
            mentions.append(f"{rel}:{n}")
            docs = rel.lower().endswith(".md")
            if DATA.search(ln) and not (docs and "clubfm-icon" in ln) and "clubfm-icon-512.png" not in ln:
                pulls.append(f"{rel}:{n}: {ln.strip()[:160]}")
            elif PULL.search(ln) and not docs:
                pulls.append(f"{rel}:{n}: {ln.strip()[:160]}")
            if re.search(r"maplefm\.gg/?\?", ln):
                links += 1
                # the tag may be added where the link is built, anywhere in the same file
                if "ref=" + TAG in ln or any("ref=" + TAG in x or ("ref" in x and TAG in x) for x in lines): tagged += 1

res = {"tag": TAG, "mentions": len(mentions), "links": links, "tagged": tagged, "pulls": pulls[:20], "where": mentions[:20]}
if OUT: json.dump(res, open(OUT, "w"), indent=1)
print(json.dumps(res, indent=1))
bad = []
if pulls: bad.append(f"{len(pulls)} line(s) read data from maplefm.gg instead of linking to it")
if links and tagged < links: bad.append(f"{links - tagged} of {links} links have no ref={TAG} tag")
for b in bad: print("FAIL", b)
print("partner check:", "failed" if bad else ("ok, no mention of maplefm.gg yet" if not mentions else f"ok, {links} links, all tagged, nothing pulled"))
sys.exit(1 if bad else 0)
