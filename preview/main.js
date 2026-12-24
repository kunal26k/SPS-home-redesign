// Nav menu on small screens: a button, Escape, outside click and focus-out all close it.
(function () {
  const nav = document.querySelector('.nav__pill');
  const toggle = nav && nav.querySelector('.nav__toggle');
  const menu = nav && nav.querySelector('.nav__menu');
  if (!nav || !toggle || !menu) return;
  const isOpen = () => toggle.getAttribute('aria-expanded') === 'true';
  const setOpen = (open) => {
    toggle.setAttribute('aria-expanded', String(open));
    toggle.textContent = open ? 'Close' : 'Menu';
    nav.classList.toggle('is-open', open);
  };
  toggle.addEventListener('click', () => setOpen(!isOpen()));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && isOpen()) { setOpen(false); toggle.focus(); }
  });
  document.addEventListener('click', (e) => { if (isOpen() && !nav.contains(e.target)) setOpen(false); });
  nav.addEventListener('focusout', (e) => { if (isOpen() && e.relatedTarget && !nav.contains(e.relatedTarget)) setOpen(false); });
  menu.addEventListener('click', (e) => { if (e.target.closest('a')) setOpen(false); });
  matchMedia('(min-width: 60.0625rem)').addEventListener('change', (e) => { if (e.matches) setOpen(false); });
})();

// News & Events: one story is always open, the first on load; clicking the open one does nothing.
(function () {
  const faq = document.querySelector('.news-faq');
  if (!faq) return;
  const items = Array.from(faq.querySelectorAll('details.nf-item'));
  if (!items.length) return;
  items.forEach((d) => {
    d.querySelector('summary').addEventListener('click', (e) => { if (d.open) e.preventDefault(); });
    // Browsers without exclusive details groups: close the others by hand.
    d.addEventListener('toggle', () => { if (d.open) items.forEach((o) => { if (o !== d) o.open = false; }); });
  });
  if (!items.some((d) => d.open)) items[0].open = true;
})();

// Academics stacking cards: each card scales down slightly as the next slides over it. Ported from the Stacking Cards component on 21st.dev by Khoa Phan.
(function () {
  const stack = document.querySelector('.stack');
  if (!stack) return;
  const cards = Array.from(stack.querySelectorAll('.stack__card'));
  const n = cards.length;
  if (!n) return;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  // A pinned card taller than the space under its sticky top would hide its own bottom, so the stack falls back to a plain list.
  const fit = () => {
    stack.classList.remove('stack--flat');
    const items = Array.from(stack.querySelectorAll('.stack__item'));
    const notSticky = getComputedStyle(items[0]).position !== 'sticky';
    const tooTall = items.some((li) => parseFloat(getComputedStyle(li).top) + li.firstElementChild.offsetHeight > innerHeight);
    stack.classList.toggle('stack--flat', notSticky || tooTall);
  };
  fit();
  addEventListener('resize', fit);
  let queued = false;
  const reset = () => cards.forEach((c) => c.style.removeProperty('--stack-scale'));
  const update = () => {
    queued = false;
    if (reduce.matches) return;
    if (stack.classList.contains('stack--flat')) { reset(); return; }
    const rect = stack.getBoundingClientRect();
    const span = rect.height - innerHeight;
    const p = span > 0 ? Math.min(1, Math.max(0, -rect.top / span)) : 0;
    cards.forEach((c, i) => {
      const scaleTo = 1 - (n - i) * 0.03;
      const t = Math.min(1, Math.max(0, (p - i / n) / (1 - i / n)));
      c.style.setProperty('--stack-scale', String(1 - t * (1 - scaleTo)));
    });
  };
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(update); } };
  addEventListener('scroll', queue, { passive: true });
  addEventListener('resize', queue);
  reduce.addEventListener('change', () => { if (reduce.matches) reset(); else queue(); });
  if (reduce.matches) return;
  update();
})();

// Home banner video: plays muted on loop, never for reduced-motion visitors; a button pauses it (WCAG 2.2.2).
// It starts only after the page has loaded, so it does not slow the first view; the still picture shows until then.
(function () {
  const v = document.querySelector('.hero__video');
  const btn = document.querySelector('.hero__pause');
  if (!v || !btn) return;
  const still = window.matchMedia('(prefers-reduced-motion: reduce)');
  const set = (playing) => {
    btn.textContent = playing ? 'Pause video' : 'Play video';
    btn.setAttribute('aria-pressed', playing ? 'false' : 'true');
  };
  let userPaused = false;
  let waiting = !still.matches && document.readyState !== 'complete'; // about to start by itself
  v.muted = true; // the property, not only the attribute: Safari checks it before allowing autoplay
  const play = () => { const p = v.play(); if (p && p.catch) p.catch(() => set(false)); };
  btn.hidden = false;
  v.addEventListener('play', () => set(true));
  v.addEventListener('pause', () => set(false));
  btn.addEventListener('click', () => {
    if (waiting) { waiting = false; userPaused = true; set(false); return; } // paused before it started
    if (v.paused) { userPaused = false; play(); } else { userPaused = true; v.pause(); }
  });
  set(waiting);
  if (still.matches) return;
  // Low Power Mode and some Safari settings refuse autoplay; the first touch, click, key or scroll counts as permission
  const nudge = () => {
    if (v.paused && !userPaused) play();
    ['pointerdown', 'keydown', 'touchstart', 'scroll'].forEach((t) => window.removeEventListener(t, nudge));
  };
  const start = () => {
    waiting = false;
    if (!userPaused) play();
    ['pointerdown', 'keydown', 'touchstart', 'scroll'].forEach((t) => window.addEventListener(t, nudge, { passive: true }));
    // Start again when the tab comes back, unless the visitor paused it
    document.addEventListener('visibilitychange', () => { if (!document.hidden && v.paused && !userPaused) play(); });
  };
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
})();
