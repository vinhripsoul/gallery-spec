// Regression tests for bugs. Visibility statements live in visibility.e2e.test.js, so the leak gate can match them one to one.
import { test, expect } from 'vitest';
import app from '../src/index.js';
import { BASE, login, folder, character, image, shareLink, update, get, imgSrcs, hrefs, ogImage, png } from './helpers.js';

// The app with a made-up database and bucket, for states the real API no longer lets anyone create.
function fakeEnv(items = [], link = null) {
  const saved = [];
  const rows = (sql) => (/FROM items/.test(sql) ? items : []);
  const first = (sql) => (/FROM sessions/.test(sql) ? { last_used_at: Date.now() } : /FROM items/.test(sql) ? { id: 'x' } : /FROM links/.test(sql) ? link : null);
  const prepare = (sql) => ({ sql, bind() { return this; }, run: async () => ({}), first: async () => first(sql) });
  return {
    saved, SIGNING_SECRET: 'test', DB: { prepare, batch: async (list) => list.map((s) => ({ results: rows(s.sql) })) },
    BUCKET: { put: async (key) => { saved.push(key); }, get: async () => null },
  };
}
const row = (o) => ({ owner_id: 'owner', kind: 'character', parent_id: null, visibility: 'public', tags: '[]', cover_image_id: null, ...o });
const ask = (env, path, init) => app.fetch(new Request(`http://gallery.test${path}`, init), env);
const asOwner = async (method, path, body, type = 'application/json') => (await fetch(`${BASE}${path}`, {
  method, headers: { cookie: await login(), 'content-type': type }, body: type === 'application/json' ? JSON.stringify(body) : body,
})).status;

test('an item whose parent folder is missing is private, even when set to public', async () => {
  const env = fakeEnv([row({ id: 'lost', title: 'Lost one', parent_id: 'gone' }), row({ id: 'fine', title: 'Fine one' })]);
  expect((await ask(env, '/c/fine')).status).toBe(200);
  expect((await ask(env, '/c/lost')).status).toBe(404);
  for (const path of ['/', '/sitemap.xml', '/rss.xml', '/search?q=lost']) expect(await (await ask(env, path)).text(), path).not.toMatch(/lost/i);
});

test('items filed inside each other in a loop are private', async () => {
  const env = fakeEnv([row({ id: 'a', title: 'A', kind: 'folder', parent_id: 'b' }), row({ id: 'b', title: 'B', kind: 'folder', parent_id: 'a' })]);
  expect((await ask(env, '/f/a')).status).toBe(404);
});

test('nothing can be filed under a parent that does not exist', async () => {
  const c = await character({ visibility: 'public' });
  expect(await asOwner('POST', '/api/items', { kind: 'character', title: 'x', parent_id: 'nope' })).toBe(400);
  expect(await asOwner('PATCH', `/api/items/${c.id}`, { parent_id: 'nope' })).toBe(400);
  expect(await asOwner('PATCH', `/api/items/${c.id}`, { parent_id: '' })).toBe(400);
  expect(await asOwner('POST', '/api/images?parent_id=nope', png(), 'image/png')).toBe(400);
  const f = await folder();
  expect(await asOwner('PATCH', `/api/items/${c.id}`, { parent_id: f.id })).toBe(200);
  expect(await asOwner('PATCH', `/api/items/${c.id}`, { parent_id: null })).toBe(200);
});

test('every answer tells browsers not to guess file types, not to be framed, and not to pass its address on', async () => {
  const c = await character({ visibility: 'public' });
  const im = await image({ parent: c.id, visibility: 'public' });
  for (const path of ['/', '/login', `/c/${c.id}`, '/c/made-up', '/sitemap.xml', '/static/fallback-cover.svg', '/api/items/x', `/i/${im.id}/display`]) {
    const { headers } = await get(path);
    expect(headers.get('x-content-type-options'), path).toBe('nosniff');
    expect(headers.get('content-security-policy'), path).toBe("frame-ancestors 'none'");
    // "same-origin", not "no-referrer": with that, browsers hide where the login form came from.
    expect(headers.get('referrer-policy'), path).toBe('same-origin');
  }
});

test('a share link with watermark on has watermarked thumbnails too, in galleries and on folder covers', async () => {
  const f = await folder();
  const c = await character({ parent: f.id });
  const im = await image({ parent: c.id });
  await update(c.id, { cover_image_id: im.id });
  const thumb = async (token, path) => (await get(imgSrcs((await get(`/s/${token}${path}`)).text).find((u) => u.includes(im.id)))).bytes;
  const plain = await shareLink(f.id), marked = await shareLink(f.id, { watermark: true });
  const before = await thumb(plain, `/c/${c.id}`);
  for (const path of [`/c/${c.id}`, `/f/${f.id}`]) {
    const copy = await thumb(marked, path);
    expect(copy.length, path).toBeGreaterThan(0);
    expect(Buffer.compare(copy, before), path).not.toBe(0);
  }
  expect(Buffer.compare(await thumb(plain, `/c/${c.id}`), before)).toBe(0);
  expect((await get(`/i/${im.id}/watermarked-thumb`)).status).toBe(404);
  // The picture in link previews is the watermarked copy as well.
  expect(ogImage((await get(`/s/${marked}/c/${c.id}`)).text)).toContain(`/i/${im.id}/watermarked?`);
});

test('an upload that is not a readable image is refused and leaves no file behind', async () => {
  const env = fakeEnv();
  const res = await ask(env, '/api/images?parent_id=x', { method: 'POST', headers: { cookie: 'session=abc', 'content-type': 'image/png' }, body: 'not an image' });
  expect(res.status).toBe(400);
  expect(env.saved).toEqual([]);
  const c = await character();
  expect(await asOwner('POST', `/api/images?parent_id=${c.id}`, 'not an image', 'image/png')).toBe(400);
  expect((await image({ parent: c.id })).id).toBeTruthy();
});

test('a share link cannot have both watermark and download', async () => {
  const c = await character();
  expect(await asOwner('POST', '/api/links', { item_id: c.id, watermark: true, download: true })).toBe(400);
  expect(await asOwner('POST', '/api/links', { item_id: c.id, watermark: true, download: false })).toBe(200);
  expect(await asOwner('POST', '/api/links', { item_id: c.id, watermark: false, download: true })).toBe(200);
});

test('a link stored earlier with both watermark and download no longer gives out the original', async () => {
  const link = { id: 'l', token: 't', item_id: 'c', include_private: 0, download: 1, watermark: 0, expires_at: null, revoked: 0 };
  const env = fakeEnv([row({ id: 'c', title: 'C', visibility: 'unlisted' }), row({ id: 'i', title: 'I', kind: 'image', parent_id: 'c', content_type: 'image/png' })], link);
  env.BUCKET.get = async () => ({ body: 'file', httpEtag: '"e"' });
  const original = async () => hrefs(await (await ask(env, '/s/t/c/c')).text()).find((u) => u.includes('/original'));
  const address = await original();
  expect((await ask(env, address)).status).toBe(200);
  link.watermark = 1;
  expect(await original()).toBeUndefined();
  expect((await ask(env, address)).status).toBe(404);
});
