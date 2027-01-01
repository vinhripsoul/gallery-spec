# SPEC: Personal Character Gallery

Personal site for hosting character art, similar in purpose to Toyhouse. One owner uploads. Visitors only view. No code written yet.

## 1. Users

- **Owner (you):** the only account. Logs in, uploads, edits, designs, shares.
- **Visitors:** no accounts. See only what visibility rules and share links allow.
- **Future multi-user:** not built now, but every record (folder, character, outfit, image, share link, theme) has an `owner_id`. Adding signup later means adding accounts and permission checks, not changing the data model. URLs are shaped so `/u/<username>/...` can be added later.

## 2. Content model

```
Folder (nested, any depth)
 └─ Folder / Character
      ├─ Info fields
      ├─ Bio (rich text)
      ├─ Tags
      ├─ Relationships → other Characters
      ├─ Gallery (art images)
      ├─ Designs / refs (separate image set)
      └─ Outfit tabs
           ├─ Gallery
           ├─ Ref sheet
           ├─ Short note
           └─ (expanded mode) own bio + own info fields
```

### Character page holds
- Name
- Gallery of images, stored at **original resolution**, never recompressed
- Profile/bio, rich text
- Info fields: a default set of **Pronouns, Age, Species, Gender, Height, Birthday**, plus any custom `label: value` pairs per character. Blank default fields are hidden automatically.
- Art credits per image: artist name + link
- Tags. Visitors can browse and click them; a tag page lists only items that viewer may see.
- Relationships to other characters: target character + free-text label (e.g. "older sister", "rival")
- Designs/refs, kept separate from the art gallery
- **Outfit sub-tabs:** each outfit is its own gallery, shown as a tab, dropdown, or its own URL.
  - Default: gallery + ref sheet + short note
  - "Expand" toggle turns it into a full mini-page with its own bio and info fields

### Images
- The original file is kept byte-for-byte. Downloading it gives back exactly what was uploaded.
- Thumbnails and display-size copies are generated for grids and pages. The original loads on click or zoom.
- Watermarked copies are generated on demand when a share link needs them (see §3.4). The original is never changed.
- **Watermark v1:** semi-transparent text (site name or a custom line), tiled across the image so it can't be cropped out. Style can change later.
- **Copy deterrents** (on by default for visitors, off for the owner and for links that allow downloads): serve only the display-size copy, never the original; block right-click and drag on images; use short-lived image URLs (§3.3). Note: no website can fully stop copying, because screenshots always work. These steps make copying annoying and keep the full-res original safe.

### Homepage
- Grid of public characters. Unlisted and private characters never appear there.

### Folders
- Nested to any depth. Folders hold folders and characters.
- Folder pages and the homepage use the same theme system as character pages.

## 3. Visibility

### 3.1 Levels
| Level | Who sees | Search engines |
|---|---|---|
| Public | Anyone | Indexed, in sitemap |
| Unlisted (**default for new items**) | Anyone holding a share link | `noindex`, left out of sitemap and every listing |
| Private | Owner logged in, plus share links that explicitly include private items (§3.4) | Never |

Visibility can be set on: folder, character, outfit tab, single image.

### 3.2 Most restrictive wins
Effective visibility = the strictest setting on the item and every one of its ancestors.
- A public character inside a private folder is private.
- A public image on an unlisted character is unlisted.
- One WIP image or one outfit can be private on an otherwise visible character.

### 3.3 Direct image URLs
Image files follow their page's effective visibility. They are never served from a permanently public bucket URL.
- Public image: plain URL, cacheable.
- Unlisted/private image: short-lived signed URL, issued only to a viewer who is allowed to see it. A copied raw link expires.

### 3.4 Share links (Google-Drive-style)
Each folder or character has a **Share** panel. The owner can make any number of links, each with its own rules. Every option is optional:
- **Label**, e.g. "commission artist"
- **Watermark** on/off
- **Expiry date**
- **Include private items**, e.g. WIPs or a hidden outfit
- **Download allowed** (off by default). Can't be combined with watermark, because a download gives the clean original.
- **Password**
- **View count**

Every link can be revoked on its own. "Reset" makes a new URL and kills the old one. A share link never makes anything indexable.

A link on a folder covers everything inside it. Private items, including anything under a private ancestor, show only if the link has "include private" on.

### 3.5 Relationships
If the related character is not visible to the current viewer, the relationship is **hidden entirely**. No name and no placeholder.

### 3.6 Leak checks (must pass)
Nothing hidden may leak through: page titles, OpenGraph previews, sitemap, RSS, search results, tag pages, relationship lists, folder counts, "next/prev" navigation, or image filenames.

## 4. Customization

- **Site-wide theme:** colors, fonts, background, header. Every character, outfit, and folder can override it.
- **Drag-and-drop layout blocks:** gallery, bio, info fields, refs, outfits, relationships, text blocks. They can be reordered, shown, or hidden per page.
- **Custom CSS box:** site-wide and per page.
- **Later:** raw HTML blocks (Toyhouse-style), added as another block type. They can ship any time while the owner is the only user, because the owner only writes HTML for their own site. HTML must be sanitized (scripts and event handlers stripped) before any other user can write it.

## 5. Budget and hosting

- **Target:** $0 per month to start. Paying a few cents is fine once the free tier is exceeded. Storage grows as needed with no migration.
- **Suggested stack** (cheap, can grow): Cloudflare Pages/Workers for the site, Cloudflare R2 for images, and a small free-tier database (e.g. Cloudflare D1).
  - R2 free tier: 10 GB storage and free egress, which is about 2,000 images at 5 MB each. Above that it is about $0.015 per GB per month. Source: https://developers.cloudflare.com/r2/pricing/. Recheck before building.
- **Domain:** use a free subdomain for now. A custom domain (~$10–15/yr) can come later. Pick a neutral name that still fits if the site goes multi-user.

## 6. Do not want

- No ads
- No recompression of originals. Thumbnails for grids are fine.
- No comments, likes, follows, or other social features
- No AI-training scrapers: block known AI crawlers in `robots.txt` and at the edge
- No automatic watermark. Watermarking is only a per-share-link option.
- No download button for visitors unless a share link allows it

## 7. Backups

- **Trash:** deleted items stay in a trash for 30 days and can be restored.
- **Export:** one button downloads a zip of every original plus a data file with all pages, fields, and settings.
- **Second copy of originals:** every original is also copied to a separate backup bucket that nothing can delete from for a set period (bucket lock). A nightly sweep catches anything missed. Copies and thumbnails are not backed up, since they can be regenerated. Setup in `docs/SETUP.md` step 5.

## 8. Out of scope for v1

Multi-user signup, raw HTML blocks, logo watermark, custom domain.

## Open questions

None blocking v1. These are parked for later, by choice:
- **Raw HTML blocks:** add after the drag-and-drop editor exists (§4).
- **Logo watermark:** v1 ships the tiled text watermark only (§2).
