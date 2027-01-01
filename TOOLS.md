# Outside systems

Nothing here is connected yet. Ask the owner before connecting any of them.

| System | Why | Narrowest access that works |
|---|---|---|
| GitHub | Read code, push branches, open pull requests. | One repository only. Contents and pull requests read/write. No admin, no settings, no other repos. No pushing to `main`. |
| Cloudflare D1 (database) | Run migrations and check data during dev. | Local D1 through `wrangler dev` for daily work. Production: read-only, one database. Migrations on existing data need asking first. |
| Cloudflare R2 (image storage) | Upload test images, check signed URLs work. | Local R2 for dev. Production: read-only on one bucket. Never delete or overwrite originals. No bucket-policy changes. |
| Cloudflare Workers/Pages (hosting) | Deploy during release. | API token scoped to one account and one Worker/Pages project, edit only. No DNS, billing or other projects. Only used after owner says yes. |
| Browser | Check public, unlisted and private pages on the live site after deploy. | Logged-out browsing of the site's own domain only. No owner login, no other sites. |
| npm registry | Install packages. | Read-only install. New dependencies need asking first. |

Not needed: payment services, email, analytics, AI services.

## Before connecting a server

Answer every line, show the owner the answers, and wait for a yes. An unanswered line counts as a fail.

- [ ] **Publisher:** who publishes it, and is the source public?
- [ ] **Updated:** when was it last updated?
- [ ] **Tools:** what tools does it expose?
- [ ] **Reach:** can any tool write, delete or send data out? Name each one.
- [ ] **Credentials:** what does it need, and where will they be stored? Never in a committed file.
- [ ] **Scope:** this project only.
- [ ] **Database, if one is involved:** read-only and test data only.
