#!/usr/bin/env bash
# Runs one test-writer (T-…) or implementor (I-…) brief on Codex and checks what it touched.
# The write guard and the file locks in .claude/hooks/ never see Codex's writes, so this
# script stands in for them. It takes the locks for the brief's Write: paths before the run.
# After the run it lists every path whose content changed and every one the brief didn't name.
#
#   .claude/codex/run-brief.sh <dir>/<id>.brief [effort]
#   .claude/codex/run-brief.sh --resume <dir>/<id>.brief <answer-file> [effort]
#   .claude/codex/run-brief.sh --audit <dir>/<id>.brief
#
# Model, effort and speed come from the role's settings in .claude/settings.json env
# (CODEX_TEST_WRITER_* or CODEX_IMPLEMENTOR_*; CLAUDE.md, Models). An effort argument
# overrides the role's effort for this run. This script names no model of its own: a role
# with no _MODEL set, no CODEX_ALLOWED_MODELS, a model outside that list, or a speed other
# than base, fast or ultrafast, exits 64 before anything runs.
#
# The brief file is named after its id (T-app-5.3.brief) and carries one line
#   Write: <repo-relative path>[, <path>...]       or  Write: none
# naming every file the brief may write. The script reads the role from the id's first
# letter and puts the role header in front of the brief. No hook sees Codex, so the role's
# write rule (guard-writes.sh) is applied to that line here, before anything runs: a
# test-writer's paths are <name>_tests.rs beside an existing contract or <crate>/tests/*.rs
# in a crate with a src/lib.rs; an implementor's are existing .rs files under a crate's src/
# that carry a @stub, never a lib.rs, a mod.rs or a test. A path the role may not write
# exits 64. A file this brief already holds the lock on (a resume, or a second attempt)
# need not carry the marker any more.
#
# --audit runs no Codex. For a run that died without writing <id>.exit, it compares the tree
# as it is now with <id>.before and writes and prints <id>.touched and <id>.stray, so
# something has listed what the dead run changed. Changes made since it died show too.
# wait-briefs.sh calls it.
#
# Beside the brief it writes:
#   <id>.prompt   header + brief, as sent          <id>.out      Codex's full log (appended)
#   <id>.report   Codex's last message, the report <id>.touched  paths whose content changed
#   <id>.stray    touched paths not on Write:      <id>.exit     exit status, written last
#   <id>.pid      this run's process id
# and, for its own use, <id>.allowed, <id>.before and <id>.after, rewritten every run.
# A usage error before the brief file is found writes no <id>.exit at all: read the output.
# Wait with wait-briefs.sh, which also reports a run that died without writing <id>.exit.
# The status in <id>.exit is 0 (clean), 3 (a lock is held by someone else, nothing
# ran), 4 (stray paths), 64 (usage), 65 (the tree couldn't be snapshotted or compared, so
# what the run touched is unknown), or 70 (Codex itself exited non-zero; the output's first
# line has its status, and .touched and .stray are still written).
#
# The touched list compares content hashes of every modified or untracked, non-ignored file
# before and after the run, so it also catches an edit to a file that was already dirty.
# Other agents work in the same checkout, so a sibling's edit made during the run shows up
# too. Tell the two apart with the locks and git diff before undoing anything.
#
# --resume continues the same Codex session (its id is read from <id>.out) with the answer
# file as the next prompt, for a NEEDS, CLARIFY or BLOCKED report. Edit the brief's Write:
# line first if the answer widens it.
set -uo pipefail

usage() { echo "usage: $0 [--resume|--audit] <dir>/<id>.brief [answer-file] [effort]" >&2; exit 64; }

resume=0
audit=0
[[ "${1:-}" == --resume ]] && { resume=1; shift; }
[[ "${1:-}" == --audit ]] && { audit=1; shift; }
# Without a brief file there is no <id> to write a status for: plain exit 64.
brief="${1:-}"; [[ -n "$brief" && -f "$brief" ]] || usage

abs() { (cd "$(dirname "$1")" && printf '%s/%s\n' "$(pwd)" "$(basename "$1")"); }
brief=$(abs "$brief")
dir=$(dirname "$brief")
id=$(basename "$brief" .brief)
base="$dir/$id"

# Writes to $1 one line per modified or untracked path: its content hash, or `deleted` for a
# tracked path that no longer exists, so a run that deletes a tracked file still shows as
# touched. Returns non-zero if the tree can't be listed or a file can't be hashed, so a run
# whose audit is unavailable never reports clean.
snapshot() {
  local out="$1" p sum
  git ls-files -z --modified --others --exclude-standard > "$out.z" || return 1
  while IFS= read -r -d '' p; do
    if [[ -e "$p" ]]; then
      sum=$(sha1sum -- "$p") || return 1
      printf '%s %s\n' "${sum%% *}" "$p"
    else
      printf 'deleted %s\n' "$p"
    fi
  done < "$out.z" > "$out.raw" || return 1
  LC_ALL=C sort -u "$out.raw" > "$out" || return 1
  rm -f "$out.z" "$out.raw"
}

# Writes <id>.touched and <id>.stray from <id>.before, <id>.after and <id>.allowed.
# Returns non-zero when any step fails.
compare() {
  LC_ALL=C comm -3 "$base.before" "$base.after" | sed 's/^\t//' | cut -d' ' -f2- \
    | LC_ALL=C sort -u > "$base.touched" || return 1
  grep -vxF -f "$base.allowed" "$base.touched" > "$base.stray"
  (( $? <= 1 )) || return 1
}

# Prints the touched list and, for each stray, its likeliest owner: the lock holder, else the
# territory it lies in (this brief's workstream comes from its id,
# T-<workstream>-<phase>.<item>), else the reserve.
print_touched() {
  # tr: macOS's wc pads its count with spaces ("touched (       1):", seen on macos-latest).
  echo "touched ($(wc -l < "$base.touched" | tr -d ' ')):"; sed 's/^/  /' "$base.touched"
  [[ -s "$base.stray" ]] || return 0
  echo "STRAY, not on Write: ($(wc -l < "$base.stray" | tr -d ' ')). A path another agent holds a lock on, or one in"
  echo "a sibling's territory, is almost certainly that agent's; check the rest with git diff."
  local ws=""; [[ "${id#?-}" =~ ^(.+)-[0-9]+\.[0-9]+$ ]] && ws="${BASH_REMATCH[1]}"
  node -e '
    const fs = require("node:fs");
    const [hooks, root, ws, list] = process.argv.slice(1);
    const t = require(hooks);
    const territories = t.load(root);
    for (const p of fs.readFileSync(list, "utf8").split("\n").filter(Boolean)) {
      const lock = `${root}/.claude/locks/${p.replace(/\//g, "__")}`;
      const names = t.holders(territories, p).map((x) => x.name);
      const why = fs.existsSync(lock) ? `locked by ${fs.readFileSync(lock, "utf8").trim()}`
        : territories.length === 0 ? ""
        : names.length === 0 ? "RESERVE: in no territory"
        : ws && names.includes(ws) ? `in ${ws}'"'"'s own territory`
        : `in ${names.join(", ")}'"'"'s territory`;
      console.log(`  ${p}${why ? `  [${why}]` : ""}`);
    }' "$root/.claude/hooks/territory.cjs" "$root" "$ws" "$base.stray" 2>/dev/null \
    || sed 's/^/  /' "$base.stray"
}

# --audit: no Codex, no locks, no <id>.exit. What a dead run changed, as far as the tree
# still shows it.
if (( audit )); then
  root=$(cd "$(dirname "$0")/../.." && pwd)
  cd "$root" || exit 65
  [[ -f "$base.before" && -f "$base.allowed" ]] || { echo "run-brief: $id has no .before snapshot, so the run never started Codex and changed nothing" >&2; exit 64; }
  snapshot "$base.after" && compare || { echo "run-brief: could not audit what $id touched; check git status yourself" >&2; exit 65; }
  print_touched
  exit 0
fi

# From here on, every exit writes a fresh <id>.exit, so a waiter never reads an earlier
# run's status or report.
rm -f "$base.exit" "$base.report" "$base.touched" "$base.stray"
finish() { printf '%s\n' "$1" > "$base.exit"; exit "$1"; }
# This run's process, so wait-briefs.sh can tell a run that was killed (no .exit, process
# gone) from one that is still going.
printf '%s\n' "$$" > "$base.pid"
bad_usage() { echo "usage: $0 [--resume] <dir>/<id>.brief [answer-file] [effort]" >&2; finish 64; }

answer=""
if (( resume )); then answer="${2:-}"; [[ -n "$answer" && -f "$answer" ]] || bad_usage; shift; fi
effort_arg="${2:-}"
[[ -z "$effort_arg" || "$effort_arg" =~ ^[a-z][a-z-]*$ ]] || bad_usage
[[ -n "$answer" ]] && answer=$(abs "$answer")
root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root" || finish 64

case "$id" in
  T-*) role=test-writer; prefix=CODEX_TEST_WRITER ;;
  I-*) role=implementor; prefix=CODEX_IMPLEMENTOR ;;
  *)   echo "run-brief: $id is neither a T- nor an I- brief id" >&2; finish 64 ;;
esac

# Model, effort and speed for the role, from .claude/settings.json env (CLAUDE.md, Models).
# The brief's effort argument overrides the role's effort; Codex refuses an unknown effort.
var() { local n="${prefix}_$1"; printf '%s' "${!n:-}"; }
# No fallback model: the one written here would be whatever was current when this script was
# last edited, which is the model a project moves off first. A missing setting stops the run.
model=$(var MODEL)
if [[ -z "$model" ]]; then
  echo "run-brief: ${prefix}_MODEL is not set, so there is no model to run $id on. Set it in .claude/settings.json env (CLAUDE.md, Models)." >&2
  finish 64
fi
allowed_models="${CODEX_ALLOWED_MODELS:-}"; allowed_models="${allowed_models// /}"
if [[ -z "$allowed_models" ]]; then
  echo "run-brief: CODEX_ALLOWED_MODELS is not set, so no Codex model is allowed. Set it in .claude/settings.json env (CLAUDE.md, Models)." >&2
  finish 64
fi
effort="${effort_arg:-$(var EFFORT)}"; effort="${effort:-medium}"
speed=$(var SPEED); speed="${speed:-base}"
if [[ ",$allowed_models," != *",$model,"* ]]; then
  echo "run-brief: model $model (${prefix}_MODEL) isn't allowed; CODEX_ALLOWED_MODELS (.claude/settings.json env) is $allowed_models" >&2
  finish 64
fi
# fast and ultrafast are Codex's `priority` and `ultrafast` service tiers (the model catalogue
# names `priority` "Fast"; in the sister kit, on codex-cli 0.171.0, `fast` and `priority`
# streamed alike); base sends none. Codex only warns about an unknown tier, drops it and
# exits 0, so an unknown speed is refused here.
case "$speed" in
  base)      tier=() ;;
  fast)      tier=(-c service_tier=priority) ;;
  ultrafast) tier=(-c service_tier=ultrafast) ;;
  *) echo "run-brief: ${prefix}_SPEED is '$speed', not base, fast or ultrafast" >&2; finish 64 ;;
esac

# The Write: paths, one per line. A brief written on Windows may be CRLF; a kept \r would
# name a different lock than guard-writes.sh does and never match .touched.
line=$(grep -m1 '^Write:' "$brief" | tr -d '\r' | sed 's/^Write:[[:space:]]*//')
[[ -n "$line" ]] || { echo "run-brief: $brief has no Write: line" >&2; finish 64; }
writes=()
if [[ "$line" != none ]]; then
  # Every word is taken as a path, so prose on this line would lock files named after
  # words. Globbing is off for the split, so a `*` in a word can't expand into the
  # checkout's files.
  set -f
  for p in $(tr ',' ' ' <<<"$line"); do
    case "$p" in /*|*..*|*\\*) echo "run-brief: Write: path $p must be repo-relative, with /" >&2; finish 64 ;; esac
    case "$p" in
      */*) ;;
      *) echo "run-brief: Write: word '$p' isn't a path (no /). Keep Write: to bare paths and put prose on the next line" >&2; finish 64 ;;
    esac
    writes+=("$p")
  done
  set +f
fi

# The role's write rule, as guard-writes.sh applies it to a Claude sub-agent. Prints why the
# role may not write $1, or nothing when it may.
owner="codex-$id"
role_refusal() {
  local p="$1" crate inner base_name contract
  case "$p" in
    crates/*/src/*.rs|crates/*/tests/*.rs) crate="${p#crates/}"; crate="crates/${crate%%/*}" ;;
    xtask/src/*.rs|xtask/tests/*.rs)       crate="xtask" ;;
    *) echo "a $role writes only .rs files under a crate's src/ or tests/"; return ;;
  esac
  inner="${p#"$crate"/}"
  if [[ "$role" == test-writer ]]; then
    case "$inner" in
      tests/*/*)      echo "a test-writer writes tests/*.rs, not files below it; fixtures are the architect's" ;;
      tests/*)        [[ -f "$crate/src/lib.rs" ]] || echo "there is no src/lib.rs in $crate, so no public API to test yet" ;;
      src/*_tests.rs) base_name="${p%_tests.rs}"; base_name="${base_name%_slow}"; base_name="${base_name%_perf}"
                      contract="$base_name.rs"
                      [[ -f "$contract" ]] || echo "there is no contract at $contract; tests go beside an existing contract" ;;
      *)              echo "a test-writer writes only <name>_tests.rs and <crate>/tests/*.rs files" ;;
    esac
    return
  fi
  case "$inner" in tests/*|src/*_tests.rs) echo "an implementor does not edit tests"; return ;; esac
  [[ -f "$p" ]] || { echo "an implementor does not create files"; return; }
  case "$p" in */lib.rs|*/mod.rs) echo "it is the architect's: an implementor never edits a lib.rs or a mod.rs, whatever it carries"; return ;; esac
  # A file this brief already holds (a resume, or a second attempt) may have lost its marker.
  [[ "$(cat ".claude/locks/${p//\//__}" 2>/dev/null)" == "$owner" ]] && return
  grep -q '@stub' "$p" || echo "it has no @stub marker, so it is not open for implementation"
}
for p in ${writes[@]+"${writes[@]}"}; do
  why=$(role_refusal "$p")
  if [[ -n "$why" ]]; then
    echo "run-brief: Write: path $p: $why. Nothing ran. Fix the brief's Write: line, or do this part yourself." >&2
    finish 64
  fi
done
printf '%s\n' ${writes[@]+"${writes[@]}"} > "$base.allowed"

# Locks: the same files guard-writes.sh uses, so no Claude sub-agent takes these paths this
# phase. The architect's own per-phase release frees them. Each is created atomically
# (noclobber opens with O_EXCL), so two runs racing for one path can't both take it; a lock
# already ours (a resume) is kept, and on a conflict the locks this run took are released.
mkdir -p .claude/locks || finish 65
taken=()
release_taken() { rm -f ${taken[@]+"${taken[@]}"}; }
for p in ${writes[@]+"${writes[@]}"}; do
  lock=".claude/locks/${p//\//__}"
  if ( set -C; printf '%s' "$owner" > "$lock" ) 2>/dev/null; then
    taken+=("$lock")
  elif [[ "$(cat "$lock" 2>/dev/null)" != "$owner" ]]; then
    echo "run-brief: $p is held by $(cat "$lock" 2>/dev/null) this phase; nothing ran" >&2
    release_taken
    finish 3
  fi
done

audit_failed() { echo "run-brief: could not audit what the run touched ($1); check git status yourself" >&2; finish 65; }

snapshot "$base.before" || { release_taken; echo "run-brief: could not snapshot the tree; nothing ran" >&2; finish 65; }

# features.multi_agent_v2: the session may spawn its own Codex sub-agents. In the sister kit,
# on codex-cli 0.171.0, the 6.x models had those tools through a deprecated default; the flag
# says it outright so they outlive that default. A -c override, so `exec resume` takes it too.
# Not measured in this kit: no Codex run was made to test it.
if (( resume )); then
  sid=$(sed -n 's/^session id:[[:space:]]*\([0-9a-fA-F-]*\).*/\1/p' "$base.out" 2>/dev/null | head -n 1)
  [[ -n "$sid" ]] || { echo "run-brief: no session id in $base.out to resume" >&2; finish 64; }
  printf '\n===== resume %s with %s\n' "$sid" "$answer" >> "$base.out"
  out_from=$(wc -l < "$base.out" | tr -d ' ')
  codex exec resume -m "$model" -c model_reasoning_effort="$effort" ${tier[@]+"${tier[@]}"} \
    -c features.multi_agent_v2=true \
    -c sandbox_mode=workspace-write -c shell_environment_policy.inherit=all \
    -o "$base.report" "$sid" - < "$answer" >> "$base.out" 2>&1
  status=$?
else
  out_from=0
  {
    printf 'You are %s, the %s for one brief in this repo. Read AGENTS.md, then\n' "$id" "$role"
    printf '.claude/agents/%s.md, and follow that file as your role, with the brief below.\n' "$role"
    printf 'Write only the files on the brief'"'"'s Write: line. Create no other file. Run no git\n'
    printf 'command that changes state, and never `cargo fmt --all`, `cargo clean` or\n'
    printf '`cargo xtask check`. Validate only with the brief'"'"'s own commands. End with the\n'
    printf 'report format from your role file, as your last message.\n\n'
    cat "$brief"
  } > "$base.prompt"
  : > "$base.out"
  codex exec -m "$model" -c model_reasoning_effort="$effort" ${tier[@]+"${tier[@]}"} -s workspace-write \
    -c features.multi_agent_v2=true \
    -c shell_environment_policy.inherit=all -C "$root" \
    -o "$base.report" - < "$base.prompt" >> "$base.out" 2>&1
  status=$?
fi

snapshot "$base.after" || audit_failed "snapshot"
compare || audit_failed "compare"

shown="$base"
command -v cygpath >/dev/null 2>&1 && shown=$(cygpath -m "$base")
echo "$id: codex exited $status ($role, $model, $effort, $speed)"
echo "report: $shown.report"
print_touched
# A failed run usually says why in its last lines (a refused model, a login that ran out, a
# usage limit), so they go in the summary and not only in the log.
if (( status != 0 )); then
  echo "codex's last lines ($shown.out):"
  tail -n +"$((out_from + 1))" "$base.out" | tail -n 15 | sed 's/^/  /'
fi
echo "-----"
if [[ -s "$base.report" ]]; then cat "$base.report"; echo; else echo "(no report: read $shown.out)"; fi

# Codex's own status is on the first line above; 70 keeps it from posing as 3, 4, 64 or 65.
(( status != 0 )) && finish 70
[[ -s "$base.stray" ]] && finish 4
finish 0
