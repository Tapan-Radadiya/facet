import { run } from './harness.mjs';

await run(async ({ page, panel, overlay, rect, near, mid, name, live, pick, choose, log, check, wait }) => {
  for (const id of ['#same', '#cross']) {
    await choose(id);
    check(`${id} iframe is selected whole`, (await name()) === `iframe${id}`, await name());
    // Once selecting ends, Chrome reports the resting pointer to the page as a mouseover. That's expected.
    const seen = (await log()).filter((e) => e !== 'mouseover');
    check(`${id} iframe saw no input`, !seen.length, seen);
    await page.mouse.click(...await mid(id)); await wait();
    check(`${id} iframe works again afterwards`, (await log()).includes('FRAME'), await log());
  }

  const color = () => panel.$$eval('.rows dt', (l) => l.find((d) => d.textContent === 'background-color')?.nextSibling.textContent);
  const bg = () => page.$eval('#buy', (e) => getComputedStyle(e).backgroundColor);
  const resting = await bg();
  await choose('#buy');
  check('fixture really was hovered', (await bg()) !== resting);
  await page.mouse.move(600, 740); await wait(500);
  check('styles settle to the resting state', (await color()) === resting, [await color(), resting]);

  // Focus stays in the panel after Select is clicked, so keys arrive there.
  await pick();
  await page.mouse.move(...await mid('#buy')); await wait();
  await panel.bringToFront();
  await panel.keyboard.press('ArrowUp'); await panel.keyboard.press('Enter'); await wait();
  check('panel keys: Up then Enter', (await name()) === 'article.card' && !(await live()), await name());
  await panel.click('#pick'); await wait();
  await panel.keyboard.press('Escape'); await wait();
  check('panel keys: Esc', !(await live()));
  await page.bringToFront(); await wait();
  let settled = false; // the outline glides, which takes longer on a busy machine
  for (let i = 0; i < 20 && !settled; i++) { settled = near((await overlay()).select, await rect('.card')); await wait(100); }
  check('outline still correct', settled, [(await overlay()).select, await rect('.card')]);
});
