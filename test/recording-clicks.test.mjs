import { record } from './recording.mjs';

await record(async ({ page, panel, mid, choose, check, wait, log, off, spec, has, section, parent }) => {
  await choose('.title');
  await parent();
  await off(1500); // long enough for the fixture's clock to tick while idle
  await page.mouse.move(...await mid('#more')); await wait(500);
  for (let i = 0; i < 12 && !(await section('Hover `button#more')); i++) await wait(200);
  check('nested hover has its own entry', (await section('Hover `button#more')).includes('rgb(10, 120, 90)'), await section('Hover `button#more'));
  check('nested hover does not repeat the parent', !(await section('Hover `button#more')).includes('transform'));
  await page.evaluate(() => { log.length = 0; });
  await page.mouse.click(...await mid('#more')); await wait(600);
  check('page still gets its events', (await log()).includes('click'));
  check('click opens the menu', (await section('Click')).includes('class `open` added') && (await section('Click')).includes('`display`: `none` → `block`'), await section('Click'));
  await page.mouse.move(...await mid('#menu li:nth-child(2)')); await wait(500);
  check('hover inside the opened menu', (await section('Hover `li [2]')).includes('rgb(230, 240, 255)'), await spec());
  await off();
  check('open menu is not blamed on leaving', !(await section('Pointer leaves')), await section('Pointer leaves'));
  await page.mouse.click(...await mid('#more')); await wait(600);
  check('second click is a toggle', (await section('Click')).includes('Doing it again reverses'), await section('Click'));
  await off();

  await choose('.title');
  check('earlier recording is kept', (await panel.$$eval('.earlier', (l) => l.length)) === 1);
});
