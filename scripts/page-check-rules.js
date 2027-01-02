// The second half of `npm run test:pages`: the rules that depend on a share link, on time passing, or on
// something changing after a page was opened. Each viewer is a separate browser with its own cookies and cache.
// These rules don't depend on the screen, so they run once; the kinds of page only they open are also
// laid out and saved at every width. Same numbering as page-check.js.
import { createHmac } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { BASE, folder, character, outfit, update, relate, shareLink, revoke, reset, uid, MIN } from '../test/helpers.js';

const DAY = 24 * 60 * MIN;
const ART = [500, 600, '#c4a08c', '#6e5243'];
const pageOf = (it) => `/c/${it.id}`;
const folderOf = (it) => `/f/${it.id}`;
const via = (token, path) => `/s/${token}${path}`;
const signed = (u) => /[?&]sig=/.test(u);
const must = (ok, problem) => { if (!ok) throw new Error(problem); };

// One browser. Pages are opened in a real tab.
async function newViewer(browser, size) {
  const ctx = await browser.newContext(size);
  const tab = await ctx.newPage();
  tab.setDefaultTimeout(5000);
  const v = { ctx, tab };
  v.setClock = (at) => ctx.setExtraHTTPHeaders(at ? { 'x-test-now': String(at) } : {});
  v.open = async (path) => {
    const res = await tab.goto(new URL(path, BASE).href, { waitUntil: 'load' });
    return { status: res.status(), robots: res.headers()['x-robots-tag'] || '', html: await res.text() };
  };
  // Everything a page shows or links to for one picture.
  v.addresses = (id) => tab.evaluate((id) => [...document.querySelectorAll('img, a')].map((e) => e.src || e.href).filter((u) => u.includes(id)), id);
  v.press = (locator) => Promise.all([tab.waitForNavigation({ waitUntil: 'load' }), locator.click()]);

  v.opens = async (path, title, what = path) => {
    const res = await v.open(path);
    must(res.status === 200, `${what}: expected the page, got ${res.status}`);
    must((await tab.locator('h1').innerText()) === title, `${what}: wrong page`);
    return res;
  };
  v.notFound = async (path, what = path) => {
    const made = await v.open(`/c/${uid('made-up')}`);
    const res = await v.open(path);
    must(res.status === 404 && res.html === made.html && res.robots === made.robots, `${what}: expected the same Not found as a made-up address, got ${res.status}`);
  };
  // The picture is on the page, and the browser could draw it. Returns its address there.
  v.sees = async (img, what = 'picture') => {
    const pic = tab.locator(`ul.gallery img[src*="${img.id}"]`);
    must((await pic.count()) === 1, `${what}: not on the page`);
    must(await pic.evaluate((i) => i.complete && i.naturalWidth > 0), `${what}: on the page but did not load`);
    return pic.evaluate((i) => i.src);
  };
  v.opensPicture = async (address, what) => must((await v.open(address)).status === 200, `${what}: did not open`);
  v.download = async (img) => {
    const [file] = await Promise.all([tab.waitForEvent('download'), tab.locator(`ul.gallery a[download][href*="${img.id}"]`).click()]);
    return { name: file.suggestedFilename(), bytes: await readFile(await file.path()) };
  };
  return v;
}

export async function checkRules({ browser, check, upload, sizes, out, password }) {
  const viewer = () => newViewer(browser, sizes.desktop);
  const visitor = await viewer(), guest = await viewer(); // guest opens share links
  const rule = (name, fn) => check('rules', name, async () => { await fn(); return true; });
  const pic = (parent, visibility, size = ART) => upload(parent.id, uid('picture-'), size, visibility);
  const logIn = async () => {
    const v = await viewer();
    await v.open('/login');
    await v.tab.fill('input[type=password]', password);
    await v.press(v.tab.getByRole('button', { name: 'Log in', exact: true }));
    must(new URL(v.tab.url()).pathname === '/', 'could not log in');
    return v;
  };
  const owner = await logIn();

  // Where a visitor comes across a character. All of them, or none.
  const ALL = 'homepage,search,tag page,folder,sitemap,RSS';
  const places = async (c, { tag, parent }) => {
    const found = [];
    const tiles = [['homepage', '/'], ['search', `/search?q=${c.title}`], ['tag page', `/tag/${tag}`], ...(parent ? [['folder', folderOf(parent)]] : [])];
    for (const [name, path] of tiles) {
      const res = await visitor.open(path);
      // The search page may repeat what was typed, so only its tiles count.
      if (await visitor.tab.locator(`main a[href*="${c.id}"]`).count() || (name !== 'search' && res.html.includes(c.title))) found.push(name);
    }
    for (const [name, path] of [['sitemap', '/sitemap.xml'], ['RSS', '/rss.xml']]) {
      const text = await (await visitor.ctx.request.get(BASE + path)).text();
      if (text.includes(c.id) || text.includes(c.title)) found.push(name);
    }
    return found.join();
  };
  const listed = async (c, where, expected, when) => {
    const got = await places(c, where);
    must(got === expected, `${when}: listed on [${got}], expected [${expected}]`);
  };
  const count = async (f) => { await visitor.open(folderOf(f)); return visitor.tab.locator('p[data-count]').getAttribute('data-count'); };

  // ---------- A. Pages ----------
  await rule('9. A private page is Not found through a link without "include private"', async () => {
    const c = await character({ visibility: 'private' });
    await guest.notFound(via(await shareLink(c.id), pageOf(c)));
  });
  await rule('10. A private page opens through a link with "include private", with noindex', async () => {
    const c = await character({ visibility: 'private' });
    const img = await pic(c, 'private');
    const res = await guest.opens(via(await shareLink(c.id, { include_private: true }), pageOf(c)), c.title);
    must(/noindex/.test(res.robots) && /name="robots" content="noindex"/.test(res.html), 'no noindex');
    await guest.sees(img);
  });
  await rule('12. A new character and picture with no visibility chosen are unlisted', async () => {
    const c = await character();
    const r = await fetch(`${BASE}/api/images?parent_id=${c.id}`, { method: 'POST', body: (await pic(c, 'private')).bytes,
      headers: { 'content-type': 'image/png', cookie: (await owner.ctx.cookies()).map((k) => `${k.name}=${k.value}`).join('; ') } });
    const img = await r.json();
    await visitor.notFound(pageOf(c));
    await owner.opens(pageOf(c), c.title);
    must(/^Unlisted/.test(await owner.tab.locator('h1 + .vis').innerText()), 'the owner does not see the Unlisted label');
    await guest.opens(via(await shareLink(c.id), pageOf(c)), c.title);
    await guest.sees(img, 'picture with no visibility chosen');
    await update(c.id, { visibility: 'public' });
    must(!(await visitor.opens(pageOf(c), c.title)).html.includes(img.id), 'a visitor sees the picture');
  });
  await rule('13. A public character in a private folder acts like a private one', async () => {
    const tag = uid('tag'), f = await folder({ visibility: 'private' });
    const c = await character({ parent: f.id, visibility: 'public', tags: [tag] });
    await visitor.notFound(pageOf(c));
    await guest.notFound(via(await shareLink(c.id), pageOf(c)), 'link without "include private"');
    await guest.opens(via(await shareLink(c.id, { include_private: true }), pageOf(c)), c.title);
    await listed(c, { tag }, '', 'in a private folder');
  });
  await rule('14. A public picture on an unlisted character acts like an unlisted one', async () => {
    const c = await character({ visibility: 'unlisted' });
    const img = await pic(c, 'public');
    for (const v of ['display', 'thumb']) await visitor.notFound(`/i/${img.id}/${v}`);
    await guest.opens(via(await shareLink(c.id), pageOf(c)), c.title);
    must(signed(await guest.sees(img)), 'its address is not signed');
  });
  await rule('16. A link on one character opens no other character and not their folder', async () => {
    const f = await folder({ visibility: 'unlisted' });
    const a = await character({ parent: f.id, visibility: 'unlisted' });
    const b = await character({ parent: f.id, visibility: 'unlisted' });
    await relate(a.id, b.id, 'rival');
    const t = await shareLink(a.id, { include_private: true });
    const res = await guest.opens(via(t, pageOf(a)), a.title);
    must(!res.html.includes(b.id) && !res.html.includes(b.title), 'the page mentions the other character');
    await guest.notFound(via(t, pageOf(b)), 'the other character');
    await guest.notFound(via(t, folderOf(f)), 'the folder');
  });
  await rule('17. A folder link covers what is inside, also when added later. Private items need "include private"', async () => {
    const f = await folder({ visibility: 'unlisted' });
    const plain = await shareLink(f.id), withPrivate = await shareLink(f.id, { include_private: true });
    const sub = await folder({ parent: f.id, visibility: 'unlisted' });
    const later = await character({ parent: sub.id, visibility: 'unlisted' });
    const secret = await character({ parent: f.id, visibility: 'private' });
    const res = await guest.opens(via(plain, folderOf(f)), f.title);
    must(!res.html.includes(secret.id) && !res.html.includes(secret.title), 'the folder page mentions the private character');
    // Click through like a person would: folder, folder inside it, character.
    for (const it of [sub, later]) {
      await guest.press(guest.tab.locator('ul.grid a', { hasText: it.title }));
      must((await guest.tab.locator('h1').innerText()) === it.title, 'clicking a tile did not open it');
    }
    await guest.notFound(via(plain, pageOf(secret)), 'private character, plain link');
    await guest.opens(via(withPrivate, folderOf(f)), f.title);
    await guest.press(guest.tab.locator('ul.grid a', { hasText: secret.title }));
    must((await guest.tab.locator('h1').innerText()) === secret.title, 'private character does not open with "include private"');
  });
  await rule('18. Through a share link, a relationship to a hidden character is gone too', async () => {
    const [a, b] = [await character({ visibility: 'public' }), await character({ visibility: 'unlisted' })];
    const label = uid('label-');
    await relate(a.id, b.id, label);
    must((await owner.opens(pageOf(a), a.title)).html.includes(label), 'the owner does not see it');
    const res = await guest.opens(via(await shareLink(a.id), pageOf(a)), a.title);
    for (const trace of [b.title, b.id, label, 'data-relationship', 'Relationships']) must(!res.html.includes(trace), `the page still has "${trace}"`);
  });

  // ---------- B. Image files ----------
  await rule('21. Unlisted and private pictures open only from a signed address', async () => {
    const c = await character({ visibility: 'public' });
    const t = await shareLink(c.id, { include_private: true });
    for (const level of ['unlisted', 'private']) {
      const img = await pic(c, level);
      for (const v of ['display', 'thumb', 'original']) await visitor.notFound(`/i/${img.id}/${v}`, `${level} ${v}`);
      await guest.opens(via(t, pageOf(c)), c.title);
      must(signed(await guest.sees(img, level)), `${level}: address not signed`);
      for (const u of await guest.addresses(img.id)) { must(signed(u), `${level}: address not signed`); await guest.opensPicture(u, level); }
    }
  });
  await rule('22. Only a viewer allowed to see a picture is given its address', async () => {
    const c = await character({ visibility: 'public' });
    const img = await pic(c, 'private');
    must(!(await visitor.opens(pageOf(c), c.title)).html.includes(img.id), 'a visitor got it');
    must(!(await guest.opens(via(await shareLink(c.id), pageOf(c)), c.title)).html.includes(img.id), 'a link without "include private" got it');
    await guest.opens(via(await shareLink(c.id, { include_private: true }), pageOf(c)), c.title);
    await guest.sees(img);
  });
  await rule('23. A signed picture address works for 15 minutes and cannot be stretched', async () => {
    const c = await character({ visibility: 'unlisted' });
    const img = await pic(c, 'unlisted');
    await guest.opens(via(await shareLink(c.id), pageOf(c)), c.title);
    const kept = await guest.addresses(img.id);
    must(kept.length === 2, `expected a small and a large address, got ${kept.length}`);
    for (const u of kept) {
      const start = Date.now();
      try {
        await guest.setClock(start + 14 * MIN);
        await guest.opensPicture(u, 'after 14 minutes');
        await guest.setClock(start + 16 * MIN);
        await guest.notFound(u, 'after 16 minutes');
        const longer = new URL(u);
        longer.searchParams.set('exp', Number(longer.searchParams.get('exp')) + 3600);
        await guest.notFound(longer.href, 'with a later end time typed in');
      } finally { await guest.setClock(); }
    }
  });
  await rule('24. Visitors and link holders get the display copy, never the original', async () => {
    const c = await character({ visibility: 'public' });
    const img = await pic(c, 'public', [2000, 1000, '#96aac8', '#475a78']);
    for (const [who, v, path] of [['visitor', visitor, pageOf(c)], ['link holder', guest, via(await shareLink(c.id), pageOf(c))]]) {
      const res = await v.opens(path, c.title);
      must(!res.html.includes('/original') && !(await v.tab.locator('a[download]').count()), `${who}: the page offers the original`);
      await v.press(v.tab.locator(`ul.gallery a[href*="${img.id}"]`));
      must((await v.tab.evaluate(() => document.images[0].naturalWidth)) === 1600, `${who}: clicking the picture did not open the 1600-wide copy`);
      const bytes = await (await v.ctx.request.get(v.tab.url())).body();
      must(!bytes.equals(img.bytes), `${who}: got the original file`);
      await v.notFound(`/i/${img.id}/original`, `${who}, original`);
    }
  });
  await rule('25 and 27. The original downloads for the owner and a "download allowed" link only, unchanged, named by its random id', async () => {
    const c = await character({ visibility: 'unlisted', title: uid('Zelda') });
    const img = await pic(c, 'unlisted');
    const t = await shareLink(c.id, { download: true });
    for (const [who, v, path] of [['owner', owner, pageOf(c)], ['link holder', guest, via(t, pageOf(c))]]) {
      await v.opens(path, c.title);
      for (const u of await v.addresses(img.id)) must(!u.includes(c.title) && !u.includes(img.title), `${who}: an address contains a name`);
      const file = await v.download(img);
      must(file.bytes.equals(img.bytes), `${who}: the download differs from the upload`);
      must(file.name === `${img.id}.png`, `${who}: the file is called ${file.name}`);
    }
    await owner.opens(pageOf(c), c.title);
    for (const u of await owner.addresses(img.id)) await visitor.notFound(u, "address copied from the owner's page");
    await guest.opens(via(await shareLink(c.id), pageOf(c)), c.title);
    must(!(await guest.tab.locator('a[download]').count()), 'a link without "download allowed" has a download button');
  });
  await rule('26. A watermark link shows marked copies, and the original stays unchanged', async () => {
    const c = await character({ visibility: 'public' });
    const img = await pic(c, 'public', [1000, 1200, '#56694a', '#aac096']);
    await guest.opens(via(await shareLink(c.id, { watermark: true }), pageOf(c)), c.title);
    await guest.sees(img);
    const marked = await guest.addresses(img.id);
    must(marked.length === 2 && marked.every((u) => u.includes('/watermarked')), 'the page uses an unmarked copy');
    must(!(await guest.tab.locator('a[download]').count()), 'the page offers a download');
    // Compare what is drawn: the mark must change a visible share of each picture, and not replace it.
    for (const u of marked) {
      const changed = await guest.tab.evaluate(async ([a, b]) => {
        const draw = async (src) => {
          const i = new Image(); i.src = src; await i.decode();
          const g = Object.assign(document.createElement('canvas'), { width: i.naturalWidth, height: i.naturalHeight }).getContext('2d');
          g.drawImage(i, 0, 0);
          return g.getImageData(0, 0, i.naturalWidth, i.naturalHeight).data;
        };
        const [x, y] = [await draw(a), await draw(b)];
        if (x.length !== y.length) return 'a different size';
        let n = 0;
        for (let i = 0; i < x.length; i += 4) if (Math.abs(x[i] - y[i]) + Math.abs(x[i + 1] - y[i + 1]) + Math.abs(x[i + 2] - y[i + 2]) > 60) n++;
        return n / (x.length / 4);
      }, [u, `/i/${img.id}/${u.includes('watermarked-thumb') ? 'thumb' : 'display'}`]);
      must(changed > 0.005 && changed < 0.5, `share of the picture the mark changes: ${changed}`);
    }
    await owner.opens(pageOf(c), c.title);
    must((await owner.download(img)).bytes.equals(img.bytes), 'the original changed');
  });

  // ---------- C. Thumbnails ----------
  await rule('28. A thumbnail has a plain address if public, a signed one if not', async () => {
    const c = await character({ visibility: 'public' });
    const pics = {};
    for (const level of ['public', 'unlisted', 'private']) pics[level] = await pic(c, level);
    await guest.opens(via(await shareLink(c.id, { include_private: true }), pageOf(c)), c.title);
    for (const [level, img] of Object.entries(pics)) {
      const src = await guest.sees(img, level);
      must(src.includes('/thumb') && signed(src) === (level !== 'public'), `${level}: wrong kind of address`);
    }
    await visitor.opensPicture(`/i/${pics.public.id}/thumb`, 'public thumbnail');
    for (const level of ['unlisted', 'private']) await visitor.notFound(`/i/${pics[level].id}/thumb`, `${level} thumbnail`);
  });
  await rule("29 and 30. A hidden cover never shows: visitors get the plain fallback cover, and it isn't in link previews", async () => {
    const top = await folder({ visibility: 'public' });
    const f = await folder({ parent: top.id, visibility: 'public' });
    const c = await character({ parent: f.id, visibility: 'public' });
    for (const level of ['private', 'unlisted']) {
      const hidden = await pic(c, level);
      for (const it of [f, c]) await update(it.id, { cover_image_id: hidden.id });
      for (const [path, tile] of [['/', c], [folderOf(top), f], [folderOf(f), c], [pageOf(c)]]) {
        const res = await visitor.open(path);
        must(res.status === 200 && !res.html.includes(hidden.id), `${level} cover found on ${path}`);
        if (!tile) continue;
        const cover = visitor.tab.locator(`ul.grid a[href*="${tile.id}"] img`);
        await cover.scrollIntoViewIfNeeded();
        must(/fallback/.test(await cover.getAttribute('src')) && await cover.evaluate((i) => i.naturalWidth > 0), `no fallback cover on ${path}`);
      }
    }
  });

  // ---------- D. When visibility changes after a link was shared ----------
  await rule('31. Public to unlisted: the page leaves every list at once, and its share link keeps working', async () => {
    const tag = uid('tag'), parent = await folder({ visibility: 'public' });
    const c = await character({ parent: parent.id, visibility: 'public', tags: [tag] });
    const t = await shareLink(c.id);
    await listed(c, { tag, parent }, ALL, 'while public');
    must((await count(parent)) === '1', 'folder count while public');
    await visitor.opens(pageOf(c), c.title);
    await update(c.id, { visibility: 'unlisted' });
    await visitor.notFound(pageOf(c));
    await listed(c, { tag, parent }, '', 'once unlisted');
    must((await count(parent)) === '0', 'folder count once unlisted');
    await guest.opens(via(t, pageOf(c)), c.title);
  });
  await rule('32. Public to unlisted: pictures the browser already loaded stop opening, with no cached copy', async () => {
    const c = await character({ visibility: 'public' });
    const img = await pic(c, 'public');
    await visitor.opens(pageOf(c), c.title);
    const kept = await visitor.addresses(img.id);
    must(kept.length === 2, `expected a small and a large address, got ${kept.length}`);
    const shows = (u) => visitor.tab.evaluate((u) => new Promise((done) => { const i = new Image(); i.onload = () => done(true); i.onerror = () => done(false); i.src = u; }), u);
    for (const u of kept) must(await shows(u), 'did not load while public');
    await update(c.id, { visibility: 'unlisted' });
    await visitor.open('/'); // a new page, so only the browser's saved copies could answer
    for (const u of kept) { must(!(await shows(u)), 'a saved copy is still shown'); await visitor.notFound(u, 'old address'); }
  });
  await rule('33. Public or unlisted to private: plain links stop, links with "include private" keep working', async () => {
    for (const from of ['public', 'unlisted']) {
      const c = await character({ visibility: from });
      const plain = await shareLink(c.id), withPrivate = await shareLink(c.id, { include_private: true });
      await guest.opens(via(plain, pageOf(c)), c.title, `${from}, plain link before`);
      await update(c.id, { visibility: 'private' });
      await guest.notFound(via(plain, pageOf(c)), `${from} to private, plain link`);
      await guest.opens(via(withPrivate, pageOf(c)), c.title, `${from} to private, "include private" link`);
    }
  });
  await rule('34. Made stricter: picture addresses handed out before stop at once', async () => {
    for (const what of ['picture', 'character']) {
      const c = await character({ visibility: 'unlisted' });
      const img = await pic(c, 'unlisted');
      await guest.opens(via(await shareLink(c.id), pageOf(c)), c.title);
      const kept = await guest.addresses(img.id);
      must(kept.length === 2 && kept.every(signed), 'expected two signed addresses');
      for (const u of kept) await guest.opensPicture(u, 'before the change');
      await update(what === 'picture' ? img.id : c.id, { visibility: 'private' });
      for (const u of kept) await guest.notFound(u, `after the ${what} became private`);
    }
  });
  await rule('35. Private or unlisted to public: the page opens and joins every list', async () => {
    for (const from of ['private', 'unlisted']) {
      const tag = uid('tag'), parent = await folder({ visibility: 'public' });
      const c = await character({ parent: parent.id, visibility: from, tags: [tag] });
      await visitor.notFound(pageOf(c));
      await listed(c, { tag, parent }, '', from);
      await update(c.id, { visibility: 'public' });
      await visitor.opens(pageOf(c), c.title);
      await listed(c, { tag, parent }, ALL, `${from} to public`);
    }
  });
  await rule('36. Making a folder stricter hides everything inside at once, also through links on a character inside', async () => {
    const tag = uid('tag'), f = await folder({ visibility: 'public' });
    const c = await character({ parent: f.id, visibility: 'public', tags: [tag] });
    const img = await pic(c, 'public');
    const t = await shareLink(c.id);
    await guest.opens(via(t, pageOf(c)), c.title);
    await visitor.opens(pageOf(c), c.title);
    const kept = await visitor.addresses(img.id);
    must(kept.length === 2, 'expected two picture addresses');
    await update(f.id, { visibility: 'private' });
    await visitor.notFound(pageOf(c), 'page');
    await guest.notFound(via(t, pageOf(c)), 'share link');
    for (const u of kept) await visitor.notFound(u, 'picture');
    await listed(c, { tag }, '', 'after the folder became private');
  });
  await rule('37. Moving a character into a stricter folder hides it at once', async () => {
    const tag = uid('tag'), parent = await folder({ visibility: 'public' });
    const c = await character({ parent: parent.id, visibility: 'public', tags: [tag] });
    await visitor.opens(pageOf(c), c.title);
    await update(c.id, { parent_id: (await folder({ visibility: 'private' })).id });
    await visitor.notFound(pageOf(c));
    await listed(c, { tag, parent }, '', 'after the move');
  });
  await rule('38. A revoked link stops opening every page and picture it covered', async () => {
    const f = await folder({ visibility: 'unlisted' });
    const c = await character({ parent: f.id, visibility: 'unlisted' });
    const img = await pic(c, 'unlisted');
    const t = await shareLink(f.id);
    await guest.opens(via(t, pageOf(c)), c.title);
    const kept = await guest.addresses(img.id);
    must(kept.length === 2, 'expected two picture addresses');
    for (const u of kept) await guest.opensPicture(u, 'before revoking');
    await revoke(t);
    for (const path of [folderOf(f), pageOf(c)]) await guest.notFound(via(t, path));
    for (const u of kept) await guest.notFound(u, 'picture address it handed out');
  });
  await rule('39. Resetting a link kills the old address, and the new one follows the same rules', async () => {
    const c = await character({ visibility: 'unlisted' });
    const [shown, secret] = [await pic(c, 'unlisted'), await pic(c, 'private')];
    const old = await shareLink(c.id, { download: true });
    await guest.opens(via(old, pageOf(c)), c.title);
    const fresh = await reset(old);
    await guest.notFound(via(old, pageOf(c)), 'old address');
    const res = await guest.opens(via(fresh, pageOf(c)), c.title, 'new address');
    await guest.sees(shown);
    must(!res.html.includes(secret.id), 'the new address shows a private picture');
    must((await guest.download(shown)).bytes.equals(shown.bytes), 'the new address lost "download allowed"');
  });
  await rule('40. An expired link acts like a revoked one', async () => {
    const c = await character({ visibility: 'unlisted' });
    const img = await pic(c, 'unlisted');
    const end = Date.now() + 5 * MIN, t = await shareLink(c.id, { expires_at: end });
    try {
      await guest.setClock(end - MIN);
      await guest.opens(via(t, pageOf(c)), c.title, 'a minute before the end');
      const kept = await guest.addresses(img.id);
      must(kept.length === 2, 'expected two picture addresses');
      await guest.setClock(end + MIN);
      await guest.notFound(via(t, pageOf(c)), 'a minute after the end');
      for (const u of kept) await guest.notFound(u, 'picture, a minute after the end');
    } finally { await guest.setClock(); }
  });
  await rule('41. Every page opened through a link has noindex and stays out of the sitemap', async () => {
    const f = await folder({ visibility: 'public' });
    const [pub, unl] = [await character({ parent: f.id, visibility: 'public' }), await character({ parent: f.id, visibility: 'unlisted' })];
    const o = await outfit({ parent: pub.id, visibility: 'public' });
    const t = await shareLink(f.id);
    for (const [path, title] of [[folderOf(f), f.title], [pageOf(pub), pub.title], [pageOf(unl), unl.title], [`/o/${o.id}`, o.title]]) {
      const res = await guest.opens(via(t, path), title);
      must(/noindex/.test(res.robots) && (await guest.tab.locator('meta[name=robots][content=noindex]').count()) === 1, `${path}: no noindex`);
    }
    const sitemap = await (await visitor.ctx.request.get(`${BASE}/sitemap.xml`)).text();
    must(sitemap.includes(pub.id), 'the public character is missing from the sitemap');
    for (const trace of [unl.id, t, '/s/']) must(!sitemap.includes(trace), `the sitemap contains ${trace}`);
  });

  // ---------- pages only these viewers see, at every width ----------
  const f = await folder({ title: 'Shared cast', visibility: 'unlisted' });
  const wren = await character({ parent: f.id, title: 'Wren', visibility: 'unlisted' });
  const colours = { portrait: [800, 1000, '#c4a08c', '#6e5243'], 'full body': [600, 1100, '#96aac8', '#475a78'], 'ref sheet': [1400, 800, '#efece6', '#5a4a6e'] };
  for (const [name, size] of Object.entries(colours)) {
    const img = await upload(wren.id, `Wren ${name}`, size, 'unlisted');
    if (name === 'portrait') await update(wren.id, { cover_image_id: img.id });
  }
  await character({ parent: f.id, title: 'Sable', visibility: 'private' });
  const coat = await outfit({ parent: wren.id, title: 'Travel coat', visibility: 'unlisted' });
  await upload(coat.id, 'Wren in a coat', colours.portrait, 'unlisted');
  const pages = {
    'folder-by-share-link': via(await shareLink(f.id), folderOf(f)),
    'folder-by-include-private-link': via(await shareLink(f.id, { include_private: true }), folderOf(f)),
    'watermark-link': via(await shareLink(wren.id, { watermark: true }), pageOf(wren)),
    'download-link': via(await shareLink(wren.id, { download: true }), pageOf(wren)),
    'outfit-by-share-link': via(await shareLink(wren.id), `/o/${coat.id}`),
  };
  for (const [size, options] of Object.entries(sizes)) {
    const v = await newViewer(browser, options);
    for (const [name, path] of Object.entries(pages)) {
      await check(`${size}, ${name}`, 'Layout: every image loaded and nothing runs off the side', async () => {
        const { status } = await v.open(path);
        await v.tab.screenshot({ path: `${out}/${size}-${name}.png`, fullPage: true });
        const got = await v.tab.evaluate(() => ({ images: document.images.length, broken: [...document.images].filter((i) => !i.complete || !i.naturalWidth).length, over: document.documentElement.scrollWidth - window.innerWidth }));
        return (status === 200 && got.images > 0 && !got.broken && got.over <= 0) || { status, ...got };
      });
    }
    await v.ctx.close();
  }

  // ---------- login and sessions ----------
  const secret = await character({ visibility: 'private' }), hiddenToo = await character({ visibility: 'unlisted' });
  const secretPic = await pic(secret, 'private');
  const loggedIn = (v, what) => v.opens(pageOf(secret), secret.title, what);
  const loggedOut = (v, what) => v.notFound(pageOf(secret), what);
  const button = (v, name) => v.tab.getByRole('button', { name, exact: true });
  const copyOf = async (v) => { const c = await viewer(); await c.ctx.addCookies(await v.ctx.cookies()); return c; };
  // A browser still holding the cookie of a login nobody used for 7 days. The browser's own clock has not moved, so only the site can refuse it.
  const expired = async () => { const v = await logIn(); await v.setClock(Date.now() + 7 * DAY + MIN); return v; };

  await rule('L2. An empty password is not accepted', async () => {
    const v = await viewer();
    await v.open('/login');
    await button(v, 'Log in').click();
    must(new URL(v.tab.url()).pathname === '/login' && await v.tab.locator('input[type=password]:invalid').count() === 1, 'the browser sent an empty password');
    await v.tab.locator('input[type=password]').evaluate((i) => i.removeAttribute('required')); // and if it does get sent
    await v.press(button(v, 'Log in'));
    must(await v.tab.getByText('Wrong password').isVisible(), 'no "Wrong password"');
    must(!(await v.ctx.cookies()).length, 'a session started');
    await loggedOut(v, 'private page');
  });
  await rule('L3. A login outlives closing the browser', async () => {
    const [cookie] = await (await logIn()).ctx.cookies();
    must(cookie.expires > Date.now() / 1000 + 6 * 24 * 3600, 'the browser drops the cookie when it closes');
    must(cookie.httpOnly && cookie.secure && cookie.sameSite === 'Lax', 'the cookie is missing a protection');
  });
  await rule('L4. Two browsers get two different logins', async () => {
    const [[a], [b]] = [await (await logIn()).ctx.cookies(), await (await logIn()).ctx.cookies()];
    must(a.value && b.value && a.value !== b.value, 'same cookie');
  });
  await rule('L5. A login unused for 7 days has ended, and the form is back', async () => {
    const almost = await logIn();
    await almost.setClock(Date.now() + 7 * DAY - MIN);
    await loggedIn(almost, 'a minute short of 7 days');
    const v = await expired();
    await loggedOut(v, 'after 7 days');
    await v.open('/login');
    must(await button(v, 'Log in').isVisible(), 'no login form');
  });
  await rule('L6. Using a login keeps it alive', async () => {
    const v = await logIn(), start = Date.now();
    for (const day of [6, 12]) { await v.setClock(start + day * DAY); await loggedIn(v, `day ${day}`); }
    await v.setClock(start + 19 * DAY + MIN);
    await loggedOut(v, 'day 19, unused since day 12');
  });
  await rule('L7. A never-expiring cookie from before this feature is refused', async () => {
    const v = await viewer(); // signing key from test/global-setup.js
    await v.ctx.addCookies([{ name: 'session', url: BASE, value: createHmac('sha256', 'test-signing-secret').update('owner-session').digest('hex') }]);
    await loggedOut(v);
  });
  await rule('L8. No other page points to the login page', async () => {
    const pub = await character({ visibility: 'public' });
    for (const v of [owner, visitor]) for (const path of ['/', pageOf(pub)]) {
      await v.open(path);
      must(!(await v.tab.locator('a[href*="log"], form, button').count()), `${path} has a login or logout link`);
    }
  });
  await rule('L9. "Log out" ends this browser and any copy of its cookie, and no other', async () => {
    const [laptop, phone] = [await logIn(), await logIn()];
    const copy = await copyOf(laptop);
    await loggedIn(copy, 'copied cookie before');
    await laptop.open('/login');
    await laptop.press(button(laptop, 'Log out'));
    await loggedOut(laptop, 'laptop');
    await loggedOut(copy, 'copied cookie');
    await loggedIn(phone, 'phone');
  });
  await rule('L11. Opening a logout address as a link does nothing', async () => {
    const v = await logIn();
    for (const path of ['/logout', '/logout-all']) { await v.open(path); await loggedIn(v, `after opening ${path}`); }
  });
  await rule('L12. An expired login gets the plain Not found, with no hint to log in', async () => {
    const v = await expired();
    const made = await visitor.open(`/c/${uid('made-up')}`);
    for (const c of [secret, hiddenToo]) {
      await v.notFound(pageOf(c));
      must((await v.open(pageOf(c))).html === made.html, 'differs from what a visitor gets');
      must(!/log ?in/i.test(await v.tab.locator('body').innerText()), 'mentions logging in');
    }
  });
  await rule("L13. Picture addresses kept from the owner's page stop after logging out", async () => {
    const v = await logIn();
    await loggedIn(v);
    await v.sees(secretPic);
    const kept = await v.addresses(secretPic.id);
    must(kept.length === 3, `expected small, large and download addresses, got ${kept.length}`);
    const copy = await copyOf(v);
    for (const u of kept) must((await v.tab.evaluate(async (u) => (await fetch(u)).status, u)) === 200, 'did not open while logged in');
    await v.open('/login');
    await v.press(button(v, 'Log out'));
    for (const u of kept) { await v.notFound(u, 'after logging out'); await copy.notFound(u, 'copied cookie'); }
  });
  await rule('L14. With an expired login, a public page looks the same as for a visitor', async () => {
    const c = await character({ visibility: 'public' });
    const hidden = await outfit({ parent: c.id, visibility: 'private' });
    must((await owner.opens(pageOf(c), c.title)).html.includes(hidden.title), 'the owner does not see the private outfit');
    const res = await (await expired()).opens(pageOf(c), c.title);
    must(res.html === (await visitor.opens(pageOf(c), c.title)).html, 'differs from what a visitor gets');
  });
  await rule('L15. With an expired login, creating and editing are refused and nothing is saved', async () => {
    const c = await character({ visibility: 'public' });
    const v = await expired();
    const [made, edited] = [uid('New'), uid('Edited')];
    await v.opens(pageOf(c), c.title);
    const send = (method, path, body) => v.tab.evaluate(async ([method, path, body]) =>
      (await fetch(path, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).status, [method, path, body]);
    must((await send('POST', '/api/items', { kind: 'character', title: made, visibility: 'public' })) === 401, 'creating was not refused');
    must((await send('PATCH', `/api/items/${c.id}`, { title: edited })) === 401, 'editing was not refused');
    must(!(await visitor.open('/')).html.includes(made), 'the new character was saved');
    await visitor.opens(pageOf(c), c.title, 'the edited character');
  });
  // Last, because it also ends the login the helpers create things with.
  await rule('L10. "Log out on all devices" ends every login, and logging in again works', async () => {
    const [laptop, phone] = [await logIn(), await logIn()];
    await loggedIn(phone, 'phone before');
    const copy = await copyOf(laptop);
    await laptop.open('/login');
    await laptop.press(button(laptop, 'Log out on all devices'));
    for (const [what, v] of Object.entries({ laptop, phone, 'copied cookie': copy, 'first browser': owner })) await loggedOut(v, what);
    await loggedIn(await logIn(), 'after logging in again');
  });
}
