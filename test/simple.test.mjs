import { record } from './recording.mjs';

// The panel should always say what to do next, in plain words.
await record(async ({ page, panel, mid, choose, pick, check, wait, off, shots }) => {
  const text = () => panel.evaluate(() => document.body.innerText);
  const shot = async (n) => { if (shots) { await panel.bringToFront(); await panel.screenshot({ path: `${shots}/simple-${n}.png` }); await page.bringToFront(); await wait(); } };
  const says = async (what, re) => { let t; for (let i = 0; i < 20; i++) { t = await text(); if (re.test(t)) break; await wait(150); } check(what, re.test(t), t); };
  await says('starts with one instruction', /Copy a component from this page[\s\S]*spec your AI tool/);
  await pick(); await says('selecting', /Click the part you want/); await shot('1-selecting');
  await page.mouse.move(...await mid('#card')); await wait();
  await page.mouse.click(...await mid('.title')); await wait();
  await says('named in plain words', /Heading\s*Oak tray/);
  await says('asks for the pointer to move away', /Move your pointer off it[\s\S]*untouched/); await shot('2-waiting');
  await panel.evaluate(() => document.querySelector('[data-nav=up]').click());
  await off(1500);
  await says('asks to use it', /Now use it/); await shot('3-use');
  await page.mouse.move(...await mid('#more')); await wait(600);
  await page.mouse.click(...await mid('#more')); await wait(600); await off();
  await says('counts effects in plain words', /Got \d hovers? and \d (click|focus)/); await shot('4-captured');
  check('adjusting is hidden once something is captured', !(await text()).includes('Not quite it?'));
  await choose('#info'); await off(1200); await shot('5-saved');
  await says('earlier one is saved by name', /Saved[\s\S]*Block\s*Oak tray/);
  await panel.evaluate(() => { document.getElementById('details').open = true; }); await wait();
  check('everything is still under Details', /Element[\s\S]*Structure[\s\S]*Styles[\s\S]*Interactions[\s\S]*Spec/.test(await text()), await text()); await shot('6-details');
  await panel.setViewport({ width: 280, height: 700 }); await wait();
  check('nothing overflows a narrow panel', await panel.evaluate(() => document.documentElement.scrollWidth <= innerWidth), await panel.evaluate(() => document.documentElement.scrollWidth));
});
