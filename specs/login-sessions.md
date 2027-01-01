# Login and sessions

Status: **approved 30 Dec 2026 as written**, with every guess accepted. `(Q1)` marks a guess; the questions are at the end.

## Why

The owner is the only account ([SPEC §1](../SPEC.md#1-users)), and being logged in opens every private page and original. Today:

- There is no login page. Logging in only works by sending a request by hand.
- Every login gets the same cookie value, and the site accepts it forever. A copied cookie cannot be cancelled without changing the site's signing key.
- There is no way to log out.

## Words used

- **Visitor**, **Owner** and **Not found** mean what they mean in [ACCEPTANCE-visibility.md](../ACCEPTANCE-visibility.md).
- **Session**: one login on one browser. Two browsers are two sessions.
- **Activity**: any request to the site made with a working session.
- **Idle limit**: 7 days without activity. (Q1, Q2)

## Scenarios

### Logging in

**L1. The form is there**
- Given a visitor
- When they open `/login`
- Then they see a form with one password box and a "Log in" button, and the page has `noindex`

**L2. Wrong password**
- Given a visitor on the login form
- When they send a wrong or empty password
- Then the form comes back saying "Wrong password", no session starts, and private pages are still Not found

**L3. Right password**
- Given a visitor on the login form
- When they send the right password
- Then they land on the homepage (Q3), and private pages open for them

**L4. Each login is its own session**
- Given the owner logs in on two browsers
- When the two cookies are compared
- Then they are different

### Expiring

**L5. Idle too long**
- Given a session with no activity for 7 days
- When it is used again
- Then it no longer counts as logged in, and the owner must log in again

**L6. Use keeps it alive**
- Given a session used on day 6
- When it is used again on day 12
- Then it still works

**L7. Old cookies stop working**
- Given a never-expiring cookie from before this feature
- When it is used after this feature is live
- Then it does not count as logged in

### Logging out

**L8. Where the buttons are** (Q4)
- Given the owner is logged in
- When they open `/login`
- Then they see "Log out" and "Log out on all devices" instead of the form

**L9. Log out on one device**
- Given the owner is logged in on a laptop and a phone
- When they press "Log out" on the laptop
- Then the laptop is logged out, a copy of the laptop's cookie no longer works, and the phone stays logged in

**L10. Log out on all devices**
- Given the owner is logged in on a laptop and a phone
- When they press "Log out on all devices" on the laptop
- Then both are logged out, and logging in again works

**L11. A link cannot log the owner out**
- Given the owner is logged in
- When a logout address is opened as an ordinary link instead of by pressing the button
- Then nothing happens and they stay logged in

### What an expired session sees

An expired or logged-out session is treated exactly like a visitor.

**L12. Private or unlisted page** (Q5)
- Given an expired session
- When it opens a private or unlisted page at its plain address
- Then it gets the same Not found as a made-up address, with no hint to log in ([statements 4 and 8](../ACCEPTANCE-visibility.md#a-pages))

**L13. Images from an earlier owner page**
- Given the owner opened a private page and kept an image address from it, less than 15 minutes ago
- When that address is opened after logging out
- Then it is Not found ([statements 21 and 22](../ACCEPTANCE-visibility.md#b-image-files-display-copies-and-originals))

**L14. Public pages**
- Given an expired session
- When it opens a public page
- Then the page loads as it does for any visitor

**L15. Owner changes**
- Given an expired session
- When it tries to create or edit something
- Then the change is refused and nothing is saved

## Limits on how it is built

- Sessions need a record on the server, so this adds one new database table, with `owner_id`. No existing table or data changes.
- The database keeps only a scrambled (hashed) form of each session's cookie, so a leaked database cannot be used to log in.
- The current way of logging in by request (`POST /api/login`) keeps working and follows the same session rules. The tests and `scripts/make-live-check.js` use it.
- If the site is ever rolled back to the version before this feature, old never-expiring cookies work again until `SIGNING_SECRET` is changed.

## Versions

Read from the installed packages on 30 Dec 2026, after a clean install from `package-lock.json`. No new packages are needed.

| Tool | Asked for in `package.json` | Installed | Used here for |
|---|---|---|---|
| wrangler | `^4.176.0` | 4.176.0 | Runs the site locally and deploys it |
| workerd | comes with wrangler | 1.20261216.1 | Runs the site's code, including the hashing and random values |
| miniflare | comes with wrangler | 5.20261216.0 | Local copy of the D1 database |
| vitest | `^3.2.7` | 3.2.7 | Runs the tests |
| Node.js | not set (GitHub checks use 22) | 22.24.0 | Runs the tools above; wrangler needs 22.19 or newer |

The site's Cloudflare compatibility date is `2025-09-01` in `wrangler.toml`. This feature does not change it.

## Out of scope

Password reset or change page, more accounts, two-step login, passkeys, a list of logged-in devices, share-link passwords, and other owner pages such as an editor.

## Questions for you

Each has the guess used above. "OK" accepts them all.

1. **How long can a session sit unused?** Guess: 7 days. Shorter is safer on a lost device; longer means fewer logins.
2. **Should there also be a hard limit, even if you use the site daily?** Guess: no. Without one, a stolen cookie that keeps being used works until you press "Log out on all devices". A 30-day limit would close that and cost you one login a month.
3. **Where do you land after logging in?** Guess: the homepage. It lists public characters only, even for you, so you would still open private pages by their address.
4. **Where do the logout buttons go?** Guess: only on `/login`, with no login or logout link on any other page. Visitors see no sign of a login, but you have to remember the address.
5. **When your session expires and you open a private page, is a plain Not found all right?** Guess: yes, with nothing pointing you to log in. It could confuse you, but a "please log in" on hidden pages would reveal that they exist.
6. **Should closing the browser log you out?** Guess: no, only the idle limit or a logout does.
7. **Should changing the owner password log out every device?** Guess: no, you press "Log out on all devices" yourself after changing it.
8. **Should repeated wrong passwords be slowed down or blocked?** Guess: not in this feature, so a long random password is the only protection against guessing. I recommend it as the next small spec, or as an extra scenario here if you prefer.
9. **Which README should Stage 3 update?** The project has no main README. Guess: create a short one covering how to log in and out.
