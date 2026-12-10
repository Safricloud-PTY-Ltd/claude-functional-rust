# 2026-12-10-ts-kit-sync, workstream `xtask`: review

## The ask

Fix the scaffold's template `xtask` crate (`.claude/skills/project-scaffold/assets/xtask/`)
for #11 (four test gaps), #35 (`no-stubs` under `submodule.recurse`), #25's gate if the
owner says the scaffold ships it, and #12 applied to xtask once the owner says where a
shared test helper lives. Source: the orchestrator's brief of 2026-12-10, from the owner's
message of that day, "sync with the sister TypeScript kit and work through every open issue".

Every measurement below was taken on Windows 11 (git 2.49.0, cargo 1.98.1, nextest 0.9.145,
cargo-deny 0.20.2), in the scratch install of the assets at `10af5e9`, never in CI and not
yet on Linux.

## What I found, by impact

1. **A fresh install fails `cargo xtask check` today, on every machine.** Not one of my
   issues, but it blocks everything else: step 5, `deny`, fails on three advisories against
   serde_json 1.0.151 in `assets/Cargo.lock` (RUSTSEC-2026-0649, -0650, -0659). Every
   bootstrapped project's pre-push hook refuses every push. `cargo update -p serde_json`
   takes it to 1.0.157, which then pulls a yanked `serde_core` 1.0.229 (deny still fails);
   `cargo update -p serde` then moves serde, serde_core and serde_derive to 1.0.230, and
   `cargo deny check` passes. The lock is the reserve's: a NEEDS, with the file ready in my
   scratch install.
2. **#35 reproduced in a bootstrapped install.** With `submodule.recurse=true` (set through
   `GIT_CONFIG_*`), `cargo xtask check` fails `no-stubs` with no stub in the tree: git exits
   128, `fatal: --untracked not supported with --recurse-submodules`. The same search with
   `--no-recurse-submodules` added exits 1, a pass. The fix is the issue's: the flag in
   `NO_STUBS_ARGS`, the doc table and the pinning test. The skill's note on the step is
   the reserve's.
3. **#11, four tests a wrong body passes.** All four confirmed by reading:
   - `run` on a parse error: nothing shows the runner is not called. Two comments in
     `run_tests.rs` argue that exit code 2 proves it; it doesn't, and they go too.
   - `judge_step` under `PureCoreCrates`: only `Some(101)` is tested as "not `Some(0)`";
     `exit_code: None` with pure metadata on stdout is the missing case.
   - `tests/api.rs` answers the machete step with a spawn failure naming `cargo`, a report
     the real runner can't produce (step 6 starts `cargo-machete`).
   - The two "never panics" properties draw from `".*"`, which almost never reaches
     `parse_package`, `parse_dependency` or `judge_step`'s `Ok(packages)` arm.
4. **#12 is wider than one helper.** `favourable_answer` is written twice (`run_tests.rs`,
   `tests/api.rs`). Fixing #11.4 adds a second shared helper: the metadata-shaped JSON
   strategy, needed by `parse_metadata_tests.rs` and `judge_step_tests.rs`. So the answer
   to #12 decides where both live.
5. **#25, if shipped.** The scaffold's own production code has no `matches!`; one test file
   uses it (`find_purity_violations_tests.rs`), which the gate exempts. A ninth step touches
   nine places outside my territory (below).

## #12: where a shared test helper lives

The gap: a helper over a crate's own types that both its unit tests and its `tests/api.rs`
need. `#[cfg(test)] mod testing` is invisible to `tests/`; `test-support` can't serve the
unit tests. I measured the options that matter in scratch, then restored it.

- **The crate's `mod testing`, mounted twice.** A helper file under `src/testing/`, compiled
  into the unit tests by `#[cfg(test)] mod testing;` in `lib.rs`, and into `tests/api.rs`
  by `#[path = "../src/testing/<helper>.rs"] mod <helper>;`. The file imports only names
  `lib.rs` re-exports, so the `tests/api.rs` build proves it uses the public API alone.
  Measured: compiles, `clippy --all-targets -D warnings` clean, 165 tests pass. Costs: a
  `#[path]` reaching from `tests/` into `src/`, which is unusual, and a helper's imports
  written to resolve in both places. Nothing ships, no feature, no new crate.
- **A hidden `pub` test API** (`#[doc(hidden)] pub mod testing`). Simple, but the helpers
  ship in the library under production lints, and the acceptance suite trusts an oracle the
  crate under test supplies: a replacement must supply it too. Gating it behind a feature
  needs a self dev-dependency and makes features diverge between `cargo xtask` and the test
  build, which is exactly #13's trigger on Windows.
- **A `test-support` crate in the starter tree.** Works for `tests/api.rs` and for helpers
  over no crate's types, but not for xtask's unit tests. Measured: with `test-support`
  depending on xtask, `run_tests.rs` fails E0308, "there are multiple different versions of
  crate `xtask` in the dependency graph". It would also be a crate depending on a `tool`
  crate, which the dependency rule forbids. `favourable_answer` would stay copied.
- **Move the tests, share nothing.** Move `run`'s check-path tests into `tests/api.rs` and
  keep the JSON strategy in one test file. No mechanism, but `run_tests.rs` shrinks to the
  parse-error cases and `judge_step` loses the property #11.4 asks for.

**Recommendation: the crate's `mod testing`, mounted twice.** It is the one option that
removes the copy without new machinery or a weaker suite. The standards text it needs, in
Tests: a helper that only one crate's tests need (unit tests, `tests/`, or both) lives in
that crate's `#[cfg(test)] mod testing`, one helper per file, and `tests/` mounts the file
it needs with `#[path]`; such a helper names only what `lib.rs` exports when `tests/`
mounts it. `test-support` stays the home for helpers several crates' tests need. That
rescopes the current rule ("one that two test files need lives in `test-support`") from
files to crates.

## #25 if shipped: how I would build it

A ninth step, `no-matches-macro`, after `purity`: `git grep --untracked
--no-recurse-submodules -n -E <pattern> -- '*.rs' ':!*_tests.rs' ':!*/tests/*' ':!.claude'`,
judged `NoMatches` like `no-stubs`. The pattern skips lines whose first non-blank characters
are `//` and needs a non-word character before `matches` (so `assert_matches!` is not
caught), and is spelt so that its own source line doesn't match. Downstream built the
same gate with a new `Expectation` variant and four new contracts that judge the grep output
in Rust. Mine reuses what exists: no new variant, no sweep of every `match` on
`Expectation`, one table row. It costs exactness: a `matches!` after code on the same line,
inside a trailing comment or a string, fails the step. That fails closed, and the fix is to
reword the line. I'll measure the pattern on a fresh install and with planted cases (a call,
a doc line, a test file, a `tests/` file, `assert_matches!`), on Windows here and in the
Linux container.

## Decisions I've made, to veto

- **#11.3 goes one step further than the issue.** The failing answer is keyed to the literal
  command line `cargo-machete` with no arguments, not taken from `check_steps`, and expects
  `could not start cargo-machete: program not found`. Then a step 6 that regressed to
  `cargo machete` fails a black-box test too, not only the table test.
- **#11.4's properties draw metadata-shaped JSON** (a `packages` array of objects whose
  fields are each absent, the right type, or any JSON value). Each new test is shown red
  against a wrong body in scratch: a `parse_dependency` that panics on a `kind` the examples
  don't cover (an array), and a `judge_step` that indexes the first package.
- **#35 gets no test that runs git.** The arguments are pinned by the table test; git's
  behaviour under the flag is measured by hand above, and I'll ask for the same run in the
  Linux container. A test that starts git in a temporary repository would be a slow test
  and a new kind of fixture for one flag.
- **The `run_tests.rs` comments that argue exit code 2 proves the runner wasn't called are
  removed**, since #11.1 shows they're wrong.
- **The ninth step, if shipped, carries `--no-recurse-submodules` too**, for #35's reason.

## Decisions I need

1. **#12:** where a test helper lives that a crate's own tests need in more than one file,
   unit tests and `tests/api.rs` included. Recommended: the crate's `mod testing`, mounted
   twice.

(#25's "does the scaffold ship the gate" is already in the orchestrator's round.)

## Decisions

2026-12-10, the owner through the orchestrator's `AskUserQuestion` round:

1. **#12: the crate's `mod testing`, mounted twice.** One file per helper under
   `src/testing/`, compiled into the unit tests by `#[cfg(test)] mod testing;` in `lib.rs`
   and pulled into `tests/api.rs` with `#[path = "../src/testing/<helper>.rs"]`. Applied to
   xtask: `favourable_answer` once, and #11.4's metadata-shaped JSON strategy. The
   orchestrator writes the Tests rule and wants the exact shape that compiles.
2. **#25: rule and gate.** The ninth step, `no-matches-macro`, in the shape proposed above,
   provided a plain `git grep` meets #25's rule exactly: fails on any line of a `.rs` file
   outside `.claude/` that calls the macro, unless the file is a test file (name ends
   `_tests.rs`, or a directory in its path is named `tests`) or the line is a comment.
   Otherwise downstream's shape. I decide whether `src/testing/` is exempt and say why. The
   gate is shown both ways on planted files in the scratch install.
3. **`assets/Cargo.lock`**: done by the orchestrator, `b834cea`, issue #42.
4. **Accepted as written:** #11.3 keyed to the literal `cargo-machete` command line; #11.4
   properties drawing metadata-shaped JSON, each red against a named wrong body; #35 with no
   test that runs git; the wrong exit-code-2 comments removed.

## What I'll need from the reserve

- `assets/Cargo.lock`: serde_json 1.0.151 to 1.0.157; serde, serde_core, serde_derive
  1.0.229 to 1.0.230. The measured file: `<scratch>/ws/Cargo.lock`.
- `project-scaffold/SKILL.md`, the note on `no-stubs` (line 62): why the flag is there.
- On #12's answer: the Tests rule in `code-standards/SKILL.md`.
- If #25 ships: `assets/Cargo.toml` (allow `clippy::match_like_matches_macro`);
  `code-standards/SKILL.md` (Types); `project-scaffold/SKILL.md` lines 33 (a rule row), 63,
  228, 259 ("eight steps") and 303 (the step list); `CLAUDE.md` line 77 (the check's
  contents); `README.md` lines 152 and 153 (the count and the list). Found by grep for the
  count, the step names and the list wording; `AGENTS.md` and `CONTRIBUTING.md` name
  neither.
