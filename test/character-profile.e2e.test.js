// Info fields and bio on a character. One test per numbered line of specs/character-profile.md.
import { describe, test, expect } from 'vitest';
import { randomUUID } from 'node:crypto';
import { BASE, uid, login, folder, character, outfit, image, relate, shareLink, get, expectNotFound, publicSurfaces } from './helpers.js';

const at = (c) => `/c/${c.id}`;
const editAt = (c) => `${at(c)}/edit`;
const own = async (path) => (await get(path, { as: 'owner' })).text;
const unesc = (s) => s.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&quot;', '"').replaceAll('&#39;', "'").replaceAll('&amp;', '&');
const attr = (tag, name) => unesc(tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1] ?? '');

const DEFAULTS = ['pronouns', 'age', 'species', 'gender', 'height', 'birthday'];
// The fields the edit form sends. `own` is a list of [name, value].
function fields({ bio = '', own: pairs = [], ...known } = {}) {
  const f = new URLSearchParams();
  for (const k of DEFAULTS) f.set(k, known[k] ?? '');
  for (const [name, value] of pairs) { f.append('label', name); f.append('value', value); }
  f.set('bio', bio);
  return f;
}
async function send(path, body, { as = 'owner', origin = BASE } = {}) {
  const headers = { 'content-type': 'application/x-www-form-urlencoded', origin };
  if (as === 'owner') headers.cookie = await login();
  const r = await fetch(BASE + path, { method: 'POST', headers, body: body.toString(), redirect: 'manual' });
  return { status: r.status, headers: r.headers, text: await r.text() };
}
async function save(c, profile) {
  const r = await send(editAt(c), fields(profile));
  expect(r.status, r.text.slice(-600)).toBe(303);
  return r;
}
// What a page shows: [name, value] pairs, and the bio's HTML.
const info = (html) => [...html.matchAll(/<dt>([\s\S]*?)<\/dt>\s*<dd>([\s\S]*?)<\/dd>/g)].map((m) => [unesc(m[1]), unesc(m[2])]);
const bioOf = (html) => html.match(/<div class="bio">([\s\S]*?)<\/div>/)?.[1];
// What the edit form holds, in the same shape `fields` takes.
function typed(html) {
  const inputs = [...html.matchAll(/<input\b[^>]*>/g)].map(([t]) => [attr(t, 'name'), attr(t, 'value')]);
  const all = (n) => inputs.filter(([k]) => k === n).map(([, v]) => v);
  const values = all('value');
  return {
    ...Object.fromEntries(DEFAULTS.map((k) => [k, all(k)[0]])),
    own: all('label').map((l, i) => [l, values[i]]).filter(([l, v]) => l || v),
    bio: unesc(html.match(/<textarea\b[^>]*>\n?([\s\S]*?)<\/textarea>/)[1]),
  };
}

describe('Info fields and bio', () => {
  test('C1. Filled-in info fields show, the standard ones first, then the owner\'s own in the order typed.', async () => {
    const c = await character({ visibility: 'public' });
    await save(c, { birthday: '3 May', pronouns: 'she/her', age: '24', species: 'Moth', gender: 'Woman', height: '170 cm', own: [['Zodiac', 'Taurus'], ['Job', 'Baker']] });
    expect(info((await get(at(c))).text)).toEqual([['Pronouns', 'she/her'], ['Age', '24'], ['Species', 'Moth'], ['Gender', 'Woman'],
      ['Height', '170 cm'], ['Birthday', '3 May'], ['Zodiac', 'Taurus'], ['Job', 'Baker']]);
  });

  test('C2. Blank fields leave no trace, and neither does an empty profile.', async () => {
    const alone = async () => character({ parent: (await folder({ visibility: 'public' })).id, visibility: 'public', title: 'Same' });
    const c = await alone(), never = await alone();
    await save(c, { age: '24', species: '   ', own: [['Job', '']] });
    const html = (await get(at(c))).text;
    expect(info(html)).toEqual([['Age', '24']]);
    expect(html).not.toContain('Job');
    expect(bioOf(html)).toBeUndefined();
    await save(c, {});
    const [a, b] = await Promise.all([c, never].map(async (x) => (await get(at(x))).text.replaceAll(x.id, '')));
    expect(a).toBe(b);
  });

  test('C3. The bio shows paragraphs, line breaks, bold, italic, headings, lists and links.', async () => {
    const c = await character({ visibility: 'public' });
    await save(c, { bio: 'One **bold** and *slanted*.\r\nNext line.\r\n\r\n## Early life\r\n- first\r\n- **second**\r\n\r\nSee [her *song*](https://example.com/a_*b*_c?x=1&y=2).' });
    const bio = bioOf((await get(at(c))).text);
    expect(bio).toContain('<p>One <strong>bold</strong> and <em>slanted</em>.<br>Next line.</p>');
    expect(bio).toContain('<h3>Early life</h3>');
    expect(bio).toContain('<ul><li>first</li><li><strong>second</strong></li></ul>');
    expect(bio).toContain('<a href="https://example.com/a_*b*_c?x=1&amp;y=2">her <em>song</em></a>');
  });

  test('C4. HTML never runs and only web links work; the rest shows as typed.', async () => {
    const c = await character({ visibility: 'public' });
    const evil = '<script>alert(1)</script><img src=x onerror=alert(1)>';
    const links = '[a](javascript:alert(1)) [b](data:text/html,x) [c](//evil.example) [d](https://x.example/"onmouseover="alert(1)) [e" onclick="x](https://ok.example)';
    await save(c, { age: evil, own: [[`"><b>x`, evil]], bio: `${evil}\n\n${links}\n\n## ${evil}\n- ${evil}` });
    for (const html of [(await get(at(c))).text, await own(editAt(c))]) {
      expect(html).not.toMatch(/<script|<img src=x|<b>x/);
      expect(html).toContain('&lt;script&gt;');
      for (const [tag] of html.matchAll(/<a\b[^>]*>/g)) {
        expect(tag).not.toMatch(/javascript:|data:|href="\/\/|"\s*on\w+=/);
      }
    }
    const bio = bioOf((await get(at(c))).text);
    expect(bio).toContain('[a](javascript:alert(1))');
    expect([...bio.matchAll(/<a\b[^>]*>/g)].map(([t]) => t)).toEqual(
      ['<a href="https://x.example/&quot;onmouseover=&quot;alert(1">', '<a href="https://ok.example">']);
  });

  test('C5. Info and bio are visible exactly to those who can open the character.', async () => {
    const f = await folder({ visibility: 'public' });
    const secret = uid('secret');
    const profile = { age: secret, bio: secret };
    const make = async (visibility) => { const c = await character({ parent: f.id, visibility }); await save(c, profile); return c; };
    const [pub, unl, pri] = await Promise.all(['public', 'unlisted', 'private'].map(make));
    const plain = await shareLink(f.id), all = await shareLink(f.id, { include_private: true });
    const shows = async (path, opts) => {
      const { status, text } = await get(path, opts);
      expect(status, path).toBe(200);
      expect(info(text), path).toEqual([['Age', secret]]);
      expect(bioOf(text), path).toContain(secret);
    };
    await shows(at(pub));
    await shows(`/s/${plain}${at(unl)}`);
    await shows(`/s/${all}${at(pri)}`);
    for (const c of [pub, unl, pri]) await shows(at(c), { as: 'owner' });
    for (const path of [at(unl), at(pri), `/s/${plain}${at(pri)}`]) await expectNotFound(await get(path));
  });

  test('C6. Info and bio appear nowhere but the character\'s own page.', async () => {
    const word = uid('word'), tag = uid('tag');
    const f = await folder({ visibility: 'public' });
    const c = await character({ parent: f.id, visibility: 'public', tags: [tag] });
    const next = await character({ parent: f.id, visibility: 'public' });
    const o = await outfit({ parent: c.id, visibility: 'public' });
    await image({ parent: c.id, visibility: 'public' });
    await relate(next.id, c.id, 'rival');
    await save(c, { age: word, own: [[word, word]], bio: word });
    const t = await shareLink(f.id);
    for (const as of [undefined, 'owner']) {
      for (const path of ['/', '/sitemap.xml', '/rss.xml', `/tag/${tag}`, `/search?q=${c.title}`, at(next), `/f/${f.id}`, `/o/${o.id}`, `/s/${t}/f/${f.id}`, `/s/${t}/o/${o.id}`]) {
        const res = await get(path, { as });
        expect(res.status, path).toBe(200);
        expect(res.text, path).not.toContain(word);
      }
    }
    const found = await publicSurfaces(word, tag);
    for (const [where, text] of Object.entries(found)) expect(text, where).not.toContain(word);
    expect(found.search).not.toContain(c.id);
    const html = (await get(at(c))).text;
    expect(html.slice(0, html.indexOf('<body'))).not.toContain(word);
  });

  test('C7. Only the owner sees the edit link, and never through a share link.', async () => {
    const c = await character({ visibility: 'public' });
    const o = await outfit({ parent: c.id, visibility: 'public' });
    const t = await shareLink(c.id, { include_private: true });
    expect(await own(at(c))).toMatch(new RegExp(`<a href="${editAt(c)}"[^>]*>Edit info and bio</a>`));
    for (const html of [(await get(at(c))).text, (await get(`/s/${t}${at(c)}`)).text, await own(`/s/${t}${at(c)}`), await own(`/o/${o.id}`)]) {
      expect(html).not.toMatch(/\/edit|Edit info/);
    }
  });

  test('C8. The edit page and its form are Not found for everyone but the owner.', async () => {
    const c = await character({ visibility: 'public' });
    await save(c, { age: 'before' });
    const f = await folder({ visibility: 'public' });
    const t = await shareLink(c.id, { include_private: true, download: true });
    const evil = fields({ age: 'after' });
    await expectNotFound(await get(editAt(c)));
    await expectNotFound(await send(editAt(c), evil, { as: 'visitor' }));
    for (const as of ['visitor', 'owner']) {
      await expectNotFound(await get(`/s/${t}${editAt(c)}`, { as }));
      await expectNotFound(await send(`/s/${t}${editAt(c)}`, evil, { as }));
    }
    for (const path of [`/f/${f.id}/edit`, `/c/${f.id}/edit`, `/c/${randomUUID()}/edit`, `${editAt(c)}/x`]) {
      await expectNotFound(await get(path, { as: 'owner' }));
      await expectNotFound(await send(path, evil));
    }
    expect(info((await get(at(c))).text)).toEqual([['Age', 'before']]);
    const page = await get(editAt(c), { as: 'owner' });
    expect(page.status).toBe(200);
    expect(page.headers.get('x-robots-tag')).toContain('noindex');
    expect(page.headers.get('cache-control')).toContain('no-store');
  });

  test('C9. Saving returns to the character, and the form opens again with everything as typed.', async () => {
    const c = await character({ visibility: 'private' });
    const profile = { pronouns: 'they/them', age: '', species: 'Fox & "friend"', gender: '', height: "5'4\"", birthday: '',
      own: [['Job', 'Baker'], ['Likes', '<tea>'], ['Undecided', '']], bio: '\nStarts with a blank line.\n\n## Early *life*\n- a & b' };
    const r = await save(c, { ...profile, bio: profile.bio.replaceAll('\n', '\r\n') });
    expect(new URL(r.headers.get('location'), BASE).pathname).toBe(at(c));
    expect(typed(await own(editAt(c)))).toEqual(profile);
  });

  test('C10. Clearing a box removes what was there.', async () => {
    const c = await character({ visibility: 'public' });
    await save(c, { age: '24', species: 'Moth', own: [['Job', 'Baker'], ['Likes', 'Tea']], bio: 'Hello' });
    await save(c, { species: 'Moth', own: [['', ''], ['Likes', 'Tea']] });
    const html = (await get(at(c))).text;
    expect(info(html)).toEqual([['Species', 'Moth'], ['Likes', 'Tea']]);
    expect(bioOf(html)).toBeUndefined();
  });

  test('C11. A form with a mistake saves nothing, says what to fix and keeps what was typed.', async () => {
    const c = await character({ visibility: 'public' });
    await save(c, { age: 'before' });
    const fine = { pronouns: '', age: 'after', species: '', gender: '', height: '', birthday: '', own: [['Job', 'Baker']], bio: 'Kept <text>' };
    const mistakes = [
      [{ own: [['Job', 'Baker'], ['', 'Tea']] }, /name/i],
      [{ own: [['L'.repeat(41), 'x']] }, /40/],
      [{ own: [['Job', 'v'.repeat(201)]] }, /200/],
      [{ species: 'v'.repeat(201) }, /200/],
      [{ bio: 'b'.repeat(20_001) }, /20,000/],
    ];
    for (const [change, words] of mistakes) {
      const profile = { ...fine, ...change };
      const r = await send(editAt(c), fields(profile));
      expect(r.status).toBe(400);
      expect(r.text.match(/<div[^>]*role="alert"[^>]*>([\s\S]*?)<\/div>/)?.[1] ?? '').toMatch(words);
      expect(r.text).toContain('aria-invalid="true"');
      expect(typed(r.text)).toEqual(profile);
    }
    expect(info((await get(at(c))).text)).toEqual([['Age', 'before']]);
    // Right at the limits is fine, and a line break counts once however the browser sends it.
    await save(c, { species: 'v'.repeat(200), own: [['L'.repeat(40), 'x']], bio: 'b\r\n'.repeat(10_000) });
  });

  test('C12. A form from another website, or an incomplete one, changes nothing.', async () => {
    const c = await character({ visibility: 'public' });
    await save(c, { age: 'before', bio: 'Still here' });
    const other = await send(editAt(c), fields({ age: 'planted' }), { origin: 'https://evil.example' });
    expect(other.status).toBe(403);
    expect(other.text).not.toContain('planted');
    const noBio = fields({ age: 'after' }); noBio.delete('bio');
    const noAge = fields({ bio: 'after' }); noAge.delete('age');
    const unpaired = fields({ own: [['Job', 'Baker']] }); unpaired.append('label', 'Likes');
    for (const body of [noBio, noAge, unpaired, '']) expect((await send(editAt(c), body)).status).toBe(400);
    const html = (await get(at(c))).text;
    expect(info(html)).toEqual([['Age', 'before']]);
    expect(bioOf(html)).toContain('Still here');
  });
});
