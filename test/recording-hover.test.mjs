import { record } from './recording.mjs';

await record(async ({ page, mid, choose, check, wait, off, spec, count, recText, has, parent }) => {
  await choose('.title');
  await parent(); await wait();
  check('waits until the pointer is off the component', (await recText()).includes('Move your pointer off'), await recText());
  await off();
  for (let i = 0; i < 15 && !(await recText()).includes('Hover, click or type'); i++) await wait(150);
  check('starts recording by itself', (await recText()).includes('Hover, click or type'), await recText());
  await wait(1500);
  check('idle page records nothing', (await count()) === 0, await spec());

  await page.mouse.move(...await mid('.title')); await wait(700);
  await off();
  await has('css hover: transform, enter and exit timing', 'Hover `div#card`', '`transform`: `none` → `matrix(1, 0, 0, 1, 0, -6)` (200ms ease-out, back in 400ms ease-in)');
  await has('hover changes a child', '`h2.title` `color`: `rgb(34, 34, 34)` → `rgb(200, 30, 30)` (instant)');
  await has('hover changes a pseudo-element', '`div#card::after` `opacity`: `0` → `1` (150ms ease)');
  await has('script-added element', '`span.badge` is added', '>New</span>');
  await has('authored rule is quoted', '.card:hover .title {');
  await has('unreadable stylesheet is reported', 'Chrome blocks reading', 'far.css');
  await has('looping animation listed at rest', 'Animations running at rest', '`spin`', 'loops forever');

  await page.mouse.move(...await mid('#info')); await wait(900); await off();
  await has('delayed tooltip outside the component', '`div.tip` is added to the page outside the component', 'goes away on moving the pointer away', 'A tooltip');
  check('clock ticking is not an interaction', !(await spec()).split('## Interactions')[1].includes('b#clock'));

  const before = await count();
  await page.mouse.move(...await mid('.title')); await wait(20); await off();
  await has('quick pass keeps the full timing', '(200ms ease-out, back in 400ms ease-in)');
  check('quick pass adds no new entry', (await count()) === before, (await spec()).split('## Interactions')[1].split('## Anim')[0]);
});
