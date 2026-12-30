# Prepress Lab

Make a print-ready food label from a product: bring your list from Excel or pick one, choose a size, edit the text, fix what is marked, export the PDF. Runs in the browser and installs to the Home Screen on iPhone and iPad. Labels are drawn and checked with [`@crasi/prepress`](https://github.com/gogeorge/prepress).

There are two ways to work:

- **Labels**: one fixed template filled from product data, with food checks. Approval and shared labels come later.
- **Drawings**: a vector editor for any PDF, in the manner of Adobe Illustrator. Open a PDF or start blank, or turn a label into a drawing from Export. A drawing can be checked like a label once you have said which text is what.

Three things it does that a drawing program does not, because it knows what is on the pack:

- **Make a range**: one label becomes the same label for every product and language you choose, each laid out and checked, with all proofs in one zip.
- **The product's text in one tap**: where a drawing says something else than 4caster, the product's words, net quantity or barcode are put into the artwork, in the style that is there.
- **Compare with another file**: a printer's proof or an older version over the drawing, with every difference marked and the changed words next to each other.

> The checks catch common mistakes. They do not make a label or a pack legal: a qualified person must read every one before it is printed or sold. The export asks for that person's name.

## Run it

```sh
npm install
cp .env.example .env.local   # optional: connects 4caster
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm test` | Unit tests: fields, food checks, wording, template, PDF editing, packs, die lines, folding, hand-off |
| `npm run test:e2e` | Labels and drawings in Chromium against a mock 4caster, and again in Safari's engine |
| `npm run build` | Type check and static build in `dist/` |

The Safari part needs `apt install webkit2gtk-driver xvfb poppler-utils` and is skipped without the driver. All browser tests need `pdftotext` (poppler-utils), and one needs `qpdf`. Set `CHROMIUM_PATH` to use a browser that is already installed; otherwise run `npx playwright install chromium` once.

## The homepage

`/welcome/` shows what the studio does, with parts to play with: a label with five mistakes, a carton that folds as you scroll, a range, a proof to lay over a label, a shape to pull. It is a page of its own (`welcome/index.html`, `src/welcome/`), without React. The studio stays at `/`, so apps already on a Home Screen are not affected, and the homepage is left out of what the service worker stores. It holds still for people who ask their device for less motion; the button at the top changes that. The fixed wording on its labels comes from `src/model/strings.ts`; "Crumb Club" is made up.

## Put it online

It is a static site. On Vercel, import the repository and set two variables:

- `VITE_SUPABASE_URL`: 4caster's Supabase project URL
- `VITE_SUPABASE_PUBLISHABLE_KEY`: its **publishable** key (`sb_publishable_…`)

Never use the secret key: everything in this app reaches the browser. People sign in with their 4caster login and row-level security applies. The studio only sends `SELECT` on `products` and `product_translations`, with named columns, and never asks for prices. Without the variables, which is how the public copy runs, products come from the person's own Excel or CSV file, or are typed in by hand, and nothing on the screens mentions 4caster.

## Test on a real iPhone

Safari's engine is tested on Linux, which is close to an iPhone but not the same. Before relying on it, once per major iOS version:

1. Open the site in Safari, add it to the Home Screen, open it from there.
2. Make a label. Pinch and drag it: only the label should move, never the page.
3. Turn on airplane mode, close the app fully, open it again. The label should be there.
4. Tap a field near the bottom of **Text**: the keyboard must not cover it. Then export **For the printer**, tap **Share**, and send it to yourself.
5. Open the PDF on a computer. The trim box must be the exact label size, and the text must break in the same places as on a computer.
6. Open a PDF as a drawing. Tap something, nudge it, undo with two fingers. Draw a line and check that the magnifier follows your finger. Type in a text: the words must stay in view above the keyboard.
7. Print at 100% and measure. Scan the barcode.
8. Make a **New pack**, open **See it folded** and turn it with a finger: it should follow without stutter.

If step 4 or 5 fails, exports have to move to a server. The app already allows that: `enableAutomation()` lets `@crasi/prepress/node` drive it.

## How it works

- **A label is a JSON document** (`src/model/types.ts`): size, language, inks, a copy of the product, the edits, and panels of blocks linked to product fields. The product is never overwritten: an edit sits on top of it, so every field can say where its value came from and when it last changed.
- **Products from a file** (`src/model/productFile.ts`, `src/data/productFiles.ts`): one row for each product, with headings in English, Romanian, Bulgarian or Greek. What a cell says is either understood or listed as something to look at, never dropped quietly: unknown allergens, amounts that can be read in two ways, and one barcode on two products. Reading a newer file marks the labels whose product changed. The list stays on the device.
- **Changes in 4caster** are offered on the label ("Update the label") and never applied silently.
- **Food checks** (`src/rules/`) run as prepress rules next to the print checks. The allergen words and additive table come from choco-lab and automations.
- **Make a range** (`src/model/range.ts`, `src/screens/MakeRange.tsx`) is on each label at Home. Size, inks, company and kind of date come from the label; texts, amounts and barcode from each product. What was typed on the label stays with its own product, except the company, which all get. Left out, and listed: labels that are there already, and languages the product has no ingredients in. Only proofs are made at once, because a print file needs a person's name for each.
- **Fixed wording** (`src/model/strings.ts`) for nutrition rows, dates, additive categories, sweeteners, aspartame and polyols is quoted from Regulation (EU) No 1169/2011 in English, Romanian, Bulgarian and Greek. Tests pin it. The 2011 text was used, so check later corrections. Storage, lot, origin and "may contain" have no prescribed wording; have a native speaker read them.
- **The date** can include the day, only the month or year ("best before end"), or be "use by". Each uses the regulation's own phrase.
- **Text is laid out 16 times larger** and scaled down (`src/label/LabelCanvas.tsx`), because some browsers round letter widths at label sizes and the PDF would show uneven spaces.
- **Labels stay on the device**, in IndexedDB. Settings has "Save all labels and drawings to a file"; "Save a copy of the label" in Export does one label. "Add file" reads both, also files from before drawings were included, skips what is already there and never replaces anything. A Home Screen app does not share labels with Safari.
- **The look** is Backstage's: its colours are at the top of `src/styles.css`, the sidebar and the folder-tab frame in `src/ui/Shell.tsx`. The bright yellow is only ever a background, never text. The table under the artwork stays a neutral grey, so it does not change how colours look. There is one light look and no dark one.
- **Offline** is handled by `src/sw.js`. A new version is offered on the Labels screen and never loads by itself.

## Drawings

The editor (`src/draw/`) takes a PDF apart into objects and writes them back, so what was not touched stays as it was: fonts, CMYK numbers, spot colours, images, layers, transparency. The picture on screen is painted by pdf.js from the same file that is exported.

| Part | What is in it |
| --- | --- |
| `engine.ts`, `lexer.ts` | Reads page content into objects and writes it again, with fonts, spot colours and images |
| `model.ts`, `edits.ts` | The objects and everything that is done to them: moving, grouping, aligning, points, masks, print checks |
| `text.ts`, `fonts.ts` | Editing words in the fonts of the file, and breaking lines again |
| `curves.ts`, `shapes.ts` | The maths of outlines: fitting curves, ready-made shapes, round corners, warps, blends |
| `paper.ts`, `offset.ts` | Combining, cutting and rubbing out, and reading SVG, with paper.js; offsets, outlined strokes and the brush, with Clipper |
| `glyphs.ts`, `raster.ts`, `trace.ts` | Text into outlines; soft shadows and PNG files; pictures into shapes |
| `actions.ts`, `More.tsx`, `ToolBar.tsx` | What the panels and tool settings do |
| `units.ts`, `measure.ts`, `layout.ts` | Units and sums in fields; tape and protractor; margins, guides, snapping, lining up |
| `TouchBar.tsx`, `src/ui/useSheet.ts` | What stands in for a keyboard on a phone, and the panel that is dragged |
| `DrawCanvas.tsx`, `src/screens/Draw.tsx` | Tools, touch, snapping, history, saving |

### Food checks on a drawing

A PDF does not say what its words mean. **Checks → Set up food checks** suggests what each text is, from its heading or pattern; nothing counts until someone says yes. Anything can also be marked by hand, under Properties, "On the pack". A label that is turned into a drawing brings its marks, product, company and kind of date with it. Marks stay with a text when it is moved, edited or broken into other lines, and are only kept in the app, not in the exported PDF.

The rules are the ones labels use, run once for each language on the pack. On top of them:

| Check | Level |
| --- | --- |
| Languages disagree on percentages, E-numbers, allergens, net quantity or nutrition | Error |
| The artwork says something else than the product in 4caster | Warning |
| An allergen looks like the words around it. Weight, font, capitals, an underline or a colour behind it count; another text colour alone is a warning | Error |
| Something the packing line adds has no empty space, or there is print in it | Error |
| Registration colour inside the cut | Error |
| One ink under several names; more inks than the printer allows | Warning |
| The barcode does not scan, or differs from its digits or the product | Error |
| The barcode number is also on another label or drawing on this device, and not for the same product | Warning |

- **Where the artwork differs from the product, one tap puts it right** (`src/check/fill.ts`): name, subtitle, ingredients, storage, net quantity and barcode, not the nutrition table. The heading, the traces and what stands behind them are left alone, allergens stand out the way they already did, and undo takes it back. It is not offered where it could spoil something: text that is a picture, shapes or locked, a statement right behind the ingredients that might be overwritten, bars that lie on their side, or digits under a barcode that are shapes nobody marked.
- **What could not be checked is listed too**, under "Not checked", and again in Export with what was: pictures, letters turned into shapes, texts nobody marked, fonts without a letter to measure. For shapes and pictures, type what they say.
- **Each number says where it comes from**: the regulation, a standard, the printer or our default.
- **One barcode, two products** is also checked on labels. Whether it is the same product goes by the one chosen from 4caster, or by its name when typed, so a copy whose words were changed still counts as the same. It is a warning, because the studio cannot tell which of the two is wrong. A drawing is compared by the numbers found when it was last open; those with none are counted under "Not checked".
- **A drawing with errors cannot be exported for the printer.** A proof or a picture still can.
- **Several pages** are taken as sides of one pack: what is not on this page may be on another, and the checks say so.

| Part (`src/check/`) | What is in it |
| --- | --- |
| `fromDrawing.ts` | Turns a page into a prepress document and one label for each language, runs the rules and words the results |
| `run.ts` | Runs all checks, with the parts that need a browser: measuring letters and scanning the barcode |
| `read.ts`, `words.ts`, `parse.ts` | Reading order; headings and nutrients in four languages; amounts, percentages and tables |
| `suggest.ts`, `fromLabel.ts`, `TagFields.tsx`, `FoodPanel.tsx` | The three ways to mark a text: suggestions, from a label, by hand |
| `emphasis.ts`, `compare.ts`, `inks.ts`, `space.ts`, `barcode.ts`, `codes.ts`, `src/rules/sharedCode.ts` | The checks in the table above |
| `fill.ts` | Puts the product's text, net quantity or barcode into the artwork |
| `measure.ts`, `decode.ts` | Heights of letters from their outlines; reading a barcode with ZXing, loaded only when there is one |
| `place.ts` | The one place where points from the bottom left become millimetres from the top left |

### Compare with another file

**Checks → Compare with another file** takes a PDF or another drawing on the device. Both are drawn at the same size and compared dot by dot; the words come from the files (`src/compare/`). Each difference is shown side by side, with the words that changed marked. Words that only moved along because something before them changed are listed apart. Finished size, inks and the number in the barcode are compared too. A file of another size, such as a proof with marks around it, is laid over the drawing by its middle.

### Packs

A page can hold the shape of a pack: its cut and fold lines, and named panels (`PageModel.pack`). There are two ways to get one, both under **Page → Shape of the pack**:

- **The printer's die line**, from a PDF or SVG, another page of the file, or lines already on the page. The studio groups lines that were drawn the same way and offers what each may be; a guess is called one. After that each closed area gets a name. It remembers per supplier which line was what. ARD files are not read.
- **From sizes**: tuck-end carton, glued sleeve, wrap label, shipping case, flow wrap. **New pack** on the front page does this from a product and puts its texts on the panels. These are rules of thumb with nothing added for the board unless you type it. They are marked "Not for production until the printer confirms it", on screen and in the PDF.

| Check, once there is a pack | Level |
| --- | --- |
| Required text or a barcode crosses a fold, a cut or the edge of a panel, or is on a panel nobody sees | Error |
| Ink where glue has to hold (at the edge of it: warning) | Error |
| Name and net quantity on sides that are not seen together | Error |
| Text on its head or mirrored; background that stops at the cut, also around flaps | Warning |
| The die line would print | Error |

**See it folded** shows the pack in 3D with the artwork on it. It is a check for panels that are upside down or on the wrong side, not a picture for customers. A printer's die only folds when every panel has a name and hangs on one other; pouches with folded corners do not.

**Printer** (under Page) holds what a printer asks for: inks, most ink, thinnest line, smallest text, bleed, resolution, names of the die line's inks. Each value has a source and a date. What is not filled in falls back to our own numbers, which are called that everywhere.

**Hand-off file** (in Export) is a .zip with the PDF to print, a proof as a picture at its real size, and a list: size, inks, die line, warnings accepted and by whom, what could not be checked, and every number with its source.

The die line is drawn in spot inks of its own that overprint. It is also on PDF layers that say what each line does (`GTS_ProcStepsType`), for machines that look there. This follows the names used for processing steps, but has not been tested against ISO 19593-1 and does not claim to conform.

| Part (`src/pack/`) | What is in it |
| --- | --- |
| `model.ts`, `panels.ts`, `die.ts` | The pack; finding closed areas between lines; naming lines and drawing the die line |
| `checks.ts` | Folds, glue, hidden panels, direction, the real cut |
| `structures/` | The five packs, as pure functions from sizes to a pack |
| `draft.ts`, `StructureForm.tsx`, `src/screens/NewPack.tsx` | From a product and sizes to a first drawing |
| `fold.ts`, `render.ts`, `FoldedView.tsx` | Which panel hangs on which; a small WebGL renderer, loaded when the preview opens |
| `src/model/printer.ts`, `src/export/handoff.ts` | What the printer asks for; the zip, the proof and the list |

### Everything else

What it does: select, move, scale, turn and mirror; edit points; pen, shapes, lines and text; fills, strokes, opacity, blending and overprint; CMYK and spot colours; unite, subtract, intersect and exclude; masks, groups, order, lock and hide; align, distribute and snap; place JPEG, PNG, SVG and PDF; add fonts; pages and page size; print checks.

Tools and panels that Illustrator users will look for:

- **Tools that share a button** show a small corner. The others on it, and the settings, are in the bar over the drawing.
- **Shapes**: rounded rectangle, polygon, star and spiral. Drag, or tap for one of 20 mm.
- **Pencil** (N), **brush** (B, with pen pressure), **eraser** (E), **scissors** (C), **knife** (K, Shift for a straight cut) and **shape builder** (J, Alt to remove).
- **Eyedropper** (I; Alt gives the look the other way) and **gradient** (U). Linear and radial gradients with any number of CMYK stops, also on text, and gradients that came with the file.
- **Path**: offset, outline stroke, make one path, divide, separate, reverse, join, arrowheads, text into outlines, text on a path.
- **Effects**: round corners (all, or the one point chosen), simplify, smooth, shear, eleven warps, zigzag, roughen, pucker. **Repeat**: grid, circle, mirror, steps, blend. Both show the result first; Apply keeps it.
- **Drop shadow** in black ink, **Trace** for pictures, **Recolour** everything that is chosen or turn it into black ink only.
- Find and replace, capitals, choosing everything with the same fill, stroke, font or size, outlines only (O), the last copy again (Ctrl or Cmd D), copy and paste between drawings, export as PNG.

Measuring and placing:

- **Units**: mm, cm, inches, points or picas. Any length field also takes other units and sums: `1/2 in`, `30 mm + 2`, `120/3`, `50%`.
- **Rulers** (Shift R): drag a guide out of one, drag it back to delete it. Drag the corner to move the zero point, tap it for the settings.
- **Margins, columns and rows**, a grid (`'`), and guides (`;`) with exact positions. Things snap to them; Alt lets go. **Checks** lists what reaches into the margins.
- **Measure** (D) and **Protractor** (G): the ends stick to corners, edges and guides. Type a length or angle to change what is chosen, scale the whole page to a known length, or draw the measurement into the artwork.
- **Lining up**: with the label, the margins, each other or the one chosen last; as one or one by one; by the box or by what is visible; exact spaces; distances to each edge. Hold Alt and point at something to see the space to it.

On a phone or tablet:

- **The tools are at the bottom**, by your thumb. On a phone on its side, and on a tablet, they are beside the drawing.
- **Tap something and a bar appears** with its colour, Nudge, Duplicate, Delete, Group, Copy, Paste and order. Where the panel is beside the drawing, these are in the panel.
- **Fingers**: pinch to zoom, drag to look around, tap twice for a closer look or the whole page. Tap with two fingers to undo, with three to redo.
- **A magnifier** shows what is under your finger while you place points, shapes, guides and measurements.
- **Nudge** has the arrow keys; hold one to go on. **Straight** or **Equal sides** does what Shift does.
- **Drag the panel** by its top edge: low, half, tall, or shut. While you type, the drawing shows the words you are changing.

Worth knowing:

- **Fonts in a PDF often hold only the letters that were used.** Others are set in Manrope and marked. Add the font file to match.
- **A paragraph that grows does not push what is below it.**
- **Guides, margins, the grid and the zero point stay in the app.** They are not in the exported PDF. Measurements drawn into the artwork are, until they are hidden.
- **Colours on screen are approximate**, and overprint is not shown.
- Illustrator's private copy of the artwork is left out of the export. Otherwise Illustrator could open that old copy instead of the edited page.
- **Effects change the shape for good.** They are not live as in Illustrator: undo takes them back, but there is no setting to change later. A shadow is a picture; choose it with its artwork to update it.
- **Text on a path comes back as single letters** when an exported PDF is opened again. The drawing in the app keeps it as text.
- Gradients are CMYK only: a spot colour in one becomes its CMYK values.
- Not there: mesh and freeform gradients, making patterns, symbols, perspective, strokes inside or outside the outline, converting RGB pictures.
- Words in Chinese, Japanese or Korean fonts that use a named character map cannot be edited.

### `@crasi/prepress`

Comes from npm, at exactly `0.3.0`. A new version can add checks, and with them new errors, so run all the tests after changing it.

## Known limits

- Printed nutrition values have one decimal, and salt under 1 g has two, as on choco-lab's labels. The Commission's rounding guidance drops decimals from 10 g, so type whole numbers where you want to follow it.
- Percentages of ingredients named in the product name are checked by comparing words, so it can miss some and ask for others.
- One label carries one language. A drawing can carry all four.
- In a drawing, one line of text can only be one thing. If the ingredients and the storage text share a line, split them first.
- A drawing only knows where a pack folds once it has a die line with named panels. Without one, and unless each page is one side, look yourself whether the name and the net quantity are seen together.
- Whether a space for the packing line is large enough is not checked, only that it is empty and, for a net quantity from the product, high enough for its figures.
- Comparing two files can miss a difference too fine for about 10 dots to the mm, and only looks inside the cut. A proof at another scale, or not in the middle of its sheet, shows up as different everywhere.
- Text put in from the product can need more or fewer lines than there were. Nothing below it moves, so look at the space.
- Barcode contrast is estimated, and scanning one on screen is not the same as scanning the printed pack.
- No PDF/X-4 yet: it needs the printer's ICC profile.
