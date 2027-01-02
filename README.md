# Character gallery

A personal site for character art. One owner uploads, visitors only look. What it does and who can see what: [SPEC.md](SPEC.md) and [ACCEPTANCE-visibility.md](ACCEPTANCE-visibility.md). Each newer feature has its own file in [specs/](specs/README.md).

## Logging in and out

- **Log in:** open `/login` on the site and enter the owner password. No page links to it, so bookmark it.
- **Log out:** open `/login` again. "Log out" ends the login on this device. "Log out on all devices" ends every login.
- **Too many wrong passwords?** After 5, your network has to wait up to 15 minutes, even with the right password. Browsers that are already logged in keep working.
- **Lost a device, or changed the password?** Press "Log out on all devices". Changing the password alone does not end existing logins.
- A login ends by itself after 7 days without use. Closing the browser does not end it.
- If a private page says "Not found" to you, your login has probably ended. The site gives no hint on purpose.

Details: [specs/login-sessions.md](specs/login-sessions.md).

## Editing a character's info and bio

Log in, open the character, and press "Edit info and bio". Empty boxes are not shown on the page. Everyone who can open the character can read what you write there. Details: [specs/character-profile.md](specs/character-profile.md).

## Working on it

- `npm ci`, then `npm run dev` to run it on your computer. Set `OWNER_PASSWORD` and `SIGNING_SECRET` in a `.env` file first. Never commit that file.
- `npm test` runs every test. `npm run test:leaks` runs the visibility tests that must pass before every merge.
- First-time setup and releases: [docs/SETUP.md](docs/SETUP.md).
