// Runs before the page's own scripts so that, while selecting, Facet sees input
// first and can keep it from the page. Does nothing until the inspector sets handlers.
(() => {
  if (globalThis.__facetGuard) return;
  const guard = (globalThis.__facetGuard = { pointer: null, key: null });
  const pointer = (e) => guard.pointer?.(e);
  const key = (e) => guard.key?.(e);
  const opts = { capture: true, passive: false };
  for (const t of [
    'pointerdown', 'pointerup', 'pointermove', 'pointerover', 'pointerout', 'pointerenter', 'pointerleave',
    'mousedown', 'mouseup', 'mousemove', 'mouseover', 'mouseout', 'mouseenter', 'mouseleave',
    'click', 'dblclick', 'auxclick', 'contextmenu', 'dragstart', 'selectstart',
  ]) addEventListener(t, pointer, opts);
  for (const t of ['keydown', 'keypress', 'keyup']) addEventListener(t, key, opts);
})();
