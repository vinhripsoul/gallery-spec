// Starts the real app with `wrangler dev` (local D1 and R2, fresh state each run).
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const PORT = 8799;

// Kill wrangler and its workerd children too, so a stale server never answers the next run.
// On Windows taskkill must finish before the state folder is removed, or workerd still holds its files (EPERM).
function stop(proc) {
  if (proc.exitCode !== null) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { stdio: 'ignore' });
  else try { process.kill(-proc.pid, 'SIGTERM'); } catch {}
}

export default async function setup() {
  try { await fetch(`http://127.0.0.1:${PORT}/`); throw new Error(`port ${PORT} is already in use: stop the old test server first`); }
  catch (e) { if (e.message.startsWith('port ')) throw e; }
  const state = mkdtempSync(join(tmpdir(), 'gallery-test-'));
  const proc = spawn('npx', ['wrangler', 'dev', '--port', String(PORT), '--persist-to', state,
    '--var', 'OWNER_PASSWORD:test-owner-pw', '--var', 'SIGNING_SECRET:test-signing-secret',
    '--var', 'ALLOW_TEST_CLOCK:1', '--show-interactive-dev-session=false'],
    { stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', shell: process.platform === 'win32', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  let log = '';
  proc.stdout.on('data', (d) => (log += d));
  proc.stderr.on('data', (d) => (log += d));
  const deadline = Date.now() + 90000;
  for (;;) {
    try { await fetch(`http://127.0.0.1:${PORT}/`); break; } catch {}
    if (Date.now() > deadline || proc.exitCode !== null) { stop(proc); throw new Error('wrangler dev did not start:\n' + log); }
    await new Promise((r) => setTimeout(r, 300));
  }
  return async () => {
    stop(proc);
    if (proc.exitCode === null) await new Promise((r) => { proc.once('exit', r); setTimeout(r, 5000); });
    // Leftover temp files are harmless; a slow file release must not fail a passing run.
    try { rmSync(state, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
    catch (e) { console.warn(`Could not remove test state folder ${state}: ${e.code}`); }
  };
}
