# Info fields and bio on a character

Status: **draft, 2 Jan 2027. Not approved yet.** Built ahead of approval as part of the overnight list, so it must not merge until the owner approves this file. Each numbered line is one test in test/character-profile.e2e.test.js. `(Q1)` marks a guess; the questions are at the end.

## Why

[SPEC §2](../SPEC.md#2-content-model) lists info fields and a bio first among the things a character has. Today a character page can only show a name, tags, pictures, outfits and relationships. There is nowhere to say who the character is.

## What changes

### What people see

- **C1.** A character page shows its filled-in info fields: Pronouns, Age, Species, Gender, Height and Birthday in that order, then the owner's own fields in the order they were typed.
- **C2.** A blank field is not shown at all, not even its name. A character with no info and no bio has no trace of either.
- **C3.** The bio shows paragraphs, line breaks, bold, italic, small headings, bullet lists and links. (Q1)
- **C4.** Anything else typed in a field or the bio shows as plain text. HTML never runs, and a link only works if it starts with `http://` or `https://`.

### Who can see it

- **C5.** Info and bio follow their character. If the page is Not found for someone, so are they. A share link that opens the page shows them.
- **C6.** Info and bio appear on the character's own page and nowhere else: not on the homepage, in folders, search, tag pages, the sitemap, RSS, link previews or outfit pages, nor on a related character's page. Searching for words in a bio finds nothing. (Q2)

### Editing

- **C7.** The owner sees "Edit info and bio" on a character page. Nobody else does, and a page opened through a share link never has it.
- **C8.** The edit page is Not found for everyone but the owner, whether opening it or sending its form, and nothing is saved. That includes every share link, and it is the same answer a made-up address gets.
- **C9.** Saving returns to the character page with the changes showing. Opening the form again shows everything as it was typed.
- **C10.** Clearing a box and saving removes what was there.
- **C11.** A form with a mistake saves nothing, says what to fix, and keeps everything typed. Mistakes are: an own field with a value but no name, or text over its limit (40 characters for a name, 200 for a value, 20,000 for the bio).
- **C12.** A form sent from another website, or one that arrives incomplete, changes nothing.

## How it is stored

One new table, `profiles`, with one row per character and an `owner_id`. Existing tables and rows are not touched, so the site's older code still works if a release is rolled back. A profile is read only after the visibility function has said yes to its character, and lists never read it.

## Out of scope

Outfits with their own bio and info, art credits, a formatting toolbar, hiding a single field, and editing names, tags or visibility from this page.

## Known limit

If your login ends while the edit page is open, Save answers Not found, as every owner page does, and the unsaved text may be lost.

## Questions for the owner

- **Q1. How do you format a bio?** Guess: you type simple marks, such as `**bold**`, and the edit page lists them. It needs no new library and no code running in the browser. The alternative is a toolbar like a word processor's, which is easier to use but needs a new dependency.
- **Q2. Should search look inside bios?** Guess: no, search stays names only. The alternative finds more, but each new place a bio is read is another place it could leak.
- **Q3. Where do they sit on the page?** Guess: info fields above the pictures because they are short, and the bio below the pictures so a long one never pushes the art down. The alternative is both at the top, as Toyhouse does.
