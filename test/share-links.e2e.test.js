// Share link scenarios that visibility.e2e.test.js does not cover. Codes (N3, W1, E1...) match the share links spec.
import { describe, test, expect } from 'vitest';
import {
  BASE, uid, login, folder, character, image, update, relate, shareLink, revoke, reset,
  get, expectNotFound, hrefs, urlsFor, ogImage, folderCount, MIN, now,
} from './helpers.js';

const pageOf = (it) => `/c/${it.id}`;
const via = (token, path) => `/s/${token}${path}`;
const variantOf = (u) => u.split('/')[3].split('?')[0];
const variants = (html, img) => Object.fromEntries(urlsFor(html, img.id).map((u) => [variantOf(u), u]));

// Raw POST, so refusals can be checked. `as: 'owner'` sends the login cookie.
async function post(path, body, { as } = {}) {
  const headers = { 'content-type': 'application/json' };
  if (as === 'owner') headers.cookie = await login();
  const r = await fetch(`${BASE}${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
  return { status: r.status, text: await r.text() };
}
async function expectRefused(body) {
  const res = await post('/api/links', body, { as: 'owner' });
  expect(res.status, JSON.stringify(body)).toBe(400);
  expect(JSON.parse(res.text).error).toBeTruthy();
  expect(res.text).not.toContain('token');
}

describe('Share links: normal case', () => {
  test('N3. Clicking around a shared folder stays inside the link, and the count includes only what the holder can see.', async () => {
    const f = await folder({ visibility: 'unlisted' });
    const a = await character({ parent: f.id, visibility: 'unlisted' });
    const secret = await character({ parent: f.id, visibility: 'private' });
    const b = await character({ parent: f.id, visibility: 'unlisted' });
    const t = await shareLink(f.id);
    const linkTo = (html, it) => hrefs(html).find((u) => u.includes(it.id));

    const folderPage = (await get(via(t, `/f/${f.id}`))).text;
    expect(folderCount(folderPage)).toBe(2);
    expect(linkTo(folderPage, a)).toBe(via(t, pageOf(a)));
    const aPage = await get(linkTo(folderPage, a));
    expect(aPage.status).toBe(200);
    expect(linkTo(aPage.text, b)).toBe(via(t, pageOf(b))); // next
    const bPage = await get(linkTo(aPage.text, b));
    expect(bPage.status).toBe(200);
    expect(linkTo(bPage.text, a)).toBe(via(t, pageOf(a))); // prev
    for (const html of [folderPage, aPage.text, bPage.text]) {
      expect(html).not.toContain(secret.title);
      expect(html).not.toContain(secret.id);
    }
  });

  test('N9. Resetting a link keeps include private, downloads, watermark and the expiry date.', async () => {
    const c = await character({ visibility: 'private' });
    const img = await image({ parent: c.id, visibility: 'private' });
    const expires_at = now() + 5 * MIN;
    // One link per option: a link can't have both downloads and watermark.
    for (const option of ['download', 'watermark']) {
      const fresh = await reset(await shareLink(c.id, { include_private: true, [option]: true, expires_at }));
      const res = await get(via(fresh, pageOf(c)));
      expect(res.status).toBe(200);
      const got = variants(res.text, img);
      if (option === 'download') expect(got.original).toBeTruthy();
      else {
        expect(got.watermarked).toBeTruthy();
        expect(got.display).toBeUndefined();
      }
      await expectNotFound(await get(via(fresh, pageOf(c)), { at: expires_at }));
    }
  });
});

describe('Share links: wrong case', () => {
  test('W1. A made-up link gives Not found, even for a public item.', async () => {
    for (const visibility of ['public', 'unlisted']) {
      const c = await character({ visibility });
      await expectNotFound(await get(via(uid('nope'), pageOf(c))));
    }
  });

  test('W3. A revoked link stops its original and watermarked addresses too.', async () => {
    const c = await character({ visibility: 'unlisted' });
    const img = await image({ parent: c.id, visibility: 'unlisted' });
    // One link per option: a link can't have both downloads and watermark.
    for (const [option, variant] of [['download', 'original'], ['watermark', 'watermarked']]) {
      const t = await shareLink(c.id, { [option]: true });
      const u = variants((await get(via(t, pageOf(c)))).text, img)[variant];
      expect((await get(u)).status).toBe(200);
      await revoke(t);
      await expectNotFound(await get(u));
    }
  });

  test('W6. Someone who is not logged in cannot make, revoke or reset a link.', async () => {
    const c = await character({ visibility: 'unlisted' });
    const t = await shareLink(c.id);
    for (const [path, body] of [['/api/links', { item_id: c.id }], [`/api/links/${t}/revoke`, {}], [`/api/links/${t}/reset`, {}]]) {
      const res = await post(path, body);
      expect(res.status, path).toBe(401);
      expect(res.text).not.toContain('token');
    }
    expect((await get(via(t, pageOf(c)))).status).toBe(200);
  });

  test('W7. A watermarked address cannot be edited into the clean copy or the original.', async () => {
    const c = await character({ visibility: 'unlisted' });
    const img = await image({ parent: c.id, visibility: 'unlisted' });
    const { watermarked } = variants((await get(via(await shareLink(c.id, { watermark: true }), pageOf(c)))).text, img);
    expect((await get(watermarked)).status).toBe(200);
    for (const v of ['display', 'original']) await expectNotFound(await get(watermarked.replace('/watermarked', `/${v}`)));
  });

  test('W8. A link with an unreadable expiry date is refused.', async () => {
    const c = await character({ visibility: 'unlisted' });
    for (const expires_at of ['2020-01-01', '2020-01-01T00:00:00Z', String(now() + MIN), '', 0, -5, 1.5, true, {}, null]) {
      await expectRefused({ item_id: c.id, expires_at });
    }
  });

  test('W9. A link with an on/off option that is not true or false is refused.', async () => {
    const c = await character({ visibility: 'private' });
    for (const option of ['include_private', 'download', 'watermark']) {
      for (const value of ['false', 'true', '', 0, 1, null]) await expectRefused({ item_id: c.id, [option]: value });
    }
  });

  test('W10. A link to a missing or unknown item is refused.', async () => {
    for (const body of [null, [], 'text', {}, { item_id: null }, { item_id: '' }, { item_id: {} }, { item_id: uid('nope') }]) await expectRefused(body);
  });

  test('W11. A link with an option that is not built, such as a password, is refused.', async () => {
    const c = await character({ visibility: 'unlisted' });
    await expectRefused({ item_id: c.id, password: 'hunter2' });
    await expectRefused({ item_id: c.id, view_count: 3 });
  });
});

describe('Share links: edge cases', () => {
  test('E1. Revoking one of two links leaves the other working.', async () => {
    const c = await character({ visibility: 'unlisted' });
    const [a, b] = [await shareLink(c.id), await shareLink(c.id)];
    await revoke(a);
    await expectNotFound(await get(via(a, pageOf(c))));
    expect((await get(via(b, pageOf(c)))).status).toBe(200);
  });

  test('E2. A link works until one millisecond before it expires, and not at that exact time.', async () => {
    const c = await character({ visibility: 'unlisted' });
    const expires_at = now() + 5 * MIN;
    const t = await shareLink(c.id, { expires_at });
    expect((await get(via(t, pageOf(c)), { at: expires_at - 1 })).status).toBe(200);
    await expectNotFound(await get(via(t, pageOf(c)), { at: expires_at }));
  });

  test('E3. A character moved out of a shared folder leaves the link, page and saved image addresses included.', async () => {
    const f = await folder({ visibility: 'unlisted' });
    const other = await folder({ visibility: 'unlisted' });
    const c = await character({ parent: f.id, visibility: 'unlisted' });
    const img = await image({ parent: c.id, visibility: 'unlisted' });
    const t = await shareLink(f.id);
    const { display, thumb } = variants((await get(via(t, pageOf(c)))).text, img);
    for (const u of [display, thumb]) expect((await get(u)).status).toBe(200);
    await update(c.id, { parent_id: other.id });
    await expectNotFound(await get(via(t, pageOf(c))));
    for (const u of [display, thumb]) await expectNotFound(await get(u));
    expect((await get(via(t, `/f/${f.id}`))).text).not.toContain(c.title);
  });

  test('E5. A link on one character does not name its folder or the other characters in it.', async () => {
    const f = await folder({ visibility: 'unlisted' });
    const before = await character({ parent: f.id, visibility: 'unlisted' });
    const c = await character({ parent: f.id, visibility: 'unlisted' });
    const after = await character({ parent: f.id, visibility: 'unlisted' });
    await relate(c.id, after.id, 'rival');
    const res = await get(via(await shareLink(c.id, { include_private: true }), pageOf(c)));
    expect(res.status).toBe(200);
    for (const it of [f, before, after]) {
      expect(res.text).not.toContain(it.title);
      expect(res.text).not.toContain(it.id);
    }
  });

  test('E6. A revoked link to a public item gives Not found, and the public address still works.', async () => {
    const c = await character({ visibility: 'public' });
    const t = await shareLink(c.id);
    await revoke(t);
    await expectNotFound(await get(via(t, pageOf(c))));
    expect((await get(pageOf(c))).status).toBe(200);
  });

  test('E7. The owner opening a link while logged in sees what the holder sees.', async () => {
    const c = await character({ visibility: 'unlisted' });
    const shown = await image({ parent: c.id, visibility: 'unlisted' });
    const secret = await image({ parent: c.id, visibility: 'private' });
    const t = await shareLink(c.id);
    const res = await get(via(t, pageOf(c)), { as: 'owner' });
    expect(res.status).toBe(200);
    expect(res.text).toContain(shown.id);
    expect(res.text).not.toContain(secret.id);
    expect(variants(res.text, shown).original).toBeUndefined();
    await revoke(t);
    await expectNotFound(await get(via(t, pageOf(c)), { as: 'owner' }));
  });

  test('E8. Search, sitemap, RSS and tag pages do not open through a link.', async () => {
    const tag = uid('tag');
    const c = await character({ visibility: 'unlisted', tags: [tag] });
    const t = await shareLink(c.id);
    for (const path of [`/search?q=${c.title}`, '/sitemap.xml', '/rss.xml', `/tag/${tag}`]) await expectNotFound(await get(via(t, path)));
  });

  test("E9. A link's label is never shown to the holder.", async () => {
    const label = uid('commission-artist-');
    const f = await folder({ visibility: 'unlisted' });
    const c = await character({ parent: f.id, visibility: 'unlisted' });
    const t = await shareLink(f.id, { label });
    for (const path of [`/f/${f.id}`, pageOf(c)]) {
      const res = await get(via(t, path));
      expect(res.status).toBe(200);
      expect(res.text).not.toContain(label);
    }
  });

  test('E11. A watermark link serves the watermarked copy of a public image, not the plain one.', async () => {
    const c = await character({ visibility: 'public' });
    const img = await image({ parent: c.id, visibility: 'public' });
    const html = (await get(via(await shareLink(c.id, { watermark: true }), pageOf(c)))).text;
    const { display, watermarked } = variants(html, img);
    expect(display).toBeUndefined();
    expect(variantOf(ogImage(html))).toBe('watermarked');
    const plain = await get(`/i/${img.id}/display`);
    const marked = await get(watermarked);
    expect(marked.status).toBe(200);
    expect(Buffer.from(marked.bytes).equals(Buffer.from(plain.bytes))).toBe(false);
  });
});
