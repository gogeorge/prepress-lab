# Prepress Studio

Make a print-ready food label from a product: pick it, choose a size, edit the text, fix what is marked, export the PDF. Runs in the browser and installs to the Home Screen on iPhone and iPad. Labels are drawn and checked with [`@crasi/prepress`](https://github.com/gogeorge/prepress).

There are two ways to work:

- **Labels**: one fixed template filled from product data, with food checks. Approval and shared labels come later.
- **Drawings**: a vector editor for any PDF, in the manner of Adobe Illustrator. Open a PDF or start blank, or turn a label into a drawing from Export.

> The checks catch common mistakes. They do not make a label legal: a qualified person must read every label before it is printed or sold. The export asks for that person's name.

## Run it

```sh
npm install
cp .env.example .env.local   # optional: connects 4caster
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm test` | Unit tests: fields, food checks, wording, template, PDF editing |
| `npm run test:e2e` | Labels and drawings in Chromium against a mock 4caster, and again in Safari's engine |
| `npm run build` | Type check and static build in `dist/` |

The Safari part needs `apt install webkit2gtk-driver xvfb poppler-utils` and is skipped without the driver. All browser tests need `pdftotext` (poppler-utils), and one needs `qpdf`.

## Put it online

It is a static site. On Vercel, import the repository and set two variables:

- `VITE_SUPABASE_URL`: 4caster's Supabase project URL
- `VITE_SUPABASE_PUBLISHABLE_KEY`: its **publishable** key (`sb_publishable_…`)

Never use the secret key: everything in this app reaches the browser. People sign in with their 4caster login and row-level security applies. The studio only sends `SELECT` on `products` and `product_translations`, with named columns, and never asks for prices. Without the variables, products are typed in by hand.

## Test on a real iPhone

Safari's engine is tested on Linux, which is close to an iPhone but not the same. Before relying on it, once per major iOS version:

1. Open the site in Safari, add it to the Home Screen, open it from there.
2. Make a label. Pinch and drag it: only the label should move, never the page.
3. Turn on airplane mode, close the app fully, open it again. The label should be there.
4. Tap a field near the bottom of **Text**: the keyboard must not cover it. Then export **For the printer**, tap **Share**, and send it to yourself.
5. Open the PDF on a computer. The trim box must be the exact label size, and the text must break in the same places as on a computer.
6. Open a PDF as a drawing. Tap something, nudge it, undo with two fingers. Draw a line and check that the magnifier follows your finger. Type in a text: the words must stay in view above the keyboard.
7. Print at 100% and measure. Scan the barcode.

If step 4 or 5 fails, exports have to move to a server. The app already allows that: `enableAutomation()` lets `@crasi/prepress/node` drive it.

## How it works

- **A label is a JSON document** (`src/model/types.ts`): size, language, inks, a copy of the product, the edits, and panels of blocks linked to product fields. The product is never overwritten: an edit sits on top of it, so every field can say where its value came from and when it last changed.
- **Changes in 4caster** are offered on the label ("Update the label") and never applied silently.
- **Food checks** (`src/rules/`) run as prepress rules next to the print checks. The allergen words and additive table come from choco-lab and automations.
- **Fixed wording** (`src/model/strings.ts`) for nutrition rows, dates, additive categories, sweeteners, aspartame and polyols is quoted from Regulation (EU) No 1169/2011 in English, Romanian, Bulgarian and Greek. Tests pin it. The 2011 text was used, so check later corrections. Storage, lot, origin and "may contain" have no prescribed wording; have a native speaker read them.
- **The date** can include the day, only the month or year ("best before end"), or be "use by". Each uses the regulation's own phrase.
- **Text is laid out 16 times larger** and scaled down (`src/label/LabelCanvas.tsx`), because some browsers round letter widths at label sizes and the PDF would show uneven spaces.
- **Labels stay on the device**, in IndexedDB. Settings has "Save all labels to a file"; "Save a copy of the label" in Export does one. "Add file" reads both, skips labels that are already there and never replaces one. A Home Screen app does not share labels with Safari.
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

- **Food checks do not run on drawings.** Export says so and asks for the name of the person who read the label.
- **Fonts in a PDF often hold only the letters that were used.** Others are set in Manrope and marked. Add the font file to match.
- **A paragraph that grows does not push what is below it.**
- **Guides, margins, the grid and the zero point stay in the app.** They are not in the exported PDF. Measurements drawn into the artwork are, until they are hidden.
- **Colours on screen are approximate**, and overprint is not shown.
- Illustrator's private copy of the artwork is left out of the export. Otherwise Illustrator could open that old copy instead of the edited page.
- **Effects change the shape for good.** They are not live as in Illustrator: undo takes them back, but there is no setting to change later. A shadow is a picture; choose it with its artwork to update it.
- **Text on a path comes back as single letters** when an exported PDF is opened again. The drawing in the app keeps it as text.
- Gradients are CMYK only: a spot colour in one becomes its CMYK values.
- Not there: mesh and freeform gradients, making patterns, symbols, perspective, strokes inside or outside the outline, converting RGB pictures.
- Drawings are not part of "Save all labels to a file". Export the PDF to keep a copy.
- Words in Chinese, Japanese or Korean fonts that use a named character map cannot be edited.

### `@crasi/prepress`

`vendor/` holds a build of the library's `claude/prepress-studio-app-0r3stk` branch, because 0.3.0 is not on npm yet. After it is published, run `npm install @crasi/prepress@0.3.0` and delete `vendor/`.

## Known limits

- Printed nutrition values have one decimal, and salt under 1 g has two, as on choco-lab's labels. The Commission's rounding guidance drops decimals from 10 g, so type whole numbers where you want to follow it.
- Percentages of ingredients named in the product name are checked by comparing words, so it can miss some and ask for others.
- One label carries one language.
- No PDF/X-4 yet: it needs the printer's ICC profile.
