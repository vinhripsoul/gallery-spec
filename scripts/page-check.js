// `npm run test:pages`: opens the real pages in a real browser and checks what a person would see.
// Starts the local site with a fresh database and made-up art, then goes through the pages logged out and
// logged in, at a phone and a desktop width, and then through every other rule in page-check-rules.js.
// Screenshots go to page-check/ (git ignores it). Fails if a check fails, or if a numbered rule has no check.
// Numbers are statements in ACCEPTANCE-visibility.md; L numbers are scenarios in specs/login-sessions.md.
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { startServer } from '../test/global-setup.js';
import { BASE, login, folder, character, outfit, update, relate, shareLink, uid } from '../test/helpers.js';
import { checkRules } from './page-check-rules.js';

const OUT = 'page-check';
const PASSWORD = 'test-owner-pw'; // the throwaway value the tests use
const SIZES = {
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  desktop: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2 },
};

let chromium;
// require, not import: the cloud workspace has Playwright outside this project, and only require looks there.
try { ({ chromium } = createRequire(import.meta.url)('playwright')); }
catch {
  console.error('Page check did not run: Playwright is not installed here. It is available in the Claude cloud workspace (see TOOLS.md).');
  process.exit(1);
}

const results = [];
async function check(where, name, fn) {
  let problem = '';
  try { const got = await fn(); if (got !== true) problem = `got ${JSON.stringify(got)}`; }
  catch (e) { problem = e.message.split('\n')[0]; }
  results.push({ where, name, problem });
  console.log(`${problem ? 'FAIL' : 'pass'}  ${where}  ${name}${problem ? `: ${problem}` : ''}`);
}

// ---------- made-up art and characters ----------
// Returns upload(parent id, title, [width, height, background, figure], visibility) -> { id, title, bytes }.
async function painter(browser) {
  const tab = await browser.newPage();
  const art = async (w, h, bg, fg) => Buffer.from(await tab.evaluate(([w, h, bg, fg]) => {
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
    const g = c.getContext('2d'), s = Math.min(w, h);
    g.fillStyle = bg; g.fillRect(0, 0, w, h); g.fillStyle = fg;
    g.beginPath(); g.arc(w / 2, h * 0.38, s * 0.14, 0, 7); g.fill();
    g.beginPath(); g.ellipse(w / 2, h * 0.95, s * 0.32, h * 0.38, 0, Math.PI, 0); g.fill();
    return c.toDataURL('image/png').split(',')[1];
  }, [w, h, bg, fg]), 'base64');
  return async (parent, title, size, visibility = 'public') => {
    const bytes = await art(...size);
    const r = await fetch(`${BASE}/api/images?${new URLSearchParams({ parent_id: parent, title, visibility })}`,
      { method: 'POST', headers: { cookie: await login(), 'content-type': 'image/png' }, body: bytes });
    if (!r.ok) throw new Error(`upload failed: ${r.status}`);
    return { id: (await r.json()).id, title, bytes };
  };
}
async function seed(upload) {
  const cast = await folder({ title: 'Sample cast', visibility: 'public' });
  const person = async (title, visibility, bg, fg) => {
    const c = await character({ parent: cast.id, title, visibility, tags: ['sample', 'fantasy'] });
    await update(c.id, { cover_image_id: (await upload(c.id, `${title} portrait`, [800, 1000, bg, fg])).id });
    await upload(c.id, `${title} full body`, [600, 1100, fg, bg]);
    await upload(c.id, `${title} ref sheet`, [1400, 800, '#efece6', fg]);
    return c;
  };
  const world = {
    cast,
    public: await person('Ash', 'public', '#c4a08c', '#6e5243'),
    unlisted: await person('Mira', 'unlisted', '#96aac8', '#475a78'),
    private: await person('Davin', 'private', '#aac096', '#56694a'),
    friend: await person('Bram', 'public', '#b4a0c8', '#5a4a6e'),
  };
  const ash = world.public.id;
  world.wip = (await upload(ash, 'Ash WIP', [800, 800, '#888888', '#333333'], 'private')).id;
  const coat = await outfit({ parent: ash, title: 'Winter coat', visibility: 'public' });
  await upload(coat.id, 'Ash in a coat', [800, 1000, '#dfe6ea', '#4a5a66']);
  const secret = await outfit({ parent: ash, title: 'Secret disguise', visibility: 'private' });
  await upload(secret.id, 'Ash disguised', [800, 1000, '#333333', '#999999']);
  await relate(ash, world.friend.id, 'older sister');
  await relate(ash, world.unlisted.id, 'rival');
  await relate(ash, world.private.id, 'former captain');
  world.link = await shareLink(world.unlisted.id);
  return world;
}

// ---------- one pass through the site at one width ----------
async function visit(browser, size, world) {
  const ctx = await browser.newContext(SIZES[size]);
  const outside = [];
  await ctx.route('**/*', (r) => {
    if (new URL(r.request().url()).origin === BASE) return r.continue();
    outside.push(r.request().url());
    return r.abort();
  });
  const tab = await ctx.newPage();
  const plain = (k) => `/c/${world[k].id}`;
  const text = () => tab.locator('body').innerText();
  const open = async (path) => {
    const res = await tab.goto(BASE + path, { waitUntil: 'load' });
    return { status: res.status(), robots: res.headers()['x-robots-tag'] || '', html: await tab.content() };
  };
  const raw = async (path) => (await ctx.request.get(BASE + path)).text(); // for files a browser would not draw
  const shot = (name) => tab.screenshot({ path: `${OUT}/${size}-${name}.png`, fullPage: true });
  const looksRight = (where) => check(where, 'Layout: every image loaded and nothing runs off the side', () => tab.evaluate(() => {
    const broken = [...document.images].filter((i) => !i.complete || !i.naturalWidth).length;
    const over = document.documentElement.scrollWidth - window.innerWidth;
    return (!broken && over <= 0) || { broken, over };
  }));
  const shows = async (title, images) => {
    const got = { title: await tab.locator('h1').innerText(), images: await tab.locator('ul.gallery img').count() };
    return (got.title === title && got.images === images) || got;
  };
  const sameAsMadeUp = async (path, made) => {
    const got = await open(path);
    return (got.status === 404 && got.html === made.html) || { status: got.status };
  };
  const submit = async (button) => { await Promise.all([tab.waitForNavigation({ waitUntil: 'load' }), tab.getByRole('button', { name: button, exact: true }).click()]); };

  // Logged out
  let at = `${size}, logged out`;
  const made = await open(`/c/${uid('made-up')}`);
  let res = await open(plain('public'));
  await shot('logged-out-public');
  await check(at, '1. Public page loads', async () => res.status === 200 && shows('Ash', 4));
  await check(at, '2. Public page has no noindex and is in the sitemap', async () =>
    !/noindex/.test(res.robots + res.html) && (await raw('/sitemap.xml')).includes(plain('public')));
  await check(at, '15. Private image and private outfit are hidden, the rest still shows', () =>
    !res.html.includes(world.wip) && !/Secret disguise|Ash WIP/.test(res.html) && res.html.includes('Winter coat'));
  await check(at, '18. Hidden related characters are gone, the visible one stays', () =>
    /older sister/.test(res.html) && !/rival|former captain/.test(res.html));
  await check(at, '19. No hidden name anywhere on the page', () => !/Mira|Davin/.test(res.html));
  await check(at, '20. Public images use plain addresses that a browser may cache', async () => {
    const all = await tab.locator('ul.gallery a').evaluateAll((links) => links.map((a) => a.href));
    const cacheable = await Promise.all(all.map(async (u) => /public/.test((await ctx.request.get(u)).headers()['cache-control'])));
    return (all.length === 4 && all.every((u) => !u.includes('sig=')) && cacheable.every(Boolean)) || { all, cacheable };
  });
  await looksRight(`${at}, public`);
  await check(at, '4. Unlisted page is the same Not found as a made-up address', () => sameAsMadeUp(plain('unlisted'), made));
  await shot('logged-out-unlisted');
  await check(at, '8. Private page is the same Not found as a made-up address', () => sameAsMadeUp(plain('private'), made));
  await shot('logged-out-private');
  for (const [what, path] of [['homepage', '/'], ['search', '/search?q=a'], ['tag page', '/tag/sample'], ['folder', `/f/${world.cast.id}`]]) {
    await check(at, `3 and 7. The ${what} lists the public characters only`, async () => {
      await open(path);
      const names = (await tab.locator('ul.grid span').allInnerTexts()).join();
      return names === 'Ash,Bram' || names;
    });
  }
  await check(at, '7. The folder count leaves out hidden characters', async () => /\b2 items/i.test(await text()));
  await check(at, '3 and 7. The sitemap and RSS list the public characters only', async () => {
    const files = [await raw('/sitemap.xml'), await raw('/rss.xml')];
    const has = (k) => files.map((f) => f.includes(plain(k)));
    return [...has('public'), ...has('friend')].every(Boolean) && ![...has('unlisted'), ...has('private')].some(Boolean) && !/Mira|Davin/.test(files.join());
  });
  await check(at, '7 and 19. "Next" skips the hidden characters', async () => {
    await open(plain('public'));
    await Promise.all([tab.waitForNavigation({ waitUntil: 'load' }), tab.locator('a[rel=next]').click()]);
    return (await tab.locator('h1').innerText()) === 'Bram' && (await tab.locator('a[rel=prev]').innerText()) === 'Previous: Ash';
  });
  res = await open(`/s/${world.link}${plain('unlisted')}`);
  await shot('logged-out-unlisted-by-share-link');
  await check(at, '5. Unlisted page loads through its share link', async () => res.status === 200 && shows('Mira', 3));
  await check(at, '6. A page opened through a share link has noindex', () => /noindex/.test(res.robots) && /name="robots" content="noindex"/.test(res.html));
  await looksRight(`${at}, share link`);

  // Logging in through the form
  res = await open('/login');
  await shot('logged-out-login');
  await check(at, 'L1. One password box, a "Log in" button and noindex', async () =>
    (await tab.locator('input[type=password]').count()) === 1 && (await tab.getByRole('button', { name: 'Log in', exact: true }).count()) === 1 && /noindex/.test(res.robots));
  await tab.fill('input[type=password]', 'wrong');
  await submit('Log in');
  await shot('logged-out-login-wrong-password');
  await check(at, 'L2. A wrong password says so and opens nothing', async () =>
    (await tab.getByText('Wrong password').isVisible()) && sameAsMadeUp(plain('private'), made));
  await open('/login');
  await tab.fill('input[type=password]', PASSWORD);
  await submit('Log in');

  // Logged in
  at = `${size}, logged in`;
  await check(at, 'L3. The right password lands on the homepage', () => tab.url() === `${BASE}/` || tab.url());
  for (const [k, title, images] of [['public', 'Ash', 6], ['unlisted', 'Mira', 3], ['private', 'Davin', 3]]) {
    res = await open(plain(k));
    await shot(`logged-in-${k}`);
    await check(at, `11. The owner sees the ${k} page and all its images`, async () => res.status === 200 && shows(title, images));
    await looksRight(`${at}, ${k}`);
  }
  await open('/login');
  await shot('logged-in-login');
  await check(at, 'L8. "Log out" and "Log out on all devices" replace the form', async () =>
    (await tab.locator('input[type=password]').count()) === 0 && (await tab.getByRole('button').allInnerTexts()).join() === 'Log out,Log out on all devices');
  await submit('Log out');
  at = `${size}, after logging out`;
  await check(at, 'L9 and L12. The private page is Not found again', () => sameAsMadeUp(plain('private'), made));
  await check(at, 'L14. The public page still loads', async () => (await open(plain('public'))).status === 200 && shows('Ash', 4));
  await check(size, 'The pages asked no other website for anything', () => outside.length === 0 || outside);
  await ctx.close();
}

// ---------- run ----------
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT);
const stopServer = await startServer(); // with the test clock, so the rules about time can be checked
process.once('SIGINT', async () => { await stopServer(); process.exit(130); });
let browser;
try {
  browser = await chromium.launch();
  const upload = await painter(browser);
  const world = await seed(upload);
  // A part that stops halfway is one failed check, and the other parts still run.
  const part = (name, run) => run().catch((e) => check(name, 'Ran to the end', () => { throw e; }));
  await Promise.all(Object.keys(SIZES).map((size) => part(size, () => visit(browser, size, world))));
  await part('rules', () => checkRules({ browser, check, upload, sizes: SIZES, out: OUT, password: PASSWORD }));
} finally {
  await browser?.close();
  await stopServer();
}
const failed = results.filter((r) => r.problem);
// Every numbered rule needs at least one check whose name starts with its number, such as "3 and 7. ..." or "L9. ...".
const numbersOf = (name) => name.match(/^(L?\d+(?: and L?\d+)*)\. /)?.[1].split(' and ') ?? [];
const checked = new Set(results.flatMap((r) => numbersOf(r.name)));
const rules = [...readFileSync('ACCEPTANCE-visibility.md', 'utf8').matchAll(/^(\d+)\. /gm), ...readFileSync('specs/login-sessions.md', 'utf8').matchAll(/^\*\*(L\d+)\. /gm)].map((m) => m[1]);
const missing = rules.filter((n) => !checked.has(n));
console.log(`\nNumbered rules with a check: ${rules.length - missing.length} of ${rules.length}.${missing.length ? ` Missing: ${missing.join(', ')}` : ''}`);
console.log(`Page check: ${results.length - failed.length} of ${results.length} checks passed. Screenshots: ${OUT}/`);
if (failed.length || missing.length || !rules.length) process.exitCode = 1;
