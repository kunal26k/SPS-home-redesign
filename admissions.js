// Enquiry box: it comes in once the page head has scrolled away, steps aside whenever it would sit over a
// button, link, disclosure row or the footer, and the close button dismisses it for this visit.
(function () {
  const box = document.getElementById('stickWidget');
  const close = box && box.querySelector('.adm-stick__close');
  const head = document.querySelector('.pagehead');
  if (!box || !close || !head) return;

  const avoid = Array.from(document.querySelectorAll('main a, main button, main summary, .footer a, .footer'))
    .filter((el) => !box.contains(el) && el !== head);
  const footer = document.querySelector('.footer');
  let dismissed = false;
  let settle = 0;
  let queued = false;

  const covers = () => {
    const b = box.getBoundingClientRect();
    const pad = 12;
    const vh = window.innerHeight;
    // Measure where the box will sit, even while it is hidden: its fixed box is the same either way.
    if (footer && footer.getBoundingClientRect().top < vh) return true;
    return avoid.some((el) => {
      if (el === footer) return false;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0 || r.bottom < 0 || r.top > vh) return false;
      return r.left < b.right + pad && r.right > b.left - pad && r.top < b.bottom + pad && r.bottom > b.top - pad;
    });
  };

  const setOn = (on) => { box.classList.toggle('is-on', on); };

  const update = () => {
    queued = false;
    if (dismissed) return;
    const pastHead = head.getBoundingClientRect().bottom < window.innerHeight * 0.4;
    if (!pastHead || covers()) { setOn(false); return; }
    // Come back only once scrolling has settled, so the box does not flicker past a row of links.
    clearTimeout(settle);
    settle = setTimeout(() => { if (!dismissed && !covers()) setOn(true); }, 160);
  };
  const queue = () => { if (!queued) { queued = true; requestAnimationFrame(update); } };

  close.addEventListener('click', () => {
    dismissed = true;
    clearTimeout(settle);
    setOn(false);
    box.hidden = true;
    const main = document.getElementById('main');
    if (main) main.focus({ preventScroll: true });
  });

  window.addEventListener('scroll', queue, { passive: true });
  window.addEventListener('resize', queue);
  queue();
})();
