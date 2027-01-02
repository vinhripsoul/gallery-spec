# Private and unlisted labels for the owner

Status: **approved 2 Jan 2027.** Each numbered line is one test in test/owner-labels.e2e.test.js.

## Why

When you are logged in, private and unlisted things look exactly like public ones. You can't tell what visitors see without logging out.

## What changes

Only what you see while logged in. Nobody gains or loses access to anything.

- **B1.** On a private or unlisted page, a line under the name says which it is and who can see it: "Private: only you, and share links set to include private items" or "Unlisted: only you, and people with a share link".
- **B2.** If the page is hidden because of a folder or character above it, the line also says so: because "Sample cast" is private.
- **B3.** In a folder, each hidden item has "Private" or "Unlisted" under its name.
- **B4.** On a character page, an outfit or picture has a label only when it is stricter than the page around it.
- **B5.** Public things have no label.
- **B6.** A visitor or share-link viewer never sees a label, on any page, even for things their link lets them open.
- **B7.** Right-click works for you while you are logged in. It stays blocked for visitors, and on the Not found page, which must be the same for everyone. ([SPEC section 2](../SPEC.md): blocking is "off for the owner".)

A label is an icon and a word, never color alone. It always shows the real, strictest visibility, from the one visibility function.

## Not covered

Changing visibility from the page. Labels only show it.
