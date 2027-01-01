// What someone with no login can try, beyond the statements in ACCEPTANCE-visibility.md.
// From the outsider probe of 1 Jan 2027.
import { describe, test, expect, beforeAll, afterAll } from 'vitest';
import { PORT, startServer } from './global-setup.js';
import {
  BASE, uid, folder, character, outfit, image, getItem, update, shareLink,
  get, expectNotFound, imgSrcs, urlsFor, MIN, now,
} from './helpers.js';
import { Browser, formWith, passwordBoxes } from './browser.js';

const PASSWORD = 'test-owner-pw';
const MADE_UP = '0'.repeat(32);
const variantOf = (u) => u.split('/')[3].split('?')[0];

// Any request, with no login unless a cookie is passed in `headers`.
async function send(path, { method = 'GET', headers = {}, body, base = BASE } = {}) {
  const r = await fetch(base + path, { method, headers, body, redirect: 'manual' });
  return { status: r.status, headers: r.headers, text: await r.text() };
}
const sendJson = (method, path, body, headers = {}, base = BASE) =>
  send(path, { base, method, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });

// A different made-up network address for each test, so one test's wrong guesses never block another's.
let nextIp = 1;
const freshIp = () => `198.51.100.${nextIp++}`;
const tryLogin = (password, ip, at) =>
  sendJson('POST', '/api/login', { password }, { 'cf-connecting-ip': ip, ...(at ? { 'x-test-now': String(at) } : {}) });
const guessWrong = async (ip, times, at) => {
  const out = [];
  for (let i = 0; i < times; i++) out.push((await tryLogin(`wrong-${i}`, ip, at)).status);
  return out;
};

describe('Password guessing', () => {
  test('After 5 wrong passwords, a 6th try from the same address is refused, even with the right password.', async () => {
    const ip = freshIp();
    expect(await guessWrong(ip, 5)).toEqual([401, 401, 401, 401, 401]);
    const res = await tryLogin(PASSWORD, ip);
    expect(res.status).toBe(429);
    expect(res.headers.get('set-cookie')).toBeNull();
    const wait = Number(res.headers.get('retry-after'));
    expect(wait).toBeGreaterThan(14 * 60);
    expect(wait).toBeLessThanOrEqual(15 * 60);
  });

  test('The right password works again 15 minutes after the first wrong one, however often it was tried meanwhile.', async () => {
    const ip = freshIp();
    const start = now();
    await guessWrong(ip, 5, start);
    expect(await guessWrong(ip, 3, start + 14 * MIN)).toEqual([429, 429, 429]);
    expect((await tryLogin(PASSWORD, ip, start + 15 * MIN)).status).toBe(200);
  });

  test('Guesses sent all at once do not get past the limit.', async () => {
    const ip = freshIp();
    const answers = await Promise.all(Array.from({ length: 20 }, (_, i) => tryLogin(`wrong-${i}`, ip)));
    expect(answers.filter((r) => r.status === 401)).toHaveLength(5);
    expect(answers.filter((r) => r.status === 429)).toHaveLength(15);
  });

  test('Someone else guessing wrong does not lock the owner out.', async () => {
    await guessWrong(freshIp(), 6);
    expect((await tryLogin(PASSWORD, freshIp())).status).toBe(200);
  });

  test('Logging in clears earlier wrong tries.', async () => {
    const ip = freshIp();
    await guessWrong(ip, 4);
    expect((await tryLogin(PASSWORD, ip)).status).toBe(200);
    expect(await guessWrong(ip, 5)).toEqual([401, 401, 401, 401, 401]);
  });

  test('Addresses in one home IPv6 network share the limit.', async () => {
    const wrong = [];
    for (let i = 1; i <= 6; i++) wrong.push((await tryLogin('wrong', `2001:db8:1:2::${i}`)).status);
    expect(wrong).toEqual([401, 401, 401, 401, 401, 429]);
    expect((await tryLogin('wrong', '2001:db8:1:3::1')).status).toBe(401);
  });

  test('A shortened IPv6 address counts as the same network as its long form, and not as a neighbouring one.', async () => {
    expect(await guessWrong('2001::5:a:b:c:d', 5)).toEqual([401, 401, 401, 401, 401]);
    expect((await tryLogin('wrong', '2001:0:0:5::1')).status).toBe(429);
    expect((await tryLogin('wrong', '2001::6:a:b:c:d')).status).toBe(401);
  });

  // A browser lets any website send these types to another site, but not JSON.
  test("Another website cannot use up the owner's tries from the owner's browser.", async () => {
    const ip = freshIp();
    for (const type of ['text/plain', 'application/x-www-form-urlencoded', 'multipart/form-data', undefined]) {
      for (let i = 0; i < 2; i++) {
        const headers = { 'cf-connecting-ip': ip, ...(type ? { 'content-type': type } : {}) };
        const res = await send('/api/login', { method: 'POST', headers, body: type ? JSON.stringify({ password: PASSWORD }) : undefined });
        expect([res.status, res.headers.get('set-cookie')], String(type)).toEqual([401, null]);
      }
    }
    expect((await tryLogin(PASSWORD, ip)).status).toBe(200);
  });
});

describe('Password guessing on the login page', () => {
  const browserAt = (ip) => Object.assign(new Browser(), { ip });
  const logInByForm = async (browser, password, at) => browser.press(formWith(await browser.open('/login', { at }), 'Log in'), { password }, { at });
  // The login form posted straight to the site, as a page on `origin` would make a browser do.
  const postForm = (password, ip, origin) => send('/login', { method: 'POST', body: new URLSearchParams({ password }).toString(),
    headers: { 'content-type': 'application/x-www-form-urlencoded', 'cf-connecting-ip': ip, ...(origin ? { origin } : {}) } });

  test('After 5 wrong passwords the form says how long to wait, even for the right password, and works again afterwards.', async () => {
    const browser = browserAt(freshIp());
    const start = now();
    for (let i = 0; i < 5; i++) {
      const res = await logInByForm(browser, `wrong-${i}`, start);
      expect(res.status).toBe(401);
      expect(res.text).toContain('Wrong password');
    }
    const res = await logInByForm(browser, PASSWORD, start + 5 * MIN);
    expect(res.status).toBe(429);
    expect(res.text).toContain('Try again in 10 minutes');
    expect(res.text).not.toContain('Wrong password');
    expect(Number(res.headers.get('retry-after'))).toBe(10 * 60);
    expect(passwordBoxes(res)).toHaveLength(1);
    expect(browser.cookie).toBeNull();
    await logInByForm(browser, PASSWORD, start + 15 * MIN);
    expect(browser.cookie).toBeTruthy();
  });

  test('The form and the login request share one count.', async () => {
    const ip = freshIp();
    await guessWrong(ip, 3);
    const statuses = [];
    for (let i = 0; i < 3; i++) statuses.push((await postForm('wrong', ip)).status);
    expect(statuses).toEqual([401, 401, 429]);
    expect((await tryLogin(PASSWORD, ip)).status).toBe(429);
  });

  test("A form on another website is refused and does not use up the owner's tries.", async () => {
    const ip = freshIp();
    for (const origin of ['https://evil.example', 'null', 'http://127.0.0.1:1']) {
      for (let i = 0; i < 2; i++) {
        const res = await postForm(PASSWORD, ip, origin);
        expect([res.status, res.headers.get('set-cookie')], origin).toEqual([403, null]);
      }
    }
    expect((await postForm(PASSWORD, ip, BASE)).status).toBe(303);
  });

  test('Another website cannot show the login page inside its own page.', async () => {
    for (const res of [await get('/login'), await postForm('wrong', freshIp())]) {
      expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
    }
  });

  test('A browser that is already logged in keeps working while its address is refused.', async () => {
    const browser = browserAt(freshIp());
    await logInByForm(browser, PASSWORD);
    await guessWrong(browser.ip, 6);
    const c = await character({ visibility: 'private' });
    expect((await browser.open(`/c/${c.id}`)).status).toBe(200);
  });
});

describe('Broken requests', () => {
  test('A broken tag address gives the same Not found as a made-up page.', async () => {
    for (const path of ['/tag/%', '/tag/%E0%A4%A', '/tag/%zz']) await expectNotFound(await get(path));
  });

  test('A login request without a readable password is refused, not crashed.', async () => {
    for (const body of ['null', '[]', '"text"', '{', '']) {
      const res = await send('/api/login', { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': freshIp() }, body });
      expect(res.status, body).toBe(401);
    }
  });
});

describe('Pages and lists', () => {
  test('Hidden folders and outfits give a visitor Not found at their plain address.', async () => {
    const c = await character({ visibility: 'public' });
    for (const visibility of ['unlisted', 'private']) {
      const f = await folder({ visibility });
      const o = await outfit({ parent: c.id, visibility });
      await expectNotFound(await get(`/f/${f.id}`));
      await expectNotFound(await get(`/o/${o.id}`));
    }
  });

  test('Hidden folders, outfits and images are not in the sitemap, and images never are.', async () => {
    const f = await folder({ visibility: 'public' });
    const c = await character({ parent: f.id, visibility: 'public' });
    const shown = await outfit({ parent: c.id, visibility: 'public' });
    const absent = [await image({ parent: c.id, visibility: 'public' })];
    for (const visibility of ['unlisted', 'private']) {
      absent.push(await folder({ parent: f.id, visibility }), await outfit({ parent: c.id, visibility }), await image({ parent: c.id, visibility }));
    }
    const sitemap = (await get('/sitemap.xml')).text;
    for (const it of [f, c, shown]) expect(sitemap).toContain(it.id);
    for (const it of absent) expect(sitemap).not.toContain(it.id);
  });

  test('A hidden cover shows the fallback on search and tag pages.', async () => {
    const tag = uid('tag');
    const c = await character({ visibility: 'public', tags: [tag] });
    const hidden = await image({ parent: c.id, visibility: 'private' });
    await update(c.id, { cover_image_id: hidden.id });
    for (const path of [`/search?q=${c.title}`, `/tag/${tag}`]) {
      const html = (await get(path)).text;
      expect(html, path).toContain(c.title);
      expect(html, path).not.toContain(hidden.id);
      expect(imgSrcs(html)[0], path).toMatch(/fallback/);
    }
  });

  test('A tag used only by hidden items looks the same as a tag nobody used.', async () => {
    const [used, unused] = [uid('tag'), uid('tag')];
    for (const visibility of ['unlisted', 'private']) await character({ visibility, tags: [used] });
    const [a, b] = [await get(`/tag/${used}`), await get(`/tag/${unused}`)];
    expect(a.status).toBe(b.status);
    expect(a.text.replaceAll(used, 'TAG')).toBe(b.text.replaceAll(unused, 'TAG'));
  });
});

describe('Image addresses', () => {
  test('The plain watermarked address gives Not found for every image.', async () => {
    const c = await character({ visibility: 'public' });
    for (const visibility of ['public', 'unlisted', 'private']) {
      const img = await image({ parent: c.id, visibility });
      await expectNotFound(await get(`/i/${img.id}/watermarked`));
    }
  });

  test('A signed address cannot be edited to open another image, another size or the original.', async () => {
    const c = await character({ visibility: 'unlisted' });
    const a = await image({ parent: c.id, visibility: 'unlisted' });
    const b = await image({ parent: c.id, visibility: 'unlisted' });
    const html = (await get(`/s/${await shareLink(c.id)}/c/${c.id}`)).text;
    const display = urlsFor(html, a.id).find((u) => variantOf(u) === 'display');
    expect((await get(display)).status).toBe(200);
    const edited = [display.replace(a.id, b.id), display.replace(/([?&]s=)[^&]+/, '$1o'),
      ...['thumb', 'original', 'watermarked'].map((v) => display.replace('/display', `/${v}`))];
    for (const u of edited) {
      expect(u).not.toBe(display);
      await expectNotFound(await get(u));
    }
  });

  test('Misspelled addresses and partial downloads of a hidden image give Not found.', async () => {
    const c = await character({ visibility: 'public' });
    const { id } = await image({ parent: c.id, visibility: 'private' });
    for (const path of [`/i/${id}`, `/i/${id}/`, `/i/${id}/full`, `/i/${id}/display.webp`, `/I/${id}/display`, `/i/${id}/%64isplay`,
      `/display/${id}`, `/original/${id}`, `/i/${id}/display?sig=`, `/i/${id}/display?exp=9999999999&s=o&sig=${'0'.repeat(64)}`]) {
      await expectNotFound(await get(path));
    }
    for (const headers of [{ range: 'bytes=0-10' }, { 'if-none-match': '*' }]) await expectNotFound(await send(`/i/${id}/display`, { headers }));
  });
});

describe('Telling hidden from made-up', () => {
  // `date` is the clock, not the item.
  const answer = (r) => [r.status, r.text, [...r.headers].filter(([k]) => k !== 'date').sort()];

  test('Every kind of request gets the same answer, headers included, for a hidden item and a made-up one.', async () => {
    const c = await character({ visibility: 'private' });
    const img = await image({ parent: c.id, visibility: 'private' });
    for (const method of ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']) {
      for (const [hidden, madeUp] of [[`/c/${c.id}`, `/c/${MADE_UP}`], [`/i/${img.id}/display`, `/i/${MADE_UP}/display`]]) {
        const res = await send(hidden, { method });
        expect(res.status, `${method} ${hidden}`).toBe(404);
        expect(answer(res), `${method} ${hidden}`).toEqual(answer(await send(madeUp, { method })));
      }
    }
  });
});

describe('Owner only', () => {
  test('Reading, adding or changing items without login is refused the same way for hidden and made-up ones, and saves nothing.', async () => {
    const c = await character({ visibility: 'private' });
    const title = uid('Sneaky');
    const tries = [['GET', `/api/items/${c.id}`], ['GET', `/api/items/${MADE_UP}`], ['PATCH', `/api/items/${c.id}`, { visibility: 'public' }],
      ['POST', '/api/items', { kind: 'character', title, visibility: 'public' }], ['POST', `/api/images?parent_id=${c.id}&visibility=public`, {}],
      ['POST', '/api/relationships', { from_id: c.id, to_id: c.id, label: 'x' }]];
    for (const [method, path, body] of tries) {
      const res = await sendJson(method, path, body);
      expect([res.status, res.text], `${method} ${path}`).toEqual([401, '{"error":"login required"}']);
    }
    expect((await getItem(c.id)).visibility).toBe('private');
    expect((await get('/')).text).not.toContain(title);
  });

  test('A forged login cookie counts as no login.', async () => {
    const c = await character({ visibility: 'private' });
    for (const value of ['owner', '1', 'a', '0'.repeat(64), 'f'.repeat(64)]) {
      const headers = { cookie: `session=${value}` };
      await expectNotFound(await send(`/c/${c.id}`, { headers }));
      expect((await send(`/api/items/${c.id}`, { headers })).status, value).toBe(401);
    }
  });

  test('Site files are not served.', async () => {
    for (const path of ['/.env', '/.dev.vars', '/.git/config', '/wrangler.toml', '/package.json', '/src/index.js', '/index.js.map', '/live-check.json']) {
      await expectNotFound(await get(path));
    }
  });
});

describe('Run like the live site, without the test clock', () => {
  const port = PORT + 1;
  const base = `http://127.0.0.1:${port}`;
  const emojiPassword = 'art 🎨 é pass';
  let stop;
  beforeAll(async () => { stop = await startServer({ port, testClock: false, password: emojiPassword }); }, 100_000);
  afterAll(async () => { await stop?.(); }, 20_000);

  test('A password with an emoji works, and a different emoji does not.', async () => {
    const logIn = async (password) => (await sendJson('POST', '/api/login', { password }, {}, base)).status;
    expect(await logIn(emojiPassword)).toBe(200);
    expect(await logIn(emojiPassword.replace('🎨', '🎭'))).toBe(401);
  });

  test('A visitor cannot turn the clock back to revive an expired share link.', async () => {
    const post = (path, body, cookie = '') =>
      send(path, { base, method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });
    const cookie = (await post('/api/login', { password: emojiPassword })).headers.get('set-cookie').split(';')[0];
    const { id } = JSON.parse((await post('/api/items', { kind: 'character', title: 'Expired' }, cookie)).text);
    const link = async (expires_at) => JSON.parse((await post('/api/links', { item_id: id, expires_at }, cookie)).text).token;
    const [live, expired] = [await link(now() + 5 * MIN), await link(now() - MIN)];
    const headers = { 'x-test-now': String(now() - 5 * MIN) };
    expect((await send(`/s/${live}/c/${id}`, { base, headers })).status).toBe(200);
    expect((await send(`/s/${expired}/c/${id}`, { base, headers })).status).toBe(404);
  });
});
