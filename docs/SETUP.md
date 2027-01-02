# Setup: the steps only you can do

Do these once, in order. Each step says what it unlocks. Nothing here deploys the real site; step 8 does, when you choose to.

Where secrets live, in short:
- **GitHub** (repo Settings > Secrets and variables > Actions): only the preview token, the preview account id, and the Claude token. Nothing there can reach the live site or your real images.
- **Your password manager** (never in the repo, never saved on the PC): the production Cloudflare token. You paste it when you deploy.
- **Cloudflare** (Worker secrets, encrypted): the owner password and image-signing key for each account.

## 1. Production Cloudflare account (the real site)
1. Sign up at dash.cloudflare.com. Add a payment card under Billing (R2 needs one; you stay on the free tier until you pass it).
2. On your PC, in the project folder:
   ```
   npx wrangler login
   npx wrangler d1 create gallery
   npx wrangler r2 bucket create gallery-images
   ```
   Copy the `database_id` it prints and send it to me (or paste it into `wrangler.toml`).
3. Set the site's secrets. Pick a strong owner password; for the signing key use any long random string (a password manager can make one):
   ```
   npx wrangler secret put OWNER_PASSWORD
   npx wrangler secret put SIGNING_SECRET
   ```
## 2. Preview Cloudflare account (fake data for PR previews)
A second, free, separate account, so preview code can never touch your real images. Use another email (Gmail's `you+preview@gmail.com` works).
1. Sign up, then run `npx wrangler logout` and `npx wrangler login`, picking the preview account. Then:
   ```
   npx wrangler d1 create gallery-preview
   npx wrangler r2 bucket create gallery-preview-images
   ```
   Send me the `database_id` (it goes in `wrangler.preview.toml`, both places).
2. First deploy and secrets. Use **different** values from production:
   ```
   npx wrangler deploy -c wrangler.preview.toml
   npx wrangler secret put OWNER_PASSWORD -c wrangler.preview.toml
   npx wrangler secret put SIGNING_SECRET -c wrangler.preview.toml
   npx wrangler preview base-config secret put OWNER_PASSWORD -c wrangler.preview.toml
   npx wrangler preview base-config secret put SIGNING_SECRET -c wrangler.preview.toml
   ```
3. Lock previews behind a login: Zero Trust (free) > set up your team name. Then Workers & Pages > `gallery-preview` > Settings > Domains & Routes > turn on **Cloudflare Access** for workers.dev and Preview URLs, allowing only your email.
4. Make a token in this account: **Workers Scripts: Edit** for `gallery-preview`. In GitHub add:
   - secret `CLOUDFLARE_API_TOKEN_PREVIEW` = that token
   - variable (Variables tab) `CLOUDFLARE_ACCOUNT_ID_PREVIEW` = the preview account id (shown on the account home page)
5. Log in to the preview once, upload a few test images and make some public, unlisted and private test pages. They persist across PRs.

## 3. Claude review
On your PC run `claude setup-token` (uses your Claude plan) and add the result in GitHub as secret `CLAUDE_CODE_OAUTH_TOKEN`. The Claude GitHub App is already installed on this repo.
The review only runs once `review.yml` is on `main` and unchanged in the PR. That's a safety rule of the Claude action: a PR can't rewrite the reviewer. So on this first PR it is skipped.

## 4. Cost alert
In the production account: Manage Account > Billing > Billable Usage > **Create budget alert**. Enter your monthly limit in dollars and your email. It emails once when this month's usage-based spend passes it. It does not stop anything.
Optional hard stop: Billing > spend management, set a Workers spending limit a bit above the alert.

Other costs already have caps: GitHub Actions has 2,000 free minutes a month and a $0 spending limit by default; Claude review uses your plan's usage.

## 5. Backup of originals (second copy)
In the production account (run `npx wrangler logout`, then `npx wrangler login` and pick the production account):
```
npx wrangler r2 bucket create gallery-originals-backup
npx wrangler queues create gallery-backup
cd backup && npx wrangler deploy && cd ..
npx wrangler r2 bucket notification create gallery-images --event-type object-create --prefix original/ --queue gallery-backup
```
**Lock: skipped for now, must do before the first real upload.** During the prototype test images would be pinned by the lock. Before you upload real art, run this (30 days to start; it cannot be undone):
```
npx wrangler r2 bucket lock add gallery-originals-backup keep-originals --prefix="" --retention-days 30
```
Until then, Claude is blocked from deleting from the backup bucket (`.claude/settings.json` deny rules) and the step 7 token has no R2 rights.
What this does: every new original is copied to the backup bucket within seconds, and a nightly sweep at 03:00 UTC copies anything missed. The copier has no delete code, and, once added, the lock stops anyone (including you) deleting a backup copy for its retention days; after it, old backups of deleted art can be pruned by hand.
The backup doubles storage: the free 10 GB then fits about 1,000 images at 5 MB. Past that, about $0.015 per GB per month.

## 6. Live check after each deploy
Needs the site deployed once first (step 8, with `LIVE_CHECK_SKIP=1`). Then, in the project folder:
```
node scripts/make-live-check.js https://character-gallery.<your-subdomain>.workers.dev
```
It asks for the owner password (typing stays hidden), makes three test characters, "Live check (public)", "(unlisted)" and "(private)", each with one grey test image and the share links the check needs, and writes `live-check.json` (git-ignored). The public one shows on your homepage. From then on every `npm run deploy` checks these pages logged out and rolls back if anything leaks.

## 7. Narrow the production token (do last)
Steps 1 to 6 use your full login. Now switch your PC to a token that can only deploy the site.
In the production account, make a deploy-only token: My Profile > API Tokens > Create Token > Custom. Give it **Workers Scripts: Edit** for the `character-gallery` Worker only, and **D1: Edit**. No DNS, billing or R2 delete. Save the token in your password manager. Don't save it on the PC: every program you start, Claude's commands included, could then use it to change the live site. The account id is not a secret, so that one can stay, in PowerShell:
   ```
   [Environment]::SetEnvironmentVariable('CLOUDFLARE_ACCOUNT_ID', 'your-production-account-id', 'User')
   ```
   If you saved the token on the PC before, remove it, then open a new terminal and restart Claude:
   ```
   [Environment]::SetEnvironmentVariable('CLOUDFLARE_API_TOKEN', $null, 'User')
   npx wrangler logout
   ```
   `.claude/settings.json` also blanks the token for every command Claude runs in this project.

## 8. Deploying (every release)
First merge the PR on GitHub, then on your PC run `git checkout main` and `git pull`. Say "release" to Claude to run the checks and get a summary first. The deploy itself is yours to run, in your own PowerShell window. Paste these one at a time, and wait for each to finish before the next.

First, run this exactly as written. It asks for `Cloudflare token:`. Paste the token from your password manager there and press Enter:
```
$env:CLOUDFLARE_API_TOKEN = Read-Host 'Cloudflare token'
```
Then deploy. Near the end you should see a list of PASS lines and "Live check passed.":
```
npm run deploy
```
Last, whether the deploy worked or not, clear the token from this window. It prints nothing:
```
Remove-Item Env:CLOUDFLARE_API_TOKEN
```
`npm run deploy` always:
1. refuses unless your copy is exactly the latest `main` with no local edits, then runs the leak gate and all tests, and stops if any fail;
2. deploys;
3. runs the live check, and rolls back automatically if any check fails.

## 9. Rolling back by hand
Cloudflare dashboard > Workers & Pages > `character-gallery` > Deployments > **⋯** next to the previous version > **Rollback**. Or run `npx wrangler rollback`.
Rollback swaps code only. Database changes must be add-only (new tables or columns) so older code still works with them.
