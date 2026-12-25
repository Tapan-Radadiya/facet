import { run } from './harness.mjs';

await run(async ({ shots, page, panel, overlay, rect, near, mid, name, pick, choose, check, wait }) => {
  await choose('#icon');
  check('svg path resolves to its icon', (await name()) === 'svg#icon', await name());
  await choose('x-widget');
  await choose('deep');
  check('selects inside an open shadow root', (await name()) === 'button#deep', await name());
  check('selector crosses the shadow root', (await panel.$eval('#sections', (e) => e.textContent)).includes('#widget >> #deep'));

  await choose('#r1');
  await page.evaluate(() => { scroller.scrollTop = 25; }); await wait();
  check('outline follows inner scroll', near((await overlay()).select, await rect('#r1')));
  await page.setViewport({ width: 900, height: 700 }); await wait();
  check('outline follows resize', near((await overlay()).select, await rect('#r1')));
  await page.setViewport({ width: 1100, height: 760 });
  await choose('#tilted');
  check('outline follows transformed parent', near((await overlay()).select, await rect('#tilted')));

  await page.evaluate(() => d.showModal());
  await pick(); await page.mouse.move(...await mid('#dp')); await wait();
  if (shots) await page.screenshot({ path: `${shots}/dialog.png` });
  await page.mouse.click(...await mid('#dp')); await wait();
  check('selects inside a modal dialog', (await name()) === 'p#dp', await name());
  await page.evaluate(() => d.close());
});
