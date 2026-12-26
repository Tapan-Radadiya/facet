import { record } from './recording.mjs';

// Run on its own: other tests would distort the timing.
await record(async ({ page, panel, mid, choose, check, wait, off, has, parent }) => {
  await choose('#big'); await parent(); await off(1200);
  // Best of three: a single reading mostly shows how busy the computer is.
  const costs = [];
  for (let i = 0; i < 3; i++) {
    if (i) { for (let k = 0; k < 2; k++) { await panel.evaluate(() => document.getElementById('record').click()); await wait(150); } await wait(1000); }
    costs.push(await panel.evaluate(() => globalThis.__facetCost?.()));
  }
  const cost = Math.min(...costs);
  check('520 elements are read quickly', costs.every(Number.isFinite) && cost < 150, costs);
  console.log(`     large snapshot: ${cost}ms`);
  await page.mouse.move(...await mid('#big')); await wait(700);
  await has('large component hover', '`rgb(250, 250, 200)`', '×520');
});
