// Extra tests for problems the access review found while building specs/login-sessions.md.
// The approved scenario tests are in login-sessions.e2e.test.js.
import { test, expect } from 'vitest';
import { uid, MIN } from './helpers.js';
import { Browser, formWith } from './browser.js';

const loggedIn = async (b = new Browser()) => {
  expect((await b.json('POST', '/api/login', { password: 'test-owner-pw' })).status).toBe(200);
  return b;
};
const privatePage = async (owner) => `/c/${(await owner.json('POST', '/api/items', { kind: 'character', title: uid('C'), visibility: 'private' })).data.id}`;
const send = (b, path) => b.open(path, { method: 'POST', body: '', type: 'application/x-www-form-urlencoded' });

// A form on another website arrives without the login cookie (SameSite=Lax), so it looks like this.
test('Another website cannot log the owner out', async () => {
  for (const path of ['/logout', '/logout-all']) {
    const outside = await fetch(`http://127.0.0.1:8799${path}`, { method: 'POST', redirect: 'manual' });
    expect(outside.headers.getSetCookie(), path).toEqual([]);
  }
});

test('Logging in again replaces the login that browser already had', async () => {
  const laptop = await loggedIn();
  const page = await privatePage(laptop);
  const first = laptop.copy();
  await loggedIn(laptop);
  expect((await first.open(page)).status, 'copy of the first cookie').toBe(404);
  expect((await laptop.open(page)).status, 'the new login').toBe(200);
});

test('"Log out on all devices" says so when it could not end anything', async () => {
  const [laptop, phone] = [await loggedIn(), await loggedIn()];
  const page = await privatePage(phone);
  const stale = laptop.copy();
  await send(laptop, '/logout');
  const res = await send(stale, '/logout-all');
  expect(res.text).toContain('no other device was logged out');
  expect(formWith(res, 'Log in')).toBeTruthy();
  expect((await phone.open(page)).status, 'phone').toBe(200);
});

test('A response that renews the login cookie is never cacheable', async () => {
  const owner = await loggedIn();
  const res = await owner.open('/static/fallback-cover.svg', { at: Date.now() + 5 * MIN });
  expect(res.headers.getSetCookie()).toHaveLength(1);
  expect(res.headers.get('cache-control')).toBe('private, no-store');
});
