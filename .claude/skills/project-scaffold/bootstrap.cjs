#!/usr/bin/env node
// Builds a project from this skill's assets: the "Procedure for a new repository" in SKILL.md,
// as one command, so the skill and CI install the same thing.
//
//   node .claude/skills/project-scaffold/bootstrap.cjs [directory] [--overwrite] [--no-install]
//
//   directory     where the workspace goes; the current directory by default. It must be the
//                 top of a git repository or outside one (then it is made one): the pre-push
//                 hook and the check's `git grep` steps both need the repository's root here.
//   --overwrite   replace files that already exist. Without it, one existing file stops the
//                 run before anything is written, and every clash is listed.
//   --no-install  copy and set up git only; skip `rustup install` and `cargo install`.
//
// What it does, in order:
//   1. checks everything before the first write: the directory, git, and every destination;
//   2. copies assets/ to the directory, `gitignore` and `gitattributes` under their dotted
//      names (npm strips a dotted .gitignore from every tarball, so they ship undotted). An
//      existing .gitignore or .gitattributes is kept, and the lines it lacks are added;
//   3. makes .githooks/pre-push executable (git skips a hook that isn't, with only a hint);
//   4. `git init` outside a repository, and `git config core.hooksPath .githooks`;
//   5. `rustup install` (the toolchain rust-toolchain.toml pins) and `cargo install --locked`
//      for the tools in toolchain.json.
//
// Then: commit, and run `cargo xtask check`. Exit 0 on success, 1 when it refuses or a step
// fails, 64 on a usage error. Plain node, no dependencies.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const ASSETS = path.join(__dirname, 'assets');
const TOOLCHAIN = path.join(__dirname, 'toolchain.json');
// Shipped undotted; installed dotted. Merged, not replaced, when the project has its own.
const DOTTED = { gitignore: '.gitignore', gitattributes: '.gitattributes' };
const EXECUTABLE = new Set(['.githooks/pre-push']);

/**
 * Reads the command line.
 * @param argv - the arguments after the script's name
 * @returns `{ target, overwrite, install }`, or `{ problem }` for an option it doesn't know or
 *   a second directory
 */
function parseArgs(argv) {
  const flags = argv.filter((a) => a.startsWith('-'));
  const unknown = flags.find((f) => !['--overwrite', '--no-install'].includes(f));
  if (unknown) return { problem: `unknown option ${unknown}` };
  const dirs = argv.filter((a) => !a.startsWith('-'));
  if (dirs.length > 1) return { problem: `one directory, not ${dirs.length}` };
  return { target: path.resolve(dirs[0] ?? '.'), overwrite: flags.includes('--overwrite'), install: !flags.includes('--no-install') };
}

/**
 * Every file under a directory, depth first.
 * @param dir - an absolute directory
 * @param prefix - the forward-slash path of `dir` below the root being listed; '' at the root
 * @returns forward-slash paths relative to the root, sorted within each directory
 */
function listFiles(dir, prefix = '') {
  return fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)).flatMap((entry) => {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name;
    return entry.isDirectory() ? listFiles(path.join(dir, entry.name), rel) : [rel];
  });
}

/** The name an asset is installed under: the two dotfiles gain their dot, the rest keep theirs. */
const destName = (rel) => (Object.hasOwn(DOTTED, rel) ? DOTTED[rel] : rel);

/**
 * An existing file's text with the lines of `incoming` it lacks added at the end.
 * @returns `existing` unchanged when it has every line, comments and blank lines aside
 */
function mergeLines(existing, incoming) {
  const have = new Set(existing.split(/\r?\n/).map((l) => l.trim()));
  const missing = incoming.split(/\r?\n/).filter((l) => l.trim() && !l.trim().startsWith('#') && !have.has(l.trim()));
  if (missing.length === 0) return existing;
  return `${existing.replace(/\n*$/, '\n')}\n# Added by the project scaffold.\n${missing.join('\n')}\n`;
}

/** What is at a path: 'file', 'dir', 'other' (a link, a device), or null for nothing. Never throws. */
function kindAt(p) {
  try {
    const s = fs.lstatSync(p);
    return s.isFile() ? 'file' : s.isDirectory() ? 'dir' : 'other';
  } catch { return null; }
}

/**
 * Checks every destination before anything is written.
 * @param target - the directory the workspace goes in
 * @param files - asset paths, as listFiles gives them
 * @param overwrite - whether an existing file may be replaced
 * @returns the problems, one line each; empty when the copy can go ahead
 */
function preflight(target, files, overwrite) {
  const problems = [];
  const blocked = new Set();
  for (const rel of files) {
    const dest = destName(rel);
    const parts = dest.split('/');
    // A file or a link where one of the destination's directories must go.
    const at = parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('/')).find((d) => !['dir', null].includes(kindAt(path.join(target, d))));
    if (at) { if (!blocked.has(at)) problems.push(`${at} exists and is not a directory`); blocked.add(at); continue; }
    const kind = kindAt(path.join(target, dest));
    if (kind === null) continue;
    if (kind !== 'file') problems.push(`${dest} exists and is not a regular file`);
    else if (!overwrite && !Object.hasOwn(DOTTED, rel)) problems.push(`${dest} exists (pass --overwrite to replace it)`);
  }
  return problems;
}

/**
 * Where the directory stands with git.
 * @returns `{ init: true }` outside a repository, `{ init: false }` at the top of one, or
 *   `{ problem }` below a repository's top, or when git can't say
 */
function gitState(target) {
  const r = spawnSync('git', ['rev-parse', '--show-toplevel'], { cwd: target, encoding: 'utf8', env: { ...process.env, LC_ALL: 'C' } });
  if (r.error) return { problem: `git could not be started (${r.error.code}); the scaffold needs git` };
  if (r.status !== 0) {
    if (/not a git repository/i.test(r.stderr)) return { init: true };
    return { problem: `git could not read the directory: ${r.stderr.trim().split('\n')[0]}` };
  }
  // The native real path on both sides: git prints the long spelling of a folder that the
  // caller may have named by its Windows short name (C:\Users\SOMEON~1\...), and the plain
  // realpath keeps the short one, so the two would differ for the same directory.
  const top = fs.realpathSync.native(r.stdout.trim());
  if (path.relative(top, fs.realpathSync.native(target)) !== '') return { problem: `${target} is inside the repository at ${top}, not its top. The pre-push hook and the check's git steps need the workspace at the repository's root` };
  return { init: false };
}

/** Writes a file by a temporary sibling and a rename, so a hard link to it elsewhere keeps its content. */
function writeReplacing(file, body) {
  const temp = `${file}.scaffold-${process.pid}.tmp`;
  fs.writeFileSync(temp, body, { flag: 'wx' });
  try { fs.renameSync(temp, file); } catch (e) { fs.rmSync(temp, { force: true }); throw e; }
}

/**
 * Copies the assets into the directory. Call only after preflight came back empty.
 * @returns `{ written, merged }`: how many files were written, and which dotfiles were merged
 */
function copyAssets(assets, target, files, overwrite) {
  const merged = [];
  let written = 0;
  for (const rel of files) {
    const dest = path.join(target, ...destName(rel).split('/'));
    const body = fs.readFileSync(path.join(assets, ...rel.split('/')));
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    if (kindAt(dest) === null) {
      // wx: a file that appeared since the preflight fails here and keeps its content.
      fs.writeFileSync(dest, body, { flag: 'wx' });
    } else if (Object.hasOwn(DOTTED, rel) && !overwrite) {
      const existing = fs.readFileSync(dest, 'utf8');
      const next = mergeLines(existing, body.toString('utf8'));
      if (next === existing) continue;
      writeReplacing(dest, next);
      merged.push(destName(rel));
    } else {
      writeReplacing(dest, body);
    }
    if (EXECUTABLE.has(destName(rel))) fs.chmodSync(dest, 0o755);
    written += 1;
  }
  return { written, merged };
}

/**
 * The commands the install step runs, in order.
 * @param toolchain - toolchain.json's content
 * @returns `[program, arguments]` pairs
 */
function installSteps(toolchain) {
  return [['rustup', ['install']], ['cargo', ['install', '--locked', ...toolchain.cargo]]];
}

function run(program, args, cwd) {
  process.stdout.write(`\n> ${program} ${args.join(' ')}\n`);
  // Through the shell on Windows only, where rustup and cargo may be .cmd shims, and then as
  // one command line: node warns about an argument list with a shell (DEP0190), since it
  // joins the words unescaped. That is safe here because every word is this script's own
  // (a program name, a fixed flag, a tool name from toolchain.json), never input.
  const r = process.platform === 'win32'
    ? spawnSync([program, ...args].join(' '), { cwd, stdio: 'inherit', shell: true })
    : spawnSync(program, args, { cwd, stdio: 'inherit' });
  if (r.error) return `${program} could not be started (${r.error.code})`;
  return r.status === 0 ? null : `${program} ${args.join(' ')} exited ${r.status}`;
}

function main(argv) {
  const args = parseArgs(argv);
  if (args.problem) { console.error(`bootstrap: ${args.problem}\nusage: node bootstrap.cjs [directory] [--overwrite] [--no-install]`); return 64; }
  const { target, overwrite, install } = args;
  if (!['dir', null].includes(kindAt(target))) { console.error(`bootstrap: ${target} is not a directory`); return 1; }
  fs.mkdirSync(target, { recursive: true });
  const real = fs.realpathSync(target);
  const git = gitState(real);
  const files = listFiles(ASSETS);
  const problems = [...(git.problem ? [git.problem] : []), ...preflight(real, files, overwrite)];
  if (problems.length) {
    console.error(`bootstrap: nothing was written. ${problems.length} problem(s):\n  ${problems.join('\n  ')}`);
    return 1;
  }
  const { written, merged } = copyAssets(ASSETS, real, files, overwrite);
  console.log(`wrote ${written} file(s) to ${target}${merged.length ? `; added the scaffold's lines to your ${merged.join(' and ')}` : ''}`);
  const steps = [
    ...(git.init ? [['git', ['init', '-q']]] : []),
    ['git', ['config', 'core.hooksPath', '.githooks']],
    ...(install ? installSteps(JSON.parse(fs.readFileSync(TOOLCHAIN, 'utf8'))) : []),
  ];
  for (const [program, programArgs] of steps) {
    const failed = run(program, programArgs, real);
    if (failed) { console.error(`bootstrap: ${failed}. The files are in place; fix that and run the step yourself.`); return 1; }
  }
  const toolchain = JSON.parse(fs.readFileSync(TOOLCHAIN, 'utf8'));
  console.log([
    '',
    install ? 'Installed the pinned toolchain and the cargo tools.' : `Skipped the installs. Run: rustup install && cargo install --locked ${toolchain.cargo.join(' ')}`,
    `Optional, for mutation testing by hand: ${toolchain.optional.join(', ')}.`,
    'Next: commit the files, then run `cargo xtask check`. All nine steps pass on the starter tree.',
    '',
  ].join('\n'));
  return 0;
}

if (require.main === module) process.exitCode = main(process.argv.slice(2));

module.exports = { parseArgs, listFiles, destName, mergeLines, kindAt, preflight, gitState, copyAssets, installSteps, ASSETS, TOOLCHAIN };
