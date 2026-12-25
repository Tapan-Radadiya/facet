import { run } from './harness.mjs';

await run(async ({ shots, page, overlay, rect, near, mid, name, live, pick, choose, log, check, wait }) => {
  await pick();
  await page.mouse.move(...await mid('#buy')); await wait();
  let o = await overlay();
  check('hover outline matches element', near(o.hover, await rect('#buy')), o);
  if (shots) await page.screenshot({ path: `${shots}/hover.png` });
  await page.keyboard.press('ArrowUp'); await wait();
  check('Up moves to parent', near((await overlay()).hover, await rect('.card')));
  await page.keyboard.press('ArrowDown'); await wait();
  check('Down returns to the same child', near((await overlay()).hover, await rect('#buy')));
  await page.keyboard.press('ArrowUp'); await page.keyboard.press('Enter'); await wait();
  check('Enter selects', (await name()) === 'article.card', await name());
  check('picking ends after selecting', !(await live()));
  check('page saw no events while selecting', (await log()).length === 0, await log());
  o = await overlay();
  check('selection outline matches', near([o.select?.[0], o.select?.[1], o.select?.[2], o.select?.[3]], await rect('.card')), o);

  await pick();
  await page.mouse.move(...await mid('.card:nth-child(2)')); await wait();
  if (shots) await page.screenshot({ path: `${shots}/measure.png` });
  await page.keyboard.press('Escape'); await wait();
  check('Esc stops and keeps the selection', !(await live()) && (await name()) === 'article.card');

  await choose('#menu');
  check('mousedown menu does not fire', (await name()) === 'button#menu' && !(await log()).length, [await name(), await log()]);
  await page.mouse.click(...await mid('#menu')); await wait();
  check('page works again after selecting', (await log()).includes('MENU') && (await log()).includes('click'), await log());
  await choose('#link');
  check('link is not followed', (await name()) === 'a#link' && !page.url().includes('#went'));
  await choose('#off');
  check('disabled button can be selected', (await name()) === 'button#off', await name());
  await page.mouse.click(...await mid('#menu')); await wait();
  check('page works after a disabled pick', (await log()).includes('MENU'), await log());
});
