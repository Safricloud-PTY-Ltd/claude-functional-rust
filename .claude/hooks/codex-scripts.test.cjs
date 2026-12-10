// Tests for the scripts that start Codex and the reviewers: .claude/codex/run-brief.sh,
// .claude/codex/wait-briefs.sh and .claude/scripts/request-review.sh. Each test runs the
// script itself in a throwaway repository, with fake `codex`, `gh` and `claude` first on PATH,
// so no test reaches the real ones or spends anyone's allowance. The fakes record how they
// were called; the tests assert on that record.
// claude-functional-rust#22, #24, #39. Run: node --test .claude/hooks/codex-scripts.test.cjs
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { BASH } = require('./hook-test-kit.cjs');

const CLAUDE_DIR = path.join(__dirname, '..');
const SCRIPTS = ['codex/run-brief.sh', 'codex/wait-briefs.sh', 'scripts/request-review.sh', 'hooks/territory.cjs'];

const FAKE_CODEX = `#!/usr/bin/env bash
printf 'codex %s\\n' "$*" >> "$STUB_LOG"
cat > /dev/null
out=""; prev=""
for a in "$@"; do [[ "$prev" == -o ]] && out="$a"; prev="$a"; done
echo "session id: 01234567-89ab-cdef-0123-456789abcdef"
[[ -n "\${STUB_CODEX_TOUCH:-}" ]] && printf 'changed\\n' >> "$STUB_CODEX_TOUCH"
[[ -n "$out" ]] && printf 'Status: DONE\\n' > "$out"
[[ -n "\${STUB_CODEX_SAYS:-}" ]] && echo "$STUB_CODEX_SAYS"
[[ -n "\${STUB_REVIEW_COUNT:-}" ]] && echo 1 > "$STUB_REVIEW_COUNT"
exit "\${STUB_CODEX_EXIT:-0}"
`;
const FAKE_GH = `#!/usr/bin/env bash
printf 'gh %s\\n' "$*" >> "$STUB_LOG"
case "$*" in
  "auth token") echo fake-token ;;
  *headRefOid*) git rev-parse HEAD ;;
  *reviews,comments*) cat "$STUB_REVIEW_COUNT" 2>/dev/null || echo 0 ;;
esac
`;
const FAKE_CLAUDE = `#!/usr/bin/env bash
printf 'claude %s\\n' "$*" >> "$STUB_LOG"
cat > /dev/null
[[ -n "\${STUB_REVIEW_COUNT:-}" ]] && echo 1 > "$STUB_REVIEW_COUNT"
exit 0
`;

const STUB = '// @stub 1.1\n';

// A throwaway repository with the scripts installed and one crate, a folder of fakes, and a
// folder for briefs outside the repository, as an architect's scratch folder is.
function project(t) {
  const dirs = ['codex-scripts-repo-', 'codex-scripts-bin-', 'codex-scripts-briefs-'].map((p) => fs.mkdtempSync(path.join(os.tmpdir(), p)));
  t.after(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));
  const [root, bin, briefs] = dirs;
  const write = (rel, body) => {
    const file = path.join(root, ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
  };
  SCRIPTS.forEach((rel) => write(`.claude/${rel}`, fs.readFileSync(path.join(CLAUDE_DIR, ...rel.split('/')))));
  write('.gitignore', 'target/\n.claude/locks/\n');
  write('Cargo.toml', '[workspace]\nmembers = ["crates/*"]\n');
  write('crates/orders/Cargo.toml', '[package]\nname = "orders"\n');
  write('crates/orders/src/lib.rs', `//! orders\n${STUB}`);
  write('crates/orders/src/pricing/mod.rs', STUB);
  write('crates/orders/src/types.rs', STUB);
  write('crates/orders/src/line_total.rs', `${STUB}pub fn line_total() {}\n`);
  write('crates/orders/src/done.rs', 'pub fn done() {}\n');
  write('crates/orders/src/line_total_tests.rs', '');
  write('crates/bare/src/main.rs', '');
  const git = (...args) => {
    const r = spawnSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.invalid', ...args], { cwd: root, encoding: 'utf8' });
    assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
    return r.stdout.trim();
  };
  git('init', '-q'); git('add', '-A'); git('commit', '-q', '-m', 'start');
  Object.entries({ codex: FAKE_CODEX, gh: FAKE_GH, claude: FAKE_CLAUDE }).forEach(([name, body]) => fs.writeFileSync(path.join(bin, name), body, { mode: 0o755 }));
  const log = path.join(bin, 'calls.log');
  // The session's own CODEX_* and CLAUDE_REVIEW_* settings must not leak into a test.
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CODEX_|CLAUDE_REVIEW_|STUB_)/.test(k)));
  const key = Object.keys(clean).find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  const base = { ...clean, [key]: `${bin}${path.delimiter}${clean[key] ?? ''}`, STUB_LOG: log.split(path.sep).join('/'), STUB_REVIEW_COUNT: path.join(bin, 'reviews').split(path.sep).join('/') };
  const run = (script, args, env = {}, cwd = root) => spawnSync(BASH, [path.join(root, '.claude', ...script.split('/')), ...args], { cwd, env: { ...base, ...env }, encoding: 'utf8' });
  const brief = (id, writeLine) => {
    const file = path.join(briefs, `${id}.brief`);
    fs.writeFileSync(file, `Write: ${writeLine}\nDo the work.\n`);
    return file;
  };
  const calls = () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : []);
  return { root, bin, briefs, run, brief, calls, write, git, base };
}

const MODELS = { CODEX_ALLOWED_MODELS: 'model-a, model-b', CODEX_TEST_WRITER_MODEL: 'model-a', CODEX_IMPLEMENTOR_MODEL: 'model-b', CODEX_REVIEW_MODEL: 'model-a' };
const T_WRITE = 'crates/orders/src/line_total_tests.rs';
const I_WRITE = 'crates/orders/src/line_total.rs';

test('the fakes are the codex, gh and claude the scripts will find', (t) => {
  const p = project(t);
  const r = spawnSync(BASH, ['-c', 'command -v codex gh claude'], { env: p.base, encoding: 'utf8' });
  const found = r.stdout.trim().split('\n');
  assert.equal(found.length, 3, r.stdout + r.stderr);
  const bin = spawnSync(BASH, ['-c', 'cd "$1" && pwd', 'x', p.bin], { env: p.base, encoding: 'utf8' }).stdout.trim();
  found.forEach((f) => assert.ok(f.startsWith(`${bin}/`), `${f} is not a fake in ${bin}`));
});

test('neither script names a Codex model of its own', () => {
  for (const rel of ['codex/run-brief.sh', 'scripts/request-review.sh']) {
    const text = fs.readFileSync(path.join(CLAUDE_DIR, ...rel.split('/')), 'utf8');
    assert.doesNotMatch(text, /gpt-[0-9]/i, rel);
  }
});

test('run-brief.sh stops before Codex when the model settings are missing or wrong', (t) => {
  const p = project(t);
  const b = p.brief('T-orders-1.1', T_WRITE);
  const cases = [
    [{ CODEX_ALLOWED_MODELS: 'model-a' }, /CODEX_TEST_WRITER_MODEL is not set.*\.claude\/settings\.json/],
    [{ CODEX_TEST_WRITER_MODEL: 'model-a' }, /CODEX_ALLOWED_MODELS is not set.*\.claude\/settings\.json/],
    [{ CODEX_TEST_WRITER_MODEL: 'model-a', CODEX_ALLOWED_MODELS: '  ' }, /CODEX_ALLOWED_MODELS is not set/],
    [{ CODEX_TEST_WRITER_MODEL: 'model-z', CODEX_ALLOWED_MODELS: 'model-a,model-b' }, /model model-z \(CODEX_TEST_WRITER_MODEL\) isn't allowed/],
    // The implementor's model is no use to a test-writer's brief.
    [{ CODEX_IMPLEMENTOR_MODEL: 'model-a', CODEX_ALLOWED_MODELS: 'model-a' }, /CODEX_TEST_WRITER_MODEL is not set/],
    [{ ...MODELS, CODEX_TEST_WRITER_SPEED: 'warp' }, /CODEX_TEST_WRITER_SPEED is 'warp'/],
  ];
  for (const [env, pattern] of cases) {
    const r = p.run('codex/run-brief.sh', [b], env);
    assert.equal(r.status, 64, `${JSON.stringify(env)}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, pattern);
    assert.equal(fs.readFileSync(path.join(p.briefs, 'T-orders-1.1.exit'), 'utf8').trim(), '64');
  }
  assert.deepEqual(p.calls(), [], 'codex was started');
});

test('each role\'s brief reaches Codex on that role\'s own model, with the multi-agent flag', (t) => {
  const p = project(t);
  const tw = p.run('codex/run-brief.sh', [p.brief('T-orders-1.1', T_WRITE)], { ...MODELS, CODEX_TEST_WRITER_SPEED: 'fast' });
  assert.equal(tw.status, 0, tw.stdout + tw.stderr);
  assert.match(tw.stdout, /T-orders-1\.1: codex exited 0 \(test-writer, model-a, medium, fast\)/);
  const im = p.run('codex/run-brief.sh', [p.brief('I-orders-1.1', I_WRITE), 'high'], MODELS);
  assert.equal(im.status, 0, im.stdout + im.stderr);
  assert.match(im.stdout, /I-orders-1\.1: codex exited 0 \(implementor, model-b, high, base\)/);
  const [first, second] = p.calls();
  assert.match(first, /^codex exec -m model-a -c model_reasoning_effort=medium -c service_tier=priority -s workspace-write -c features\.multi_agent_v2=true /);
  assert.match(second, /^codex exec -m model-b -c model_reasoning_effort=high -s workspace-write -c features\.multi_agent_v2=true /);
  // The locks guard-writes.sh uses, under the run's own name.
  assert.equal(fs.readFileSync(path.join(p.root, '.claude', 'locks', 'crates__orders__src__line_total.rs'), 'utf8'), 'codex-I-orders-1.1');
});

test('a resumed session stays on the role\'s model and carries the flag', (t) => {
  const p = project(t);
  const b = p.brief('I-orders-1.1', I_WRITE);
  assert.equal(p.run('codex/run-brief.sh', [b], MODELS).status, 0);
  // The first run's edit removed the marker; the brief still holds the file's lock.
  p.write(I_WRITE, 'pub fn line_total() {}\n');
  const answer = path.join(p.briefs, 'answer.txt');
  fs.writeFileSync(answer, 'Use round_minor.\n');
  const r = p.run('codex/run-brief.sh', ['--resume', b, answer], MODELS);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(p.calls()[1], /^codex exec resume -m model-b -c model_reasoning_effort=medium -c features\.multi_agent_v2=true .* 01234567-89ab-cdef-0123-456789abcdef -$/);
});

// No hook sees Codex, so the role's write rule is applied to the brief's Write: line.
test('a Write: line that names a file the role may not write stops the run before Codex', (t) => {
  const p = project(t);
  const cases = [
    ['I-orders-2.1', 'crates/orders/src/lib.rs', /never edits a lib\.rs or a mod\.rs/],
    ['I-orders-2.2', 'crates/orders/src/pricing/mod.rs', /never edits a lib\.rs or a mod\.rs/],
    ['I-orders-2.3', 'crates/orders/src/done.rs', /has no @stub marker/],
    ['I-orders-2.4', 'crates/orders/src/brand_new.rs', /does not create files/],
    ['I-orders-2.5', 'crates/orders/src/line_total_tests.rs', /does not edit tests/],
    ['I-orders-2.6', 'crates/orders/tests/api.rs', /does not edit tests/],
    ['I-orders-2.7', 'crates/orders/Cargo.toml', /writes only \.rs files under a crate's src\/ or tests\//],
    ['I-orders-2.8', `${I_WRITE}, crates/orders/src/lib.rs`, /Write: path crates\/orders\/src\/lib\.rs/],
    ['T-orders-2.1', 'crates/orders/src/line_total.rs', /writes only <name>_tests\.rs and <crate>\/tests\/\*\.rs/],
    ['T-orders-2.2', 'crates/orders/src/missing_tests.rs', /no contract at crates\/orders\/src\/missing\.rs/],
    ['T-orders-2.3', 'crates/orders/src/missing_slow_tests.rs', /no contract at crates\/orders\/src\/missing\.rs/],
    ['T-orders-2.4', 'crates/bare/tests/api.rs', /no src\/lib\.rs in crates\/bare/],
    ['T-orders-2.5', 'crates/orders/tests/fixtures/sample.rs', /not files below it/],
    ['T-orders-2.6', 'docs/notes.md', /writes only \.rs files/],
  ];
  for (const [id, line, pattern] of cases) {
    const r = p.run('codex/run-brief.sh', [p.brief(id, line)], MODELS);
    assert.equal(r.status, 64, `${id}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, pattern, id);
    assert.match(r.stderr, /Nothing ran/, id);
  }
  assert.deepEqual(p.calls(), [], 'codex was started');
  assert.equal(fs.existsSync(path.join(p.root, '.claude', 'locks')) && fs.readdirSync(path.join(p.root, '.claude', 'locks')).length > 0, false, 'a lock was taken');
});

test('a Write: line the role may write runs: a stubbed types.rs, tests beside a contract, slow tests, and none', (t) => {
  const p = project(t);
  for (const [id, line] of [
    ['I-orders-3.1', 'crates/orders/src/types.rs'],
    ['T-orders-3.1', 'crates/orders/src/line_total_tests.rs, crates/orders/tests/api.rs'],
    ['T-orders-3.2', 'crates/orders/src/line_total_slow_tests.rs'],
    ['T-orders-3.3', 'none'],
  ]) {
    const r = p.run('codex/run-brief.sh', [p.brief(id, line)], MODELS);
    assert.equal(r.status, 0, `${id}: ${r.stdout}${r.stderr}`);
  }
});

test('a path the run changed that is not on Write: is a stray, and the run exits 4', (t) => {
  const p = project(t);
  const r = p.run('codex/run-brief.sh', [p.brief('I-orders-1.1', I_WRITE)], { ...MODELS, STUB_CODEX_TOUCH: 'crates/orders/src/done.rs' });
  assert.equal(r.status, 4, r.stdout + r.stderr);
  assert.match(r.stdout, /touched \(1\):\n {2}crates\/orders\/src\/done\.rs/);
  assert.match(r.stdout, /STRAY, not on Write: \(1\)/);
});

test('when Codex fails, the summary carries its last lines and the run exits 70', (t) => {
  const p = project(t);
  const r = p.run('codex/run-brief.sh', [p.brief('T-orders-1.1', T_WRITE)], { ...MODELS, STUB_CODEX_EXIT: '1', STUB_CODEX_SAYS: 'ERROR: usage limit reached' });
  assert.equal(r.status, 70, r.stdout + r.stderr);
  assert.match(r.stdout, /codex exited 1 \(test-writer, model-a, medium, base\)/);
  assert.match(r.stdout, /codex's last lines[^\n]*\n(.*\n)*? {2}ERROR: usage limit reached/);
});

// claude-functional-rust#22. A behaviour test of the default would wait 160 seconds.
test('wait-briefs.sh waits 160 seconds by default, under the 180 a foreground call is given', () => {
  const text = fs.readFileSync(path.join(CLAUDE_DIR, 'codex', 'wait-briefs.sh'), 'utf8');
  assert.match(text, /^timeout=160$/m);
  assert.doesNotMatch(text, /540/);
});

test('wait-briefs.sh reports a finished run, and takes a dead run\'s audit late', (t) => {
  const p = project(t);
  const done = p.brief('T-orders-1.1', T_WRITE);
  assert.equal(p.run('codex/run-brief.sh', [done], MODELS).status, 0);
  const finished = p.run('codex/wait-briefs.sh', [done]);
  assert.equal(finished.status, 0, finished.stdout + finished.stderr);
  assert.match(finished.stdout, /T-orders-1\.1: finished, exit 0/);

  // A run that was killed after its snapshot: a pid nothing answers to, no .exit, and a tree
  // that has changed since.
  const dead = p.brief('I-orders-1.1', I_WRITE);
  const base = dead.replace(/\.brief$/, '');
  fs.writeFileSync(`${base}.pid`, '999999\n');
  fs.writeFileSync(`${base}.before`, '');
  fs.writeFileSync(`${base}.allowed`, `${I_WRITE}\n`);
  p.write(I_WRITE, 'pub fn line_total() { 1 }\n');
  p.write('crates/orders/src/done.rs', 'pub fn done() { 2 }\n');
  const r = p.run('codex/wait-briefs.sh', [done, dead], { CODEX_WAIT_GRACE: '0' });
  assert.equal(r.status, 4, r.stdout + r.stderr);
  assert.match(r.stdout, /I-orders-1\.1: DIED with no \.exit/);
  assert.match(r.stdout, /touched \(2\):\n {2}crates\/orders\/src\/done\.rs\n {2}crates\/orders\/src\/line_total\.rs/);
  assert.match(r.stdout, /STRAY, not on Write: \(1\)[^]*crates\/orders\/src\/done\.rs/);
  assert.equal(fs.existsSync(`${base}.exit`), false, 'the audit wrote an .exit for a run that never finished');

  // A run that died before its snapshot changed nothing, and the audit says so.
  const early = p.brief('I-orders-1.2', I_WRITE);
  fs.writeFileSync(early.replace(/\.brief$/, '.pid'), '999999\n');
  const e = p.run('codex/wait-briefs.sh', [early], { CODEX_WAIT_GRACE: '0' });
  assert.equal(e.status, 4);
  assert.match(e.stderr, /has no \.before snapshot, so the run never started Codex/);
});

test('request-review.sh stops before any gh call when the Codex model settings are missing or wrong', (t) => {
  const p = project(t);
  const cases = [
    [{ CODEX_ALLOWED_MODELS: 'model-a' }, /CODEX_REVIEW_MODEL is not set.*\.claude\/settings\.json/],
    [{ CODEX_REVIEW_MODEL: 'model-a' }, /CODEX_ALLOWED_MODELS is not set/],
    [{ CODEX_REVIEW_MODEL: 'model-z', CODEX_ALLOWED_MODELS: 'model-a' }, /codex model model-z \(CODEX_REVIEW_MODEL\) isn't allowed/],
    [{ ...MODELS, CODEX_REVIEW_SPEED: 'warp' }, /CODEX_REVIEW_SPEED is 'warp'/],
  ];
  for (const [env, pattern] of cases) {
    const r = p.run('scripts/request-review.sh', ['3', 'codex'], env);
    assert.equal(r.status, 64, `${JSON.stringify(env)}: ${r.stdout}${r.stderr}`);
    assert.match(r.stderr, pattern);
  }
  assert.deepEqual(p.calls(), [], 'gh or codex was started');
});

test('a Codex review reaches Codex on CODEX_REVIEW_MODEL with the flag, run from another directory', (t) => {
  const p = project(t);
  const r = p.run('scripts/request-review.sh', ['3', 'codex'], { ...MODELS, CODEX_REVIEW_EFFORT: 'ultra' }, os.tmpdir());
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /codex review 1\/9 posted on PR #3/);
  const codex = p.calls().find((l) => l.startsWith('codex '));
  assert.match(codex, /^codex exec -m model-a -c model_reasoning_effort=ultra -c features\.multi_agent_v2=true -s workspace-write /);
  // The count, the head and the token were read from the script's own project.
  assert.ok(p.calls().some((l) => l === 'gh auth token'));
});

test('a Claude review needs no Codex settings and defaults to Claude Code\'s own opus alias', (t) => {
  const p = project(t);
  const r = p.run('scripts/request-review.sh', ['3', 'claude']);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const claude = p.calls().find((l) => l.startsWith('claude '));
  assert.match(claude, /^claude -p --model opus --effort high /);
  assert.equal(p.calls().some((l) => l.startsWith('codex ')), false);
});
