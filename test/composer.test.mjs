import { record } from './recording.mjs';

// Like a chat app's message box: many wrappers around few visible things, and somebody's unsent text.
await record(async ({ page, panel, choose, check, wait, spec, mid, name, shots }) => {
  await choose('.bar');
  for (let i = 0; i < 12 && (await name()) !== 'div#dock'; i++) { await panel.evaluate(() => document.querySelector('[data-nav=up]').click()); await wait(120); }
  check('whole message box selected', (await name()) === 'div#dock', await name());
  const away = async (ms) => { await page.mouse.move(700, 620); await wait(ms); };
  await away(1500);
  await page.mouse.move(...await mid('.a')); await wait(700);
  await away(700);
  await page.mouse.click(...await mid('.edit')); await wait(300); await page.keyboard.type('zebra crossing'); await wait(600);
  await away(1200);
  const s = await spec();
  if (shots) (await import('node:fs')).writeFileSync(`${shots}/composer.md`, s);
  const part = (h) => s.split(`## ${h}\n`)[1]?.split(/^## /m)[0] ?? '';
  console.log(`     composer spec: ${s.length} characters, ${s.split('\n').length} lines`);
  const tree = part('Structure');
  check('every button and its label is listed', ['Attach', 'Search', 'Project', 'Styles', 'Research', 'Model', 'Mode'].every((l) => tree.includes(`"${l}"`)) && tree.includes('aria-label="Send"'), tree);
  check('empty wrappers are gone', !/\[0×0\]/.test(tree) && !s.includes('span.contents') && /empty or invisible elements skipped/.test(tree), tree);
  check('the draft and its hidden copy are never written', !/otters|secret|private|zebra/i.test(s) && tree.includes('[typed text]'), s.match(/.*(otters|secret|private|zebra).*/i)?.[0]);
  check('the draft is not in the panel either', !/otters|secret|private|zebra/i.test(await panel.evaluate(() => document.body.textContent)));
  const icons = part('Icons');
  check('icons carry their own stroke', icons.includes('stroke="currentColor"') && icons.includes('stroke-width="1.5px"') && icons.includes('stroke-linecap="round"') && icons.includes('fill="none"') && icons.includes('3.123L'), icons);
  check('every different icon is kept and matched to its button', (icons.match(/<svg/g) ?? []).length === 7 && /\[7\] icon-7 \| "Mode"/.test(tree), [icons, tree]);
  check('icon-font glyphs give their code', tree.includes('(icon-font glyph U+E0B2)') && part('Theme').includes('icon font'), tree);
  check('a colour used once names its owner', /`rgb\(198, 97, 63\)` \(background-color of `button\.send`\)/.test(part('Theme')), part('Theme'));
  check('state colours are worked out', s.includes('rgb(66, 67, 68)') && !s.includes('var(--ghost') && !s.includes('var(--ring') && !s.includes('var(--u') && !s.includes('--tw-bg'), s.match(/.*var\(--(ghost|ring|u).*/)?.[0]);
  const moves = part('Interactions');
  check('hover colour recorded', moves.includes('`rgb(66, 67, 68)`'), moves);
  check('caret and clear layers are not reactions', !/caret|shield|transform/.test(moves), moves);
  check('position and version are stated', /Position in the window: 40px from the left/.test(s) && /Made with: Facet \d/.test(s), s.slice(0, 900));
  check('cancelling offsets are explained, not listed', !part('Styles at rest').includes('104.78') && tree.includes('cancel out'), part('Styles at rest'));
  // When space is short, wrappers go first and the cuts are named.
  await panel.select('#detail', 'short');
  const t = await spec();
  check('short spec fits', t.length <= 8000, t.length);
  check('short spec keeps the controls', ['Attach', 'Mode'].every((l) => t.includes(`"${l}"`)) || t.includes('## Left out'), t);
}, 'composer');
