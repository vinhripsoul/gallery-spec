// The safety rules in .claude/settings.json and .gitignore, and the limits in the GitHub workflows.
import { test, expect } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const settings = JSON.parse(readFileSync('.claude/settings.json', 'utf8'));
// Claude Code's matching: * stands for anything, and a trailing " *" also matches the bare command.
const matches = (rule, cmd) => {
  const body = rule.endsWith(' *') && rule.indexOf('*') === rule.length - 1 ? [rule.slice(0, -2), '( .*)?'] : [rule, ''];
  return new RegExp(`^${body[0].split('*').map((s) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*')}${body[1]}$`, 'i').test(cmd);
};
const covered = (list, tool, cmd) => settings.permissions[list].some((r) => r.startsWith(`${tool}(`) && matches(r.slice(tool.length + 1, -1), cmd));

test('commands Claude runs never get the Cloudflare token', () => {
  expect(settings.env?.CLOUDFLARE_API_TOKEN).toBe('');
});

test('installing packages, running unlisted tools, pushing and deploying ask first, in Bash and in PowerShell', () => {
  for (const tool of ['Bash', 'PowerShell']) {
    for (const cmd of ['npm install', 'npm install left-pad', 'npm i left-pad', 'npm add x', 'npm ci', 'npm update', 'npm exec x', 'npx x',
      'yarn', 'yarn add x', 'pnpm install', 'pnpm add x', 'pip install x', 'git push', 'git push origin main', 'npm run deploy']) {
      expect(covered('ask', tool, cmd), `${tool}: ${cmd}`).toBe(true);
    }
  }
  for (const cmd of ['npm test', 'npm run dev', 'npm run test:leaks']) expect(covered('ask', 'Bash', cmd), cmd).toBe(false);
});

test('deleting folders and touching the backup bucket are blocked in PowerShell too', () => {
  for (const cmd of ['Remove-Item -Recurse src', 'Remove-Item src -Recurse -Force', 'Remove-Item -r src',
    'npx wrangler r2 object delete gallery-originals-backup/original/x', 'npx wrangler r2 bucket lock remove gallery-originals-backup x']) {
    expect(covered('deny', 'PowerShell', cmd), cmd).toBe(true);
  }
});

test('local password files stay out of git and out of reach', () => {
  for (const file of ['.env', '.env.local', '.dev.vars', '.dev.vars.production', 'backup/.dev.vars']) {
    expect(spawnSync('git', ['check-ignore', '-q', file]).status, `${file} ignored by git`).toBe(0);
  }
  for (const rule of ['Read(./.dev.vars*)', 'Read(./**/.dev.vars*)']) expect(settings.permissions.deny).toContain(rule);
});

test('workflows pin every action to an exact commit and hand secrets only to the steps that need them', () => {
  for (const file of readdirSync('.github/workflows')) {
    const text = readFileSync(`.github/workflows/${file}`, 'utf8');
    for (const [, ref] of text.matchAll(/uses:\s*[^@\s]+@(\S+)/g)) expect(ref, file).toMatch(/^[0-9a-f]{40}$/);
    const beforeJobs = text.slice(0, text.search(/^jobs:/m));
    expect(beforeJobs, file).not.toContain('secrets.');
  }
});
