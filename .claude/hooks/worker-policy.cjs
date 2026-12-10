#!/usr/bin/env node
// The test-writer's and the implementor's shell fence. git-policy.cjs calls workerRefusal for
// every Bash command either runs, before its git and gh rules, which still apply. They write
// files with Write and Edit, which the write guard fences; their shell is for the validation
// their brief names and for reading, so every word is matched against an allowlist:
//
//   cargo nextest run|list   -p <crate> [--profile <name>] [--test <name>] [--lib] [filters]
//                            [--no-tests=pass|warn|fail] [--no-capture] [--no-fail-fast] ...
//   cargo test               -p <crate> [--doc] [--lib] [--test <name>] [filters] [-- libtest flags]
//   cargo clippy             -p <crate> [--all-targets] [--no-deps] [--message-format <fmt>]
//                            [-- -D warnings]
//   cargo check|build        -p <crate> [--all-targets] [--tests] [--lib]
//   cargo fmt --check        [-p <crate>] [--all]
//   cargo tree, cargo metadata, cargo|rustc|rustfmt --version
//   rustfmt [--check] --edition <year> <.rs files inside the project>
//   git and gh (judged by git-policy's read-only rules); cat ls grep head tail wc pwd echo true
//   cd <a folder inside the project>, only first and followed only by && (or nothing)
//
// joined by && || ; | or a newline, with 2>&1-style descriptor copies and redirections to
// /dev/null, and nothing else: no &, no ( ), no redirection to a file, no word bash would
// expand. `timeout <n>` may stand in front of cargo or rustfmt, and so may RUST_BACKTRACE=
// and PROPTEST_CASES=. A test or build command names its crate with -p, unless a cd came
// first: the role files forbid workspace-wide runs. Allowlists, not lists of bad flags: each
// tool parses its options its own way, so a list of bad spellings always misses one. Left out
// on purpose: --target-dir and CARGO_TARGET_DIR (sub-agents build in the shared target/),
// --manifest-path, --config, --release, clippy's --fix, cargo fmt without --check, cargo
// clean, run, install, add, update and xtask.
//
// The limit: cargo runs build scripts, proc macros and the tests themselves, which can write
// any file. This stops a casual `sed -i`, `tee` or `>`, not a test written to write files.
// rustfmt without --check rewrites the file it is given, and the test module its #[path]
// line names: implementor.md allows it on the implementor's own file.
'use strict';
const path = require('node:path');
const { fromShell, repoRelative } = require('./territory.cjs');

const READERS = new Set(['cat', 'ls', 'grep', 'head', 'tail', 'wc', 'pwd', 'echo', 'true']);
const JOINS = new Set(['&&', '||', ';', '|']);
const SHAPE = 'A test-writer or implementor runs the validation its brief names and reads: `cargo nextest run -p <crate> ...`, `cargo test -p <crate> ...`, `cargo clippy -p <crate> --all-targets --no-deps -- -D warnings`, `cargo check|build -p <crate>`, `cargo fmt --check`, `rustfmt [--check] --edition 2024 <file>`, read-only git and gh, cat, ls, grep, head, tail, wc, echo, and cd inside the project, joined by && ; || or | (2>&1 and >/dev/null are fine). Files change through Write and Edit, never the shell. If your brief names a command this refuses, report it; don\'t work around it.';

// The refusal, with the reason it gives.
const workerFence = (reason) => `${reason}. ${SHAPE}`;

const NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]*(@[0-9][0-9A-Za-z.+-]*)?$/;
const WORD = /^[A-Za-z0-9_][A-Za-z0-9_.:-]*$/;
const one = (...values) => (v) => values.includes(v);
const matches = (re) => (v) => re.test(v);

// Options every cargo subcommand here may carry: name -> null (no value) or a test of its value.
const COMMON = {
  '-p': matches(NAME), '--package': matches(NAME), '-q': null, '--quiet': null, '-v': null, '--verbose': null,
  '--locked': null, '--offline': null, '--frozen': null, '--color': one('auto', 'always', 'never'),
  '-F': matches(/^[A-Za-z0-9_,/ -]+$/), '--features': matches(/^[A-Za-z0-9_,/ -]+$/), '--all-features': null, '--no-default-features': null,
  '-j': matches(/^\d+$/), '--jobs': matches(/^\d+$/),
};
const TARGETS = { '--all-targets': null, '--tests': null, '--lib': null, '--bins': null, '--examples': null, '--benches': null, '--test': matches(WORD), '--bin': matches(WORD), '--example': matches(WORD) };
const MESSAGE = { '--message-format': one('human', 'short', 'json', 'json-diagnostic-short', 'json-diagnostic-rendered-ansi', 'json-render-diagnostics') };
// What a test binary (libtest) takes after `--`. --logfile writes a file, so it isn't here.
const LIBTEST = {
  '--nocapture': null, '--no-capture': null, '--exact': null, '--show-output': null, '--ignored': null, '--include-ignored': null,
  '--list': null, '-q': null, '--quiet': null, '--test-threads': matches(/^\d+$/), '--skip': matches(/^[^-].*$/),
  '--color': one('auto', 'always', 'never'), '--format': one('pretty', 'terse'),
};
const LEVEL = one('none', 'fail', 'retry', 'slow', 'leak', 'pass', 'skip', 'all');
const OUTPUT = one('immediate', 'immediate-final', 'final', 'never');

// Each cargo subcommand: its options, whether it takes test-name filters, whether it must
// name a crate, and what may follow `--`.
const CARGO = {
  'nextest run': {
    options: {
      ...COMMON, ...TARGETS, '--profile': matches(WORD), '-P': matches(WORD), '--no-tests': one('pass', 'warn', 'fail'), '--no-capture': null, '--nocapture': null,
      '--no-fail-fast': null, '--fail-fast': null, '--test-threads': matches(/^(\d+|num-cpus)$/), '-E': matches(/^[^-]/), '--filterset': matches(/^[^-]/),
      '--ignore-default-filter': null, '--run-ignored': one('default', 'only', 'all'), '--retries': matches(/^\d+$/),
      '--status-level': LEVEL, '--final-status-level': LEVEL, '--failure-output': OUTPUT, '--success-output': OUTPUT,
      '--hide-progress-bar': null, '--no-run': null,
    },
    filters: true, scoped: true, after: LIBTEST,
  },
  'nextest list': { options: { ...COMMON, ...TARGETS, '--profile': matches(WORD), '-E': matches(/^[^-]/), '--ignore-default-filter': null, '--message-format': one('human', 'json', 'json-pretty') }, filters: true, scoped: true },
  test: { options: { ...COMMON, ...TARGETS, '--doc': null, '--no-run': null, '--no-fail-fast': null }, filters: true, scoped: true, after: LIBTEST },
  clippy: { options: { ...COMMON, ...TARGETS, ...MESSAGE, '--no-deps': null }, scoped: true, after: 'lints' },
  check: { options: { ...COMMON, ...TARGETS, ...MESSAGE }, scoped: true },
  build: { options: { ...COMMON, ...TARGETS, ...MESSAGE }, scoped: true },
  fmt: { options: { '-p': matches(NAME), '--package': matches(NAME), '--all': null, '--check': null, '-q': null, '--quiet': null, '-v': null, '--verbose': null }, needs: '--check' },
  tree: { options: { ...COMMON, '-i': matches(NAME), '--invert': matches(NAME), '-e': matches(/^[a-z,-]+$/), '--edges': matches(/^[a-z,-]+$/), '--depth': matches(/^\d+$/), '-d': null, '--duplicates': null, '--workspace': null } },
  metadata: { options: { '--format-version': one('1'), '--no-deps': null, '--locked': null, '--offline': null, '--frozen': null, '-q': null } },
};
const RUSTFMT = { '--check': null, '-l': null, '--files-with-diff': null, '-q': null, '--quiet': null, '-v': null, '--verbose': null,
  '--edition': one('2015', '2018', '2021', '2024'), '--style-edition': one('2015', '2018', '2021', '2024'), '--color': one('auto', 'always', 'never') };
// Variables that may stand in front of cargo: neither can name a program or a path.
const ENV = { RUST_BACKTRACE: one('0', '1', 'full'), PROPTEST_CASES: matches(/^\d+$/) };

// Reads `words` against an option table. Returns { seen, positionals, rest } or { problem }.
// `rest` is what follows a standalone `--`, or null when there is none.
function readOptions(words, options, shown) {
  const seen = new Set();
  const positionals = [];
  for (let k = 0; k < words.length; k += 1) {
    const w = words[k];
    if (w === '--') return { seen, positionals, rest: words.slice(k + 1) };
    if (!w.startsWith('-') || w === '-') { positionals.push(w); continue; }
    const eq = w.startsWith('--') ? w.indexOf('=') : -1;
    const name = eq < 0 ? w : w.slice(0, eq);
    if (!Object.hasOwn(options, name)) return { problem: `\`${shown} ${w}\`: \`${name}\` is not on the list of options for it, each spelled out on its own` };
    const test = options[name];
    seen.add(name);
    if (test === null) {
      if (eq >= 0) return { problem: `\`${shown} ${w}\`: \`${name}\` takes no value` };
      continue;
    }
    const value = eq >= 0 ? w.slice(eq + 1) : words[k + 1];
    if (value === undefined) return { problem: `\`${shown} ${name}\` needs a value` };
    if (!test(value)) return { problem: `\`${shown} ${name} ${value}\`: that value is not one the fence knows for \`${name}\`` };
    if (eq < 0) k += 1;
  }
  return { seen, positionals, rest: null };
}

function lintsProblem(rest) {
  for (let k = 0; k < rest.length; k += 1) {
    if (/^-[ADWF]$/.test(rest[k]) && /^[a-z_:]+$/.test(rest[k + 1] ?? '')) { k += 1; continue; }
    if (/^-[ADWF][a-z_:]+$/.test(rest[k])) continue;
    return `\`cargo clippy -- ${rest[k]}\`: after \`--\` clippy takes lint levels only (\`-D warnings\`, \`-W clippy::pedantic\`)`;
  }
  return null;
}

// Why `cargo <words>` is refused, or null. `scopedByCd` is true when a `cd` came first.
function cargoProblem(words, scopedByCd) {
  if (words.length === 0) return '`cargo` with no subcommand is not on the list';
  if (words.length === 1 && ['--version', '-V'].includes(words[0])) return null;
  const two = `${words[0]} ${words[1]}`;
  if (two === 'nextest --version' && words.length === 2) return null;
  const key = Object.hasOwn(CARGO, two) ? two : words[0];
  if (!Object.hasOwn(CARGO, key)) return `\`cargo ${words[0] === 'nextest' ? words.slice(0, 2).join(' ') : words[0]}\` is not on the list`;
  const spec = CARGO[key];
  const shown = `cargo ${key}`;
  const read = readOptions(words.slice(key.split(' ').length), spec.options, shown);
  if (read.problem) return read.problem;
  if (read.positionals.length && !spec.filters) return `\`${shown} ${read.positionals[0]}\`: \`${shown}\` takes options only`;
  if (spec.needs && !read.seen.has(spec.needs)) return `\`${shown}\` without \`${spec.needs}\` rewrites files; add \`${spec.needs}\`, and format your own file with \`rustfmt --edition 2024 <file>\``;
  if (spec.scoped && !scopedByCd && !read.seen.has('-p') && !read.seen.has('--package')) return `\`${shown}\` without \`-p <crate>\` runs over the whole workspace, siblings' half-written crates included; name your crate`;
  if (read.rest === null) return null;
  if (!spec.after) return `\`${shown}\` takes nothing after \`--\``;
  if (spec.after === 'lints') return lintsProblem(read.rest);
  const after = readOptions(read.rest, spec.after, `${shown} --`);
  if (after.problem) return after.problem;
  return after.rest === null ? null : `\`${shown}\`: a second \`--\``;
}

function rustfmtProblem(words, dir, root) {
  if (words.length === 1 && ['--version', '-V'].includes(words[0])) return null;
  const read = readOptions(words, RUSTFMT, 'rustfmt');
  if (read.problem) return read.problem;
  if (read.rest !== null) return '`rustfmt` takes nothing after `--`';
  if (read.positionals.length === 0) return '`rustfmt` needs a file: with none it formats what it reads on stdin';
  for (const p of read.positionals) {
    if (!p.endsWith('.rs')) return `\`rustfmt ${p}\`: rustfmt takes .rs files`;
    if (repoRelative(root, p, dir) === null) return `\`rustfmt ${p}\` is outside the project`;
  }
  return null;
}

// Why a test-writer or implementor may not run this command, or null when it may. `tokens` is
// git-policy's tokenize(command): words (with `expands`) and operators.
function workerRefusal(tokens, cwd, root) {
  const segments = [[]];
  const joins = [];
  for (let k = 0; k < tokens.length; k += 1) {
    const t = tokens[k];
    if (t.op === 'dup') continue;
    if (t.op === 'redirect') {
      const target = tokens[k + 1];
      if (!target || target.op || target.expands || target.word !== '/dev/null') return workerFence('a redirection to a file (only /dev/null may be a target)');
      k += 1; continue;
    }
    if (t.op) {
      if (!JOINS.has(t.op)) return workerFence(`the operator \`${t.op}\` (commands join with && || ; | or a newline)`);
      joins.push(t.op); segments.push([]); continue;
    }
    segments[segments.length - 1].push(t);
  }
  let dir = cwd;
  let scopedByCd = false;
  for (let s = 0; s < segments.length; s += 1) {
    const seg = segments[s];
    if (seg.length === 0) continue;
    const expanded = seg.find((t) => t.expands);
    if (expanded) return workerFence(`\`${expanded.word}\`: a word bash would rewrite ($, a glob, a brace list or a leading ~); write it out, or quote it`);
    const words = seg.map((t) => t.word);
    let k = 0;
    while (k < seg.length && !seg[k].quoted && /^[A-Za-z_][A-Za-z0-9_]*=/.test(words[k])) {
      const [name, value] = [words[k].slice(0, words[k].indexOf('=')), words[k].slice(words[k].indexOf('=') + 1)];
      if (!Object.hasOwn(ENV, name) || !ENV[name](value)) return workerFence(`\`${words[k]}\` in front of a command (only RUST_BACKTRACE= and PROPTEST_CASES= may be set there)`);
      k += 1;
    }
    const assigned = k > 0;
    if (k >= words.length) return workerFence(`\`${words.join(' ')}\`: a variable set with no command after it`);
    let head = words[k];
    let rest = words.slice(k + 1);
    if (head === 'timeout') {
      if (!/^\d+[smh]?$/.test(rest[0] ?? '') || !['cargo', 'rustfmt'].includes(rest[1])) return workerFence('`timeout` takes a number of seconds and then cargo or rustfmt');
      [head, rest] = [rest[1], rest.slice(2)];
    }
    if (assigned && head !== 'cargo') return workerFence(`a variable set in front of \`${head}\` (only in front of cargo)`);
    if (head === 'cd') {
      // bash stays where it was after a failed cd or one in a pipeline, so a cd counts only as
      // the first command, followed by && or nothing.
      if (s !== 0 || (joins[0] !== undefined && joins[0] !== '&&')) return workerFence('`cd` anywhere but first, or followed by anything but `&&`');
      if (rest.length !== 1 || rest[0].startsWith('-')) return workerFence('`cd` takes one folder, and not one that starts with `-`');
      const to = repoRelative(root, rest[0], cwd);
      if (to === null) return workerFence(`\`cd ${rest[0]}\` leaves the project`);
      dir = path.resolve(fromShell(cwd), fromShell(rest[0]));
      // At the project root cargo still sees the whole workspace, so only a folder below it
      // stands in for -p.
      scopedByCd = to !== '';
      continue;
    }
    if (READERS.has(head) || head === 'git' || head === 'gh') continue;
    let problem;
    if (head === 'cargo') problem = cargoProblem(rest, scopedByCd);
    else if (head === 'rustfmt') problem = rustfmtProblem(rest, dir, root);
    else if (head === 'rustc') problem = rest.length === 1 && ['--version', '-V', '-vV'].includes(rest[0]) ? null : '`rustc` is on the list only as `rustc --version`';
    else problem = `\`${head}\` is not on the list`;
    if (problem) return workerFence(problem);
  }
  return null;
}

module.exports = { workerRefusal, workerFence, cargoProblem, rustfmtProblem };
