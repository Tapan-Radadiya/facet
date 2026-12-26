import { record } from './recording.mjs';

// Many alike links in several lists. Their shared effect belongs in one entry, whichever were hovered.
await record(async ({ page, panel, choose, check, wait, spec, mid, name, shots }) => {
  await choose('.top h3');
  for (let i = 0; i < 4 && (await name()) !== 'footer#foot'; i++) { await panel.evaluate(() => document.querySelector('[data-nav=up]').click()); await wait(120); }
  const away = async (ms) => { await page.mouse.move(1090, 745); await wait(ms); };
  await away(1300);
  for (const s of ['.col:nth-child(2) li:nth-child(3) a', '.col:nth-child(4) li:nth-child(2) a']) { await page.mouse.move(...await mid(s)); await wait(600); }
  for (let i = 1; i <= 6; i++) { await page.mouse.move(...await mid(`.col:nth-child(3) li:nth-child(${i}) a`)); await wait(60); } // brushed past
  await page.mouse.move(...await mid('.col li:nth-child(1) a')); await wait(600);
  await page.mouse.move(...await mid('.cta')); await wait(500);
  await away(900);
  const s = await spec();
  if (shots) (await import('node:fs')).writeFileSync(`${shots}/footer.md`, s);
  console.log(`     footer spec: ${s.length} characters, ${s.split('\n').length} lines`);
  const part = (h) => s.split(`## ${h}\n`)[1]?.split(/^## /m)[0] ?? '';
  const moves = part('Interactions'), hovers = moves.split('### ').filter((e) => e.startsWith('Hover `a.link'));
  check('one entry for every link', hovers.length === 1 && /Seen on \d+ of 34 alike elements/.test(hovers[0]), moves);
  check('the whole effect is in it', ['`color`', '`opacity`: `0` → `1`', '`translate`: `-4px` → `3px`'].every((x) => hovers[0]?.includes(x)) && !hovers[0].includes('seen briefly'), moves);
  check('both rules are quoted', hovers[0]?.includes('.link:hover {') && hovers[0].includes('.link:hover .arrow {'), moves);
  check('no empty or hidden entries', !/more changes? not shown|more interaction/.test(moves), moves);
  check('class shuffling is left out', !moves.includes('justify-start'), moves);
  check('something seen once elsewhere is left out', !moves.includes('div.bar'), moves);
  check('hovered without effect, and never hovered', /no visible change: `a\.cta`/.test(moves) && /Never hovered[^\n]*`button\.alone`/.test(moves), moves);
  const sizes = part('Other screen sizes');
  check('every step of the spacing is listed', /smallest screens[\s\S]*padding: 56px 28px[\s\S]*min-width: 800px[\s\S]*padding: 64px 32px[\s\S]*min-width: 1050px[\s\S]*padding: 72px 36px/.test(sizes) && !/not shown/.test(sizes), sizes);
  check('gaps and margins are listed too', /ul\.list[^{]*\{ gap: 14px/.test(sizes) && /h3 \{ margin-bottom: 28px/.test(sizes), sizes);
  check('alike elements share one name', /\nul\.list \{|, ul\.list[ ,]/.test(part('Styles at rest')) && !part('Styles at rest').includes('ul.list@1, ul.list@2'), part('Styles at rest'));
  const idle = part('Declared but not seen');
  check('unseen rules name their element and are valid', /\/\* a\.link[^*]*\*\/ \.link:focus \{[^}]*box-shadow: 0 0 0 2px rgb\(9, ?9, ?200\)/.test(idle) && !/unset|#0000/.test(idle), idle);
}, 'footer');
