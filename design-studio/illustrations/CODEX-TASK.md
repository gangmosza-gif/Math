# CODEX TASK — finish the missing illustrations (strict rules)

This file overrides nothing in `AUTOMATION.md`; it makes it stricter. If anything is unclear, STOP and ask. Do not guess.

## 0. Current state (do not redo)
185 of 302 images are already in `design-studio/illustrations/inbox/`. Do NOT regenerate, overwrite, rename or delete them.

## 1. What to make — only these, in this order
| Step | Batch | Files |
|---|---|---|
| 1 | batch-31 | s3-social-bg-confetti, s3-social-bg-leaves, s3-social-bg-waves, s3-social-bg-food-flatlay, s3-social-bg-desk-flatlay |
| 2 | batch-25, 26, 27, 28 | every item of these batches in `prompts.json` (40 images, style S3) |
| 3 | batch-17 … batch-24 | every item of these batches in `prompts.json` (72 images) |

Before every image: if `inbox/<batch>/<file>` already exists → skip it.

### SET 2 — corporate / bank graphics (batch-33 … batch-54, 200 images, styles S3, S4 and S5)
Do Set 2 only when the owner says "Set 2". Order:
| Step | Batch | Notes |
|---|---|---|
| A | batch-33 | 4 style anchors (s4-anchor-*, s5-anchor-*). No reference image. **STOP after this batch** — the owner must approve the anchors before anything else. |
| B | batch-34 … 39 | S4 people (office, bank service, customers, teamwork, concepts, hands) |
| C | batch-40 … 44 | S4 nature (sky, landscapes, trees, animals, weather) |
| D | batch-45 … 47 | S4 shapes, decor, corporate backgrounds |
| E | batch-48 … 51 | S5 icons (money, banking, finance, life goals) |
| F | batch-52 | S4 festive |
| G | batch-53, 54 | piggy banks: batch-53 = S5 bank-style icons · batch-54 = S3 cute 3D (style reference: ONE S3 anchor from `inbox/batch-00/`, style only — no star/gift/trophy in the image) |

Set 2 style rules (they are already inside every prompt — check them on every image):
- S4: corporate flat, NO outlines, NO gradients, only the listed navy/blue/teal/grey/gold colours, adult proportions, minimal faces. Must look professional enough for a bank — never childish or cartoon-cute.
- S5: duotone icon, only navy/royal blue/light blue + a small gold accent, no outlines, no shadows.
- Never draw currency symbols, numbers, letters or logos (no ฿, $, %, no text on screens, signs, cards or documents — screens and papers stay blank).
- Style reference for S4/S5 = anchors in `inbox/batch-33/` (one anchor per request, never for scenes — same rule as section 2).

### SET 3 — vendors, markets, buildings, city corners, people in two styles (batch-55 … batch-65, 204 images, styles S6 and S7)
Do Set 3 only when the owner says "Set 3". 5 groups × 20 subjects, each drawn twice: S6 = detailed cartoon, S7 = minimal elegant.
| Step | Batch | Notes |
|---|---|---|
| A | batch-55 | 4 style anchors (s6-anchor-*, s7-anchor-*). No reference image. **STOP after this batch** for approval. |
| B | batch-56 … 60 | S6 detailed cartoon: vendors (20), markets (10 scenes + 10 stalls), buildings (20), city corners (20 scenes 3:2), people (20) |
| C | batch-61 … 65 | S7 minimal elegant: the same 100 subjects in the same order |

Set 3 style rules:
- S6: realistic adult proportions, real faces, detailed clothes; **every person must look like a different individual** (age, hair, outfit). Thin dark-brown outlines, one cel-shading tone.
- S7: very few shapes, lots of empty space, **faceless heads**, no outlines, no shading, only the 6 listed muted colours. Must look premium, not childish.
- No writing anywhere: signs, awnings, boxes and bags stay blank. The QR item is an abstract square pattern only.
- Style reference = anchors in `inbox/batch-55/` (one anchor per request, never for scenes).

## 2. How to make ONE image
1. Open `illustrations/batches/<batch>-*.md`, find the section whose `ไฟล์:` line equals the file name.
   Copy the text inside its ```text block **word for word** as the prompt. Do not shorten, translate or "improve" it.
2. One request = one image = one file. Never a grid, sheet, collage or several variations in one image.
3. Style reference: attach the anchors of the same style from `inbox/batch-00/` (`s1-anchor-*` / `s2-anchor-*` / `s3-anchor-*`).
   **Anchors are for STYLE ONLY (material, lighting, colours) — never copy their objects.**
   The S3 anchors show a trophy, a star and a gift; they must NOT appear in other images unless the Subject names them.
   - Attach **only ONE** anchor image per request, and pick one whose object is NOT similar to the new subject.
   - For `scene` items (full-bleed backgrounds, e.g. batch-31): attach **no anchor at all**. The style text in the prompt is enough.
   - Add this line at the very end of the prompt (the only allowed addition):
     `Use the reference image only for rendering style. Do NOT include any object from the reference image. Draw only the objects named in Subject.`
   - Retrying after a failure: also add `Problems to fix: <what was wrong>` at the end (e.g. `remove the trophy, star and gift box; keep all objects inside the 8% margin`).
4. Size: 1:1 → 1024×1024 · 3:2 → 1536×1024 · 2:3 → 1024×1536. PNG.
   `sticker` = transparent background (or plain #FFFFFF). `scene` = fills the canvas edge to edge.

## 3. Check EVERY image before saving (all must be YES, otherwise regenerate — max 3 tries)
- [ ] It shows **only** what the `Subject:` line says. **No extra objects** that the subject does not name
      (e.g. "dishes and fruits" → no trophy, star, gift box, balloon, people, etc.).
- [ ] The number of people/objects matches the subject (e.g. "two students" = exactly 2).
- [ ] No text, letters, numbers, logos or watermarks (only exception: the one digit in batch-27 number items).
- [ ] Nothing important is inside the outer 8% of the canvas; nothing is cut off at the edge.
- [ ] Empty area is where the prompt asks ("centre empty", "upper two thirds empty" …).
- [ ] Hands, faces and fingers are normal. Style matches the anchor (S1 flat / S2 line-wash / S3 glossy 3D).
- [ ] It does not look almost the same as another image already in the same batch.

If after 3 tries it still fails → do NOT save it in `inbox/`. Write it in the report as `FAILED` with the reason.

## 4. Save and push
- Save as `design-studio/illustrations/inbox/<batch>/<file>` — exact file name, `.png`.
- After each batch: `git add design-studio/illustrations/inbox/<batch>` → `git commit -m "illustration: <batch>"` → `git push`.
- Never deliver images only as a zip, a link, or files in your workspace. If push fails, stop and report the error.

## 5. Report after each batch (required)
Write a table in your reply:

| file | subject (from prompt) | what is actually in the image | checks 1–7 | result |
|---|---|---|---|---|

Then **STOP and wait for "OK"** before starting the next batch.

## 6. Never
- Edit, rename or delete any file outside `illustrations/inbox/<batch>/` (code, prompts, tests, `public/`, this file).
- Change prompt text, add new items, or pick a different file name.
- Put anything in `public/illustrations/`.
- Commit `_check/` folders.
