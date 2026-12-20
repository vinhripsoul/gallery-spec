// One end-to-end test per statement in ACCEPTANCE-visibility.md. Test names are the statements, word for word.
import { describe, test, expect } from 'vitest';
import {
  uid, folder, character, outfit, image, getItem, update, relate, shareLink, revoke, reset,
  get, expectNotFound, imgSrcs, hrefs, urlsFor, ogImage, ogTitle, folderCount, hasNoindex, publicSurfaces, MIN, now,
} from './helpers.js';

const pageOf = (it) => `/c/${it.id}`;
const via = (token, path) => `/s/${token}${path}`;
const isSigned = (u) => /[?&]sig=/.test(u);
const same = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
// The sitemap lists addresses, not titles, so an item counts as present if its title or its id shows.
const absentFrom = (surfaces, item) => {
  for (const [name, html] of Object.entries(surfaces)) {
    expect(html, `${item.title} found on ${name}`).not.toContain(item.title);
    expect(html, `${item.id} found on ${name}`).not.toContain(item.id);
  }
};
const presentIn = (surfaces, item) => {
  for (const [name, html] of Object.entries(surfaces)) {
    expect(html.includes(item.title) || html.includes(item.id), `${item.title} missing from ${name}`).toBe(true);
  }
};
const srcFor = (html, imageId, variant = 'display') => {
  const u = urlsFor(html, imageId).find((x) => x.includes(`/${variant}`));
  expect(u, `no ${variant} URL for image on page`).toBeTruthy();
  return u;
};

describe('A. Pages', () => {
  test('01. A public page loads for any visitor at its plain address.', async () => {
    const c = await character({ visibility: 'public' });
    const res = await get(pageOf(c));
    expect(res.status).toBe(200);
    expect(res.text).toContain(c.title);
  });

  test('02. A public page is in the sitemap and has no `noindex`.', async () => {
    const c = await character({ visibility: 'public' });
    expect((await get('/sitemap.xml')).text).toContain(`/c/${c.id}`);
    const res = await get(pageOf(c));
    expect(res.text).not.toMatch(/noindex/);
    expect(res.headers.get('x-robots-tag') || '').not.toMatch(/noindex/);
  });

  test('03. A public character shows on the homepage, in its folder, on its tag pages, in search and in RSS.', async () => {
    const tag = uid('tag');
    const f = await folder({ visibility: 'public' });
    const c = await character({ parent: f.id, visibility: 'public', tags: [tag] });
    presentIn(await publicSurfaces(c.title, tag), c);
    expect((await get(`/f/${f.id}`)).text).toContain(c.title);
  });

  test('04. An unlisted page gives a visitor Not found at its plain address.', async () => {
    const c = await character({ visibility: 'unlisted' });
    await expectNotFound(await get(pageOf(c)));
  });

  test('05. An unlisted page loads for a link holder whose link covers it.', async () => {
    const c = await character({ visibility: 'unlisted' });
    const t = await shareLink(c.id);
    const res = await get(via(t, pageOf(c)));
    expect(res.status).toBe(200);
    expect(res.text).toContain(c.title);
  });

  test('06. An unlisted page opened through a share link has `noindex`.', async () => {
    const c = await character({ visibility: 'unlisted' });
    const t = await shareLink(c.id);
    expect(hasNoindex(await get(via(t, pageOf(c))))).toBe(true);
  });

  test("07. An unlisted item never shows on the homepage, in the sitemap, RSS, search, tag pages, folder counts, next/prev, or anyone's relationship list.", async () => {
    const tag = uid('tag');
    const f = await folder({ visibility: 'public' });
    const p = await character({ parent: f.id, visibility: 'public', tags: [tag] });
    const u = await character({ parent: f.id, visibility: 'unlisted', tags: [tag] });
    await relate(p.id, u.id, 'twin');
    absentFrom(await publicSurfaces(u.title, tag), u);
    const folderPage = (await get(`/f/${f.id}`)).text;
    expect(folderPage).not.toContain(u.title);
    expect(folderCount(folderPage)).toBe(1);
    const pPage = (await get(pageOf(p))).text;
    expect(pPage).not.toContain(u.title);
    expect(pPage).not.toContain(u.id);
    expect(pPage).not.toContain('twin');
  });

  test('08. A private page gives a visitor Not found.', async () => {
    const c = await character({ visibility: 'private' });
    await expectNotFound(await get(pageOf(c)));
  });

  test('09. A private page gives Not found to a link holder whose link does not have "include private".', async () => {
    const c = await character({ visibility: 'private' });
    const t = await shareLink(c.id);
    await expectNotFound(await get(via(t, pageOf(c))));
  });

  test('10. A private page loads for a link holder whose link has "include private", with `noindex`.', async () => {
    const c = await character({ visibility: 'private' });
    const t = await shareLink(c.id, { include_private: true });
    const res = await get(via(t, pageOf(c)));
    expect(res.status).toBe(200);
    expect(res.text).toContain(c.title);
    expect(hasNoindex(res)).toBe(true);
  });

  test('11. The owner sees public, unlisted and private pages and images.', async () => {
    for (const visibility of ['public', 'unlisted', 'private']) {
      const c = await character({ visibility });
      const img = await image({ parent: c.id, visibility });
      const res = await get(pageOf(c), { as: 'owner' });
      expect(res.status, visibility).toBe(200);
      expect(res.text).toContain(c.title);
      expect((await get(srcFor(res.text, img.id), { as: 'owner' })).status, `${visibility} image`).toBe(200);
    }
  });

  test('12. A new item with no visibility chosen is unlisted.', async () => {
    const c = await character();
    const img = await image({ parent: c.id });
    expect((await getItem(c.id)).visibility).toBe('unlisted');
    expect((await getItem(img.id)).visibility).toBe('unlisted');
    await expectNotFound(await get(pageOf(c)));
    const t = await shareLink(c.id);
    expect((await get(via(t, pageOf(c)))).status).toBe(200);
  });

  test('13. A public character inside a private folder acts exactly like a private character.', async () => {
    const f = await folder({ visibility: 'private' });
    const c = await character({ parent: f.id, visibility: 'public' });
    await expectNotFound(await get(pageOf(c)));
    await expectNotFound(await get(via(await shareLink(c.id), pageOf(c))));
    expect((await get(via(await shareLink(c.id, { include_private: true }), pageOf(c)))).status).toBe(200);
    absentFrom(await publicSurfaces(c.title), c);
  });

  test('14. A public image on an unlisted character acts exactly like an unlisted image.', async () => {
    const c = await character({ visibility: 'unlisted' });
    const img = await image({ parent: c.id, visibility: 'public' });
    await expectNotFound(await get(`/i/${img.id}/display`));
    await expectNotFound(await get(`/i/${img.id}/thumb`));
    const page = (await get(via(await shareLink(c.id), pageOf(c)))).text;
    const src = srcFor(page, img.id);
    expect(isSigned(src)).toBe(true);
    expect((await get(src)).status).toBe(200);
  });

  test('15. A private outfit or private image on a public character is hidden from visitors, and the rest of the character page still shows.', async () => {
    const c = await character({ visibility: 'public' });
    const shown = await image({ parent: c.id, visibility: 'public' });
    const hiddenImg = await image({ parent: c.id, visibility: 'private' });
    const o = await outfit({ parent: c.id, visibility: 'private' });
    const oImg = await image({ parent: o.id, visibility: 'public' });
    const res = await get(pageOf(c));
    expect(res.status).toBe(200);
    expect(res.text).toContain(c.title);
    expect(res.text).toContain(shown.id);
    for (const hidden of [hiddenImg.id, hiddenImg.title, o.id, o.title, oImg.id]) expect(res.text).not.toContain(hidden);
    await expectNotFound(await get(`/o/${o.id}`));
  });

  test('16. A share link on one character does not open any other character, even one in the same folder.', async () => {
    const f = await folder({ visibility: 'unlisted' });
    const a = await character({ parent: f.id, visibility: 'unlisted' });
    const b = await character({ parent: f.id, visibility: 'unlisted' });
    const t = await shareLink(a.id, { include_private: true });
    expect((await get(via(t, pageOf(a)))).status).toBe(200);
    await expectNotFound(await get(via(t, pageOf(b))));
    await expectNotFound(await get(via(t, `/f/${f.id}`)));
  });

  test('17. A share link on a folder covers everything inside it, including items added after the link was made. Private items inside show only if the link has "include private".', async () => {
    const f = await folder({ visibility: 'unlisted' });
    const plain = await shareLink(f.id);
    const withPrivate = await shareLink(f.id, { include_private: true });
    const sub = await folder({ parent: f.id, visibility: 'unlisted' });
    const later = await character({ parent: sub.id, visibility: 'unlisted' });
    const secret = await character({ parent: f.id, visibility: 'private' });
    expect((await get(via(plain, pageOf(later)))).status).toBe(200);
    await expectNotFound(await get(via(plain, pageOf(secret))));
    expect((await get(via(plain, `/f/${f.id}`))).text).not.toContain(secret.title);
    expect((await get(via(withPrivate, pageOf(secret)))).status).toBe(200);
  });

  test('18. If a related character is hidden from the viewer, the whole relationship is gone: no name, no label, no placeholder.', async () => {
    const a = await character({ visibility: 'public' });
    const b = await character({ visibility: 'unlisted' });
    const label = uid('label-');
    await relate(a.id, b.id, label);
    expect((await get(pageOf(a), { as: 'owner' })).text).toContain(label);
    for (const res of [await get(pageOf(a)), await get(via(await shareLink(a.id), pageOf(a)))]) {
      expect(res.text).not.toContain(b.title);
      expect(res.text).not.toContain(b.id);
      expect(res.text).not.toContain(label);
      expect(res.text).not.toMatch(/data-relationship/);
    }
  });

  test("19. A hidden item's name never appears in another page's title, OpenGraph preview, next/prev link or folder count.", async () => {
    const f = await folder({ visibility: 'public' });
    const p1 = await character({ parent: f.id, visibility: 'public' });
    const h = await character({ parent: f.id, visibility: 'private' });
    const p2 = await character({ parent: f.id, visibility: 'public' });
    const hImg = await image({ parent: p1.id, visibility: 'private', title: h.title });
    await update(p1.id, { cover_image_id: hImg.id });
    for (const path of [`/f/${f.id}`, pageOf(p1), pageOf(p2)]) {
      const html = (await get(path)).text;
      expect(html, path).not.toContain(h.title);
      expect(html, path).not.toContain(h.id);
      expect(ogTitle(html)).not.toContain(h.title);
      expect(ogImage(html)).not.toContain(hImg.id);
    }
    expect(folderCount((await get(`/f/${f.id}`)).text)).toBe(2);
  });
});

describe('B. Image files', () => {
  test("20. A public image's display copy loads from a plain, cacheable address.", async () => {
    const c = await character({ visibility: 'public' });
    const img = await image({ parent: c.id, visibility: 'public' });
    const src = srcFor((await get(pageOf(c))).text, img.id);
    expect(isSigned(src)).toBe(false);
    const res = await get(src);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toMatch(/public/);
    expect(res.headers.get('etag')).toBeTruthy();
  });

  test('21. An unlisted or private image loads only from a signed address. Its plain address gives Not found.', async () => {
    const c = await character({ visibility: 'public' });
    const u = await image({ parent: c.id, visibility: 'unlisted' });
    const p = await image({ parent: c.id, visibility: 'private' });
    for (const img of [u, p]) {
      for (const v of ['display', 'thumb', 'original']) await expectNotFound(await get(`/i/${img.id}/${v}`));
    }
    const page = (await get(via(await shareLink(c.id, { include_private: true }), pageOf(c)))).text;
    for (const img of [u, p]) {
      const src = srcFor(page, img.id);
      expect(isSigned(src)).toBe(true);
      expect((await get(src)).status).toBe(200);
    }
  });

  test('22. A signed image address is handed out only to a viewer allowed to see that image.', async () => {
    const c = await character({ visibility: 'public' });
    const p = await image({ parent: c.id, visibility: 'private' });
    expect((await get(pageOf(c))).text).not.toContain(p.id);
    expect((await get(via(await shareLink(c.id), pageOf(c)))).text).not.toContain(p.id);
    expect(urlsFor((await get(via(await shareLink(c.id, { include_private: true }), pageOf(c)))).text, p.id).length).toBeGreaterThan(0);
  });

  test('23. A signed image address stops working after it expires (proposed: 15 minutes).', async () => {
    const c = await character({ visibility: 'unlisted' });
    const img = await image({ parent: c.id, visibility: 'unlisted' });
    const src = srcFor((await get(via(await shareLink(c.id), pageOf(c)))).text, img.id);
    const exp = Number(new URL(src, 'http://x').searchParams.get('exp'));
    expect(exp * 1000 - now()).toBeLessThanOrEqual(15 * MIN);
    expect((await get(src, { at: now() + 14 * MIN })).status).toBe(200);
    await expectNotFound(await get(src, { at: now() + 16 * MIN }));
    await expectNotFound(await get(src.replace(`exp=${exp}`, `exp=${exp + 3600}`)));
  });

  test('24. Visitors and link holders get the display copy only, never the original, even for public images.', async () => {
    const c = await character({ visibility: 'public' });
    const img = await image({ parent: c.id, visibility: 'public' });
    const pages = [(await get(pageOf(c))).text, (await get(via(await shareLink(c.id), pageOf(c)))).text];
    for (const html of pages) {
      expect(urlsFor(html, img.id).some((u) => u.includes('/original'))).toBe(false);
      const display = await get(srcFor(html, img.id));
      expect(display.status).toBe(200);
      expect(same(display.bytes, img.bytes)).toBe(false);
    }
    await expectNotFound(await get(`/i/${img.id}/original`));
  });

  test('25. The original loads only for the owner, or for a link holder whose link has "download allowed". It comes back byte-for-byte identical to what was uploaded.', async () => {
    const c = await character({ visibility: 'unlisted' });
    const img = await image({ parent: c.id, visibility: 'unlisted' });
    const owner = await get(`/i/${img.id}/original`, { as: 'owner' });
    expect(owner.status).toBe(200);
    expect(same(owner.bytes, img.bytes)).toBe(true);
    const ownerPage = (await get(pageOf(c), { as: 'owner' })).text;
    const ownerOrig = urlsFor(ownerPage, img.id).find((u) => u.includes('/original'));
    expect((await get(ownerOrig, { as: 'owner' })).status).toBe(200);
    await expectNotFound(await get(ownerOrig)); // copied from the owner's page, opened logged out
    const page = (await get(via(await shareLink(c.id, { download: true }), pageOf(c)))).text;
    const orig = urlsFor(page, img.id).find((u) => u.includes('/original'));
    expect(orig).toBeTruthy();
    const res = await get(orig);
    expect(res.status).toBe(200);
    expect(same(res.bytes, img.bytes)).toBe(true);
    const noDl = (await get(via(await shareLink(c.id), pageOf(c)))).text;
    expect(urlsFor(noDl, img.id).some((u) => u.includes('/original'))).toBe(false);
  });

  test('26. A share link with watermark on serves a watermarked copy. The stored original is unchanged afterwards.', async () => {
    const c = await character({ visibility: 'unlisted' });
    const img = await image({ parent: c.id, visibility: 'unlisted' });
    const plainSrc = srcFor((await get(via(await shareLink(c.id), pageOf(c)))).text, img.id);
    const wmSrc = urlsFor((await get(via(await shareLink(c.id, { watermark: true }), pageOf(c)))).text, img.id)
      .find((u) => u.includes('/watermarked'));
    expect(wmSrc).toBeTruthy();
    const wm = await get(wmSrc);
    expect(wm.status).toBe(200);
    expect(same(wm.bytes, (await get(plainSrc)).bytes)).toBe(false);
    expect(same((await get(`/i/${img.id}/original`, { as: 'owner' })).bytes, img.bytes)).toBe(true);
  });

  test("27. Image addresses and download filenames use random ids, never the item's title or character name.", async () => {
    const c = await character({ visibility: 'public', title: uid('Zelda') });
    const img = await image({ parent: c.id, visibility: 'unlisted', title: uid('secret-wip-') });
    const page = (await get(via(await shareLink(c.id, { download: true }), pageOf(c)))).text;
    const urls = urlsFor(page, img.id);
    expect(urls.length).toBeGreaterThan(0);
    for (const u of urls) {
      expect(u).not.toContain(c.title);
      expect(u).not.toContain(img.title);
    }
    const dl = await get(urls.find((u) => u.includes('/original')));
    const disp = dl.headers.get('content-disposition') || '';
    expect(disp).toContain(img.id);
    expect(disp).not.toContain(img.title);
    expect(disp).not.toContain(c.title);
  });
});

describe('C. Thumbnails', () => {
  test('28. A thumbnail follows the same rules as its image: plain address if public, signed address if unlisted or private.', async () => {
    const c = await character({ visibility: 'public' });
    const pub = await image({ parent: c.id, visibility: 'public' });
    const unl = await image({ parent: c.id, visibility: 'unlisted' });
    const priv = await image({ parent: c.id, visibility: 'private' });
    const page = (await get(via(await shareLink(c.id, { include_private: true }), pageOf(c)))).text;
    const pubThumb = srcFor(page, pub.id, 'thumb');
    expect(isSigned(pubThumb)).toBe(false);
    expect((await get(pubThumb)).status).toBe(200);
    for (const img of [unl, priv]) {
      const t = srcFor(page, img.id, 'thumb');
      expect(isSigned(t)).toBe(true);
      expect((await get(t)).status).toBe(200);
      await expectNotFound(await get(`/i/${img.id}/thumb`));
    }
  });

  test("29. A hidden image's thumbnail never shows in any grid, folder cover, homepage tile or OpenGraph preview, even when the page around it is visible.", async () => {
    const top = await folder({ visibility: 'public' });
    const f = await folder({ parent: top.id, visibility: 'public' });
    const c = await character({ parent: f.id, visibility: 'public' });
    await image({ parent: c.id, visibility: 'public' });
    const hidden = await image({ parent: c.id, visibility: 'private' });
    await update(f.id, { cover_image_id: hidden.id });
    for (const path of ['/', `/f/${top.id}`, `/f/${f.id}`, pageOf(c)]) {
      const html = (await get(path)).text;
      expect(html, path).not.toContain(hidden.id);
      expect(ogImage(html), path).not.toContain(hidden.id);
    }
  });

  test("30. If a public character's cover image is hidden, visitors see a fallback cover, not the hidden one.", async () => {
    const c = await character({ visibility: 'public' });
    const hidden = await image({ parent: c.id, visibility: 'private' });
    await update(c.id, { cover_image_id: hidden.id });
    const home = (await get('/')).text;
    const tile = home.slice(home.indexOf(`/c/${c.id}`));
    expect(home).not.toContain(hidden.id);
    const cover = imgSrcs(tile)[0];
    expect(cover).toMatch(/fallback/);
    expect((await get(cover)).status).toBe(200);
  });
});

describe('D. When visibility changes after a link was shared', () => {
  test('31. Public to unlisted: from the next request, the plain page address gives Not found, and the page leaves the homepage, sitemap, RSS, search, tag pages and folder counts. Existing share links that cover it keep working.', async () => {
    const tag = uid('tag');
    const f = await folder({ visibility: 'public' });
    const c = await character({ parent: f.id, visibility: 'public', tags: [tag] });
    const t = await shareLink(c.id);
    presentIn(await publicSurfaces(c.title, tag), c);
    expect(folderCount((await get(`/f/${f.id}`)).text)).toBe(1);
    await update(c.id, { visibility: 'unlisted' });
    await expectNotFound(await get(pageOf(c)));
    absentFrom(await publicSurfaces(c.title, tag), c);
    expect(folderCount((await get(`/f/${f.id}`)).text)).toBe(0);
    expect((await get(via(t, pageOf(c)))).status).toBe(200);
  });

  test('32. Public to unlisted: the old plain image and thumbnail addresses stop working from the next request. No cached copy is served.', async () => {
    const c = await character({ visibility: 'public' });
    const img = await image({ parent: c.id, visibility: 'public' });
    const page = (await get(pageOf(c))).text;
    const urls = [srcFor(page, img.id, 'display'), srcFor(page, img.id, 'thumb')];
    for (const u of urls) {
      const res = await get(u);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toMatch(/no-cache/);
    }
    await update(c.id, { visibility: 'unlisted' });
    for (const u of urls) await expectNotFound(await get(u));
  });

  test('33. Public or unlisted to private: share links without "include private" give Not found for it from the next request. Links with "include private" keep working.', async () => {
    for (const from of ['public', 'unlisted']) {
      const c = await character({ visibility: from });
      const plain = await shareLink(c.id);
      const withPrivate = await shareLink(c.id, { include_private: true });
      expect((await get(via(plain, pageOf(c)))).status).toBe(200);
      await update(c.id, { visibility: 'private' });
      await expectNotFound(await get(via(plain, pageOf(c))));
      expect((await get(via(withPrivate, pageOf(c)))).status).toBe(200);
    }
  });

  test('34. Any change to stricter: a signed image or thumbnail address handed out before the change stops working from the next request, even if it has not expired yet.', async () => {
    const c = await character({ visibility: 'unlisted' });
    const img = await image({ parent: c.id, visibility: 'unlisted' });
    const page = (await get(via(await shareLink(c.id), pageOf(c)))).text;
    const urls = [srcFor(page, img.id, 'display'), srcFor(page, img.id, 'thumb')];
    for (const u of urls) expect((await get(u)).status).toBe(200);
    await update(img.id, { visibility: 'private' });
    for (const u of urls) await expectNotFound(await get(u));
  });

  test('35. Private or unlisted to public: the plain address works and the item joins the homepage, sitemap, RSS, search and tag pages.', async () => {
    for (const from of ['private', 'unlisted']) {
      const tag = uid('tag');
      const c = await character({ visibility: from, tags: [tag] });
      await expectNotFound(await get(pageOf(c)));
      await update(c.id, { visibility: 'public' });
      expect((await get(pageOf(c))).status).toBe(200);
      presentIn(await publicSurfaces(c.title, tag), c);
    }
  });

  test('36. Making a folder stricter makes everything inside it stricter at once, including through share links made on a character inside it.', async () => {
    const f = await folder({ visibility: 'public' });
    const c = await character({ parent: f.id, visibility: 'public' });
    const img = await image({ parent: c.id, visibility: 'public' });
    const t = await shareLink(c.id);
    expect((await get(pageOf(c))).status).toBe(200);
    await update(f.id, { visibility: 'private' });
    await expectNotFound(await get(pageOf(c)));
    await expectNotFound(await get(via(t, pageOf(c))));
    await expectNotFound(await get(`/i/${img.id}/display`));
    absentFrom(await publicSurfaces(c.title), c);
  });

  test('37. Moving an item into a stricter folder makes it stricter at once.', async () => {
    const open = await folder({ visibility: 'public' });
    const closed = await folder({ visibility: 'private' });
    const c = await character({ parent: open.id, visibility: 'public' });
    expect((await get(pageOf(c))).status).toBe(200);
    await update(c.id, { parent_id: closed.id });
    await expectNotFound(await get(pageOf(c)));
    absentFrom(await publicSurfaces(c.title), c);
  });

  test('38. A revoked share link gives Not found for every page and image it covered, from the next request. Signed addresses it handed out stop working too.', async () => {
    const c = await character({ visibility: 'unlisted' });
    const img = await image({ parent: c.id, visibility: 'unlisted' });
    const t = await shareLink(c.id);
    const page = (await get(via(t, pageOf(c)))).text;
    const urls = [srcFor(page, img.id, 'display'), srcFor(page, img.id, 'thumb')];
    await revoke(t);
    await expectNotFound(await get(via(t, pageOf(c))));
    for (const u of urls) await expectNotFound(await get(u));
  });

  test('39. Resetting a share link kills the old address and the new one works with the same rules.', async () => {
    const c = await character({ visibility: 'unlisted' });
    const secret = await image({ parent: c.id, visibility: 'private' });
    const old = await shareLink(c.id);
    const fresh = await reset(old);
    expect(fresh).not.toBe(old);
    await expectNotFound(await get(via(old, pageOf(c))));
    const res = await get(via(fresh, pageOf(c)));
    expect(res.status).toBe(200);
    expect(res.text).not.toContain(secret.id);
  });

  test('40. An expired share link acts like a revoked one.', async () => {
    const c = await character({ visibility: 'unlisted' });
    const img = await image({ parent: c.id, visibility: 'unlisted' });
    const t = await shareLink(c.id, { expires_at: now() + 5 * MIN });
    const page = (await get(via(t, pageOf(c)))).text;
    const src = srcFor(page, img.id);
    const later = now() + 6 * MIN;
    await expectNotFound(await get(via(t, pageOf(c)), { at: later }));
    await expectNotFound(await get(src, { at: later }));
  });

  test('41. A share link never makes anything indexable: every page opened through a link has `noindex` and never joins the sitemap.', async () => {
    const f = await folder({ visibility: 'public' });
    const pub = await character({ parent: f.id, visibility: 'public' });
    const unl = await character({ parent: f.id, visibility: 'unlisted' });
    const t = await shareLink(f.id);
    for (const path of [`/f/${f.id}`, pageOf(pub), pageOf(unl)]) expect(hasNoindex(await get(via(t, path))), path).toBe(true);
    const sitemap = (await get('/sitemap.xml')).text;
    expect(sitemap).not.toContain(unl.id);
    expect(sitemap).not.toContain('/s/');
    expect(sitemap).not.toContain(t);
  });
});
