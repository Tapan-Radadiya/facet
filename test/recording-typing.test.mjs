import { writeFileSync } from 'node:fs';
import { record } from './recording.mjs';

await record(async ({ page, panel, mid, choose, check, wait, shots, off, spec, count, recText, has, section, parent }) => {
  await choose('.title');
  await parent();
  await off(1500); // long enough for the fixture's clock to tick while idle
  await page.mouse.click(...await mid('#pw')); await page.keyboard.type('hunter22'); await wait(400);
  await page.mouse.click(...await mid('#q')); await page.keyboard.type('zebra'); await wait(600); await off();
  const s = await spec();
  check('focus style captured', (await section('Focus')).includes('outline'), await section('Focus'));
  check('typed text is never recorded', !/hunter|zebra/.test(s) && !/hunter|zebra/.test(await panel.evaluate(() => document.body.textContent)), s.match(/.*(hunter|zebra).*/)?.[0]);
  await has('typing effect is kept without the text', 'Results for [typed text]');
  await has('untriggered press state is listed', 'Declared but not seen', '.btn:active');
  check('fast typing does not claim hover effects', !(await section('Type')).includes('badge'), await section('Type'));
  check('losing focus is not a new change', !/→ `none`/.test(await section('Type in `input#q`')), await section('Type in `input#q`'));
  await has('merged siblings keep their text and fields', '"One"', '"Two"', '"Three"', 'placeholder="Search"', 'type="password"');
  check('clock never appears', !s.split('## Interactions')[1].includes('b#clock'));
  check('navigation is held while recording', await panel.$eval('[data-nav=up]', (e) => e.disabled));
  await panel.evaluate(() => document.getElementById('record').click()); await wait();
  check('stop finishes', (await recText()).includes('Recording finished'), await recText());
  const n = await count();
  await page.mouse.move(...await mid('.title')); await wait(500);
  check('nothing recorded after stopping', (await count()) === n);
  if (shots) {
    writeFileSync(`${shots}/spec.md`, await spec());
    await panel.bringToFront();
    await panel.screenshot({ path: `${shots}/recorded.png` });
    await page.bringToFront();
  }
});
