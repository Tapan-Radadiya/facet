import { record } from './recording.mjs';

// Run on its own: other tests would distort the timing.
await record(async ({ page, panel, mid, choose, check, wait, off, has, parent }) => {
  await choose('#big'); await parent(); await off(1200);
  const cost = await panel.evaluate(() => globalThis.__facetCost?.());
  check('520 elements are read quickly', cost < 150, cost);
  console.log(`     large snapshot: ${cost}ms`);
  await page.mouse.move(...await mid('#big')); await wait(700);
  await has('large component hover', '`rgb(250, 250, 200)`', '×520');
});
