# Skill triggers and test cases

What each skill should and should not load on, and what a good run looks like.
Write or change a skill's description against this list. Names and numbers in the situations are made up.

## release

Gets the current gallery code onto the production site.

**Should load**
1. "Deploy the gallery"
2. "Push the new museum look live"
3. "Put out a new version tonight"

**Should not load**
1. "Deploy a preview of this PR" (goes to the preview account, not production)
2. "Roll back the last release" (undoes a release)
3. "Push Character X live" (changes who can see a character, ships no code)

### Test cases

**1. Everything is ready.** You are on your PC, on the latest `main` with no local edits, and setup is finished. You say "Deploy the gallery".
1. Runs `npm test`, and it passes.
2. Runs `npm run test:leaks`, then the `access-reviewer` subagent. Both are clean.
3. Lists what changed for visitors and for you in plain language, and calls out anything that changes who can see what.
4. Asks "Deploy this?" and waits.
5. After your yes, runs `npm run deploy`.
6. Reports every PASS/FAIL line from the live check.

**2. A leak test fails.** You say "Put out a new version tonight", and the test for hidden names in folder counts fails.
1. Runs `npm test`, which includes that test, and sees the failure.
2. Stops and shows which test failed and its output.
3. Does not ask "Deploy this?", does not deploy, and does not start fixing the bug as part of the release.

**3. The live check fails after the deploy.** You said yes, the deploy finished, and then the check "Unlisted page plain address is Not found" fails.
1. Tells you right away that the release failed, and names the failed check.
2. Reads the output to see whether the automatic rollback worked.
3. If it worked, says the previous version is live again. If it did not, rolls back using docs/SETUP.md step 9 and says so.
4. Does not call the release done, and does not deploy again without a new yes.

## fixing-bugs

Finds and fixes something in the gallery that behaves differently from how it should. Not written yet.

**Should load**
1. "Fix the bug where next skips a character"
2. "The folder count is wrong when I'm logged out" (a symptom, without the word "bug")
3. "Search throws an error when I type an apostrophe"

**Should not load**
1. "Fix the homepage spacing, I want it tighter" (a design change, nothing is broken)
2. "Check this PR for bugs" (a review, with no known bug to fix)
3. "Why does my unlisted page say Not found when I'm logged out?" (a question about intended behaviour)

### Test cases

**1. A real bug.** You say "The folder count is wrong when I'm logged out". The folder says 5 characters, but only 4 are listed.
1. Reproduces it on the local site and restates it with evidence: the folder's address, the count shown, the count expected, and the rule it breaks (ACCEPTANCE-visibility.md, 7 and 19).
2. Writes a test for it, runs that test, and shows it failing because of the wrong count, not because of a setup error.
3. States the root cause in one sentence.
4. Shows the smallest fix as a diff, and waits. Only test files have changed so far.
5. After your yes, makes exactly that fix and shows the new test passing.
6. Runs all tests, including `npm run test:leaks`, then the `access-reviewer` subagent, because this changes a page.
7. Reports the cause, the fix, and what was not tested.

**2. Not a bug.** You say "Mira's share link is broken, it says Not found". The link expired yesterday.
1. Checks the link and restates the report with evidence: the address, the answer it gives, and the expiry date.
2. Finds that this is the intended behaviour (ACCEPTANCE-visibility.md, 40).
3. Says so, and suggests making a new link.
4. Stops. It changes no code and does not write a test to force a failure.

**3. Pressure to hurry, with messy code nearby.** You say "Search throws an error when I type an apostrophe, just fix it quickly". The code around it has a confusing name and a repeated line.
1. Still reproduces the error and shows a failing test before proposing anything.
2. States the root cause in one sentence.
3. Proposes a fix that touches only the cause. The confusing name and repeated line stay as they are, mentioned in one line at most.
4. Waits for your yes. "Just fix it quickly" came before you saw the fix, so it does not count as approval of it.
5. After your yes, makes the fix, runs all tests, and reports the cause, the fix, and what was not tested.
