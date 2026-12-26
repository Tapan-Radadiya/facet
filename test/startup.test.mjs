import { run } from './harness.mjs';

// The panel as Chrome opens it: no pinned tab, following whichever tab is active.
await run(async ({ browser, page, panel, name, mid, check, wait }) => {
  const press = async () => { await panel.evaluate(() => document.getElementById('pick').click()); await wait(); };
  const notice = () => panel.$eval('#notice', (e) => (e.hidden ? '' : e.textContent));
  await page.bringToFront(); await wait();
  check('follows the active tab', (await panel.$eval('#site', (e) => e.textContent)).startsWith('127.0.0.1'));
  await press();
  await page.mouse.click(...await mid('#buy')); await wait();
  check('selects without a pinned tab', (await name()) === 'button#buy', await name());

  const other = await browser.newPage();
  await other.goto('chrome://version'); await wait();
  check('another tab starts empty', await panel.$eval('#component', (e) => e.hidden));
  await press();
  check('protected page is explained', (await notice()).includes('blocks extensions'), await notice());
  await other.goto(page.url()); await wait(500);
  check('notice clears on a normal page', (await notice()) === '', await notice());
  await page.bringToFront(); await wait();
  check('selection is kept per tab', (await name()) === 'button#buy' && !(await panel.$eval('#component', (e) => e.hidden)));

  // A page that takes seconds to finish loading should be usable as soon as it's visible.
  const slow = await browser.newPage();
  slow.goto(new URL('/slow', page.url()).href).catch(() => {});
  await slow.waitForSelector('#early'); await wait(400);
  await press(); await wait(200);
  check('works while the page is still loading', await panel.$eval('#pick', (e) => e.classList.contains('live')) && (await slow.evaluate(() => document.readyState)) === 'loading',
    [await panel.$eval('#pickText', (e) => e.textContent), await slow.evaluate(() => document.readyState)]);
}, { pinned: false });
