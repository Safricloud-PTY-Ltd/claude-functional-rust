# 2026-12-10-ts-kit-sync

Branch `feat/2026-12-10-ts-kit-sync`, from `main` at `aeab601`. The sister kit is read at
`0c7bbb9` (its `main` on 2026-12-10), in the checkout beside this one.

## Decisions

From the review, answered by the owner on 2026-12-10:

- `settings.json`: the owner's working copy is committed, with `gpt-6.2-sol` added to
  `CODEX_ALLOWED_MODELS`. The main model ships as `claude-fable-5-2`.
- `CODEX_REVIEW_EFFORT` is `ultra`.
- #25 ships as the rule and the gate: a ninth step in `cargo xtask check`.
- #12: a helper one crate's tests need lives in that crate's `mod testing`, one file per
  helper under `src/testing/`, pulled into `tests/api.rs` with `#[path]`.

## Approach

One workstream, `xtask`, holds all the Rust: the scaffold's template crate under `assets/`.
It calls no other workstream. The rest of the effort is the reserve, done by the
orchestrator in seven stages, each committed with its tests. The stages don't wait for the
workstream, and the workstream doesn't wait for them: they share no file but the three
named under **Reserve**, which the orchestrator edits on the architect's NEEDS.

Every port from the sister kit is read against this kit first and measured here before it
is committed: a claim from another repository is a claim. A file ported whole
(`gh-policy.cjs`, `design-preview/`) keeps its tests, and they run here on Windows and in
the `node:24` container.

The effort ends with a project bootstrapped from the pushed branch on Windows and on Linux:
the hook tests, the probes in issues #27 to #32, and `cargo xtask check` on the installed
scaffold.

## Reserve

Stage by stage, with the issues each closes. Tests come first in each, red where a test can
show the bug.

- **Stage 1, guards** (#10, #23, #27, #28, #29, #30, #31, #32)
  - `.claude/hooks/git-policy.cjs`: tokenizer breaks on space, tab, newline and refuses
    other control characters and Unicode spaces outside quotes; `--output`, `grep -O` and
    `--open-files-in-pager` refused on read verbs, `archive` off the list; gh judged by
    `gh-policy.cjs`; gh with an assignment in front refused; `request-review.sh` only
    behind a reader; the PowerShell tool refused to sub-agents.
  - `.claude/hooks/gh-policy.cjs`, `gh-policy.test.cjs`: ported.
  - `.claude/hooks/guard-writes.sh`: `*/lib.rs` and `*/mod.rs` refused to an implementor
    by name before the lock step (never `types.rs`, per #10); `tool_input.notebook_path`;
    a session whose `agent_type` is `designer` fenced without an `agent_id`.
  - `.claude/hooks/guard-git.sh`: the main session passes on bash and grep alone.
  - `.claude/settings.json`: matchers `Edit|Write|NotebookEdit` and
    `Bash|PowerShell|Monitor`, `onFailure: "block"`, the git guard's timeout 30.
  - `git-policy.test.cjs`, `guard-writes.test.cjs`: the issues' tables as cases.
  - `AGENTS.md`, `implementor.md`, `designer.md`, `README.md`, `CLAUDE.md`: the rules as
    the hooks now enforce them.
- **Stage 2, the workers' shell** (#38): `.claude/hooks/worker-policy.cjs` and its test,
  called from `git-policy.cjs` for `test-writer` and `implementor`; the commands taken from
  the role files, `AGENTS.md` and `CONTRIBUTING.md`, listed in the commit.
- **Stage 3, Codex** (#22, #24, #39): `.claude/codex/run-brief.sh`,
  `.claude/codex/wait-briefs.sh`, `.claude/scripts/request-review.sh`, a test file with
  fake `codex`, `gh`, `git` and `claude` on PATH, `settings.json`'s models as decided,
  `CLAUDE.md` (Models) and `CONTRIBUTING.md` (Delegating a brief to Codex).
- **Stage 4, the designer** (#34, #37): `.claude/skills/design-preview/` ported with its
  tests; `.claude/hooks/designer-policy.cjs` and its wiring; `designer.md`,
  `orchestrator.md`, `architect.md`; `CLAUDE.md`, `README.md`, `AGENTS.md`.
- **Stage 5, documents** (#33, #36): `CONTRIBUTING.md` (The project board),
  `orchestrator.md`, `architect.md`; `README.md` and the installer's report line.
- **Stage 6, the scaffold's files** (#9, #13, #26, #41, #42):
  `assets/Cargo.lock` (serde_json 1.0.157; serde, serde_core, serde_derive 1.0.230);
  `assets/.githooks/pre-push` mode and the installer keeping modes; `assets/.cargo/config.toml`;
  `assets/.github/workflows/ci.yml`; `project-scaffold/bootstrap.cjs`, `toolchain.json`,
  `bootstrap.test.cjs`; `project-scaffold/SKILL.md`; `CONTRIBUTING.md` (Disk).
- **Stage 7, CI** (#40): `.github/workflows/ci.yml`, `.github/workflows/scaffold.yml`,
  `.github/scripts/`, `package.json`'s `files`, `README.md`.
- **For `xtask`**, on its NEEDS: `assets/Cargo.toml` (the `match_like_matches_macro` allow,
  a `test-support` workspace line if #12 lands there), `code-standards/SKILL.md` (Types,
  Tests), `project-scaffold/SKILL.md` and every document that counts the check's steps.

## Wave 1 — the scaffold's xtask

- W1.1 `xtask` — territory: `.claude/skills/project-scaffold/assets/xtask/*`,
  `contributions/in-progress/2026-12-10-ts-kit-sync/xtask/*` — ask: #11, #35, #25's gate
  if the owner wants it, #12 applied to xtask — depends on: none

Deviations: none from the plan. DONE on 2026-12-10 and verified by the orchestrator: its
three commits (`4a4a356`, `2c61647`, `ff88e09`) touch only its territory; `cargo xtask check`
in its scratch install, shown identical to the repo's assets by `diff -r`, passed 9 of 9,
plain and under `submodule.recurse=true`; a planted `matches!` line failed exactly the
ninth step and its removal restored 9 of 9. It built #25's gate as one `git grep`
(`-e <call> --and --not -e <comment>`), not downstream's new `Expectation` variant.

## What landed, by commit

| Stage | Issues | Commits |
| :-- | :-- | :-- |
| xtask (architect) | #11, #12, #25, #35 | `2c61647` |
| 1 guards | #10, #23, #27, #28, #29, #30, #31, #32 | `83eae12`, `420d82e` |
| 2 workers' shell | #38 | `b80b7d3` |
| 3 Codex | #22, #24, #39 | `1b89bf5` |
| 4 designer | #34, #37 | `c07ec7d` |
| 5 documents | #33, #36 | `9f5d645` |
| 6 scaffold files | #9, #13, #26, #41, #42 | `b834cea`, `5374d1e`, `cac39db`, and the mode-only commit after it |
| 7 CI | #40 | `efb1848` |
| standards for the workstream | #12, #25, #35 | `2b94874` |

## Decisions made mid-loop

- 2026-12-10. The gh fixes (#23, #29) are made by porting the sister kit's `gh-policy.cjs`,
  not by patching `GH_READ`. Grounds: its tests come with it, and the list-of-exceptions
  approach is what kept failing review there.
- 2026-12-10. The `xtask` architect runs without the test-writer and implementor loop.
  Grounds: measured in PR #21, the guards refuse both under `assets/`.
- 2026-12-10. CI runs on Linux, macOS and Windows, and the owner isn't asked. Grounds: the
  repository is public (`gh repo view --json visibility`), so standard runners are free.
- 2026-12-10. #42 is filed and adopted: the shipped `Cargo.lock` fails `cargo deny check`.
  Grounds: the architect's NEEDS, reproduced by the orchestrator in the scratch install
  (shipped lock: `advisories FAILED`, three RUSTSEC ids; proposed lock: all four ok).
- 2026-12-10. `git archive` stays readable without its writing options, where #28 said to
  drop it. Grounds: `CONTRIBUTING.md` (Under an orchestrator) tells architects to use it.
- 2026-12-10. A word bash would rewrite is refused in every git and gh command a sub-agent
  runs. Grounds: `gh issue list $FLAGS` and `git diff $X` would otherwise carry `--web` or
  `--output` past rules that read the words as written.
- 2026-12-10. The workers' fence allows no `--target-dir` and no `CARGO_TARGET_DIR`, where
  the review said one under the workstream's scratch folder. Grounds: nothing in the
  documented flow has a test-writer or implementor build outside the shared `target/`.
- 2026-12-10. The workers' fence also takes a redirect to `/dev/null`, `RUST_BACKTRACE=` and
  `PROPTEST_CASES=` in front of cargo, and `timeout <n>` in front of cargo or rustfmt, none
  of which the sister kit's fence allows. Grounds: Rust briefs and agents use all three,
  and none can name a program or a file.
- 2026-12-10. `run-brief.sh` refuses a `Write:` line the role may not write before Codex
  starts, where the sister kit marks such a file after the run. Grounds: a brief that can't
  be right shouldn't spend allowance.
- 2026-12-10. On a failed Codex run the summary prints the last 15 lines of its log, not a
  parsed list of errors. Grounds: Codex's output format wasn't measured here, and no Codex
  run was made.
- 2026-12-10. The coverage profile name is a fixed `coverage-%9m.profraw`, where #26
  proposed the workspace's name as prefix. Grounds: measured with cargo-llvm-cov 0.9.1, the
  prefix made no difference to what was collected.
- 2026-12-10. CI is written for this kit, not ported file by file: one verify script, no
  prettier job (the assets are Rust), and the scaffold job installs the tools prebuilt from
  `toolchain.json`, with the bootstrap script's own install step run weekly and by dispatch.
- 2026-12-10. No Linux run was made locally: Docker Desktop was not running, and starting
  it is not the orchestrator's to do. The new CI on the PR is the Linux and macOS evidence.

## Not measured

- Any real Codex run: the 6.2 models, `ultra` effort, and `features.multi_agent_v2`.
- The designer flow end to end with a spawned designer, and the render script off Windows.
- #13's failure itself (it needs a workspace whose features have diverged); only that the
  check passes with the new alias.
- The board's link check and orphan rules, which come from the sister kit's measurements.
- Whether Claude Code reloads `settings.json` on save, so `CLAUDE.md` still says to restart.
- A sub-agent really running a refused command in a live bootstrapped session: the guards
  were exercised by their tests and by hand-built hook input.

## Deferred

None.
