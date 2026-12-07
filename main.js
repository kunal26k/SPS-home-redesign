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
