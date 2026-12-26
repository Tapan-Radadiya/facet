import { record } from './recording.mjs';

// The pointer can never leave a component as big as the window, so recording must start by itself.
await record(async ({ page, panel, choose, check, wait, has, section, recText, mid, name }) => {
  const started = async () => { for (let i = 0; i < 20; i++) { if (/Now use it|Got /.test(await recText())) return true; await wait(150); } return false; };
  const layers = () => page.evaluate(() => [...document.querySelectorAll('facet-overlay')].filter((e) => getComputedStyle(e).pointerEvents === 'auto').length);
  const up = async (goal) => { for (let i = 0; i < 6 && (await name()) !== goal; i++) { await panel.evaluate(() => document.querySelector('[data-nav=up]').click()); await wait(120); } return name(); };
  for (const goal of ['div#site', 'body', 'html']) {
    await choose('#t1'); // the pointer stays on the tile from here on
    check(`${goal} selected`, (await up(goal)) === goal, await name());
    check(`${goal}: starts without moving the pointer away`, await started(), await recText());
    check(`${goal}: the page can be used again`, (await layers()) === 0);
    await page.mouse.move(...await mid('#t2')); await wait(500);
    await page.mouse.move(...await mid('#t1')); await wait(500);
    await has(`${goal}: hover is compared with the real resting state`, '`rgb(230, 230, 230)` → `rgb(255, 200, 120)`');
    check(`${goal}: rest was not read while hovered`, !(await panel.$$eval('.spec', (l) => l[0].textContent)).includes('with the pointer over the component'));
  }
}, 'fullpage');
