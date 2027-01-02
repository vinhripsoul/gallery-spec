// Test helpers: talk to the running app over HTTP like a browser would.
import { deflateSync, crc32 } from 'node:zlib';
import { randomUUID, randomBytes } from 'node:crypto';
import { PORT } from './global-setup.js';

export const BASE = `http://127.0.0.1:${PORT}`;
export const uid = (p = 'T') => `${p}${randomUUID().slice(0, 8)}`;
const now = () => Date.now();

let ownerCookie;
export async function login() {
  if (ownerCookie) return ownerCookie;
  const r = await fetch(`${BASE}/api/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: 'test-owner-pw' }),
  });
  if (!r.ok) throw new Error(`login failed: ${r.status}`);
  ownerCookie = r.headers.get('set-cookie').split(';')[0];
  return ownerCookie;
}

async function api(method, path, body, headers = {}) {
  const cookie = await login();
  const isBytes = body instanceof Uint8Array;
  const r = await fetch(`${BASE}${path}`, {
    method, headers: { cookie, ...(isBytes ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : isBytes ? body : JSON.stringify(body),
  });
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${await r.text()}`);
  return r.json();
}

// Create things as the owner. `visibility` left out means "not chosen".
export async function mk(kind, { parent, title = uid(kind[0].toUpperCase()), visibility, tags } = {}) {
  const body = { kind, parent_id: parent ?? null, title };
  if (visibility) body.visibility = visibility;
  if (tags) body.tags = tags;
  const { id } = await api('POST', '/api/items', body);
  return { id, title };
}
export const folder = (o) => mk('folder', o);
export const character = (o) => mk('character', o);
export const outfit = (o) => mk('outfit', o);

export function png(w = 400, h = 300) {
  const raw = Buffer.alloc((w * 3 + 1) * h);
  const noise = randomBytes(raw.length);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    noise.copy(raw, y * (w * 3 + 1) + 1, y * (w * 3 + 1) + 1, (y + 1) * (w * 3 + 1));
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return new Uint8Array(Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]));
}

export async function image({ parent, visibility, title = uid('img-'), size = [] } = {}) {
  const bytes = png(...size);
  const q = new URLSearchParams({ parent_id: parent, title });
  if (visibility) q.set('visibility', visibility);
  const { id } = await api('POST', `/api/images?${q}`, bytes, { 'content-type': 'image/png' });
  return { id, title, bytes };
}

export const getItem = (id) => api('GET', `/api/items/${id}`);
export const update = (id, changes) => api('PATCH', `/api/items/${id}`, changes);
export const relate = (from, to, label) => api('POST', '/api/relationships', { from_id: from, to_id: to, label });
export async function shareLink(itemId, opts = {}) {
  const { token } = await api('POST', '/api/links', { item_id: itemId, ...opts });
  return token;
}
export const revoke = (token) => api('POST', `/api/links/${token}/revoke`, {});
export const reset = async (token) => (await api('POST', `/api/links/${token}/reset`, {})).token;

// Fetch as a viewer. `as: 'owner'` sends the login cookie. `at` pretends the clock is at that time (ms).
export async function get(path, { as, at } = {}) {
  const headers = {};
  if (as === 'owner') headers.cookie = await login();
  if (at) headers['x-test-now'] = String(at);
  const r = await fetch(path.startsWith('http') ? path : `${BASE}${path}`, { headers, redirect: 'manual' });
  const buf = new Uint8Array(await r.arrayBuffer());
  return { status: r.status, headers: r.headers, bytes: buf, text: new TextDecoder().decode(buf) };
}

let notFoundBody;
export async function expectNotFound(res) {
  if (notFoundBody === undefined) notFoundBody = (await get(`/c/${randomUUID()}`)).text;
  if (res.status !== 404 || res.text !== notFoundBody) {
    throw new Error(`expected Not found, got ${res.status}: ${res.text.slice(0, 200)}`);
  }
}

export const imgSrcs = (html) => [...html.matchAll(/<img[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1].replaceAll('&amp;', '&'));
export const hrefs = (html) => [...html.matchAll(/\shref="([^"]+)"/g)].map((m) => m[1].replaceAll('&amp;', '&'));
export const urlsFor = (html, imageId) => [...imgSrcs(html), ...hrefs(html)].filter((u) => u.includes(imageId));
export const ogImage = (html) => (html.match(/<meta property="og:image" content="([^"]*)"/) || [])[1] || '';
export const ogTitle = (html) => (html.match(/<meta property="og:title" content="([^"]*)"/) || [])[1] || '';
export const folderCount = (html) => Number((html.match(/data-count="(\d+)"/) || [])[1]);
export const hasNoindex = (res) =>
  /<meta name="robots" content="[^"]*noindex/.test(res.text) && /noindex/.test(res.headers.get('x-robots-tag') || '');

// Every public surface that lists content.
export async function publicSurfaces(searchTerm, tag) {
  const out = {
    homepage: (await get('/')).text,
    sitemap: (await get('/sitemap.xml')).text,
    rss: (await get('/rss.xml')).text,
    search: (await get(`/search?q=${encodeURIComponent(searchTerm)}`)).text,
  };
  if (tag) out.tag = (await get(`/tag/${encodeURIComponent(tag)}`)).text;
  return out;
}
export const MIN = 60_000;
export { now };
