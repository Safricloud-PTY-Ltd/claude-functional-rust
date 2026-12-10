// Tests for worker-policy.cjs, the test-writer's and implementor's shell fence, through
// git-policy.cjs as the hook runs it. The policy only decides; no command here is ever run.
// claude-functional-rust#38. Run: node --test .claude/hooks/worker-policy.test.cjs
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const POLICY = path.join(__dirname, 'git-policy.cjs');
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'worker-policy-test-'));
test.after(() => fs.rmSync(ROOT, { recursive: true, force: true }));
fs.mkdirSync(path.join(ROOT, 'crates', 'orders', 'src'), { recursive: true });

function ask(agentType, command, { tool = 'Bash', cwd = ROOT } = {}) {
  return spawnSync(process.execPath, [POLICY], {
    input: JSON.stringify({ session_id: 's', hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command }, cwd, agent_id: `a-${agentType}`, agent_type: agentType }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: ROOT },
    encoding: 'utf8',
  });
}
const allowed = (r, what) => assert.equal(r.status, 0, `${what} was refused: ${r.stderr}`);
function refused(r, pattern, what) {
  assert.equal(r.status, 2, `${what} was allowed`);
  assert.match(r.stderr, /^guard-git: /, what);
  assert.match(r.stderr, pattern, `${what}: ${r.stderr}`);
}
const WORKERS = ['test-writer', 'implementor'];

// Every command the role files, AGENTS.md, CONTRIBUTING.md and the architect's brief template
// name for these two roles, and the shapes agents put around them.
test('the validation commands a brief names are allowed', () => {
  const commands = [
    'cargo nextest run -p orders',
    'cargo nextest run -p orders line_total::tests::',
    'cargo nextest run -p orders --profile slow line_total::slow_tests::',
    'cargo nextest run -p orders --profile perf line_total::perf_tests::',
    'cargo nextest run -p orders --profile slow --test api_slow',
    'cargo nextest run -p orders --no-tests=pass line_total::tests::',
    'cargo nextest run -p orders --no-capture line_total::tests::rounds_half_up',
    "cargo nextest run -p orders -E 'test(line_total) & not test(slow)'",
    'cargo nextest run -p orders --test api',
    'cargo nextest run -p xtask --no-fail-fast',
    'cargo nextest run -p orders line_total::tests:: -- --exact',
    'cargo nextest list -p orders',
    'cargo nextest --version',
    'cargo test -p orders',
    'cargo test -p orders --doc',
    'cargo test --doc -p orders',
    'cargo test -p orders --test api',
    'cargo test -p orders line_total::tests:: -- --nocapture --test-threads=1',
    'cargo test -p orders --lib -- --exact line_total::tests::zero --show-output',
    'cargo clippy -p orders --all-targets --no-deps -- -D warnings',
    'cargo clippy -p orders --all-targets -- -D warnings',
    'cargo clippy --quiet -p orders --all-targets --message-format=short -- -D warnings',
    'cargo clippy -p orders --all-targets --no-deps -- -Dwarnings -W clippy::pedantic',
    'cargo check -p orders --all-targets',
    'cargo check -p orders --tests',
    'cargo build -p orders',
    'cargo fmt --check',
    'cargo fmt --check -p orders',
    'cargo fmt --all --check',
    'cargo tree -p orders',
    'cargo metadata --format-version 1 --no-deps',
    'cargo --version',
    'rustc --version',
    'rustfmt --version',
    'rustfmt --check --edition 2024 crates/orders/src/line_total.rs',
    'rustfmt --edition 2024 crates/orders/src/line_total.rs',
    'rustfmt --check --edition 2024 -- crates/orders/src/line_total.rs'.replace(' -- ', ' '),
  ];
  for (const who of WORKERS) for (const command of commands) allowed(ask(who, command), `${who}: ${command}`);
});

test('the shapes agents put around a validation command are allowed', () => {
  for (const command of [
    'cargo nextest run -p orders 2>&1 | tail -40',
    'cargo nextest run -p orders line_total::tests:: 2>&1 | grep -E "PASS|FAIL" | head -20',
    'cargo clippy -p orders --all-targets --no-deps -- -D warnings 2>&1 | tail -n 30',
    'cargo test -p orders --doc 2>/dev/null | tail -5',
    'cargo check -p orders >/dev/null 2>&1; echo done',
    'cargo check -p orders &>/dev/null && echo ok || echo failed',
    'rustfmt --check --edition 2024 crates/orders/src/line_total.rs && cargo nextest run -p orders line_total::tests::',
    'cd crates/orders && cargo nextest run',
    'cd crates/orders && cargo test --doc && cargo clippy --all-targets --no-deps -- -D warnings',
    'cd crates/orders && rustfmt --check --edition 2024 src/line_total.rs',
    'RUST_BACKTRACE=1 cargo nextest run -p orders line_total::tests::',
    'PROPTEST_CASES=1000 RUST_BACKTRACE=full cargo test -p orders',
    'timeout 120 cargo nextest run -p orders line_total::tests::',
    'timeout 90s cargo test -p orders 2>&1 | tail -20',
    'cat crates/orders/src/line_total.rs | head -40',
    'ls -la crates/orders/src',
    'grep -rn "stub!" crates/orders/src',
    'wc -l crates/orders/src/line_total.rs; pwd',
    'echo done',
    'git status --short && git diff --stat',
    'git log --oneline -5\ncargo nextest run -p orders',
    'gh issue view 38',
  ]) for (const who of WORKERS) allowed(ask(who, command), `${who}: ${command}`);
});

test('a shell write, a program off the list, and an operator that hides one are refused', () => {
  const cases = [
    ['echo x > crates/orders/src/lib.rs', /redirection to a file/],
    ['cargo nextest run -p orders > out.txt', /redirection to a file/],
    ['cargo nextest run -p orders 2> errors.log', /redirection to a file/],
    ['cargo test -p orders >> log.txt', /redirection to a file/],
    ['cat a.rs >| b.rs', /redirection to a file/],
    ['echo x >&2out.txt', /redirection to a file/],
    ['echo x > /dev/null/../x', /redirection to a file/],
    ['sed -i s/a/b/ crates/orders/src/line_total.rs', /`sed` is not on the list/],
    ['sed -n 1,40p crates/orders/src/line_total.rs', /`sed` is not on the list/],
    ['cat x | tee crates/orders/src/line_total.rs', /`tee` is not on the list/],
    ['node -e "require(\'fs\').writeFileSync(\'x\', \'y\')"', /`node` is not on the list/],
    ['python -c "open(1)"', /`python` is not on the list/],
    ['rm -rf target', /`rm` is not on the list/],
    ['cp a.rs b.rs', /`cp` is not on the list/],
    ['bash -c "cargo test"', /`bash` is not on the list/],
    ['./cargo test -p orders', /is not on the list/],
    ['tar -x -C scratch', /`tar` is not on the list/],
    ['cargo test -p orders &', /the operator `&`/],
    ['(cargo test -p orders)', /the operator `\(`/],
    ['cargo test -p $CRATE', /a word bash would rewrite/],
    ['cat crates/*/src/lib.rs', /a word bash would rewrite/],
    ['echo `whoami`', /a command substitution/],
    ['echo $(whoami)', /a command substitution/],
    ["cat <<EOF\nx\nEOF", /a heredoc/],
  ];
  for (const who of WORKERS) for (const [command, pattern] of cases) refused(ask(who, command), pattern, `${who}: ${command}`);
});

test('cargo is held to the subcommands and options on the list', () => {
  const cases = [
    ['cargo fmt', /without `--check` rewrites files/],
    ['cargo fmt --all', /without `--check` rewrites files/],
    ['cargo fmt -p orders', /without `--check` rewrites files/],
    ['cargo clean', /`cargo clean` is not on the list/],
    ['cargo xtask check', /`cargo xtask` is not on the list/],
    ['cargo run -p xtask -- check', /`cargo run` is not on the list/],
    ['cargo install cargo-nextest', /`cargo install` is not on the list/],
    ['cargo add serde -p orders', /`cargo add` is not on the list/],
    ['cargo update', /`cargo update` is not on the list/],
    ['cargo nextest archive -p orders', /`cargo nextest archive` is not on the list/],
    ['cargo +nightly test -p orders', /is not on the list/],
    ['cargo', /no subcommand/],
    ['cargo clippy -p orders --fix', /`--fix` is not on the list of options/],
    ['cargo clippy -p orders --all-targets -- -D warnings --fix', /lint levels only/],
    ['cargo build -p orders --release', /`--release` is not on the list of options/],
    ['cargo test -p orders --target-dir /tmp/x', /`--target-dir` is not on the list of options/],
    ['cargo test -p orders --manifest-path ../other/Cargo.toml', /`--manifest-path` is not on the list of options/],
    ['cargo test -p orders --config build.rustc-wrapper=evil', /`--config` is not on the list of options/],
    ['cargo nextest run -p orders --config-file evil.toml', /`--config-file` is not on the list of options/],
    ['cargo nextest run -p orders --workspace', /`--workspace` is not on the list of options/],
    ['cargo test -p orders -- --logfile out.txt', /`--logfile` is not on the list of options/],
    ['cargo test -p ../other', /that value is not one the fence knows for `-p`/],
    ['cargo nextest run -p orders --no-tests=maybe', /that value is not one the fence knows/],
    ['cargo nextest run -p', /needs a value/],
    ['cargo check -p orders extra', /takes options only/],
    ['cargo metadata --manifest-path x', /is not on the list of options/],
    // Workspace-wide runs are the architect's and the orchestrator's.
    ['cargo nextest run', /without `-p <crate>` runs over the whole workspace/],
    ['cargo test', /without `-p <crate>` runs over the whole workspace/],
    ['cargo clippy --all-targets -- -D warnings', /without `-p <crate>` runs over the whole workspace/],
    ['cd . && cargo nextest run', /without `-p <crate>` runs over the whole workspace/],
    ['CARGO_TARGET_DIR=/tmp/x cargo test -p orders', /only RUST_BACKTRACE= and PROPTEST_CASES=/],
    ['RUSTFLAGS=-Clinker=evil cargo test -p orders', /only RUST_BACKTRACE= and PROPTEST_CASES=/],
    ['RUST_BACKTRACE=1 cat x', /only in front of cargo/],
    ['PROPTEST_CASES=many cargo test -p orders', /only RUST_BACKTRACE= and PROPTEST_CASES=/],
    ['timeout 5 rm -rf x', /`timeout` takes a number of seconds and then cargo or rustfmt/],
    ['timeout cargo test -p orders', /`timeout` takes a number of seconds/],
    ['rustc src/main.rs', /only as `rustc --version`/],
  ];
  for (const [command, pattern] of cases) refused(ask('implementor', command), pattern, command);
});

test('rustfmt takes .rs files inside the project, and only the options on the list', () => {
  const outside = path.join(os.tmpdir(), 'elsewhere.rs').split(path.sep).join('/');
  const cases = [
    ['rustfmt --edition 2024', /needs a file/],
    ['rustfmt --check --edition 2024 Cargo.toml', /takes \.rs files/],
    [`rustfmt --edition 2024 ${outside}`, /is outside the project/],
    ['rustfmt --edition 2024 ../elsewhere.rs', /is outside the project/],
    ['cd crates/orders && rustfmt --edition 2024 ../../../elsewhere.rs', /is outside the project/],
    ['rustfmt --emit files --edition 2024 crates/orders/src/a.rs', /`--emit` is not on the list of options/],
    ['rustfmt --config-path /tmp/x --edition 2024 crates/orders/src/a.rs', /`--config-path` is not on the list of options/],
    ['rustfmt --edition 2030 crates/orders/src/a.rs', /that value is not one the fence knows/],
  ];
  for (const [command, pattern] of cases) refused(ask('implementor', command), pattern, command);
});

test('cd counts only first, followed by &&, into a folder inside the project', () => {
  const cases = [
    ['cargo check -p orders && cd crates/orders', /`cd` anywhere but first/],
    ['cd crates/orders; cargo nextest run', /followed by anything but `&&`/],
    ['cd crates/orders | cat', /followed by anything but `&&`/],
    ['cd ..', /leaves the project/],
    ['cd crates/orders/../../.. && ls', /leaves the project/],
    ['cd - && ls', /not one that starts with `-`/],
    ['cd -P crates && ls', /takes one folder/],
    ['cd && ls', /takes one folder/],
  ];
  for (const [command, pattern] of cases) refused(ask('test-writer', command), pattern, command);
  allowed(ask('test-writer', 'cd crates/orders'), 'a bare cd');
  allowed(ask('test-writer', 'cd crates && ls && cat orders/Cargo.toml'), 'cd, then readers');
});

test('git and gh inside a worker command still answer to the git guard', () => {
  refused(ask('implementor', 'cargo check -p orders && git push'), /`git push` is not allowed here/, 'a push after a check');
  refused(ask('implementor', 'git diff --output=crates/orders/src/lib.rs'), /writes a file or runs a program/, '--output');
  refused(ask('test-writer', 'gh issue close 3'), /changes GitHub state/, 'a gh write');
  refused(ask('test-writer', 'cat .claude/scripts/request-review.sh && bash .claude/scripts/request-review.sh 3 codex'), /`bash` is not on the list/, 'the review script');
  allowed(ask('test-writer', 'cat .claude/scripts/request-review.sh'), 'reading the review script');
});

test('the fence is the two workers\' own: an architect, Explore and the main session keep their shell', () => {
  for (const command of ['sed -n 1,40p Cargo.toml', 'echo x > notes.txt', 'cargo xtask check', 'cargo fmt --all', 'node -e "1"', 'cargo test -p $CRATE']) {
    for (const who of ['architect', 'Explore', 'designer']) allowed(ask(who, command), `${who}: ${command}`);
  }
  const main = spawnSync(process.execPath, [POLICY], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'echo x > notes.txt' } }), encoding: 'utf8',
  });
  assert.equal(main.status, 0, main.stderr);
});

test('Monitor is not a worker\'s tool, and the refusal says what is', () => {
  for (const who of WORKERS) refused(ask(who, 'ls', { tool: 'Monitor' }), /Monitor is not the/, who);
  const r = ask('implementor', 'sed -i s/a/b/ x.rs');
  assert.match(r.stderr, /Files change through Write and Edit, never the shell/);
  assert.match(r.stderr, /If your brief names a command this refuses, report it/);
});
