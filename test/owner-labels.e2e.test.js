// Private and unlisted labels, seen only by the owner. One test per line of specs/owner-labels.md.
import { describe, test, expect } from 'vitest';
import { folder, character, outfit, image, shareLink, get } from './helpers.js';

const at = (kind, item) => `/${kind}/${item.id}`;
const own = async (path) => (await get(path, { as: 'owner' })).text;
const PRIVATE = 'Private: only you, and share links set to include private items';
const UNLISTED = 'Unlisted: only you, and people with a share link';
// The words of every label on a page, in order.
const labels = (html) => [...html.matchAll(/<span class="vis">([\s\S]*?)<\/span><\/span>/g)].map((m) => m[1].replace(/<[^>]*>/g, '').replaceAll('&quot;', '"'));
// The list entry that holds a given item.
const entry = (html, id) => [...html.matchAll(/<li>[\s\S]*?<\/li>/g)].map((m) => m[0]).find((li) => li.includes(id)) ?? '';

describe('Owner labels', () => {
  test('B1. A private or unlisted page says which it is and who can see it.', async () => {
    for (const [visibility, words] of [['private', PRIVATE], ['unlisted', UNLISTED]]) {
      for (const [kind, make] of [['f', folder], ['c', character], ['o', outfit]]) {
        const parent = kind === 'o' ? (await character({ visibility: 'public' })).id : undefined;
        expect(labels(await own(at(kind, await make({ parent, visibility }))))).toEqual([words]);
      }
    }
  });

  test('B2. When something above makes the page hidden, the label names it.', async () => {
    const f = await folder({ visibility: 'private', title: 'Top "drawer"' });
    const c = await character({ parent: f.id, visibility: 'public' });
    expect(labels(await own(at('c', c)))).toEqual([`${PRIVATE}, because "Top "drawer"" is private`]);
    const both = await character({ parent: f.id, visibility: 'private' });
    expect(labels(await own(at('c', both)))[0]).not.toContain('because');
  });

  test('B3. In a folder, each hidden item has its label.', async () => {
    const f = await folder({ visibility: 'public' });
    const [pub, unl, pri] = await Promise.all(['public', 'unlisted', 'private'].map((visibility) => character({ parent: f.id, visibility })));
    const html = await own(at('f', f));
    expect([pub, unl, pri].map((c) => labels(entry(html, c.id)))).toEqual([[], ['Unlisted'], ['Private']]);
  });

  test('B4. An outfit or picture has a label only when it is stricter than the page around it.', async () => {
    const c = await character({ visibility: 'unlisted' });
    const same = await image({ parent: c.id, visibility: 'public' });
    const wip = await image({ parent: c.id, visibility: 'private' });
    await outfit({ parent: c.id, visibility: 'public' });
    const secret = await outfit({ parent: c.id, visibility: 'private' });
    await image({ parent: secret.id, visibility: 'public' });
    const html = await own(at('c', c));
    expect(labels(entry(html, same.id))).toEqual([]);
    expect(labels(entry(html, wip.id))).toEqual(['Private']);
    expect(labels(html)).toEqual([UNLISTED, 'Private', 'Private']); // page, picture, outfit
    expect(labels(html.split('<section').find((s) => s.includes(secret.id)))).toEqual(['Private']);
  });

  test('B5. Public things have no label.', async () => {
    const f = await folder({ visibility: 'public' });
    const c = await character({ parent: f.id, visibility: 'public' });
    await image({ parent: c.id, visibility: 'public' });
    for (const path of [at('f', f), at('c', c), '/']) expect(await own(path)).not.toContain('class="vis"');
  });

  test('B6. Visitors and share-link viewers never see a label.', async () => {
    const f = await folder({ visibility: 'private' });
    const c = await character({ parent: f.id, visibility: 'private' });
    await image({ parent: c.id, visibility: 'private' });
    await outfit({ parent: c.id, visibility: 'private' });
    const t = await shareLink(f.id, { include_private: true });
    const open = await character({ visibility: 'public' });
    await image({ parent: open.id, visibility: 'private' });
    const seen = await Promise.all([get(`/s/${t}${at('f', f)}`), get(`/s/${t}${at('c', c)}`), get(at('c', open)), get('/'),
      get(`/s/${t}${at('c', c)}`, { as: 'owner' })]); // a share link shows the owner what its viewers see
    for (const res of seen) {
      expect(res.status).toBe(200);
      expect(res.text).not.toMatch(/class="vis"|only you, and/);
    }
  });

  test('B7. Right-click works for the owner and stays blocked for everyone else.', async () => {
    const blocked = '<body oncontextmenu="return false">';
    const c = await character({ visibility: 'public' });
    const link = `/s/${await shareLink(c.id)}${at('c', c)}`;
    for (const path of [at('c', c), '/']) {
      expect((await get(path)).text).toContain(blocked);
      expect(await own(path)).toContain('<body>');
    }
    expect((await get(link)).text).toContain(blocked);
  });
});
