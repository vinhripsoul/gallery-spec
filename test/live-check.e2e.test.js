// The check that runs after every deploy (scripts/live-check.js), tried against the local site.
// Its rollback is disabled: PATH holds only a stand-in `npx` that writes down what it was asked to do,
// so the real wrangler can't be reached from here.
import { test, expect, beforeAll, afterAll } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { BASE, character, image, shareLink, update } from './helpers.js';

const script = resolve('scripts/live-check.js');
let dir, unlisted;

beforeAll(async () => {
  // Its own folder, so a real live-check.json in the project is neither read nor replaced.
  dir = mkdtempSync(join(tmpdir(), 'live check '));
  writeFileSync(join(dir, 'npx'), `#!/bin/sh\necho "$@" >> '${join(dir, 'calls.txt')}'\n`);
  chmodSync(join(dir, 'npx'), 0o755);
  writeFileSync(join(dir, 'npx.cmd'), '@echo off\r\necho %* >> "%~dp0calls.txt"\r\n');

  // The same three pages that scripts/make-live-check.js makes on the live site.
  const made = {};
  for (const visibility of ['public', 'unlisted', 'private']) {
    made[visibility] = (await character({ visibility })).id;
    await image({ parent: made[visibility], visibility });
  }
  unlisted = made.unlisted;
  writeFileSync(join(dir, 'live-check.json'), JSON.stringify({
    url: BASE,
    publicPage: `/c/${made.public}`,
    unlistedPage: `/c/${unlisted}`,
    unlistedShare: `/s/${await shareLink(unlisted)}/c/${unlisted}`,
    privatePage: `/c/${made.private}`,
    privateShareNoInclude: `/s/${await shareLink(made.private, { include_private: false })}/c/${made.private}`,
  }));
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

function liveCheck() {
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(path|cloudflare_.*|live_check_skip)$/i.test(k)));
  const r = spawnSync(process.execPath, [script], { cwd: dir, env: { ...env, PATH: dir }, encoding: 'utf8' });
  const calls = join(dir, 'calls.txt');
  return { status: r.status, out: r.stdout + r.stderr, rollbacks: existsSync(calls) ? readFileSync(calls, 'utf8') : '' };
}

test('The live check passes on a site that leaks nothing, and rolls nothing back.', () => {
  const { status, out, rollbacks } = liveCheck();
  expect(out).not.toContain('FAIL');
  expect(out).toContain('Live check passed.');
  expect(status).toBe(0);
  expect(rollbacks).toBe('');
});

test('When an unlisted page opens at its plain address, the live check fails and asks for a rollback.', async () => {
  await update(unlisted, { visibility: 'public' });
  const { status, out, rollbacks } = liveCheck();
  await update(unlisted, { visibility: 'unlisted' }); // before the checks below, so a failure leaves nothing public
  expect(out).toContain('FAIL  Unlisted page plain address is Not found');
  expect(status).toBe(1);
  expect(rollbacks).toContain('wrangler rollback --yes');
});
