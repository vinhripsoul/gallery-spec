// Stage 6: logged-out check of the live site right after `npm run deploy` (runs as `postdeploy`).
// If any check fails, it rolls the Worker back to the previous version and exits with an error.
// Addresses come from live-check.json (not committed: it holds a share link). See docs/SETUP.md step 6.
import { readFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';

const CONFIG = 'live-check.json';
if (!existsSync(CONFIG)) {
  if (process.env.LIVE_CHECK_SKIP === '1') { console.warn('\nLIVE CHECK SKIPPED on purpose (LIVE_CHECK_SKIP=1).'); process.exit(0); }
  console.error(`\nLIVE CHECK NOT SET UP: ${CONFIG} not found, so this deploy was not checked. Create it (docs/SETUP.md step 6).` +
    '\nOnly for the very first deploy, before test pages exist: set LIVE_CHECK_SKIP=1.');
  process.exit(1);
}
const { url, publicPage, unlistedPage, unlistedShare, privatePage, privateShareNoInclude } = JSON.parse(readFileSync(CONFIG, 'utf8'));
const idOf = (p) => p.split('/').pop();
const get = async (p) => {
  const r = await fetch(new URL(p, url), { headers: { 'cache-control': 'no-cache' }, redirect: 'manual' });
  return { status: r.status, html: await r.text(), robots: r.headers.get('x-robots-tag') || '' };
};
const noindex = (r) => r.robots.includes('noindex') || /<meta name="robots" content="noindex">/.test(r.html);

const results = [];
const check = (name, ok) => { results.push([name, !!ok]); };
try {
  const [home, sitemap, rss] = await Promise.all(['/', '/sitemap.xml', '/rss.xml'].map(get));
  const lists = home.html + sitemap.html + rss.html;

  const imgsOf = (html) => [...html.matchAll(/src="([^"]*\/i\/[^"]*)"/g)].map((m) => m[1].replaceAll('&amp;', '&'));
  const imgId = (u) => new URL(u, url).pathname.split('/')[2];

  const pub = await get(publicPage);
  const pubImgs = imgsOf(pub.html);
  check('Public page shows at least one image', pubImgs.length > 0);
  check('Public page never links an original', pubImgs.every((u) => !u.includes('/original')));
  if (pubImgs[0]) check('Original of a public image is Not found for visitors', (await get(`/i/${imgId(pubImgs[0])}/original`)).status === 404);
  check('Public page loads', pub.status === 200);
  check('Public page has no noindex', !noindex(pub));
  check('Public page is in the sitemap', sitemap.html.includes(idOf(publicPage)));

  check('Unlisted page plain address is Not found', (await get(unlistedPage)).status === 404);
  const shared = await get(unlistedShare);
  check('Unlisted page loads through its share link', shared.status === 200);
  check('Unlisted page through share link has noindex', noindex(shared));
  const imgs = imgsOf(shared.html);
  check('Unlisted page through share link never links an original', imgs.every((u) => !u.includes('/original')));
  check('Unlisted page images use signed addresses', imgs.length > 0 && imgs.every((u) => /[?&]sig=/.test(u)));
  if (imgs[0]) check('Unlisted image plain address is Not found', (await get(`/i/${imgId(imgs[0])}/display`)).status === 404);
  check('Unlisted page absent from homepage, sitemap, RSS', !lists.includes(idOf(unlistedPage)));

  check('Private page plain address is Not found', (await get(privatePage)).status === 404);
  check('Private page is Not found through a share link without "include private"', (await get(privateShareNoInclude)).status === 404);
  check('Private page absent from homepage, sitemap, RSS', !lists.includes(idOf(privatePage)));
  check('Made-up address is Not found', (await get('/c/does-not-exist')).status === 404);
} catch (e) {
  check(`Site reachable (${e.message})`, false);
}

for (const [name, ok] of results) console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}`);
if (results.every(([, ok]) => ok)) { console.log('\nLive check passed.'); process.exit(0); }

console.error('\nLive check FAILED. Rolling back to the previous version...');
const rb = spawnSync('npx', ['wrangler', 'rollback', '--yes', '--message', 'Automatic rollback: live check failed'],
  { stdio: 'inherit', shell: process.platform === 'win32' });
console.error(rb.status === 0 ? 'Rolled back. The live site is on the previous version.' :
  'ROLLBACK FAILED. Roll back now in the Cloudflare dashboard: Workers > character-gallery > Deployments > ... > Rollback.');
process.exit(1);
