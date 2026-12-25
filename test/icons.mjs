// Regenerates icons/*.png. Usage: CHROME=/path/to/chrome node test/icons.mjs
import puppeteer from 'puppeteer-core';
const b = await puppeteer.launch({ executablePath: process.env.CHROME, headless: true, args: process.env.NO_SANDBOX ? ['--no-sandbox'] : [] });
const p = await b.newPage();
for (const s of [16, 48, 128]) {
  await p.setViewport({ width: s, height: s });
  await p.setContent(`<style>body{margin:0}</style><svg width="${s}" height="${s}" viewBox="0 0 16 16" style="display:block"><rect width="16" height="16" rx="3.5" fill="#0b8071"/><path d="M3 6V3h3M10 3h3v3M13 10v3h-3M6 13H3v-3" fill="none" stroke="#fff" stroke-width="1.4"/><rect x="6" y="6" width="4" height="4" rx=".8" fill="#fff"/></svg>`);
  await p.screenshot({ path: new URL(`../icons/${s}.png`, import.meta.url).pathname, omitBackground: true });
}
await b.close();
