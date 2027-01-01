// A small stand-in for a real browser: keeps the login cookie, drops it when it runs out,
// fills in and sends the forms it finds on a page, and follows redirects.
import { BASE } from './helpers.js';

const attr = (tag, name) => tag.match(new RegExp(`\\s${name}\\s*=\\s*"([^"]*)"`, 'i'))?.[1].replaceAll('&amp;', '&');
const textOf = (html) => html.replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim();

// Every form on a page: where it goes, its button text, and its fields.
export function forms(html, pagePath) {
  return [...html.matchAll(/(<form\b[^>]*>)([\s\S]*?)<\/form>/gi)].map(([, open, inside]) => ({
    action: attr(open, 'action') || pagePath,
    method: (attr(open, 'method') || 'get').toUpperCase(),
    button: textOf(inside.match(/<button\b[^>]*>([\s\S]*?)<\/button>/i)?.[1] || ''),
    inputs: [...inside.matchAll(/<(?:input|button)\b[^>]*>/gi)].map(([t]) => ({ name: attr(t, 'name'), type: attr(t, 'type') || 'text', value: attr(t, 'value') || '' })),
  }));
}
export const formWith = (res, button) => forms(res.text, res.path).find((f) => f.button === button);
export const passwordBoxes = (res) => forms(res.text, res.path).flatMap((f) => f.inputs).filter((i) => i.type === 'password');

export class Browser {
  cookie = null; // { value, expires (ms), or null when it lasts only until the browser closes }
  ip = null; // the network address the site sees, when a test needs its own

  // The same cookie in the hands of someone who copied it. It is sent whatever its browser expiry says,
  // so only the server can refuse it.
  copy() {
    const b = new Browser();
    b.cookie = { ...this.cookie, expires: Infinity };
    return b;
  }
  closeAndReopen() { if (this.cookie?.expires === null) this.cookie = null; }

  // `at` pretends the clock is at that time (ms), for the browser and the server.
  async open(path, { method = 'GET', body, type, at } = {}) {
    const time = at ?? Date.now();
    if (this.cookie && this.cookie.expires !== null && time >= this.cookie.expires) this.cookie = null;
    const headers = {};
    if (this.cookie) headers.cookie = `session=${this.cookie.value}`;
    if (at) headers['x-test-now'] = String(at);
    if (type) headers['content-type'] = type;
    if (this.ip) headers['cf-connecting-ip'] = this.ip;
    if (method !== 'GET') headers.origin = BASE;
    const url = new URL(path, BASE);
    const r = await fetch(url, { method, body, headers, redirect: 'manual' });
    for (const c of r.headers.getSetCookie()) this.#store(c, time);
    if ([301, 302, 303].includes(r.status)) {
      await r.arrayBuffer();
      return this.open(new URL(r.headers.get('location'), url).href, { at });
    }
    return { status: r.status, headers: r.headers, path: url.pathname, text: await r.text() };
  }
  #store(line, time) {
    const [, value] = line.match(/^session=([^;]*)/) || [];
    if (value === undefined) return;
    const maxAge = line.match(/;\s*max-age=(-?\d+)/i)?.[1];
    const until = line.match(/;\s*expires=([^;]+)/i)?.[1];
    const expires = maxAge !== undefined ? time + Number(maxAge) * 1000 : until ? Date.parse(until) : null;
    this.cookie = value === '' || (expires !== null && expires <= time) ? null : { value, expires, line };
  }

  // Send a form found on a page, the way pressing its button would.
  press(form, typed = {}, opts = {}) {
    const fields = new URLSearchParams();
    for (const i of form.inputs) if (i.name) fields.set(i.name, i.type === 'password' ? typed.password ?? '' : i.value);
    return this.open(form.action, { ...opts, method: form.method, body: fields.toString(), type: 'application/x-www-form-urlencoded' });
  }
  async json(method, path, data, opts = {}) {
    const res = await this.open(path, { ...opts, method, body: JSON.stringify(data), type: 'application/json' });
    return { ...res, data: JSON.parse(res.text) };
  }
}
