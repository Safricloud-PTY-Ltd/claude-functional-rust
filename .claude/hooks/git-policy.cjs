#!/usr/bin/env node
// What a sub-agent's shell command may do with git and gh. Called by guard-git.sh for Bash,
// PowerShell and Monitor with the hook's JSON on stdin; exit 0 allows, exit 2 blocks with the
// reason on stderr. Deny by default:
//
//   main session (no agent_id)  anything: the orchestrator, or a solo architect
//   PowerShell, or a tool the   refused to every sub-agent and to a designer: no reader here
//   guard doesn't know          can follow PowerShell's quoting and call operators, and
//                               sub-agents have Bash
//   Monitor                     refused to a designer, a test-writer and an implementor; for
//                               other sub-agents its command is judged as Bash, and one
//                               without a command is refused
//   designer (a sub-agent, or   one command only: node .claude/skills/design-preview/render.cjs
//   a session started with      with the script's own flags, nothing chained, redirected or
//   `claude --agent designer`)  expanded, and no --out (designer-policy.cjs). Checked before
//                               anything else, with or without an agent_id
//   test-writer, implementor    first, every word on an allowlist: their validation commands
//                               (cargo, rustfmt), readers, cd, and the git and gh below
//                               (worker-policy.cjs)
//   every sub-agent            read-only git verbs (READ_ONLY below, without the options that
//                               write a file or start a program), `git -C <dir>` and
//                               `--no-pager` only as global options; read-only gh in the shapes
//                               gh-policy.cjs lists: help, reads by exact command path, GET-only
//                               `gh api`. Only the main session runs request-review.sh; a
//                               sub-agent may name it to a command that reads it
//   architect (a sub-agent)     also `git add` and `git commit`, with explicit file paths, when
//                               every file git reports the command would stage or commit lies
//                               in the architect's own territory and in no other
//
// git and gh must run as plain commands, by bare name, every word written literally: behind
// xargs, env, a shell -c string, eval or a command substitution the guard can't read them, and
// a word bash expands ($, a glob, braces, a leading ~) is not the word git will get. `git add`
// and `git commit` also refuse directories and git's own pathspec patterns, because each can
// take in files the check never saw. It fences mistakes by cooperative agents; it is not a
// sandbox (`node -e` can run anything).
'use strict';
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { fromShell, repoRelative, load, refusal } = require('./territory.cjs');
const { ghRefusal } = require('./gh-policy.cjs');
const { workerRefusal, workerFence } = require('./worker-policy.cjs');
const { designerRefusal, designerFence } = require('./designer-policy.cjs');

// `archive` stays, without -o, --output, --remote and --exec: CONTRIBUTING.md has architects
// check a clean copy with `git archive HEAD | tar -x`.
const READ_ONLY = new Set(['status', 'diff', 'log', 'show', 'grep', 'blame', 'rev-parse', 'ls-files',
  'ls-tree', 'cat-file', 'describe', 'shortlog', 'merge-base', 'archive', 'rev-list', 'show-ref',
  'for-each-ref', 'name-rev', 'check-ignore']);
const LISTING = { branch: ['--show-current', '--list', '-l', '-a', '-r', '-v', '-vv', '--all'], remote: ['-v'] };
const WRAPPERS = new Set(['sh', 'bash', 'zsh', 'dash', 'eval', 'exec', 'xargs', 'env', 'command',
  'sudo', 'nice', 'nohup', 'time', 'timeout', 'pwsh', 'powershell', 'cmd', 'cmd.exe', 'find', 'parallel']);
const SHELL_TOOLS = new Set(['Bash', 'Monitor']);
const WORKERS = new Set(['test-writer', 'implementor']);

// git's global options whose value can come as the next word; without this, `git --work-tree .
// push` would read `.` as the verb.
const GLOBAL_WITH_VALUE = new Set(['-c', '--git-dir', '--work-tree', '--namespace', '--config-env',
  '--super-prefix', '--attr-source', '--list-cmds']);

const isGit = (w) => /(^|[\\/])git(\.exe)?$/i.test(w);
const isGh = (w) => /(^|[\\/])gh(\.exe)?$/i.test(w);
const isTool = (w) => isGit(w) || isGh(w);

// Characters JavaScript's \s or a control code would treat as a break, which bash doesn't.
const UNSPLIT_CODES = [0x85, 0xa0, 0x1680, 0x180e, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff];
const isUnsplit = (c) => {
  const n = c.charCodeAt(0);
  return (n < 0x20 && n !== 0x09 && n !== 0x0a) || n === 0x7f || (n >= 0x2000 && n <= 0x200b) || UNSPLIT_CODES.includes(n);
};

class Refused extends Error {}
const refuse = (why) => { throw new Refused(why); };

// Shell words and operators. Quotes are honoured; redirections are dropped with their target.
// Each word records whether bash would rewrite it after the guard has read it (`expands`).
function tokenize(s) {
  const out = [];
  let cur = null;
  let quoted = false;
  // What bash would still expand in the word: `bare` holds its unquoted characters (quoted or
  // escaped ones as \0), and `dollar` notes a $ outside single quotes.
  let bare = '';
  let dollar = false;
  const expands = () => dollar || /[*?[]/.test(bare) || /\{[^{}]*(,|\.\.)[^{}]*\}/.test(bare) || bare.startsWith('~');
  const reset = () => { cur = null; quoted = false; bare = ''; dollar = false; };
  const push = () => { if (cur !== null) out.push({ word: cur, quoted, expands: expands() }); reset(); };
  for (let i = 0; i < s.length;) {
    const c = s[i];
    if (c === "'") {
      const j = s.indexOf("'", i + 1);
      if (j < 0) refuse('an unterminated quote');
      cur = (cur ?? '') + s.slice(i + 1, j); bare += '\0'; quoted = true; i = j + 1; continue;
    }
    if (c === '"') {
      let j = i + 1;
      let buf = '';
      while (j < s.length && s[j] !== '"') {
        if (s[j] === '\\' && s[j + 1] === '\n') { j += 2; continue; }   // a line continuation: bash drops both
        if (s[j] === '\\' && j + 1 < s.length && '"\\$`'.includes(s[j + 1])) { buf += s[j + 1]; j += 2; continue; }
        if (s[j] === '`' || s.startsWith('$(', j)) refuse('a command substitution');
        if (s[j] === '$') dollar = true;
        buf += s[j]; j += 1;
      }
      if (j >= s.length) refuse('an unterminated quote');
      cur = (cur ?? '') + buf; bare += '\0'; quoted = true; i = j + 1; continue;
    }
    if (c === '\\' && s[i + 1] === '\n') { i += 2; continue; }   // a line continuation: the word goes on
    if (c === '\\' && i + 1 < s.length) { cur = (cur ?? '') + s[i + 1]; bare += '\0'; i += 2; continue; }
    if (c === '`' || s.startsWith('$(', i)) refuse('a command substitution');
    if (s.startsWith('<<', i)) refuse('a heredoc');
    if (s.startsWith('<(', i) || s.startsWith('>(', i)) refuse('a process substitution');
    // An unquoted < or > ends the word before it (`HEAD:main>log` is HEAD:main, redirected),
    // unless that word is all digits, which makes it the redirected descriptor.
    if ((c === '<' || c === '>' || (c === '&' && s[i + 1] === '>')) && cur !== null && !/^\d+$/.test(cur)) push();
    if (c === '#' && cur === null) { const j = s.indexOf('\n', i); i = j < 0 ? s.length : j; continue; }
    if (c === '\n') { push(); out.push({ op: ';' }); i += 1; continue; }
    // bash splits words on space, tab and newline only. Anything else that looks like a break
    // (U+00A0, a CR, a vertical tab) is part of the word to bash: reading it as a break would
    // let a `#` after it pass as a comment while bash runs what follows. So it is refused.
    if (isUnsplit(c)) refuse(`a control character, or a space bash doesn't split words on (U+${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}), outside quotes`);
    if (c === ' ' || c === '\t') { push(); i += 1; continue; }
    const redirect = cur === null || /^\d+$/.test(cur) ? /^(&>>?|<>|>\||>>?&?|<&?)/.exec(s.slice(i)) : null;
    if (redirect) {
      reset();
      // A copy of a descriptor (2>&1, <&0, >&-) needs >& or <& and a descriptor that is the
      // whole word: `>2`, `2>1` and `&>2` write the file 2 or 1, and bash reads `>&2out.txt` as
      // the file 2out.txt. A redirection leaves its target as the next word.
      const fd = redirect[0].endsWith('&') ? /^(\d+|-)(?=$|[ \t\n;&|()<>])/.exec(s.slice(i + redirect[0].length)) : null;
      out.push({ op: fd ? 'dup' : 'redirect' });
      i += redirect[0].length + (fd ? fd[0].length : 0); continue;
    }
    const op = ['&&', '||', ';', '|', '&', '(', ')'].find((o) => s.startsWith(o, i));
    if (op) { push(); out.push({ op }); i += op.length; continue; }
    if (c === '$') dollar = true;
    cur = (cur ?? '') + c; bare += c; i += 1;
  }
  push();
  return out;
}

// The command's simple commands: its words, split at every operator, redirections dropped
// with their targets.
function segmentsOf(tokens) {
  const segments = [[]];
  for (let k = 0; k < tokens.length; k += 1) {
    const t = tokens[k];
    if (t.op === 'redirect') { k += 1; continue; }        // drop the redirection's target
    if (t.op === 'dup') continue;
    if (t.op) { segments.push([]); continue; }
    segments[segments.length - 1].push(t);
  }
  return segments;
}

// Every git or gh invocation in the command:
// { tool: 'git', head, dir, globals, verb, args, assigned } or { tool: 'gh', head, words, assigned }.
function invocations(command, cwd) {
  let dir = cwd;
  const found = [];
  for (const seg of segmentsOf(tokenize(command))) {
    let k = 0;
    while (k < seg.length && !seg[k].quoted && /^[A-Za-z_][A-Za-z0-9_]*=/.test(seg[k].word)) k += 1;
    const assigned = k > 0;
    if (k >= seg.length) continue;
    const head = seg[k].word;
    if (seg[k].expands) refuse(`a command name bash expands (\`${head}\`)`);
    if (head === 'cd') {
      const to = seg[k + 1]?.word;
      if (to && to !== '-') dir = path.resolve(fromShell(dir), fromShell(to));
      continue;
    }
    if (!isTool(head)) {
      const rest = seg.slice(k + 1);
      const hidden = rest.find((t) => !t.quoted && isTool(t.word));
      if (hidden) refuse(`${path.basename(hidden.word)} behind \`${head}\` (if the word is only text, quote it)`);
      if (WRAPPERS.has(path.basename(head).toLowerCase()) && rest.some((t) => /\b(git|gh)\b/.test(t.word))) refuse(`git or gh behind \`${head}\``);
      continue;
    }
    // The guard judges the words it sees; bash would hand git or gh something else.
    if (seg.slice(k).some((t) => t.expands)) refuse('a word bash rewrites after the guard has read it ($, a glob, a brace list or a leading ~: quote a glob meant for git, and put a commit message in single quotes)');
    if (isGh(head)) {
      found.push({ tool: 'gh', head, words: seg.slice(k + 1).map((t) => t.word), assigned });
      continue;
    }
    let at = dir;
    const globals = [];
    let j = k + 1;
    while (j < seg.length && seg[j].word.startsWith('-')) {
      if (seg[j].word === '-C') { at = path.resolve(fromShell(at), fromShell(seg[j + 1]?.word ?? '.')); j += 2; continue; }
      globals.push(seg[j].word); j += 1;
      if (GLOBAL_WITH_VALUE.has(seg[j - 1].word)) { globals.push(seg[j]?.word ?? ''); j += 1; }
    }
    found.push({ tool: 'git', head, dir: at, globals, verb: seg[j]?.word ?? '', args: seg.slice(j + 1).map((t) => t.word), assigned });
  }
  return found;
}

// Split args into options and paths; `--` ends the options.
function split(args, takesValue) {
  const options = [];
  const paths = [];
  for (let k = 0; k < args.length; k += 1) {
    const a = args[k];
    if (a === '--') { paths.push(...args.slice(k + 1)); break; }
    if (a.startsWith('-') && a !== '-') {
      options.push(a);
      if (takesValue(a)) k += 1;
    } else paths.push(a);
  }
  return { options, paths };
}

function gitLines(dir, args) {
  const r = spawnSync('git', args, { cwd: dir, encoding: 'utf8' });
  if (r.status !== 0) refuse(`the guard could not ask git which files \`git ${args.join(' ')}\` touches (${(r.stderr || '').trim().split('\n')[0]})`);
  return r.stdout.split('\n').map((l) => l.trim()).filter(Boolean);
}

// The paths must be the literal files git will act on: no pathspec pattern or magic git expands
// itself, no directory that takes in whatever lands in it between this check and the command.
// (A word bash would rewrite never gets this far: invocations refuses it.)
function checkLiteral(inv, paths) {
  for (const p of paths) {
    if (p.startsWith(':') || /[*?[\]]/.test(p)) refuse(`\`git ${inv.verb} -- ${p}\`: git reads that as a pattern, which can take in files the guard never saw. Name each file.`);
    let stat = null;
    try { stat = fs.statSync(path.resolve(fromShell(inv.dir), fromShell(p))); } catch { /* deleted, or not there yet */ }
    if (stat?.isDirectory()) refuse(`\`git ${inv.verb} -- ${p}\` names a directory, which takes in whatever lands in it before git runs (a Codex run, a sibling). Name each file.`);
  }
}

// Absolute paths of every file the command would take in: changed in the working tree, staged,
// and (for add) untracked. git prints them relative to its own top level, which is not the
// project root when the project sits inside a larger repository.
function touched(inv, paths, untracked) {
  const top = gitLines(inv.dir, ['rev-parse', '--show-toplevel'])[0];
  if (!top) refuse('the guard could not find the repository\'s top level');
  const files = [
    ...gitLines(inv.dir, ['diff', '--name-only', 'HEAD', '--', ...paths]),
    ...gitLines(inv.dir, ['diff', '--cached', '--name-only', 'HEAD', '--', ...paths]),
    ...(untracked ? gitLines(inv.dir, ['ls-files', '--full-name', '--others', '--exclude-standard', '--', ...paths]) : []),
  ];
  return files.map((f) => path.join(fromShell(top), f));
}

function checkAffected(root, territories, agentId, verb, files) {
  const problems = [...new Set(files)]
    .map((f) => refusal(territories, 'architect', agentId, repoRelative(root, f)))
    .filter(Boolean);
  if (problems.length) {
    refuse(`\`git ${verb}\` would take in files outside your territory:\n  ${problems.slice(0, 5).join('\n  ')}${problems.length > 5 ? `\n  (and ${problems.length - 5} more)` : ''}\nName only your own files.`);
  }
}

function checkAdd(inv, root, territories, agentId) {
  const { options, paths } = split(inv.args, () => false);
  const bad = options.filter((o) => !['-v', '--verbose'].includes(o));
  if (bad.length) refuse(`\`git add\` takes explicit paths and no ${bad.join(' ')}: -A, -u, -f, -p and the rest reach past your own files.`);
  if (paths.length === 0) refuse('`git add` needs at least one path.');
  checkLiteral(inv, paths);
  checkAffected(root, territories, agentId, 'add', touched(inv, paths, true));
}

function checkCommit(inv, root, territories, agentId) {
  const takesValue = (o) => o === '-m' || o === '--message' || /^-[qsvo]+m$/.test(o);
  const { options, paths } = split(inv.args, takesValue);
  const allowed = (o) => ['-q', '--quiet', '-s', '--signoff', '-v', '--verbose', '-o', '--only', '-m', '--message'].includes(o)
    || o.startsWith('--message=') || /^-[qsvo]*m.*$/.test(o) || /^-[qsvo]+$/.test(o);
  const bad = options.filter((o) => !allowed(o));
  if (bad.length) refuse(`\`git commit\` takes \`-m <msg> -- <paths>\` and no ${bad.join(' ')}: -a, -i, --amend, --fixup, -C and the rest commit more than the files you name, or rewrite history.`);
  if (paths.length === 0) refuse('`git commit` needs at least one path; with none it commits the whole shared index, other architects\' staged files included.');
  checkLiteral(inv, paths);
  checkAffected(root, territories, agentId, 'commit', touched(inv, paths, false));
}

// git grep's options that take a value: short ones end a cluster (the rest of the word, or the
// next word, is the value: `-eOrderId` searches for OrderId), long ones take the next word.
const GREP_SHORT_VALUED = 'efABCm';
const GREP_LONG_VALUED = new Set(['--regexp', '--file', '--after-context', '--before-context', '--context', '--max-count', '--max-depth', '--threads']);

// What a sub-agent's read-only git may not carry (each measured on git 2.49):
//   --output         diff, log and show write the file it names; archive too, and as -o
//   grep -O, --open-files-in-pager   run the program they name with the matching files
//   archive --remote, --exec         start a program
// A long option is refused from four characters of its name on, whether or not this git takes
// that short form. Option values are skipped for grep, so a pattern is never read as an option.
function checkReadArgs(inv, allowedHere) {
  const grep = inv.verb === 'grep';
  const archive = inv.verb === 'archive';
  const writes = (a) => refuse(`\`git ${inv.verb} ${a}\` writes a file or runs a program. ${allowedHere}`);
  for (let k = 0; k < inv.args.length; k += 1) {
    const a = inv.args[k];
    if (a === '--') return;
    if (a.startsWith('--')) {
      const name = a.split('=')[0];
      const shortFor = (full) => name.length >= 4 && full.startsWith(name);
      if (shortFor('--output') || shortFor('--open-files-in-pager')) writes(a);
      if (archive && (shortFor('--remote') || shortFor('--exec'))) writes(a);
      if (grep && GREP_LONG_VALUED.has(name) && !a.includes('=')) k += 1;
      continue;
    }
    if (!a.startsWith('-') || a === '-') continue;
    // archive's short options are -l, -v, -0 to -9 and -o <file>, which may sit in a cluster.
    if (archive && a.includes('o')) writes(a);
    if (!grep) continue;
    for (let j = 1; j < a.length; j += 1) {
      if (a[j] === 'O') writes(a);
      if (GREP_SHORT_VALUED.includes(a[j])) { if (j === a.length - 1) k += 1; break; }
    }
  }
}

// Commands that may name request-review.sh because they only read it: none of them runs a file
// it is handed (rg's --pre, sed's e and awk's system() do, so they aren't here). git and gh
// keep their own rules further down; node only runs tests or checks syntax. Bare names only:
// ./tools/grep is whatever program sits there.
const READS_SCRIPT = new Set(['git', 'gh', 'grep', 'cat', 'head', 'tail', 'wc', 'ls', 'diff', 'shellcheck']);
const readsScript = (words) => READS_SCRIPT.has(words[0])
  || (words[0] === 'node' && ['--test', '--check'].includes(words[1]))
  || (/^(ba)?sh$/.test(words[0]) && words[1] === '-n');

// Only the main session requests a review round: the script posts on the pull request, hands
// the owner's GitHub token to the reviewer and spends its allowance, and it names neither git
// nor gh. A simple command that names the script passes only when its command word reads it;
// anything else that names it, an environment prefix included, is refused.
function checkReviewRequest(command) {
  if (!/request-review\.sh/.test(command)) return;
  const why = 'requesting a review round posts on the pull request and spends the reviewer\'s allowance, so it is the main session\'s. Ask the orchestrator in a report. (A command that only reads request-review.sh is fine: git, grep, cat, head, tail, wc, ls, diff, shellcheck, `bash -n`.)';
  let tokens;
  try { tokens = tokenize(command); } catch { refuse(why); }
  const segments = [[]];
  tokens.forEach((t) => { if (t.op && t.op !== 'dup' && t.op !== 'redirect') segments.push([]); else if (!t.op) segments[segments.length - 1].push(t); });
  for (const seg of segments) {
    const words = seg.map((t) => t.word);
    if (words.some((w) => /request-review\.sh/.test(w)) && !readsScript(words)) refuse(why);
  }
}

// The test-writer's and implementor's fence (worker-policy.cjs): every word of the command on
// an allowlist, before the git and gh rules, which still judge any git or gh in it.
function checkWorker(command, cwd, root) {
  let tokens;
  try {
    tokens = tokenize(command);
  } catch (e) {
    if (e instanceof Refused) refuse(workerFence(e.message));
    throw e;
  }
  const why = workerRefusal(tokens, cwd, root);
  if (why) refuse(why);
}

// The designer's fence (designer-policy.cjs): one command, the render script. A session
// started with `claude --agent designer` has an agent_type and no agent_id, and is fenced too.
function checkDesigner(command, cwd, root) {
  let tokens;
  try {
    tokens = tokenize(command);
  } catch (e) {
    if (e instanceof Refused) refuse(designerFence(e.message));
    throw e;
  }
  const why = designerRefusal(command, tokens, cwd, root);
  if (why) refuse(why);
}

function decide(input) {
  const agentId = input.agent_id;
  const agentType = input.agent_type ?? '';
  const designer = agentType === 'designer';
  if (!agentId && !designer) return;
  const tool = input.tool_name ?? 'Bash';
  // PowerShell has no reader here, and its quoting and call operators (& 'g'+'it', iex,
  // Start-Process) make one a losing game; sub-agents have Bash. An unknown tool is refused too.
  if (!SHELL_TOOLS.has(tool)) refuse(`${tool === 'PowerShell' ? 'PowerShell' : `the ${tool} tool`} is the main session's: sub-agents run commands through Bash, where the guard can read them.`);
  if (tool === 'Monitor' && (designer || WORKERS.has(agentType))) refuse(`Monitor is not the ${agentType}'s: it runs its ${designer ? 'render script' : 'brief\'s commands'} through Bash.`);
  if (tool === 'Monitor' && typeof input.tool_input?.command !== 'string') refuse('a Monitor with no command the guard can read is the main session\'s.');
  const command = input.tool_input?.command ?? '';
  const root = process.env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
  const cwd = input.cwd || root;
  if (designer) { checkDesigner(command, cwd, root); return; }
  if (WORKERS.has(agentType)) checkWorker(command, cwd, root);
  checkReviewRequest(command);
  if (!/\b(git|gh)\b/.test(command)) return;
  const architect = agentType === 'architect';
  const allowedHere = architect
    ? 'An architect runs read-only git and gh, plus `git add -- <files>` and `git commit -m <msg> -- <files>` on its own files. The branch, the working tree and the remote are the orchestrator\'s; ask it in a report.'
    : 'Sub-agents edit; the architect commits. Read-only git (status, diff, log, show, grep, blame) and read-only gh (views, lists, diffs, checks, help) are fine. Put what you changed in your report.';
  let found;
  try {
    found = invocations(command, cwd);
  } catch (e) {
    if (e instanceof Refused) refuse(`${e.message} in a command that mentions git or gh: run them as plain commands so the guard can read them. ${allowedHere}`);
    throw e;
  }
  for (const inv of found) {
    // A path (./tools/git, /usr/local/bin/gh) is whatever program sits there, given git's or
    // gh's permissions by its name. Sub-agents run them by bare name, from PATH.
    if (inv.head !== inv.tool) refuse(`\`${inv.head}\`: run ${inv.tool} by its bare name, not a path, so the guard knows which program runs. ${allowedHere}`);
    if (inv.tool === 'gh') {
      // GH_HOST, GH_ENTERPRISE_TOKEN, GH_DEBUG and the like change where gh goes and what it
      // prints, round the shapes gh-policy checks (it refuses --hostname for that reason).
      if (inv.assigned) refuse('`gh` with environment variables set in front of it: run it plainly.');
      const why = ghRefusal(inv.words);
      if (why) refuse(`${why} Anything that changes GitHub is the orchestrator's; ask for it in your report.`);
      continue;
    }
    const extra = inv.globals.filter((g) => !['--no-pager'].includes(g));
    if (extra.length) refuse(`\`git ${extra.join(' ')}\`: only -C and --no-pager are allowed before the verb. ${allowedHere}`);
    if (READ_ONLY.has(inv.verb)) { checkReadArgs(inv, allowedHere); continue; }
    if (LISTING[inv.verb] && inv.args.every((a) => LISTING[inv.verb].includes(a))) continue;
    if (architect && (inv.verb === 'add' || inv.verb === 'commit')) {
      if (inv.assigned) refuse(`\`git ${inv.verb}\` with environment variables set in front of it: run it plainly.`);
      const territories = load(root);
      const own = refusal(territories, 'architect', agentId, null);
      if (own && own.startsWith('no territory')) refuse(own);
      (inv.verb === 'add' ? checkAdd : checkCommit)(inv, fromShell(root), territories, agentId);
      continue;
    }
    refuse(`\`git ${inv.verb || '(no verb)'}\` is not allowed here. ${allowedHere}`);
  }
}

if (require.main === module) {
  try {
    decide(JSON.parse(fs.readFileSync(0, 'utf8')));
    process.exit(0);
  } catch (e) {
    process.stderr.write(`guard-git: ${e instanceof Refused ? e.message : `could not check this command (${e.message}); blocked`}\n`);
    process.exit(2);
  }
}

module.exports = { tokenize, segmentsOf, invocations, decide };
