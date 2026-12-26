import { record } from './recording.mjs';

await record(async ({ page, panel, mid, choose, check, wait, off, spec, name, shots }) => {
  const saved = () => panel.$$eval('.earlier', (l) => l.map((e) => e.textContent));
  const type = async (t) => { await panel.bringToFront(); await panel.type('#note', t); };
  await choose('#more');
  await type('Make this green');
  await panel.keyboard.press('ArrowLeft'); await panel.keyboard.press('ArrowUp'); await wait();
  check('arrow keys in the note do not move the selection', (await name()) === 'button#more.btn'.slice(0, 11), await name());
  check('note works before anything is recorded', (await spec()).includes('Make this green') && !(await panel.$eval('#copy', (e) => e.disabled)));
  await page.bringToFront(); await off();
  await page.mouse.move(...await mid('#more')); await wait(500); await off();
  check('note survives recording', (await panel.$eval('#note', (e) => e.value)) === 'Make this green' && (await spec()).includes('Make this green'));

  await choose('.title');
  check('new selection starts with an empty note', (await panel.$eval('#note', (e) => e.value)) === '');
  check('commented component is saved', (await saved())[0]?.includes('Make this green'), await saved());
  await type('Use a larger font');
  await page.bringToFront(); await off();
  await choose('#info');
  check('a note alone is enough to save', (await saved()).length === 2, await saved());
  await type('Shorten the text'); await wait();
  const all = await panel.evaluate(async () => {
    let out; navigator.clipboard.writeText = async (t) => { out = t; };
    document.querySelector('.savedHead button').click(); await new Promise((r) => setTimeout(r, 50)); return out;
  });
  const order = ['Make this green', 'Use a larger font', 'Shorten the text'].map((t) => all.indexOf(t));
  check('copy all has every note, in order', order[0] > 0 && order[0] < order[1] && order[1] < order[2], order);
  check('copy all keeps recordings and fits', all.includes('rgb(10, 120, 90)') && all.length <= 24000, all.length);
  if (shots) await panel.screenshot({ path: `${shots}/notes.png` });
  await panel.evaluate(() => [...document.querySelectorAll('.earlier button')].find((b) => b.textContent === 'Remove').click());
  check('saved component can be removed', (await saved()).length === 1);
});
