import { record } from './recording.mjs';

// The pattern found on a real site: cards in a hovered row dim, except the one under the pointer,
// with a logo carousel running on a timer next to it.
await record(async ({ page, panel, choose, check, wait, spec, mid, name, shots }) => {
  await choose('.card h3');
  for (let i = 0; i < 4 && (await name()) !== 'div.group/row'; i++) { await panel.evaluate(() => document.querySelector('[data-nav=up]').click()); await wait(150); }
  const away = async (ms) => { await page.mouse.move(700, 620); await wait(ms); };
  await away(2500);
  for (let i = 0; i < 2; i++) {
    await page.mouse.move(...await mid('.card')); await wait(1100);
    const [x, y] = await mid('.card:nth-child(2) h3'); await page.mouse.move(x, y); await wait(1100);
  }
  await away(2500);
  const s = await spec();
  if (shots) (await import('node:fs')).writeFileSync(`${shots}/group.md`, s);
  const part = (h) => s.split(`## ${h}`)[1]?.split(/^## /m)[0] ?? '';
  const hover = part('Interactions');
  console.log(`     group spec: ${s.length} characters, ${s.split('\n').length} lines`);
  const rowEntry = hover.split('### ').find((e) => e.startsWith('Hover `div.group/row')) ?? '';
  check('dimming belongs to hovering the row', /`opacity`: `1` → `0.4`/.test(rowEntry), hover);
  check('the hovered card is the exception', rowEntry.includes('The one being hovered itself has `1`'), hover);
  const cardEntry = hover.split('### ').find((e) => e.startsWith('Hover `a.card')) ?? '';
  check('hovered card grows and is not said to dim', cardEntry.includes('`1.4`') && !cardEntry.includes('opacity`:'), hover);
  check('outside carousel stays out', !/logo|progress/.test(hover), hover);
  const images = part('Images');
  check('own images are all listed, nothing else', images.includes('/shots/Firms.png') && images.includes('/shots/Teams.png') && !images.includes('logo'), images);
  check('window-based size is kept', part('Styles at rest').includes('width: 68vw'), part('Styles at rest'));
  const sizes = part('Other screen sizes');
  check('variables are worked out', !sizes.includes('var(') && sizes.includes('font-size: 30px') && sizes.includes('margin-left: 48px'), sizes);
  check('smallest layout is described', /smallest screens[\s\S]*flex-direction: column[\s\S]*aspect-ratio: 3 \/ 4[\s\S]*font-size: 20px/.test(sizes), sizes);
  check('spacing from variables is given for every size', /min-width: 800px[\s\S]*gap: 16px[\s\S]*min-width: 1050px[\s\S]*gap: 18px[\s\S]*min-width: 1700px[\s\S]*gap: 20px/.test(sizes) && /smallest screens[\s\S]*?gap: 14px/.test(sizes) && sizes.includes('padding: 28px') && sizes.includes('padding: 40px'), sizes);
  check('smallest layout keeps offsets set with variables', /smallest screens[\s\S]*?\.cover[^}]*right: 0px/.test(sizes) && !sizes.includes('initial'), sizes);
  check('text always states its font, size, weight and line height', /\np \{[^}]*font-family: var\(--font-\d\); font-size: 16px; font-weight: 400; line-height: 22.4px/.test(part('Styles at rest')), part('Styles at rest'));
  check('hover rules keep their width condition', s.includes('@media (min-width: 800px) and (min-resolution: 0.1dppx) .wide'), hover);
  check('each font names the text that uses it', /--font-\d: DemoSerifFont[^\n]*used by `h3`/.test(part('Theme')) && /--font-\d: Arial`, used by `p`/.test(part('Theme')), part('Theme'));
  check('what holds the component is described', /div\.hold \(1000px wide|div\.hold \(\d+px wide\): max-width 1000px, side padding 24px/.test(s), s.slice(0, 900));
}, 'group');
