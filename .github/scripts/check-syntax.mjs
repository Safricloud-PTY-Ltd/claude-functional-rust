// Syntax checks over every tracked file of each kind: `bash -n` on shell scripts (on macOS that
// is the system's bash 3.2, the one a user's hooks run under), `node --check` on .cjs and .mjs,
// and a strict JSON.parse on .json. Found through the git index. Fails when a kind has no file.
//   node .github/scripts/check-syntax.mjs
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const tracked = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean);
// The scaffold's pre-push hook is a shell script with no extension.
const kinds = {
  shell: tracked.filter((f) => f.endsWith('.sh') || f.endsWith('/.githooks/pre-push')),
  node: tracked.filter((f) => /\.(cjs|mjs)$/.test(f)),
  json: tracked.filter((f) => f.endsWith('.json')),
};

const failures = [];
for (const f of kinds.shell) {
  const r = spawnSync('bash', ['-n', f], { encoding: 'utf8' });
  if (r.status !== 0) failures.push(`bash -n ${f}: ${(r.stderr || r.error?.message || '').trim()}`);
}
for (const f of kinds.node) {
  const r = spawnSync(process.execPath, ['--check', f], { encoding: 'utf8' });
  if (r.status !== 0) failures.push(`node --check ${f}: ${r.stderr.trim().split('\n').slice(0, 4).join(' | ')}`);
}
for (const f of kinds.json) {
  try { JSON.parse(readFileSync(f, 'utf8')); } catch (e) { failures.push(`JSON.parse ${f}: ${e.message}`); }
}
for (const [kind, files] of Object.entries(kinds)) {
  console.log(`${kind}: ${files.length} file(s)`);
  if (files.length === 0) failures.push(`no tracked ${kind} file was found, so nothing of that kind was checked`);
}
if (failures.length) {
  console.error(`check-syntax: ${failures.length} failure(s)\n  ${failures.join('\n  ')}`);
  process.exit(1);
}
