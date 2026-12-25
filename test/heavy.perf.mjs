import { record } from './recording.mjs';

// A heavy page (2,000 elements, 6,000 CSS rules) must not freeze noticeably. Runs on its own.
await record(async ({ page, panel, check, wait, name }) => {
  await page.mouse.move(800, 20);
  await page.evaluate(() => {
    window.blocks = [];
    new PerformanceObserver((l) => blocks.push(...l.getEntries().map((e) => e.duration))).observe({ type: 'longtask' });
  });
  const worst = async (fn) => { await page.evaluate(() => { blocks.length = 0; }); await fn(); return Math.round(Math.max(0, ...await page.evaluate(() => blocks))); };
  const row = () => page.mouse.move(677, 300);
  const pick = await worst(async () => { await panel.evaluate(() => document.getElementById('pick').click()); await wait(500); });
  await page.bringToFront(); await row(); await wait(300);
  await page.keyboard.press('ArrowUp'); await wait(100);
  const select = await worst(async () => { await page.keyboard.press('Enter'); await wait(1000); });
  const app = await worst(async () => { await panel.evaluate(() => [...document.querySelectorAll('#path button')].find((x) => x.textContent.includes('#app'))?.click()); await wait(1000); });
  check('whole app selected', (await name()) === 'div#app', await name());
  console.log(`     longest freeze: Select ${pick}ms, choosing ${select}ms, choosing the whole app ${app}ms`);
  check('no long freezes', pick < 150 && select < 250 && app < 250, [pick, select, app]);
}, 'heavy');
