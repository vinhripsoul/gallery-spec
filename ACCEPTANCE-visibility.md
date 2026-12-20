# Visibility acceptance list (approved 20 Dec 2026)

Plain-language rules for who can see what. Each numbered line is one end-to-end test in test/visibility.e2e.test.js, named with the statement word for word.
Edit any line directly, or tell me the number and the change.

**Words used**
- **Visitor**: anyone not logged in, with no share link.
- **Link holder**: visitor using a share link.
- **Owner**: you, logged in.
- **Hidden** (for a given viewer): the viewer is not allowed to see it.
- **Not found**: the same answer a made-up address gets. Same status, same title, same page. Nothing names the item.
- "Page" covers folder, character and outfit pages. "Item" covers those plus single images.

## A. Pages

1. A public page loads for any visitor at its plain address.
2. A public page is in the sitemap and has no `noindex`.
3. A public character shows on the homepage, in its folder, on its tag pages, in search and in RSS.
4. An unlisted page gives a visitor Not found at its plain address.
5. An unlisted page loads for a link holder whose link covers it.
6. An unlisted page opened through a share link has `noindex`.
7. An unlisted item never shows on the homepage, in the sitemap, RSS, search, tag pages, folder counts, next/prev, or anyone's relationship list.
8. A private page gives a visitor Not found.
9. A private page gives Not found to a link holder whose link does not have "include private".
10. A private page loads for a link holder whose link has "include private", with `noindex`.
11. The owner sees public, unlisted and private pages and images.
12. A new item with no visibility chosen is unlisted.
13. A public character inside a private folder acts exactly like a private character.
14. A public image on an unlisted character acts exactly like an unlisted image.
15. A private outfit or private image on a public character is hidden from visitors, and the rest of the character page still shows.
16. A share link on one character does not open any other character, even one in the same folder.
17. A share link on a folder covers everything inside it, including items added after the link was made. Private items inside show only if the link has "include private".
18. If a related character is hidden from the viewer, the whole relationship is gone: no name, no label, no placeholder.
19. A hidden item's name never appears in another page's title, OpenGraph preview, next/prev link or folder count.

## B. Image files (display copies and originals)

20. A public image's display copy loads from a plain, cacheable address.
21. An unlisted or private image loads only from a signed address. Its plain address gives Not found.
22. A signed image address is handed out only to a viewer allowed to see that image.
23. A signed image address stops working after it expires (proposed: 15 minutes).
24. Visitors and link holders get the display copy only, never the original, even for public images.
25. The original loads only for the owner, or for a link holder whose link has "download allowed". It comes back byte-for-byte identical to what was uploaded.
26. A share link with watermark on serves a watermarked copy. The stored original is unchanged afterwards.
27. Image addresses and download filenames use random ids, never the item's title or character name.

## C. Thumbnails

28. A thumbnail follows the same rules as its image: plain address if public, signed address if unlisted or private.
29. A hidden image's thumbnail never shows in any grid, folder cover, homepage tile or OpenGraph preview, even when the page around it is visible.
30. If a public character's cover image is hidden, visitors see a fallback cover, not the hidden one.

## D. When visibility changes after a link was shared

31. Public to unlisted: from the next request, the plain page address gives Not found, and the page leaves the homepage, sitemap, RSS, search, tag pages and folder counts. Existing share links that cover it keep working.
32. Public to unlisted: the old plain image and thumbnail addresses stop working from the next request. No cached copy is served.
33. Public or unlisted to private: share links without "include private" give Not found for it from the next request. Links with "include private" keep working.
34. Any change to stricter: a signed image or thumbnail address handed out before the change stops working from the next request, even if it has not expired yet.
35. Private or unlisted to public: the plain address works and the item joins the homepage, sitemap, RSS, search and tag pages.
36. Making a folder stricter makes everything inside it stricter at once, including through share links made on a character inside it.
37. Moving an item into a stricter folder makes it stricter at once.
38. A revoked share link gives Not found for every page and image it covered, from the next request. Signed addresses it handed out stop working too.
39. Resetting a share link kills the old address and the new one works with the same rules.
40. An expired share link acts like a revoked one.
41. A share link never makes anything indexable: every page opened through a link has `noindex` and never joins the sitemap.

## Choices I made that the spec does not settle

- **Not found for hidden items** (4, 8, 9): same answer as a made-up address, so nobody can tell a hidden item exists. Alternative: a "login required" page.
- **15-minute signed address life** (23). Spec only says short-lived.
- **Stricter change kills already-issued signed addresses at once** (34), not just at expiry. Means each image fetch re-checks visibility. Alternative: let them run out (up to 15 minutes of leak).
- **Folder links cover items added later** (17).
- **Originals never go to plain visitors, even for public images** (24). Taken from spec §2 copy deterrents.
