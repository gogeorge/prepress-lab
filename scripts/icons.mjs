// Renders public/icons/*.png from icon.svg. Run after changing the drawing: node scripts/icons.mjs
import { readFileSync } from "node:fs";
import { chromium } from "playwright";
const svg = readFileSync("public/icons/icon.svg", "utf8");
const square = svg.replace('rx="112"', "");
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
for (const [name, size, art] of [["icon-192", 192, svg], ["icon-512", 512, svg], ["icon-maskable-512", 512, square], ["apple-touch-icon", 180, square]]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:100vw;height:100vh}</style>${art}`);
  await page.screenshot({ path: `public/icons/${name}.png`, omitBackground: true });
  await page.close();
}
await browser.close();
