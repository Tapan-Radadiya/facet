// Records what a component does while it is used normally. It never blocks or
// changes page events. Each interaction is compared with the component at rest.
(() => {
  if (globalThis.__facetRecorder?.alive()) return;

  const MAX_ELEMENTS = 600;
  const MAX_ADDED = 80;      // elements described inside something that appeared
  const QUIET_MS = 120;      // no changes for this long counts as settled
  const MAX_SETTLE_MS = 2500;
  const IDLE_MS = 1000;      // changes this long after any input are the page's own

  const four = (a, b = '') => ['top', 'right', 'bottom', 'left'].map((s) => `${a}-${s}${b}`);
  const RADII = ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map((c) => `border-${c}-radius`);
  const PROPS = [
    'display', 'position', 'z-index', 'float', 'visibility', 'opacity', 'overflow-x', 'overflow-y',
    'flex-direction', 'flex-wrap', 'flex-grow', 'flex-shrink', 'flex-basis', 'justify-content', 'align-items', 'align-self', 'align-content', 'justify-items', 'justify-self',
    'row-gap', 'column-gap', 'grid-template-columns', 'grid-template-rows', 'grid-column-start', 'grid-column-end', 'grid-row-start', 'grid-row-end', 'grid-auto-flow', 'grid-auto-rows', 'grid-auto-columns', 'order',
    'width', 'height', 'min-width', 'max-width', 'min-height', 'max-height', 'aspect-ratio', 'box-sizing', 'object-fit',
    'top', 'right', 'bottom', 'left', ...four('margin'), ...four('padding'),
    'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-align', 'text-transform',
    'white-space-collapse', 'text-wrap-mode', 'text-overflow', 'color', 'text-decoration-line', 'text-decoration-color', 'text-underline-offset', 'text-shadow', 'list-style-type',
    'background-color', 'background-image', 'background-position', 'background-size', 'background-repeat', 'background-clip',
    ...four('border', '-width'), ...four('border', '-style'), ...four('border', '-color'), ...RADII,
    'outline-width', 'outline-style', 'outline-color', 'outline-offset', 'box-shadow', 'filter', 'backdrop-filter', 'clip-path', 'mix-blend-mode',
    'transform', 'translate', 'rotate', 'scale', 'transform-origin', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dashoffset', 'cursor', 'pointer-events',
  ];
  const INHERITED = new Set(['visibility', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing',
    'text-align', 'text-transform', 'white-space-collapse', 'text-wrap-mode', 'color', 'text-shadow', 'list-style-type', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dashoffset', 'cursor', 'pointer-events']);
  // These follow from layout, so they only count when something explicitly set them.
  const LAYOUT = new Set(['width', 'height', 'top', 'right', 'bottom', 'left', 'transform-origin', 'grid-template-columns', 'grid-template-rows', ...four('margin')]);
  const FROM_COLOR = new Set([...four('border', '-color'), 'outline-color', 'text-decoration-color']);
  const QUADS = [['margin', four('margin')], ['padding', four('padding')], ['border-width', four('border', '-width')],
    ['border-style', four('border', '-style')], ['border-color', four('border', '-color')], ['border-radius', RADII]];
  const KEYS = new Set(['Enter', ' ', 'Escape', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']);
  const SKIP = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TEMPLATE', 'NOSCRIPT', 'HEAD', 'FACET-OVERLAY']);

  const UNITS = /%|fr\b|calc|min\(|max\(|clamp/;
  // Sizes as written (50%, 1fr, auto) rather than the pixels they came to here.
  const AUTHORED = ['width', 'height', 'min-width', 'max-width', 'min-height', 'max-height', 'flex-basis', 'top', 'right', 'bottom', 'left',
    'grid-template-columns', 'grid-template-rows', ...four('margin'), ...four('padding')];
  const WIDTH_QUERY = /width|orientation|aspect-ratio/;

  let post = () => {};
  let S = null; // the current recording
  let raf = 0;

  // ---------- Elements ----------

  const parentOf = (el) => el.parentElement || (el.getRootNode() instanceof ShadowRoot ? el.getRootNode().host : null);
  const kidsOf = (el) => [...(el.shadowRoot?.children ?? []), ...el.children].filter((c) => !SKIP.has(c.tagName));
  const within = (el, root) => { for (let n = el; n; n = parentOf(n)) if (n === root) return true; return false; };
  const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  const nameOf = (el) => el.localName + (el.id ? `#${el.id}` : [...el.classList].slice(0, 2).map((c) => `.${c}`).join(''));

  function pathOf(el) {
    if (S.paths.has(el)) return S.paths.get(el);
    const parent = parentOf(el);
    if (el !== S.root && parent && !S.segments.has(el)) {
      // Name all siblings in one go; one at a time is slow for long lists.
      const groups = new Map();
      for (const k of kidsOf(parent)) { const n = nameOf(k); if (!groups.has(n)) groups.set(n, []); groups.get(n).push(k); }
      for (const [n, g] of groups) g.forEach((k, i) => { if (!S.segments.has(k)) S.segments.set(k, g.length > 1 ? `${n}:nth(${i + 1})` : n); });
    }
    let p = (el !== S.root && S.segments.get(el)) || nameOf(el);
    if (el !== S.root && parent) {
      if (within(parent, S.root) && parent !== S.root) p = `${pathOf(parent)} > ${p}`;
    }
    S.paths.set(el, p); // named once, so a class added later doesn't rename it
    return p;
  }

  function elementsOf(root) {
    const out = [];
    const walk = (el) => {
      if (out.length >= MAX_ELEMENTS) { S.capped = true; return; }
      out.push(el);
      if (el.localName !== 'svg' || el === root) kidsOf(el).forEach(walk);
    };
    walk(root);
    return out;
  }

  const isField = (el) => el.matches('input, textarea, select') || el.isContentEditable;

  // Typed text can be echoed elsewhere in a component, so remove it from everything captured.
  // Echoes may differ in spacing or be escaped, and long drafts can be shown in part.
  const TYPED = '[typed text]';
  const flatten = (v) => v.replace(/\s+/g, ' ').trim();
  function patternFor(v) {
    const text = v.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&').replace(/&/g, '&(?:amp;)?').replace(/</g, '(?:<|&lt;)').replace(/>/g, '(?:>|&gt;)').replace(/"/g, '(?:"|&quot;)').replace(/ /g, '(?:\\s|&nbsp;)+');
    // A word or two letters long would otherwise match inside other words.
    return new RegExp(v.length < 4 ? `(?<![\\w-])${text}(?![\\w-])` : text, 'gu');
  }
  function redact(s) {
    if (!S.typed.length || !s) return s;
    for (const t of S.typed) s = s.replace(t.pattern, TYPED);
    return s;
  }
  function redactText(s) {
    const v = flatten(s);
    return v.length >= 6 && S.typed.some((t) => t.value.includes(v)) ? TYPED : redact(s);
  }
  function noteTyped() {
    const known = new Set(S.typed.map((t) => t.value));
    const add = (v) => {
      v = flatten(v);
      if (v.length < 2 || known.has(v)) return;
      known.add(v);
      // While someone types, each value extends the one before.
      S.typed = S.typed.filter((t) => t.value.length < 4 || !v.startsWith(t.value));
      S.typed.push({ value: v, pattern: patternFor(v) });
    };
    for (const f of S.fields) {
      if (f.matches('input[type=checkbox], input[type=radio], input[type=range], input[type=button], input[type=submit], input[type=reset], select')) continue;
      const text = (f.isContentEditable ? f.textContent : f.value) ?? '';
      add(text);
      for (const part of f.isContentEditable ? [...f.children].map((c) => c.textContent) : text.split('\n')) if (part.trim().length > 3) add(part);
    }
    S.typed.sort((a, b) => b.value.length - a.value.length);
    if (S.typed.length > 60) S.typed.length = 60;
  }
  // What someone wrote in an editor is theirs, not part of the design.
  const inEditor = (el) => !!el?.isContentEditable && !!parentOf(el)?.isContentEditable;
  // The blinking line some editors draw themselves.
  const isCaret = (el) => el.offsetWidth <= 2 && el.offsetHeight <= 60 && !el.textContent && S.writable
    && /absolute|fixed/.test(getComputedStyle(el).position);

  const ownText = (el) => (isField(el) ? '' : redactText(
    [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join(' ').replace(/\s+/g, ' ').trim()));

  function attrsOf(el) {
    const out = {};
    for (const { name, value } of el.attributes) {
      if (name === 'style' || name === 'value' || name.startsWith('on')) continue;
      out[name] = clip(redact(value), /^(src|href)$/.test(name) ? 2000 : 200);
    }
    if ('open' in el && typeof el.open === 'boolean' && el.open) out.open = '';
    if (el.matches('input[type=checkbox], input[type=radio]')) out[':checked'] = String(el.checked);
    if (el.matches('input[type=range], progress, meter')) out[':value'] = String(el.value);
    return out;
  }

  // ---------- Snapshots ----------

  // Newer Chrome versions report flex-start as flow-start, which isn't usable in a stylesheet yet.
  const read = (cs) => PROPS.map((p) => { const v = cs.getPropertyValue(p); return v.startsWith('flow-') && /^(justify|align)-/.test(p) ? v.replace(/^flow-(?=start|end)/, 'flex-') : v; });
  function readPseudo(el, which) {
    const cs = getComputedStyle(el, which);
    const content = cs.content;
    return content === 'none' || content === 'normal' ? null : [...read(cs), content];
  }
  const one = (el) => ({
    parent: parentOf(el), attrs: attrsOf(el), text: ownText(el),
    style: read(getComputedStyle(el)), '::before': readPseudo(el, '::before'), '::after': readPseudo(el, '::after'),
  });
  function snapshot() {
    const map = new Map();
    for (const el of elementsOf(S.root)) map.set(el, one(el));
    for (const el of S.near) if (el.isConnected) map.set(el, one(el));
    return map;
  }

  function diff(a, b) {
    const out = [];
    for (const [el, now] of b) {
      const was = a.get(el);
      if (!was) {
        if (!b.has(now.parent) || a.has(now.parent)) out.push({ kind: 'added', node: el });
        continue;
      }
      for (const part of ['style', '::before', '::after']) {
        const x = was[part], y = now[part];
        const pseudo = part === 'style' ? '' : part;
        if (!x && !y) continue;
        if (!x || !y) { out.push({ kind: x ? 'pseudo-removed' : 'pseudo-added', node: el, pseudo, styles: x ? null : setStyles(y, null) }); continue; }
        for (let i = 0; i < y.length; i++) {
          if (x[i] !== y[i]) out.push({ kind: 'style', node: el, pseudo, prop: PROPS[i] ?? 'content', from: x[i], to: y[i] });
        }
      }
      for (const n of new Set([...Object.keys(was.attrs), ...Object.keys(now.attrs)])) {
        if (was.attrs[n] !== now.attrs[n]) out.push({ kind: 'attr', node: el, prop: n, from: was.attrs[n] ?? null, to: now.attrs[n] ?? null });
      }
      if (was.text !== now.text) out.push({ kind: 'text', node: el, from: clip(was.text, 120), to: clip(now.text, 120) });
    }
    for (const [el, was] of a) {
      if (!b.has(el) && b.has(was.parent)) out.push({ kind: 'removed', node: el });
    }
    return out;
  }

  // ---------- Base styles and markup, for rebuilding ----------

  function initialValues() {
    const host = document.createElement('facet-overlay');
    host.style.cssText = 'all:initial!important;position:fixed!important;visibility:hidden!important';
    const div = document.createElement('div');
    div.style.cssText = 'all:initial';
    host.attachShadow({ mode: 'closed' }).append(div);
    document.documentElement.append(host);
    const values = read(getComputedStyle(div));
    host.remove();
    return values;
  }

  // Values that differ from CSS defaults and aren't just inherited from the parent.
  function setStyles(values, parent, keepSize = false, always = []) {
    const get = (p) => values[PROPS.indexOf(p)];
    const zeroBorder = (p) => /^border-\w+-(style|color)$/.test(p) && get(p.replace(/(style|color)$/, 'width')) === '0px';
    const rows = [];
    PROPS.forEach((p, i) => {
      const v = values[i];
      if (always.includes(p) && !(p === 'letter-spacing' && v === 'normal')) { rows.push([p, v]); return; }
      if (p === 'transform-origin' || (p === 'width' || p === 'height' ? !keepSize : false)) return;
      if (['top', 'right', 'bottom', 'left'].includes(p) && (get('position') === 'static' || (get('position') === 'relative' && v === '0px'))) return;
      if (zeroBorder(p) || (p.startsWith('outline') && get('outline-style') === 'none')) return;
      if (FROM_COLOR.has(p) && !p.startsWith('border') && v === get('color')) return;
      if (parent && INHERITED.has(p) ? v === parent[i] : v === S.initial[i]) return;
      if (/^min-/.test(p) && (v === 'auto' || v === '0px')) return;
      rows.push([p, v]);
    });
    if (values.length > PROPS.length) rows.unshift(['content', values[PROPS.length]]);
    return shorthand(rows);
  }

  function shorthand(rows) {
    for (const [short, longs] of QUADS) {
      const four = longs.map((l) => rows.find((r) => r[0] === l));
      if (four.some((r) => !r)) continue;
      const v = four.map((r) => r[1]);
      if (v[3] === v[1]) { v.pop(); if (v[2] === v[0]) { v.pop(); if (v[1] === v[0]) v.pop(); } }
      rows = rows.filter((r) => !longs.includes(r[0]) || r === four[0]).map((r) => (r === four[0] ? [short, v.join(' ')] : r));
    }
    for (const [short, a, b] of [['gap', 'row-gap', 'column-gap'], ['overflow', 'overflow-x', 'overflow-y']]) {
      const x = rows.find((r) => r[0] === a), y = rows.find((r) => r[0] === b);
      if (x && y && x[1] === y[1]) rows = rows.filter((r) => r !== y).map((r) => (r === x ? [short, x[1]] : r));
    }
    return rows;
  }

  // Four equal sides become one shorthand row.
  function collapse(rows, sig) {
    for (const [short, longs] of QUADS) {
      const hit = longs.map((l) => rows.findIndex((r) => r[0] === l));
      if (hit.some((i) => i < 0) || new Set(hit.map((i) => sig(rows[i][1]))).size > 1) continue;
      const first = rows[hit[0]];
      rows = rows.filter((r) => !longs.includes(r[0]) || r === first).map((r) => (r === first ? [short, ...r.slice(1)] : r));
    }
    return rows;
  }

  // Swaps in sizes as authored. Sizes that just follow from the content are left out.
  function authored(el, values) {
    const map = el.computedStyleMap?.();
    if (!map) return values;
    values = [...values];
    const g = gen(pathOf(el));
    if (S.animated.size) PROPS.forEach((p, i) => { if (S.animated.has(`${g}||${p}`)) values[i] = S.initial[i]; });
    for (const p of AUTHORED) {
      const i = PROPS.indexOf(p);
      let v;
      try { v = String(map.get(p) ?? ''); } catch { continue; }
      if (v === 'auto') values[i] = S.initial[i] === '0px' && !p.startsWith('margin') ? S.initial[i] : p.startsWith('margin') || p === 'flex-basis' ? 'auto' : S.initial[i];
      else if (UNITS.test(v) || !v.includes('px') || p.startsWith('grid')) values[i] = v || values[i];
      else if (/^(width|height)$/.test(p)) values[i] = v;
    }
    // Sizes tied to the window (68vw) come back in px, so look the original up.
    for (const r of S.viewport) {
      const props = [...r.style].filter((p) => AUTHORED.includes(p) && /v[wh]/.test(r.style.getPropertyValue(p)));
      if (!props.length || !matches(el, r.sel)) continue;
      for (const p of props) {
        const i = PROPS.indexOf(p), v = resolve(r.style.getPropertyValue(p), el);
        if (Math.abs(toPx(v) - parseFloat(values[i])) < 0.6) values[i] = v;
      }
    }
    return values;
  }
  function pictureOf(el) {
    let src = el.currentSrc || el.src;
    try { // image proxies carry the original address
      const u = new URL(src, document.baseURI), inner = u.searchParams.get('url');
      src = inner && /^(https?:|\/)/.test(inner) ? new URL(inner, u).href : u.href;
    } catch { /* keep as is */ }
    return { src: src.startsWith('data:') ? `${src.slice(0, 40)}… (embedded image)` : clip(src, 1500), natural: [el.naturalWidth, el.naturalHeight] };
  }
  // What shows behind the component, since its own background is often transparent.
  function backdropOf(el) {
    for (let n = parentOf(el); n; n = parentOf(n)) {
      const cs = getComputedStyle(n);
      if (cs.backgroundImage !== 'none') return clip(`${cs.backgroundImage} ${cs.backgroundColor}`, 300);
      if (!/^rgba\(.*, 0\)$|^transparent$/.test(cs.backgroundColor)) return cs.backgroundColor;
    }
    return 'rgb(255, 255, 255)';
  }
  const KEEP_ATTRS = ['type', 'role', 'href', 'src', 'alt', 'placeholder', 'data-placeholder', 'disabled', 'tabindex', 'for', 'name', 'min', 'max', 'step', 'multiple', ':value', ':checked'];
  // An icon that looks right on its own: what the stylesheet sets is written into the markup.
  const PAINT = ['fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'stroke-dasharray', 'fill-rule', 'opacity'];
  const PAINT_DEFAULT = { fill: 'rgb(0, 0, 0)', stroke: 'none', 'stroke-width': '1px', 'stroke-linecap': 'butt', 'stroke-linejoin': 'miter', 'stroke-dasharray': 'none', 'fill-rule': 'nonzero', opacity: '1' };
  function iconOf(svg) {
    const copy = svg.cloneNode(true);
    const visit = (from, to, above) => {
      const cs = getComputedStyle(from), now = {};
      for (const p of PAINT) {
        now[p] = cs.getPropertyValue(p) || PAINT_DEFAULT[p];
        const same = p === 'opacity' ? now[p] === '1' : now[p] === (above ?? PAINT_DEFAULT)[p];
        to.removeAttribute(p);
        if (!same && !(p === 'opacity' && !above)) to.setAttribute(p, /^(fill|stroke)$/.test(p) && now[p] === cs.color ? 'currentColor' : now[p]);
      }
      for (const a of ['class', 'style']) to.removeAttribute(a);
      for (const { name } of [...to.attributes]) if (/^(on|data-|aria-)/.test(name)) to.removeAttribute(name);
      [...from.children].forEach((k, i) => to.children[i] && visit(k, to.children[i], now));
    };
    if (svg.querySelectorAll('*').length > 80) return copy.outerHTML;
    visit(svg, copy, null);
    if (!copy.hasAttribute('width') && svg.clientWidth) { copy.setAttribute('width', svg.clientWidth); copy.setAttribute('height', svg.clientHeight); }
    copy.querySelectorAll('script').forEach((n) => n.remove());
    return copy.outerHTML.replace(/(\d+\.\d{3})\d+/g, '$1');
  }
  // Inside the component only compared elements are described; anything else gets a small allowance.
  function baseOf(el, snap, parentStyle = null, depth = 0, room = { left: MAX_ADDED }) {
    const s = snap.get(el) ?? one(el);
    const svg = el.localName === 'svg';
    const typed = !svg && isField(el) && !el.matches('select') && !!flatten((el.isContentEditable ? el.textContent : el.value) ?? '') && !el.matches('input[type=checkbox], input[type=radio], input[type=button], input[type=submit], input[type=reset], input[type=range]');
    const mine = inEditor(el);
    // Of a draft in an editor only the first paragraph's styling matters.
    const every = svg || (typed && mine) ? [] : typed ? kidsOf(el).slice(0, 1) : kidsOf(el);
    const used = depth > 60 ? [] : every.filter((k) => (snap.has(el) ? snap.has(k) : room.left-- > 0));
    const more = every.length === used.length ? 0
      : every.filter((k) => !used.includes(k)).reduce((n, k) => n + 1 + k.querySelectorAll('*').length, 0);
    const kids = used.map((k) => baseOf(k, snap, s.style, depth + 1, room));
    const own = authored(el, s.style);
    const image = el.localName === 'img' && el.currentSrc + el.src ? pictureOf(el) : null;
    const node = {
      name: nameOf(el), path: pathOf(el), text: typed && !every.length ? TYPED : clip(s.text, 400), image, caret: !svg && isCaret(el),
      size: el.offsetWidth === undefined ? [el.clientWidth, el.clientHeight] : [el.offsetWidth, el.offsetHeight],
      attrs: (typed && mine ? [] : Object.entries(s.attrs)).filter(([n]) => (KEEP_ATTRS.includes(n) && !(image && n === 'src')) || n.startsWith('aria-')).map(([n, v]) => [n.replace(':', ''), n === 'src' || n === 'href' ? v : clip(v, 120)]),
      styles: setStyles(own, parentStyle, true, s.text || (isField(el) && !el.isContentEditable) ? ['font-family', 'font-size', 'font-weight', 'line-height', 'letter-spacing'] : []),
      before: s['::before'] && setStyles(s['::before'], s.style, true),
      after: s['::after'] && setStyles(s['::after'], s.style, true),
      svg: svg ? clip(redact(iconOf(el).replace(/\s+/g, ' ')), 1500) : '',
      kids, more,
    };
    return node;
  }

  // ---------- Stylesheet rules that react to a state ----------

  const STATE = /(?<!\\):(hover|active|focus-visible|focus-within|focus)(?![\w-])/;

  // Splits at the top level only, ignoring anything in brackets or quotes.
  // Returns parts and separators alternately: [part, separator, part, ...].
  function split(sel, isBreak) {
    const out = [];
    let cur = '', depth = 0, quote = '';
    for (let i = 0; i < sel.length; i++) {
      const c = sel[i];
      if (c === '\\') { cur += c + (sel[++i] ?? ''); continue; }
      if (quote) { if (c === quote) quote = ''; }
      else if (c === '"' || c === "'") quote = c;
      else if (c === '(' || c === '[') depth++;
      else if (c === ')' || c === ']') depth--;
      else if (!depth && isBreak(c)) { out.push(cur, c); cur = ''; continue; }
      cur += c;
    }
    return [...out, cur];
  }
  const splitList = (s) => split(s, (c) => c === ',').filter((_, i) => i % 2 === 0).map((p) => p.trim());

  const noNot = (s) => s.replace(/:not\([^()]*\)/g, (n) => ' '.repeat(n.length));
  // The element whose hover (or focus) a selector depends on: `.row` in `.card:is(:where(.row):hover *)`.
  function ownerOf(sel) {
    let owner = '';
    for (const part of split(sel, (c) => /[\s>+~]/.test(c))) {
      owner += part;
      if (!STATE.test(noNot(part))) continue;
      let depth = 0, open = -1, flat = '';
      const groups = [];
      for (let i = 0; i < part.length; i++) {
        if (part[i] === '\\') { if (!depth) flat += '  '; i++; continue; }
        if (part[i] === '(' && !depth++) open = i;
        else if (part[i] === ')' && !--depth) groups.push([/:([\w-]+)$/.exec(part.slice(0, open))?.[1], part.slice(open + 1, i)]);
        else if (!depth) flat += part[i];
      }
      if (STATE.test(flat)) return owner;
      const inner = groups.find(([name, text]) => ['is', 'where', 'matches', '-webkit-any'].includes(name) && STATE.test(noNot(text)));
      return inner ? ownerOf(splitList(inner[1]).find((s) => STATE.test(noNot(s)))) : owner;
    }
    return owner;
  }

  // ---------- Working out values ----------

  // Replaces var(--x) with its value on this element. own: what the same rule sets itself, which comes first.
  function resolve(text, el, own = null, depth = 0) {
    const i = text.indexOf('var(');
    if (i < 0 || depth > 40) return text;
    let end = i + 4, level = 1;
    while (end < text.length && level) { if (text[end] === '(') level++; if (text[end] === ')') level--; end++; }
    const [raw, ...fallback] = split(text.slice(i + 4, end - 1), (c) => c === ',').filter((_, k) => k % 2 === 0);
    const name = raw.trim();
    // var(--x,) asks for nothing at all when --x is missing.
    const spare = fallback.join(',').trim() || (/^[^,(]*,\s*$/.test(text.slice(i + 4, end - 1)) ? ' ' : 'unset');
    let value;
    if (own?.has(name)) value = resolve(own.get(name), el, new Map([...own].filter(([k]) => k !== name)), depth + 1);
    else value = getComputedStyle(el).getPropertyValue(name).trim();
    // Minified CSS leaves out spaces around var(), which the value may need.
    const before = text.slice(0, i), after = text.slice(end);
    return resolve(`${before}${/[\w)%]$/.test(before) ? ' ' : ''}${value || spare}${/^[\w(#%.]/.test(after) ? ' ' : ''}${after}`, el, own, depth + 1);
  }
  // A length in px, if it can be worked out without layout.
  function toPx(text) {
    const root = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const s = text.replace(/(-?[\d.]+)(rem|[dsl]?vw|[dsl]?vh)\b/g, (_, n, unit) => `${n * (unit === 'rem' ? root : (unit.endsWith('w') ? innerWidth : innerHeight) / 100)}px`);
    try { return CSSNumericValue.parse(s).to('px').value; } catch { return NaN; }
  }
  function settle(value, el, own) {
    let v = resolve(value, el, own).replace(/\s{2,}/g, ' ').trim();
    // Tailwind stacks empty shadows; only the real ones matter.
    if (v.includes('0 0 #0000')) v = split(v, (c) => c === ',').filter((x, i) => i % 2 === 0 && !/^\s*0 0 #0000\s*$/.test(x)).map((x) => x.trim()).join(', ') || 'none';
    if (!/^calc\(|rem$/.test(v) || /%|v[wh]/.test(v)) return v;
    const n = toPx(v);
    return Number.isFinite(n) ? `${Math.round(n * 100) / 100}px` : v;
  }

  // Shortens a list of declarations without cutting one in half.
  function cutDeclarations(list, room) {
    const out = [];
    for (const d of list) { if (d.length + 2 > room) return `${out.join('; ')}${out.length ? '; ' : ''}/* more not shown */`; out.push(d); room -= d.length + 2; }
    return `${out.join('; ')};`;
  }
  // A state rule with its variables worked out for an element it applies to.
  function clear(r, el) {
    if (r.clear) return;
    const all = split(r.style.cssText, (c) => c === ';').filter((_, i) => i % 2 === 0)
      .map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]).filter(([p]) => p);
    const own = new Map(all.filter(([p]) => p.startsWith('--')));
    const real = all.filter(([p]) => !p.startsWith('--'));
    const rows = real.length ? real.map(([p, v]) => `${p}: ${settle(v, el, own)}`) : all.map(([p, v]) => `${p}: ${v}`);
    r.clear = `${r.head} { ${cutDeclarations(rows, 500)} }`;
  }

  const joinWhen = (when, cond) => (!when ? `@media ${cond}` : /,/.test(when + cond) || !when.startsWith('@media') ? `${when} @media ${cond}` : `${when} and ${cond}`);
  // Pieces of native controls that only the stylesheet can tell us about.
  const PART = /::(-webkit-slider-thumb|-webkit-slider-runnable-track|placeholder|marker|file-selector-button|-webkit-progress-bar|-webkit-progress-value|-webkit-scrollbar(?:-thumb|-track)?)/;
  function collectRules() {
    const rules = [];
    const add = (rule, selector, when) => {
      if (!STATE.test(selector)) return;
      for (const full of splitList(selector)) {
        const m = STATE.exec(full.replace(/:not\([^()]*\)/g, (n) => ' '.repeat(n.length)));
        if (!m) continue;
        const pseudo = /::?(before|after)\b/.exec(full);
        const sel = full.replace(/::?(before|after)\b/, '');
        const owner = ownerOf(sel);
        rules.push({
          sel, owner, pseudo: pseudo ? `::${pseudo[1]}` : '', state: m[1].startsWith('focus') ? 'focus' : m[1],
          props: new Set(rule.style), style: rule.style, used: false,
          head: `${when ? `${when} ` : ''}${full}`,
          text: `${when ? `${when} ` : ''}${full} { ${clip(rule.style.cssText, 500)} }`,
        });
      }
    };
    // Rules for certain screen sizes, whether or not they apply right now.
    const responsive = (list, when, parent) => {
      for (const r of list) {
        const sel = r instanceof CSSStyleRule ? (!parent ? r.selectorText : r.selectorText.includes('&') ? r.selectorText.replaceAll('&', `:is(${parent})`) : `:is(${parent}) ${r.selectorText}`) : parent;
        if (sel && r.style?.length && !STATE.test(sel)) S.media.push({ when, sel, style: r.style });
        if (r.cssRules?.length) responsive(r.cssRules, r instanceof CSSMediaRule ? joinWhen(when, r.conditionText) : when, sel);
      }
    };
    const walk = (list, parent, when) => {
      for (const r of list) {
        let sel = parent, w = when;
        if (r instanceof CSSStyleRule) {
          sel = !parent ? r.selectorText
            : r.selectorText.includes('&') ? r.selectorText.replaceAll('&', `:is(${parent})`)
            : splitList(r.selectorText).map((s) => `:is(${parent}) ${s}`).join(', ');
          if (r.style.length) {
            add(r, sel, when);
            if (PART.test(sel)) S.parts.push({ sel, style: r.style, when });
            if (!STATE.test(sel) && !/::/.test(sel)) {
              if (!WIDTH_QUERY.test(when)) S.plain.push({ sel, style: r.style });
              if (/\dv[wh]|\d[dsl]v[wh]/.test(r.style.cssText)) S.viewport.push({ sel, style: r.style });
            }
          }
        } else if (r instanceof CSSMediaRule) {
          // Rules nested in a size rule were already gathered with it.
          if (WIDTH_QUERY.test(r.conditionText) && !WIDTH_QUERY.test(when)) responsive(r.cssRules, joinWhen(when, r.conditionText), parent);
          if (!matchMedia(r.conditionText).matches) continue;
          w = joinWhen(when, r.conditionText);
        } else if (r instanceof CSSSupportsRule && !CSS.supports(r.conditionText)) continue;
        else if (globalThis.CSSContainerRule && r instanceof CSSContainerRule) responsive(r.cssRules, `@container ${r.conditionText}`, parent);
        else if (r instanceof CSSImportRule) { sheet(r.styleSheet); continue; }
        if (r.cssRules) walk(r.cssRules, sel, w);
      }
    };
    const sheet = (s) => {
      if (!s || s.disabled) return;
      try { walk(s.cssRules, '', ''); } catch { S.unreadable.add(s.href ?? 'an inline stylesheet'); }
    };
    const roots = [document, ...elementsOf(S.root).map((e) => e.shadowRoot).filter(Boolean)];
    if (S.root.getRootNode() instanceof ShadowRoot) roots.push(S.root.getRootNode());
    for (const r of roots) { [...r.styleSheets].forEach(sheet); [...r.adoptedStyleSheets].forEach(sheet); }
    return rules;
  }

  const matches = (el, sel) => { try { return el.matches(sel); } catch { return false; } };

  // Which state rule set this property, and on whose state does it depend?
  function explain(c) {
    if (c.kind !== 'style' && !c.pseudo) return null;
    let found = null;
    for (const r of S.rules) {
      if (r.pseudo !== (c.pseudo || '') || (c.prop && !r.props.has(c.prop)) || !matches(c.node, r.sel)) continue;
      found = r;
    }
    if (!found && c.kind === 'style') {
      // A state can also act through a custom property on the element or an ancestor.
      for (const r of S.rules) {
        if (![...r.props].some((p) => p.startsWith('--'))) continue;
        for (let n = c.node; n; n = parentOf(n)) if (matches(n, r.sel)) { found = r; break; }
      }
    }
    if (!found) return null;
    found.used = true;
    clear(found, c.node);
    let owner = null;
    for (let n = c.node; n && !owner; n = parentOf(n)) {
      if (matches(n, found.owner)) owner = n;
      else for (const s of parentOf(n)?.children ?? []) if (matches(s, found.owner)) { owner = s; break; }
    }
    return { rule: found, owner: owner ?? S.root };
  }

  // "Dim every card in a hovered row, but not the one under the pointer": find the second half.
  function exceptionFor(c) {
    if (c.why.owner === c.node) return null;
    const strip = (s) => s.replace(/(?<!\\):(hover|active|focus-visible|focus-within|focus)(?![\w-])/g, ':not(#_)');
    for (const r of S.rules) {
      if (r === c.why.rule || r.state !== c.why.rule.state || r.pseudo !== (c.pseudo || '') || !r.props.has(c.prop) || r.owner !== r.sel) continue;
      if (!matches(c.node, strip(r.sel))) continue;
      const v = settle(r.style.getPropertyValue(c.prop), c.node);
      if (v === c.to) continue;
      r.used = true;
      clear(r, c.node);
      return { value: v, rule: r.clear };
    }
    return null;
  }

  // Which state rules could apply here. Slow with a big stylesheet, so not repeated for every interaction.
  // A rule's declarations with variables worked out, always as separate sides (padding-top, ...).
  const scratch = document.createElement('div');
  const physical = (p) => p.replace(/^inset-(inline|block)-/, '$1-').replace(/inline-start/, 'left').replace(/inline-end/, 'right').replace(/block-start/, 'top').replace(/block-end/, 'bottom');
  function declared(style, el, own) {
    const out = new Map();
    let from = style;
    if (style.cssText.includes('var(')) {
      scratch.style.cssText = split(style.cssText, (c) => c === ';').filter((d, i) => i % 2 === 0 && !d.trim().startsWith('--')).map((d) => {
        const at = d.indexOf(':');
        return at < 0 ? '' : `${d.slice(0, at)}: ${settle(d.slice(at + 1).trim(), el, own)}`;
      }).join(';');
      from = scratch.style;
    }
    // `background: red` also resets nine other properties, which only adds noise here.
    const filler = (p, v) => /^border-image/.test(p) || (v === 'initial' && /^background-(position|size|repeat|attachment|origin|clip)/.test(p));
    for (const p of from) { const v = from.getPropertyValue(p) === 'initial' && p === 'background-image' ? 'none' : from.getPropertyValue(p); if (v && !p.startsWith('--') && !filler(p, v)) out.set(physical(p), settle(v, el, own)); }
    return out;
  }

  const custom = (st) => [...st].filter((p) => p.startsWith('--'));
  // Many sites change spacing by redefining a variable at each screen size, so rules like
  // `gap: var(--space)` give different results without being size rules themselves.
  function variablesBySize() {
    const above = [];
    for (let n = S.root; n; n = parentOf(n)) above.unshift(n);
    const place = (sel) => {
      const hits = above.filter((n) => matches(n, sel));
      try { hits.push(...[...S.root.querySelectorAll(sel)].filter((n) => S.rest.has(n))); } catch { /* not a selector we can test */ }
      return hits;
    };
    const names = new Set(), sized = [];
    for (const m of S.media) {
      if (!m.when.startsWith('@media')) continue;
      const vars = custom(m.style);
      const hits = vars.length ? place(m.sel) : [];
      if (!hits.length) continue;
      vars.forEach((v) => names.add(v));
      sized.push({ when: m.when, style: m.style, vars, hits });
    }
    if (!names.size) return null;
    // Variables built from those change with them.
    const base = [];
    const withVars = S.plain.map((r) => ({ r, vars: custom(r.style) })).filter((x) => x.vars.length);
    for (let more = true, i = 0; more && i < 6; i++) {
      more = false;
      for (const { r, vars } of withVars) for (const v of vars) if (!names.has(v) && [...names].some((n) => new RegExp(`var\\(\\s*${n}\\s*[,)]`).test(r.style.getPropertyValue(v)))) { names.add(v); more = true; }
    }
    for (const { r, vars } of withVars) if (vars.some((v) => names.has(v))) { const hits = place(r.sel); if (hits.length) base.push({ style: r.style, vars, hits }); }

    const root = parseFloat(getComputedStyle(document.documentElement).fontSize);
    const limits = (when) => {
      let low = 0, high = Infinity;
      for (const [, kind, n, unit] of when.matchAll(/(min-width:|max-width:|width\s*>=?|width\s*<=?)\s*([\d.]+)(px|r?em)/g)) {
        const px = n * (unit === 'px' ? 1 : unit === 'em' ? 16 : root);
        if (/min|>/.test(kind)) low = Math.max(low, px); else high = Math.min(high, px);
      }
      return [low, high];
    };
    // The raw definitions that hold for an element at a screen size. when '' means before any size rule.
    const cache = new Map();
    const at = (when, el) => {
      const key = cache.get(el) ?? cache.set(el, new Map()).get(el);
      if (key.has(when)) return key.get(when);
      const [low, high] = limits(when), width = low || (Number.isFinite(high) ? high : 0);
      const on = (w) => { if (w === when) return true; const [a, b] = limits(w); return when !== '' && (a > 0 || b < Infinity) && width >= a && width <= b; };
      const list = [...base, ...sized.filter((x) => on(x.when))];
      const own = new Map();
      const line = [];
      for (let n = el; n; n = parentOf(n)) line.unshift(n);
      for (const n of line) for (const x of list) if (x.hits.includes(n)) for (const v of x.vars) if (names.has(v)) own.set(v, x.style.getPropertyValue(v).trim());
      key.set(when, own);
      return own;
    };
    const uses = new RegExp(`var\\(\\s*(${[...names].map((n) => n.replace(/[^\w-]/g, '\\$&')).join('|')})\\s*[,)]`);
    return { at, uses, whens: [...new Set(sized.map((x) => x.when))] };
  }

  function partStyles() {
    const fits = (el, part) => (part.includes('slider') ? el.matches('input[type=range]') : part === 'placeholder' ? !!el.placeholder : part === 'marker' ? el.matches('li, summary')
      : part.includes('scrollbar') ? (el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1) && /auto|scroll/.test(getComputedStyle(el).overflow) : part.includes('file') ? el.type === 'file' : el.localName === 'progress');
    const out = new Map();
    const list = [...S.rest.keys()].filter((el) => ['slider', 'placeholder', 'marker', 'scrollbar', 'file', 'progress'].some((k) => fits(el, k)));
    if (list.length) for (const r of S.parts) for (const one of splitList(r.sel)) {
      const m = PART.exec(one);
      if (!m) continue;
      const state = STATE.exec(noNot(one))?.[1] ?? '';
      const sel = one.replace(PART, '').replace(/(?<!\\):(hover|active|focus-visible|focus-within|focus)(?![\w-])/g, '').trim() || '*';
      for (const el of list) {
        if (!fits(el, m[1]) || !matches(el, /[\s>+~]$/.test(sel) ? `${sel}*` : sel)) continue;
        const key = `${pathOf(el)}|${m[1]}|${state}`;
        if (!out.has(key)) out.set(key, { el: pathOf(el), part: `${state ? `:${state}` : ''}::${m[1]}`, set: new Map() });
        for (const [p, v] of declared(r.style, el)) out.get(key).set.set(p, v);
      }
    }
    return [...out.values()].map((x) => ({ el: x.el, part: x.part, css: cutDeclarations(shorthand([...x.set]).map(([p, v]) => `${p}: ${v}`), 500) })).filter((x) => x.css !== ';');
  }

  function findRelevant() {
    if (!S.responsive) {
      const sizes = new Map(); // when -> element -> what it sets
      const until = performance.now() + 500;
      const switched = new Map(); // element -> properties that a size rule sets right now
      const first = (p) => S.initial[PROPS.indexOf(p)] ?? 'initial';
      const vars = variablesBySize();
      const put = (when, el, set) => {
        if (!sizes.has(when)) sizes.set(when, new Map());
        const own = sizes.get(when);
        if (!own.has(el)) own.set(el, new Map());
        for (const [p, v] of set) own.get(el).set(p, v);
      };
      const hitsOf = (sel) => { try { return [...(S.root.matches(sel) ? [S.root] : []), ...S.root.querySelectorAll(sel)].filter((n) => S.rest.has(n)); } catch { return []; } };
      if (vars) for (const r of S.plain) {
        if (performance.now() > until) break;
        if (!vars.uses.test(r.style.cssText)) continue;
        for (const el of hitsOf(r.sel)) {
          const now = declared(r.style, el), before = declared(r.style, el, vars.at('', el));
          const style = S.rest.get(el).style;
          // Skip values that another rule overrides.
          const live = [...now].filter(([p, v]) => { const i = PROPS.indexOf(p), px = toPx(v); return i < 0 || !Number.isFinite(px) || Math.abs(px - parseFloat(style[i])) < 0.6; }).map(([p]) => p);
          let last = before;
          for (const when of vars.whens) {
            const then = declared(r.style, el, vars.at(when, el));
            const rows = live.filter((p) => then.get(p) !== before.get(p) || then.get(p) !== last.get(p)).map((p) => [p, then.get(p)]).filter(([, v]) => v);
            if (!rows.length) continue;
            put(when, el, rows);
            if (!switched.has(el)) switched.set(el, new Map());
            for (const [p] of rows) if (before.get(p)) switched.get(el).set(p, before.get(p));
            last = then;
          }
        }
      }
      for (const m of S.media) {
        if (performance.now() > until) break;
        const hits = hitsOf(m.sel);
        if (!hits.length) continue;
        const on = m.when.startsWith('@media') && matchMedia(m.when.slice(7)).matches;
        for (const el of hits) {
          const set = declared(m.style, el, vars?.at(m.when, el));
          put(m.when, el, set);
          if (on) for (const p of set.keys()) { if (!switched.has(el)) switched.set(el, new Map()); if (!switched.get(el).has(p)) switched.get(el).set(p, first(p)); }
        }
      }
      // What those properties are before any size rule applies: usually the phone layout.
      if (switched.size) for (const r of S.plain) {
        if (performance.now() > until + 300) break;
        if (custom(r.style).length === r.style.length) continue;
        for (const [el, set] of switched) {
          if (!matches(el, r.sel)) continue;
          for (const [p, v] of declared(r.style, el, vars?.at('', el))) if (set.has(p)) set.set(p, v);
        }
      }
      const list = (when, own) => [...own].map(([el, set]) => ({ when, els: [pathOf(el)], css: cutDeclarations(shorthand([...set]).map(([p, v]) => `${p}: ${v}`), 600) })).filter((x) => x.css !== ';');
      S.responsive = [...(switched.size ? list('base', switched) : []), ...[...sizes].flatMap(([when, own]) => list(when, own))];
    }
    S.partStyles ??= partStyles();
    const all = elementsOf(S.root);
    let found = 0;
    for (const r of S.rules) {
      if (r.used || S.relevant.has(r) || found >= 60) continue;
      const still = r.sel.replace(/(^|[\s>+~(,])?(?<!\\):(hover|active|focus-visible|focus-within|focus)(?![\w-])/g, (_, pre) => (pre === undefined ? '' : `${pre}*`));
      let hit = null;
      try { hit = (S.root.matches(still) ? S.root : null) ?? S.root.querySelector(still) ?? (S.shadows.length ? all.find((el) => matches(el, still)) : null); } catch { /* not a selector we can test */ }
      if (hit) { clear(r, hit); r.on = pathOf(hit); S.relevant.add(r); found++; }
    }
  }
  const unusedRules = () => [...new Map([...S.relevant].filter((r) => !r.used && [...r.props].some((p) => !p.startsWith('--'))).map((r) => [r.clear, { css: r.clear, el: r.on }])).values()].slice(0, 40);

  // ---------- Animations ----------

  const cssName = (p) => (p.startsWith('--') ? p : p.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`));
  function running() {
    if (!S.root.isConnected) return [];
    const list = [...S.root.getAnimations({ subtree: true })];
    for (const r of S.shadows) list.push(...r.getAnimations());
    for (const el of [...S.near, ...S.outside.keys()]) if (el.isConnected) list.push(...el.getAnimations({ subtree: true }));
    const opened = [...S.outside].filter(([, c]) => !unrelated(c) && (c.linked || c.html?.trim())).map(([n]) => n);
    return list.filter((a) => a.effect?.target && (a instanceof CSSTransition || within(a.effect.target, S.root) || opened.some((n) => within(a.effect.target, n))));
  }
  // Something to wait for. Long one-off animations, like a carousel's progress bar, aren't.
  const finite = (a) => {
    if (a.playState !== 'running') return false;
    if (a instanceof CSSTransition) return true;
    const t = a.effect.getTiming();
    return t.iterations * Number(t.duration) <= 1000;
  };
  // Alike elements (every item in a list) count as one here.
  const gen = (p) => p.replace(/:nth\(\d+\)/g, '').replace(/#[^\s>.:]+/g, '');
  const animKey = (a) => `${gen(pathOf(a.effect.target))}${a.effect.pseudoElement ?? ''}|${a.animationName ?? a.id ?? ''}`;
  function timingOf(a) {
    const t = a.effect.getTiming();
    const frames = a.effect.getKeyframes();
    return {
      duration: Math.round(Number(t.duration) || 0), delay: Math.round(t.delay),
      easing: t.easing !== 'linear' ? t.easing : frames[0]?.easing ?? 'linear',
    };
  }
  function describeAnimation(a) {
    const t = a.effect.getTiming();
    return {
      el: pathOf(a.effect.target) + (a.effect.pseudoElement ?? ''),
      name: a.animationName ?? (a.id || 'script animation'), ...timingOf(a),
      iterations: t.iterations === Infinity ? 'infinite' : t.iterations, direction: t.direction, fill: t.fill,
      frames: a.effect.getKeyframes().slice(0, 20).map((f) => {
        const { offset, computedOffset, easing, composite, ...rest } = f;
        return { at: Math.round(computedOffset * 1000) / 10, easing, props: Object.entries(rest).map(([k, v]) => [cssName(k), String(v)]) };
      }),
    };
  }
  // Keyframes keep the authored transform; computed styles report a matrix.
  function asComputed(prop, v) {
    if (prop !== 'transform' || !v || v === 'none') return v;
    try { return new DOMMatrix(v).toString(); } catch { return v; }
  }
  // Reversing midway shortens a transition, so the longest one seen is the real timing.
  const longer = (a, b) => (!a || (b && b.duration > a.duration) ? b : a);

  function watchAnimations(step, list = running()) {
    for (const a of list) {
      if (step.seen.has(a) || S.ignored.has(a)) continue;
      step.seen.add(a);
      if (a instanceof CSSTransition) {
        const f = a.effect.getKeyframes();
        const node = a.effect.target, pseudo = a.effect.pseudoElement ?? '', prop = a.transitionProperty;
        const rec = { node, pseudo, prop, from: asComputed(prop, f[0]?.[camel(prop)]), to: asComputed(prop, f.at(-1)?.[camel(prop)]), timing: timingOf(a), at: performance.now() - (Number(a.currentTime) || 0) };
        rec.why = explain({ kind: 'style', node, pseudo, prop }); // the state may be gone by the time the step ends
        step.transitions.set(`${pathOf(node)}|${pseudo}|${prop}`, rec);
      } else if (S.restAnimations.has(animKey(a))) S.ignored.add(a);
      else {
        const node = a.effect.target, inside = within(node, S.root);
        // A neighbour's animation only counts when a state rule starts it.
        if (!inside && S.near.some((n) => within(node, n)) && !explain({ kind: 'style', node, pseudo: a.effect.pseudoElement ?? '', prop: 'animation-name' })) continue;
        const d = describeAnimation(a);
        if (!inside) S.elsewhere.set(d, `${d.name}|${d.duration}`);
        step.animations.push(d);
      }
    }
  }
  const camel = (p) => (p.startsWith('--') ? p : p.replace(/-(\w)/g, (_, c) => c.toUpperCase()));

  // ---------- Steps ----------

  const restValue = (node, pseudo, prop) => S.rest.get(node)?.[pseudo || 'style']?.[PROPS.indexOf(prop)];

  const newStep = (type, target, detail, t0) => ({
    type, target, detail, t0, settled: false, over: !!S.over, visit: S.visits,
    seen: new Set(S.step?.type === type ? S.step.seen : []), transitions: new Map(), animations: [],
  });

  // Did this change begin well after anything the user did?
  function startedLate(c, step) {
    let at = step.transitions.get(`${pathOf(c.node)}|${c.pseudo ?? ''}|${c.prop}`)?.at ?? 0;
    if (!at) for (let n = c.node; n; n = parentOf(n)) { at = Math.max(at, S.mutated.get(n) ?? 0); if (n === S.root) break; }
    c.at = at;
    return at > 0 && !S.starts.some((t) => at >= t - 20 && at - t < 250);
  }
  const autoKey = (c) => `${gen(pathOf(c.node))}|${c.pseudo ?? ''}|${['added', 'removed'].includes(c.kind) ? 'dom' : c.kind}|${c.prop ?? ''}`;

  // The page changed by itself. Remember what, so it isn't mistaken for a reaction later.
  // Interrupted midway: use the values transitions are heading for, not the ones they were passing through.
  function land(step, now) {
    for (const t of step.transitions.values()) {
      const part = now.get(t.node)?.[t.pseudo || 'style'], i = PROPS.indexOf(t.prop);
      if (part && i >= 0 && t.to != null) part[i] = t.to;
    }
  }
  function finishAuto(step, early) {
    noteTyped();
    const now = snapshot();
    if (early) land(step, now);
    const changes = meaningful(diff(S.last, now), step);
    for (const c of changes) if (c.kind === 'attr' && c.prop === 'class') c.classes = classesOf(c, changes);
    if (step.over) for (const c of changes) applyToRest(c, now); else S.rest = now;
    S.last = step.now = now;
    const byFocus = Math.abs(S.focusAt - step.t0) < 500;
    for (const c of changes) { c.why ??= explain(c); if (!byFocus) S.autoKeys.add(autoKey(c)); }
    for (const a of step.animations) S.autoAnimations.set(`${a.name}|${a.duration}`, a);
    step.animations = [];
    // Switching to another window takes focus away; that isn't the component moving by itself.
    if (!changes.length || byFocus) return;
    const prev = S.auto.at(-1);
    if (prev && step.t0 - prev.t < 600) for (const c of changes) prev.changes.set(keyOf(c), c);
    else S.auto.push({ t: step.t0, visit: step.visit, over: step.over, changes: new Map(changes.map((c) => [keyOf(c), c])) });
    if (S.auto.length > 12) S.auto.shift();
    if (step.over) S.autoDuring = true;
    publish();
  }

  function begin(type, target, detail = '') {
    if (!S || S.phase !== 'ready') return;
    // Moving between elements happens constantly, so only transitions are read then.
    const moving = ['hover', 'leave'].includes(type) && ['hover', 'leave'].includes(S.step?.type);
    if (S.step && !S.step.settled) finish(!moving, true);
    if (target && !['hover', 'focus'].includes(type)) for (let n = target; n && within(n, S.root); n = parentOf(n)) if (CONTROL_KINDS.some(([, sel]) => n.matches(sel))) { S.tried.add(gen(pathOf(n))); break; }
    S.lastInput = performance.now();
    S.step = newStep(type, target, detail, S.lastInput);
    S.starts.push(S.lastInput);
    if (S.starts.length > 100) S.starts.shift();
    S.lastChange = S.lastInput;
    status();
    wake();
  }

  // early: something else is about to happen, so read now and use where transitions are heading.
  function finish(settled, early = false) {
    const step = S.step;
    if (!step) return;
    watchAnimations(step);
    step.settled = true;
    if (step.type === 'auto') return finishAuto(step, early);
    returnTimings(step);

    let changes;
    if (!settled) {
      // Cut short: transitions still say where they were heading.
      changes = [...step.transitions.values()]
        .filter((t) => t.from != null && restValue(t.node, t.pseudo, t.prop) !== undefined && t.to !== restValue(t.node, t.pseudo, t.prop))
        .map((t) => ({ kind: 'style', node: t.node, pseudo: t.pseudo, prop: t.prop, from: restValue(t.node, t.pseudo, t.prop), to: t.to, cut: true, why: t.why }));
    } else {
      noteTyped();
      const now = snapshot();
      if (early) land(step, now);
      const passive = ['hover', 'leave', 'blur'].includes(step.type);
      changes = diff(passive ? S.rest : S.last, now);
      step.now = now;
      S.last = now;
    }
    changes = meaningful(changes, step);
    if (settled && step.type === 'hover') { const p = pressable(step.target); if (p) S.hovered.add(gen(pathOf(p))); }
    for (const c of changes) {
      c.why ??= explain(c);
      if (!c.why && ['hover', 'leave'].includes(step.type)) {
        c.late = startedLate(c, step);
        c.hits = c.late ? 0 : 1;
        if (c.late && S.over && c.at > S.overAt && S.autoKeys.has(autoKey(c))) S.autoDuring = true;
      }
    }
    if (settled) changes.push(...outsideChanges(step));
    for (const c of changes) if (c.kind === 'attr' && c.prop === 'class') c.classes = classesOf(c, changes);
    if (step.type === 'hover') changes = takePeers(step, changes);
    for (const c of changes) if (c.why || c.outside || !['leave', 'blur'].includes(step.type)) record(step, c);
    if (settled && ['leave', 'blur'].includes(step.type)) afterLeaving(step, changes);
    else if (settled && step.type !== 'hover') {
      // Clicks and the like change what "at rest" means from here on.
      for (const c of changes) if (!c.why && !c.outside) applyToRest(c, step.now);
    }
    if (step.animations.length && changes.length + step.animations.length) {
      const e = entryFor(step.type, step.target, step.detail);
      for (const a of step.animations) if (!e.animations.some((x) => x.el === a.el && x.name === a.name)) e.animations.push(a);
      step.animations = [];
    }
    publish();
  }

  // Which of the swapped classes explain what changed on screen. Frameworks often shuffle others along with them.
  function classesOf(c, changes) {
    const a = (c.from ?? '').split(/\s+/).filter(Boolean), b = (c.to ?? '').split(/\s+/).filter(Boolean);
    const all = { plus: b.filter((x) => !a.includes(x)), minus: a.filter((x) => !b.includes(x)) };
    const props = new Set(changes.filter((x) => x.kind === 'style' && !x.why && within(x.node, c.node)).map((x) => x.prop));
    if (!props.size) return all;
    const sets = (name) => {
      if (!S.classProps.has(name)) {
        const sel = `.${CSS.escape(name)}`, found = new Set();
        for (const r of [...S.plain, ...S.media]) {
          for (let i = r.sel.indexOf(sel); i >= 0; i = r.sel.indexOf(sel, i + 1)) {
            if (/^[\w\\-]/.test(r.sel.slice(i + sel.length))) continue;
            for (const p of r.style) found.add(p);
            break;
          }
        }
        S.classProps.set(name, found);
      }
      return [...S.classProps.get(name)];
    };
    for (const test of [(p) => props.has(p), (p) => p.startsWith('--')]) {
      const some = { plus: all.plus.filter((x) => sets(x).some(test)), minus: all.minus.filter((x) => sets(x).some(test)) };
      if (some.plus.length + some.minus.length) return some;
    }
    return all;
  }

  // Hovering one of several alike elements can change the others: a menu dimming every link but this one.
  // Those changes belong to the hovered element's entry, as something that happens to "the others".
  const peerKey = (kind, c) => {
    const path = gen(pathOf(c.node));
    if (path !== kind && !path.startsWith(`${kind} > `)) return null;
    return [path.slice(kind.length), c.pseudo ?? '', c.kind, c.prop, c.classes ? JSON.stringify(c.classes) : c.to].join('|');
  };
  function takePeers(step, changes) {
    const free = changes.filter((c) => !c.why && !c.outside && !c.late && (c.kind === 'style' || c.kind === 'attr') && !S.autoKeys.has(autoKey(c)) && !S.scripted.has(pathOf(c.node)));
    if (!free.length) return changes;
    for (let target = step.target; target && target !== S.root && within(target, S.root); target = parentOf(target)) {
      const kind = gen(pathOf(target));
      const alike = new Set([...S.rest.keys()].filter((el) => el.isConnected && gen(pathOf(el)) === kind));
      if (alike.size < 3) continue;
      const groups = new Map();
      for (const c of free) {
        const key = peerKey(kind, c);
        if (key === null) continue;
        let peer = c.node;
        while (peer && !alike.has(peer)) peer = parentOf(peer);
        if (!peer) continue;
        if (!groups.has(key)) groups.set(key, new Map());
        groups.get(key).set(peer, c);
      }
      const known = S.peerKinds.get(kind) ?? new Set();
      const taken = new Set();
      for (const [key, by] of groups) {
        // Changing along with the hovered one is a reaction of the whole group. A few changing is something
        // else, unless it's the known effect reaching the element the pointer just left.
        if (by.has(target) || (!known.has(key) && by.size < Math.max(2, (alike.size - 1) / 2))) continue;
        known.add(key);
        const entry = entryFor('hover', target);
        const old = entry.peers.get(key), [c] = by.values();
        const timing = [...by.values()].reduce((t, x) => longer(t, x.timing), old?.timing);
        entry.peers.set(key, { c: old?.c ?? c, timing, exit: old?.exit, count: Math.max(by.size, old?.count ?? 0), total: alike.size - 1 });
        for (const x of by.values()) taken.add(x);
      }
      if (!taken.size) continue;
      S.peerKinds.set(kind, known);
      // Seen earlier, before it was clear what this was.
      for (const e of S.entries.values()) if (e.type === 'hover') for (const [k, c] of e.changes) if (!c.why && !c.outside && known.has(peerKey(kind, c))) e.changes.delete(k);
      return changes.filter((c) => !taken.has(c));
    }
    return changes;
  }

  function applyToRest(c, now) {
    if (c.kind === 'added') for (const el of now.keys()) { if (within(el, c.node)) S.rest.set(el, now.get(el)); }
    else if (c.kind === 'removed') { for (const el of [...S.rest.keys()]) if (!now.has(el)) S.rest.delete(el); }
    else {
      const was = S.rest.get(c.node), is = now.get(c.node);
      if (!was || !is) return;
      if (c.kind === 'attr') was.attrs = is.attrs;
      else if (c.kind === 'text') was.text = is.text;
      else if (c.kind === 'style') for (const p of c.longs ?? [c.prop]) was[c.pseudo || 'style'][PROPS.indexOf(p)] = is[c.pseudo || 'style'][PROPS.indexOf(p)];
      else was[c.pseudo] = is[c.pseudo];
    }
  }

  function noteAnimated(list = running()) {
    for (const a of list) {
      if (a instanceof CSSTransition || a.playState !== 'running') continue;
      for (const f of a.effect.getKeyframes()) for (const k of Object.keys(f)) S.animated.add(`${gen(pathOf(a.effect.target))}|${a.effect.pseudoElement ?? ''}|${cssName(k)}`);
    }
  }
  function meaningful(list, step) {
    const key = (node, pseudo, prop) => `${pathOf(node)}|${pseudo}|${prop}`;
    const by = new Map(list.filter((c) => c.kind === 'style').map((c) => [key(c.node, c.pseudo, c.prop), c]));
    const same = (a, b) => a && a.from === b.from && a.to === b.to;
    // A value caught partway through a running animation means nothing.
    noteAnimated();
    const MOVES = /^(transform|translate|left|top|right|bottom|height|opacity|visibility)$/;
    return list.filter((c) => {
      // The draft itself, and the caret moving through it.
      if (c.kind === 'removed' ? S.rest.get(c.node)?.parent?.isContentEditable : inEditor(c.node)) return false;
      if (c.kind === 'style' && !c.pseudo && MOVES.test(c.prop) && isCaret(c.node)) return false;
      if ((c.kind === 'added' && getComputedStyle(c.node).display === 'none' && !c.node.children.length) || (c.kind === 'removed' && S.rest.get(c.node)?.style[0] === 'none' && !c.node.children.length)) return false;
      if (c.kind !== 'style') return true;
      if (S.animated.has(`${gen(pathOf(c.node))}|${c.pseudo}|${c.prop}`)) return false;
      const t = step.transitions.get(key(c.node, c.pseudo, c.prop));
      if (t && (t.to !== c.from || LAYOUT.has(c.prop))) c.timing = t.timing;
      const inline = !c.pseudo && c.node.style?.getPropertyValue(c.prop);
      if (inline) c.inline = true;
      const set = inline || S.rules.some((r) => r.props.has(c.prop) && r.pseudo === c.pseudo && matches(c.node, r.sel));
      if (set) return true;
      if (LAYOUT.has(c.prop)) return !!t;
      if (FROM_COLOR.has(c.prop) && same(by.get(key(c.node, c.pseudo, 'color')), c)) return false;
      if (INHERITED.has(c.prop)) {
        const up = c.pseudo ? c.node : parentOf(c.node);
        if (up && same(by.get(key(up, '', c.prop)), c)) return false;
      }
      return true;
    });
  }

  const keyOf = (c) => `${c.outside ? 'outside ' : ''}${pathOf(c.node)}|${c.pseudo ?? ''}|${c.kind === 'removed' ? 'added' : c.kind}|${c.prop ?? ''}`;

  function entryFor(type, node, detail = '') {
    const id = `${type}|${detail}|${node ? pathOf(node) : ''}`;
    if (!S.entries.has(id)) S.entries.set(id, { type, detail, node, changes: new Map(), peers: new Map(), animations: [], toggles: false, undoneBy: '', inferred: false });
    return S.entries.get(id);
  }

  // ---------- Sliders ----------

  // What the page says at each position shows the rule behind a slider better than any single value.
  function slide(el) {
    if (S.phase !== 'ready') return;
    let s = S.sliders.get(el);
    const texts = () => new Map([...S.rest.keys()].filter((n) => n.isConnected && !n.children.length).map((n) => [n, ownText(n)]));
    if (!s) {
      s = { rows: [{ value: S.rest.get(el)?.attrs[':value'] ?? '', texts: new Map([...S.rest].map(([n, x]) => [n, x.text])) }], timer: 0 };
      S.sliders.set(el, s);
    }
    s.timer ||= setTimeout(() => {
      s.timer = 0;
      if (!S || S.phase !== 'ready' || !el.isConnected) return;
      s.rows = s.rows.filter((r) => r.value !== el.value);
      s.rows.push({ value: el.value, texts: texts() });
      if (s.rows.length > 40) s.rows.splice(20, 1);
      publish();
    }, 90);
  }
  function slidersReport() {
    return [...S.sliders].map(([el, s]) => {
      const rows = [...s.rows].sort((a, b) => a.value - b.value);
      const nodes = [...new Set(rows.flatMap((r) => [...r.texts.keys()]))]
        .filter((n) => new Set(rows.map((r) => r.texts.get(n) ?? '')).size > 1 && !S.noisePaths.has(pathOf(n))).slice(0, 8);
      const step = Math.max(1, rows.length / 14);
      const few = rows.filter((_, i) => i === rows.length - 1 || Math.floor(i / step) !== Math.floor((i - 1) / step));
      return { el: pathOf(el), cols: nodes.map(pathOf), rows: few.map((r) => [r.value, ...nodes.map((n) => clip(r.texts.get(n) ?? '', 60))]) };
    }).filter((x) => x.rows.length > 1);
  }
  // Controls that do something, but that nobody has used yet. Trying one of several alike ones is enough.
  const CONTROL_KINDS = [['slider', 'input[type=range], [role=slider]'], ['tab', '[role=tab]'], ['switch', 'input[type=checkbox], [role=switch], [aria-pressed]'],
    ['opener', 'select, summary, [aria-expanded], [aria-haspopup]']];
  function untried() {
    const groups = new Map();
    for (const el of S.rest.keys()) {
      const kind = CONTROL_KINDS.find(([, sel]) => el.matches(sel))?.[0];
      if (!kind || !el.isConnected || el.disabled || !el.checkVisibility({ visibilityProperty: true })) continue;
      const key = `${kind}|${gen(pathOf(el))}`;
      if (S.tried.has(gen(pathOf(el)))) continue;
      if (!groups.has(key)) groups.set(key, { kind, el: pathOf(el), count: 0 });
      groups.get(key).count++;
    }
    const order = (g) => CONTROL_KINDS.findIndex(([k]) => k === g.kind);
    return [...groups.values()].sort((a, b) => order(a) - order(b)).slice(0, 8);
  }

  // Links and buttons that were hovered without anything happening, and ones that weren't hovered at all.
  const PRESSABLE = 'a[href], button, [role=button], [role=tab], summary';
  const pressable = (el) => { for (let n = el; n && within(n, S.root); n = parentOf(n)) if (n.matches(PRESSABLE)) return n; return null; };
  function hoverReport(entries) {
    const reacted = entries.filter((e) => e.type === 'hover').flatMap((e) => [e.el, ...e.styles.map((s) => s.el), ...e.other.map((o) => o.el)]).map((p) => gen(p.replace(/::\w+$/, '')));
    const groups = new Map();
    for (const el of S.rest.keys()) {
      if (!el.isConnected || !el.matches(PRESSABLE) || !el.checkVisibility({ visibilityProperty: true })) continue;
      const key = gen(pathOf(el));
      if (reacted.some((p) => p === key || p.startsWith(`${key} > `))) continue;
      if (!groups.has(key)) groups.set(key, { el: pathOf(el), count: 0, hovered: S.hovered.has(key) });
      groups.get(key).count++;
    }
    const pick = (hovered) => [...groups.values()].filter((g) => g.hovered === hovered).slice(0, 6).map(({ el, count }) => ({ el, count }));
    return { still: pick(true), unhovered: pick(false) };
  }

  const commonParent = (a, b) => { for (let n = a; n; n = parentOf(n)) if (within(b, n)) return n; return S.root; };

  function record(step, c) {
    const key = keyOf(c);
    let type = step.type, owner = step.target;
    for (const e of S.entries.values()) {
      const x = e.changes.get(key);
      if (!x || x.to !== c.to || x.kind !== c.kind) continue;
      if (c.cut && !x.cut) return;              // already seen in full
      if (x.cut && !x.why && c.why) e.changes.delete(key); // now we know the real cause
    }
    if (c.why) { type = c.why.rule.state; owner = c.why.owner; }
    else if (type === 'hover') {
      // Script-driven: the same change seen from two places belongs to their shared parent.
      for (const e of S.entries.values()) {
        const old = e.type === 'hover' && e.changes.get(key);
        if (!old || old.why || old.to !== c.to) continue;
        owner = commonParent(e.node, owner);
        if (owner !== e.node) { e.changes.delete(key); c.timing ??= old.timing; c.exit ??= old.exit; }
      }
    }
    if (owner && !within(owner, S.root) && type !== 'click outside') owner = S.root;
    // A hover or focus effect ending is that state's way back, not something new.
    if (!c.why && step.type !== 'hover') {
      for (const e of S.entries.values()) {
        const x = e.changes.get(key);
        if (!x || !(x.why || e.type === 'hover')) continue;
        if (c.kind === 'style' ? x.to === c.from : x.kind === 'added' && c.kind === 'removed') return;
      }
    }
    const entry = entryFor(type, owner, c.why ? '' : step.detail);
    const old = entry.changes.get(key);
    if (old && !c.why && ((c.from !== undefined && old.from === c.to && old.to === c.from) || (old.kind === 'added' && c.kind === 'removed') || (old.kind === 'removed' && c.kind === 'added'))) {
      entry.toggles = true;
      return;
    }
    if (c.kind === 'added' && !c.html) detailAdded(c, step);
    if (c.kind === 'removed') c.html = clip(redact(clean(c.node)), 800);
    entry.changes.set(key, old ? { ...c, from: old.from, timing: longer(old.timing, c.timing), exit: old.exit, certain: old.certain || c.certain, cut: old.cut && c.cut, late: old.late && c.late, hits: (old.hits ?? 0) + (c.hits ?? 0) } : c);
  }

  function clean(node) {
    const copy = node.cloneNode(true);
    copy.querySelectorAll('script, style').forEach((n) => n.remove());
    for (const el of [copy, ...copy.querySelectorAll('*')]) {
      for (const { name } of [...el.attributes]) if (name === 'value' || name.startsWith('on')) el.removeAttribute(name);
      if (el.matches('textarea, [contenteditable]')) el.textContent = '';
    }
    return copy.outerHTML.replace(/\s+/g, ' ');
  }
  function detailAdded(c, step) {
    c.html = clip(redact(clean(c.node)), 1500);
    c.base = baseOf(c.node, new Map());
    const at = S.addedAt.get(c.node);
    if (at && at - step.t0 > 80) c.after = Math.round((at - step.t0) / 10) * 10;
  }

  // Transitions heading back to the resting value tell us the exit timing.
  function returnTimings(step) {
    for (const t of step.transitions.values()) {
      if (t.to !== restValue(t.node, t.pseudo, t.prop)) continue;
      const key = keyOf({ kind: 'style', ...t });
      for (const e of S.entries.values()) { const c = e.changes.get(key); if (c) c.exit = longer(c.exit, t.timing);
        for (const p of e.peers.values()) if (p.c.kind === 'style' && p.c.prop === t.prop && (p.c.pseudo ?? '') === (t.pseudo ?? '') && gen(pathOf(p.c.node)) === gen(pathOf(t.node))) p.exit = longer(p.exit, t.timing);
      }
    }
  }

  function afterLeaving(step, changes) {
    const how = step.type === 'leave' ? 'moving the pointer away' : 'losing focus';
    const own = changes.filter((c) => !c.why && !c.outside);
    for (const c of own) {
      const key = keyOf(c);
      let known = false;
      for (const e of S.entries.values()) {
        const x = e.changes.get(key);
        if (!x) continue;
        if (e.type === 'hover' && (x.to === c.to && x.kind === c.kind)) { x.persists = true; known = true; }
        else if (x.from === c.to || (x.kind === 'added' && c.kind === 'removed')) { e.undoneBy = how; known = true; }
      }
      if (!known) record(step, c);
    }
    for (const [node, c] of S.outside) {
      if (!node.isConnected || !node.checkVisibility({ opacityProperty: true, visibilityProperty: true })) { c.certain = true; c.leaves = how; S.outside.delete(node); }
    }
    S.rest = step.now;
  }

  // Seen changing with nobody around, like a carousel elsewhere on the page.
  const unrelated = (c) => c.outside && !c.linked && (S.noise.has(c.node) || S.outsideNoise.has(gen(pathOf(c.node))));

  // A see-through layer that only catches the pointer, as drag handlers add, shows nothing.
  function invisible(node) {
    if (node.children.length || node.textContent.trim()) return false;
    const cs = getComputedStyle(node);
    return /^rgba\(.*, 0\)$|^transparent$/.test(cs.backgroundColor) && cs.backgroundImage === 'none' && cs.boxShadow === 'none' && cs.backdropFilter === 'none'
      && ['Top', 'Right', 'Bottom', 'Left'].every((x) => cs[`border${x}Width`] === '0px') && cs.outlineStyle === 'none' && !readPseudo(node, '::before') && !readPseudo(node, '::after')
      && !node.matches('img, svg, canvas, video, iframe, input, textarea, select');
  }

  function outsideChanges(step) {
    const out = [];
    const linked = new Set(elementsOf(S.root).flatMap((el) =>
      ['aria-controls', 'aria-describedby', 'aria-owns', 'aria-labelledby'].flatMap((a) => (el.getAttribute(a) ?? '').split(/\s+/))).filter(Boolean));
    for (const [node, was] of S.touched) {
      if (!node.isConnected || S.noise.has(node) || within(node, S.root) || S.near.includes(node)) continue;
      if (!node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || S.outside.has(node) || invisible(node)) continue;
      const c = { kind: was.added ? 'added' : 'shown', node, outside: true, certain: !!node.id && linked.has(node.id) };
      c.linked = c.certain || node.matches('[role=tooltip], [role=dialog], [role=menu], [role=listbox], [popover], dialog');
      // Leaving doesn't open things, and a change long after the last input has another cause.
      if (!c.linked && (['leave', 'blur'].includes(step.type) || (c.kind === 'shown' && startedLate(c, step)))) continue;
      // Headers that return on scrolling and images that finish loading aren't reactions.
      if (c.kind === 'shown' && (was.visible || (!c.linked && (node.localName === 'img' || step.t0 - S.scrolledAt < 1500 || S.scrolledAt > step.t0)))) continue;
      // A tooltip or menu is worth describing. A large block that happened to change isn't.
      c.count = node.querySelectorAll('*').length + 1;
      c.text = clip(redact((node.innerText ?? '').replace(/\s+/g, ' ').trim()), 80);
      if (c.linked || (c.kind === 'added' && c.count <= 15)) { c.html = clip(redact(clean(node)), 1500); c.base = baseOf(node, new Map()); }
      else c.html = ' ';
      S.outside.set(node, c);
      out.push(c);
    }
    S.touched.clear();
    return out;
  }

  // ---------- Watching ----------

  function onMutations(list) {
    if (!S || S.phase === 'stopped') return;
    const now = performance.now();
    let real = false;
    for (const m of list) {
      const el = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      if (!el || el.localName === 'facet-overlay') continue;
      const nodes = [...m.addedNodes, ...m.removedNodes].filter((n) => n.nodeType === 1);
      if (nodes.length && nodes.every((n) => SKIP.has(n.tagName))) continue;
      if (S.phase === 'ready' && now - Math.max(S.lastInput, S.settledAt) > IDLE_MS && !(S.step && ['hover'].includes(S.step.type) && now - S.step.t0 < 3000)) {
        // Nobody touched anything, so the page does this by itself.
        const text = m.type === 'characterData' || (m.type === 'childList' && !el.children.length);
        if (!within(el, S.root)) for (const n of [el, ...nodes]) S.outsideNoise.add(gen(pathOf(n)));
        if (text || !within(el, S.root)) { S.noise.add(el); S.noisePaths.add(pathOf(el)); continue; }
        if (S.step?.type !== 'auto' || S.step.settled) {
          if (S.step && !S.step.settled) continue;
          S.step = newStep('auto', null, '', now);
        }
      }
      S.mutated.set(el, now);
      if (m.type === 'attributes' && m.attributeName === 'style' && S.phase === 'ready') {
        // Moved by script many times a second: a carousel or parallax effect, not a reaction.
        const c = S.restyled.get(el);
        if (!c || now - c.t > 1000) S.restyled.set(el, { t: now, n: 1 });
        else if (++c.n > 25 && !S.over) { S.noise.add(el); if (within(el, S.root)) S.scripted.add(pathOf(el)); }
      }
      if (S.noise.has(el) || ticking(m, el, now)) continue;
      real = true;
      const inside = within(el, S.root);
      // Counted from the last thing the user really did, so the wait before recording is used too.
      if (!inside && !S.root.matches(':hover') && now - Math.max(S.t0, S.offSince, S.starts.at(-1) ?? 0) > IDLE_MS) for (const n of [el, ...nodes]) S.outsideNoise.add(gen(pathOf(n)));
      for (const n of m.addedNodes) {
        if (n.nodeType !== 1 || SKIP.has(n.tagName)) continue;
        S.addedAt.set(n, now);
        if (!inside) S.touched.set(n, { added: true });
      }
      if (!inside && m.type === 'attributes' && !S.touched.has(el)) S.touched.set(el, { visible: S.visible.has(el) });
    }
    if (!real) return;
    S.lastChange = now;
    if (S.step?.settled) S.step.settled = false; // a delayed effect of the same step
    wake();
  }

  // Text that keeps changing while nobody does anything is a clock or counter.
  function ticking(m, el, now) {
    if (el.children.length || (m.type !== 'characterData' && m.type !== 'childList')) return false;
    if (now - S.lastInput < 600 || (S.step && !['hover', 'leave'].includes(S.step.type))) return false;
    S.noise.add(el);
    S.noisePaths.add(pathOf(el));
    if (S.phase === 'ready') publish();
    return true;
  }

  const wake = () => { raf ||= requestAnimationFrame(tick); };

  // The page itself always counts as hovered while the pointer is in the window.
  const underPointer = () => (S.root === document.documentElement ? document.body : S.root)?.matches(':hover');
  function fillsWindow() {
    const r = S.root.getBoundingClientRect();
    const w = Math.min(r.right, innerWidth) - Math.max(r.left, 0), h = Math.min(r.bottom, innerHeight) - Math.max(r.top, 0);
    return w > 0 && h > 0 && w * h > innerWidth * innerHeight * 0.6;
  }
  // The pointer can't leave something as big as the window. A clear layer on top for a moment
  // has the same effect: the page sees the pointer leave, and return once the layer is gone.
  function cover(now) {
    S.shield = document.createElement('facet-overlay');
    S.shield.style.cssText = 'all:initial!important;position:fixed!important;inset:0!important;width:auto!important;height:auto!important;z-index:2147483647!important;pointer-events:auto!important;background:transparent!important';
    S.shield.popover = 'manual';
    document.documentElement.append(S.shield);
    try { S.shield.showPopover(); } catch { /* still on top of everything but open dialogs */ }
    S.shieldAt = now;
  }
  function uncover() { S.shield?.remove(); }

  function tick() {
    raf = 0;
    if (!S || S.phase === 'stopped' || !S.root.isConnected) return;
    const now = performance.now();
    // Listing animations is slow on large pages: look a few times a second, or when one just started.
    const check = () => {
      if (!S.look && now - S.lookedAt < 48) return null;
      S.look = false;
      S.lookedAt = now;
      const list = running();
      S.busy = list.some((a) => !S.ignored.has(a) && finite(a));
      return list;
    };
    if (S.phase === 'waiting') {
      if (underPointer()) {
        S.offSince = 0;
        if (!S.shield && fillsWindow()) cover(now);
        // If the page still counts as hovered after that, start anyway and say so.
        if (!S.shield || now - S.shieldAt < 1500) return wake();
        S.readHovered = true;
        return baseline();
      }
      // Scripts often react a moment after the pointer leaves, so don't read too early.
      S.offSince ||= now;
      check();
      const off = now - S.offSince;
      // The page can't be used while covered, so don't wait for a busy one to calm down.
      if (S.shield && off > 1200) return baseline();
      if (off < 250 || (now - S.lastChange < 200 && off < 4000)) return wake();
      if ((S.busy && now - S.t0 < MAX_SETTLE_MS * 2)) return wake();
      return baseline();
    }
    const step = S.step;
    if (!step || step.settled) return;
    const list = check();
    if (list) watchAnimations(step, list);
    const busy = S.busy;
    const age = now - step.t0;
    const quiet = now - S.lastChange > QUIET_MS && age > QUIET_MS;
    if ((quiet && !busy) || now - Math.max(step.t0, step.resumed ?? 0) > MAX_SETTLE_MS + (busy ? 2500 : 0)) {
      finish(true);
      S.settledAt = performance.now();
      status();
    } else wake();
  }

  // What holds the component decides how its width behaves.
  function aroundOf(el) {
    const out = [];
    for (let n = parentOf(el), i = 0; n && n !== document.documentElement && i < 12; n = parentOf(n), i++) {
      const cs = getComputedStyle(n), values = read(cs), own = authored(n, values);
      const get = (p) => own[PROPS.indexOf(p)];
      const rows = [];
      if (get('max-width') !== 'none') rows.push(`max-width ${get('max-width')}`);
      if (/^(\d|calc|min|max|clamp)/.test(get('width')) && get('width') !== '100%') rows.push(`width ${get('width')}`);
      if (parseFloat(cs.paddingLeft) || parseFloat(cs.paddingRight)) rows.push(`side padding ${cs.paddingLeft === cs.paddingRight ? cs.paddingLeft : `${cs.paddingLeft} and ${cs.paddingRight}`}`);
      if (!i && /flex|grid/.test(cs.display)) rows.push(`display ${cs.display}${cs.display.includes('grid') ? `, columns ${get('grid-template-columns')}` : `, ${cs.flexDirection}`}, gap ${cs.gap}`);
      if (rows.length) out.push(`${nameOf(n)} (${Math.round(n.getBoundingClientRect().width)}px wide): ${rows.join(', ')}`);
      if (out.length >= 4) break;
    }
    return out;
  }

  function baseline() {
    const t = performance.now();
    S.rest = S.last = snapshot();
    S.cost = Math.round(performance.now() - t);
    const list = running();
    for (const a of list) if (!(a instanceof CSSTransition)) { S.restAnimations.set(animKey(a), describeAnimation(a)); S.ignored.add(a); }
    // Properties a looping animation keeps changing can't be compared.
    for (const a of list) {
      if (finite(a) || a instanceof CSSTransition) continue;
      for (const f of a.effect.getKeyframes()) for (const k of Object.keys(f)) S.noisePaths.add(`${pathOf(a.effect.target)}|${a.effect.pseudoElement ?? ''}|${cssName(k)}`);
    }
    for (const el of document.querySelectorAll('[role=tooltip], [role=dialog], [role=menu], [role=listbox], [popover], [hidden], body > *')) {
      if (el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) S.visible.add(el);
    }
    noteAnimated(list);
    S.phase = 'ready';
    uncover();
    S.settledAt = S.lastInput = t;
    S.base = baseOf(S.root, S.rest);
    const r = S.root.getBoundingClientRect();
    post({ type: 'recBase', base: S.base, size: [r.width, r.height].map((n) => Math.round(n * 100) / 100), place: [r.left, r.top, innerWidth - r.right, innerHeight - r.bottom].map(Math.round), backdrop: backdropOf(S.root), around: aroundOf(S.root) });
    status();
    publish();
    const s = S;
    requestIdleCallback(() => { if (S === s && S.phase === 'ready') { findRelevant(); publish(); } }, { timeout: 1000 });
  }

  // ---------- Input (observed, never blocked) ----------

  const inside = (e) => {
    const t = e.composedPath().find((n) => n instanceof Element);
    return t && S && within(t, S.root) ? t : null;
  };
  const icon = (el) => { while (el?.ownerSVGElement && el !== S.root) el = el.ownerSVGElement; return el; };

  const handlers = {
    pointerover(e) {
      S.lastInput = performance.now();
      const t = icon(inside(e));
      if (t && !S.over) S.visits++;
      if (t) { if (S.over !== t) { endDwell(); S.over = t; begin('hover', t); } } else leave();
    },
    pointerdown(e) {
      S.pressed = performance.now();
      // Finish reading the hover before the press changes anything.
      if (inside(e) && S.phase === 'ready' && S.step?.type === 'hover' && !S.step.settled) finish(true, true);
    },
    click(e) {
      const t = icon(inside(e));
      if (t) begin('click', t.closest('button, a, [role], label, input, summary') && within(t.closest('button, a, [role], label, input, summary'), S.root) ? t.closest('button, a, [role], label, input, summary') : t);
      else if (S && [...S.entries.values()].some((x) => x.type === 'click')) begin('click outside', null);
    },
    focusin(e) {
      const t = inside(e);
      if (t && performance.now() - S.pressed > 500) begin('focus', t);
    },
    focusout(e) {
      if (!inside(e) || (e.relatedTarget && within(e.relatedTarget, S.root))) return;
      // Clicking Facet's own panel also takes focus away; that isn't part of the component.
      const s = S;
      setTimeout(() => { if (S === s && document.hasFocus() && performance.now() - S.pressed > 500) begin('blur', null); }, 0);
    },
    keydown(e) {
      const t = inside(e);
      if (!t || !KEYS.has(e.key) || e.key === 'Tab' || (e.key === ' ' && isField(t))) return;
      begin('key', t, e.key === ' ' ? 'Space' : e.key);
    },
    input(e) {
      const t = inside(e);
      if (!t) return;
      if (t.matches('input[type=range]')) {
        const same = S.step?.type === 'slide' && S.step.target === t && !S.step.settled;
        slide(t);
        if (same) S.lastInput = S.lastChange = performance.now(); else begin('slide', t);
      } else if (!t.matches('input[type=checkbox], input[type=radio], select')) { S.fields.add(t); noteTyped(); begin('type', t); }
    },
  };
  // How long the pointer rested somewhere, and whether the page kept changing meanwhile.
  function endDwell() {
    const now = performance.now();
    if (S.over && now - S.overAt > 1000) S.dwells.push({ el: pathOf(S.over), ms: now - S.overAt, auto: S.autoDuring });
    S.overAt = now;
    S.autoDuring = false;
  }
  function leave() {
    if (!S?.over) return;
    endDwell();
    S.over = null;
    S.lastInput = performance.now();
    begin('leave', null);
  }
  const onScroll = () => { if (S) S.scrolledAt = performance.now(); };
  const onWindowFocus = () => { if (S) S.focusAt = performance.now(); };
  function listen(on) {
    const fn = on ? 'addEventListener' : 'removeEventListener';
    for (const [t, h] of Object.entries(handlers)) window[fn](t, h, { capture: true, passive: true });
    for (const t of ['focus', 'blur']) window[fn](t, onWindowFocus);
    window[fn]('scroll', onScroll, { capture: true, passive: true });
    document.documentElement[fn]('mouseleave', leave, { passive: true });
    for (const t of ['transitionrun', 'animationstart']) window[fn](t, onAnimation, { capture: true, passive: true });
  }
  // Catches animations that begin after a step had already settled.
  function onAnimation(e) {
    if (S) S.look = true;
    if (!S?.step?.settled || S.phase !== 'ready' || !within(e.target, S.root)) return;
    if (performance.now() - S.settledAt > IDLE_MS && S.step.type !== 'hover') return;
    if (!running().some((a) => finite(a) && !S.step.seen.has(a) && !S.restAnimations.has(animKey(a)))) return;
    S.step.settled = false;
    S.step.resumed = performance.now();
    wake();
  }

  // ---------- Reporting ----------

  function status() {
    if (!S) return;
    const auto = S.phase === 'waiting' && fillsWindow();
    const active = S.phase === 'ready' && S.step && !S.step.settled && S.step.target;
    post({ type: 'recStatus', phase: S.phase, auto, active: active ? `${S.step.type} on ${pathOf(S.step.target)}` : '' });
  }

  // Moving across a page causes many small steps, so group their reports.
  function publish() {
    if (S.pubTimer) return;
    const s = S;
    S.pubTimer = setTimeout(() => { s.pubTimer = 0; if (S === s) report(); }, Math.max(0, 150 - (performance.now() - S.pubAt)));
  }
  function autoReport(write) {
    const scripted = [...S.scripted];
    if (!S.auto.length) return scripted.length ? { scripted } : null;
    // Time between changes, only where nobody interrupted.
    const gaps = S.auto.slice(1).map((x, i) => (x.visit === S.auto[i].visit && x.over === S.auto[i].over ? x.t - S.auto[i].t : 0)).filter(Boolean).sort((a, b) => a - b);
    const interval = gaps.length ? Math.round(gaps[gaps.length >> 1] / 100) * 100 : 0;
    const last = S.auto.at(-1);
    const on = (x) => [...x.changes.values()].find((c) => c.kind === 'attr' && ['true', 'open', 'active'].includes(c.to));
    const rests = [...S.dwells, ...(S.over ? [{ el: pathOf(S.over), ms: performance.now() - S.overAt, auto: S.autoDuring }] : [])];
    const where = (list) => [...new Set(list.map((d) => d.el))].slice(0, 4);
    return {
      scripted, interval, seen: S.auto.length, order: S.auto.map(on).filter(Boolean).map((c) => pathOf(c.node)),
      continues: where(rests.filter((d) => d.auto)), pauses: where(rests.filter((d) => !d.auto && interval && d.ms > interval * 1.4)),
      entry: write({ type: 'auto', detail: '', node: null, changes: last.changes, animations: [], toggles: false, undoneBy: '' }),
      animations: [...S.autoAnimations.values()],
    };
  }
  function report() {
    clearTimeout(S.pubTimer);
    S.pubTimer = 0;
    S.pubAt = performance.now();
    // The same text changing to something new at every step is a clock, not a reaction.
    const texts = new Map();
    for (const e of S.entries.values()) for (const [k, c] of e.changes) if (c.kind === 'text') texts.set(k, [...(texts.get(k) ?? []), c]);
    for (const list of texts.values()) {
      const distinct = (p) => new Set(list.map((c) => c[p])).size === list.length;
      if (list.length > 2 && distinct('from') && distinct('to')) S.noisePaths.add(pathOf(list[0].node));
    }
    const entries = [];
    // The same outside animation after unrelated actions runs on its own.
    const played = new Map();
    for (const e of S.entries.values()) for (const a of e.animations) { const k = S.elsewhere.get(a); if (k) played.set(k, (played.get(k) ?? new Set()).add(e)); }
    const own = (a) => { const by = played.get(S.elsewhere.get(a)); return !by || (by.size < 2 && ![...by].some((e) => ['leave', 'blur'].includes(e.type))); };
    // An automatic change can happen to coincide with a hover. If an entry repeats most of what the page
    // does by itself, and that wasn't seen again on another try, it was a coincidence.
    const autoSets = S.auto.map((x) => new Set([...x.changes.values()].map(autoKey)));
    const coincidence = (e) => {
      if (!['hover', 'leave'].includes(e.type)) return false;
      const mine = [...e.changes.values()].filter((c) => !c.why && !c.outside);
      const keys = new Set(mine.map(autoKey));
      return autoSets.some((set) => set.size && [...set].filter((k) => keys.has(k)).length >= set.size * 0.6)
        && mine.filter((c) => S.autoKeys.has(autoKey(c))).every((c) => (c.hits ?? 0) < 2);
    };
    const write = (e) => {
      const chance = coincidence(e);
      const style = new Map(), other = [];
      for (const [key, c] of e.changes) {
        const path = pathOf(c.node) + (c.pseudo ?? '');
        if (S.noisePaths.has(pathOf(c.node)) && c.kind === 'text') continue;
        if (S.noisePaths.has(`${pathOf(c.node)}|${c.pseudo ?? ''}|${c.prop}`)) continue;
        if (unrelated(c)) continue;
        if (!c.why && ['hover', 'leave'].includes(e.type) && (((c.late || chance) && S.autoKeys.has(autoKey(c))) || S.scripted.has(pathOf(c.node)))) continue;
        const info = {
          from: c.from, to: c.to, timing: c.timing ?? null, exit: c.exit ?? null,
          rule: c.why?.rule.clear ?? (c.inline ? 'inline style set by script' : ''), persists: !!c.persists, cut: !!c.cut,
          except: c.kind === 'style' && c.why ? exceptionFor(c) : null,
        };
        if (c.kind === 'style') { if (!style.has(path)) style.set(path, []); style.get(path).push([c.prop, info]); }
        else other.push({
          kind: c.kind, el: path, prop: c.prop ?? '', classes: c.classes ?? null, from: c.from ?? null, to: c.to ?? null, html: c.html ?? '', base: c.base ?? null, styles: c.styles ?? null,
          rule: info.rule, count: c.count ?? 0, text: c.text ?? '', outside: !!c.outside, linked: !!c.linked, certain: !!c.certain, leaves: c.leaves ?? '', after: c.after ?? 0, persists: info.persists,
        });
      }
      const shownHere = e.animations.filter((a) => own(a) && !S.autoAnimations.has(`${a.name}|${a.duration}`) && !S.outsideNoise.has(gen(a.el)));
      const peers = new Map();
      for (const p of e.peers?.values() ?? []) {
        const el = pathOf(p.c.node) + (p.c.pseudo ?? '');
        if (!peers.has(gen(el))) peers.set(gen(el), { el, count: 0, total: p.total, rows: [], attrs: [] });
        const g = peers.get(gen(el));
        g.count = Math.max(g.count, p.count);
        if (p.c.kind === 'style') g.rows.push([p.c.prop, { from: p.c.from, to: p.c.to, timing: p.timing ?? null, exit: p.exit ?? null, rule: p.c.inline ? 'inline style set by script' : '', persists: false, cut: !!p.c.cut, except: null }]);
        else g.attrs.push({ prop: p.c.prop, from: p.c.from, to: p.c.to, classes: p.c.classes ?? null });
      }
      // Attributes alone aren't something you can see.
      const seen = [...peers.values()].some((g) => g.rows.length) ? [...peers.values()].map((g) => ({ ...g, rows: collapse(g.rows, (i) => JSON.stringify(i)) })) : [];
      if (!style.size && !other.length && !shownHere.length && !seen.length) return null;
      return {
        type: e.type, detail: e.detail, el: e.node ? pathOf(e.node) : '', toggles: e.toggles, undoneBy: e.undoneBy, animations: shownHere, peers: seen,
        styles: [...style].map(([el, rows]) => ({ el, rows: collapse(rows, (i) => JSON.stringify(i)) })), other,
      };
    };
    for (const e of S.entries.values()) { const x = write(e); if (x) entries.push(x); }
    const notes = [];
    if (S.unreadable.size) notes.push(`Chrome blocks reading these stylesheets, so the rules behind some changes are unknown: ${[...S.unreadable].join(', ')}`);
    if (S.readHovered) notes.push('The values at rest were read with the pointer over the component, so something may already have been in its hover state.');
    if (S.capped) notes.push(`The component is large; only its first ${MAX_ELEMENTS} elements were compared.`);
    if (S.root.querySelector('iframe')) notes.push('Content inside embedded frames.');
    post({ type: 'rec', auto: autoReport(write), responsive: S.responsive ?? [], parts: S.partStyles ?? [], sliders: slidersReport(), ...hoverReport(entries), untried: untried(), entries, rest: [...S.restAnimations.values()], declared: unusedRules(), notes, cost: S.cost });
  }

  // ---------- Start and stop ----------

  function start(root, send) {
    stop();
    post = send;
    S = {
      root, phase: 'waiting', t0: performance.now(), paths: new WeakMap(), segments: new WeakMap(), ignored: new WeakSet(), busy: false, lookedAt: 0, look: true, relevant: new Set(), pubTimer: 0, pubAt: 0, rest: new Map(), last: new Map(), step: null, over: null,
      entries: new Map(), restAnimations: new Map(), rules: [], unreadable: new Set(), noise: new WeakSet(), noisePaths: new Set(),
      touched: new Map(), outside: new Map(), addedAt: new WeakMap(), visible: new WeakSet(), fields: new Set(), typed: [], near: [], shadows: [],
      lastInput: 0, lastChange: 0, offSince: 0, shield: null, shieldAt: 0, readHovered: false, starts: [], mutated: new WeakMap(), restyled: new WeakMap(), scripted: new Set(), animated: new Set(), overAt: 0, autoDuring: false, dwells: [],
      auto: [], autoKeys: new Set(), autoAnimations: new Map(), visits: 0, media: [], plain: [], viewport: [], elsewhere: new WeakMap(), parts: [], partStyles: null, sliders: new Map(), tried: new Set(), hovered: new Set(), classProps: new Map(), peerKinds: new Map(), scrolledAt: -1e9, responsive: null, outsideNoise: new Set(), settledAt: 0, focusAt: -1e9, writable: false, pressed: -1e9, capped: false, cost: 0,
    };
    const all = elementsOf(root);
    all.forEach(pathOf);
    S.initial = initialValues();
    S.shadows = all.map((e) => e.shadowRoot).filter(Boolean);
    all.filter(isField).forEach((f) => S.fields.add(f));
    S.writable = [...S.fields].some((f) => f.isContentEditable || f.localName === 'textarea');
    noteTyped();
    // Neighbours a stylesheet can reach from this component: following siblings.
    for (let n = root.nextElementSibling; n && S.near.length < 3; n = n.nextElementSibling) if (!SKIP.has(n.tagName)) S.near.push(n);
    S.rules = collectRules();
    S.observer = new MutationObserver(onMutations);
    const watch = { subtree: true, childList: true, attributes: true, characterData: true };
    S.observer.observe(document.documentElement, watch);
    const top = root.getRootNode();
    if (top instanceof ShadowRoot) S.observer.observe(top, watch);
    for (const r of S.shadows) S.observer.observe(r, watch);
    listen(true);
    status();
    wake();
  }

  function stop() {
    if (!S || S.phase === 'stopped') return;
    if (S.step && !S.step.settled && S.root.isConnected) finish(false);
    if (S.phase === 'ready') { if (S.root.isConnected) findRelevant(); report(); }
    S.phase = 'stopped';
    uncover();
    S.observer.disconnect();
    listen(false);
    cancelAnimationFrame(raf);
    raf = 0;
    status();
  }

  globalThis.__facetRecorder = {
    alive: () => !!chrome.runtime?.id, start, stop,
    redact: (s) => { if (!S) return s; noteTyped(); return redact(s); },
    active: () => !!S && S.phase !== 'stopped',
    dispose() { stop(); S = null; post = () => {}; },
  };
})();
