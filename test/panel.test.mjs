import { run } from './harness.mjs';

await run(async ({ shots, page, panel, overlay, mid, name, pick, choose, log, check, wait }) => {
  await choose('#buy');
  await panel.bringToFront();
  await panel.click('[data-nav=up]'); await wait();
  check('panel parent button', (await name()) === 'article.card');
  await panel.click('[data-nav=next]'); await wait();
  await panel.click('[data-nav=down]'); await wait();
  check('panel sibling then child', (await name()) === 'div.pic', await name());
  await panel.click('[data-nav=up]'); await wait();
  await panel.$$eval('.sec summary', (l) => l.find((s) => s.textContent.startsWith('Styles')).click()); await wait();
  if (shots) {
    await panel.screenshot({ path: `${shots}/panel-light.png`, fullPage: true });
    await panel.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: 'dark' }]);
    await panel.screenshot({ path: `${shots}/panel-dark.png` });
  }
  await page.bringToFront(); await page.mouse.move(600, 740); await wait(500);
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
