import { record } from './recording.mjs';

// A carousel-like component that advances by itself, next to cards that dim each other.
await record(async ({ page, panel, choose, check, wait, spec, mid, has, name, shots }) => {
  const away = async (ms) => { await page.mouse.move(1000, 700); await wait(ms); };
  await choose('.card h3'); // picked while hovering, so the cards are dimmed at first
  for (let i = 0; i < 5 && (await name()) !== 'div#wrap'; i++) { await panel.evaluate(() => document.querySelector('[data-nav=up]').click()); await wait(120); }
  await page.mouse.move(...await mid('.card'));
  await away(7000); // two or three automatic changes
  await page.mouse.move(...await mid('#b1')); await wait(3200); // longer than one interval
  await away(300);
  await page.mouse.move(...await mid('.card')); await wait(800);
  await away(900);
  const s = await spec();
  if (shots) (await import('node:fs')).writeFileSync(`${shots}/autoplay.md`, s);
  const part = (h) => s.split(`## ${h}`)[1]?.split(/^## /m)[0] ?? '';
  console.log(`     autoplay spec: ${s.length} characters, ${s.split('\n').length} lines`);
  check('resting state is not the hovered one', !/opacity: 0\.4|flex-grow: 1\.4/.test(part('Styles at rest')), part('Styles at rest'));
  check('autoplay has its own section', /about every 1\.[789]s/.test(part('Changes by itself')), part('Changes by itself'));
  check('autoplay pausing on hover is noticed', /pauses while the pointer is over `(button#b0|div|p|a)\b/.test(part('Changes by itself')) && !part('Changes by itself').includes('keeps going'), part('Changes by itself'));
  check('no values caught mid-animation', !/`0\.\d{4,}`/.test(s), s.match(/.*`0\.\d{4,}`.*/)?.[0]);
  check('autoplay is not blamed on hover', !/aria-expanded/.test(part('Interactions')), part('Interactions'));
  check('hover on one card dims the other', part('Interactions').includes('`0.4`') && part('Interactions').includes('`1.4`'), part('Interactions'));
  check('image address is complete', s.includes(`https://cdn.example.com/images/${'a1b2c3d4'.repeat(20)}-1200x600.png`));
  check('sizes are as authored', /width: 50%/.test(part('Styles at rest')) && /width: 80%/.test(part('Styles at rest')), part('Styles at rest'));
  check('repeats are folded but keep their content', /×4/.test(part('Structure')) && ['All about Agents', 'All about Flows', '/x/Vault'].every((t) => part('Structure').includes(t)), part('Structure'));
  check('screen-size rules are included', part('Other screen sizes').includes('max-width: 700px') && part('Other screen sizes').includes('column'), part('Other screen sizes'));
  await has('theme and background', '--font-1: "Demo Sans"', 'Behind the component: `rgb(246, 245, 242)`');
}, 'autoplay');
