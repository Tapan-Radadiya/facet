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
    'flex-direction', 'flex-wrap', 'flex-grow', 'flex-shrink', 'flex-basis', 'justify-content', 'align-items', 'align-self',
    'row-gap', 'column-gap', 'grid-template-columns', 'grid-template-rows', 'grid-column-start', 'grid-row-start', 'order',
    'width', 'height', 'min-width', 'max-width', 'min-height', 'max-height', 'aspect-ratio', 'box-sizing', 'object-fit',
    'top', 'right', 'bottom', 'left', ...four('margin'), ...four('padding'),
    'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing', 'text-align', 'text-transform',
    'white-space-collapse', 'text-wrap-mode', 'text-overflow', 'color', 'text-decoration-line', 'text-decoration-color', 'text-underline-offset', 'text-shadow', 'list-style-type',
    'background-color', 'background-image', 'background-position', 'background-size', 'background-repeat', 'background-clip',
    ...four('border', '-width'), ...four('border', '-style'), ...four('border', '-color'), ...RADII,
    'outline-width', 'outline-style', 'outline-color', 'outline-offset', 'box-shadow', 'filter', 'backdrop-filter', 'clip-path', 'mix-blend-mode',
    'transform', 'translate', 'rotate', 'scale', 'transform-origin', 'fill', 'stroke', 'stroke-width', 'stroke-dashoffset', 'cursor', 'pointer-events',
  ];
  const INHERITED = new Set(['visibility', 'font-family', 'font-size', 'font-weight', 'font-style', 'line-height', 'letter-spacing',
    'text-align', 'text-transform', 'white-space-collapse', 'text-wrap-mode', 'color', 'text-shadow', 'list-style-type', 'fill', 'stroke', 'stroke-width', 'stroke-dashoffset', 'cursor', 'pointer-events']);
  // These follow from layout, so they only count when something explicitly set them.
  const LAYOUT = new Set(['width', 'height', 'top', 'right', 'bottom', 'left', 'transform-origin', 'grid-template-columns', 'grid-template-rows', ...four('margin')]);
  const FROM_COLOR = new Set([...four('border', '-color'), 'outline-color', 'text-decoration-color']);
  const QUADS = [['margin', four('margin')], ['padding', four('padding')], ['border-width', four('border', '-width')],
    ['border-style', four('border', '-style')], ['border-color', four('border', '-color')], ['border-radius', RADII]];
  const KEYS = new Set(['Enter', ' ', 'Escape', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End']);
  const SKIP = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TEMPLATE', 'NOSCRIPT', 'HEAD', 'FACET-OVERLAY']);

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
  function redact(s) {
    for (const v of S.typed) if (s.includes(v)) s = s.split(v).join('[typed text]');
    return s;
  }
  function noteTyped() {
    S.typed = [...S.fields].map((f) => (f.isContentEditable ? f.textContent : f.value) ?? '')
      .filter((v) => v.trim().length > 1).sort((a, b) => b.length - a.length);
  }

  const ownText = (el) => (isField(el) ? '' : redact(
    [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join(' ').replace(/\s+/g, ' ').trim()));

  function attrsOf(el) {
    const out = {};
    for (const { name, value } of el.attributes) {
      if (name === 'style' || name === 'value' || name.startsWith('on')) continue;
      out[name] = clip(redact(value), 200);
    }
    if ('open' in el && typeof el.open === 'boolean' && el.open) out.open = '';
    if (el.matches('input[type=checkbox], input[type=radio]')) out[':checked'] = String(el.checked);
    return out;
  }

  // ---------- Snapshots ----------

  const read = (cs) => PROPS.map((p) => cs.getPropertyValue(p));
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
  function setStyles(values, parent, keepSize = false) {
    const get = (p) => values[PROPS.indexOf(p)];
    const zeroBorder = (p) => /^border-\w+-(style|color)$/.test(p) && get(p.replace(/(style|color)$/, 'width')) === '0px';
    const rows = [];
    PROPS.forEach((p, i) => {
      const v = values[i];
      if (p === 'transform-origin' || (p === 'width' || p === 'height' ? !keepSize : false)) return;
      if (['top', 'right', 'bottom', 'left'].includes(p) && (get('position') === 'static' || (get('position') === 'relative' && v === '0px'))) return;
      if (zeroBorder(p) || (p.startsWith('outline') && get('outline-style') === 'none')) return;
      if (FROM_COLOR.has(p) && !p.startsWith('border') && v === get('color')) return;
      if (parent && INHERITED.has(p) ? v === parent[i] : v === S.initial[i]) return;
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

  const textIn = (n) => n.text || n.kids.map(textIn).find(Boolean) || '';
  const KEEP_ATTRS = ['type', 'role', 'href', 'src', 'alt', 'placeholder', 'disabled', 'tabindex', 'for', 'name'];
  // Inside the component only compared elements are described; anything else gets a small allowance.
  function baseOf(el, snap, parentStyle = null, depth = 0, room = { left: MAX_ADDED }) {
    const s = snap.get(el) ?? one(el);
    const svg = el.localName === 'svg';
    const every = svg ? [] : kidsOf(el);
    const used = depth > 14 ? [] : every.filter((k) => (snap.has(el) ? snap.has(k) : room.left-- > 0));
    const more = every.length === used.length ? 0
      : every.filter((k) => !used.includes(k)).reduce((n, k) => n + 1 + k.querySelectorAll('*').length, 0);
    const kids = used.map((k) => baseOf(k, snap, s.style, depth + 1, room));
    const sized = !parentStyle || el.matches('img, svg, video, canvas, input, iframe') || (!every.length && !s.text);
    const node = {
      name: nameOf(el), path: pathOf(el), text: clip(s.text, 160),
      attrs: Object.entries(s.attrs).filter(([n]) => KEEP_ATTRS.includes(n) || n.startsWith('aria-')).map(([n, v]) => [n, clip(v, 120)]),
      styles: setStyles(s.style, parentStyle, sized),
      before: s['::before'] && setStyles(s['::before'], s.style, true),
      after: s['::after'] && setStyles(s['::after'], s.style, true),
      svg: svg ? clip(redact(el.outerHTML.replace(/\s+/g, ' ')), 1500) : '',
      times: 1, texts: [], kids: [], more,
    };
    // Runs of siblings that look the same are described once.
    const shape = (n) => JSON.stringify([n.name, /^(input|select|textarea)/.test(n.name) && n.attrs, n.styles, n.before, n.after, n.svg, n.more, n.kids.map(shape)]);
    for (const k of kids) {
      const prev = node.kids.at(-1);
      if (prev && shape(prev) === shape(k)) { prev.times++; if (prev.texts.length < 12) prev.texts.push(clip(textIn(k), 40)); }
      else node.kids.push(k);
    }
    return node;
  }

  // ---------- Stylesheet rules that react to a state ----------

  const STATE = /:(hover|active|focus-visible|focus-within|focus)(?![\w-])/;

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

  function collectRules() {
    const rules = [];
    const add = (rule, selector, when) => {
      if (!STATE.test(selector)) return;
      for (const full of splitList(selector)) {
        const m = STATE.exec(full.replace(/:not\([^()]*\)/g, (n) => ' '.repeat(n.length)));
        if (!m) continue;
        const pseudo = /::?(before|after)\b/.exec(full);
        const sel = full.replace(/::?(before|after)\b/, '');
        let owner = '';
        for (const part of split(sel, (c) => /[\s>+~]/.test(c))) {
          owner += part;
          if (STATE.test(part.replace(/:not\([^()]*\)/g, ''))) break;
        }
        rules.push({
          sel, owner, pseudo: pseudo ? `::${pseudo[1]}` : '', state: m[1].startsWith('focus') ? 'focus' : m[1],
          props: new Set(rule.style), used: false,
          text: `${when ? `${when} ` : ''}${full} { ${clip(rule.style.cssText, 500)} }`,
        });
      }
    };
    const walk = (list, parent, when) => {
      for (const r of list) {
        let sel = parent, w = when;
        if (r instanceof CSSStyleRule) {
          sel = !parent ? r.selectorText
            : r.selectorText.includes('&') ? r.selectorText.replaceAll('&', `:is(${parent})`)
            : splitList(r.selectorText).map((s) => `:is(${parent}) ${s}`).join(', ');
          if (r.style.length) add(r, sel, when);
        } else if (r instanceof CSSMediaRule) {
          if (!matchMedia(r.conditionText).matches) continue;
          w = `@media ${r.conditionText}`;
        } else if (r instanceof CSSSupportsRule && !CSS.supports(r.conditionText)) continue;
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
    let owner = null;
    for (let n = c.node; n && !owner; n = parentOf(n)) {
      if (matches(n, found.owner)) owner = n;
      else for (const s of parentOf(n)?.children ?? []) if (matches(s, found.owner)) { owner = s; break; }
    }
    return { rule: found, owner: owner ?? S.root };
  }

  // Which state rules could apply here. Slow with a big stylesheet, so not repeated for every interaction.
  function findRelevant() {
    const all = elementsOf(S.root);
    let found = 0;
    for (const r of S.rules) {
      if (r.used || S.relevant.has(r) || found >= 60) continue;
      const still = r.sel.replace(/(^|[\s>+~(,])?:(hover|active|focus-visible|focus-within|focus)(?![\w-])/g, (_, pre) => (pre === undefined ? '' : `${pre}*`));
      let hit = false;
      try { hit = S.root.matches(still) || !!S.root.querySelector(still) || (S.shadows.length > 0 && all.some((el) => matches(el, still))); } catch { /* not a selector we can test */ }
      if (hit) { S.relevant.add(r); found++; }
    }
  }
  const unusedRules = () => [...new Set([...S.relevant].filter((r) => !r.used).map((r) => r.text))].slice(0, 40);

  // ---------- Animations ----------

  const cssName = (p) => (p.startsWith('--') ? p : p.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`));
  function running() {
    if (!S.root.isConnected) return [];
    const list = [...S.root.getAnimations({ subtree: true })];
    for (const r of S.shadows) list.push(...r.getAnimations());
    for (const el of [...S.near, ...S.outside.keys()]) if (el.isConnected) list.push(...el.getAnimations({ subtree: true }));
    return list.filter((a) => a.effect?.target);
  }
  const finite = (a) => a.effect.getTiming().iterations !== Infinity && a.playState === 'running';
  const animKey = (a) => `${pathOf(a.effect.target)}${a.effect.pseudoElement ?? ''}|${a.animationName ?? a.id ?? ''}`;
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
        const rec = { node, pseudo, prop, from: asComputed(prop, f[0]?.[camel(prop)]), to: asComputed(prop, f.at(-1)?.[camel(prop)]), timing: timingOf(a) };
        rec.why = explain({ kind: 'style', node, pseudo, prop }); // the state may be gone by the time the step ends
        step.transitions.set(`${pathOf(node)}|${pseudo}|${prop}`, rec);
      } else if (S.restAnimations.has(animKey(a))) S.ignored.add(a);
      else step.animations.push(describeAnimation(a));
    }
  }
  const camel = (p) => (p.startsWith('--') ? p : p.replace(/-(\w)/g, (_, c) => c.toUpperCase()));

  // ---------- Steps ----------

  const restValue = (node, pseudo, prop) => S.rest.get(node)?.[pseudo || 'style']?.[PROPS.indexOf(prop)];

  function begin(type, target, detail = '') {
    if (!S || S.phase !== 'ready') return;
    // Moving between elements happens constantly, so only transitions are read then.
    const moving = ['hover', 'leave'].includes(type) && ['hover', 'leave'].includes(S.step?.type);
    if (S.step && !S.step.settled) finish(!moving, true);
    S.lastInput = performance.now();
    S.step = {
      type, target, detail, t0: S.lastInput, settled: false,
      seen: new Set(S.step?.type === type ? S.step.seen : []), transitions: new Map(), animations: [],
    };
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
      if (early) for (const t of step.transitions.values()) {
        const part = now.get(t.node)?.[t.pseudo || 'style'], i = PROPS.indexOf(t.prop);
        if (part && i >= 0 && t.to != null) part[i] = t.to;
      }
      const passive = ['hover', 'leave', 'blur'].includes(step.type);
      changes = diff(passive ? S.rest : S.last, now);
      step.now = now;
      S.last = now;
    }
    changes = meaningful(changes, step);
    for (const c of changes) c.why ??= explain(c);
    if (settled) changes.push(...outsideChanges(step));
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

  function meaningful(list, step) {
    const key = (node, pseudo, prop) => `${pathOf(node)}|${pseudo}|${prop}`;
    const by = new Map(list.filter((c) => c.kind === 'style').map((c) => [key(c.node, c.pseudo, c.prop), c]));
    const same = (a, b) => a && a.from === b.from && a.to === b.to;
    return list.filter((c) => {
      if (c.kind !== 'style') return true;
      const t = step.transitions.get(key(c.node, c.pseudo, c.prop));
      if (t && t.to !== c.from) c.timing = t.timing;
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
    if (!S.entries.has(id)) S.entries.set(id, { type, detail, node, changes: new Map(), animations: [], toggles: false, undoneBy: '', inferred: false });
    return S.entries.get(id);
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
    entry.changes.set(key, old ? { ...c, from: old.from, timing: longer(old.timing, c.timing), exit: old.exit, certain: old.certain || c.certain, cut: old.cut && c.cut } : c);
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
      for (const e of S.entries.values()) { const c = e.changes.get(key); if (c) c.exit = longer(c.exit, t.timing); }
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

  function outsideChanges() {
    const out = [];
    const linked = new Set(elementsOf(S.root).flatMap((el) =>
      ['aria-controls', 'aria-describedby', 'aria-owns', 'aria-labelledby'].flatMap((a) => (el.getAttribute(a) ?? '').split(/\s+/))).filter(Boolean));
    for (const [node, was] of S.touched) {
      if (!node.isConnected || S.noise.has(node) || within(node, S.root) || S.near.includes(node)) continue;
      if (!node.checkVisibility({ opacityProperty: true, visibilityProperty: true }) || S.outside.has(node)) continue;
      const c = { kind: was.added ? 'added' : 'shown', node, outside: true, certain: !!node.id && linked.has(node.id) };
      if (c.kind === 'shown') {
        if (was.visible) continue;
        c.html = clip(redact(clean(node)), 1500);
        c.base = baseOf(node, new Map());
      }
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
        S.noise.add(el); // nobody touched anything: the page does this by itself
        S.noisePaths.add(pathOf(el));
        continue;
      }
      if (S.noise.has(el) || ticking(m, el, now)) continue;
      real = true;
      const inside = within(el, S.root);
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
      if (S.root.matches(':hover')) return wake();
      check();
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
    S.phase = 'ready';
    S.settledAt = S.lastInput = t;
    S.base = baseOf(S.root, S.rest);
    const r = S.root.getBoundingClientRect();
    post({ type: 'recBase', base: S.base, size: [r.width, r.height].map((n) => Math.round(n * 100) / 100) });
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
      if (t) { if (S.over !== t) { S.over = t; begin('hover', t); } } else leave();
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
      if (!t.matches('input[type=checkbox], input[type=radio], input[type=range], select')) { S.fields.add(t); noteTyped(); begin('type', t); }
    },
  };
  function leave() {
    if (!S?.over) return;
    S.over = null;
    S.lastInput = performance.now();
    begin('leave', null);
  }
  function listen(on) {
    const fn = on ? 'addEventListener' : 'removeEventListener';
    for (const [t, h] of Object.entries(handlers)) window[fn](t, h, { capture: true, passive: true });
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
    const active = S.phase === 'ready' && S.step && !S.step.settled && S.step.target;
    post({ type: 'recStatus', phase: S.phase, active: active ? `${S.step.type} on ${pathOf(S.step.target)}` : '' });
  }

  // Moving across a page causes many small steps, so group their reports.
  function publish() {
    if (S.pubTimer) return;
    const s = S;
    S.pubTimer = setTimeout(() => { s.pubTimer = 0; if (S === s) report(); }, Math.max(0, 150 - (performance.now() - S.pubAt)));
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
    for (const e of S.entries.values()) {
      const style = new Map(), other = [];
      for (const [key, c] of e.changes) {
        const path = pathOf(c.node) + (c.pseudo ?? '');
        if (S.noisePaths.has(pathOf(c.node)) && c.kind === 'text') continue;
        if (S.noisePaths.has(`${pathOf(c.node)}|${c.pseudo ?? ''}|${c.prop}`)) continue;
        const info = {
          from: c.from, to: c.to, timing: c.timing ?? null, exit: c.exit ?? null,
          rule: c.why?.rule.text ?? (c.inline ? 'inline style set by script' : ''), persists: !!c.persists, cut: !!c.cut,
        };
        if (c.kind === 'style') { if (!style.has(path)) style.set(path, []); style.get(path).push([c.prop, info]); }
        else other.push({
          kind: c.kind, el: path, prop: c.prop ?? '', from: c.from ?? null, to: c.to ?? null, html: c.html ?? '', base: c.base ?? null, styles: c.styles ?? null,
          rule: info.rule, outside: !!c.outside, certain: !!c.certain, leaves: c.leaves ?? '', after: c.after ?? 0, persists: info.persists,
        });
      }
      if (!style.size && !other.length && !e.animations.length) continue;
      entries.push({
        type: e.type, detail: e.detail, el: e.node ? pathOf(e.node) : '', toggles: e.toggles, undoneBy: e.undoneBy, animations: e.animations,
        styles: [...style].map(([el, rows]) => ({ el, rows: collapse(rows, (i) => JSON.stringify(i)) })), other,
      });
    }
    const notes = [];
    if (S.unreadable.size) notes.push(`Chrome blocks reading these stylesheets, so the rules behind some changes are unknown: ${[...S.unreadable].join(', ')}`);
    if (S.capped) notes.push(`The component is large; only its first ${MAX_ELEMENTS} elements were compared.`);
    if (S.root.querySelector('iframe')) notes.push('Content inside embedded frames.');
    post({ type: 'rec', entries, rest: [...S.restAnimations.values()], declared: unusedRules(), notes, cost: S.cost });
  }

  // ---------- Start and stop ----------

  function start(root, send) {
    stop();
    post = send;
    S = {
      root, phase: 'waiting', t0: performance.now(), paths: new WeakMap(), segments: new WeakMap(), ignored: new WeakSet(), busy: false, lookedAt: 0, look: true, relevant: new Set(), pubTimer: 0, pubAt: 0, rest: new Map(), last: new Map(), step: null, over: null,
      entries: new Map(), restAnimations: new Map(), rules: [], unreadable: new Set(), noise: new WeakSet(), noisePaths: new Set(),
      touched: new Map(), outside: new Map(), addedAt: new WeakMap(), visible: new WeakSet(), fields: new Set(), typed: [], near: [], shadows: [],
      lastInput: 0, lastChange: 0, settledAt: 0, pressed: -1e9, capped: false, cost: 0,
    };
    const all = elementsOf(root);
    all.forEach(pathOf);
    S.initial = initialValues();
    S.shadows = all.map((e) => e.shadowRoot).filter(Boolean);
    all.filter(isField).forEach((f) => S.fields.add(f));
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
