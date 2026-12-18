"""Runs one step of a GitHub workflow in a sandbox with fake commands on PATH (tests/pump-loop.py,
tests/itempages-merge.py). No network, no tokens: git, gh, curl, sleep, date and python3 are shell scripts that log
what they were asked and answer from a plan the test sets."""
import os, re, subprocess, tempfile
import yaml


def step(path, job, name):
    wf = yaml.safe_load(open(path))
    for s in wf["jobs"][job]["steps"]:
        if "run" in s and s.get("name") == name:   # name None: the step with a run and no name
            return s["run"]
    raise KeyError(name)


def expand(script, exprs):
    def sub(m):
        k = m.group(1).strip()
        if k not in exprs:
            raise KeyError("no value for ${{ %s }}" % k)
        return exprs[k]
    return re.sub(r"\$\{\{\s*([^}]+?)\s*\}\}", sub, script)


# every fake reads the plan from $SHIM_PLAN (one "name:count,count" or "name:all" per line: the Nth call of that
# kind fails) and appends one line per call to $SHIM_LOG
COMMON = r'''#!/bin/bash
kind_fails() {  # kind_fails <kind>: counts this call of <kind>, returns 0 when the plan says it fails
  local c f="$SHIM_DIR/count.$1"; c=$(( $(cat "$f" 2>/dev/null || echo 0) + 1 )); echo $c > "$f"
  local line; line=$(grep "^$1:" "$SHIM_PLAN" 2>/dev/null | head -1 | cut -d: -f2)
  [ -z "$line" ] && return 1
  [ "$line" = all ] && return 0
  case ",$line," in *",$c,"*) return 0;; esac
  return 1
}
'''

SHIMS = {
    "git": r'''
echo "git $*" >> "$SHIM_LOG"
a=("$@"); dashC=""
if [ "${a[0]}" = "-C" ]; then dashC="${a[1]}"; a=("${a[@]:2}"); fi
case "${a[0]}" in
  fetch)
    if [ -n "$dashC" ]; then k=pubfetch; elif [[ " ${a[*]} " == *" live "* ]]; then k=archfetch; else k=setupfetch; fi
    kind_fails $k && { echo "fatal: unable to access (simulated $k failure)" >&2; exit 128; }; exit 0;;
  clone) kind_fails clone && { echo "fatal: (simulated clone failure)" >&2; exit 128; }
         d="${a[${#a[@]}-1]}"; mkdir -p "$d/data"; exit 0;;
  worktree) d="${a[${#a[@]}-2]}"; mkdir -p "$d/tools" "$d/data"; exit 0;;
  diff) kind_fails diff && exit 1; exit 0;;
  push) kind_fails push && exit 1; exit 0;;
  checkout|commit|add|reset|rm|config|pull) exit 0;;
  show) exit 1;;
  *) exit 0;;
esac''',
    "gh": r'''
echo "gh $*" >> "$SHIM_LOG"
case "$1 $2" in
  "workflow run") kind_fails dispatch && { echo "HTTP 502 (simulated)" >&2; exit 1; }; exit 0;;
esac
if [ "$1" = api ]; then
  shift
  m=GET; for x in "$@"; do [ "$prev" = "-X" ] && m="$x"; prev="$x"; done
  p=""; for x in "$@"; do case "$x" in repos/*|*/pulls*|*/actions/*) p="$x";; esac; done
  k="api_${m}"
  case "$p" in *"/pulls/"*"/merge"*) k=merge;; *"/pulls?"*) k=findpr;; *"/pulls") k=openpr;; *"/actions/workflows/pump.yml/runs"*) k=pumpruns;; esac
  kind_fails $k && { echo "HTTP 502 (simulated $k)" >&2; exit 1; }
  case "$k" in
    openpr|findpr) echo 4242;;
    pumpruns) cat "$SHIM_DIR/pumpruns" 2>/dev/null || echo 0;;
  esac
  exit 0
fi
exit 0''',
    "curl": r'''
echo "curl $*" >> "$SHIM_LOG"
o=""; prev=""; for x in "$@"; do [ "$prev" = "-o" ] && o="$x"; prev="$x"; done
[ -n "$o" ] && echo '[]' > "$o"; exit 0''',
    "sleep": r'''echo "sleep $*" >> "$SHIM_LOG"; exit 0''',
    "timeout": r'''echo "timeout $*" >> "$SHIM_LOG"; shift; exec "$@"''',
    "pip": r'''exit 0''',
    "date": r'''
f="$SHIM_DIR/clock"; t=$(cat "$f" 2>/dev/null || echo 1797000000); echo $(( t + ${SHIM_STEP:-300} )) > "$f"
case "$*" in *%3N*) echo "${t}000";; *%s*) echo "$t";; *) /bin/date "$@";; esac''',
    "python3": r'''
echo "python3 $*" >> "$SHIM_LOG"
f=x; for x in "$@"; do case "$x" in -*) ;; *) f="$x"; break;; esac; done
k=py_$(basename "$f" .py); kind_fails "$k" && exit 1; exit 0''',
}


def sandbox():
    d = tempfile.mkdtemp(prefix="wfshim-")
    b = os.path.join(d, "bin"); os.makedirs(b)
    for n, body in SHIMS.items():
        p = os.path.join(b, n)
        open(p, "w").write(COMMON + body + "\n"); os.chmod(p, 0o755)
    return d


def run(script, plan="", env=None, step=300, sandbox_dir=None, cwd=None, timeout=120):
    d = sandbox_dir or sandbox()
    script = script.replace("/tmp/", d + "/tmp/")
    os.makedirs(d + "/tmp", exist_ok=True)
    open(d + "/plan", "w").write(plan)
    log = d + "/log"; open(log, "w").close()
    e = {"PATH": d + "/bin:/usr/bin:/bin", "HOME": d, "SHIM_DIR": d, "SHIM_PLAN": d + "/plan", "SHIM_LOG": log,
         "SHIM_STEP": str(step), "GITHUB_REPOSITORY": "example/site", "GITHUB_WORKSPACE": d + "/pub"}
    os.makedirs(d + "/pub/data", exist_ok=True)   # the checkout the step runs in
    e.update(env or {})
    open(d + "/step.sh", "w").write(script)
    # a run step with no "shell:" runs as bash -e {0} on GitHub's Linux runners (no pipefail)
    p = subprocess.run(["bash", "-e", d + "/step.sh"], env=e,
                       cwd=cwd or d + "/pub", capture_output=True, text=True, timeout=timeout)
    return p.returncode, p.stdout + p.stderr, open(log).read().splitlines(), d
