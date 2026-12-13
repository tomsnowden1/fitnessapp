// Small, quick animations. Everything here is skipped when the phone asks for reduced motion.
// The app redraws the whole screen on most taps, so animations are one-shot: we say what to
// animate before a redraw, and apply it to the fresh elements afterwards.

const RM = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: true };
export const reduced = () => RM.matches;
export const EASE = 'cubic-bezier(.2,.8,.2,1)';
const wait = ms => new Promise(r => setTimeout(r, ms));

let queued = [];
let flipRects = null;

/** Mark elements (by selector) to get a CSS class for one animation after the next redraw. */
export function after(selector, cls) { if (!reduced()) queued.push([selector, cls]); }

/** Remember where the exercise cards are now, so after the redraw they glide to their new spots. */
export function flipNext() { if (!reduced()) flipRects = rects('.editor .ex[data-ex]', 'ex'); }

function rects(sel, key) {
  const m = new Map();
  for (const el of document.querySelectorAll(sel)) m.set(el.dataset[key], el.getBoundingClientRect().top);
  return m;
}

/** Call right after a redraw. */
export function apply() {
  for (const [sel, cls] of queued) for (const el of document.querySelectorAll(sel)) {
    el.classList.add(cls);
    el.addEventListener('animationend', () => el.classList.remove(cls), { once: true });
  }
  queued = [];
  if (flipRects) {
    const before = flipRects; flipRects = null;
    for (const el of document.querySelectorAll('.editor .ex[data-ex]')) {
      const top = before.get(el.dataset.ex);
      if (top == null) continue;
      glide(el, top - el.getBoundingClientRect().top);
    }
  }
}

/** Slide an element from `dy` px away back to where it is now. */
export function glide(el, dy, extra = '') {
  if (reduced() || Math.abs(dy) < 1 || !el.animate) return;
  el.animate([{ transform: `translateY(${dy}px) ${extra}` }, { transform: `translateY(0) ${extra}` }], { duration: 200, easing: EASE });
}

/** Fold an element away (fade + collapse its height) before it is removed from the data. */
export async function collapse(el, { slide = false } = {}) {
  if (!el || reduced() || !el.animate) return;
  const h = el.getBoundingClientRect().height;
  const cs = getComputedStyle(el);
  el.style.overflow = 'hidden';
  el.style.pointerEvents = 'none';
  if (slide) {
    el.animate([{ transform: el.style.transform || 'translateX(0)' }, { transform: 'translateX(-105%)' }], { duration: 140, easing: 'ease-in', fill: 'forwards' });
    await wait(130);
  }
  el.animate([
    { height: h + 'px', opacity: 1, marginTop: cs.marginTop, marginBottom: cs.marginBottom, paddingTop: cs.paddingTop, paddingBottom: cs.paddingBottom },
    { height: '0px', opacity: 0, marginTop: '0px', marginBottom: '0px', paddingTop: '0px', paddingBottom: '0px' },
  ], { duration: 170, easing: EASE, fill: 'forwards' });
  await wait(165);
}

/** Snap a half-swiped row back into place. */
export function snapBack(el, done) {
  if (reduced() || !el.animate) { el.style.transform = ''; done(); return; }
  const from = el.style.transform || 'translateX(0)';
  el.style.transform = '';
  el.animate([{ transform: from }, { transform: 'translateX(0)' }], { duration: 180, easing: EASE }).onfinish = done;
}

/** The sheet (pop-up menu) slides down and fades before it is cleared. */
export function closeSheet(box, done) {
  if (reduced()) { done(); return; }
  clearTimeout(closeSheet.t);
  box.classList.add('out');
  closeSheet.t = setTimeout(done, 170);
}
export function cancelClose(box) { clearTimeout(closeSheet.t); const was = box.classList.contains('out'); box.classList.remove('out'); return was; }
