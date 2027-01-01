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
