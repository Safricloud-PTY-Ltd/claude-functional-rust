// Checks what `npm pack --json` says the package holds: the files a project needs, and none of
// the paths that belong to a maintainer's working tree alone. package.json's `files` must leave
// those out by itself: the installer's own exclusions don't apply to a tarball's contents.
//   node .github/scripts/verify-pack.mjs <pack.json>
import { readFileSync } from 'node:fs';

const report = JSON.parse(readFileSync(process.argv[2], 'utf8'));
const files = (Array.isArray(report) ? report[0] : Object.values(report)[0]).files.map((f) => f.path);
const NEEDED = ['bin/cli.mjs', 'CLAUDE.md', 'AGENTS.md', 'CONTRIBUTING.md', '.claude/settings.json', '.claude/hooks/guard-git.sh', '.claude/skills/project-scaffold/bootstrap.cjs'];
const LOCAL_ONLY = /^\.claude\/(agent-memory|locks|territories)\/|^\.claude\/settings\.local\.json$/;

const missing = NEEDED.filter((f) => !files.includes(f));
const local = files.filter((f) => LOCAL_ONLY.test(f));
if (missing.length || local.length) {
  if (missing.length) console.error(`verify-pack: the package lacks:\n  ${missing.join('\n  ')}`);
  if (local.length) console.error(`verify-pack: the package holds local-only paths:\n  ${local.join('\n  ')}`);
  process.exit(1);
}
console.log(`verify-pack: ${files.length} file(s) in the package, none local-only`);
