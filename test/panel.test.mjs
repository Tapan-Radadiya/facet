import { run } from './harness.mjs';

await run(async ({ shots, page, panel, overlay, mid, name, pick, choose, log, check, wait }) => {
  await choose('#buy');
  await panel.bringToFront();
  await panel.click('[data-nav=up]'); await wait();
  check('panel parent button', (await name()) === 'article.card');
  await panel.evaluate(() => document.querySelector('[data-nav=next]').click()); await wait();
  await panel.click('[data-nav=down]'); await wait();
  check('panel sibling then child', (await name()) === 'div.pic', await name());
  await panel.click('[data-nav=up]'); await wait();
  const seen = await panel.evaluate(() => document.body.innerText);
  check('the simple view has no technical details', !/article|\.card|#buy|px|token|Selector|Styles|Structure/.test(seen) && seen.includes('Details'), seen);
  await wait();
  if (shots) {
    await panel.screenshot({ path: `${shots}/panel-light.png` });
    await panel.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
    await panel.screenshot({ path: `${shots}/panel-dark.png` });
  }
  await page.bringToFront(); await page.mouse.move(600, 740);
  for (let i = 0; i < 20 && await panel.$eval('#copy', (e) => e.disabled); i++) await wait(150); // until read at rest
  const md = await panel.evaluate(async () => {
    let out; navigator.clipboard.writeText = async (t) => { out = t; };
    document.getElementById('copy').click(); await new Promise((r) => setTimeout(r, 50)); return out;
  });
  check('copied spec', md?.includes('border-radius: 12px') && md.includes('Stone mug'), md);

  await page.bringToFront();
  await page.evaluate(() => document.querySelectorAll('.card')[1].remove()); await wait();
  check('removed element is reported', (await panel.$eval('#notice', (e) => !e.hidden && e.textContent)).toString().includes('removed'));
  await choose('#buy');
  await page.reload(); await wait(500);
  check('reload is reported', (await panel.$eval('#notice', (e) => !e.hidden && e.textContent)).toString().includes('reloaded'));
  await choose('#buy');
  check('works again after reload', (await name()) === 'button#buy.btn'.slice(0, 10), await name());

  await pick();
  await panel.close(); await wait();
  check('closing the panel removes the overlay', !(await overlay()).host);
  await page.mouse.click(...await mid('#menu')); await wait();
  check('closing the panel restores the page', (await log()).includes('MENU') && (await page.evaluate(() => getComputedStyle(document.body).cursor)) === 'auto');
});
