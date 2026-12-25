// Injected on demand by the panel. Owns element picking, the on-page overlay
// and reading component data. Everything is torn down when the panel's port closes.
(() => {
  if (globalThis.__facet?.alive()) return;
  globalThis.__facet?.stop();

  const ACCENT = '#0fa58f';
  const MEASURE = '#e5484d';
  const GLIDE_MS = 70;

  let port = null;
  let overlay = null;
  let picking = false;
  let current = null;      // element under consideration while picking
  let selected = null;
  let preview = null;      // element hovered in the panel
  let pointerTarget = null;
  let pointer = null;
  let trail = [];          // children we came up from, so Down retraces Up
  let refs = [];           // elements the panel can refer to by index
  let swallowTail = false; // eat the rest of the click that made a selection
  const heldKeys = new Set();
  let raf = 0;
  let timer = 0;
  let awakeUntil = 0;      // draw every frame until then; otherwise just check now and then
  let starting = 0;        // the recorder starts after the outline has been painted
  const recorder = globalThis.__facetRecorder;
  let hoverState = '';     // whether the pointer is on the selection / on the page
  let rereadDue = false;

  // ---------- DOM helpers (cross open shadow roots) ----------

  const parentOf = (el) =>
    el.parentElement || (el.getRootNode() instanceof ShadowRoot ? el.getRootNode().host : null);

  const ancestors = (el) => {
    const out = [];
    for (let n = parentOf(el); n; n = parentOf(n)) out.push(n);
    return out;
  };

  const SKIP = new Set(['SCRIPT', 'STYLE', 'LINK', 'META', 'TEMPLATE', 'NOSCRIPT', 'HEAD']);
  const childrenOf = (el) =>
    [...(el.shadowRoot?.children ?? []), ...el.children].filter(
      (c) => !SKIP.has(c.tagName) && c !== overlay?.host
    );

  // Hovering an icon should offer the icon, not one of its paths.
  const promote = (el) => {
    while (el?.ownerSVGElement) el = el.ownerSVGElement;
    return el;
  };

  const hitTest = (x, y) => {
    if (overlay) overlay.frames.style.display = 'none'; // look through our iframe covers
    let el = document.elementFromPoint(x, y);
    if (overlay) overlay.frames.style.display = '';
    while (el?.shadowRoot) {
      const inner = el.shadowRoot.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
    }
    return promote(el);
  };

  const classesOf = (el) => [...el.classList];
  const labelOf = (el) => ({
    tag: el.localName,
    id: el.id || '',
    cls: classesOf(el)[0] || '',
  });

  // ---------- Overlay ----------

  function createOverlay() {
    const host = document.createElement('facet-overlay');
    const pin = {
      all: 'initial', position: 'fixed', inset: '0', width: '100vw', height: '100vh',
      margin: '0', padding: '0', border: '0', background: 'transparent', overflow: 'hidden',
      display: 'block', 'pointer-events': 'none', 'z-index': '2147483647',
    };
    for (const [k, v] of Object.entries(pin)) host.style.setProperty(k, v, 'important');
    host.setAttribute('aria-hidden', 'true');
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = `
      <style>
        div { position: absolute; box-sizing: border-box; pointer-events: none; }
        .box { top: 0; left: 0; opacity: 0; will-change: transform; }
        .box.on { opacity: 1; }
        .glide { transition: transform ${GLIDE_MS}ms cubic-bezier(.2,.8,.2,1), width ${GLIDE_MS}ms cubic-bezier(.2,.8,.2,1), height ${GLIDE_MS}ms cubic-bezier(.2,.8,.2,1); }
        #hover { background: ${ACCENT}1c; box-shadow: inset 0 0 0 2px ${ACCENT}, 0 0 0 1px #ffffffc0; }
        #select { box-shadow: 0 0 0 2px ${ACCENT}, 0 0 0 3px #ffffffb0; }
        #select.rec { box-shadow: none; outline: 1px dashed ${ACCENT}; outline-offset: 5px; }
        #select.rec i { display: none; }
        #select i { position: absolute; width: 7px; height: 7px; box-sizing: border-box; background: #fff; border: 2px solid ${ACCENT}; border-radius: 2px; }
        #select i:nth-child(1) { top: -5px; left: -5px; } #select i:nth-child(2) { top: -5px; right: -5px; }
        #select i:nth-child(3) { bottom: -5px; left: -5px; } #select i:nth-child(4) { bottom: -5px; right: -5px; }
        .chip { top: 0; left: 0; display: none; gap: 7px; align-items: center; max-width: 340px; height: 22px; padding: 0 8px;
          border-radius: 5px; background: #14191d; color: #f2f5f6; white-space: nowrap;
          font: 500 11px/22px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; box-shadow: 0 2px 8px #0005, 0 0 0 1px #ffffff26; }
        .chip.on { display: flex; }
        .chip b { font-weight: 600; color: #5fe0ca; overflow: hidden; text-overflow: ellipsis; }
        .chip span { color: #aab4ba; flex: none; }
        .cover { pointer-events: auto; cursor: crosshair; }
        .line { background: ${MEASURE}; }
        .gap { padding: 0 4px; border-radius: 3px; background: ${MEASURE}; color: #fff; transform: translate(-50%, -50%);
          font: 600 10px/15px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
        @media (prefers-reduced-motion: reduce) { .glide { transition: none; } }
      </style>
      <div id="frames"></div>
      <div id="select" class="box"><i></i><i></i><i></i><i></i></div>
      <div id="hover" class="box"></div>
      <div id="guides"></div>
      <div class="chip"><b></b><span></span></div>`;
    const $ = (s) => root.querySelector(s);
    const makeBox = (node) => ({ node, el: null, key: '', glideUntil: 0 });
    return {
      host,
      hover: makeBox($('#hover')),
      select: makeBox($('#select')),
      guides: $('#guides'), frames: $('#frames'), frameKey: '', chip: $('.chip'), chipName: $('.chip b'), chipMeta: $('.chip span'),
      guideKey: '', chipKey: '',
    };
  }

  // The top layer keeps the overlay above modal dialogs; re-showing moves it to the front.
  function raise() {
    if (!overlay) return;
    if (!overlay.host.isConnected) document.documentElement.append(overlay.host);
    try {
      overlay.host.popover = 'manual';
      if (overlay.host.matches(':popover-open')) overlay.host.hidePopover();
      overlay.host.showPopover();
    } catch { /* z-index still applies without the top layer */ }
  }

  function placeBox(box, el, now) {
    if (el !== box.el) {
      const animate = box.el && el;
      box.el = el;
      box.key = '';
      box.node.classList.toggle('on', !!el);
      box.node.classList.toggle('glide', !!animate);
      box.glideUntil = animate ? now + GLIDE_MS : 0;
    }
    if (!el) return null;
    const r = el.getBoundingClientRect();
    const key = `${r.left},${r.top},${r.width},${r.height}`;
    if (key !== box.key) {
      // Glide between elements, but stick rigidly while scrolling or resizing.
      if (box.key && now > box.glideUntil) box.node.classList.remove('glide');
      box.key = key;
      awakeUntil = Math.max(awakeUntil, now + 400); // it's moving, so keep up with it
      box.node.style.transform = `translate(${r.left}px, ${r.top}px)`;
      box.node.style.width = `${r.width}px`;
      box.node.style.height = `${r.height}px`;
    }
    return r;
  }

  function placeChip(el, r) {
    const { chip, chipName, chipMeta } = overlay;
    chip.classList.toggle('on', !!el);
    if (!el) { overlay.chipKey = ''; return; }
    const l = labelOf(el);
    const name = l.tag + (l.id ? `#${l.id}` : l.cls ? `.${l.cls}` : '');
    const meta = `${Math.round(r.width)}×${Math.round(r.height)}  ${getComputedStyle(el).display}`;
    const key = `${name}|${meta}|${r.left}|${r.top}|${innerWidth}|${innerHeight}`;
    if (key === overlay.chipKey) return;
    overlay.chipKey = key;
    chipName.textContent = name;
    chipMeta.textContent = meta;
    const w = chip.offsetWidth, h = 22, gap = 7;
    let y = r.top - h - gap;
    if (y < 4) y = r.bottom + gap;
    if (y + h > innerHeight - 4) y = Math.max(4, r.top + gap);
    const x = Math.min(Math.max(4, r.left), innerWidth - w - 4);
    chip.style.transform = `translate(${x}px, ${y}px)`;
  }

  // Distances from the selected element (a) to the hovered one (b).
  function gaps(a, b) {
    const out = [];
    const h = (x1, x2, y) => x2 - x1 >= 1 && out.push({ x: x1, y, w: x2 - x1, h: 1, n: x2 - x1 });
    const v = (y1, y2, x) => y2 - y1 >= 1 && out.push({ x, y: y1, w: 1, h: y2 - y1, n: y2 - y1 });
    const midY = (Math.max(a.top, b.top) + Math.min(a.bottom, b.bottom)) / 2;
    const midX = (Math.max(a.left, b.left) + Math.min(a.right, b.right)) / 2;
    const apartX = b.left >= a.right || a.left >= b.right;
    const apartY = b.top >= a.bottom || a.top >= b.bottom;
    if (apartX && apartY) {
      // Diagonal: an elbow between the nearest corners, so the two labels never overlap.
      const x = b.left >= a.right ? a.right : a.left;
      const y = b.top >= a.bottom ? b.top : b.bottom;
      b.top >= a.bottom ? v(a.bottom, y, x) : v(y, a.top, x);
      b.left >= a.right ? h(x, b.left, y) : h(b.right, x, y);
      return out;
    }
    if (apartX) b.left >= a.right ? h(a.right, b.left, midY) : h(b.right, a.left, midY);
    if (apartY) b.top >= a.bottom ? v(a.bottom, b.top, midX) : v(b.bottom, a.top, midX);
    if (!apartX && !apartY) {
      h(Math.min(a.left, b.left), Math.max(a.left, b.left), midY);
      h(Math.min(a.right, b.right), Math.max(a.right, b.right), midY);
      v(Math.min(a.top, b.top), Math.max(a.top, b.top), midX);
      v(Math.min(a.bottom, b.bottom), Math.max(a.bottom, b.bottom), midX);
    }
    return out;
  }

  function placeGuides(a, b) {
    const list = a && b ? gaps(a, b) : [];
    const key = JSON.stringify(list);
    if (key === overlay.guideKey) return;
    overlay.guideKey = key;
    overlay.guides.replaceChildren(...list.flatMap((g) => {
      const line = document.createElement('div');
      line.className = 'line';
      line.style.cssText = `left:${Math.round(g.x)}px;top:${Math.round(g.y)}px;width:${Math.round(g.w)}px;height:${Math.round(g.h)}px`;
      const tag = document.createElement('div');
      tag.className = 'gap';
      tag.textContent = Math.round(g.n);
      tag.style.cssText = `left:${g.x + g.w / 2}px;top:${g.y + g.h / 2}px`;
      return [line, tag];
    }));
  }

  let frameList = [], framesAt = -1e9;
  // Input inside an iframe never reaches this document, so cover iframes while selecting.
  function placeFrameCovers(on) {
    if (on && performance.now() - framesAt > 500) {
      framesAt = performance.now();
      frameList = document.querySelectorAll('iframe, frame, object, embed');
    }
    if (!on) framesAt = -1e9;
    const rects = on ? [...frameList].map((f) => f.getBoundingClientRect()) : [];
    const css = rects.map((r) => `left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`);
    const key = css.join('|');
    if (key === overlay.frameKey) return;
    overlay.frameKey = key;
    overlay.frames.replaceChildren(...css.map((c) => {
      const d = document.createElement('div');
      d.className = 'cover';
      d.style.cssText = c;
      return d;
    }));
  }

  // A component picked with the mouse is first read in its hover state. Read it again
  // once the pointer has left it (or the page) and its transitions have finished.
  function rereadAtRest() {
    if (!selected) return;
    const state = `${selected.matches(':hover')},${document.documentElement.matches(':hover')}`;
    if (hoverState !== state) {
      if (hoverState.includes('true')) rereadDue = true;
      hoverState = state;
    }
    if (!rereadDue || selected.matches(':hover')) return;
    const moving = [selected, ...ancestors(selected)].some((el) =>
      el.getAnimations().some((a) => a instanceof CSSTransition && a.playState === 'running'));
    if (moving) return;
    rereadDue = false;
    post({ type: 'updated', data: describe(selected) });
  }

  function frame(now) {
    raf = 0;
    if (!overlay) return;
    if (selected && !selected.isConnected) {
      selected = null;
      trail = [];
      recorder.stop();
      post({ type: 'lost' });
    }
    if (current && !current.isConnected) current = null;
    if (preview && !preview.isConnected) preview = null;
    if (!overlay.host.isConnected) raise();

    overlay.select.node.classList.toggle('rec', recorder.active()); // stay out of the design's way
    const hot = preview || (picking ? current : null);
    const sel = placeBox(overlay.select, selected, now);
    const hov = placeBox(overlay.hover, hot === selected ? null : hot, now);
    placeChip(hot, hot === selected ? sel : hov);
    placeGuides(picking ? sel : null, hov);
    placeFrameCovers(picking || swallowTail);
    rereadAtRest();
    if (picking || preview || swallowTail || (selected && now < awakeUntil)) raf = requestAnimationFrame(frame);
    else if (selected) timer = setTimeout(draw, 150);
    else overlay.host.remove();
  }
  function draw() {
    clearTimeout(timer);
    raf ||= requestAnimationFrame(frame);
  }
  function stayAwake() {
    if (!selected) return;
    awakeUntil = performance.now() + 400;
    draw();
  }

  function show() {
    overlay ||= createOverlay();
    raise();
    draw();
  }

  // ---------- Picking ----------

  const cursorSheet = new CSSStyleSheet();
  // Naming the usual clickable things, because a rule for * restyles the whole page and freezes large ones.
  cursorSheet.replaceSync(`html, a, button, input, textarea, select, label, summary, [role=button], [role=link],
    [role=tab], [role=menuitem], [role=option], [role=checkbox], [role=switch], [onclick] { cursor: crosshair !important; }`);

  function setPicking(on) {
    if (picking === on) return;
    picking = on;
    trail = [];
    current = null;
    pointerTarget = null;
    document.adoptedStyleSheets = on
      ? [...document.adoptedStyleSheets, cursorSheet]
      : document.adoptedStyleSheets.filter((s) => s !== cursorSheet);
    if (on) show();
    else draw();
    post({ type: 'mode', picking });
    sendHover();
  }

  function setCurrent(el) {
    if (!el || el === current) return;
    // Entering a dialog that opened after us: move back to the front.
    if (el.closest?.(':modal, :popover-open') !== current?.closest?.(':modal, :popover-open')) raise();
    current = el;
    draw();
    sendHover();
  }

  function sendHover() {
    post({ type: 'hover', label: picking && current ? labelOf(current) : null });
  }

  function select(el, keepTrail = false) {
    if (!el?.isConnected) return;
    if (!keepTrail) trail = [];
    selected = el;
    preview = null;
    hoverState = '';
    rereadDue = false;
    if (picking) setPicking(false);
    stayAwake();
    show();
    recorder.stop();
    post({ type: 'selected', data: describe(el) });
    record();
  }

  // Reading a large page takes a moment, so let the outline appear first.
  function record() {
    clearTimeout(starting);
    requestAnimationFrame(() => {
      clearTimeout(starting);
      starting = setTimeout(() => { if (port && selected && !picking) recorder.start(selected, post); }, 0);
    });
  }

  function step(from, dir) {
    if (dir === 'up') {
      const p = parentOf(from);
      if (p) trail.push(from);
      return p;
    }
    if (dir === 'down') {
      const back = trail.pop();
      if (back?.isConnected && parentOf(back) === from) return back;
      trail = [];
      return childrenOf(from)[0];
    }
    const p = parentOf(from);
    const sibs = p ? childrenOf(p) : [];
    const next = sibs[sibs.indexOf(from) + (dir === 'next' ? 1 : -1)];
    if (next) trail = [];
    return next;
  }

  function navigate(dir) {
    if (picking) {
      const from = current || selected;
      if (from) setCurrent(step(from, dir));
    } else if (selected) {
      const el = step(selected, dir);
      if (el) {
        select(el, true);
        el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    }
  }

  const block = (e) => {
    e.preventDefault();
    e.stopImmediatePropagation();
  };

  function onPointer(e) {
    if (!picking) {
      if (e.type === 'pointermove') stayAwake();
      if (!swallowTail) return;
      if (e.type === 'pointerdown') { swallowTail = false; return; } // a new gesture
      block(e);
      // click follows pointerup immediately, but never comes for disabled controls
      if (e.type === 'pointerup') setTimeout(() => { swallowTail = false; }, 60);
      return;
    }
    if (e.type === 'pointermove' || e.type === 'pointerdown') {
      pointer = { x: e.clientX, y: e.clientY };
      const el = e.composedPath().find((n) => n instanceof Element);
      aim(el === overlay?.host ? hitTest(e.clientX, e.clientY) : promote(el));
    }
    block(e);
    if (e.type === 'pointerdown' && e.button === 0 && current) {
      swallowTail = true;
      select(current);
    }
  }

  function aim(el) {
    if (!el || el === pointerTarget) return; // keep keyboard adjustments while the mouse jitters
    pointerTarget = el;
    trail = [];
    setCurrent(el);
  }

  const KEYS = { ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'prev', ArrowRight: 'next' };

  function onKey(e) {
    if (e.type !== 'keydown') {
      if (heldKeys.has(e.code)) {
        block(e);
        if (e.type === 'keyup') heldKeys.delete(e.code);
      }
      return;
    }
    if (!picking || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!command(e.key)) return;
    heldKeys.add(e.code);
    block(e);
  }

  function command(key) {
    if (KEYS[key]) navigate(KEYS[key]);
    else if (key === 'Enter') { if (current) select(current); }
    else if (key === 'Escape') setPicking(false);
    else return false;
    return true;
  }

  const onScroll = () => { stayAwake(); if (picking && pointer) aim(hitTest(pointer.x, pointer.y)); };

  // Touch listeners can slow scrolling, so unlike the guard's they exist only while connected.
  function listen(on) {
    Object.assign(globalThis.__facetGuard, { pointer: on ? onPointer : null, key: on ? onKey : null });
    const fn = on ? 'addEventListener' : 'removeEventListener';
    for (const type of ['touchstart', 'touchend']) window[fn](type, onPointer, { capture: true, passive: false });
    window[fn]('resize', stayAwake, { passive: true });
    window[fn]('scroll', onScroll, { capture: true, passive: true });
  }

  // ---------- Reading a component ----------

  function selectorOf(el) {
    const root = el.getRootNode();
    const unique = (s) => root.querySelectorAll(s).length === 1;
    const parts = [];
    for (let n = el; n; n = n.parentElement) {
      if (n.id && unique(`#${CSS.escape(n.id)}`)) {
        parts.unshift(`#${CSS.escape(n.id)}`);
        break;
      }
      let s = CSS.escape(n.localName) + classesOf(n).slice(0, 2).map((c) => `.${CSS.escape(c)}`).join('');
      const same = n.parentElement ? [...n.parentElement.children].filter((c) => c.localName === n.localName) : [];
      if (same.length > 1 && same.some((c) => c !== n && c.matches(s))) s += `:nth-of-type(${same.indexOf(n) + 1})`;
      parts.unshift(s);
      if (unique(parts.join(' > '))) break;
    }
    const own = parts.join(' > ');
    return root instanceof ShadowRoot ? `${selectorOf(root.host)} >> ${own}` : own;
  }

  const KINDS = [
    ['Dialog', 'dialog,[role=dialog],[role=alertdialog]'], ['Navigation', 'nav,[role=navigation]'],
    ['Button', 'button,[role=button],input[type=button],input[type=submit]'], ['Link', 'a[href]'],
    ['Menu', '[role=menu],[role=listbox]'], ['Tabs', '[role=tablist]'], ['Form', 'form'],
    ['Field', 'input,select,textarea'], ['Media', 'img,picture,video,canvas,svg'], ['Heading', 'h1,h2,h3,h4,h5,h6'],
    ['List', 'ul,ol,[role=list]'], ['Table', 'table'], ['Frame', 'iframe'], ['Header', 'header'], ['Footer', 'footer'],
    ['Section', 'section,main,article,aside'], ['Text', 'p,span,strong,em,label,small,blockquote'],
  ];

  const ownText = (el) =>
    [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join(' ').replace(/\s+/g, ' ').trim();
  const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

  const ref = (el) => refs.push(el) - 1;

  function treeOf(el, budget, depth = 0) {
    const node = { ref: ref(el), ...labelOf(el), text: clip(recorder.redact(ownText(el)), 60), kids: [], more: 0 };
    const kids = childrenOf(el);
    for (const k of kids) {
      if (depth >= 6 || budget.left <= 0) break;
      budget.left--;
      node.kids.push(treeOf(k, budget, depth + 1));
    }
    node.more = kids.length - node.kids.length;
    return node;
  }

  const px = (v) => Math.round(parseFloat(v) * 100) / 100 || 0;
  const sides = (cs, pre, post = '') =>
    ['top', 'right', 'bottom', 'left'].map((s) => px(cs.getPropertyValue(`${pre}-${s}${post}`)));

  // [property, value to treat as "not set"]
  const STYLE_GROUPS = {
    Layout: [
      ['display'], ['position', 'static'], ['inset', 'auto'], ['z-index', 'auto'], ['float', 'none'],
      ['flex-direction', 'row'], ['flex-wrap', 'nowrap'], ['grid-template-columns', 'none'], ['grid-template-rows', 'none'],
      ['justify-content', 'normal'], ['align-items', 'normal'], ['gap', 'normal'],
      ['flex', '0 1 auto'], ['align-self', 'auto'], ['overflow', 'visible'],
    ],
    Size: [
      ['width'], ['height'], ['min-width', 'auto', '0px'], ['max-width', 'none'], ['min-height', 'auto', '0px'],
      ['max-height', 'none'], ['aspect-ratio', 'auto'], ['box-sizing'], ['margin', '0px'], ['padding', '0px'],
    ],
    Typography: [
      ['font-family'], ['font-size'], ['font-weight'], ['line-height'], ['letter-spacing', 'normal'],
      ['text-align', 'start'], ['text-transform', 'none'], ['text-decoration-line', 'none'], ['white-space', 'normal'], ['color'],
    ],
    Surface: [
      ['background-color', 'rgba(0, 0, 0, 0)'], ['background-image', 'none'], ['border-radius', '0px'],
      ['box-shadow', 'none'], ['opacity', '1'], ['filter', 'none'], ['backdrop-filter', 'none'],
    ],
    Motion: [
      ['transform', 'none'], ['transition', 'all', 'all 0s ease 0s', 'none'], ['animation-name', 'none'],
      ['cursor', 'auto'],
    ],
  };

  function stylesOf(cs) {
    return Object.entries(STYLE_GROUPS).map(([name, props]) => {
      const rows = props
        .map(([p, ...unset]) => [p, cs.getPropertyValue(p), unset])
        .filter(([, v, unset]) => v && !unset.includes(v))
        .map(([p, v]) => [p, v]);
      if (name === 'Surface') {
        const w = sides(cs, 'border', '-width');
        if (w.some(Boolean)) {
          const all = ['top', 'right', 'bottom', 'left'].map((s) =>
            ['width', 'style', 'color'].map((k) => cs.getPropertyValue(`border-${s}-${k}`)).join(' '));
          if (new Set(all).size === 1) rows.push(['border', all[0]]);
          else ['top', 'right', 'bottom', 'left'].forEach((s, i) => w[i] && rows.push([`border-${s}`, all[i]]));
        }
      }
      return { name, rows };
    }).filter((g) => g.rows.length);
  }

  function describe(el) {
    refs = [];
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const path = [];
    for (let n = el; n; n = parentOf(n)) path.unshift({ ref: ref(n), ...labelOf(n) });
    const all = el.querySelectorAll('*').length + (el.shadowRoot?.querySelectorAll('*').length ?? 0);
    return {
      ...labelOf(el),
      classes: classesOf(el),
      kind: KINDS.find(([, s]) => el.matches(s))?.[0] ?? 'Container',
      selector: selectorOf(el),
      role: el.getAttribute('role') || '',
      aria: el.getAttribute('aria-label') || el.getAttribute('alt') || '',
      text: clip(recorder.redact((el.innerText ?? '').replace(/\s+/g, ' ').trim()), 140),
      hovered: el.matches(':hover'),
      size: [px(r.width), px(r.height)],
      children: childrenOf(el).length,
      descendants: all,
      shadow: el.getRootNode() instanceof ShadowRoot ? 'Inside a shadow root' : el.shadowRoot ? 'Hosts a shadow root' : '',
      frame: el.localName === 'iframe' || el.localName === 'frame',
      canNav: {
        up: !!parentOf(el), down: childrenOf(el).length > 0,
        prev: hasSibling(el, -1), next: hasSibling(el, 1),
      },
      path,
      tree: treeOf(el, { left: 150 }),
      box: {
        margin: sides(cs, 'margin'), border: sides(cs, 'border', '-width'), padding: sides(cs, 'padding'),
        content: cs.display === 'inline' ? [px(r.width), px(r.height)] : [
          px(el.clientWidth - px(cs.paddingLeft) - px(cs.paddingRight)),
          px(el.clientHeight - px(cs.paddingTop) - px(cs.paddingBottom)),
        ],
      },
      styles: stylesOf(cs),
      page: { title: document.title, url: location.origin + location.pathname, viewport: [innerWidth, innerHeight] },
    };
  }

  function hasSibling(el, d) {
    const p = parentOf(el);
    if (!p) return false;
    const s = childrenOf(p);
    return !!s[s.indexOf(el) + d];
  }

  // ---------- Panel connection ----------

  const post = (m) => { try { port?.postMessage(m); } catch { /* panel closed */ } };

  function onMessage(m) {
    switch (m.type) {
      case 'pick': clearTimeout(starting); recorder.stop(); setPicking(true); break;
      case 'cancel': setPicking(false); break;
      case 'key': command(m.key); break;
      case 'nav': navigate(m.dir); break;
      case 'select': select(refs[m.ref]); break;
      case 'preview':
        preview = m.ref == null ? null : refs[m.ref];
        if (preview) show(); else draw();
        break;
      case 'refresh': if (selected) post({ type: 'updated', data: describe(selected) }); break;
      case 'record': if (selected) record(); break;
      case 'stopRecording': clearTimeout(starting); recorder.stop(); break;
      case 'clear': setPicking(false); selected = null; preview = null; draw(); break;
    }
  }

  function stop() {
    recorder.dispose();
    setPicking(false);
    listen(false);
    cancelAnimationFrame(raf);
    clearTimeout(timer);
    clearTimeout(starting);
    raf = 0;
    overlay?.host.remove();
    overlay = null;
    port = current = selected = preview = pointerTarget = null;
    refs = [];
    swallowTail = false;
  }

  function onConnect(p) {
    if (p.name !== 'facet') return;
    if (port) stop();
    port = p;
    listen(true);
    p.onMessage.addListener(onMessage);
    p.onDisconnect.addListener(() => { if (port === p) stop(); });
    post({ type: 'ready' });
  }
  chrome.runtime.onConnect.addListener(onConnect);

  globalThis.__facet = { alive: () => !!chrome.runtime?.id, stop };
})();
