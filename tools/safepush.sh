#!/usr/bin/env bash
# One way to push a commit to a branch by hand or from a maintenance script: the reference guard first, then git.
#   tools/safepush.sh <commit> <branch> --expect <id the remote branch must be at now>
#   tools/safepush.sh <commit> <branch> --new          (the branch must not exist yet)
# Nothing is pushed unless tools/refguard.py prints the exact refspec. An empty or odd value stops here, before git is
# asked anything. This script cannot delete a branch and never forces a push. main and live are refused by name.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
if [ "$#" -lt 3 ]; then echo "usage: safepush.sh <commit> <branch> --expect <id> | --new" >&2; exit 4; fi
spec="$(python3 "$here/refguard.py" push "$@")" || { echo "safepush: refused, nothing was pushed" >&2; exit 3; }
case "$spec" in
  [0-9a-f]*:refs/heads/*) ;;
  *) echo "safepush: the guard did not print a refspec, nothing was pushed" >&2; exit 3 ;;
esac
case "$spec" in :*|*" "*|*+*) echo "safepush: refused" >&2; exit 3 ;; esac
exec git push -q origin "$spec"
