// Starts the real app with `wrangler dev` (local D1 and R2, fresh state each run).
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const PORT = 8799;

export default async function setup() {
  const state = mkdtempSync(join(tmpdir(), 'gallery-test-'));
  const proc = spawn('npx', ['wrangler', 'dev', '--port', String(PORT), '--persist-to', state,
    '--var', 'OWNER_PASSWORD:test-owner-pw', '--var', 'SIGNING_SECRET:test-signing-secret',
    '--var', 'ALLOW_TEST_CLOCK:1', '--show-interactive-dev-session=false'],
    { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  let log = '';
  proc.stdout.on('data', (d) => (log += d));
  proc.stderr.on('data', (d) => (log += d));
  const deadline = Date.now() + 90000;
  for (;;) {
    try { await fetch(`http://127.0.0.1:${PORT}/`); break; } catch {}
    if (Date.now() > deadline || proc.exitCode !== null) { proc.kill(); throw new Error('wrangler dev did not start:\n' + log); }
    await new Promise((r) => setTimeout(r, 300));
  }
  return () => { proc.kill(); rmSync(state, { recursive: true, force: true }); };
}
