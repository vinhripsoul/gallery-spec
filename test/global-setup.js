// Starts the real app with `wrangler dev` (local D1 and R2, fresh state each run).
import { spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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

// `testClock: false` starts the app the way the live site runs: a visitor's `x-test-now` header must do nothing.
export async function startServer({ port = PORT, testClock = true, password = 'test-owner-pw' } = {}) {
  // Every request has a timeout: a half-dead old server can accept a connection and never answer.
  const ping = () => fetch(`http://127.0.0.1:${port}/`, { signal: AbortSignal.timeout(3000) });
  const inUse = `port ${port} is already in use by an old test server. Restart the PC, or stop the process listening on ${port}.`;
  try { await ping(); throw new Error(inUse); }
  catch (e) { if (e.message === inUse || e.name === 'TimeoutError') throw new Error(inUse); }
  const state = mkdtempSync(join(tmpdir(), 'gallery-test-'));
  const vars = join(state, 'vars.env'); // a file, because a command line can garble emoji on Windows
  writeFileSync(vars, `OWNER_PASSWORD="${password}"\n`);
  const proc = spawn('npx', ['wrangler', 'dev', '--port', String(port), '--persist-to', state,
    '--env-file', vars, '--var', 'SIGNING_SECRET:test-signing-secret',
    ...(testClock ? ['--var', 'ALLOW_TEST_CLOCK:1'] : []), '--show-interactive-dev-session=false'],
    { stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32', shell: process.platform === 'win32', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  let log = '';
  proc.stdout.on('data', (d) => (log += d));
  proc.stderr.on('data', (d) => (log += d));
  const deadline = Date.now() + 90000;
  for (;;) {
    try { await ping(); break; } catch {}
    if (Date.now() > deadline || proc.exitCode !== null) { stop(proc); throw new Error('wrangler dev did not start:\n' + log); }
    await new Promise((r) => setTimeout(r, 300));
  }
  const shutDown = async () => {
    stop(proc);
    if (proc.exitCode === null) await new Promise((r) => { proc.once('exit', r); setTimeout(r, 5000); });
    // Leftover temp files are harmless; a slow file release must not fail a passing run.
    try { rmSync(state, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
    catch (e) { console.warn(`Could not remove test state folder ${state}: ${e.code}`); }
  };
  return Object.assign(shutDown, { state });
}

export default async (project) => {
  const shutDown = await startServer();
  project.provide('state', shutDown.state); // where the test database lives
  return shutDown;
};
