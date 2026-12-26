import { record } from './recording.mjs';

// Seven alike cards, each with a slider that works out a price.
await record(async ({ page, panel, choose, check, wait, spec, mid, rect, name, recText, shots }) => {
  await choose('.head');
  await panel.evaluate(() => document.querySelector('[data-nav=up]').click()); await wait();
  check('section selected', (await name()) === 'section#plans', await name());
  await page.mouse.move(1080, 10); await wait(1300);
  const says = async (what, re, not) => { let t; for (let i = 0; i < 15; i++) { t = await recText(); if (re.test(t) && !not?.test(t)) break; await wait(150); } check(what, re.test(t) && !not?.test(t), t); };
  await says('controls to try are suggested', /try dragging a slider and something that opens/);
  const part = (s, h) => s.split(`## ${h}\n`)[1]?.split(/^## /m)[0] ?? '';
  const idle = part(await spec(), 'Not captured');
  check('unused controls are noted in the spec', idle.includes('7 sliders') && idle.includes('1 control that opens something'), idle);
  const [x, y, w, h] = await rect('#Validate-v');
  await page.mouse.move(x + 5, y + h / 2); await page.mouse.down();
  for (const f of [0.1, 0.3, 0.5, 0.7, 0.98]) { await page.mouse.move(x + w * f, y + h / 2); await wait(160); }
  await page.mouse.up(); await wait(500); await page.mouse.move(1080, 10); await wait(900);
  await says('a tried slider is no longer suggested', /haven’t tried something that opens yet/, /dragging/);
  const s = await spec();
  if (shots) (await import('node:fs')).writeFileSync(`${shots}/pricing.md`, s);
  console.log(`     pricing spec: ${s.length} characters, ${s.split('\n').length} lines`);
  const tree = part(s, 'Structure'), css = part(s, 'Styles at rest'), moves = part(s, 'Interactions');
  check('cards are written once', /article\.card [^\n]*×7/.test(tree) && !tree.includes('article.card@2') && !/more not shown/.test(tree), tree);
  check('each card keeps its own values', /\[2\] h4#Validate-t "Autocomplete API"[^\n]*value="1"/.test(tree) && /\[7\][^\n]*"Search API"[^\n]*"\$0\.9"/.test(tree), tree);
  check('slider range and value are given', /input#Validate-v[^\n]*min="0" max="5" step="0.1"[^\n]*value="0"/.test(tree), tree);
  check('thumb and track are described', /input#Validate-v::-webkit-slider-thumb \{[^}]*width: 18px[^}]*rgb\(80, 216, 144\)/.test(css) && css.includes(':hover::-webkit-slider-thumb') && css.includes('slider-runnable-track'), css);
  check('positions show the pricing rule', /### Drag `input#Validate-v`[\s\S]*\| Value \|/.test(moves) && (moves.match(/^\| [\d.]+ \|/gm) ?? []).length >= 5 && /\| Free \|/.test(moves) && /\$\d{4,}/.test(moves), moves);
  check('centred both ways', /span\.ico \{[^}]*align-items: center; justify-items: center/.test(css), css);
  check('valid alignment names', !s.includes('flow-start') && css.includes('justify-content: flex-start'), css);
  check('missing values are named', !/unset/.test(css) && /b\.free \{ color: rgb\(221, 221, 221\)/.test(css), css);
  check('column change is listed first', /smallest screens[^}]*grid-template-columns: 1fr/.test(part(s, 'Other screen sizes')), part(s, 'Other screen sizes'));
}, 'pricing');
