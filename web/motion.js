/* Small animation helpers on the Web Animations API. Every one of them does
 * nothing when the person has asked for reduced motion. */
(function () {
  'use strict';

  const query = window.matchMedia('(prefers-reduced-motion: reduce)');
  const EASE = 'cubic-bezier(.22, .9, .24, 1)';
  const reduced = () => query.matches;

  // Staggered entrance, only for things the person has just navigated to.
  function rise(list, options) {
    if (reduced()) return;
    const o = Object.assign({ y: 12, x: 0, scale: 1, step: 40, duration: 460, delay: 0, max: 16 }, options);
    Array.from(list).forEach((el, i) => {
      el.animate(
        [{ opacity: 0, transform: 'translate(' + o.x + 'px,' + o.y + 'px) scale(' + o.scale + ')' }, { opacity: 1, transform: 'none' }],
        { duration: o.duration, delay: o.delay + Math.min(i, o.max) * o.step, easing: EASE, fill: 'backwards' });
    });
  }

  // Bars that grow from the left: the degree strip and load meters.
  function grow(list, options) {
    if (reduced()) return;
    const o = Object.assign({ step: 14, duration: 420 }, options);
    Array.from(list).forEach((el, i) => {
      el.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }],
        { duration: o.duration, delay: i * o.step, easing: EASE, fill: 'backwards' });
    });
  }

  // SVG lines that draw themselves, like chalk.
  function draw(list, options) {
    if (reduced()) return;
    const o = Object.assign({ step: 22, duration: 640, delay: 0 }, options);
    Array.from(list).forEach((path, i) => {
      const length = path.getTotalLength();
      if (!length) return;
      const dash = length + ' ' + length;
      path.animate([{ strokeDasharray: dash, strokeDashoffset: length }, { strokeDasharray: dash, strokeDashoffset: 0 }],
        { duration: o.duration, delay: o.delay + Math.min(i, 30) * o.step, easing: 'ease-out', fill: 'backwards' });
    });
  }

  // A number that counts up to its value.
  function count(el, to, format) {
    const show = format || String;
    if (reduced()) { el.textContent = show(to); return; }
    const start = performance.now();
    const tick = now => {
      const k = Math.max(0, Math.min(1, (now - start) / 800));
      el.textContent = show(Math.round(to * (1 - Math.pow(1 - k, 3))));
      if (k < 1) requestAnimationFrame(tick);
    };
    el.textContent = show(0);
    requestAnimationFrame(tick);
  }

  /* A highlight that glides to whichever child matches `selected`. It follows
   * aria-current / aria-selected / aria-pressed by itself. */
  function slider(box, selected) {
    const mark = document.createElement('span');
    mark.className = 'slider';
    mark.setAttribute('aria-hidden', 'true');
    const move = () => {
      if (!mark.isConnected) box.prepend(mark);
      const on = box.querySelector(selected);
      if (!on || !on.offsetWidth) { mark.style.opacity = '0'; mark.classList.remove('ready'); return; }
      mark.style.opacity = '1';
      mark.style.width = on.offsetWidth + 'px';
      mark.style.height = on.offsetHeight + 'px';
      mark.style.transform = 'translate(' + on.offsetLeft + 'px,' + on.offsetTop + 'px)';
      if (!mark.classList.contains('ready')) requestAnimationFrame(() => mark.classList.add('ready'));
    };
    box.prepend(mark);
    new MutationObserver(move).observe(box, { subtree: true, childList: true, attributes: true, attributeFilter: ['aria-current', 'aria-selected', 'aria-pressed'] });
    new ResizeObserver(move).observe(box);
    move();
  }

  /* Swaps the theme with a circle that opens from the button that asked. */
  function reveal(apply, from) {
    if (reduced() || !document.startViewTransition || !from) { apply(); return; }
    const root = document.documentElement, box = from.getBoundingClientRect();
    const x = box.left + box.width / 2, y = box.top + box.height / 2;
    const radius = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    root.classList.add('theming');
    const transition = document.startViewTransition(apply);
    transition.ready.then(() => {
      root.animate({ clipPath: ['circle(0 at ' + x + 'px ' + y + 'px)', 'circle(' + radius + 'px at ' + x + 'px ' + y + 'px)'] },
        { duration: 560, easing: 'ease-in-out', pseudoElement: '::view-transition-new(root)' });
    }).catch(() => { /* transition skipped: the theme has still changed */ });
    transition.finished.finally(() => root.classList.remove('theming'));
  }

  window.Motion = { reduced, rise, grow, draw, count, slider, reveal };
})();
