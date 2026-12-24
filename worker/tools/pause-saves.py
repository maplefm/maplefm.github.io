#!/usr/bin/env python3
"""Make a copy of the Worker's source that opens saved lists but takes no new saves (Dec 22 2026).

    python3 worker/tools/pause-saves.py <worker/src of the version to pause> <new folder>

For the minute before and after changing how saves are stored, in either direction. While one version of the Worker takes
over from another, both answer for a while, and two versions that store saves differently can each confirm a save the other
doesn't know. With saving paused in between, no confirmed save can be passed over. A player's browser keeps the change, says
"last change not saved to your account yet", and sends it again by itself.

Changes one line of index.js, and stops without writing anything if that line isn't there exactly once.
"""
import pathlib, re, shutil, sys

src, out = map(pathlib.Path, sys.argv[1:3])
if out.exists(): sys.exit(f"{out} is already there")
text = (src / "index.js").read_text(encoding="utf-8")
line = re.compile(r'^(  if \(p === "/me/settings" && req\.method === "POST"\) return ).+;$', re.M)
if len(line.findall(text)) != 1: sys.exit("the line that takes saves isn't in index.js exactly once: nothing written")
shutil.copytree(src, out)
(out / "index.js").write_text(line.sub(lambda m: m[1] + 'json({ error: "saving is paused for a few minutes, your change is kept in this browser" }, 503);', text), encoding="utf-8")
print("saving paused in", out)
