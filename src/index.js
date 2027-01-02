// Character gallery Worker. One owner, visitors only view. Rules: SPEC.md §3, ACCEPTANCE-visibility.md.
import { PhotonImage, resize, draw_text, SamplingFilter } from '@cf-wasm/photon';

const OWNER = 'owner'; // single owner for v1; every row still carries owner_id
const SIGNED_TTL_S = 15 * 60;
const IDLE_S = 7 * 24 * 60 * 60; // a login ends after this long without use (specs/login-sessions.md)
const TOUCH_MS = 60_000; // note a login's use at most once a minute, so a page full of images is one write
const RANK = { public: 0, unlisted: 1, private: 2 };
const LEVELS = Object.keys(RANK);
const DISPLAY_W = 1600, THUMB_W = 300;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS items (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, kind TEXT NOT NULL, parent_id TEXT,
    title TEXT NOT NULL, visibility TEXT NOT NULL DEFAULT 'unlisted', tags TEXT NOT NULL DEFAULT '[]', cover_image_id TEXT,
    content_type TEXT, created_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS relationships (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, from_id TEXT NOT NULL, to_id TEXT NOT NULL, label TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS links (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, token TEXT UNIQUE NOT NULL, item_id TEXT NOT NULL,
    label TEXT, include_private INTEGER NOT NULL DEFAULT 0, download INTEGER NOT NULL DEFAULT 0, watermark INTEGER NOT NULL DEFAULT 0,
    expires_at INTEGER, revoked INTEGER NOT NULL DEFAULT 0)`,
  `CREATE TABLE IF NOT EXISTS login_tries (who TEXT PRIMARY KEY, owner_id TEXT NOT NULL, tries INTEGER NOT NULL, until INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, created_at INTEGER NOT NULL, last_used_at INTEGER NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS profiles (item_id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, fields TEXT NOT NULL, bio TEXT NOT NULL)`,
];
let schemaReady;
const ensureSchema = (env) => (schemaReady ??= env.DB.batch(SCHEMA.map((s) => env.DB.prepare(s))));

// ---------- helpers ----------
const rid = () => crypto.randomUUID().replaceAll('-', '');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
async function hmac(env, msg) {
  const key = await crypto.subtle.importKey('raw', enc.encode(env.SIGNING_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return hex(await crypto.subtle.sign('HMAC', key, enc.encode(msg)));
}
const safeEqual = (a, b) => a.length === b.length && a.split('').reduce((d, c, i) => d | (c.charCodeAt(0) ^ b.charCodeAt(i)), 0) === 0;
const clock = (req, env) => (env.ALLOW_TEST_CLOCK === '1' && req.headers.get('x-test-now')) ? Number(req.headers.get('x-test-now')) : Date.now();
const json = (data, status = 200) => Response.json(data, { status });
// One fixed answer for every hidden or made-up address, so it must never depend on the request.
const notFoundHtml = () => pageHtml({ title: 'Not found', noindex: true, body: '<h1>Not found</h1><p class="lead">There is nothing at this address. Check the link for a typo, or ask whoever sent it for a new one.</p><p class="links"><a href="/">Go to the gallery</a></p>' });
const notFound = () => new Response(notFoundHtml(), { status: 404, headers: { 'content-type': 'text/html; charset=utf-8', 'x-robots-tag': 'noindex', 'cache-control': 'no-store' } });

// ---------- data ----------
async function loadWorld(env) {
  const [items, rels] = await env.DB.batch([
    env.DB.prepare('SELECT * FROM items WHERE owner_id = ? ORDER BY created_at, rowid').bind(OWNER),
    env.DB.prepare('SELECT * FROM relationships WHERE owner_id = ?').bind(OWNER),
  ]);
  const byId = new Map(items.results.map((r) => [r.id, { ...r, tags: JSON.parse(r.tags) }]));
  return { byId, all: [...byId.values()], rels: rels.results };
}
const loadLink = (env, col, val) => env.DB.prepare(`SELECT * FROM links WHERE owner_id = ? AND ${col} = ?`).bind(OWNER, val).first();

function ancestry(world, id) {
  const chain = [];
  for (let cur = world.byId.get(id), seen = new Set(); cur && !seen.has(cur.id); cur = world.byId.get(cur.parent_id)) {
    seen.add(cur.id); chain.push(cur);
  }
  return chain;
}

// THE visibility function. Strictest of the item and every ancestor. A chain that doesn't end at the top (missing parent, loop) is private.
export function effectiveVisibility(world, id) {
  const chain = ancestry(world, id);
  if (!chain.length) return null;
  if (chain.at(-1).parent_id !== null) return 'private';
  return chain.reduce((v, it) => (RANK[it.visibility] > RANK[v] ? it.visibility : v), 'public');
}

// Downloads give out the clean original, so a watermarked link never allows them, whatever is stored.
const linkDownloads = (link) => !!link.download && !link.watermark;
const linkLive = (link, t) => link && !link.revoked && !(link.expires_at && t >= link.expires_at);

// Can this viewer see this item? Every page, listing, count and image goes through here.
function canSee(world, viewer, id) {
  const eff = effectiveVisibility(world, id);
  if (!eff) return false;
  if (viewer.kind === 'owner') return true;
  if (viewer.kind === 'visitor') return eff === 'public';
  const { link, now } = viewer;
  if (!linkLive(link, now)) return false;
  if (!ancestry(world, id).some((it) => it.id === link.item_id)) return false;
  return eff !== 'private' || !!link.include_private;
}

// ---------- image URLs ----------
async function imageUrl(env, world, viewer, img, variant) {
  if (viewer.kind === 'link' && viewer.link.watermark) variant = { display: 'watermarked', thumb: 'watermarked-thumb' }[variant] ?? variant;
  const plainOk = (variant === 'display' || variant === 'thumb') && effectiveVisibility(world, img.id) === 'public';
  if (plainOk) return `/i/${img.id}/${variant}`;
  const scope = viewer.kind === 'owner' ? 'o' : viewer.link.id;
  const exp = Math.floor(viewer.now / 1000) + SIGNED_TTL_S;
  const sig = await hmac(env, `${img.id}|${variant}|${exp}|${scope}`);
  return `/i/${img.id}/${variant}?exp=${exp}&s=${scope}&sig=${sig}`;
}

async function serveImage(req, env, url, world, viewerOwner, id, variant) {
  const img = world.byId.get(id);
  if (!img || img.kind !== 'image' || !['display', 'thumb', 'original', 'watermarked', 'watermarked-thumb'].includes(variant)) return notFound();
  const now = clock(req, env);
  const q = url.searchParams;
  let signed = false;
  if (q.has('sig')) {
    const exp = Number(q.get('exp')), scope = q.get('s') || '';
    const want = await hmac(env, `${id}|${variant}|${exp}|${scope}`);
    if (!safeEqual(want, q.get('sig')) || now / 1000 > exp) return notFound();
    if (scope === 'o') {
      if (!viewerOwner) return notFound(); // owner-signed addresses only work with the owner logged in
    } else {
      // Re-check the link and the item's current visibility on every fetch.
      const link = await loadLink(env, 'id', scope);
      if (!link || !canSee(world, { kind: 'link', link, now }, id)) return notFound();
      if (variant === 'original' && !linkDownloads(link)) return notFound();
    }
    signed = true;
  } else if (!viewerOwner) {
    if (variant !== 'display' && variant !== 'thumb') return notFound();
    if (!canSee(world, { kind: 'visitor' }, id)) return notFound();
  }
  const obj = variant.startsWith('watermarked') ? await watermarked(env, id, variant) : await env.BUCKET.get(`${variant}/${id}`);
  if (!obj) return notFound();
  const etag = obj.httpEtag;
  const isPublic = !signed && !viewerOwner;
  const headers = {
    'content-type': variant === 'original' ? img.content_type : 'image/webp',
    'cache-control': isPublic ? 'public, no-cache' : 'private, no-store',
    etag,
    'content-disposition': `${variant === 'original' ? 'attachment' : 'inline'}; filename="${id}${variant === 'original' ? extFor(img.content_type) : '.webp'}"`,
    'x-robots-tag': 'noindex',
  };
  if (isPublic && req.headers.get('if-none-match') === etag) return new Response(null, { status: 304, headers });
  return new Response(obj.body, { headers });
}
const extFor = (ct) => ({ 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' })[ct] || '';

async function watermarked(env, id, variant) {
  const key = `${variant}/${id}`;
  const cached = await env.BUCKET.get(key);
  if (cached) return cached;
  const plain = await env.BUCKET.get(`${variant === 'watermarked' ? 'display' : 'thumb'}/${id}`);
  if (!plain) return null;
  const img = PhotonImage.new_from_byteslice(new Uint8Array(await plain.arrayBuffer()));
  const text = env.WATERMARK_TEXT || 'character gallery';
  const w = img.get_width(), h = img.get_height(), size = Math.max(14, Math.round(w / 20));
  for (let y = 0; y < h; y += size * 4) for (let x = (y / (size * 4)) % 2 ? -size * 3 : 0; x < w; x += size * text.length) draw_text(img, text, x, y, size);
  const out = img.get_bytes_webp(); img.free();
  await env.BUCKET.put(key, out, { httpMetadata: { contentType: 'image/webp' } });
  return env.BUCKET.get(key);
}

function makeCopy(bytes, maxW) {
  const src = PhotonImage.new_from_byteslice(bytes);
  const w = src.get_width(), h = src.get_height();
  const scale = Math.min(1, maxW / w);
  const out = resize(src, Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale)), SamplingFilter.Triangle);
  const result = out.get_bytes_webp(); src.free(); out.free();
  return result;
}

// ---------- pages ----------
// Museum wall look: white walls, framed art, serif labels. Plain CSS, no web fonts.
// Gallery is an "experience" surface: the art leads, chrome recedes.
const SERIF = '"Cormorant Garamond","EB Garamond",Garamond,"Iowan Old Style","Palatino Linotype",Palatino,Georgia,serif';
const CSS = [
  ':root{--wall:#fff;--mat:#f3f1ee;--ink:#1c1c1c;--muted:#595959;--rule:#e3e3e3;--frame:#d6d3ce;color-scheme:light}',
  'img{-webkit-user-drag:none;user-select:none}',
  'html{-webkit-text-size-adjust:100%}',
  // Sizes are rem so the browser's own text-size setting works. Nothing is smaller than 1rem.
  'body{margin:0;background:var(--wall);color:var(--ink);font:1rem/1.6 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;overflow-wrap:break-word}',
  '::selection{background:var(--ink);color:var(--wall)}',
  'a{color:inherit;text-underline-offset:.25em;text-decoration-thickness:1px;text-decoration-color:var(--muted)}',
  'a:hover{text-decoration-thickness:2px;text-decoration-color:currentColor}',
  ':focus-visible{outline:3px solid var(--ink);outline-offset:4px}',
  'header.site,main{width:min(1056px,100% - 2*clamp(16px,4vw,32px));margin:0 auto}',
  'header.site{padding:clamp(16px,3vw,28px) 0 12px;border-bottom:1px solid var(--rule)}',
  `header.site a{display:inline-block;padding:8px 0;font:600 clamp(1.125rem,2.4vw,1.5rem)/1.2 ${SERIF};letter-spacing:.08em;text-transform:uppercase;text-decoration:none}`,
  'header.site a:hover{text-decoration:underline}',
  'main{padding:clamp(24px,5vw,48px) 0 96px}',
  `h1,h2{font-family:${SERIF};font-weight:600;line-height:1.15;text-wrap:balance}`,
  'h1{font-size:clamp(2.125rem,6vw,3.5rem);margin:0 0 clamp(20px,3vw,32px)}',
  'h2{font-size:clamp(1.5rem,3vw,1.875rem);margin:64px 0 20px}h2 a{display:inline-block;padding:4px 0}',
  'p{max-width:65ch;margin:0 0 20px}',
  'p[data-count],p.empty,p.lead{color:var(--muted);font-size:1.125rem}',
  // Links that stand alone get a full fingertip of height.
  'p.links{display:flex;flex-wrap:wrap;gap:0 24px;margin:-12px 0 20px}',
  'p.links a,main nav a,ul.relationships a,ul.gallery a[download]{display:inline-flex;align-items:center;min-height:44px}',
  'ul{list-style:none;margin:0;padding:0}',
  'ul.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,220px),1fr));gap:48px clamp(24px,4vw,48px)}',
  'ul.grid a{display:block;text-decoration:none}',
  'img{display:block;box-sizing:border-box;background:var(--mat);border:12px solid var(--wall);outline:1px solid var(--frame);box-shadow:0 10px 24px -14px rgba(0,0,0,.35);transition:box-shadow .3s cubic-bezier(.2,.8,.2,1)}',
  // Covers are cropped to one shape; keep the top, where faces are.
  'ul.grid img{width:100%;aspect-ratio:4/5;object-fit:cover;object-position:50% 20%}',
  'a:hover>img{box-shadow:0 18px 36px -16px rgba(0,0,0,.45)}',
  `ul.grid .name{display:block;margin-top:14px;font:600 1.25rem/1.3 ${SERIF}}`,
  'ul.grid a:hover .name{text-decoration:underline}',
  // The owner's labels.
  '.vis{display:inline-flex;align-items:center;gap:8px}.vis svg{flex:none;fill:none;stroke:currentColor;stroke-width:2;stroke-linejoin:round;stroke-linecap:round}',
  'h1+.vis{display:flex;width:fit-content;border:1px solid var(--muted);padding:8px 14px;margin:0 0 24px}h2+.vis{margin:-12px 0 16px}ul.grid .vis{margin-top:4px}',
  // Gallery walls: every frame fits its own picture, hung on one centre line. The row height is fixed, so pages don't jump while art loads.
  'ul.gallery,div.outfits{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:48px}',
  'ul.gallery{--hang:352px}',
  'ul.gallery li{display:flex;flex-direction:column;align-items:flex-start;justify-content:center;min-height:var(--hang)}',
  'ul.gallery li>a:first-child{display:block;max-width:100%}',
  'ul.gallery img{max-width:100%;max-height:var(--hang);width:auto;height:auto}',
  'div.under{display:flex;flex-wrap:wrap;align-items:center;gap:0 20px;margin-top:8px}ul.gallery li:has(div.under){min-height:calc(var(--hang) + 52px)}',
  // Outfits with one picture share a row instead of leaving most of it empty.
  'div.outfits{margin-top:64px;gap:64px 48px}div.outfits h2{margin-top:0}',
  'div.outfits section{grid-column:1/-1;min-width:0}',
  'div.outfits section:has(li:only-child){grid-column:auto}section ul.gallery:has(li:only-child){display:block}',
  'section ul.gallery li:only-child{justify-content:flex-start}',
  'ul.relationships{display:flex;flex-wrap:wrap;gap:4px 40px}ul.relationships li{display:flex;flex-wrap:wrap;align-items:center;gap:0 10px;color:var(--muted)}',
  `ul.relationships a{font:600 1.25rem/1.3 ${SERIF};color:var(--ink)}`,
  'main nav{display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px 32px;margin-top:64px;padding-top:20px;border-top:1px solid var(--rule);font-size:1.125rem}',
  'main nav a[rel=next]{margin-left:auto}',
  'form{max-width:320px;margin:0 0 32px}form label{display:block;margin-bottom:6px;font-weight:600}',
  'form input{display:block;width:100%;box-sizing:border-box;min-height:44px;padding:8px 12px;border:1px solid var(--muted);border-radius:0;background:var(--wall);color:var(--ink);font:inherit}',
  'form button{min-height:44px;padding:8px 24px;border:1px solid var(--ink);border-radius:0;background:var(--ink);color:var(--wall);font:inherit;cursor:pointer}',
  'form button.quiet{background:var(--wall);color:var(--ink)}form button:hover{text-decoration:underline;text-underline-offset:.2em}',
  'form input+button{margin-top:20px}form p{margin:0 0 12px}form p[role=alert]{margin:8px 0 16px;font-weight:600}',
  // A character's info fields and bio, and the page that edits them.
  'dl.info{display:flex;flex-wrap:wrap;gap:16px 40px;margin:0 0 40px}dl.info div{max-width:100%}dl.info dt{color:var(--muted)}dl.info dd{margin:0;font-size:1.125rem}',
  '.bio{max-width:65ch;font-size:1.125rem}.bio ul{list-style:disc;margin:0 0 20px;padding-left:1.25em}',
  `.bio h3{font:600 1.375rem/1.3 ${SERIF};margin:32px 0 8px}`,
  'form.edit{max-width:560px}form.edit h2{margin:48px 0 8px}form.edit label{margin-top:16px}form.edit p{color:var(--muted)}',
  'form textarea{display:block;width:100%;box-sizing:border-box;min-height:320px;padding:8px 12px;border:1px solid var(--muted);border-radius:0;background:var(--wall);color:var(--ink);font:inherit;resize:vertical}',
  'form [aria-invalid]{border:2px solid var(--ink)}form.edit .mistake{margin:6px 0 0;color:var(--ink);font-weight:600}',
  'form.edit .pair{display:grid;grid-template-columns:2fr 3fr;gap:0 16px}form.edit .pair .mistake{grid-column:1/-1}',
  'div.problems{max-width:560px;box-sizing:border-box;border:2px solid var(--ink);padding:16px 20px;margin:0 0 32px}div.problems p{margin:0;font-weight:600}div.problems a{display:inline-block;padding:6px 0}',
  'form.edit p.links{margin:24px 0 0;align-items:center}form.edit p.links button{margin:0}form.edit p.links a{color:var(--ink)}',
  '@media (max-width:860px){ul.gallery,div.outfits{grid-template-columns:repeat(2,minmax(0,1fr));gap:32px 24px}ul.gallery{--hang:min(352px,62vw)}}',
  '@media (max-width:600px){ul.grid{grid-template-columns:repeat(2,minmax(0,1fr))}ul.grid,ul.gallery{gap:28px 16px}div.outfits{gap:40px 16px}img{border-width:6px}ul.grid .name{margin-top:10px}h2{margin-top:48px}div.outfits,main nav{margin-top:48px}}',
  '@media (prefers-reduced-motion:reduce){img{transition:none}}',
].join('');
function pageHtml({ title, body, noindex, og = {}, owner = false }) {
  const robots = noindex ? '<meta name="robots" content="noindex">' : '';
  const ogTags = Object.entries(og).filter(([, v]) => v).map(([k, v]) => `<meta property="og:${k}" content="${esc(v)}">`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title>${robots}${ogTags}` +
    `<meta name="viewport" content="width=device-width,initial-scale=1"><style>${CSS}</style></head>` +
    `<body${owner ? '' : ' oncontextmenu="return false"'}><header class="site"><a href="/">The Collection</a></header><main>${body}</main></body></html>`;
}
function page({ status = 200, ...parts }) {
  const headers = { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'private, no-store' };
  if (parts.noindex) headers['x-robots-tag'] = 'noindex';
  return new Response(pageHtml(parts), { status, headers });
}
// Owner-only labels (specs/owner-labels.md). Nobody but the owner gets one, whatever a share link opens.
const LABEL = {
  private: { word: 'Private', who: 'only you, and share links set to include private items', icon: '<path d="M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3"/>' },
  unlisted: { word: 'Unlisted', who: 'only you, and people with a share link', icon: '<path d="M10 14a4 4 0 0 0 6 .4l2.6-2.6a4 4 0 0 0-5.7-5.7l-1.3 1.3M14 10a4 4 0 0 0-6-.4l-2.6 2.6a4 4 0 0 0 5.7 5.7l1.3-1.3"/>' },
};
function labelHtml(viewer, level, detail = '') {
  if (viewer.kind !== 'owner' || level === 'public') return '';
  const { word, icon } = LABEL[level];
  return `<span class="vis"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true">${icon}</svg><span><b>${word}</b>${esc(detail)}</span></span>`;
}
function pageLabel(world, viewer, it) {
  const level = effectiveVisibility(world, it.id);
  if (level === 'public') return '';
  const cause = it.visibility === level ? null : ancestry(world, it.id).find((a) => a.visibility === level);
  return labelHtml(viewer, level, `: ${LABEL[level].who}${cause ? `, because "${cause.title}" is ${level}` : ''}`);
}
// For something shown on its parent's page: say it only when it is stricter than that page.
function innerLabel(world, viewer, it, parent) {
  const level = effectiveVisibility(world, it.id);
  return level === effectiveVisibility(world, parent.id) ? '' : labelHtml(viewer, level);
}
const EMPTY = '<p class="empty">Nothing on this wall yet.</p>';
const wall = (kind, tiles) => (tiles.length ? `<ul class="${kind}">${tiles.join('')}</ul>` : EMPTY);
const FALLBACK = '/static/fallback-cover.svg';
const pathFor = (it) => `/${{ folder: 'f', character: 'c', outfit: 'o' }[it.kind]}/${it.id}`;
const childrenOf = (world, id, kinds) => world.all.filter((it) => it.parent_id === id && kinds.includes(it.kind));

async function coverSrc(env, world, viewer, it) {
  const cover = it.cover_image_id && world.byId.get(it.cover_image_id);
  return cover && cover.kind === 'image' && canSee(world, viewer, cover.id) ? imageUrl(env, world, viewer, cover, 'thumb') : FALLBACK;
}
async function tile(env, world, viewer, base, it) {
  return `<li><a href="${base}${pathFor(it)}"><img src="${esc(await coverSrc(env, world, viewer, it))}" alt=""><span class="name">${esc(it.title)}</span>${labelHtml(viewer, effectiveVisibility(world, it.id))}</a></li>`;
}
async function gallery(env, world, viewer, parent) {
  const imgs = childrenOf(world, parent.id, ['image']).filter((im) => canSee(world, viewer, im.id));
  const parts = [];
  for (const [i, im] of imgs.entries()) {
    const name = esc(im.title || `${parent.title}, image ${i + 1}`); // counts only what this viewer sees
    const display = await imageUrl(env, world, viewer, im, 'display');
    const thumb = await imageUrl(env, world, viewer, im, 'thumb');
    const dl = viewer.kind === 'owner' || (viewer.kind === 'link' && linkDownloads(viewer.link))
      ? `<a href="${esc(await imageUrl(env, world, viewer, im, 'original'))}" download aria-label="Download ${name}">Download</a>` : '';
    const under = innerLabel(world, viewer, im, parent) + dl;
    parts.push(`<li><a href="${esc(display)}"><img src="${esc(thumb)}" alt="${name}"></a>${under && `<div class="under">${under}</div>`}</li>`);
  }
  return { html: wall('gallery', parts), first: imgs[0] };
}

// ---------- info fields and bio (specs/character-profile.md) ----------
const KNOWN_FIELDS = ['Pronouns', 'Age', 'Species', 'Gender', 'Height', 'Birthday'];
const NAME_MAX = 40, VALUE_MAX = 200, BIO_MAX = 20_000, SPARE_ROWS = 3;

// Call only for a character this viewer may see. Lists never read profiles. `known` lines up with KNOWN_FIELDS, `own` holds [name, value].
async function loadProfile(env, id) {
  const row = await env.DB.prepare('SELECT fields, bio FROM profiles WHERE owner_id = ? AND item_id = ?').bind(OWNER, id).first();
  return row ? { ...JSON.parse(row.fields), bio: row.bio } : { known: KNOWN_FIELDS.map(() => ''), own: [], bio: '' };
}
function infoHtml({ known, own }) {
  const rows = [...KNOWN_FIELDS.map((name, i) => [name, known[i]]), ...own].filter(([, value]) => value);
  return rows.length ? `<dl class="info">${rows.map(([name, value]) => `<div><dt>${esc(name)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl>` : '';
}

const emphasis = (html) => html.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/\*([^*]+)\*/g, '<em>$1</em>');
// Everything is escaped first, so the only tags that can come out are the ones written here.
function inlineHtml(text) {
  const links = [];
  const held = esc(text).replace(/\[([^[\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, words, to) => `\0${links.push(`<a href="${to}">${emphasis(words)}</a>`) - 1}\0`);
  return emphasis(held).replace(/\0(\d+)\0/g, (_, i) => links[i]);
}
function bioHtml(bio) {
  const out = [];
  let kind = null, lines = [];
  const flush = () => {
    if (kind === 'p') out.push(`<p>${lines.join('<br>')}</p>`);
    if (kind === 'ul') out.push(`<ul>${lines.map((l) => `<li>${l}</li>`).join('')}</ul>`);
    kind = null; lines = [];
  };
  const add = (k, line) => { if (kind !== k) flush(); kind = k; lines.push(inlineHtml(line)); };
  for (const line of bio.split('\n')) {
    if (!line.trim()) flush();
    else if (line.startsWith('## ')) { flush(); out.push(`<h3>${inlineHtml(line.slice(3))}</h3>`); }
    else if (line.startsWith('- ')) add('ul', line.slice(2));
    else add('p', line);
  }
  flush();
  return out.length ? `<h2>About</h2><div class="bio">${out.join('')}</div>` : '';
}

// The form as a profile, or null when part of it is missing: a cut-off form must never wipe what is saved.
function readProfileForm(form) {
  const known = KNOWN_FIELDS.map((name) => form?.get(name.toLowerCase()));
  const names = form?.getAll('label') ?? [], values = form?.getAll('value') ?? [], bio = form?.get('bio');
  if ([...known, ...names, ...values, bio].some((v) => typeof v !== 'string') || names.length !== values.length) return null;
  return {
    known: known.map((v) => v.trim()),
    own: names.map((name, i) => [name.trim(), values[i].trim()]).filter(([name, value]) => name || value),
    bio: bio.replace(/\r\n?/g, '\n').replaceAll('\0', ''),
  };
}
// Mistakes by the id of the box they are in.
function profileMistakes({ known, own, bio }) {
  const found = {};
  const tooLong = (id, what, text, max) => { if (text.length > max) found[id] = `${what} is ${text.length.toLocaleString('en')} characters. Shorten it to ${max.toLocaleString('en')} or fewer.`; };
  KNOWN_FIELDS.forEach((name, i) => tooLong(name.toLowerCase(), name, known[i], VALUE_MAX));
  own.forEach(([name, value], i) => {
    if (!name) found[`label-${i}`] = `Your field ${i + 1} has a value but no name. Add a name, or clear the value.`;
    tooLong(`label-${i}`, `The name of your field ${i + 1}`, name, NAME_MAX);
    tooLong(`value-${i}`, `The value of your field ${i + 1}`, value, VALUE_MAX);
  });
  tooLong('bio', 'The bio', bio, BIO_MAX);
  return found;
}

function editPage(it, profile, { mistakes = {}, notice = '', status = 200 } = {}) {
  const list = Object.entries(mistakes);
  const marks = (id, hint) => {
    const by = [hint, mistakes[id] && `${id}-mistake`].filter(Boolean).join(' ');
    return `${by && ` aria-describedby="${by}"`}${mistakes[id] ? ' aria-invalid="true"' : ''}`;
  };
  const mistake = (id) => (mistakes[id] ? `<p class="mistake" id="${id}-mistake">${esc(mistakes[id])}</p>` : '');
  const box = (id, name, label, value) => `<div><label for="${id}">${label}</label><input id="${id}" name="${name}" value="${esc(value)}" autocomplete="off"${marks(id)}></div>`;
  const pairs = [...profile.own, ...Array(SPARE_ROWS).fill(['', ''])];
  const body = `<h1>Edit ${esc(it.title)}</h1>` +
    (list.length ? `<div class="problems" role="alert"><p>Nothing was saved yet. Please fix:</p><ul>${list.map(([id, text]) => `<li><a href="#${id}">${esc(text)}</a></li>`).join('')}</ul></div>` : '') +
    (notice && `<div class="problems" role="alert"><p>${notice}</p></div>`) +
    `<form class="edit" method="post" action="${pathFor(it)}/edit">` +
    '<p>Everyone who can open this character can read all of this. Empty boxes are not shown.</p>' +
    '<h2>Info</h2>' + KNOWN_FIELDS.map((name, i) => box(name.toLowerCase(), name.toLowerCase(), name, profile.known[i]) + mistake(name.toLowerCase())).join('') +
    `<h2>Your own fields</h2><p>Anything else, such as Occupation. To get more empty rows, save and come back.</p>` +
    pairs.map(([name, value], i) => `<div class="pair" role="group" aria-label="Your field ${i + 1}">${box(`label-${i}`, 'label', 'Name', name)}${box(`value-${i}`, 'value', 'Value', value)}${mistake(`label-${i}`)}${mistake(`value-${i}`)}</div>`).join('') +
    '<h2><label for="bio">Bio</label></h2>' +
    '<p id="bio-hint">**bold**, *italic*, [link words](https://example.com). Start a line with ## for a heading or - for a list. Leave an empty line between paragraphs.</p>' +
    // The line break after the tag is dropped by browsers; without it, a bio's own first empty line would be.
    `<textarea id="bio" name="bio"${marks('bio', 'bio-hint')}>\n${esc(profile.bio)}</textarea>${mistake('bio')}` +
    `<p class="links"><button>Save</button><a href="${pathFor(it)}">Cancel</a></p></form>`;
  return page({ title: `Edit ${it.title}`, body, noindex: true, owner: true, status });
}

// Only reached by the logged-in owner, at the plain address.
async function editCharacter(req, env, it) {
  if (req.method !== 'POST') return editPage(it, await loadProfile(env, it.id));
  const origin = req.headers.get('origin');
  if (origin !== null && origin !== new URL(req.url).origin) {
    return editPage(it, await loadProfile(env, it.id), { status: 403, notice: 'Nothing was saved, because the form came from another website. Please use this page.' });
  }
  const profile = readProfileForm(await req.formData().catch(() => null));
  if (!profile) return editPage(it, await loadProfile(env, it.id), { status: 400, notice: 'Nothing was saved, because part of the form did not arrive. Please try again.' });
  const mistakes = profileMistakes(profile);
  if (Object.keys(mistakes).length) return editPage(it, profile, { status: 400, mistakes });
  const { bio, ...fields } = profile;
  await env.DB.prepare(`INSERT INTO profiles (item_id, owner_id, fields, bio) VALUES (?,?,?,?)
    ON CONFLICT (item_id) DO UPDATE SET fields = excluded.fields, bio = excluded.bio`).bind(it.id, OWNER, JSON.stringify(fields), bio).run();
  return new Response(null, { status: 303, headers: { location: pathFor(it), 'cache-control': 'private, no-store' } });
}

async function renderItemPage(env, world, viewer, base, it) {
  const noindex = viewer.kind !== 'visitor' || effectiveVisibility(world, it.id) !== 'public';
  const sees = (id) => canSee(world, viewer, id);
  let body = `<h1>${esc(it.title)}</h1>${pageLabel(world, viewer, it)}`;
  let ogImg;
  if (it.kind === 'folder') {
    const kids = childrenOf(world, it.id, ['folder', 'character']).filter((k) => sees(k.id));
    body += `<p data-count="${kids.length}">${kids.length} item${kids.length === 1 ? '' : 's'}</p>`;
    body += wall('grid', await Promise.all(kids.map((k) => tile(env, world, viewer, base, k))));
  } else {
    if (it.tags.length) body += `<p class="links">${it.tags.map((t) => `<a href="/tag/${encodeURIComponent(t)}">#${esc(t)}</a>`).join(' ')}</p>`;
    const profile = it.kind === 'character' ? await loadProfile(env, it.id) : null;
    if (profile && viewer.kind === 'owner') body += `<p class="links"><a href="${pathFor(it)}/edit">Edit info and bio</a></p>`;
    if (profile) body += infoHtml(profile);
    const g = await gallery(env, world, viewer, it);
    body += g.html;
    if (profile) body += bioHtml(profile.bio);
    if (g.first) ogImg = g.first;
    if (it.kind === 'character') {
      const outfits = await Promise.all(childrenOf(world, it.id, ['outfit']).filter((o) => sees(o.id)).map(async (o) =>
        `<section><h2><a href="${base}${pathFor(o)}">${esc(o.title)}</a></h2>${innerLabel(world, viewer, o, it)}${(await gallery(env, world, viewer, o)).html}</section>`));
      if (outfits.length) body += `<div class="outfits">${outfits.join('')}</div>`;
      const rels = world.rels.filter((r) => r.from_id === it.id && world.byId.get(r.to_id) && sees(r.to_id));
      if (rels.length) {
        body += '<h2>Relationships</h2><ul class="relationships">' + rels.map((r) =>
          `<li data-relationship><a href="${base}/c/${r.to_id}">${esc(world.byId.get(r.to_id).title)}</a> ${esc(r.label)}</li>`).join('') + '</ul>';
      }
      const sibs = childrenOf(world, it.parent_id, ['character']).filter((s) => sees(s.id));
      const i = sibs.findIndex((s) => s.id === it.id);
      const nav = [[sibs[i - 1], 'prev', 'Previous'], [sibs[i + 1], 'next', 'Next']].filter(([s]) => s)
        .map(([s, rel, word]) => `<a rel="${rel}" href="${base}/c/${s.id}">${word}: ${esc(s.title)}</a>`).join(' ');
      if (nav) body += `<nav aria-label="More characters">${nav}</nav>`;
    }
  }
  const cover = it.cover_image_id && world.byId.get(it.cover_image_id);
  if (cover && cover.kind === 'image' && sees(cover.id)) ogImg = cover;
  const og = { title: it.title, image: ogImg ? await imageUrl(env, world, viewer, ogImg, 'display') : '' };
  return page({ title: it.title, body, noindex, og, owner: viewer.kind === 'owner' });
}

// Public surfaces list only what a visitor may see, whoever is asking.
const publicCharacters = (world) => world.all.filter((it) => it.kind === 'character' && canSee(world, { kind: 'visitor' }, it.id));

async function listingPage(env, world, owner, title, items) {
  const visitor = { kind: 'visitor', now: Date.now() };
  const tiles = await Promise.all(items.map((it) => tile(env, world, visitor, '', it)));
  return page({ title, body: `<h1>${esc(title)}</h1>${wall('grid', tiles)}`, owner });
}

// ---------- owner API ----------
// A link request must be fully understood or it is refused: guessing could open more than the owner meant.
const LINK_SWITCHES = ['include_private', 'download', 'watermark'];
const LINK_FIELDS = ['item_id', 'label', 'expires_at', ...LINK_SWITCHES];
function linkInputError(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'link options are required';
  const unknown = Object.keys(body).filter((k) => !LINK_FIELDS.includes(k));
  if (unknown.length) return `unknown option: ${unknown.join(', ')}`;
  if (typeof body.item_id !== 'string' || !body.item_id) return 'item_id is required';
  if (body.label != null && typeof body.label !== 'string') return 'label must be text';
  for (const k of LINK_SWITCHES) if (body[k] !== undefined && typeof body[k] !== 'boolean') return `${k} must be true or false`;
  if (body.watermark && body.download) return 'a link can have watermark or download, not both';
  if (body.expires_at !== undefined && !(Number.isSafeInteger(body.expires_at) && body.expires_at > 0)) return 'expires_at must be a time in milliseconds';
  return null;
}

async function ownerApi(req, env, url, parts) {
  const body = req.headers.get('content-type')?.startsWith('application/json') ? await req.json().catch(() => ({})) : {};
  const [, , res, id, action] = parts;
  const parentOk = async (pid) => pid == null || !!(await env.DB.prepare('SELECT 1 FROM items WHERE owner_id = ? AND id = ?').bind(OWNER, pid).first());
  const vis = (v) => (v === undefined ? 'unlisted' : LEVELS.includes(v) ? v : null);
  if (res === 'items' && req.method === 'POST' && !id) {
    const v = vis(body.visibility);
    if (!v || !['folder', 'character', 'outfit'].includes(body.kind) || !(await parentOk(body.parent_id))) return json({ error: 'bad input' }, 400);
    const newId = rid();
    await env.DB.prepare('INSERT INTO items (id, owner_id, kind, parent_id, title, visibility, tags, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .bind(newId, OWNER, body.kind, body.parent_id ?? null, body.title, v, JSON.stringify(body.tags || []), Date.now()).run();
    return json({ id: newId });
  }
  if (res === 'items' && id && req.method === 'GET') {
    const row = await env.DB.prepare('SELECT * FROM items WHERE owner_id = ? AND id = ?').bind(OWNER, id).first();
    return row ? json(row) : json({ error: 'not found' }, 404);
  }
  if (res === 'items' && id && req.method === 'PATCH') {
    const sets = [], vals = [];
    for (const k of ['title', 'visibility', 'parent_id', 'cover_image_id', 'tags']) {
      if (body[k] === undefined) continue;
      if (k === 'visibility' && !LEVELS.includes(body[k])) return json({ error: 'bad visibility' }, 400);
      sets.push(`${k} = ?`); vals.push(k === 'tags' ? JSON.stringify(body[k]) : body[k]);
    }
    if (!(await parentOk(body.parent_id))) return json({ error: 'no such parent' }, 400);
    if (body.parent_id) {
      const world = await loadWorld(env);
      if (ancestry(world, body.parent_id).some((a) => a.id === id)) return json({ error: 'cycle' }, 400);
    }
    if (sets.length) await env.DB.prepare(`UPDATE items SET ${sets.join(', ')} WHERE owner_id = ? AND id = ?`).bind(...vals, OWNER, id).run();
    return json({ ok: true });
  }
  if (res === 'images' && req.method === 'POST') {
    const v = vis(url.searchParams.get('visibility') ?? undefined);
    const parent = url.searchParams.get('parent_id');
    if (!v || !parent || !(await parentOk(parent))) return json({ error: 'bad input' }, 400);
    const bytes = new Uint8Array(await req.arrayBuffer());
    const ct = req.headers.get('content-type') || 'application/octet-stream';
    // Copies first: a file that can't be read as an image is refused before anything is stored.
    let display, thumb;
    try { display = makeCopy(bytes, DISPLAY_W); thumb = makeCopy(bytes, THUMB_W); } catch { return json({ error: 'not a readable image' }, 400); }
    const newId = rid();
    await env.BUCKET.put(`original/${newId}`, bytes, { httpMetadata: { contentType: ct } }); // byte-for-byte
    await env.BUCKET.put(`display/${newId}`, display, { httpMetadata: { contentType: 'image/webp' } });
    await env.BUCKET.put(`thumb/${newId}`, thumb, { httpMetadata: { contentType: 'image/webp' } });
    await env.DB.prepare('INSERT INTO items (id, owner_id, kind, parent_id, title, visibility, content_type, created_at) VALUES (?,?,?,?,?,?,?,?)')
      .bind(newId, OWNER, 'image', parent, url.searchParams.get('title') || '', v, ct, Date.now()).run();
    return json({ id: newId });
  }
  if (res === 'relationships' && req.method === 'POST') {
    await env.DB.prepare('INSERT INTO relationships (id, owner_id, from_id, to_id, label) VALUES (?,?,?,?,?)')
      .bind(rid(), OWNER, body.from_id, body.to_id, body.label || '').run();
    return json({ ok: true });
  }
  if (res === 'links' && req.method === 'POST' && !id) {
    const error = linkInputError(body);
    if (error) return json({ error }, 400);
    if (!(await env.DB.prepare('SELECT 1 FROM items WHERE owner_id = ? AND id = ?').bind(OWNER, body.item_id).first())) return json({ error: 'item not found' }, 400);
    const token = rid();
    await env.DB.prepare('INSERT INTO links (id, owner_id, token, item_id, label, include_private, download, watermark, expires_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(rid(), OWNER, token, body.item_id, body.label ?? null, +!!body.include_private, +!!body.download, +!!body.watermark, body.expires_at ?? null).run();
    return json({ token });
  }
  if (res === 'links' && id && req.method === 'POST' && (action === 'revoke' || action === 'reset')) {
    const link = await loadLink(env, 'token', id);
    if (!link) return json({ error: 'not found' }, 404);
    await env.DB.prepare('UPDATE links SET revoked = 1 WHERE owner_id = ? AND id = ?').bind(OWNER, link.id).run();
    if (action === 'revoke') return json({ ok: true });
    const token = rid();
    await env.DB.prepare('INSERT INTO links (id, owner_id, token, item_id, label, include_private, download, watermark, expires_at) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(rid(), OWNER, token, link.item_id, link.label, link.include_private, link.download, link.watermark, link.expires_at).run();
    return json({ token });
  }
  return json({ error: 'not found' }, 404);
}

// ---------- password guessing limit ----------
const MAX_TRIES = 5, TRIES_WINDOW_MS = 15 * 60_000;

// Who is trying: the network address Cloudflare saw (it overwrites anything a visitor sends), stored scrambled.
// One home IPv6 network can use endless addresses, so only its network part (first four groups) counts.
function whoIsTrying(req, env) {
  const ip = req.headers.get('cf-connecting-ip') || 'unknown';
  if (!ip.includes(':')) return hmac(env, `login-try|${ip}`);
  const [head, tail] = ip.toLowerCase().split('::');
  const groups = head ? head.split(':') : [];
  const rest = tail ? tail.split(':') : [];
  if (tail !== undefined) groups.push(...Array(Math.max(0, 8 - groups.length - rest.length)).fill('0'), ...rest);
  return hmac(env, `login-try|${groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':')}`);
}

// Checks a password. Each try is counted before the password is looked at, so guesses sent all at once can't slip past.
// Returns { ok } or, when this address has used up its tries, { ok: false, waitS }.
async function checkPassword(req, env, password, now) {
  const who = await whoIsTrying(req, env);
  const refused = (r) => ({ ok: false, waitS: Math.ceil((r.until - now) / 1000) });
  // Already refused: answer without writing, so a flood of tries can't eat the database's daily writes.
  const seen = await env.DB.prepare('SELECT tries, until FROM login_tries WHERE owner_id = ? AND who = ? AND until > ?').bind(OWNER, who, now).first();
  if (seen?.tries >= MAX_TRIES) return refused(seen);
  const [, { results: [row] }] = await env.DB.batch([
    env.DB.prepare('DELETE FROM login_tries WHERE owner_id = ? AND until <= ?').bind(OWNER, now),
    env.DB.prepare(`INSERT INTO login_tries (who, owner_id, tries, until) VALUES (?,?,1,?)
      ON CONFLICT (who) DO UPDATE SET tries = tries + 1 RETURNING tries, until`).bind(who, OWNER, now + TRIES_WINDOW_MS),
  ]);
  if (row.tries > MAX_TRIES) return refused(row);
  const ok = !!env.OWNER_PASSWORD && typeof password === 'string' && safeEqual(password, env.OWNER_PASSWORD);
  if (ok) await env.DB.prepare('DELETE FROM login_tries WHERE owner_id = ? AND who = ?').bind(OWNER, who).run();
  return { ok };
}

// ---------- login ----------
// Each login is a random token in the browser's cookie. The database keeps only its hash.
const sessionId = async (token) => hex(await crypto.subtle.digest('SHA-256', enc.encode(token)));
const sessionCookie = (token, maxAge = IDLE_S) => `session=${token}; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax; Path=/`;
const CLEAR_COOKIE = sessionCookie('', 0);

// The working session this request carries, or null. Being used pushes its end back.
async function currentSession(req, env, now) {
  const token = (req.headers.get('cookie') || '').match(/(?:^|;\s*)session=([a-f0-9]+)/)?.[1];
  if (!token) return null;
  const id = await sessionId(token);
  const row = await env.DB.prepare('SELECT last_used_at FROM sessions WHERE owner_id = ? AND id = ?').bind(OWNER, id).first();
  if (!row || now - row.last_used_at >= IDLE_S * 1000) return null;
  const touched = now - row.last_used_at >= TOUCH_MS;
  if (touched) await env.DB.prepare('UPDATE sessions SET last_used_at = MAX(last_used_at, ?) WHERE owner_id = ? AND id = ?').bind(now, OWNER, id).run();
  return { id, renewCookie: touched ? sessionCookie(token) : null };
}

// Checks the password. Returns { cookie } for a new session, { waitS } when this address must wait, or {}.
// The new session replaces the one this browser had.
async function logIn(req, env, password, now, old) {
  const { ok, waitS } = await checkPassword(req, env, password, now);
  if (!ok) return { waitS };
  const token = hex(crypto.getRandomValues(new Uint8Array(32)));
  await env.DB.batch([
    env.DB.prepare('DELETE FROM sessions WHERE owner_id = ? AND (last_used_at <= ? OR id = ?)').bind(OWNER, now - IDLE_S * 1000, old?.id ?? ''),
    env.DB.prepare('INSERT INTO sessions (id, owner_id, created_at, last_used_at) VALUES (?,?,?,?)').bind(await sessionId(token), OWNER, now, now),
  ]);
  return { cookie: sessionCookie(token) };
}

const redirect = (location, cookie) => new Response(null, { status: 303, headers: { location, 'set-cookie': cookie, 'cache-control': 'private, no-store' } });

function loginPage(session, { wrong = false, notice = '', status = wrong ? 401 : 200 } = {}) {
  const body = session
    ? '<h1>Logged in</h1><form method="post" action="/logout"><button>Log out</button></form>' +
      '<form method="post" action="/logout-all"><p id="all-hint">Lost a device, or changed your password? End every login, including this one.</p>' +
      '<button class="quiet" aria-describedby="all-hint">Log out on all devices</button></form>'
    // The page blocks right-click; the form lets it through so a password can be pasted.
    : `<h1>Log in</h1><form method="post" action="/login" oncontextmenu="event.stopPropagation()">${notice && `<p role="alert">${notice}</p>`}<label for="password">Password</label>` +
      (wrong ? '<p id="error" role="alert">Wrong password. Try again.</p>' : '') +
      `<input id="password" name="password" type="password" autocomplete="current-password" required autofocus${wrong ? ' aria-invalid="true" aria-describedby="error"' : ''}>` +
      '<button>Log in</button></form>';
  const res = page({ title: session ? 'Logged in' : 'Log in', body, noindex: true, status, owner: !!session });
  // Never inside another website's page, where it could trick the owner into using up their tries.
  res.headers.set('content-security-policy', "frame-ancestors 'none'");
  return res;
}

// The login pages, or null for any other address.
async function loginRoutes(req, env, path, session, now) {
  if (path === '/login' && (req.method === 'GET' || req.method === 'HEAD')) return loginPage(session);
  if (req.method !== 'POST') return null; // opening a logout address as a link does nothing
  if (path === '/login') {
    // Browsers name the site a form came from. Another website's form must not use up the owner's tries.
    const origin = req.headers.get('origin');
    if (origin !== null && origin !== new URL(req.url).origin) return loginPage(null, { status: 403, notice: 'Please log in from this page.' });
    const form = await req.formData().catch(() => null);
    const { cookie, waitS } = await logIn(req, env, form?.get('password'), now, session);
    if (waitS) {
      const minutes = Math.ceil(waitS / 60);
      const res = loginPage(null, { status: 429, notice: `Too many wrong passwords. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.` });
      res.headers.set('retry-after', String(waitS));
      return res;
    }
    return cookie ? redirect('/', cookie) : loginPage(null, { wrong: true });
  }
  if (path === '/api/login') {
    // Only JSON: a browser won't let another website send that here, so it can't use up the owner's tries.
    if (!req.headers.get('content-type')?.startsWith('application/json')) return json({ error: 'no' }, 401);
    const body = await req.json().catch(() => null);
    const { cookie, waitS } = await logIn(req, env, body?.password, now, session);
    if (waitS) return Response.json({ error: 'too many tries' }, { status: 429, headers: { 'retry-after': String(waitS) } });
    return cookie ? Response.json({ ok: true }, { headers: { 'set-cookie': cookie } }) : json({ error: 'no' }, 401);
  }
  if (path === '/logout' || path === '/logout-all') {
    // No session: change nothing and leave the cookie alone. This is also how a form on another website arrives.
    if (!session) return loginPage(null, { notice: path === '/logout-all' ? 'This device was already logged out, so no other device was logged out. Log in and press the button again.' : '' });
    if (path === '/logout') await env.DB.prepare('DELETE FROM sessions WHERE owner_id = ? AND id = ?').bind(OWNER, session.id).run();
    else await env.DB.prepare('DELETE FROM sessions WHERE owner_id = ?').bind(OWNER).run();
    return redirect('/login', CLEAR_COOKIE);
  }
  return null;
}

// ---------- router ----------
// On every answer: no guessing file types, no showing the site inside another one, no passing share-link addresses to other sites.
// Not "no-referrer": with that, browsers hide where the login form came from.
const SAFETY_HEADERS = { 'x-content-type-options': 'nosniff', 'content-security-policy': "frame-ancestors 'none'", 'referrer-policy': 'same-origin' };
export default {
  async fetch(req, env) {
    await ensureSchema(env);
    const session = await currentSession(req, env, clock(req, env));
    const res = await route(req, env, session);
    for (const [k, v] of Object.entries(SAFETY_HEADERS)) res.headers.set(k, v);
    if (session?.renewCookie && !res.headers.has('set-cookie')) {
      res.headers.set('set-cookie', session.renewCookie);
      res.headers.set('cache-control', 'private, no-store'); // a cache must never hand the owner's cookie to someone else
    }
    return res;
  },
};

async function route(req, env, session) {
  const url = new URL(req.url);
  let parts = url.pathname.split('/');
  const owner = !!session;

  const login = await loginRoutes(req, env, url.pathname, session, clock(req, env));
  if (login) return login;
  if (parts[1] === 'api') return owner ? ownerApi(req, env, url, parts) : json({ error: 'login required' }, 401);
  const editing = owner && parts[1] === 'c' && parts[3] === 'edit' && parts.length === 4;
  if (req.method !== 'GET' && req.method !== 'HEAD' && !(editing && req.method === 'POST')) return notFound();
  if (url.pathname === FALLBACK) {
    return new Response('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="100%" height="100%" fill="#f3f1ee"/></svg>',
      { headers: { 'content-type': 'image/svg+xml', 'cache-control': 'public, max-age=86400' } });
  }

  const world = await loadWorld(env);
  if (parts[1] === 'i') return serveImage(req, env, url, world, owner, parts[2], parts[3]);

  if (editing) {
    const it = world.byId.get(parts[2]);
    return it?.kind === 'character' ? editCharacter(req, env, it) : notFound();
  }

  const now = clock(req, env);
  let viewer = owner ? { kind: 'owner', now } : { kind: 'visitor', now };
  let base = '';
  if (parts[1] === 's') {
    const link = await loadLink(env, 'token', parts[2] || '');
    if (!linkLive(link, now)) return notFound();
    viewer = { kind: 'link', link, now };
    base = `/s/${link.token}`;
    parts = ['', ...parts.slice(3)];
  }

  const kind = { f: 'folder', c: 'character', o: 'outfit' }[parts[1]];
  if (kind && parts.length === 3) {
    const it = world.byId.get(parts[2]);
    if (!it || it.kind !== kind || !canSee(world, viewer, it.id)) return notFound();
    return renderItemPage(env, world, viewer, base, it);
  }
  if (base) return notFound(); // share links open item pages only

  const origin = url.origin;
  const pubChars = publicCharacters(world);
  switch (url.pathname) {
    case '/': return listingPage(env, world, owner, 'Gallery', pubChars);
    case '/search': {
      const q = (url.searchParams.get('q') || '').toLowerCase();
      return listingPage(env, world, owner, 'Search', q ? pubChars.filter((c) => c.title.toLowerCase().includes(q)) : []);
    }
    case '/sitemap.xml': {
      const pub = world.all.filter((it) => it.kind !== 'image' && canSee(world, { kind: 'visitor' }, it.id));
      return new Response(`<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">` +
        pub.map((it) => `<url><loc>${esc(origin + pathFor(it))}</loc></url>`).join('') + '</urlset>', { headers: { 'content-type': 'application/xml' } });
    }
    case '/rss.xml':
      return new Response(`<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Gallery</title><link>${esc(origin)}/</link>` +
        pubChars.map((c) => `<item><title>${esc(c.title)}</title><link>${esc(origin + pathFor(c))}</link></item>`).join('') +
        '</channel></rss>', { headers: { 'content-type': 'application/rss+xml' } });
  }
  if (parts[1] === 'tag' && parts[2]) {
    let tag;
    try { tag = decodeURIComponent(parts[2]); } catch { return notFound(); }
    return listingPage(env, world, owner, `#${tag}`, pubChars.filter((c) => c.tags.includes(tag)));
  }
  return notFound();
}
