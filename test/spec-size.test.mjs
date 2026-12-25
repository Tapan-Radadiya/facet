import { record } from './recording.mjs';

// A large, varied component must still give a spec that fits in one prompt.
await record(async ({ page, panel, choose, check, wait, spec, shots }) => {
  const count = (s, part) => s.split(part).length - 1;
  const away = async () => { await page.mouse.move(800, 20); await wait(1500); };
  await page.mouse.move(800, 20);
  await choose('.row p');
  for (let i = 0; i < 4; i++) { await panel.evaluate(() => document.querySelector('[data-nav=up]').click()); await wait(); }
  check('whole app selected', (await panel.$eval('#name', (e) => e.textContent)) === 'div#app');
  await away();
  await panel.bringToFront();
  await panel.type('#note', 'Keep the row highlight, use our brand green');
  await page.bringToFront();
  for (const y of [95, 150, 200]) { await page.mouse.move(300, y); await wait(1200); }
  await away();
  const s = await spec();
  console.log(`     standard spec: ${s.length} characters, ${s.split('\n').length} lines`);
  check('spec fits its budget', s.length <= 24000 && s.length > 8000, s.length);
  check('note comes first', s.indexOf('Keep the row highlight') > 0 && s.indexOf('Keep the row highlight') < s.indexOf('## Structure'));
  check('hover change survives', s.includes('`rgb(255, 240, 200)`'), s.split('## Interactions')[1]?.slice(0, 1500));
  check('popover survives', s.includes('`div#pop` is added'));
  check('left-out elements are labelled', /\d+ elements left out/.test(s) && /more not shown/.test(s));
  check('keyframes written once', count(s, '@keyframes pulse') === 1, count(s, '@keyframes pulse'));
  check('no internal marks leak', !/[\u0001-\u0003]/.test(s));
  check('large component is flagged', await panel.$eval('#large', (e) => !e.hidden));
  for (const [level, max] of [['short', 8000], ['full', 80000]]) {
    await panel.select('#detail', level);
    const t = await spec();
    console.log(`     ${level} spec: ${t.length} characters`);
    check(`${level} spec fits its budget`, t.length <= max && t.includes('brand green') && t.includes('rgb(255, 240, 200)'), t.length);
  }
  if (shots) (await import('node:fs')).writeFileSync(`${shots}/huge.md`, s);
}, 'huge');
