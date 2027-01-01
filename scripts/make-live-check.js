// One-time setup for the live check (docs/SETUP.md step 6). Logs in as the owner, creates three test
// characters (public, unlisted, private) each with one generated test image, makes the share links,
// and writes live-check.json (git-ignored). Usage: node scripts/make-live-check.js https://<your site>
import { writeFileSync, existsSync } from 'node:fs';
import { deflateSync, crc32 } from 'node:zlib';
import { createInterface } from 'node:readline';

const site = (process.argv[2] || '').replace(/\/+$/, '');
if (!/^https:\/\//.test(site)) { console.error('Usage: node scripts/make-live-check.js https://<your site>'); process.exit(1); }
if (existsSync('live-check.json')) { console.error('live-check.json already exists. Delete it first to make new test pages.'); process.exit(1); }

// Password prompt that does not echo what you type.
const askHidden = (q) => new Promise((done) => {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  rl._writeToOutput = (s) => { if (s.startsWith(q)) rl.output.write(q); };
  rl.question(q, (a) => { rl.output.write('\n'); rl.close(); done(a); });
});

// A small grey PNG, made here so no file is needed.
function png(w = 120, h = 90) {
  const raw = Buffer.alloc((w * 3 + 1) * h, 0x99);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  const chunk = (t, d) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(d.length);
    const td = Buffer.concat([Buffer.from(t), d]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const login = await fetch(`${site}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ password: await askHidden('Owner password: ') }) });
if (login.status === 429) { console.error(`Too many wrong passwords. Wait ${Math.ceil(login.headers.get('retry-after') / 60)} minutes, then try again.`); process.exit(1); }
if (!login.ok) { console.error('Login failed: wrong password, or wrong site address.'); process.exit(1); }
const cookie = login.headers.get('set-cookie').split(';')[0];

async function api(method, path, body, type = 'application/json') {
  const r = await fetch(`${site}${path}`, { method, headers: { cookie, 'content-type': type },
    body: type === 'application/json' ? JSON.stringify(body) : body });
  if (!r.ok) throw new Error(`${method} ${path} -> ${r.status} ${await r.text()}`);
  return r.json();
}
async function testCharacter(visibility) {
  const { id } = await api('POST', '/api/items', { kind: 'character', title: `Live check (${visibility})`, visibility });
  await api('POST', `/api/images?${new URLSearchParams({ parent_id: id, visibility, title: `live check ${visibility}` })}`, png(), 'image/png');
  return id;
}

const pub = await testCharacter('public');
const unl = await testCharacter('unlisted');
const priv = await testCharacter('private');
const unlToken = (await api('POST', '/api/links', { item_id: unl, label: 'live check' })).token;
const privToken = (await api('POST', '/api/links', { item_id: priv, label: 'live check', include_private: false })).token;

writeFileSync('live-check.json', JSON.stringify({
  url: site,
  publicPage: `/c/${pub}`,
  unlistedPage: `/c/${unl}`,
  unlistedShare: `/s/${unlToken}/c/${unl}`,
  privatePage: `/c/${priv}`,
  privateShareNoInclude: `/s/${privToken}/c/${priv}`,
}, null, 2) + '\n');
console.log('Made 3 test characters and wrote live-check.json. The public one, "Live check (public)", shows on your homepage.');
