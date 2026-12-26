// Shared browser setup. Usage: CHROME=/path/to/chrome npm test
// NO_SANDBOX=1 is for Linux systems that block Chromium's sandbox; only the local fixture is opened.
import puppeteer from 'puppeteer-core';
import http from 'node:http';
import { readFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const shots = process.env.SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const FRAME = `<button style="width:120px;height:40px">In frame</button><script>for (const t of ['pointerdown','mousedown','mouseup','click']) addEventListener(t, () => parent.postMessage('FRAME', '*'), true)</script>`;
const server = http.createServer((q, r) => { r.setHeader('content-type', q.url === '/far.css' ? 'text/css' : 'text/html');
  if (/\.(png|svg)$/.test(q.url)) { r.setHeader('content-type', 'image/svg+xml'); r.end('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="100"/>'); return; }
  if (q.url === '/slow') { r.write('<!doctype html><button id="early" style="width:200px;height:60px">Early</button>' + ' '.repeat(2000)); setTimeout(() => r.end('<p>late</p>'), 5000).unref(); return; }
  r.end(q.url === '/frame' ? FRAME : q.url === '/far.css' ? '.card:hover .title { text-decoration-line: underline; }'
    : readFileSync(`${root}/test/${['/recording', '/huge', '/heavy', '/autoplay', '/group', '/composer', '/fullpage', '/pricing', '/footer', '/dim'].includes(q.url) ? q.url.slice(1) : 'fixture'}.html`)); });
await new Promise((r) => server.listen(0, '127.0.0.1', r));

const browser = await puppeteer.launch({
  executablePath: process.env.CHROME, headless: true, pipe: true, args: process.env.NO_SANDBOX ? ['--no-sandbox'] : [], enableExtensions: [root],
  defaultViewport: { width: 1100, height: 760 },
});
let failed = 0;
const check = (name, ok, info = '') => { if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : `  ${JSON.stringify(info)}`}`); };
const wait = (ms = 260) => new Promise((r) => setTimeout(r, ms));

export async function run(body, { pinned = true, path = '' } = {}) {
try {
  const worker = await (await browser.waitForTarget((t) => t.type() === 'service_worker')).worker();
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/${path}`);
  const tabId = await worker.evaluate(async () => (await chrome.tabs.query({})).find((t) => t.url.includes('127.0.0.1')).id);
  const panel = await browser.newPage();
  const errors = [];
  panel.on('pageerror', (e) => errors.push(e.message));
  page.on('pageerror', (e) => errors.push(e.message));
  await panel.setViewport({ width: 380, height: 860 });
  await panel.goto(`chrome-extension://${new URL(worker.url()).host}/panel/panel.html${pinned ? `?tabId=${tabId}` : ''}`);
  await wait();
  if (shots) await panel.screenshot({ path: `${shots}/panel-empty.png` });

  const cdp = await page.createCDPSession();
  // CDP can see the closed shadow root; the page can't.
  const overlay = async () => {
    const { root: doc } = await cdp.send('DOM.getDocument', { depth: -1, pierce: true });
    const boxes = {};
    const visit = async (n, inside) => {
      const at = Object.fromEntries((n.attributes ?? []).reduce((a, v, i, l) => (i % 2 ? a : [...a, [v, l[i + 1]]]), []));
      if (inside && ['hover', 'select'].includes(at.id) && at.class.split(' ').includes('on')) {
        const { model } = await cdp.send('DOM.getBoxModel', { nodeId: n.nodeId });
        boxes[at.id] = [model.border[0], model.border[1], model.width, model.height].map(Math.round);
      }
      const here = inside || n.localName === 'facet-overlay';
      if (here) boxes.host = true;
      for (const c of [...(n.children ?? []), ...(n.shadowRoots ?? [])]) await visit(c, here);
    };
    await visit(doc, false);
    return boxes;
  };
  const rect = (s) => page.evaluate((q) => {
    const el = q === 'deep' ? widget.shadowRoot.getElementById('deep') : document.querySelector(q);
    const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round);
  }, s);
  const near = (a, b) => a && b && a.every((v, i) => Math.abs(v - b[i]) <= 1);
  const mid = async (s) => { const [x, y, w, hh] = await rect(s); return [x + w / 2, y + hh / 2]; };
  const name = () => panel.$eval('#name', (e) => e.title);
  const live = () => panel.$eval('#pick', (e) => e.classList.contains('live'));
  // Tabs in this harness share one window, so front each before driving it.
  const pick = async () => { await panel.bringToFront(); await panel.click('#pick'); await wait(); await page.bringToFront(); await page.evaluate(() => { log.length = 0; }); };
  const choose = async (s) => { await pick(); await page.mouse.move(...await mid(s)); await wait(); await page.mouse.down(); await page.mouse.up(); await wait(); };
  const log = () => page.evaluate(() => [...log]);

  await body({ browser, worker, shots, page, panel, overlay, rect, near, mid, name, live, pick, choose, log, check, wait });
  check('no script errors', !errors.length, errors);
} catch (e) { failed++; console.error(e); } finally { await browser.close(); server.close(); }
console.log(failed ? `${failed} failed` : 'all passed');
process.exit(failed ? 1 : 0);
}
