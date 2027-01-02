---
name: release
description: Use when the user wants the current gallery code live on the production site, including the first deploy, whether they say release, deploy, ship, push live or put out a new version, or ask to run `npm run deploy`. Not for PR previews, merging or pushing a branch, rollbacks, deploy setup or debugging, or making a character public.
---

# Release

Run these steps in order. Stop at the first failure and report it. Never skip a step.

## 1. Tests
Run `npm test`. If any test fails, stop and show the failures.

## 2. Visibility checks
Run `npm run test:leaks`. If any fail, stop and show the failures.
Then run the `access-reviewer` subagent on the diff since the last release tag. If it reports any problem, stop and show them.
`test:leaks` fails if any statement in ACCEPTANCE-visibility.md has no passing test.
Release tags do not exist yet; until they do, review the diff against `main`.

## 3. Summarize changes
Read the commits and diff since the last release. Write a short plain-language list of what changed for visitors and for the owner. No code terms. Call out anything that changes who can see what.

## 4. Ask for approval
Show the summary and ask the user: "Deploy this?" Wait for an explicit yes. Anything else means stop.

## 5. Deploy
Ask the owner to deploy from their own PowerShell window with the three lines in docs/SETUP.md step 8, and to paste the output. Claude's commands have no production token on purpose; never ask for it. `npm run deploy` runs the leak gate and tests again first (`predeploy`), then deploys, then runs the live check (`postdeploy`).
If Cloudflare setup is not done yet (docs/SETUP.md), stop and say which step is missing.

## 6. Check the live site
`npm run deploy` runs `scripts/live-check.js` automatically and rolls back if any check fails. Report its PASS/FAIL lines.
If it printed "LIVE CHECK NOT SET UP" or "SKIPPED" (no `live-check.json` yet, see docs/SETUP.md step 6), check by hand instead, logged out, one page of each kind:
- **Public** page: loads, is in the sitemap, has no `noindex`.
- **Unlisted** page: loads only through a share link; plain URL fails; has `noindex`; absent from homepage, sitemap, tag pages, search.
- **Private** page: plain URL and a share link without "include private" both fail; absent everywhere.
For unlisted and private images, confirm the image URL is signed and expires.
Report each check as pass or fail. If any fail, tell the user right away and roll back (docs/SETUP.md step 9).
