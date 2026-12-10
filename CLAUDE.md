# <project name>

> **Foot-gun: never write file content through a Bash heredoc.** The Bash tool rewrites
> backslashes and quotes before bash sees the command, so a multi-line `cat > file <<EOF`
> with an apostrophe, a backslash or a backtick in it fails with "unexpected EOF" or, worse,
> writes altered text. Every file write goes through the Write or Edit tool. A script that
> must run from bash is written to disk with Write first, then run.

<One paragraph: what this repo is, what it deliberately builds itself and what it takes from
crates, and where the operating-system rim sits (which platform crates, each behind a port
with an in-memory fake).> The architecture is modular and functional: a Cargo workspace with
one crate per swappable thing, pure functions from bytes to values wherever possible, and tests
written before bodies. Stack: Rust (stable, pinned in `rust-toolchain.toml`, edition 2024),
cargo-nextest, proptest, clippy, cargo-deny. Default branch: `main`.

## Settings

- **Auto-merge:** `yes` | `yes, admin` | `no` — `yes`: the orchestrator (or a solo
  architect) merges its own PR once CI is green and the review loop, if any, is complete.
  `yes, admin`: the same, with `gh pr merge --admin`. It is the owner's standing yes to
  merging past a ruleset on `main` that requires an approving review no account here can
  give (the author can't approve their own PR), and isn't asked again per PR. `no`: it
  reports and stops; the owner merges or says merge. A PR whose diff is documentation or
  comments only merges either way.
- **PR reviewer:** `none` — `codex`, `claude` or `both`: each reviewer is requested when the PR
  is opened and after every push, at most 9 times per reviewer per PR, one run at a time per
  reviewer, and posts its own review. Work the reviews
  until their findings converge to superficial nits, not until each reviewer is silent. Nits
  are wording, naming, a missing doc line, a test that could be tighter: nothing that changes
  behaviour or lets a wrong body pass. The owner may also call a round the last one. Then
  handle that round's findings in one pass, list what's still open in a PR comment with the
  decision on each, and promote the PR without requesting another round. A round is
  requested with `.claude/scripts/request-review.sh`; with `both`, both reviewers are
  requested at once. How the reviewer does one, and how to answer it: **Pull request
  review** in `CONTRIBUTING.md`. `none`: no review step; go straight from PR to CI to merge.
- **Brief runner:** `claude` — `claude` or `codex`: who runs test-writer and implementor
  briefs. `claude`: Claude sub-agents. `codex`: architects send each brief to Codex (through
  the Codex CLI, on the owner's ChatGPT subscription) with `.claude/codex/run-brief.sh`, at
  most three at once per architect, and a Claude sub-agent takes a brief when Codex fails it
  twice or runs out of usage. How to brief, run, check and resume a Codex run: **Delegating a
  brief to Codex** in `CONTRIBUTING.md`.
- **Project:** `yes` | `no` — `yes`: the main session (the orchestrator, or a solo
  architect) keeps one GitHub Project for this repository and tracks every effort on it:
  the effort as an issue, its workstreams as sub-issues of that, its tasks as sub-issues of
  a workstream, each moved through Todo, In Progress and Done. It finds the project linked
  to the repository, or creates and links one on the first effort; `gh` needs the `project`
  scope (`gh auth refresh -s project`, which only the owner can run). Future work goes on
  the board as an issue at Todo, added by the owner or at the owner's request. Turning it
  on tracks efforts from then on: an open issue joins the board when an effort adopts it
  or the owner adds it. `no`: no board, and none of that runs; issues are still created and
  labelled. A line still showing both options means `no`. How each step is done: **The
  project board** in `CONTRIBUTING.md`.
- **Models:** model, effort and speed per role, in `.claude/settings.json` `env`. A machine
  overrides them in `.claude/settings.local.json`; restart Claude Code after a change.
  - Codex test-writer and implementor briefs: `CODEX_TEST_WRITER_MODEL`, `_EFFORT`, `_SPEED`
    and `CODEX_IMPLEMENTOR_*`. A brief's own effort argument overrides `_EFFORT` for it.
  - PR reviewer `codex`: `CODEX_REVIEW_MODEL`, `_EFFORT`, `_SPEED`. PR reviewer `claude`:
    `CLAUDE_REVIEW_MODEL`, `_EFFORT`.
  - Every Claude sub-agent: `CLAUDE_CODE_SUBAGENT_MODEL`.
  - `CODEX_ALLOWED_MODELS`, comma-separated: the only Codex models the scripts will start.
    The scripts name no model of their own: with a role's `_MODEL` or this list unset, or a
    model outside it, they stop before anything runs and say which setting.
    Effort is any level the model offers (`codex debug models` lists them); Codex refuses an
    unknown one itself. Speed is
    `base`, `fast` or `ultrafast`, sent as Codex's service tier (none, `priority`,
    `ultrafast`). `fast` is quicker and uses more of the ChatGPT allowance.
    Codex only warns about an unknown tier and drops it, so the scripts refuse any other word.
  - Every Codex run the scripts start passes `-c features.multi_agent_v2=true`, so it may
    spawn its own Codex sub-agents.

With auto-merge on and no reviewer, the loop runs from the ask to the deploy with one stop:
the questions. An ask with UI in it has two more before that, both the designer's: its
questions, and the pick between its three designs.

## Commands

- Install: `rustup install` (installs the pinned toolchain), then
  `cargo install --locked cargo-nextest cargo-deny cargo-machete cargo-llvm-cov`
  and `git config core.hooksPath .githooks`. For the Codex brief runner or reviewer:
  `npm install -g @openai/codex`, then `codex login` with the owner's ChatGPT account
  (`codex login status` should say "Logged in using ChatGPT")
- Check (format + lint + tests + doc tests + supply chain + unused deps + no stubs + crate
  purity + no `matches!` outside tests): `cargo xtask check`
- One crate's tests (the normal suite): `cargo nextest run -p <crate>`
- Slow tests (`<name>_slow_tests.rs`, `tests/<name>_slow.rs`: they wait on the real clock or
  are long by nature; CI runs them inside coverage, never `cargo xtask check` or the
  pre-push hook): `cargo nextest run --workspace --profile slow`
- Perf tests (`<name>_perf_tests.rs`, `tests/<name>_perf.rs`: they assert on elapsed time or
  growth; by hand only, never check, pre-push or CI):
  `cargo nextest run --workspace --profile perf`
- One slow or perf test, by name:
  `cargo nextest run -p <crate> --profile slow <fn_name>::slow_tests::`
- Build: `cargo build --release`
- Coverage (the normal and slow suites; CI runs it with a floor):
  `cargo llvm-cov nextest --workspace --profile ci`
- The hooks' own tests: `node --test ".claude/hooks/*.test.cjs"`; with the skills' too:
  `node --test ".claude/hooks/*.test.cjs" ".claude/skills/*/*.test.cjs"`
- Deploy: `<how it deploys, and how to see whether it worked; or "none: a contribution is
  finished when it is merged and main is green">`

Until the scaffold is installed (no root `Cargo.toml`), none of these exist yet. The first
effort installs it: the `project-scaffold` skill, whose
`node .claude/skills/project-scaffold/bootstrap.cjs` copies the workspace and runs the
Install line above.

## Who does what

Five agents, defined in `.claude/agents/`:

- **orchestrator** is the main session by default (`claude`; the `agent` setting in
  `.claude/settings.json`). It splits the ask into workstreams and draws each one a
  territory, a set of files in `.claude/territories/<workstream>` that no other agent
  writes. It spawns one architect per workstream in waves, and edits the shared files that
  are in no territory (the root `Cargo.toml` and the like) itself. It routes one
  architect's request for a change in another's territory, owns the branch, and does the
  full check, the PR, review and merge, and keeps the project board when the **Project**
  setting is `yes`. When the owner has a choice to make, it asks with
  `AskUserQuestion`, one round per wave, options with the recommendation first, never a
  list to answer by typing. An issue that waits on a person is labelled
  `blocked-on-product-owner` (a product decision), `blocked-on-dev-owner` (a code, hosting
  or architecture decision, or something only that person can do), or both.
- **designer** works before the plan on any ask that adds or reshapes something a user
  sees. It asks questions that narrow the direction, publishes three options as shareable
  Artifact pages, each looked at rendered (the `design-preview` skill) before its link goes
  out, and writes up the one the owner picks as a spec. It writes only in the effort's
  `design/` folder, never product code, and its shell runs only the render script. The main
  session spawns it and carries its
  questions and the pick to the owner; `claude --agent designer` runs one alone.
- **architect** owns the shape of the code in its workstream. It restates the ask, reviews,
  plans, writes every contract, dispatches the other two a phase at a time, verifies and
  commits. Under the orchestrator it reports questions and needs instead of asking the
  owner. Started alone (`claude --agent architect`), it is the main session and runs the
  whole contribution through to merge itself.
- **test-writer** writes failing tests for contracts, from the signature and doc comment
  alone.
- **implementor** writes one contract's body so its tests pass, and asks the architect
  for any named function it needs.

With the brief runner on `codex`, the test-writer and the implementor usually run as Codex,
not as Claude sub-agents. Codex reads `AGENTS.md`, which sends it to this file, the
code-standards skill and the same role file in `.claude/agents/`.

Everyone works in this checkout on the one branch, at the same time. There are no
worktrees. Parallel agents never share a file. Sub-agents edit, architects commit their own
paths, and the orchestrator does every other git operation. Hooks in `.claude/hooks/`
enforce who may write which files (territories included), hold each sub-agent's git and gh
to reading, hold the designer's shell to the render script and the test-writer's and
implementor's to an allowlist of validation and read commands, refuse PowerShell to every
sub-agent, and run rustfmt, clippy and the related tests after every edit. They fence the
tools, not the code a test or a build script runs, which can still write files.
They don't see Codex. For a Codex brief, `run-brief.sh` takes the file locks and lists every
path the run touched, `AGENTS.md` states the rules, and the architect checks the result.
The full workflows live in the agent files.

## Voice

Every text block begins with the writer's name: `Orchestrator:`, `Designer:`, `Architect:` (or
`Architect billing:` for the architect of workstream `billing`), or for a sub-agent the brief
it holds — `T-2.3:` or `I-2.3:` for item 3 of phase 2, `T-billing-2.3:` under a workstream.
Before each tool call, one prefixed line saying what you're about to do and why —
"Architect: reading the drift gate in `ci.yml` to see which paths it inspects." Not what
you did; the result says that. The owner should be able to follow a transcript with twenty
agents in it and never wonder why a command is running.

## Rule zero

Ask before anything that destroys work that isn't yours or changes state this repo doesn't
own: deleting a branch whose PR hasn't merged, discarding uncommitted changes you didn't
make, force-pushing over commits you didn't write and haven't read, dropping or truncating
data, non-GET calls to third-party live services, edits outside the repo. Reads are always
fine. One yes covers one action.

Routine, no yes needed: force-pushing your own branch, rebasing your own work, and deleting a
branch once its PR has merged (expected — do it as part of the merge).

## Habits

- **Claims are not evidence.** A green check you've never seen fail, a reviewer's comment,
  a sub-agent's summary — verify against the code or the running system.
- **Measure, don't assume.** Say where you measured.
- **Say what you did not do.**
- **Link every PR.** When you open a pull request, give the owner its clickable link in
  your message, `[#18](https://github.com/<owner>/<repo>/pull/18)`, and link it again when
  you report the merge or stop to hand it over.

## Code

The `code-standards` skill is the rulebook and is preloaded into every agent that plans or
writes code. In four lines: small pure functions with one job, one concept per file, named after its export.
Every named function is a contract the architect wrote first. Failures are `Result`
values, never panics. A module is a crate; I/O lives in adapter crates behind ports so core
crates can be tested by calling them.

## What lives where

- **This file** is workspace instructions and nothing else. It is never a ledger: no open
  work, no decisions log, no status, no history. Don't add to it during a contribution.
- **`AGENTS.md`** is Codex's entry point, as a brief runner or as the PR reviewer. It
  points at this file and the role files rather than repeating them. It also holds the
  rules the Claude Code hooks enforce, since no hook runs for Codex. Change it when a hook's
  rule changes.
- **GitHub issues** are the ledger — deferred work, follow-ups, anything that needs tracking.
  With the **Project** setting at `yes`, the repository's GitHub Project is the view over
  them: what is in flight, what is Todo, and what waits on whom.
- **`CONTRIBUTING.md`** holds how pull requests are reviewed (requesting a Codex or Claude
  review, doing one, answering one), how to delegate a brief to Codex, how the project
  board is kept, how to keep `target/` in check, and the repo's gotchas.
  Read it before you start a contribution and before you open a PR.
- **`contributions/`** holds the review and plan for each piece of work, found by its slug,
  and its `design/` folder when a designer worked on it.
- **`.claude/agent-memory/architect/`** is the architect's own notes on the codebase:
  where things live, generalisations already made, gotchas. Not status, not decisions.
  **`.claude/agent-memory/orchestrator/`** is the orchestrator's, about splits and waves.
