---
name: fixing-bugs
description: Use when the user states that the gallery does something wrong, whether they call it a bug or only describe a symptom, such as an error, a wrong count, a missing item, or a page or link that misbehaves. Not for "why does it do this?" questions, which get an answer from the spec first, design or wording changes, new features, or reviewing a PR or diff for possible bugs.
---

# Fixing bugs

Work through these steps in order. Until the user says yes in step 4, change test files only.

## 1. Restate the bug with evidence
Reproduce it on a local copy (`npm run dev`, or a test). Then state what you did, what happened, what should happen, and which line of SPEC.md or ACCEPTANCE-visibility.md says so.
**Why:** a report describes a symptom, and a fix for a misread symptom leaves the bug in place.

- **It is intended behaviour:** say which rule it follows, suggest what the user can do instead, and stop. **Why:** "fixing" a visibility rule can expose hidden items.
- **You cannot reproduce it:** say what you tried, ask for the one detail that would help most, and stop. **Why:** without a reproduction you cannot tell whether a fix worked.

## 2. Write a failing test and show it failing
Write one test for the correct behaviour, run only that test, and show the failure. It must fail because of the bug, not because of a typo or setup error.
**Why:** a test that never failed does not prove the fix did anything.

- **An existing test already fails because of the bug:** use that one.
- **Otherwise:** put the test in `test/bugs.e2e.test.js`, using the helpers in `test/helpers.js`. **Why:** the leak gate fails if `test/visibility.e2e.test.js` holds a test that is not a numbered statement from ACCEPTANCE-visibility.md.
- **The bug shows a visibility rule is missing from that list:** propose the new statement in step 4. **Why:** the user approves that list.

## 3. State the root cause in one sentence
Name the file, the line, and why it produces this result.
**Why:** if it takes more than a sentence, you are probably still describing the symptom.

## 4. Propose the smallest fix and wait for a yes
Show the fix as a diff in your message, without applying it, and ask "Apply this fix?" It contains only the lines that remove the root cause. List anything else you noticed, such as a confusing name or untidy code, in one line below it.
**Why:** a small diff is quick to check and easy to undo, and renames or tidying hide the line that matters.

The yes must come after the user has seen this diff. "Just fix it" in the first message is a request to start. **Why:** nobody can approve a change they have not seen.

If the fix touches anything under "Ask first" in CLAUDE.md, name that item in the question. **Why:** the user should know a yes also covers that.

## 5. Apply the fix and run all tests
Apply exactly the approved diff. Show the new test passing, then run `npm test` and `npm run test:leaks`. If the fix changed pages, images, links or login, also run the `access-reviewer` subagent.
**Why:** a fix in one place can break another, and in this project that can expose hidden items.

If the diff has to change, go back to step 4. **Why:** the yes covered only the diff the user saw.

## 6. Report
- **Cause:** the sentence from step 3.
- **Fix:** what changed, and in which file.
- **Tests:** what you ran and the result.
- **Not tested:** what you did not check, such as the live site, other browsers, or Windows.

**Why:** the user decides whether to release based on this, so gaps must be visible.
