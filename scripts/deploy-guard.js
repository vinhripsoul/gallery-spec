// Runs before `npm run deploy`: only a clean copy of origin/main may be deployed,
// so what goes live is exactly what passed CI and review. Then the leak gate and all tests run again.
import { execFileSync } from 'node:child_process';
const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).trim();
const fail = (m) => { console.error(`\nDeploy stopped: ${m}`); process.exit(1); };

git('fetch', 'origin', 'main');
if (git('status', '--porcelain')) fail('there are uncommitted changes. Commit or discard them first.');
if (git('rev-parse', 'HEAD') !== git('rev-parse', 'origin/main')) fail('this is not the latest main. Run `git checkout main && git pull` first.');
console.log('Deploy guard: clean copy of origin/main.');
