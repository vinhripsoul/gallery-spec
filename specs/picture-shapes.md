# Wall rows that fit their pictures

Status: **draft, waiting for the owner's yes.** Each numbered line becomes one test in test/picture-shapes.e2e.test.js, except P4.

## Why

Every row on a gallery wall keeps the height of a tall picture, so pages don't jump while art loads. A row with only wide pictures leaves that height empty above and below them. The page can't do better today, because the site does not know a picture's shape until the picture has loaded.

## What changes

The site notes each picture's width and height when it is uploaded, and the page uses them to make each row as tall as its tallest picture.

### Saving the shape

- **P1.** When a picture is uploaded, its width and height are saved. They are measured on the copy visitors see, so they match what is on the page.
- **P2.** The original is still stored byte-for-byte, and a file that can't be read as a picture is still refused with nothing saved.

### Using it on the page

- **P3.** On a character or outfit page, each picture with a saved shape tells the browser its shape before it loads, so the page does not jump.
- **P4.** A row of only wide pictures is as tall as its tallest picture, with no extra space above or below. Tall pictures keep the size they have today. (Checked by hand in a real browser. An automatic test would need a new dependency.)
- **P5.** A picture without a saved shape looks exactly as it does today.
- **P6.** Share links show the same shapes, including links with a watermark.

### What visitors can learn

- **P7.** A hidden picture's shape never reaches a visitor: not as text in the page, and not as a taller row or a gap.

## Database

One new table, `image_shapes`: picture id, `owner_id`, width, height. No existing table or row changes, and the version of the site before this one keeps working if a deploy is rolled back.

## Pictures uploaded before this

They have no saved shape, so P5 applies and their rows keep the empty space until they are uploaded again. Filling in their shapes is a separate step that needs its own yes.

## Not covered

Cover pictures in folders and listings, which are cropped to one shape on purpose. How pictures are ordered or how many sit in a row.
