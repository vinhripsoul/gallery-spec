// Wall rows that fit their pictures: specs/picture-shapes.md, P1 to P7. P4 needs a real browser and is checked by hand.
import { describe, test, expect, inject } from 'vitest';
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { BASE, login, folder, character, outfit, image, shareLink, get, getItem, imgSrcs, urlsFor } from './helpers.js';

const pageOf = (it, kind = 'c') => `/${kind}/${it.id}`;
// The <img> tag for one picture, and the width and height it gives the browser.
const tagFor = (html, img) => [...html.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]).find((t) => t.includes(img.id));
const num = (tag, name) => Number(tag?.match(new RegExp(`\\s${name}="(\\d+)"`))?.[1]);
const shapeOf = (html, img) => [num(tagFor(html, img), 'width'), num(tagFor(html, img), 'height')];
const shapes = (html) => [...html.matchAll(/<img\b[^>]*>/g)].map(([t]) => [num(t, 'width'), num(t, 'height')]);

// Width and height from a WebP file itself (lossless, extended or lossy).
function webpSize(bytes) {
  const b = Buffer.from(bytes), type = b.toString('latin1', 12, 16);
  if (type === 'VP8L') { const n = b.readUInt32LE(21); return [(n & 0x3fff) + 1, ((n >>> 14) & 0x3fff) + 1]; }
  if (type === 'VP8X') return [b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1];
  if (type === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  throw new Error(`not a WebP file: ${type}`);
}

// Forget one picture's shape in the test database, as if it was uploaded before shapes were saved.
function forgetShape(id) {
  const state = inject('state'), file = join(state, 'forget.sql');
  writeFileSync(file, `DELETE FROM image_shapes WHERE id = '${id}';`);
  const r = spawnSync('npx', ['wrangler', 'd1', 'execute', 'gallery', '--local', '--persist-to', state, '--file', file],
    { encoding: 'utf8', shell: process.platform === 'win32', env: { ...process.env, WRANGLER_SEND_METRICS: 'false' } });
  if (r.status !== 0) throw new Error(`could not change the test database: ${r.stdout}${r.stderr}`);
}

describe('Wall rows that fit their pictures', () => {
  test('P1. The saved shape is the shape of the copy visitors see.', async () => {
    const c = await character({ visibility: 'public' });
    for (const size of [[1700, 340], [333, 1000], [120, 90]]) {
      const im = await image({ parent: c.id, visibility: 'public', size });
      const { text } = await get(pageOf(c));
      const shown = imgSrcs(text).find((u) => u.includes(im.id));
      expect(shapeOf(text, im)).toEqual(webpSize((await get(shown)).bytes));
      const [w, h] = webpSize((await get(urlsFor(text, im.id).find((u) => u.includes('display')))).bytes);
      const [pw, ph] = shapeOf(text, im);
      expect(Math.abs(pw / ph - w / h) / (w / h)).toBeLessThan(0.01);
    }
  });

  test('P2. The original stays byte-for-byte, and an unreadable file is refused with nothing saved.', async () => {
    const c = await character({ visibility: 'public' });
    const im = await image({ parent: c.id, visibility: 'public', size: [600, 200] });
    const original = await get(`/i/${im.id}/original`, { as: 'owner' });
    expect(Buffer.compare(Buffer.from(original.bytes), Buffer.from(im.bytes))).toBe(0);
    const bad = await fetch(`${BASE}/api/images?parent_id=${c.id}&visibility=public`, {
      method: 'POST', headers: { cookie: await login(), 'content-type': 'image/png' }, body: new Uint8Array([1, 2, 3]),
    });
    expect(bad.status).toBe(400);
    expect(shapes((await get(pageOf(c))).text)).toEqual([[300, 100]]);
  });

  test('P3. Character and outfit pages tell the browser each shape before the picture loads.', async () => {
    const c = await character({ visibility: 'public' });
    const o = await outfit({ parent: c.id, visibility: 'public' });
    await image({ parent: c.id, visibility: 'public', size: [900, 300] });
    await image({ parent: o.id, visibility: 'public', size: [300, 600] });
    expect(shapes((await get(pageOf(c))).text)).toEqual([[300, 100], [300, 600]]);
    expect(shapes((await get(pageOf(o, 'o'))).text)).toEqual([[300, 600]]);
  });

  test('P5. A picture without a saved shape still shows, with no made-up shape.', async () => {
    const c = await character({ visibility: 'public' });
    const old = await image({ parent: c.id, visibility: 'public', size: [900, 300] });
    const fresh = await image({ parent: c.id, visibility: 'public', size: [900, 300] });
    forgetShape(old.id);
    const res = await get(pageOf(c));
    expect(res.status).toBe(200);
    expect(tagFor(res.text, old)).toBeTruthy();
    expect(tagFor(res.text, old)).not.toMatch(/\s(width|height|style)=/);
    expect(shapeOf(res.text, fresh)).toEqual([300, 100]);
    expect((await getItem(old.id)).id).toBe(old.id);
  });

  test('P6. Share links show the same shapes, with or without a watermark.', async () => {
    const c = await character({ visibility: 'unlisted' });
    await image({ parent: c.id, visibility: 'unlisted', size: [900, 300] });
    for (const opts of [{}, { watermark: true }]) {
      const { text } = await get(`/s/${await shareLink(c.id, opts)}${pageOf(c)}`);
      expect(shapes(text)).toEqual([[300, 100]]);
      expect(webpSize((await get(imgSrcs(text)[0])).bytes)).toEqual([300, 100]);
    }
  });

  test('P7. A hidden picture changes nothing on the page: no shape, no taller row, no gap.', async () => {
    // Each character in its own folder, so neither page has next/prev links.
    const make = async () => {
      const c = await character({ parent: (await folder({ visibility: 'public' })).id, visibility: 'public', title: 'Same' });
      return { c, wide: await image({ parent: c.id, visibility: 'public', title: 'wide', size: [900, 300] }) };
    };
    const plain = await make(), hiding = await make();
    await image({ parent: hiding.c.id, visibility: 'private', size: [310, 930] });
    await image({ parent: hiding.c.id, visibility: 'unlisted', size: [320, 960] });
    const html = async ({ c, wide }) => (await get(pageOf(c))).text.replaceAll(c.id, 'C').replaceAll(wide.id, 'W');
    expect(shapes(await html(plain))).toEqual([[300, 100]]);
    expect(await html(hiding)).toBe(await html(plain));
  });
});
