#!/usr/bin/env bash
# Waits for run-brief.sh runs to finish, and tells a run that died from one that is slow.
#
#   .claude/codex/wait-briefs.sh [--timeout <seconds>] <dir>/<id>.brief...
#
# A run has finished when its <id>.exit exists. It died when it has no <id>.exit and the
# process in <id>.pid is gone: its background task was killed, so its own audit never ran and
# its codex-<id> locks are still held. For a dead run this script takes the audit late
# (run-brief.sh --audit): it lists what the tree shows changed since the run's snapshot,
# which also takes in anything changed after it died. Read <id>.out too. A run with no live
# process is given 30 seconds before it counts as dead, so a wait started beside the runs
# doesn't misread a run that hasn't written its .pid yet (CODEX_WAIT_GRACE changes that, for
# the tests).
#
# Prints one line per brief. Exits 0 when every run finished, 4 when any died (once the rest
# have finished), 3 when the timeout came first (call it again), 64 on a usage error.
#
# The default timeout is 160 seconds, and must stay under 180: a sub-agent's foreground Bash
# call is moved to the background after 180 seconds whatever its `timeout` parameter says
# (measured 2026-11-10: a 220-second loop with `timeout: 600000` was moved at 180), and a
# wait that is moved there ends the architect's turn with runs still out. The loop looks
# every 10 seconds, so 160 returns by about 170.
set -uo pipefail

usage() { echo "usage: $0 [--timeout <seconds>] <dir>/<id>.brief..." >&2; exit 64; }
timeout=160
if [[ "${1:-}" == --timeout ]]; then timeout="${2:-}"; shift 2 || usage; fi
[[ "$timeout" =~ ^[0-9]+$ ]] || usage
(( $# > 0 )) || usage
for b in "$@"; do [[ "$b" == *.brief ]] || usage; done
grace="${CODEX_WAIT_GRACE:-30}"
[[ "$grace" =~ ^[0-9]+$ ]] || usage
here=$(cd "$(dirname "$0")" && pwd)

# finished, running or died. .exit is checked again after the process check, because a run
# that writes .exit and exits between the two checks has finished, not died.
state() {
  local base="$1" pid
  [[ -f "$base.exit" ]] && { echo finished; return; }
  pid=$(cat "$base.pid" 2>/dev/null)
  if [[ -n "$pid" ]] && kill -0 "$pid" 2>/dev/null; then echo running; return; fi
  [[ -f "$base.exit" ]] && { echo finished; return; }
  (( SECONDS < grace )) && { echo running; return; }
  echo died
}

while :; do
  pending=0
  dead=()
  lines=()
  for b in "$@"; do
    base="${b%.brief}"
    id=$(basename "$base")
    case "$(state "$base")" in
      finished) lines+=("$id: finished, exit $(cat "$base.exit")") ;;
      running)  lines+=("$id: running"); pending=1 ;;
      died)     lines+=("$id: DIED with no .exit; its process ($(cat "$base.pid" 2>/dev/null || echo 'never recorded')) is gone. Read $id.out, and release its codex-$id locks.")
                dead+=("$b") ;;
    esac
  done
  (( pending == 0 || SECONDS >= timeout )) && break
  sleep 10
done

printf '%s\n' "${lines[@]}"
# A dead run's audit, taken now. Only once nothing is still running: a sibling run's writes
# would show in it otherwise.
if (( pending == 0 )); then
  for b in ${dead[@]+"${dead[@]}"}; do
    id=$(basename "${b%.brief}")
    echo "----- $id died; what the tree shows changed since its snapshot (later changes included):"
    bash "$here/run-brief.sh" --audit "$b" || echo "  (no audit: see the message above, and check git status yourself)"
  done
fi
(( pending )) && exit 3
(( ${#dead[@]} )) && exit 4
exit 0
