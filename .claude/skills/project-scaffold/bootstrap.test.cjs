// Tests for bootstrap.cjs, which builds a project from this skill's assets, and for
// toolchain.json, the one list of tools such a project installs.
// claude-functional-rust#41. Run: node --test .claude/skills/project-scaffold/bootstrap.test.cjs
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const b = require('./bootstrap.cjs');

const SCRIPT = path.join(__dirname, 'bootstrap.cjs');
const ROOT = path.join(__dirname, '..', '..', '..');
const toolchain = JSON.parse(fs.readFileSync(b.TOOLCHAIN, 'utf8'));
const posix = process.platform !== 'win32';

// A fresh folder in the temp directory. GIT_CEILING_DIRECTORIES stops git's search at its
// parent, so a temp directory that happens to sit inside a repository can't change a result.
function scratch(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bootstrap-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const env = (dir) => ({ ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(fs.realpathSync(dir)) });
const bootstrap = (dir, ...args) => spawnSync(process.execPath, [SCRIPT, dir, '--no-install', ...args], { encoding: 'utf8', env: env(dir) });
const git = (dir, ...args) => spawnSync('git', args, { cwd: dir, encoding: 'utf8', env: env(dir) });
const everyFile = (dir) => b.listFiles(dir).filter((f) => !f.startsWith('.git/'));

test('a fresh directory gets every asset, the two dotfiles under their dotted names, and a repository', (t) => {
  const dir = scratch(t);
  const r = bootstrap(dir);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const assets = b.listFiles(b.ASSETS);
  assert.deepEqual(everyFile(dir).sort(), assets.map(b.destName).sort());
  for (const rel of assets) {
    assert.deepEqual(fs.readFileSync(path.join(dir, ...b.destName(rel).split('/'))), fs.readFileSync(path.join(b.ASSETS, ...rel.split('/'))), rel);
  }
  assert.ok(fs.existsSync(path.join(dir, '.gitignore')) && !fs.existsSync(path.join(dir, 'gitignore')));
  assert.equal(git(dir, 'rev-parse', '--is-inside-work-tree').stdout.trim(), 'true');
  assert.equal(git(dir, 'config', 'core.hooksPath').stdout.trim(), '.githooks');
  assert.match(r.stdout, /Skipped the installs\. Run: rustup install && cargo install --locked cargo-nextest/);
  if (posix) assert.equal(fs.statSync(path.join(dir, '.githooks', 'pre-push')).mode & 0o111, 0o111, 'pre-push is not executable');
});

test('an existing file stops the run before anything is written, and every clash is named', (t) => {
  const dir = scratch(t);
  fs.writeFileSync(path.join(dir, 'Cargo.toml'), 'mine\n');
  fs.mkdirSync(path.join(dir, '.github', 'workflows'), { recursive: true });
  fs.writeFileSync(path.join(dir, '.github', 'workflows', 'ci.yml'), 'mine too\n');
  const r = bootstrap(dir);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /nothing was written\. 2 problem\(s\)/);
  assert.match(r.stderr, /Cargo\.toml exists \(pass --overwrite/);
  assert.match(r.stderr, /\.github\/workflows\/ci\.yml exists/);
  assert.deepEqual(everyFile(dir).sort(), ['.github/workflows/ci.yml', 'Cargo.toml']);
  assert.equal(fs.readFileSync(path.join(dir, 'Cargo.toml'), 'utf8'), 'mine\n');
  assert.equal(fs.existsSync(path.join(dir, '.git')), false, 'a repository was made');
});

test('--overwrite replaces an existing file, and leaves a hard link to it elsewhere alone', (t) => {
  const dir = scratch(t);
  const backup = path.join(scratch(t), 'backup.toml');
  fs.writeFileSync(path.join(dir, 'Cargo.toml'), 'mine\n');
  fs.linkSync(path.join(dir, 'Cargo.toml'), backup);
  const r = bootstrap(dir, '--overwrite');
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'Cargo.toml')), fs.readFileSync(path.join(b.ASSETS, 'Cargo.toml')));
  assert.equal(fs.readFileSync(backup, 'utf8'), 'mine\n', 'the write went through the hard link');
  assert.deepEqual(everyFile(dir).filter((f) => f.endsWith('.tmp')), [], 'a temporary file was left');
});

test('a project\'s own .gitignore is kept, and gains the lines it lacked', (t) => {
  const dir = scratch(t);
  fs.writeFileSync(path.join(dir, '.gitignore'), 'node_modules/\ntarget/\n');
  const r = bootstrap(dir);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /added the scaffold's lines to your \.gitignore/);
  const text = fs.readFileSync(path.join(dir, '.gitignore'), 'utf8');
  assert.ok(text.startsWith('node_modules/\ntarget/\n'), text);
  const wanted = fs.readFileSync(path.join(b.ASSETS, 'gitignore'), 'utf8').split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#'));
  for (const line of wanted) assert.ok(text.split('\n').includes(line), `${line} is missing`);
  assert.equal(text.split('\n').filter((l) => l === 'target/').length, 1, 'a line it had was added again');
  // A second run changes nothing more.
  assert.equal(bootstrap(dir, '--overwrite').status, 0);
});

test('mergeLines adds only what is missing, and returns the text unchanged when nothing is', () => {
  assert.equal(b.mergeLines('a\nb\n', '# note\na\n\nb\n'), 'a\nb\n');
  assert.equal(b.mergeLines('a', '# note\nb\nc\n'), 'a\n\n# Added by the project scaffold.\nb\nc\n');
});

test('a file where a directory must go is refused before any write, with or without --overwrite', (t) => {
  for (const flag of [[], ['--overwrite']]) {
    const dir = scratch(t);
    fs.writeFileSync(path.join(dir, 'xtask'), 'a file\n');
    const r = bootstrap(dir, ...flag);
    assert.equal(r.status, 1, r.stdout + r.stderr);
    assert.match(r.stderr, /xtask exists and is not a directory/);
    assert.equal((r.stderr.match(/xtask exists/g) ?? []).length, 1, 'the same directory was reported for every file below it');
    assert.deepEqual(everyFile(dir), ['xtask']);
  }
});

test('a directory below a repository\'s top is refused: the hook and the git steps need the root', (t) => {
  const dir = scratch(t);
  assert.equal(git(dir, 'init', '-q').status, 0);
  const below = path.join(dir, 'services', 'api');
  fs.mkdirSync(below, { recursive: true });
  const r = spawnSync(process.execPath, [SCRIPT, below, '--no-install'], { encoding: 'utf8', env: env(dir) });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /is inside the repository at .*, not its top/);
  assert.deepEqual(b.listFiles(below), []);
  // At the top of an existing repository it goes ahead, and makes no second one.
  assert.equal(bootstrap(dir).status, 0);
});

test('the command line: one directory, two flags, and nothing else', () => {
  assert.equal(b.parseArgs(['x', '--overwrite']).overwrite, true);
  assert.equal(b.parseArgs([]).install, true);
  assert.equal(b.parseArgs(['--no-install']).install, false);
  assert.match(b.parseArgs(['--force']).problem, /unknown option --force/);
  assert.match(b.parseArgs(['a', 'b']).problem, /one directory/);
  const r = spawnSync(process.execPath, [SCRIPT, '--force'], { encoding: 'utf8' });
  assert.equal(r.status, 64);
});

test('the install step is rustup for the pinned toolchain, then cargo install --locked for the list', () => {
  assert.deepEqual(b.installSteps(toolchain), [['rustup', ['install']], ['cargo', ['install', '--locked', ...toolchain.cargo]]]);
});

// The list is written out in three more places. Each must name the same tools.
test('toolchain.json covers what CLAUDE.md, the procedure and the scaffold\'s CI install', () => {
  const installLine = (file) => {
    const m = /cargo install --locked ((?:cargo-[a-z-]+ ?)+)/.exec(fs.readFileSync(file, 'utf8'));
    assert.ok(m, `no cargo install line in ${file}`);
    return m[1].trim().split(/\s+/).sort();
  };
  const wanted = [...toolchain.cargo].sort();
  assert.deepEqual(installLine(path.join(ROOT, 'CLAUDE.md')), wanted, 'CLAUDE.md');
  assert.deepEqual(installLine(path.join(__dirname, 'SKILL.md')), wanted, 'SKILL.md');
  const ci = fs.readFileSync(path.join(b.ASSETS, '.github', 'workflows', 'ci.yml'), 'utf8');
  const inCi = [...ci.matchAll(/^\s+tool: (.+)$/gm)].flatMap((m) => m[1].split(',').map((s) => s.trim()));
  assert.ok(inCi.length > 0, 'no tool: line in the scaffold\'s ci.yml');
  assert.deepEqual([...new Set(inCi)].sort(), wanted, 'the scaffold\'s ci.yml');
});

// Every tool a step of the check starts must be on the list, or a fresh install can't pass it.
test('toolchain.json covers every cargo tool the check\'s steps start', () => {
  const steps = fs.readFileSync(path.join(b.ASSETS, 'xtask', 'src', 'core', 'check_steps.rs'), 'utf8');
  for (const [needle, tool] of [['"nextest"', 'cargo-nextest'], ['"deny"', 'cargo-deny'], ['"cargo-machete"', 'cargo-machete']]) {
    assert.ok(steps.includes(needle), `the check no longer names ${needle}; update this test`);
    assert.ok(toolchain.cargo.includes(tool), `${tool} is not in toolchain.json`);
  }
});
