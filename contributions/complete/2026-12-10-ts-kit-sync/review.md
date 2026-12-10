# 2026-12-10-ts-kit-sync: review

## The ask

Bring this kit level with `claude-functional-typescript` and close every open issue here.
Source: the owner's message of 2026-12-10, four steps: analyse what the sister kit changed
since the last port, test which of its bug fixes apply here and file each, file its new
features, then start one effort over every open issue.

## What the sister kit changed

The last port (PR #21) took the sister kit up to its commits of 2026-11-10. Two pull
requests have merged there since:

- **#42**, 2026-11-18: the project board is linked to the repository and the link is read
  back. Three agent files.
- **#46**, 2026-12-02: 74 files, about 9,300 lines. It closed every issue that repo had
  open: the guards, Codex on the 6.2 models, the scaffold's assets, a `design-preview`
  skill, and CI for the repo itself.

Each fix was tested against this repo before it was filed (the issue bodies carry the
commands and results). What applied is #27 to #36. What is new is #37 to #41.

**Fixes that don't apply here**, and why:

| Sister kit | Why not |
| :-- | :-- |
| its 19, `request-review.sh` reads the PR before entering its root | already fixed here: the script enters its root before the first `gh` call |
| its 24, a leftover stub can merge | `cargo xtask check` has had `no-stubs` from the start; the related git failure is #35 |
| its 26, the typecheck filter drops continuation lines | clippy runs with `--message-format=short`, one line per diagnostic (by reading, not run) |
| its 28, bare issue numbers in shipped configs | none in `assets/`, the agent files or the three root documents (searched) |
| its 30, implementor imports | the Rust kit's rule was the one the sister kit adopted |
| its 39, read-only gh help and project reads refused | ported already as #15 |
| its 23, 27, 29, 31, 32, 43, 45, 47 | pnpm, ESLint, dependency-cruiser, knip, Stryker and `Unexpected`: no counterpart in a Cargo workspace |

## The 25 open issues

| # | Issue | Kind | Who |
| :-- | :-- | :-- | :-- |
| 9 | pre-push hook and scripts without the execute bit | bug | reserve, stage 6 |
| 10 | write guard opens `lib.rs` and `mod.rs` to an implementor | bug | reserve, stage 1 |
| 11 | xtask tests: four gaps | bug | **xtask** |
| 12 | a home for a helper shared by unit and integration tests | standards | **xtask**, standards text in the reserve |
| 13 | check fails on Windows once features diverge | bug | reserve, stage 6 |
| 22 | `wait-briefs.sh` waits past the 180 s foreground limit | bug | reserve, stage 3 |
| 23 | a cancelled help flag runs a gh write | bug | reserve, stage 1 |
| 24 | Codex scripts fall back to their own model name | bug | reserve, stage 3 |
| 25 | `matches!` over an owned enum | standards, gate | **xtask**, standards text in the reserve |
| 26 | coverage job fills the runner's disk | bug | reserve, stage 6 |
| 27 | a no-break space before `#` hides a command | bug | reserve, stage 1 |
| 28 | read-only git verbs write files and start programs | bug | reserve, stage 1 |
| 29 | gh reads that aren't reads | bug | reserve, stage 1 |
| 30 | PowerShell and NotebookEdit unguarded; a failed guard allows | bug | reserve, stage 1 |
| 31 | a sub-agent can run `request-review.sh` | bug | reserve, stage 1 |
| 32 | a session started as the designer isn't fenced | bug | reserve, stage 1 |
| 33 | project board: the link is never read back | bug | reserve, stage 5 |
| 34 | design links inside a question's option | bug | reserve, stage 4 |
| 35 | `no-stubs` fails under `submodule.recurse` | bug | **xtask** |
| 36 | README: a re-run never upgrades the guards | docs | reserve, stage 5 |
| 37 | `design-preview` skill | feature | reserve, stage 4 |
| 38 | test-writer and implementor shell as an allowlist | feature | reserve, stage 2 |
| 39 | Codex parity | feature | reserve, stage 3 |
| 40 | CI for this repo | feature | reserve, stage 7 |
| 41 | scaffold bootstrap script and one toolchain list | feature | reserve, stage 6 |

## The split

All the Rust in this repo is the scaffold's template under
`.claude/skills/project-scaffold/assets/`. Four issues change it, all in one crate, so
there is one workstream. Everything else is hooks, scripts, agent files, skills, CI and
documents: no Rust, so it is the orchestrator's own work in the reserve.

### Workstream `xtask` (wave 1)

- **Territory:** `.claude/skills/project-scaffold/assets/xtask/*`, and its folder
  `contributions/in-progress/2026-12-10-ts-kit-sync/xtask/*`.
- **Delivers:** #11 (the four test gaps), #35 (`--no-recurse-submodules` in the step, its
  table and its tests), #25's gate if the owner wants it in the scaffold (a ninth step),
  and #12 applied to xtask once the owner has said where such a helper lives.
- **Calls no other workstream.** It needs reserve edits: `assets/Cargo.toml` (the
  `match_like_matches_macro` allow, for #25), and a new crate's workspace line if #12 lands
  on a `test-support` crate.
- **How it runs** (measured in PR #21): the guards know `crates/` and `xtask/` only at the
  repo root, so a test-writer and an implementor are refused under `assets/`, and the
  per-edit hook does nothing without a root `Cargo.toml`. The architect edits the files
  itself, copies them into a scratch install of the assets that I prepare as a git
  repository, runs cargo only there, and shows an empty `diff -r` before DONE.

### The reserve, in stages

Each stage is one or more commits with its tests, red first where a test can show the bug.

1. **Guards** (#10, #23, #27, #28, #29, #30, #31, #32). `git-policy.cjs`: the tokenizer
   breaks on space, tab and newline only; read verbs lose `--output`, `grep -O` and
   `archive`; gh moves to a ported `gh-policy.cjs`; `request-review.sh` is the main
   session's; PowerShell is refused to sub-agents. `guard-writes.sh`: `lib.rs` and `mod.rs`
   by name, `notebook_path`, a solo designer. `settings.json`: the matchers,
   `onFailure: "block"`, the git guard's timeout.
2. **The workers' shell** (#38): `worker-policy.cjs` for this kit's cargo commands.
3. **Codex** (#22, #24, #39): no model name in a script, 160 s waits, the multi-agent flag,
   the role's write rule on a run, a dead run's audit, and a test file with fakes on PATH.
4. **The designer** (#34, #37): port `design-preview` and `designer-policy.cjs`; the look
   before publishing; links in a message, the pick in a question.
5. **Documents** (#33, #36): the board's link check and orphan rule; the `--force` note.
6. **The scaffold's files** (#9, #13, #26, #41): modes, the xtask alias's own target
   directory, the coverage profile name, `bootstrap.cjs` with `toolchain.json`.
7. **CI** (#40): `ci.yml` and `scaffold.yml` for this repo, last, so it tests the rest.

Then the confirmation the owner's standing rule asks for: a project bootstrapped from the
pushed branch, on Windows and in the `node:24` container, with the hook tests, the guard
probes from the issues, and `cargo xtask check` on the installed scaffold.

Files the workstream and the reserve both need: `code-standards/SKILL.md` and
`project-scaffold/SKILL.md` (the step count, the gate, the helper rule) and
`assets/Cargo.toml`. They stay in the reserve; the architect asks with NEEDS.

## Alternatives

- **A second architect for the hooks.** The hooks are JavaScript and bash, where an
  architect's contract, test-writer and implementor loop doesn't apply and the write guard
  would refuse its sub-agents. It would be an architect writing everything itself, which is
  what the reserve already is, with a hand-over added. Cost of not doing it: stages 1 to 7
  run one after another.
- **One effort per theme** (guards, Codex, designer, scaffold, CI). Five reviews and five
  pull requests, each smaller. The owner asked for one effort; the sister kit did the same
  in one PR and it took nine review rounds. Cost of one: a large diff. The stages keep its
  commits readable one theme at a time.
- **Patch `GH_READ` in place** for #23 and #29. Fewer lines now. The sister kit's guards took review
  findings in round after round of #46, each a shape a list of exceptions had missed, before
  it matched gh's own command tree. Porting that file takes its tests too.

## Decisions I've made, to veto

- One effort and one pull request, opened as a draft. This repo's `CLAUDE.md` is the
  template, so its Auto-merge line isn't a yes: the effort ends at a ready PR.
- No designer: nothing a user sees changes.
- No board: the Project line shows both options, which means `no`.
- The sister kit's Codex run-directory state machine is not ported. It serves its Node
  wrapper's start, wait and resume design; this kit's wrapper is one bash run per brief.
- A worker's validation may name `--target-dir` only under its workstream's scratch folder.

## Decisions I need

1. **`settings.json`.** Your working copy has the main model as `claude-fable-5-2` and the
   four Codex settings as `gpt-6.2-astra`, uncommitted. Does the effort commit it, and does
   the allow-list take `gpt-6.2-sol` too, as the sister kit's does?
2. **`CODEX_REVIEW_EFFORT`.** `ultra`, your choice in the sister kit, or stay at `medium`?
   It is the default every bootstrapped project gets.
3. **#25.** Does the scaffold ship the `no-matches-macro` gate, or only the rule?
4. **#40.** Which systems CI runs on, given Actions minutes: three as in the sister kit, or
   Linux and Windows.

The `xtask` architect's own questions, #12 among them, come with these in one round.

## Decisions, 2026-12-10

Answered by the owner through `AskUserQuestion`:

1. **`settings.json`:** commit the owner's working copy and add `gpt-6.2-sol` to
   `CODEX_ALLOWED_MODELS`. The main model ships as `claude-fable-5-2`.
2. **`CODEX_REVIEW_EFFORT`:** `ultra`.
3. **#25:** the rule and the gate. `cargo xtask check` gets a ninth step.
4. **#12** (the `xtask` architect's question): a helper one crate's tests need lives in that
   crate's `mod testing`, one file per helper under `src/testing/`; `tests/api.rs` pulls the
   file in with `#[path]`. `test-support` is for helpers several crates need.

Decided by the orchestrator, to veto:

- **CI runs on Linux, macOS and Windows** (question 4 above, not asked). The repository is
  public, so standard runners cost nothing, and the sister kit runs the same three.
- **#42 joins the effort.** Found by the `xtask` architect while orienting and reproduced by
  the orchestrator: the shipped `Cargo.lock` pins a serde_json with three advisories, so a
  fresh project fails the check's `deny` step. Fixed in the reserve, stage 6.
- **`git archive` stays a read verb**, without `-o`, `--output`, `--remote` and `--exec`.
  #28 said to drop it as the sister kit did, but `CONTRIBUTING.md` has architects check a
  clean copy with `git archive HEAD | tar -x`.
- **Any word bash would rewrite is refused in a git or gh command**, not only in `git add`
  and `git commit`. The gh and read-verb rules judge the words the guard sees, so a
  `$VAR` or a glob that bash expands afterwards would go round them. A glob meant for git
  is quoted.
