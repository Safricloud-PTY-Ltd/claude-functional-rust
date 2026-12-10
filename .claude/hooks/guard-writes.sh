#!/usr/bin/env bash
# PreToolUse hook on Edit|Write|NotebookEdit. Decides who may write which file. A notebook's
# path (tool_input.notebook_path) is judged like any other file's.
#
#   main session (no agent_id)  unrestricted: the orchestrator, or a solo architect
#   architect (a sub-agent)     only inside the territory that names its agent id, and inside
#                               no other territory, or inside that territory's scratch folder
#                               (its `scratch <dir>` line) outside the repository
#   test-writer                 only <name>_tests.rs beside an existing <name>.rs contract, or
#                               <crate>/tests/*.rs in a crate that has a src/lib.rs. A slow or
#                               perf test (<name>_slow_tests.rs, <name>_perf_tests.rs) sits
#                               beside the same contract, <name>.rs
#   implementor                 only existing .rs files under a crate's src/ that carry an
#                               @stub marker, or a file it already holds; never lib.rs or
#                               mod.rs, whatever they carry, never tests, never new files,
#                               never Cargo.toml. types.rs is open when it carries a @stub: its
#                               constructors and trait impls are implementor contracts
#   test-writer, implementor    also inside exactly one territory, whenever any territory exists
#   designer                    only inside contributions/in-progress/<id>/design/; never product
#                               code, and nothing outside the repository. Any effort's design
#                               folder passes: one effort is live at a time, and the guard isn't
#                               told which. A session started with `claude --agent designer`
#                               (an agent_type and no agent_id) is fenced the same way
#   any file                    at most one sub-agent owner per phase (.claude/locks; an
#                               architect releases its own territory's locks before each
#                               phase; .claude/scripts/clear-effort-state.sh clears them all,
#                               run by hand, never from a hook)
#
# Territories, and the canonical repo-relative path (.. and symlinks resolved), come from
# territory.cjs, which the git guard shares.
#
# This guard sees Edit, Write and NotebookEdit only. A file written from a shell (`sed -i`, a
# redirection) never reaches it, and the git guard refuses PowerShell to every sub-agent.
#
# Exit 2 blocks the write and hands the message to the agent as the reason.
# Fails closed: if the input can't be parsed, the write is blocked, and settings.json sets
# `onFailure: "block"`, so a guard that times out or can't start blocks too.
set -u

# Windows hands us C:\a\b; bash wants /c/a/b. Same path, one spelling, before any comparison.
norm() {
  local p="${1//\\//}"
  if command -v cygpath >/dev/null 2>&1; then cygpath -u "$p"; else printf '%s\n' "$p"; fi
}

# The main session's path is bash and grep alone, so a broken node or a broken helper never
# blocks its writes now that a failed guard blocks: input that is a hook's (it names
# hook_event_name) and carries no agent_id and no designer agent_type is allowed before node
# runs. grep must answer "no match" (1), not fail (2). File content that names those fields
# can't match: JSON escapes the quotes inside a string, so the pattern finds real keys only.
input=$(cat)
grep -q '"agent_id"[[:space:]]*:' <<<"$input"; has_id=$?
grep -q '"agent_type"[[:space:]]*:[[:space:]]*"designer"' <<<"$input"; designer=$?
if [[ "$has_id" == 1 && "$designer" == 1 && "$input" == *'"hook_event_name"'* ]]; then
  exit 0
fi

root=$(norm "${CLAUDE_PROJECT_DIR:-$PWD}")
fields=$(node "$root/.claude/hooks/hook-input.cjs" agent_id agent_type tool_name tool_input.file_path tool_input.notebook_path 2>/dev/null <<<"$input") \
  || { echo "guard-writes: could not parse hook input; write blocked" >&2; exit 2; }
{ read -r agent_id; read -r agent_type; read -r tool; read -r file; read -r notebook; } <<<"$fields"
path="${file:-$notebook}"

deny() { printf 'guard-writes: %s\n' "$1" >&2; exit 2; }

# The main session writes anywhere; a session started as the designer does not.
[[ -z "$agent_id" && "$agent_type" != designer ]] && exit 0
case "$agent_type" in
  architect|implementor|test-writer|designer) ;;
  *) exit 0 ;;   # Explore and other sub-agents follow the normal permission flow
esac
if [[ -z "$path" ]]; then
  [[ "$tool" == NotebookEdit ]] && deny "a NotebookEdit with no path the guard can read; write blocked."
  exit 0
fi

if [[ "$agent_type" == designer ]]; then
  # territory.cjs gives the canonical repo-relative path (.. and symlinks resolved, empty
  # outside the repository). Territories themselves don't fence a designer: its folder is in
  # the reserve.
  verdict=$(node "$root/.claude/hooks/territory.cjs" "$agent_id" "$agent_type" "$path" 2>/dev/null) \
    || deny "could not resolve the path; write blocked."
  { read -r rel; } <<<"$verdict"
  [[ "$rel" =~ ^contributions/in-progress/[^/]+/design/ ]] \
    || deny "the designer writes only inside contributions/in-progress/<id>/design/ (asked for ${rel:-$path}). Product code, tokens and components are the architect's, built from your spec; put what you need changed in your report."
  exit 0
fi

verdict=$(node "$root/.claude/hooks/territory.cjs" "$agent_id" "$agent_type" "$path" 2>/dev/null) \
  || deny "could not read the territories; write blocked."
{ read -r rel; read -r why; } <<<"$verdict"
[[ "$why" == ok ]] || deny "$why"
[[ "$agent_type" == architect ]] && exit 0
[[ -n "$rel" ]] || deny "$agent_type may only write inside the repository (asked for $path)."
path="$root/$rel"

# Which crate, and which part of it.
case "$rel" in
  crates/*/src/*.rs|crates/*/tests/*.rs) crate="${rel#crates/}"; crate="crates/${crate%%/*}" ;;
  xtask/src/*.rs|xtask/tests/*.rs)       crate="xtask" ;;
  *) deny "$agent_type may only write .rs files under a crate's src/ or tests/ (asked for $rel). Put the need in your report." ;;
esac
inner="${rel#"$crate"/}"

is_test=0
case "$inner" in
  tests/*)         is_test=1 ;;
  src/*_tests.rs)  is_test=1 ;;
esac

if [[ "$agent_type" == test-writer ]]; then
  (( is_test )) || deny "test-writer writes only <name>_tests.rs and <crate>/tests/*.rs files (asked for $rel)."
  case "$inner" in
    tests/*/*) deny "test-writer writes tests/*.rs, not files below it (asked for $rel). Fixtures are the architect's." ;;
    tests/*)   [[ -f "$root/$crate/src/lib.rs" ]] || deny "no src/lib.rs in $crate, so there is no public API to test yet." ;;
    *)         # line_total_slow_tests.rs and line_total_perf_tests.rs test line_total.rs, so
               # strip the suite after the test suffix. No contract's own name ends in _slow
               # or _perf: those name suites.
               base="${rel%_tests.rs}"; base="${base%_slow}"; base="${base%_perf}"
               contract="$base.rs"
               [[ -f "$root/$contract" ]] || deny "no contract at $contract for $rel. Tests go beside an existing contract; report CLARIFY if the brief points elsewhere." ;;
  esac
else
  (( is_test )) && deny "implementor does not edit tests (asked for $rel). A test that contradicts the contract is a BLOCKED report."
  [[ -f "$path" ]] || deny "implementor does not create files (asked for $rel). Report the function you need under Needs."
  # By name, before the lock below: a held lock skips the @stub check, and a lib.rs or mod.rs
  # can carry a @stub (a private helper the architect stubbed there) and still be the
  # architect's. Not types.rs: its constructors and trait impls are implementor contracts.
  case "$rel" in
    */lib.rs|*/mod.rs) deny "$rel is the architect's: an implementor never edits a lib.rs or a mod.rs, whatever it carries. Report the change you need under Needs." ;;
  esac
fi

lockdir="$root/.claude/locks"
mkdir -p "$lockdir"
lock="$lockdir/${rel//\//__}"

if [[ -f "$lock" ]]; then
  [[ "$(cat "$lock")" == "$agent_id" ]] || deny "$rel is owned by another agent this phase. Report the overlap under Blocked on."
  exit 0
fi

if [[ "$agent_type" == implementor ]] && ! grep -q '@stub' "$path"; then
  deny "$rel has no @stub marker, so it is not open for implementation. Implemented files are the architect's."
fi

# Created atomically (noclobber opens with O_EXCL), as run-brief.sh does, so a racing agent
# or Codex run can't both take the file.
( set -C; printf '%s' "$agent_id" > "$lock" ) 2>/dev/null && exit 0
[[ "$(cat "$lock" 2>/dev/null)" == "$agent_id" ]] || deny "$rel is owned by another agent this phase. Report the overlap under Blocked on."
exit 0
