import { toSpec, toCombinedSpec, describeTiming, title, BUDGETS } from './spec.js';

const $ = (id) => document.getElementById(id);
const h = (tag, props = {}, ...kids) => {
  const el = Object.assign(document.createElement(tag), props);
  el.append(...kids.filter((k) => k != null));
  return el;
};

// ?tabId= pins the panel to one tab, which the browser tests rely on.
const pinned = Number(new URLSearchParams(location.search).get('tabId')) || null;
const sessions = new Map(); // tabId -> { port, picking, hover, data, notice }
const openSections = new Set(['Overview', 'Interactions', 'Saved components']);
let tabId = null;
let windowId = null;

const session = () => sessions.get(tabId);
const send = (m) => session()?.port?.postMessage(m);

// ---------- Tabs and connection ----------

async function connect(id) {
  const existing = sessions.get(id);
  if (existing?.port) return existing;
  const s = existing ?? { port: null, picking: false, hover: null, data: null, notice: '', rec: null, note: '', earlier: [] };
  sessions.set(id, s);
  $('pickText').textContent = 'Starting…';
  try {
    await chrome.scripting.executeScript({ target: { tabId: id }, injectImmediately: true, files: ['content/guard.js', 'content/recorder.js', 'content/inspector.js'] });
  } catch {
    s.notice = 'Chrome doesn’t let extensions read this page. Try a regular website.';
    return s;
  }
  if (s.port) return s;
  s.notice = '';
  const port = chrome.tabs.connect(id, { name: 'facet', frameId: 0 });
  s.port = port;
  port.onMessage.addListener((m) => { receive(s, m); if (session() === s) render(m.type); });
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    if (s.port !== port) return;
    Object.assign(s, { port: null, picking: false, hover: null });
    if (s.rec) Object.assign(s.rec, { phase: 'stopped', active: '' });
    if (s.data) s.notice = 'The page was reloaded or closed. These are the last known details.';
    if (session() === s) render('mode');
  });
  return s;
}

function receive(s, m) {
  if (m.type === 'mode') s.picking = m.picking;
  if (m.type === 'hover') s.hover = m.label;
  if (m.type === 'selected') {
    keepEarlier(s);
    s.rec = null;
    s.note = '';
  }
  if (m.type === 'selected' || m.type === 'updated') { s.data = m.data; s.notice = ''; }
  if (m.type === 'recStatus') {
    if (m.phase === 'waiting') { keepEarlier(s); s.rec = newRecording(); }
    if (s.rec) Object.assign(s.rec, { phase: m.phase, active: m.active });
  }
  if (m.type === 'recBase') Object.assign(s.rec, { base: m.base, size: m.size });
  if (m.type === 'rec') Object.assign(s.rec, { entries: m.entries, rest: m.rest, declared: m.declared, notes: m.notes, cost: m.cost });
  if (m.type === 'lost') s.notice = 'The page removed this element. These are its last known details.';
}

const newRecording = () => ({ phase: 'waiting', active: '', base: null, entries: [], rest: [], declared: [], notes: [] });

// Selecting something else shouldn't throw away what was captured or written.
const MAX_SAVED = 20;
function keepEarlier(s) {
  if (!s.data || !(s.rec?.entries.length || s.note.trim())) return;
  s.earlier.unshift({ data: s.data, rec: s.rec, note: s.note });
  if (s.earlier.length > MAX_SAVED) {
    const plain = s.earlier.findLastIndex((x) => !x.note.trim());
    s.earlier.splice(plain < 0 ? MAX_SAVED : plain, 1);
  }
  s.rec = null;
}

// Everything worth handing over, oldest first. A newer version of a component replaces the older one.
function everything(s) {
  const now = s.data && (s.rec?.entries.length || s.note.trim()) ? [{ data: s.data, rec: s.rec, note: s.note }] : [];
  const seen = new Set();
  return [...now, ...s.earlier].filter((x) => {
    const key = `${x.data.page.url} ${x.data.selector}`;
    return !seen.has(key) && seen.add(key);
  }).reverse();
}

const budget = () => BUDGETS[$('detail').value];
const specOf = (x) => toSpec(x.data, x.rec, { note: x.note, budget: budget() });

async function useTab(id) {
  tabId = id;
  const tab = await chrome.tabs.get(id).catch(() => null);
  if (tabId !== id) return;
  let site = '';
  try { site = new URL(tab.url).host || tab.title; } catch { /* no URL yet */ }
  $('site').textContent = site;
  render('selected');
}

chrome.tabs.onActivated.addListener((a) => {
  if (pinned || a.windowId !== windowId) return;
  if (session()?.picking) send({ type: 'cancel' });
  useTab(a.tabId);
});
chrome.tabs.onUpdated.addListener((id, info) => {
  const s = sessions.get(id);
  if (info.status === 'loading' && s && !s.port && !s.data) sessions.delete(id); // drop stale notices
  if (id === tabId && (info.status || info.url)) useTab(id);
});
chrome.tabs.onRemoved.addListener((id) => sessions.delete(id));

// ---------- Actions ----------

async function togglePick() {
  if (session()?.picking) return send({ type: 'cancel' });
  const id = tabId;
  const s = await connect(id);
  if (id !== tabId) return;
  if (s.port) s.port.postMessage({ type: 'pick' });
  else render('mode');
}

$('pick').onclick = togglePick;
$('refresh').onclick = () => send({ type: 'refresh' });
$('record').onclick = () => send({ type: recording() ? 'stopRecording' : 'record' });
$('copy').onclick = (e) => copy(e.currentTarget, specOf(session()));
$('note').oninput = (e) => { const s = session(); if (s) { s.note = e.target.value; renderSpec(s); } };
$('detail').value = localStorage.detail in BUDGETS ? localStorage.detail : 'standard';
$('detail').onchange = (e) => { localStorage.detail = e.target.value; if (session()) renderSpec(session()); };

const recording = (s = session()) => !!s?.rec && s.rec.phase !== 'stopped';

async function copy(btn, text) {
  const label = btn.dataset.label ??= btn.textContent;
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = 'Copied';
  } catch {
    btn.textContent = 'Couldn’t copy';
  }
  setTimeout(() => { btn.textContent = label; }, 1400);
}
for (const b of document.querySelectorAll('[data-nav]')) b.onclick = () => send({ type: 'nav', dir: b.dataset.nav });

// The panel keeps keyboard focus after Select is clicked, so forward the keys.
const NAV = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'prev', ArrowRight: 'next' };
addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const s = session();
  if (e.target.closest('textarea, select') && e.key !== 'Escape') return;
  if (s?.picking && (NAV[e.key] || e.key === 'Escape' || (e.key === 'Enter' && s.hover))) {
    e.preventDefault();
    send({ type: 'key', key: e.key });
  } else if (s?.port && s.data && !locked(s) && NAV[e.key] && e.target.closest('.current, .top')) {
    e.preventDefault();
    send({ type: 'nav', dir: NAV[e.key] });
  }
});

// Anything carrying data-ref previews on hover or focus and selects on click.
const refOf = (e) => e.target.closest?.('[data-ref]')?.dataset.ref;
for (const t of ['pointerover', 'focusin']) {
  addEventListener(t, (e) => { const r = refOf(e); if (r != null) send({ type: 'preview', ref: Number(r) }); });
}
for (const t of ['pointerout', 'focusout']) {
  addEventListener(t, (e) => { if (refOf(e) != null) send({ type: 'preview', ref: null }); });
}
addEventListener('click', (e) => { const r = refOf(e); if (r != null) send({ type: 'select', ref: Number(r) }); });

// ---------- Rendering ----------

const nameParts = (n) => [n.tag, n.id || n.cls ? h('em', { textContent: n.id ? `#${n.id}` : `.${n.cls}` }) : null];
const plainName = (n) => n.tag + (n.id ? `#${n.id}` : n.cls ? `.${n.cls}` : '');

function render(change) {
  const s = session();
  const picking = !!s?.picking;
  $('pick').classList.toggle('live', picking);
  $('pick').setAttribute('aria-pressed', picking);
  $('pickText').textContent = picking ? 'Selecting… Esc' : s?.data ? 'Select another' : 'Select';
  $('notice').hidden = !s?.notice;
  $('notice').textContent = s?.notice ?? '';
  $('empty').hidden = !!s?.data;
  $('component').hidden = !s?.data;
  if (!s?.data) {
    $('emptyTitle').textContent = picking ? (s.hover ? plainName(s.hover) : 'Point at the page') : 'Select a component';
    $('emptyText').textContent = picking
      ? 'Click to select it, or use the arrow keys to adjust.'
      : 'Point at anything on the page and click it. The page won’t react while you’re selecting.';
    return;
  }
  const live = !!s.port && !s.notice;
  $('refresh').disabled = !live;
  const lock = locked(s);
  for (const b of document.querySelectorAll('[data-nav]')) {
    b.disabled = !live || lock || !s.data.canNav[b.dataset.nav];
    b.parentElement.title = lock ? 'Stop recording to move the selection' : '';
  }
  if ($('note').value !== s.note) $('note').value = s.note;
  renderRecorder(s, live);
  if (change === 'selected' || change === 'updated') renderComponent(s.data);
  if (['selected', 'updated'].includes(change)) renderCaptured(s);
  else if (['rec', 'recBase'].includes(change)) {
    // The recorder can report often; redraw once things pause.
    captureTimer ||= setTimeout(() => { captureTimer = 0; if (session()?.data) renderCaptured(session()); }, 60);
  }
}

let captureTimer = 0;

// Moving the selection would restart the recording, so hold it once there's something to lose.
const locked = (s) => recording(s) && s.rec.entries.length > 0;

function renderRecorder(s, live) {
  const { rec } = s;
  const on = recording(s);
  $('recorder').className = `recorder ${on ? rec.phase : 'stopped'}${rec?.active ? ' active' : ''}`;
  const n = rec?.entries.length ?? 0;
  const found = `${n} ${n === 1 ? 'interaction' : 'interactions'} captured`;
  $('recTitle').textContent = !on ? (n ? 'Recording finished' : 'Not recording') : rec.phase === 'waiting' ? 'Almost ready' : 'Recording';
  $('recText').textContent = !on ? (n ? `${found}.` : 'Record to capture how this component reacts.')
    : rec.phase === 'waiting' ? 'Move the pointer off the component to start.'
    : rec.active ? `Capturing ${rec.active}` : n ? `${found}. Keep going, or stop when you’re done.` : 'Hover, click or type in the component.';
  $('record').textContent = on ? 'Stop' : n ? 'Record again' : 'Record';
  $('record').disabled = !live;
}

function renderComponent(d) {
  $('name').replaceChildren(...nameParts(d).filter(Boolean));
  $('name').title = plainName(d);
  $('dims').textContent = d.size.map(Math.round).join(' × ');
  $('path').replaceChildren(...d.path.flatMap((n, i) => {
    const last = i === d.path.length - 1;
    const b = h('button', { type: 'button', textContent: plainName(n) });
    b.dataset.ref = n.ref;
    if (last) b.setAttribute('aria-current', 'true');
    return last ? [b] : [b, h('span', { textContent: '›' })];
  }));
  $('path').scrollLeft = $('path').scrollWidth;

  $('sections').replaceChildren(
    section('Overview', d.kind, overview(d)),
    section('Structure', `${d.descendants} inside`, structure(d)),
    section('Styles', `${d.hovered ? 'while hovered, ' : ''}${d.styles.reduce((n, g) => n + g.rows.length, 0)} set`, styles(d)),
    h('div', { id: 'captured' }),
  );
}

function section(title, meta, body) {
  const el = h('details', { className: 'sec', open: openSections.has(title) },
    h('summary', {}, title, h('small', { textContent: meta })), h('div', { className: 'body' }, ...body));
  el.ontoggle = () => openSections[el.open ? 'add' : 'delete'](title);
  return el;
}

const rows = (list) => h('dl', { className: 'rows' }, ...list.flatMap(([k, v, plain]) => {
  const dd = h('dd', { className: plain ? 'plain' : '' });
  if (/color$/.test(k)) {
    const sw = h('span', { className: 'swatch' });
    sw.style.background = v;
    dd.append(sw);
  }
  dd.append(v);
  return [h('dt', { textContent: k }), dd];
}));

const overview = (d) => [
  d.frame ? h('p', { textContent: 'This is an embedded frame. It’s selected as one element; its contents can’t be inspected yet.' }) : null,
  rows([
    ['Type', d.kind, true],
    ['Selector', d.selector],
    d.classes.length > 1 && ['Classes', d.classes.join(' ')],
    d.role && ['Role', d.role],
    d.aria && ['Label', d.aria, true],
    d.text && ['Text', d.text, true],
    ['Children', `${d.children} direct, ${d.descendants} total`, true],
    d.shadow && ['Shadow DOM', d.shadow, true],
  ].filter(Boolean)),
];

function structure(d) {
  const out = [];
  const walk = (n, depth) => {
    const b = h('button', { type: 'button' }, ...nameParts(n), n.text ? h('i', { textContent: n.text }) : null);
    b.dataset.ref = n.ref;
    b.style.paddingLeft = `${4 + depth * 14}px`;
    out.push(b);
    n.kids.forEach((k) => walk(k, depth + 1));
    if (n.more > 0) {
      const p = h('p', { textContent: `${n.more} more` });
      p.style.paddingLeft = `${18 + depth * 14}px`;
      out.push(p);
    }
  };
  walk(d.tree, 0);
  return [h('div', { className: 'tree' }, ...out)];
}

function boxModel(b) {
  const ring = (name, [t, r, btm, l], inner) => h('div', { className: `ring ${name}` },
    h('b', { textContent: name }), h('span', { textContent: t }), h('span', { textContent: l }), inner,
    h('span', { textContent: r }), h('span', { textContent: btm }));
  const core = h('div', { className: 'core', textContent: b.content.join(' × ') });
  return h('div', { className: 'bm' }, ring('margin', b.margin, ring('border', b.border, ring('padding', b.padding, core))));
}

const styles = (d) => [
  boxModel(d.box),
  ...d.styles.flatMap((g) => [h('h2', { className: 'sub', textContent: g.name }), rows(g.rows)]),
];

// ---------- What the recording found ----------

function renderCaptured(s) {
  const { rec } = s;
  const box = $('captured');
  if (!box) return;
  const moving = [...(rec?.rest ?? []), ...(rec?.entries ?? []).flatMap((e) => e.animations)];
  box.replaceChildren(
    section('Interactions', rec?.entries.length ? `${rec.entries.length} captured` : 'None yet', interactions(rec)),
    section('Animations', moving.length ? `${moving.length} found` : 'None found', animations(moving)),
    section('Spec', 'Markdown', [h('pre', { id: 'spec', className: 'spec', tabIndex: 0 })]),
    h('div', { id: 'saved' }),
    h('div', { className: 'pending' }, 'Screenshots', h('small', { textContent: 'Not built yet' })),
  );
  renderSpec(s);
}

const tokens = (text) => `About ${Math.max(0.1, text.length / 3500).toFixed(1)}k tokens`;

function renderSpec(s) {
  const pre = $('spec');
  if (!pre || !s.data) return;
  const ready = !!s.rec?.base || !!s.note.trim();
  const text = ready ? specOf(s) : '';
  pre.textContent = text || 'The spec appears once the component has been read at rest.';
  $('copy').disabled = !ready;
  $('size').textContent = ready ? tokens(text) : '';
  $('large').hidden = !s.rec?.notes.some((n) => n.startsWith('The component is large'));

  const all = everything(s);
  if (!s.earlier.length) return $('saved').replaceChildren();
  const copyAll = h('button', { type: 'button', className: 'small', textContent: `Copy all ${all.length}` });
  const combined = toCombinedSpec(all, budget());
  copyAll.onclick = () => copy(copyAll, combined);
  $('saved').replaceChildren(section('Saved components', `${s.earlier.length}`, [
    ...s.earlier.map((x) => {
      const b = h('button', { type: 'button', className: 'small', textContent: 'Copy' });
      b.onclick = () => copy(b, specOf(x));
      const del = h('button', { type: 'button', className: 'small', textContent: 'Remove' });
      del.onclick = () => { s.earlier.splice(s.earlier.indexOf(x), 1); renderSpec(s); };
      const n = x.rec?.entries.length ?? 0;
      return h('div', { className: 'earlier' }, h('div', {}, h('code', { textContent: plainName(x.data) }),
        h('span', { textContent: x.note.trim() || `${n} ${n === 1 ? 'interaction' : 'interactions'}` })), b, del);
    }),
    all.length > 1 ? h('div', { className: 'all' }, copyAll, h('span', { textContent: `${tokens(combined)}, including the current one if it has a note or recording` })) : null,
  ].filter(Boolean)));
}

const value = (prop, v) => {
  const el = h('span', { className: 'val' });
  if (/color$|^fill$|^stroke$/.test(prop) && v) {
    const sw = h('span', { className: 'swatch' });
    sw.style.background = v;
    el.append(sw);
  }
  el.append(v == null || v === '' ? 'none' : v);
  return el;
};

const change = (prop, from, to, note) => h('div', { className: 'change' },
  h('span', { className: 'prop', textContent: prop }),
  h('span', { className: 'fromto' }, value(prop, from), h('span', { className: 'to', textContent: ' → ' }), value(prop, to)),
  note ? h('small', { textContent: note }) : null);

const MAX_LISTED = 40;
function interactions(rec) {
  if (!rec?.entries.length) return [h('p', { className: 'hint', textContent: 'Hover, click or type in the component. Whatever changes is listed here.' })];
  return rec.entries.map((e) => h('article', { className: 'entry' },
    h('h2', {}, title(e), e.el ? h('code', { textContent: e.el }) : null),
    ...e.styles.slice(0, MAX_LISTED).map((s) => h('div', { className: 'target' },
      s.el !== e.el ? h('code', { textContent: s.el }) : null,
      ...s.rows.map(([p, c]) => change(p, c.from, c.to, describeTiming(c))))),
    ...e.other.slice(0, MAX_LISTED).map((o) => h('div', { className: 'target' }, h('code', { textContent: o.el }), describeOther(o))),
    e.styles.length > MAX_LISTED || e.other.length > MAX_LISTED ? h('p', { className: 'hint', textContent: 'More elements changed than are listed here.' }) : null,
    e.toggles ? h('p', { className: 'hint', textContent: 'Doing it again reverses this.' }) : null,
    e.undoneBy ? h('p', { className: 'hint', textContent: `Reversed by ${e.undoneBy}.` }) : null));
}

function describeOther(o) {
  if (o.kind === 'attr' || o.kind === 'text') return change(o.kind === 'text' ? 'text' : o.prop, o.from, o.to);
  const what = { added: 'Added to the page', removed: 'Removed from the page', shown: 'Became visible', 'pseudo-added': 'Appears', 'pseudo-removed': 'Disappears' }[o.kind];
  const extra = [o.after ? `after ${o.after}ms` : '', o.outside ? (o.certain ? 'outside the component' : 'outside the component, possibly related') : ''].filter(Boolean).join(', ');
  return h('div', { className: 'change' }, h('span', { textContent: extra ? `${what}, ${extra}` : what }));
}

const animations = (list) => list.length
  ? [rows(list.map((a) => [a.name, `${a.el}, ${a.duration}ms ${a.easing}, ${a.iterations === 'infinite' ? 'loops' : `runs ${a.iterations}×`}`]))]
  : [h('p', { className: 'hint', textContent: 'No keyframe animations on this component so far. Transitions are listed with each interaction.' })];

// ---------- Start ----------

if (pinned) useTab(pinned);
else {
  windowId = (await chrome.windows.getCurrent()).id;
  const [tab] = await chrome.tabs.query({ active: true, windowId });
  if (tab) useTab(tab.id);
}
globalThis.__facetCost = () => session()?.rec?.cost; // read by the tests
