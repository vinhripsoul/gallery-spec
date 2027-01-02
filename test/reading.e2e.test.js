// Pages stay readable: everything that can be opened has a name, and nothing said for readability names hidden things.
import { describe, test, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { folder, character, outfit, image, relate, get } from './helpers.js';

const pageOf = (c) => `/c/${c.id}`;
const alts = (html) => [...html.matchAll(/<img[^>]*\salt="([^"]*)"/g)].map((m) => m[1]);

describe('Readable pages', () => {
  test('R1. An image with no title is named after its page, and the numbering does not reveal hidden images.', async () => {
    const c = await character({ visibility: 'public', title: 'Wren' });
    await image({ parent: c.id, visibility: 'public', title: '' });
    await image({ parent: c.id, visibility: 'private', title: '' });
    await image({ parent: c.id, visibility: 'public', title: '' });
    expect(alts((await get(pageOf(c))).text)).toEqual(['Wren, image 1', 'Wren, image 2']);
  });

  test('R2. The Relationships heading shows only when the viewer can see a relationship.', async () => {
    const c = await character({ visibility: 'public' });
    await relate(c.id, (await character({ visibility: 'private' })).id, 'rival');
    expect((await get(pageOf(c))).text).not.toContain('Relationships');
    await relate(c.id, (await character({ visibility: 'public' })).id, 'sister');
    expect((await get(pageOf(c))).text).toMatch(/<h2>Relationships<\/h2>/);
  });

  test('R3. The Not found page sets its language, fits a phone and links to the gallery.', async () => {
    const res = await get(`/c/${randomUUID()}`);
    expect(res.status).toBe(404);
    expect(res.text).toContain('<html lang="en">');
    expect(res.text).toContain('name="viewport"');
    expect(res.text).toMatch(/<a href="\/">Go to the gallery<\/a>/);
  });

  test('R4. An empty wall says so in real text, the same whether it is empty or its images are hidden.', async () => {
    // Each in its own folder, so neither page has next/prev links.
    const alone = async () => character({ parent: (await folder({ visibility: 'public' })).id, visibility: 'public', title: 'Same' });
    const empty = await alone(), hidden = await alone();
    await image({ parent: hidden.id, visibility: 'private' });
    const [a, b] = await Promise.all([empty, hidden].map(async (c) => (await get(pageOf(c))).text.replaceAll(c.id, '')));
    expect(a).toContain('<p class="empty">Nothing on this wall yet.</p>');
    expect(b).toBe(a);
  });

  test('R5. A hidden outfit leaves no trace in the outfit list.', async () => {
    const c = await character({ visibility: 'public' });
    await outfit({ parent: c.id, visibility: 'private' });
    expect((await get(pageOf(c))).text).not.toContain('class="outfits"');
  });

  // Safari with VoiceOver stops saying "list, 3 items" when a list has no bullets, unless the list says what it is.
  test('R6. Every list without bullets still tells screen readers it is a list.', async () => {
    const f = await folder({ visibility: 'public' });
    const c = await character({ parent: f.id, visibility: 'public' });
    await image({ parent: c.id, visibility: 'public' });
    await relate(c.id, (await character({ visibility: 'public' })).id, 'sister');
    for (const [path, kinds] of [['/', ['grid']], [`/f/${f.id}`, ['grid']], [pageOf(c), ['gallery', 'relationships']]]) {
      const lists = [...(await get(path)).text.matchAll(/<ul\b[^>]*>/g)].map((m) => m[0]);
      expect(lists, path).toEqual(kinds.map((k) => `<ul class="${k}" role="list">`));
    }
  });
});
