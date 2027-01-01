// One end-to-end test per scenario in specs/login-sessions.md, same number and name.
// These tests use their own browsers and never the shared login in helpers.js, because some of them log every device out.
import { createHmac, randomUUID } from 'node:crypto';
import { describe, test, expect } from 'vitest';
import { uid, png, get, expectNotFound, urlsFor, hrefs, hasNoindex, MIN } from './helpers.js';
import { Browser, formWith, passwordBoxes } from './browser.js';

const PASSWORD = 'test-owner-pw'; // set in global-setup.js
const DAY = 24 * 60 * MIN;
const pageOf = (it) => `/c/${it.id}`;

// Log in by request. Works before and after this feature, so tests about expiry fail on expiry, not on the form.
async function loggedIn() {
  const b = new Browser();
  const res = await b.json('POST', '/api/login', { password: PASSWORD });
  expect(res.status, 'login by request').toBe(200);
  return b;
}
async function make(owner, kind, visibility, parent = null) {
  const title = uid(kind[0].toUpperCase());
  const { status, data } = await owner.json('POST', '/api/items', { kind, title, visibility, parent_id: parent?.id ?? null });
  expect(status, `create ${kind}`).toBe(200);
  return { id: data.id, title };
}
// Being logged in means: a private page opens. Checking also counts as activity.
async function expectLoggedIn(browser, privatePage, opts, why) {
  const res = await browser.open(pageOf(privatePage), opts);
  expect(res.status, why).toBe(200);
  expect(res.text, why).toContain(privatePage.title);
}
async function expectLoggedOut(browser, privatePage, opts, why) {
  const res = await browser.open(pageOf(privatePage), opts);
  expect(res.status, why).toBe(404);
  await expectNotFound(res);
}
async function formOn(browser, button, opts) {
  const res = await browser.open('/login', opts);
  const form = formWith(res, button);
  expect(form, `a form with a "${button}" button on /login (got status ${res.status})`).toBeTruthy();
  return form;
}
// A copy of a login that has sat unused for 7 days. The copy is always sent, so the server has to refuse it.
async function expiredSession() {
  const copy = (await loggedIn()).copy();
  return { browser: copy, at: Date.now() + 7 * DAY };
}

describe('Logging in', () => {
  test('L1. The form is there', async () => {
    const res = await new Browser().open('/login');
    expect(res.status, 'status of /login').toBe(200);
    expect(passwordBoxes(res)).toHaveLength(1);
    const form = formWith(res, 'Log in');
    expect(form, 'form with a "Log in" button').toBeTruthy();
    expect(form.method).toBe('POST'); // a GET form would put the password in the address
    expect(hasNoindex(res)).toBe(true);
  });

  test('L2. Wrong password', async () => {
    const secret = await make(await loggedIn(), 'character', 'private');
    for (const password of ['wrong', '']) {
      const visitor = new Browser();
      const res = await visitor.press(await formOn(visitor, 'Log in'), { password });
      expect(res.text).toContain('Wrong password');
      expect(formWith(res, 'Log in'), 'the form comes back').toBeTruthy();
      expect(visitor.cookie, 'no session starts').toBeNull();
      await expectLoggedOut(visitor, secret);
    }
  });

  test('L3. Right password', async () => {
    const secret = await make(await loggedIn(), 'character', 'private');
    const visitor = new Browser();
    const res = await visitor.press(await formOn(visitor, 'Log in'), { password: PASSWORD });
    expect(res.status).toBe(200);
    expect(res.path, 'lands on the homepage').toBe('/');
    await expectLoggedIn(visitor, secret);
    // Page scripts can't read the cookie, it only travels encrypted, and other sites can't send forms with it.
    for (const flag of [/;\s*HttpOnly/i, /;\s*Secure/i, /;\s*SameSite=(Lax|Strict)/i]) expect(visitor.cookie.line).toMatch(flag);
    // Question 6: closing the browser does not log out.
    visitor.closeAndReopen();
    await expectLoggedIn(visitor, secret, {}, 'after closing and reopening the browser');
  });

  test('L4. Each login is its own session', async () => {
    const [laptop, phone] = [await loggedIn(), await loggedIn()];
    expect(laptop.cookie.value).not.toBe(phone.cookie.value);
  });
});

describe('Expiring', () => {
  test('L5. Idle too long', async () => {
    const secret = await make(await loggedIn(), 'character', 'private');
    const before = Date.now();
    const almost = (await loggedIn()).copy();
    await expectLoggedIn(almost, secret, { at: before + 7 * DAY - MIN }, 'one minute short of 7 days');
    const { browser, at } = await expiredSession();
    await expectLoggedOut(browser, secret, { at }, 'private page after 7 days without use');
    await formOn(browser, 'Log in', { at });
  });

  test('L6. Use keeps it alive', async () => {
    const secret = await make(await loggedIn(), 'character', 'private');
    const laptop = await loggedIn();
    const start = Date.now();
    await expectLoggedIn(laptop, secret, { at: start + 6 * DAY }, 'day 6');
    // The browser must still hold the cookie too, not only the server.
    laptop.closeAndReopen();
    await expectLoggedIn(laptop, secret, { at: start + 12 * DAY }, 'day 12');
    // The 7 days count from the last use.
    await expectLoggedOut(laptop.copy(), secret, { at: start + 19 * DAY }, 'day 19, unused since day 12');
  });

  test('L7. Old cookies stop working', async () => {
    const secret = await make(await loggedIn(), 'character', 'private');
    const old = new Browser();
    // The one value every login got before this feature. The signing key is set in global-setup.js.
    old.cookie = { value: createHmac('sha256', 'test-signing-secret').update('owner-session').digest('hex'), expires: Infinity };
    await expectLoggedOut(old, secret, {}, 'private page with an old never-expiring cookie');
  });
});

describe('Logging out', () => {
  test('L8. Where the buttons are', async () => {
    const owner = await loggedIn();
    const pub = await make(owner, 'character', 'public');
    await formOn(owner, 'Log out');
    await formOn(owner, 'Log out on all devices');
    expect(passwordBoxes(await owner.open('/login')), 'no login form while logged in').toHaveLength(0);
    // Question 4: no other page points to it.
    for (const viewer of [owner, new Browser()]) for (const path of ['/', pageOf(pub)]) {
      const res = await viewer.open(path);
      expect(hrefs(res.text).filter((h) => /log(in|out)/i.test(h)), `login links on ${path}`).toEqual([]);
      expect(formWith(res, 'Log out'), `logout button on ${path}`).toBeUndefined();
    }
  });

  test('L9. Log out on one device', async () => {
    const [laptop, phone] = [await loggedIn(), await loggedIn()];
    const secret = await make(phone, 'character', 'private');
    const copied = laptop.copy();
    await expectLoggedIn(copied, secret);
    await laptop.press(await formOn(laptop, 'Log out'));
    await expectLoggedOut(laptop, secret, {}, 'laptop');
    await expectLoggedOut(copied, secret, {}, "copy of the laptop's cookie");
    await expectLoggedIn(phone, secret, {}, 'phone');
  });

  test('L10. Log out on all devices', async () => {
    const [laptop, phone] = [await loggedIn(), await loggedIn()];
    const secret = await make(phone, 'character', 'private');
    const copied = laptop.copy();
    await laptop.press(await formOn(laptop, 'Log out on all devices'));
    await expectLoggedOut(laptop, secret, {}, 'laptop');
    await expectLoggedOut(copied, secret, {}, "copy of the laptop's cookie");
    await expectLoggedOut(phone, secret, {}, 'phone');
    await expectLoggedIn(await loggedIn(), secret, {}, 'after logging in again');
  });

  test('L11. A link cannot log the owner out', async () => {
    const owner = await loggedIn();
    const secret = await make(owner, 'character', 'private');
    for (const button of ['Log out', 'Log out on all devices']) {
      const form = await formOn(owner, button);
      const link = new URL(form.action, 'http://x');
      for (const i of form.inputs) if (i.name) link.searchParams.set(i.name, i.value);
      await owner.open(link.pathname + link.search);
      await expectLoggedIn(owner, secret, {}, `after opening the "${button}" address as a link`);
    }
  });
});

describe('What an expired session sees', () => {
  test('L12. Private or unlisted page', async () => {
    const owner = await loggedIn();
    const { browser, at } = await expiredSession();
    const madeUp = await browser.open(`/c/${randomUUID()}`, { at });
    for (const visibility of ['private', 'unlisted']) {
      const res = await browser.open(pageOf(await make(owner, 'character', visibility)), { at });
      expect(res.status, `${visibility} page`).toBe(404);
      expect(res.text, `${visibility} page looks like a made-up address`).toBe(madeUp.text);
      expect(res.text).not.toMatch(/log ?in/i);
      await expectNotFound(res); // and like what a visitor gets
    }
  });

  test('L13. Images from an earlier owner page', async () => {
    const owner = await loggedIn();
    const c = await make(owner, 'character', 'private');
    const up = await owner.open(`/api/images?parent_id=${c.id}&title=${uid('img-')}`, { method: 'POST', body: png(), type: 'image/png' });
    const { id } = JSON.parse(up.text);
    const kept = urlsFor((await owner.open(pageOf(c))).text, id);
    expect(kept.length).toBeGreaterThan(0);
    const copied = owner.copy();
    for (const u of kept) expect((await owner.open(u)).status, 'before logging out').toBe(200);
    await owner.press(await formOn(owner, 'Log out'));
    for (const u of kept) for (const b of [owner, copied]) {
      const res = await b.open(u);
      expect(res.status, 'after logging out').toBe(404);
      await expectNotFound(res);
    }
  });

  test('L14. Public pages', async () => {
    const owner = await loggedIn();
    const c = await make(owner, 'character', 'public');
    const hidden = await make(owner, 'outfit', 'private', c);
    const { browser, at } = await expiredSession();
    const res = await browser.open(pageOf(c), { at });
    expect(res.status).toBe(200);
    expect(res.text).toContain(c.title);
    expect(res.text, 'private outfit on a public page').not.toContain(hidden.title);
    expect(res.text, 'same page as a visitor').toBe((await get(pageOf(c))).text);
  });

  test('L15. Owner changes', async () => {
    const owner = await loggedIn();
    const c = await make(owner, 'character', 'public');
    const { browser, at } = await expiredSession();
    const [newTitle, edited] = [uid('New'), uid('Edited')];
    const create = await browser.json('POST', '/api/items', { kind: 'character', title: newTitle, visibility: 'public' }, { at });
    expect(create.status, 'create with an expired session').toBe(401);
    const edit = await browser.json('PATCH', `/api/items/${c.id}`, { title: edited }, { at });
    expect(edit.status, 'edit with an expired session').toBe(401);
    expect((await get(`/search?q=${newTitle}`)).text).not.toContain(newTitle + '</span>');
    const page = (await get(pageOf(c))).text;
    expect(page).toContain(c.title);
    expect(page).not.toContain(edited);
  });
});
