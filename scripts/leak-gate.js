// Hard gate for the visibility tests. Fails unless every numbered line in
// ACCEPTANCE-visibility.md has a test with the same number and wording, and every one of them ran and passed.
// A skipped, deleted, renamed or `.only`-filtered test fails the gate.
// With LEAK_GATE_BASE=<git ref> (CI sets origin/main), every statement on that ref must also still be present
// word for word, so a PR can't drop a statement from both the list and the tests. New statements are fine.
import { spawnSync, execFileSync } from 'node:child_process';
import { readFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const FILE = 'test/visibility.e2e.test.js';
const norm = (s) => s.replace(/\s+/g, ' ').trim();

const statements = (text) => {
  const map = new Map();
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^(\d+)\.\s+(.*)$/);
    if (m) map.set(Number(m[1]), norm(m[2]));
  }
  return map;
};
const expected = statements(readFileSync('ACCEPTANCE-visibility.md', 'utf8'));
if (expected.size === 0) fail('no numbered statements found in ACCEPTANCE-visibility.md');
const base = process.env.LEAK_GATE_BASE;
if (base) {
  const baseList = statements(execFileSync('git', ['show', `${base}:ACCEPTANCE-visibility.md`], { encoding: 'utf8' }));
  const gone = [...baseList].filter(([n, text]) => expected.get(n) !== text).map(([n]) => n);
  if (gone.length) fail(`statements removed or reworded compared with ${base}: ${gone.join(', ')}. Changing the list needs the owner's explicit OK.`);
}

const dir = mkdtempSync(join(tmpdir(), 'leak-gate-'));
const out = join(dir, 'result.json');
const run = spawnSync('npx', ['vitest', 'run', FILE, '--reporter=default', '--reporter=json', `--outputFile.json=${out}`],
  { stdio: 'inherit', shell: process.platform === 'win32' });
let result;
try { result = JSON.parse(readFileSync(out, 'utf8')); } catch { fail(`vitest wrote no result (exit ${run.status})`); }
rmSync(dir, { recursive: true, force: true });

const passed = new Map();
const problems = [];
for (const file of result.testResults) for (const t of file.assertionResults) {
  const m = t.title.match(/^(\d+)\.\s+(.*)$/);
  if (!m) { problems.push(`unnumbered test: "${t.title}"`); continue; }
  if (t.status === 'passed') passed.set(Number(m[1]), norm(m[2]));
  else problems.push(`${m[1]}. ${t.status}`);
}
for (const [n, text] of expected) {
  const got = passed.get(n);
  if (got === undefined) problems.push(`${n}. did not pass (missing, skipped or failed)`);
  else if (got !== text) problems.push(`${n}. test name differs from ACCEPTANCE-visibility.md`);
}
if (run.status !== 0) problems.push(`vitest exited with ${run.status}`);
if (problems.length) fail(problems.join('\n'));
console.log(`\nLeak gate passed: all ${expected.size} visibility statements ran and passed.`);

function fail(msg) { console.error(`\nLeak gate FAILED:\n${msg}`); process.exit(1); }
