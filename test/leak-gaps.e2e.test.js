// Leaks the other tests did not notice when the site was broken on purpose. Codes (G1...) match the stress report.
import { describe, test, expect } from 'vitest';
import { PhotonImage } from '@cf-wasm/photon';
import app from '../src/index.js';
import {
  BASE, uid, login, png, folder, character, outfit, image, getItem, update, relate, shareLink, revoke, reset,
  get, expectNotFound, imgSrcs, urlsFor,
} from './helpers.js';

const at = (kind, item) => `/${kind}/${item.id}`;
const via = (token, path) => `/s/${token}${path}`;
const variantOf = (u) => u.split('/')[3].split('?')[0];
const variants = (html, img) => Object.fromEntries(urlsFor(html, img.id).map((u) => [variantOf(u), u]));
const asOwner = async (method, path, body, type = 'application/json') => fetch(`${BASE}${path}`, {
  method, headers: { cookie: await login(), 'content-type': type }, body: type === 'application/json' ? JSON.stringify(body) : body,
});
async function bigImage(parent, visibility, w, h) {
  const r = await asOwner('POST', `/api/images?parent_id=${parent}&visibility=${visibility}&title=${uid('big-')}`, png(w, h), 'image/png');
  return { id: (await r.json()).id };
}
const pixels = (bytes) => { const p = PhotonImage.new_from_byteslice(bytes); return { w: p.get_width(), h: p.get_height(), raw: p.get_raw_pixels() }; };

describe('Strictest setting wins, however deep', () => {
  test('G1. A hidden folder hides everything inside it at every depth: folders, characters, outfits and pictures.', async () => {
    for (const visibility of ['unlisted', 'private']) {
      const top = await folder({ visibility });
      const mid = await folder({ parent: top.id, visibility: 'public' });
      const low = await folder({ parent: mid.id, visibility: 'public' });
      const c = await character({ parent: low.id, visibility: 'public' });
      const o = await outfit({ parent: c.id, visibility: 'public' });
      const pics = [await image({ parent: c.id, visibility: 'public' }), await image({ parent: o.id, visibility: 'public' })];
      for (const path of [at('f', mid), at('f', low), at('c', c), at('o', o)]) await expectNotFound(await get(path));
      for (const im of pics) for (const v of ['display', 'thumb']) await expectNotFound(await get(`/i/${im.id}/${v}`));
      const lists = (await Promise.all(['/', '/sitemap.xml', '/rss.xml', `/search?q=${c.title}`].map(async (p) => (await get(p)).text))).join('');
      for (const it of [mid, low, c, o]) expect(lists, visibility).not.toContain(it.id);
    }
  });

  test('G2. A hidden character hides its public outfits, and a hidden outfit hides the public pictures in it.', async () => {
    for (const visibility of ['unlisted', 'private']) {
      const c = await character({ visibility });
      const o = await outfit({ parent: c.id, visibility: 'public' });
      await expectNotFound(await get(at('o', o)));
      expect((await get('/sitemap.xml')).text).not.toContain(o.id);
      const open = await character({ visibility: 'public' });
      const im = await image({ parent: (await outfit({ parent: open.id, visibility })).id, visibility: 'public' });
      for (const v of ['display', 'thumb']) await expectNotFound(await get(`/i/${im.id}/${v}`));
    }
  });

  test('G3. A related character hidden only by its folder is hidden from the relationship list too.', async () => {
    const a = await character({ visibility: 'public' });
    const b = await character({ parent: (await folder({ visibility: 'private' })).id, visibility: 'public' });
    const label = uid('label-');
    await relate(a.id, b.id, label);
    const { text } = await get(at('c', a));
    for (const word of [b.title, b.id, label]) expect(text).not.toContain(word);
  });
});

describe('What a share link without "include private" shows', () => {
  test('G4. Private outfits, pictures, covers, neighbours and related characters leave no name, id or address.', async () => {
    const f = await folder({ visibility: 'unlisted' });
    const c = await character({ parent: f.id, visibility: 'unlisted' });
    const pic = await image({ parent: c.id, visibility: 'private' });
    const o = await outfit({ parent: c.id, visibility: 'private' });
    const next = await character({ parent: f.id, visibility: 'private' });
    const label = uid('label-');
    await relate(c.id, next.id, label);
    await update(c.id, { cover_image_id: pic.id });
    const t = await shareLink(f.id);
    for (const path of [at('f', f), at('c', c)]) {
      const res = await get(via(t, path));
      expect(res.status).toBe(200);
      for (const word of [pic.id, pic.title, o.id, o.title, next.id, next.title, label]) expect(res.text, path).not.toContain(word);
    }
  });

  test('G5. A link opens nothing outside it, not even a public page.', async () => {
    const t = await shareLink((await character({ visibility: 'unlisted' })).id);
    await expectNotFound(await get(via(t, at('c', await character({ visibility: 'public' })))));
  });

  test('G6. A link on an outfit or an inner folder does not name what is above it.', async () => {
    const top = await folder({ visibility: 'unlisted' });
    const inner = await folder({ parent: top.id, visibility: 'unlisted' });
    const c = await character({ parent: inner.id, visibility: 'unlisted' });
    const o = await outfit({ parent: c.id, visibility: 'unlisted' });
    for (const [path, item, above] of [[at('o', o), o, c], [at('f', inner), inner, top]]) {
      const res = await get(via(await shareLink(item.id), path));
      expect(res.status).toBe(200);
      for (const word of [above.title, above.id]) expect(res.text, path).not.toContain(word);
    }
  });

  test('G7. Share addresses are too long to guess.', async () => {
    const c = await character();
    const tokens = await Promise.all([1, 2, 3].map(() => shareLink(c.id)));
    for (const t of tokens) expect(t).toMatch(/^[a-z0-9]{32,}$/i);
  });
});

describe('Hints that something hidden exists', () => {
  test('G8. The folder count people read leaves hidden items out.', async () => {
    const f = await folder({ visibility: 'public' });
    await character({ parent: f.id, visibility: 'public' });
    await character({ parent: f.id, visibility: 'private' });
    expect((await get(at('f', f))).text.match(/<p data-count[^>]*>([^<]*)</)[1]).toBe('1 item');
  });

  test('G21. A hidden folder inside a visible folder is not listed there, and a hidden cover never reaches the link preview.', async () => {
    const f = await folder({ visibility: 'public' });
    const c = await character({ parent: f.id, visibility: 'public' });
    const pic = await image({ parent: c.id, visibility: 'private' });
    await update(c.id, { cover_image_id: pic.id });
    const subs = [await folder({ parent: f.id, visibility: 'unlisted' }), await folder({ parent: f.id, visibility: 'private' })];
    const [folderPage, page] = [await get(at('f', f)), await get(at('c', c))];
    for (const res of [folderPage, page]) expect(res.status).toBe(200);
    for (const s of subs) for (const word of [s.id, s.title]) expect(folderPage.text).not.toContain(word);
    expect(page.text).not.toContain(pic.id);
  });

  test('G9. A character with a hidden cover looks the same as one with no cover.', async () => {
    const tag = uid('tag');
    const [none, hidden] = [await character({ visibility: 'public', title: 'Same', tags: [tag] }), await character({ visibility: 'public', title: 'Same', tags: [tag] })];
    await update(hidden.id, { cover_image_id: (await image({ parent: hidden.id, visibility: 'private' })).id });
    const [a, b] = [...(await get(`/tag/${tag}`)).text.matchAll(/<li>[\s\S]*?<\/li>/g)].map((m) => m[0]);
    expect(b.replaceAll(hidden.id, 'ID')).toBe(a.replaceAll(none.id, 'ID'));
  });

  test('G10. Searching a hidden name gives the same page as searching a made-up name.', async () => {
    const c = await character({ visibility: 'public' });
    const hidden = [await character({ visibility: 'private' }), await outfit({ parent: c.id, visibility: 'private' }), await image({ parent: c.id, visibility: 'private' })];
    const page = async (q) => (await get(`/search?q=${q}`)).text.replaceAll(q, 'Q');
    const madeUp = await page(uid('nobody-'));
    for (const it of hidden) expect(await page(it.title)).toBe(madeUp);
  });
});

describe('Image addresses and files', () => {
  test('G11. A signed address works only with its own full signature and its own link.', async () => {
    const c = await character({ visibility: 'unlisted' });
    const im = await image({ parent: c.id, visibility: 'unlisted' });
    const [a, b] = [await shareLink(c.id), await shareLink(c.id)];
    const [ua, ub] = await Promise.all([a, b].map(async (t) => variants((await get(via(t, at('c', c)))).text, im).display));
    expect((await get(ua)).status).toBe(200);
    await expectNotFound(await get(ua.replace(/.$/, (x) => (x === '0' ? '1' : '0'))));
    await revoke(a);
    const scope = (u) => new URL(u, BASE).searchParams.get('s');
    await expectNotFound(await get(ua.replace(`s=${scope(ua)}`, `s=${scope(ub)}`)));
  });

  test('G12. Signatures depend on the secret key.', async () => {
    const row = (o) => ({ owner_id: 'owner', parent_id: null, visibility: 'unlisted', tags: '[]', cover_image_id: null, ...o });
    const items = [row({ id: 'c', kind: 'character', title: 'C' }), row({ id: 'i', kind: 'image', title: 'I', parent_id: 'c', content_type: 'image/png' })];
    const link = { id: 'l', token: 't', item_id: 'c', include_private: 0, download: 0, watermark: 0, expires_at: null, revoked: 0 };
    const sig = async (SIGNING_SECRET) => {
      const prepare = (sql) => ({ sql, bind() { return this; }, run: async () => ({}), first: async () => (/FROM links/.test(sql) ? link : null) });
      const env = { SIGNING_SECRET, ALLOW_TEST_CLOCK: '1', DB: { prepare, batch: async (l) => l.map((s) => ({ results: /FROM items/.test(s.sql) ? items : [] })) } };
      const res = await app.fetch(new Request('http://gallery.test/s/t/c/c', { headers: { 'x-test-now': '1800000000000' } }), env);
      return imgSrcs(await res.text())[0];
    };
    expect(await sig('one')).toMatch(/sig=/);
    expect(await sig('one')).toBe(await sig('one'));
    expect(await sig('one')).not.toBe(await sig('two'));
  });

  test('G13. Caches never keep a hidden picture or any page, and always check back before reusing a public picture.', async () => {
    const c = await character({ visibility: 'public' });
    const pub = await image({ parent: c.id, visibility: 'public' });
    const hid = await image({ parent: c.id, visibility: 'unlisted' });
    const page = await get(via(await shareLink(c.id), at('c', c)));
    const cache = async (path, opts) => (await get(path, opts)).headers.get('cache-control');
    for (const u of Object.values(variants(page.text, hid))) expect(await cache(u), u).toBe('private, no-store');
    for (const path of ['/', at('c', c)]) for (const as of [undefined, 'owner']) expect(await cache(path, { as }), path).toBe('private, no-store');
    expect(page.headers.get('cache-control')).toBe('private, no-store');
    for (const v of ['display', 'thumb']) expect(await cache(`/i/${pub.id}/${v}`)).toBe('public, no-cache');
  });

  test('G14. The saved filename of every copy is its random id, and no image file is indexable.', async () => {
    const c = await character({ visibility: 'public' });
    const im = await image({ parent: c.id, visibility: 'public' });
    for (const v of ['display', 'thumb']) {
      const { headers } = await get(`/i/${im.id}/${v}`);
      expect(headers.get('content-disposition')).toBe(`inline; filename="${im.id}.webp"`);
      expect(headers.get('x-robots-tag')).toBe('noindex');
    }
  });

  test('G15. Copies of a large picture are really smaller: 1600 wide on the page, 300 in grids.', async () => {
    const c = await character({ visibility: 'public' });
    const im = await bigImage(c.id, 'public', 1700, 20);
    const width = async (v) => pixels((await get(`/i/${im.id}/${v}`)).bytes).w;
    expect(await width('display')).toBe(1600);
    expect(await width('thumb')).toBe(300);
  });

  test('G16. The watermark reaches every part of the picture, so it cannot be cropped out.', async () => {
    const c = await character({ visibility: 'unlisted' });
    const im = await image({ parent: c.id, visibility: 'unlisted' });
    const load = async (opts, v) => pixels((await get(variants((await get(via(await shareLink(c.id, opts), at('c', c)))).text, im)[v])).bytes);
    const [plain, marked] = [await load({}, 'display'), await load({ watermark: true }, 'watermarked')];
    expect([marked.w, marked.h]).toEqual([plain.w, plain.h]);
    const changed = [0, 0, 0, 0]; // one count per quarter
    for (let i = 0; i < plain.raw.length; i += 4) {
      const x = (i / 4) % plain.w, y = Math.floor(i / 4 / plain.w);
      if (Math.abs(plain.raw[i] - marked.raw[i]) > 40) changed[(x >= plain.w / 2 ? 1 : 0) + (y >= plain.h / 2 ? 2 : 0)]++;
    }
    for (const n of changed) expect(n).toBeGreaterThan(50);
  });
});

describe('Saving', () => {
  test('G19. Resetting a link without downloads gives a link without downloads.', async () => {
    const c = await character({ visibility: 'unlisted' });
    const im = await image({ parent: c.id, visibility: 'unlisted' });
    const html = (await get(via(await reset(await shareLink(c.id)), at('c', c)))).text;
    expect(Object.keys(variants(html, im)).sort()).toEqual(['display', 'thumb']);
  });

  test('G20. The database keeps only a scrambled copy of a login, never the login itself.', async () => {
    const saved = [];
    const prepare = () => ({ bind(...v) { saved.push(...v.map(String)); return this; }, run: async () => ({}), first: async () => null });
    const env = { SIGNING_SECRET: 'x', OWNER_PASSWORD: 'pw', DB: { prepare, batch: async (l) => l.map(() => ({ results: [{ tries: 1, until: 0 }] })) } };
    const res = await app.fetch(new Request('http://gallery.test/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"password":"pw"}' }), env);
    const token = res.headers.get('set-cookie').match(/session=([a-f0-9]+)/)[1];
    expect(saved.length).toBeGreaterThan(0);
    for (const v of saved) expect(v).not.toContain(token);
  });

  test('G17. A misspelled visibility is refused and changes nothing.', async () => {
    const c = await character({ visibility: 'private' });
    for (const visibility of ['Private', 'hidden', '', null]) {
      expect((await asOwner('PATCH', `/api/items/${c.id}`, { visibility })).status, String(visibility)).toBe(400);
      expect((await asOwner('POST', '/api/items', { kind: 'character', title: 'x', visibility })).status, String(visibility)).toBe(400);
    }
    expect((await asOwner('POST', `/api/images?parent_id=${c.id}&visibility=Private`, png(), 'image/png')).status).toBe(400);
    expect((await getItem(c.id)).visibility).toBe('private');
  });

  test('G18. Renaming, moving, retagging or changing the cover never changes who can see an item.', async () => {
    const f = await folder({ visibility: 'public' });
    for (const visibility of ['unlisted', 'private']) {
      const c = await character({ visibility });
      const im = await image({ parent: c.id, visibility });
      for (const change of [{ title: uid('New') }, { parent_id: f.id }, { tags: ['x'] }, { cover_image_id: im.id }]) {
        await update(c.id, change);
        expect((await getItem(c.id)).visibility, JSON.stringify(change)).toBe(visibility);
        await expectNotFound(await get(at('c', c)));
      }
    }
  });
});
