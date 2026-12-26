import { record } from './recording.mjs';

// Hovering one link dims all the others, by script. Reported from a real footer.
await record(async ({ page, panel, choose, check, wait, spec, mid, name, shots }) => {
  await choose('.col h4');
  for (let i = 0; i < 5 && (await name()) !== 'footer#foot'; i++) { await panel.evaluate(() => document.querySelector('[data-nav=up]').click()); await wait(120); }
  await page.mouse.move(1090, 745); await wait(1300);
  for (const [c, l] of [[2, 3], [4, 2]]) { await page.mouse.move(...await mid(`.col:nth-child(${c}) li:nth-child(${l}) a`)); await wait(700); }
  for (let i = 1; i <= 4; i++) { await page.mouse.move(...await mid(`.col:nth-child(3) li:nth-child(${i}) a`)); await wait(60); } // brushed past
  await page.mouse.move(...await mid('.col li:nth-child(1) a')); await wait(700);
  await page.mouse.move(...await mid('.both b')); await wait(600);
  await page.mouse.move(1090, 745); await wait(900);
  const s = await spec();
  if (shots) (await import('node:fs')).writeFileSync(`${shots}/dim.md`, s);
  const moves = s.split('## Interactions\n')[1]?.split(/^## /m)[0] ?? '';
  const hovers = moves.split('### ').filter((e) => e.startsWith('Hover') && !e.startsWith('Hover `div.both'));
  check('one entry for the whole effect', hovers.length === 1 && /of 24 alike elements/.test(hovers[0]), moves);
  check('the hovered link has its own colour', /`a\.link[^`]*` `color`: [^\n]*→ `rgb\(204, 202, 198\)` \(300ms/.test(moves), moves);
  check('the others dim', /other 23[^\n]*`color`: `rgb\(250, 250, 249\)` → `rgb\(112, 109, 102\)` \(300ms/.test(moves), moves);
  check('the arrow ends in place', /`opacity`: `0` → `1`/.test(moves) && /`translate`: `-4px -50%` → `0(px)? -50%`/.test(moves), moves);
  check('it says a script swaps the class', /A script[^\n]*`text-primary`[^\n]*`text-gray-600`/.test(moves), moves);
  check('classes that style nothing are left out', !/justify-|leading-tight/.test(moves), moves);
  check('two alike elements inside one entry are both named', /`i\.dot`, `i\.dot \[2\]` `opacity`: `0\.5` → `0\.9`/.test(moves), moves);
  check('nothing is cut', !/not shown/.test(moves), moves);
}, 'dim');
