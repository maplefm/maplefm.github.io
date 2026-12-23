"""Refresh only the "Where to train" maps in the build guides (builds/<slug>.json train_ranges), after a game update
changes skills, weapons, monsters or maps. Stats, skills, gear and every sentence stay as they are.

  python3 builds/tools/retrain.py WORLD.json [--write]      without --write it only lists what would change

One calculation for the build guides and the training guide: each guide's own character at every level
(tools/buildchars.py: its stats, skill points and weapon as the guide gives them), ranked by the site's damage engine
(tools/buildrank.cjs), and each level range listed from those levels (tools/buildbands.py)."""
import os, subprocess, sys, tempfile

HERE = os.path.dirname(os.path.abspath(__file__)); ROOT = os.path.dirname(os.path.dirname(HERE))


def main():
    world, write = sys.argv[1], "--write" in sys.argv
    with tempfile.TemporaryDirectory() as d:
        ch, rk = os.path.join(d, "chars.json"), os.path.join(d, "rank.json")
        subprocess.run([sys.executable, os.path.join(ROOT, "tools", "buildchars.py"), ch], check=True)
        subprocess.run(["node", os.path.join(ROOT, "tools", "buildrank.cjs"), ch, world, os.path.join(ROOT, "assets", "classic-skills.json"), rk], check=True)
        subprocess.run([sys.executable, os.path.join(ROOT, "tools", "buildbands.py"), rk, world] + (["--write"] if write else []), check=True)


if __name__ == "__main__":
    main()
