// Tests for the designer's Bash fence (designer-policy.cjs), through git-policy.cjs as the
// hook runs it, and for the --check the main session runs on a command a designer hands it.
// The cases are the sister TypeScript kit's (claude-functional-typescript#41, #46), where the
// fence was reviewed over several rounds. The policy only decides; nothing here is run.
// claude-functional-rust#37. Run: node --test .claude/hooks/designer-policy.test.cjs
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const SCRIPT = '.claude/skills/design-preview/render.cjs';
// The render script's parser, which the fence reads a command's arguments with.
const ARGS = path.join(__dirname, '..', 'skills', 'design-preview', 'args.cjs');
// A no-break space, built from its code so the source stays plain ASCII.
const NBSP = String.fromCharCode(0xa0);

// A fake project in the temp folder: this directory's hooks and, unless `parser` is false, the
// render script's parser. `owner` is `test` at file scope, or a test's own `t`.
function makeRoot(owner, { parser = true } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'designer-policy-test-'));
  owner.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, '.claude', 'hooks'), { recursive: true });
  fs.readdirSync(__dirname).filter((f) => !f.endsWith('.test.cjs') && f !== 'hook-test-kit.cjs')
    .forEach((f) => fs.copyFileSync(path.join(__dirname, f), path.join(root, '.claude', 'hooks', f)));
  if (parser) {
    fs.mkdirSync(path.join(root, '.claude', 'skills', 'design-preview'), { recursive: true });
    fs.copyFileSync(ARGS, path.join(root, '.claude', 'skills', 'design-preview', 'args.cjs'));
  }
  return root;
}

const ROOT = makeRoot(test);
const DESIGN = path.join(ROOT, 'contributions', 'in-progress', '2026-12-02-x', 'design');
fs.mkdirSync(DESIGN, { recursive: true });

// Runs the policy for one command. `who` is an agent type, or 'main' for the main session.
// `id: null` is a session started with --agent, which carries an agent_type and no agent_id.
function ask(who, command, { id = `a-${who}`, root = ROOT, cwd = ROOT, tool = 'Bash' } = {}) {
  const input = { session_id: 's', hook_event_name: 'PreToolUse', tool_name: tool, tool_input: { command }, cwd };
  if (who !== 'main') Object.assign(input, { agent_type: who }, id ? { agent_id: id } : {});
  return spawnSync(process.execPath, [path.join(root, '.claude', 'hooks', 'git-policy.cjs')], {
    input: JSON.stringify(input), env: { ...process.env, CLAUDE_PROJECT_DIR: root }, encoding: 'utf8',
  });
}
const allowed = (r, what) => assert.equal(r.status, 0, `${what}: ${r.stderr}`);
function refused(r, pattern, what) {
  assert.equal(r.status, 2, `${what} was allowed`);
  assert.match(r.stderr, /^guard-git: /, what);
  assert.match(r.stderr, pattern, `${what}: ${r.stderr}`);
}

const render = `node ${SCRIPT}`;
const page = 'contributions/in-progress/2026-12-02-x/design/option-a.html';

test('a designer runs the render script, quoted --eval included, as a sub-agent or alone', () => {
  const commands = [
    `${render} ${page}`,
    `${render} ${page} --widths 390,1280 --themes light,dark --height 900 --label admin --wait 800 --timeout 60 --full`,
    `${render} ${page} --eval "document.querySelector('#screen').click()" --label screen-2`,
    `${render} ${page} --eval 'document.body.dataset.state = "$open"'`,
    `${render} file:///C:/work/design/option-a.html --widths 390`,
    // A flag's value that looks like a URL isn't the page.
    `${render} "C:\\work\\design\\option-a.html" --eval http:x`,
    `${render} ${page} --label Tab_2-a`,
    `${render} ${page} --label ${'a'.repeat(100)}`,
    `${render} /c/work/design/option-a.html --eval -1`,
    `${render} --help`,
    `node ./${SCRIPT} ${page}`,
    `node "${path.join(ROOT, ...SCRIPT.split('/'))}" ${page}`,
    `  ${render} ${page}  # the default widths`,
  ];
  for (const command of commands) {
    allowed(ask('designer', command), command);
    allowed(ask('designer', command, { id: null }), `alone: ${command}`);
  }
});

test('everything else a designer runs is refused, with the reason and the one shape', () => {
  const cases = [
    // The breach the sister kit recorded: a shell write the write guard never saw.
    ['sed -i s/old/new/ contributions/in-progress/2026-12-02-x/design/design.md', /is not that command/],
    ['ls', /is not that command/], ['git status', /is not that command/], ['cat design.md', /is not that command/],
    ['node -e "require(\'fs\').writeFileSync(\'x\', \'y\')"', /is not that command|render script/],
    [`node --require ./x.cjs ${SCRIPT} ${page}`, /render script/],
    [`node ${page.replace('option-a.html', '')}.claude/skills/design-preview/render.cjs ${page}`, /render script/],
    ['node render.cjs page.html', /render script/],
    ['node', /is not that command/], ['', /is not that command/], [`nodejs ${SCRIPT} ${page}`, /is not that command/],
    [`bash -c "${render} ${page}"`, /is not that command/], [`env DESIGN_BROWSER=/bin/sh ${render} ${page}`, /is not that command/],
    [`DESIGN_BROWSER=/bin/sh ${render} ${page}`, /environment variable/],
    [`NODE_OPTIONS=--require=./x.cjs ${render} ${page}`, /environment variable/],
    // Chained, piped, backgrounded, grouped or redirected.
    [`${render} ${page}; rm -rf x`, /operator/], [`${render} ${page} && echo done`, /operator/],
    [`${render} ${page} || true`, /operator/], [`${render} ${page} | tail`, /operator/], [`${render} ${page} &`, /operator/],
    [`${render} ${page} > shots.txt`, /operator/], [`${render} ${page} 2>&1`, /operator/], [`${render} ${page} >>log`, /operator/],
    [`(${render} ${page})`, /operator/], [`{ ${render} ${page}; }`, /operator/], [`${render} ${page} <<EOF\nx\nEOF`, /heredoc/],
    [`${render} ${page}\nrm -rf x`, /control character/], [`${render} ${page}\rrm x`, /control character/],
    // Expanded after the guard read it.
    [`${render} ${page} --eval "$(cat x.js)"`, /command substitution/], [`${render} ${page} --eval \`id\``, /command substitution/],
    [`${render} ${page} --eval "$HOME"`, /expand/], [`${render} $PAGE`, /expand/], [`${render} *.html`, /expand/],
    [`${render} {a,b}.html`, /expand/], [`${render} ~/x.html`, /expand/], [`${render} ${page} --eval $'\\x41'`, /expand/],
    [`${render} ${page} --eval <(cat x)`, /process substitution/],
    // Where files go, and flags the guard doesn't list.
    [`${render} ${page} --out /tmp/shots`, /no --out/], [`${render} ${page} --out=/tmp/shots`, /no --out/],
    [`${render} ${page} --eval --out`, /no --out/], [`${render} ${page} -o x`, /flags here are/], [`${render} ${page} --browser /bin/sh`, /flags here are/],
    [`${render} ${page} --timeout=5`, /flags here are/], [`${render} ${page} >&2shots.txt`, /operator/],
    // The page is a local file, never a site: on Linux the browser may run unsandboxed.
    ...['https://example.com/a', 'http://localhost:3000', 'HTTPS://x.test', "'javascript:alert(1)'", 'data:text/html,x',
      'ftp://x.test/a', 'chrome://settings', 'about:blank'].map((url) => [`${render} ${url} --widths 390`, /never a site/]),
    // A UNC path or a file: URL with a host is another machine's file.
    ...["'\\\\host\\share\\x.html'", '//host/share/x.html', 'file://host/share/x.html', 'file:////host/share/x.html',
      'FILE://server/x.html', 'file://localhost/x.html'].map((p) => [`${render} ${p}`, /never a site, a UNC path or another host/]),
    // The fence reads the arguments with the script's own parser: a value never starts with --,
    // so `--eval --widths <url>` is an error to both, not JavaScript and a page to one of them.
    [`${render} --eval --widths https://evil.test/`, /needs a value/],
    [`${render} ${page} --label --full`, /needs a value/],
    [`${render} ${page} other.html`, /one page at a time/],
    [`${render} ${page} --widths 99999`, /--widths takes whole numbers/],
    // A label is 1 to 100 letters, digits, - or _, refused rather than rewritten (args.cjs).
    ...[`--label ''`, `--label 'a b'`, `--label ${'a'.repeat(101)}`, '--label a/b', '--label http:x'].map((l) => [`${render} ${page} ${l}`, /--label takes 1 to 100 letters, digits, - or _/]),
  ];
  for (const [command, pattern] of cases) {
    refused(ask('designer', command), pattern, JSON.stringify(command));
    refused(ask('designer', command, { id: null }), /the designer runs one command in Bash/, `alone: ${JSON.stringify(command)}`);
  }
});

test('the script path resolves against the hook\'s cwd, so a copy in the design folder is not run', () => {
  refused(ask('designer', `${render} option-a.html`, { cwd: DESIGN }), /render script/, 'from the design folder');
  allowed(ask('designer', `node ../../../../${SCRIPT} option-a.html`, { cwd: DESIGN }), 'climbing to the real script');
});

test('the designer\'s fence is its own: the main session, an architect and Explore keep their shell', () => {
  for (const who of ['main', 'architect', 'Explore']) allowed(ask(who, 'sed -n 1p design.md && ls | head'), who);
});

test('the fence and the render script read the same page from the same words', () => {
  const { parseArgs } = require(ARGS);
  const lists = [[page], [page, '--eval', '-1'], ['--eval', '--widths', 'https://evil.test/'], [page, '--label', 'x', 'https://evil.test/'],
    ['--help'], [page, '--full', '--eval', 'document.title'], ['https://evil.test/'], [page, 'other.html']];
  for (const argv of lists) {
    const parsed = parseArgs(argv);
    const quoted = argv.map((w) => `'${w}'`).join(' ');
    const r = ask('designer', `${render} ${quoted}`);
    const local = parsed.ok && (parsed.options.page === undefined || !/^[a-z][a-z0-9+.-]+:/i.test(parsed.options.page));
    assert.equal(r.status, local ? 0 : 2, `${argv.join(' ')}: parser says ${JSON.stringify(parsed)}; ${r.stderr}`);
  }
});

test('without the render script\'s parser the fence refuses every command', (t) => {
  const bare = makeRoot(t, { parser: false });
  refused(ask('designer', `${render} ${page}`, { root: bare, cwd: bare }), /args\.cjs, could not be loaded/, 'no parser');
});

test('the main session checks a command a designer hands it with designer-policy.cjs --check', () => {
  const check = (command, args = ['--check']) => spawnSync(process.execPath, [path.join(ROOT, '.claude', 'hooks', 'designer-policy.cjs'), ...args], {
    input: command, cwd: ROOT, env: { ...process.env, CLAUDE_PROJECT_DIR: ROOT }, encoding: 'utf8',
  });
  const ok = check(`${render} ${page} --eval "document.querySelector('#x').click()"\n`);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.stdout, 'ok\n');
  for (const command of [`${render} ${page}; rm -rf x`, `${render} https://evil.test/`, 'sed -i s/a/b/ x', `${render} ${page}\nrm x\n`,
    `${render} ${page} --eval "$(id)"`, `${render} ${page}${NBSP}#; rm x`]) {
    const r = check(command);
    assert.equal(r.status, 2, `${JSON.stringify(command)} was accepted`);
    assert.match(r.stderr, /^designer-policy: the designer runs one command in Bash/, command);
  }
  assert.equal(check(`${render} ${page}`, []).status, 1, 'no --check');
});

// The cwd a process reports is the physical path (on macOS the temp folder is /private/var/...,
// reached through /var), while the project directory comes as it was given. Both spellings of
// one folder must name the same render script, in the hook and in --check.
test('a project reached through a symlink: either spelling of it names the same script', (t) => {
  const real = makeRoot(t);
  const link = path.join(os.tmpdir(), `designer-policy-link-${process.pid}-${Date.now()}`);
  try {
    fs.symlinkSync(real, link, process.platform === 'win32' ? 'junction' : 'dir');
  } catch (e) {
    t.skip(`can't make a symlink or junction here (${e.code}), so this case is not run`);
    return;
  }
  // The link alone, never through it: a junction is removed with rmdir, a symlink with unlink.
  t.after(() => { try { fs.unlinkSync(link); } catch { fs.rmdirSync(link); } });
  const command = `${render} ${page}`;
  const check = (root, cwd) => spawnSync(process.execPath, [path.join(real, '.claude', 'hooks', 'designer-policy.cjs'), '--check'], {
    input: command, cwd, env: { ...process.env, CLAUDE_PROJECT_DIR: root }, encoding: 'utf8',
  });
  for (const [root, cwd] of [[link, real], [real, link], [link, link]]) {
    const r = check(root, cwd);
    assert.equal(r.status, 0, `--check, project ${root}, cwd ${cwd}: ${r.stderr}`);
    allowed(ask('designer', command, { root, cwd }), `hook, project ${root}, cwd ${cwd}`);
  }
  // A different script is still refused, whichever spelling.
  refused(ask('designer', `node ${page} x`, { root: link, cwd: real }), /is not this project's render script/, 'another script');
});

// guard-git.sh lets the main session through before node runs. A session started as the
// designer has no agent_id either, and must not take that shortcut.
test('through guard-git.sh: a designer session is judged, and blocked when the policy is broken', (t) => {
  const bash = require('./hook-test-kit.cjs').BASH;
  const through = (root, who, command, id) => {
    const input = { session_id: 's', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd: root };
    if (who !== 'main') Object.assign(input, { agent_type: who }, id ? { agent_id: id } : {});
    return spawnSync(bash, [path.join(root, '.claude', 'hooks', 'guard-git.sh')], { input: JSON.stringify(input), env: { ...process.env, CLAUDE_PROJECT_DIR: root }, encoding: 'utf8' });
  };
  allowed(through(ROOT, 'designer', `${render} ${page}`, null), 'a solo designer render');
  refused(through(ROOT, 'designer', 'ls', null), /the designer runs one command/, 'a solo designer ls');
  refused(through(ROOT, 'designer', 'ls', 'a-designer'), /the designer runs one command/, 'a designer sub-agent ls');
  allowed(through(ROOT, 'main', 'ls'), 'the main session');
  allowed(through(ROOT, 'orchestrator', 'ls', null), 'a session started as the orchestrator');
  const broken = makeRoot(t);
  fs.writeFileSync(path.join(broken, '.claude', 'hooks', 'git-policy.cjs'), 'this is not javascript (\n');
  allowed(through(broken, 'main', 'git push', null), 'the main session, policy broken');
  const r = through(broken, 'designer', `${render} ${page}`, null);
  assert.equal(r.status, 2, 'a solo designer was allowed past a broken policy');
  assert.match(r.stderr, /the git policy failed to run/);
});
