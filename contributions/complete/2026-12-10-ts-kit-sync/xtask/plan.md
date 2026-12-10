# 2026-12-10-ts-kit-sync, workstream `xtask`

All paths are under `.claude/skills/project-scaffold/assets/xtask/` unless they say
otherwise. The repo has no root `Cargo.toml`, so there's no loop of sub-agents. I write the
contracts, tests and bodies myself, in that order, copy each file into
`<scratch>/ws/xtask/`, and run cargo only there. `<scratch>` is
`C:/Users/Keaton Forrest/AppData/Local/Temp/claude/s/341868928580/scratchpad/xtask`. Every
result below is from Windows 11 on this machine unless it says Linux.

## Decisions

Copied from the review, 2026-12-10:

1. #12: the crate's `mod testing`, one file per helper under `src/testing/`, mounted by
   `#[cfg(test)] mod testing;` in `lib.rs` and by `#[path]` in `tests/api.rs`.
2. #25: rule and gate, the ninth step `no-matches-macro`, a plain `git grep` judged
   `NoMatches`, provided it meets the owner's rule exactly. Measured before this plan: it does
   (below).
3. `assets/Cargo.lock`: the orchestrator's, `b834cea` (#42).
4. Accepted: #11.3 keyed to the literal `cargo-machete` command line; #11.4 properties on
   metadata-shaped JSON, each red against a named wrong body; no test that runs git for #35;
   the wrong exit-code-2 comments removed.

## Approach

No new production function. `check_steps` gains a flag in step 7 and a ninth row. Its doc
table is the contract, changed first. Test helpers move into `src/testing/`, which compiles
only under `cfg(test)` and which `tests/api.rs` mounts file by file. Every new test is shown
red before the body that makes it green. For #11 there is no body to write, so each test is
shown red against a named wrong body, planted in scratch only and restored.

Call graph, new and changed:

- `check_steps` (changed): `NO_STUBS_ARGS` gains `--no-recurse-submodules`; new
  `NO_MATCHES_MACRO_ARGS`; the table gains `no-matches-macro`. Calls nothing.
- `testing::favourable_answer(step, metadata) -> Captured` (new, test-only). Called by
  `run_tests.rs` and, through `#[path]`, by `tests/api.rs`. Names only `crate::{Captured,
  Expectation, Step}`, which resolves to `lib.rs`'s re-exports in the unit tests and to
  `tests/api.rs`'s own `use xtask::{...}` in the integration test.
- `testing::metadata_json() -> BoxedStrategy<String>` (new, test-only), with private
  helpers in its file. Called by `parse_metadata_tests.rs` and `judge_step_tests.rs`.

The gate, measured on planted files before this plan with the exact arguments below: it
refused a tracked production line, an untracked new file, a line with a trailing comment,
`!matches!(`, `matches !(` and a line that starts with `matches!(`. It passed `//`, indented
`//`, `///` and `//!` lines, `_tests.rs`, `tests/x.rs`, `tests/fixtures/x.rs`,
`assert_matches!`, and a line holding the pattern itself. It exits 1 once the refused probes
are gone. `src/testing/` is not exempt. The exemptions stay exactly the owner's rule, no path
name is reserved that a production module could hide behind, and a helper builds values,
so it writes `match`.

```
grep --untracked --no-recurse-submodules -n -E
  -e (^|[^[:alnum:]_])matches[[:space:]]*!  --and --not  -e ^[[:space:]]*//
  -- *.rs :!*_tests.rs :!*/tests/* :!tests/* :!.claude
```

## Phase 1 — contracts

Contracts: `src/core/check_steps.rs` (doc only), `src/lib.rs`, `src/testing/mod.rs`,
`src/testing/favourable_answer.rs`, `src/testing/metadata_json.rs`

- 1.1 `check_steps` — `src/core/check_steps.rs` — the doc comment: nine steps, row 7 with
  `--no-recurse-submodules`, row 9, why each search carries the flag, the gate's two
  patterns and pathspecs. Body unchanged until 3.1.
- 1.2 `testing` — `src/testing/mod.rs`, `src/lib.rs` — `#[cfg(test)] mod testing;`; the
  door re-exports both helpers `pub(crate)`.
- 1.3 `favourable_answer` — `src/testing/favourable_answer.rs` — approach: the exit code the
  expectation calls a pass, `metadata` on stdout for `PureCoreCrates`. Test code, written
  whole: nothing tests a test helper but its users.
- 1.4 `metadata_json` — `src/testing/metadata_json.rs` — approach: a `packages` value that is
  an array of package objects or any JSON value, each package field absent, of the right
  shape, or any JSON value; the same for dependency fields; serialised. Written whole, as 1.3.

Deviations: committed with phases 2 and 3 in `2c61647` (see Decisions made mid-loop).

## Phase 2 — tests, each seen red

- 2.1 `src/core/check_steps_tests.rs` — nine steps, nine names, nine programs; the seventh
  step's arguments with the flag; the ninth step's arguments. Red against the current body.
- 2.2 `src/run_tests.rs` — the reports grow to nine lines; `favourable_answer` from
  `crate::testing`; the comments claiming exit code 2 proves the runner unused are removed.
  Red against the current body (eight lines).
- 2.3 `tests/api.rs` — reports grow to nine; `favourable_answer` mounted by `#[path]`.
  #11.1: unknown command and no command against `CountingRunner`, zero calls; red against
  wrong body W1 (`run` runs and judges every step before matching on `parse_command`).
  #11.3: the failing answer keyed to the literal command line `cargo-machete`, no
  arguments, expecting `could not start cargo-machete: program not found`; red against
  wrong body W3 (step 6 as `cargo` `machete`).
- 2.4 `src/core/judge_step_tests.rs` — #11.2: `PureCoreCrates` with `exit_code: None` and
  pure metadata on stdout fails with the output; red against W2 (guard
  `matches!(captured.exit_code, Some(c) if c != 0)`). #11.4: a property over
  `metadata_json()` with exit code 0; red against W4b (`judge_step` reads `packages[0]`).
- 2.5 `src/core/parse_metadata_tests.rs` — #11.4: never panics and a non-empty reason over
  `metadata_json()`; red against W4a (`parse_dependency` panics on an array `kind`).

Deviations:

## Phase 3 — bodies

- 3.1 `check_steps` — the flag in `NO_STUBS_ARGS`, `NO_MATCHES_MACRO_ARGS`, the ninth row.
  Turns 2.1, 2.2 and 2.3 green.

Deviations: the first draft declared `NO_MATCHES_MACRO_ARGS` with length 18. It holds 17, and
the compiler said so (E0308), so it was fixed before any test ran.

## Phase 4 — verification

`cargo xtask check` in `<scratch>/ws` on the repo's files, with and without
`submodule.recurse=true`; the gate both ways on planted files through `cargo xtask check`;
every wrong body restored; an empty `diff -r` between the repo's `xtask/` and scratch's.

## Red and green record

All on Windows 11 in `<scratch>/ws`, cargo 1.98.1, nextest 0.9.145, git 2.49.0. Each wrong
body was planted in scratch only and restored by copying the repo's file back, and `diff -r`
was empty after each.

- **Phase 2 against the eight-step body**: `cargo nextest run -p xtask --no-fail-fast`, 172
  run, 158 passed, 14 failed. The 14 are the nine-step and flag pins in
  `check_steps_tests`, `run_tests` and `tests/api.rs`, and every one is an assertion failure,
  not a compile error.
- **W1** (`run` judges every step before matching `parse_command`): `-E
  'test(/does_not_call_the_runner|returns_exit_code_two/)'`, 10 run, 2 failed, both new
  zero-call tests. The 8 existing exit-code-2 tests passed against it, which is the gap #11.1
  names.
- **W2** (the `PureCoreCrates` guard as `matches!(captured.exit_code, Some(c) if c != 0)`):
  `-E 'test(/judge_step::tests::/)'`, 25 run, 1 failed:
  `fails_under_pure_core_crates_with_the_output_when_there_is_no_exit_code`.
- **Phase 3 body**: 172 run, 172 passed; clippy `-p xtask --all-targets --no-deps -D
  warnings` clean; `cargo fmt --all --check` clean.
- **W3** (step 6 as `cargo` `machete`): `--test api`, 12 run, 1 failed:
  `fails_only_the_step_whose_tool_is_not_installed_and_says_could_not_start`.
- **W4a** (`parse_dependency` panics on an array `kind`): 172 run, 3 failed, the three new
  metadata-shaped properties, shrunk to
  `{"packages":[{"dependencies":[{"kind":[],"name":""}],"name":""}]}`. The `".*"`
  properties and every example passed.
- **W4b** (`judge_step` reads `packages[0]`): 172 run, 1 failed, the new `judge_step`
  property, shrunk to `{"packages":[]}`.
- **The gate, refused** (`cargo xtask check` with the probes planted): `FAIL
  no-matches-macro` listing exactly three lines: a production line in a tracked file
  (`crates/shared/src/lib.rs`), a call in an untracked new file, and a call followed by a
  trailing comment. The exempt probes planted alongside them were not listed: a `_tests.rs`
  file, `crates/shared/tests/<probe>.rs`, a `//` line and a `///` line. Neither was the
  step's own source.
- **The gate, passed**: the refused probes removed and the exempt ones kept, `check: 9
  passed, 0 failed`.
- **#12's dead-code claim**: mounting `src/testing/metadata_json.rs` into `tests/api.rs`,
  which doesn't use it, fails clippy with "function `metadata_json` is never used".
- **Final**: on the repo's files, `cargo xtask check` 9 passed, 0 failed, and the same under
  `GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=submodule.recurse GIT_CONFIG_VALUE_0=true`. Before
  the fix that config gave `FAIL no-stubs`. `diff -r` is empty for `xtask/` and `crates/`, and
  the manifest and lock are identical.

## Decisions made mid-loop

- 2026-12-10. **One code commit (`2c61647`), not a contracts commit and then a bodies
  commit.** #35, #25, #11 and #12 all change `run_tests.rs` and `tests/api.rs`. There are no
  sub-agents to hand contracts to, and red was shown in scratch before each body anyway.
- 2026-12-10. **A helper file imports the crate's items as `crate::<Name>`, not
  `super::<Name>`.** In the unit tests `super` of `src/testing/<helper>.rs` is `testing`,
  not the crate root. `crate::` resolves to `lib.rs`'s re-exports there and to the root
  `use xtask::{..}` in `tests/api.rs`.
- 2026-12-10. **The `".*"` properties stay beside the metadata-shaped ones.** The standards
  give every parser "arbitrary bytes never panic", and W4a shows the two kinds catch
  different things.
- 2026-12-10. **`src/testing/` is not exempt from the gate.** Grounds are in Approach. The
  orchestrator accepted it.
- 2026-12-10. **#11.3's old shape was not run against W3.** It took the failing answer's
  command line from `check_steps` itself, so by construction it answered whatever step 6
  ran. That's reasoning, not a measurement.

## Deferred

None.
