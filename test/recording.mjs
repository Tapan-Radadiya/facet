import { run } from './harness.mjs';

// Opens the recorder fixture and adds helpers for reading what was captured.
export const record = (body, path = 'recording') => run(async (ctx) => {
  const { page, panel, check, wait } = ctx;
  const off = async (ms = 900) => { await page.mouse.move(700, 60); await wait(ms); };
  const spec = () => panel.$$eval('.spec', (l) => l[0]?.textContent ?? '');
  const count = () => panel.$$eval('.entry', (l) => l.length);
  const recText = () => panel.$eval('#recorder', (e) => e.textContent);
  // Results arrive a moment later on a busy machine, so wait for them, but not forever.
  const has = async (name, ...parts) => {
    let s, miss;
    for (let i = 0; i < 15; i++) { s = await spec(); miss = parts.filter((p) => !s.includes(p)); if (!miss.length) break; await wait(200); }
    check(name, !miss.length, [miss, miss.length ? s.split('## Interactions')[1]?.slice(0, 1200) : '']);
  };
  const section = async (head) => (await spec()).split(/^### /m).find((s) => s.startsWith(head))?.split(/^## /m)[0] ?? '';
  const parent = () => panel.evaluate(() => document.querySelector('[data-nav=up]').click());
  await body({ ...ctx, off, spec, count, recText, has, section, parent });
}, { path });
