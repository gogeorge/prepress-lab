# Prepress Studio

Make a print-ready food label from a product: pick it, choose a size, edit the text, fix what is marked, export the PDF. Runs in the browser and installs to the Home Screen on iPhone and iPad. Labels are drawn and checked with [`@crasi/prepress`](https://github.com/gogeorge/prepress).

This is stage 1, "Fill and check". There is one fixed template. Moving blocks around, images, approval and shared labels come later.

> The checks catch common mistakes. They do not make a label legal: a qualified person must read every label before it is printed or sold. The export asks for that person's name.

## Run it

```sh
npm install
cp .env.example .env.local   # optional: connects 4caster
npm run dev
```

| Command | What it does |
| --- | --- |
| `npm test` | Unit tests: fields, food checks, wording, template |
| `npm run test:e2e` | The whole flow in Chromium against a mock 4caster, and the same labels exported by Safari's engine |
| `npm run build` | Type check and static build in `dist/` |

The Safari part needs `apt install webkit2gtk-driver xvfb poppler-utils` and is skipped without the driver. All browser tests need `pdftotext` (poppler-utils).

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
6. Print at 100% and measure. Scan the barcode.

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

### `@crasi/prepress`

`vendor/` holds a build of the library's `claude/prepress-studio-app-0r3stk` branch, because 0.3.0 is not on npm yet. After it is published, run `npm install @crasi/prepress@0.3.0` and delete `vendor/`.

## Known limits

- Printed nutrition values have one decimal, and salt under 1 g has two, as on choco-lab's labels. The Commission's rounding guidance drops decimals from 10 g, so type whole numbers where you want to follow it.
- Percentages of ingredients named in the product name are checked by comparing words, so it can miss some and ask for others.
- One label carries one language.
- No PDF/X-4 yet: it needs the printer's ICC profile.
