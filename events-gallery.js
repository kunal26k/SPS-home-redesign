// Events & Gallery: month filter (tabs), album viewer (dialog), "Coming up" dates and the New tag.
// Without this script every album card is a link to its first full-size photo.
(function () {
  const section = document.getElementById('albums');
  const dataEl = document.getElementById('eg-data');
  const dlg = document.getElementById('eg-viewer');
  if (!section || !dataEl || !dlg || typeof dlg.showModal !== 'function') return;

  const DATA = JSON.parse(dataEl.textContent);
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const yearOf = (m) => (m >= 4 ? 2026 : 2027);
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');

  const tabs = Array.from(section.querySelectorAll('[role="tab"]'));
  const panel = document.getElementById('eg-panel');
  const titleEl = document.getElementById('eg-month-title');
  const metaEl = section.querySelector('.eg-panelmeta');
  const grid = section.querySelector('.eg-grid');
  const cards = Array.from(grid.querySelectorAll('.eg-card'));
  const empty = section.querySelector('.eg-empty');
  const note = section.querySelector('.eg-note');
  const countOf = (c) => DATA[c.id].photos.length;
  const monthOf = (c) => Number(c.dataset.month);

  // ---------- Month filter ----------
  function showMonth(tab, focus) {
    const m = Number(tab.dataset.month);
    tabs.forEach((t) => {
      const on = t === tab;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
    });
    panel.setAttribute('aria-labelledby', tab.id);
    if (focus) tab.focus();
    const shown = cards.filter((c) => monthOf(c) === m);
    cards.forEach((c) => { c.hidden = monthOf(c) !== m; });
    titleEl.textContent = MONTHS[m - 1] + ' ' + yearOf(m);
    if (shown.length) {
      const photos = shown.reduce((n, c) => n + countOf(c), 0);
      metaEl.hidden = false;
      metaEl.innerHTML = '';
      [plural(shown.length, 'album'), plural(photos, 'photo')].forEach((t) => {
        const s = document.createElement('span');
        s.className = 'num';
        s.textContent = t;
        metaEl.appendChild(s);
      });
      grid.hidden = false;
      empty.hidden = true;
    } else {
      metaEl.hidden = true;
      grid.hidden = true;
      const withAlbums = tabs.filter((t) => cards.some((c) => monthOf(c) === Number(t.dataset.month)));
      const first = withAlbums[0];
      empty.querySelector('.eg-empty__title').textContent = 'No albums for ' + MONTHS[m - 1] + ' ' + yearOf(m) + ' yet';
      const names = withAlbums.map((t) => MONTHS[Number(t.dataset.month) - 1] + ' ' + yearOf(Number(t.dataset.month)));
      empty.querySelector('.eg-empty__text').textContent = names.length ? 'Albums so far are in ' + names.join(', ') + '.' : 'No albums have been added to this year yet.';
      const back = empty.querySelector('.eg-empty__back');
      back.hidden = !first;
      if (first) { back.textContent = 'Show ' + names[0]; back.dataset.month = first.dataset.month; }
      empty.hidden = false;
    }
  }
  tabs.forEach((tab) => {
    tab.addEventListener('click', () => showMonth(tab, false));
    tab.addEventListener('keydown', (e) => {
      const i = tabs.indexOf(tab);
      let j = -1;
      if (e.key === 'ArrowRight') j = (i + 1) % tabs.length;
      else if (e.key === 'ArrowLeft') j = (i - 1 + tabs.length) % tabs.length;
      else if (e.key === 'Home') j = 0;
      else if (e.key === 'End') j = tabs.length - 1;
      if (j < 0) return;
      e.preventDefault();
      showMonth(tabs[j], true);
    });
  });
  empty.querySelector('.eg-empty__back').addEventListener('click', (e) => {
    const t = tabs.find((x) => x.dataset.month === e.currentTarget.dataset.month);
    if (t) showMonth(t, true);
  });
  // Keep the chosen month in view in the scrolling row on small screens.
  function centerTab(tab) {
    const row = tab.parentElement;
    if (row.scrollWidth > row.clientWidth) row.scrollLeft = tab.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2;
  }
  centerTab(tabs.find((t) => t.getAttribute('aria-selected') === 'true') || tabs[0]);

  // ---------- Viewer ----------
  const $ = (s) => dlg.querySelector(s);
  const fig = $('.eg-viewer__fig');
  const img = document.createElement('img');
  img.className = 'eg-viewer__img';
  img.loading = 'lazy';
  img.decoding = 'async';
  img.alt = '';
  const titleV = $('.eg-viewer__title');
  const descV = $('.eg-viewer__desc');
  const dateV = $('.eg-viewer__date');
  const catV = $('.eg-viewer__cat');
  const countV = $('.eg-viewer__count');
  const strip = $('.eg-viewer__strip');
  const dl = $('.eg-viewer__dl');
  const prev = $('.eg-viewer__prev');
  const next = $('.eg-viewer__next');
  let album = null;
  let at = 0;
  let opener = null;
  const pad = (n) => String(n).padStart(2, '0');

  function show(i) {
    const photos = DATA[album.id].photos;
    at = (i + photos.length) % photos.length;
    const [alt, w, h] = photos[at];
    const base = 'photos/events/' + album.id + '/' + pad(at + 1);
    img.width = w;
    img.height = h;
    img.alt = alt;
    img.src = base + '.jpg';
    if (!img.parentNode) fig.appendChild(img);
    countV.textContent = (at + 1) + ' of ' + photos.length;
    dl.href = base + '.jpg';
    dl.setAttribute('download', 'sps-' + album.id + '-' + pad(at + 1) + '.jpg');
    Array.from(strip.children).forEach((li, k) => {
      const b = li.firstChild;
      if (k === at) { b.setAttribute('aria-current', 'true'); strip.scrollLeft = li.offsetLeft - (strip.clientWidth - li.offsetWidth) / 2; }
      else b.removeAttribute('aria-current');
    });
  }

  function open(card, trigger, start) {
    const id = card.id;
    const photos = DATA[id].photos;
    album = { id };
    opener = trigger || card.querySelector('.eg-card__link');
    titleV.textContent = card.querySelector('.eg-card__title').textContent;
    descV.textContent = DATA[id].desc;
    const t = card.querySelector('time');
    dateV.textContent = t.textContent;
    dateV.setAttribute('datetime', t.getAttribute('datetime'));
    catV.textContent = card.querySelector('.eg-card__cat').textContent;
    strip.innerHTML = '';
    photos.forEach((p, k) => {
      const li = document.createElement('li');
      const b = document.createElement('button');
      b.type = 'button';
      b.setAttribute('aria-label', 'Photo ' + (k + 1) + ' of ' + photos.length);
      const im = document.createElement('img');
      im.src = 'photos/events/' + id + '/' + pad(k + 1) + '-t.jpg';
      im.alt = '';
      im.width = 72;
      im.height = 48;
      im.loading = 'lazy';
      im.decoding = 'async';
      b.appendChild(im);
      b.addEventListener('click', () => show(k));
      li.appendChild(b);
      strip.appendChild(li);
    });
    if (!dlg.open) dlg.showModal();
    show(start || 0);
    try { history.replaceState(null, '', '#' + id); } catch (err) { /* file or sandboxed origin */ }
  }

  dlg.addEventListener('close', () => {
    album = null;
    try { history.replaceState(null, '', location.pathname + location.search); } catch (err) { /* file or sandboxed origin */ }
    const o = opener;
    opener = null;
    if (o && o.isConnected) o.focus();
  });
  $('.eg-viewer__close').addEventListener('click', () => dlg.close());
  prev.addEventListener('click', () => show(at - 1));
  next.addEventListener('click', () => show(at + 1));
  dlg.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); show(at - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); show(at + 1); }
    else if (e.key === 'Home' && !strip.contains(document.activeElement)) { e.preventDefault(); show(0); }
    else if (e.key === 'End' && !strip.contains(document.activeElement)) { e.preventDefault(); show(DATA[album.id].photos.length - 1); }
  });
  let touchX = null;
  img.addEventListener('touchstart', (e) => { touchX = e.touches[0].clientX; }, { passive: true });
  img.addEventListener('touchend', (e) => {
    if (touchX === null) return;
    const dx = e.changedTouches[0].clientX - touchX;
    touchX = null;
    if (Math.abs(dx) > 40) show(at + (dx < 0 ? 1 : -1));
  });

  grid.addEventListener('click', (e) => {
    const a = e.target.closest('.eg-card__link');
    if (!a || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    e.preventDefault();
    open(a.closest('.eg-card'), a, 0);
  });

  // ---------- A hash that names an album opens it ----------
  let noteTimer;
  function say(text) {
    note.textContent = text;
    note.hidden = false;
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => { note.hidden = true; }, 2800);
  }
  function fromHash(scroll) {
    let id = '';
    try { id = decodeURIComponent(location.hash.slice(1)); } catch (err) { return; }
    if (!id) return;
    const card = DATA[id] ? document.getElementById(id) : null;
    if (card && card.classList.contains('eg-card')) {
      const tab = tabs.find((t) => Number(t.dataset.month) === monthOf(card));
      if (tab && tab.getAttribute('aria-selected') !== 'true') showMonth(tab, false);
      if (scroll) card.scrollIntoView({ block: 'center', behavior: 'auto' });
      if (!dlg.open) open(card, card.querySelector('.eg-card__link'), 0);
    } else if (!document.getElementById(id)) {
      say('That album could not be found.');
    }
  }
  window.addEventListener('hashchange', () => fromHash(true));
  fromHash(true);

  // ---------- Coming up: dates still ahead, from the school calendar ----------
  const upc = section.querySelector('.eg-upcoming');
  if (upc) {
    const now = new Date();
    const today = now.getFullYear() + '-' + pad(now.getMonth() + 1) + '-' + pad(now.getDate());
    let any = false;
    upc.querySelectorAll('li[data-date]').forEach((li) => {
      const ahead = li.dataset.date >= today;
      li.hidden = !ahead;
      if (ahead) any = true;
    });
    upc.hidden = !any;
  }

  // ---------- New tag: albums from the last two weeks ----------
  const day = (s) => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5; };
  const nowD = new Date();
  const todayN = Date.UTC(nowD.getFullYear(), nowD.getMonth(), nowD.getDate()) / 864e5;
  cards.forEach((c) => {
    const age = todayN - day(c.dataset.date);
    if (age >= 0 && age <= 14) {
      const tag = document.createElement('span');
      tag.className = 'eg-card__new';
      tag.textContent = 'New';
      c.querySelector('time').after(tag);
    }
  });
})();
