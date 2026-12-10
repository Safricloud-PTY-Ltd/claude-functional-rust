// Checks a directory the installer wrote into against this checkout: every payload file arrived
// byte for byte, nothing else did, nothing local-only shipped, every script and the scaffold's
// git hook is executable (off Windows), and the installed guards still refuse and allow.
//   node .github/scripts/verify-install.mjs <installed directory>
// Run from the checkout. It never writes in the installed directory: the guard probe runs the
// installed hooks from a temporary copy.
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const target = resolve(process.argv[2] ?? '');
if (!process.argv[2] || !existsSync(target)) {
  console.error('usage: node .github/scripts/verify-install.mjs <installed directory>');
  process.exit(64);
}
const PAYLOAD = ['CLAUDE.md', 'CONTRIBUTING.md', 'AGENTS.md', '.claude/'];
const LOCAL_ONLY = ['.claude/agent-memory', '.claude/locks', '.claude/territories', '.claude/settings.local.json'];
const failures = [];

const walk = (dir, prefix = '') => readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
  const rel = prefix ? `${prefix}/${e.name}` : e.name;
  return e.isDirectory() ? walk(join(dir, e.name), rel) : [rel];
});
const expected = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean)
  .filter((f) => PAYLOAD.some((p) => (p.endsWith('/') ? f.startsWith(p) : f === p)))
  .filter((f) => !LOCAL_ONLY.some((l) => f === l || f.startsWith(`${l}/`)));
const installed = walk(target);

for (const f of expected) {
  if (!installed.includes(f)) { failures.push(`missing: ${f}`); continue; }
  if (!readFileSync(f).equals(readFileSync(join(target, f)))) failures.push(`differs from the checkout: ${f}`);
}
for (const f of installed) if (!expected.includes(f)) failures.push(`not part of the payload: ${f}`);
for (const l of LOCAL_ONLY) if (existsSync(join(target, l))) failures.push(`local-only path shipped: ${l}`);

try { JSON.parse(readFileSync(join(target, '.claude', 'settings.json'), 'utf8')); } catch (e) { failures.push(`settings.json: ${e.message}`); }

// git skips a hook that isn't executable, and the agent files run the scripts by path.
if (process.platform !== 'win32') {
  for (const f of installed.filter((x) => x.endsWith('.sh') || x.endsWith('/.githooks/pre-push'))) {
    if ((statSync(join(target, f)).mode & 0o111) !== 0o111) failures.push(`not executable: ${f}`);
  }
}

// The installed guards, on hand-built hook input, from a copy so nothing is written in the target.
const probe = mkdtempSync(join(tmpdir(), 'verify-install-'));
try {
  cpSync(join(target, '.claude', 'hooks'), join(probe, '.claude', 'hooks'), { recursive: true });
  mkdirSync(join(probe, 'crates', 'orders', 'src'), { recursive: true });
  writeFileSync(join(probe, 'crates', 'orders', 'src', 'lib.rs'), '// @stub 1.1\n');
  writeFileSync(join(probe, 'crates', 'orders', 'src', 'line_total.rs'), '// @stub 1.2\n');
  const hook = (script, input) => spawnSync('bash', [join(probe, '.claude', 'hooks', script)], {
    input: JSON.stringify({ session_id: 's', hook_event_name: 'PreToolUse', cwd: probe, ...input }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: probe }, encoding: 'utf8',
  });
  const write = (type, rel) => hook('guard-writes.sh', { tool_name: 'Write', agent_id: 'a1', agent_type: type, tool_input: { file_path: join(probe, ...rel.split('/')) } });
  const shell = (type, command) => hook('guard-git.sh', { tool_name: 'Bash', agent_id: 'a1', agent_type: type, tool_input: { command } });
  const cases = [
    ['a test-writer writing a contract', write('test-writer', 'crates/orders/src/line_total.rs'), 2],
    ['an implementor writing lib.rs', write('implementor', 'crates/orders/src/lib.rs'), 2],
    ['an implementor writing a stubbed contract', write('implementor', 'crates/orders/src/line_total.rs'), 0],
    ['a sub-agent pushing', shell('architect', 'git push origin main'), 2],
    ['a sub-agent reading git', shell('architect', 'git status --short'), 0],
    ['an implementor redirecting into a file', shell('implementor', 'echo x > crates/orders/src/lib.rs'), 2],
    ['the main session', hook('guard-git.sh', { tool_name: 'Bash', tool_input: { command: 'git push origin main' } }), 0],
  ];
  for (const [what, r, want] of cases) {
    if (r.status !== want) failures.push(`guard probe, ${what}: exit ${r.status}, wanted ${want}. ${(r.stderr || r.error?.message || '').trim().slice(0, 200)}`);
  }
} finally {
  rmSync(probe, { recursive: true, force: true });
}

if (failures.length) {
  console.error(`verify-install: ${failures.length} failure(s) in ${target}\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
console.log(`verify-install: ${expected.length} file(s) match the checkout in ${target}; the guards refuse and allow as they should`);
