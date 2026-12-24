// Events & Gallery: month filter (tabs), album viewer (dialog), "Coming up" dates and the New tag.
// Without this script every album card is a link to its first full-size photo.
// The albums become a 3D bookshelf, a plain CSS and JS port of the Bookshelf component from beUI on 21st.dev (its geometry, timings, keyboard model and synthesized sounds; no React or Tailwind).
(function () {
  const section = document.getElementById('albums');
  const dataEl = document.getElementById('eg-data');
  const dlg = document.getElementById('eg-viewer');
  if (!section || !dataEl || !dlg || typeof dlg.showModal !== 'function') return;

  const DATA = JSON.parse(dataEl.textContent);
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  // The school year shown (April to March) is written on the page, for example "2026-27".
  const startYear = parseInt((section.querySelector('.eg-year') || {}).textContent, 10) || 2026;
  const yearOf = (m) => (m >= 4 ? startYear : startYear + 1);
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
  let shelf = null;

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
    if (shelf) shelf.sync();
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

  // Photo n (from 0) of an album: photos/events/<album>/NN.jpg unless the data names other files.
  const fileOf = (id, n) => DATA[id].photos[n][3] || 'photos/events/' + id + '/' + pad(n + 1) + '.jpg';
  const thumbOf = (id, n) => DATA[id].photos[n][4] || 'photos/events/' + id + '/' + pad(n + 1) + '-t.jpg';

  // ---------- Smaller WebP copies ----------
  // The published site lists each photo's width in #eg-webp (scripts/optimize-images.mjs); a local build has no list.
  const webpEl = document.getElementById('eg-webp');
  const WEBP = webpEl ? JSON.parse(webpEl.textContent) : {};
  const WIDTHS = [320, 480, 640, 800, 1080, 1280, 1600, 2000];
  function webpSet(file) {
    const width = Math.abs(WEBP[file] || 0); // negative: the full size is the original file
    if (!width) return '';
    const enc = (p) => p.split('/').map(encodeURIComponent).join('/');
    const base = 'opt/' + file.replace(/^\/+/, '').replace(/\.[^.]+$/, '');
    return WIDTHS.filter((w) => w < width).concat(width)
      .map((w) => (w === width && WEBP[file] < 0 ? enc(file) : enc(base + '-' + w + '.webp')) + ' ' + w + 'w').join(', ');
  }
  // Show `file` as its WebP copy that suits `sizes`, or as itself when there is none or the copy does not load.
  function setPhoto(im, file, sizes) {
    const set = webpSet(file);
    im.onerror = set ? () => { im.onerror = null; im.removeAttribute('srcset'); im.src = file; } : null;
    if (set) { im.sizes = sizes; im.srcset = set; } else im.removeAttribute('srcset');
    im.src = file; // after srcset, so that only one file is fetched
  }

  function show(i) {
    const photos = DATA[album.id].photos;
    at = (i + photos.length) % photos.length;
    const [alt, w, h] = photos[at];
    const file = fileOf(album.id, at);
    img.width = w;
    img.height = h;
    img.alt = alt;
    // The photo is fitted inside the stage, so it needs the narrower of the two.
    const fit = Math.min(fig.clientWidth, (fig.clientHeight * w) / h);
    setPhoto(img, file, fit ? Math.ceil(fit) + 'px' : '100vw');
    if (!img.parentNode) fig.appendChild(img);
    countV.textContent = (at + 1) + ' of ' + photos.length;
    dl.href = file;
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
      im.alt = '';
      im.width = 72;
      im.height = 48;
      im.loading = 'lazy';
      im.decoding = 'async';
      setPhoto(im, thumbOf(id, k), '72px');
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

  // ---------- Bookshelf ----------
  // Progressive enhancement: the card grid stays in the page (and is the no-script view); this builds the shelf from it.
  // A closed book's cover is edge-on, so the thumbnail is enough until the book is opened.
  function thumbOrFull(im, id, sizes) {
    im.onerror = null;
    im.sizes = sizes;
    im.srcset = thumbOf(id, 0) + ' 480w, ' + fileOf(id, 0) + ' 1280w';
  }
  function closedCover(im, id) {
    if (webpSet(thumbOf(id, 0))) { setPhoto(im, thumbOf(id, 0), '40px'); return; }
    thumbOrFull(im, id, '40px');
    im.src = thumbOf(id, 0);
  }
  // An open one needs the photo as wide as its cover-cropped height asks for (the photos are 3:2).
  function openCover(b) {
    const need = Math.ceil(Math.max(b.cover.offsetWidth, b.cover.offsetHeight * 1.5));
    if (webpSet(fileOf(b.id, 0))) setPhoto(b.img, fileOf(b.id, 0), need + 'px');
    else thumbOrFull(b.img, b.id, '1280px');
  }

  function buildShelf() {
    const GAP = 3;
    const PAD = 16;
    const counts = cards.map(countOf);
    const lo = Math.min.apply(null, counts);
    const hi = Math.max.apply(null, counts);
    const thick = (n) => (hi === lo ? 42 : Math.round(30 + ((n - lo) / (hi - lo)) * 24));
    const mk = (tag, cls, parent) => { const n = document.createElement(tag); if (cls) n.className = cls; if (parent) parent.appendChild(n); return n; };

    const root = mk('div', 'eg-shelf');
    mk('div', 'eg-shelf__back', root).setAttribute('aria-hidden', 'true');
    mk('div', 'eg-shelf__plank', root).setAttribute('aria-hidden', 'true');
    const scroller = mk('div', 'eg-shelf__scroll', root);
    const row = mk('div', 'eg-shelf__row', scroller);
    row.setAttribute('role', 'list');

    const books = cards.map((card, i) => {
      const id = card.id;
      const title = card.querySelector('.eg-card__title').textContent.trim();
      const cat = card.querySelector('.eg-card__cat').textContent.trim();
      const time = card.querySelector('time');
      const n = counts[i];
      const t = thick(n);
      const li = mk('div', 'eg-book', row);
      li.setAttribute('role', 'listitem');
      li.dataset.id = id;
      li.dataset.month = card.dataset.month;
      li.style.setProperty('--t', t + 'px');
      li.style.setProperty('--fs', Math.round(14 + ((t - 30) / 24) * 4) + 'px');
      const lift = mk('div', 'eg-book__lift', li);
      const tilt = mk('div', 'eg-book__tilt', lift);
      const turn = mk('div', 'eg-book__turn', tilt);
      // The visible spine is decoration; the real control is the transparent button laid over it.
      const face = mk('div', 'eg-book__spine', turn);
      face.setAttribute('aria-hidden', 'true');
      mk('span', 'eg-book__stitle', face).textContent = title;
      mk('span', 'eg-book__scat', face).textContent = cat;
      mk('span', 'eg-book__shade', face);
      const btn = mk('button', 'eg-book__btn', turn);
      btn.type = 'button';
      btn.setAttribute('aria-pressed', 'false');
      btn.setAttribute('aria-label', title + ', ' + plural(n, 'photo'));
      btn.tabIndex = -1;
      const cover = mk('div', 'eg-book__cover', turn);
      cover.setAttribute('aria-hidden', 'true');
      const im = mk('img', '', cover);
      im.alt = '';
      im.width = 480;
      im.height = 320;
      im.decoding = 'async';
      closedCover(im, id);
      mk('span', 'eg-book__hinge', cover);
      mk('span', 'eg-book__shade', cover);
      mk('div', 'eg-book__pool', li).setAttribute('aria-hidden', 'true');
      return { id, card, li, btn, cover, img: im, t, n, title, cat, dateText: time.textContent, dateAttr: time.getAttribute('datetime'), month: monthOf(card), x: 0 };
    });
    const byId = (id) => books.find((b) => b.id === id);

    // Caption, the "View photos" button and the Sound switch
    const foot = mk('div', 'eg-shelf__foot');
    const caption = mk('div', 'eg-shelf__caption', foot);
    caption.setAttribute('aria-live', 'polite');
    const cTitle = mk('p', 'eg-shelf__ctitle', caption);
    const cMeta = mk('p', 'eg-shelf__cmeta', caption);
    const actions = mk('div', 'eg-shelf__actions', foot);
    const viewBtn = mk('button', 'btn', actions);
    viewBtn.type = 'button';
    const soundBtn = mk('button', 'eg-sound', foot);
    soundBtn.type = 'button';
    soundBtn.setAttribute('role', 'switch');
    soundBtn.setAttribute('aria-checked', 'false');
    mk('span', 'eg-sound__label', soundBtn).textContent = 'Sound';
    mk('span', 'eg-sound__thumb', mk('span', 'eg-sound__track', soundBtn));

    // Move the month heading above the label tabs so the tabs sit right over the shelf
    const head = section.querySelector('.eg-panelhead');
    const filter = section.querySelector('.eg-filter');
    if (head && filter) filter.parentNode.insertBefore(head, filter);
    panel.insertBefore(root, grid);
    panel.appendChild(foot);
    section.classList.add('is-shelf');

    let openBook = null;
    let closing = null;
    let closingTimer = 0;
    const visible = () => books.filter((b) => !b.li.hidden);
    const selectedMonth = () => Number((tabs.find((t) => t.getAttribute('aria-selected') === 'true') || tabs[0]).dataset.month);

    function setCaption() {
      const b = openBook;
      if (b) {
        cTitle.textContent = b.title;
        cMeta.innerHTML = '';
        [b.cat, b.dateText, plural(b.n, 'photo')].forEach((txt) => { mk('span', '', cMeta).textContent = txt; });
        viewBtn.textContent = 'View ' + plural(b.n, 'photo');
        actions.hidden = false;
      } else {
        cTitle.textContent = 'Choose a book';
        cMeta.innerHTML = '';
        mk('span', '', cMeta).textContent = 'Select a spine to take an album off the shelf.';
        actions.hidden = true;
      }
    }

    function layout() {
      // Book height follows the window (the shelf fills about 70% of it, set in CSS)
      const H = row.offsetHeight || 340;
      const cover = Math.round(H * 0.68);
      root.style.setProperty('--cover', cover + 'px');
      const vis = visible();
      vis.forEach((b) => { if (b.t0 == null) b.t0 = b.t; });
      const sumT0 = vis.reduce((sum, b) => sum + b.t0, 0) || 1;
      const avail = scroller.clientWidth - 2 * PAD - (vis.length + 1) * GAP - cover - 2 * PAD;
      // Spines widen with the books, but only as far as the whole shelf still fits across
      const k = Math.max(1, Math.min(1.4, H / 340, avail / sumT0));
      books.forEach((b) => {
        if (b.t0 == null) b.t0 = b.t;
        b.t = Math.round(b.t0 * k);
        b.li.style.setProperty('--t', b.t + 'px');
        b.li.style.setProperty('--fs', Math.round((14 + ((b.t0 - 30) / 24) * 4) * k) + 'px');
      });
      let x = 0;
      visible().forEach((b) => {
        const open = b === openBook;
        if (open) x += PAD;
        b.x = x;
        b.li.style.setProperty('--x', x + 'px');
        x += (open ? cover + PAD : b.t) + GAP;
      });
      row.style.width = Math.max(0, x - GAP) + 'px';
      // When the books fit, the 3D cover faces of closed books must not make the shelf scroll sideways
      const sp = getComputedStyle(scroller);
      scroller.classList.toggle('is-fit', x - GAP <= scroller.clientWidth - parseFloat(sp.paddingLeft) - parseFloat(sp.paddingRight));
      return cover;
    }

    function reveal(b) {
      const cover = parseFloat(root.style.getPropertyValue('--cover')) || 231;
      if (scroller.classList.contains('is-fit') || scroller.scrollWidth <= scroller.clientWidth + 1) return;
      const rowLeft = row.offsetLeft;
      const target = rowLeft + b.x + (cover / 2) - scroller.clientWidth / 2;
      scroller.scrollTo({ left: Math.max(0, target), behavior: reduceMotion.matches ? 'auto' : 'smooth' });
    }

    function setRoving(b) {
      books.forEach((x) => { x.btn.tabIndex = x === b ? 0 : -1; });
    }

    function openById(id, instant, quiet) {
      const b = byId(id);
      if (!b || b.li.hidden || b === openBook) return;
      if (openBook) closeBook(true);
      openBook = b;
      b.li.classList.remove('is-closing');
      b.li.classList.add('is-open');
      b.btn.setAttribute('aria-pressed', 'true');
      setRoving(b);
      layout();
      openCover(b); // after layout, which sets the cover's size
      setCaption();
      if (!quiet) sounds.play('pull');
      reveal(b);
    }

    function closeBook(keepCaption) {
      const b = openBook;
      if (!b) return;
      openBook = null;
      b.li.classList.remove('is-open');
      b.li.classList.add('is-closing');
      b.btn.setAttribute('aria-pressed', 'false');
      b.li.style.removeProperty('--rx');
      b.li.style.removeProperty('--ry');
      if (closing && closing !== b) closing.li.classList.remove('is-closing');
      closing = b;
      clearTimeout(closingTimer);
      closingTimer = setTimeout(() => { b.li.classList.remove('is-closing'); if (closing === b) closing = null; }, 800);
      sounds.play('push');
      layout();
      if (!keepCaption) setCaption();
    }

    function focusBook(b) { b.btn.tabIndex = 0; setRoving(b); b.btn.focus(); }

    function openViewer(b, trigger) { open(b.card, trigger || b.btn, 0); }

    // One book always stands open. A click anywhere on the open book opens its photos;
    // a click on another book swaps them. Nothing else puts a book back.
    const onOpenBook = (e) => {
      if (!openBook) return false;
      const r = openBook.cover.getBoundingClientRect();
      return e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    };
    scroller.addEventListener('click', (e) => {
      if (onOpenBook(e)) { openViewer(openBook, openBook.btn); openBook.btn.focus({ preventScroll: true }); return; }
      const li = e.target.closest('.eg-book');
      if (!li || !e.target.closest('.eg-book__btn')) return;
      const b = byId(li.dataset.id);
      if (b === openBook) openViewer(b, b.btn);
      else openById(b.id);
    });

    row.addEventListener('keydown', (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const vis = visible();
      const cur = vis.findIndex((b) => b.btn === document.activeElement);
      if (cur < 0) return;
      let j = -1;
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown') j = Math.min(cur + 1, vis.length - 1);
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') j = Math.max(cur - 1, 0);
      else if (e.key === 'Home') j = 0;
      else if (e.key === 'End') j = vis.length - 1;
      if (j < 0) return;
      e.preventDefault();
      if (j === cur) return;
      const wasOpen = !!openBook;
      focusBook(vis[j]);
      if (wasOpen) openById(vis[j].id);
    });

    viewBtn.addEventListener('click', () => { if (openBook) openViewer(openBook, viewBtn); });

    // Tap sound as the mouse runs over spines, at most one every 45ms
    let lastTap = 0;
    row.addEventListener('pointerover', (e) => {
      if (e.pointerType !== 'mouse') return;
      const li = e.target.closest('.eg-book');
      if (!li || li === (e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('.eg-book'))) return;
      if (openBook && li.dataset.id === openBook.id) return;
      const now = performance.now();
      if (now - lastTap < 45) return;
      lastTap = now;
      sounds.play('tap');
    });

    // Cursor tilt on the open cover: up to 6 degrees toward the pointer, mouse only
    row.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse' || reduceMotion.matches || !openBook) return;
      const r = openBook.cover.getBoundingClientRect();
      if (!r.width) return;
      const px = (e.clientX - r.left) / r.width - 0.5;
      const py = (e.clientY - r.top) / r.height - 0.5;
      if (Math.abs(px) > 0.5 || Math.abs(py) > 0.5) return;
      openBook.li.style.setProperty('--ry', (px * 12).toFixed(2) + 'deg');
      openBook.li.style.setProperty('--rx', (-py * 12).toFixed(2) + 'deg');
    });
    row.addEventListener('pointerout', (e) => {
      if (!openBook || !e.target.closest('.eg-book__cover')) return;
      if (e.relatedTarget && e.relatedTarget.closest && e.relatedTarget.closest('.eg-book__cover')) return;
      openBook.li.style.removeProperty('--rx');
      openBook.li.style.removeProperty('--ry');
    });

    // ---------- Sound (opt-in, off by default; the AudioContext is made on the first sound after the switch is on) ----------
    const sounds = (function () {
      let on = false;
      let ctx = null;
      let master = null;
      let white = null;
      let friction = null;
      const Ctx = window.AudioContext || window.webkitAudioContext;
      function init() {
        ctx = new Ctx();
        master = ctx.createGain();
        master.gain.value = 0.2;
        master.connect(ctx.destination);
        const sr = ctx.sampleRate;
        white = ctx.createBuffer(1, Math.floor(sr * 0.5), sr);
        const w = white.getChannelData(0);
        for (let i = 0; i < w.length; i++) w[i] = Math.random() * 2 - 1;
        friction = ctx.createBuffer(1, Math.floor(sr * 0.6), sr);
        const f = friction.getChannelData(0);
        const grain = Math.max(1, Math.floor(sr * 0.003));
        let amp = 0;
        let target = 0;
        for (let i = 0; i < f.length; i++) {
          if (i % grain === 0) target = Math.random() < 0.06 ? 1.5 : 0.3 + Math.random() * 0.7;
          amp += (target - amp) * 0.02;
          f[i] = (Math.random() * 2 - 1) * amp;
        }
      }
      function burst(buffer, at, o) {
        const q = o.q === undefined ? 0.8 : o.q;
        const src = ctx.createBufferSource();
        src.buffer = buffer;
        const filt = ctx.createBiquadFilter();
        filt.type = o.type;
        filt.Q.value = q;
        filt.frequency.setValueAtTime(o.frequency, at);
        if (o.to) filt.frequency.exponentialRampToValueAtTime(o.to, at + o.attack + o.decay);
        const g = ctx.createGain();
        const peak = at + o.attack;
        g.gain.setValueAtTime(0, at);
        g.gain.linearRampToValueAtTime(o.gain, peak);
        g.gain.setTargetAtTime(0, peak, o.decay / 3);
        src.connect(filt);
        filt.connect(g);
        g.connect(master);
        const len = o.attack + o.decay * 1.6 + 0.02;
        src.start(at, Math.random() * Math.max(0, buffer.duration - len));
        src.stop(peak + o.decay * 1.6 + 0.02);
      }
      function body(at, o) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(o.frequency, at);
        osc.frequency.exponentialRampToValueAtTime(o.frequency * 0.88, at + o.decay);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, at);
        g.gain.exponentialRampToValueAtTime(o.gain, at + 0.003);
        g.gain.exponentialRampToValueAtTime(0.0001, at + o.decay);
        osc.connect(g);
        g.connect(master);
        osc.start(at);
        osc.stop(at + o.decay + 0.02);
      }
      const recipes = {
        pull(now) {
          burst(white, now, { type: 'highpass', frequency: 3200, attack: 0.001, decay: 0.012, gain: 0.3 });
          burst(friction, now + 0.008, { type: 'bandpass', frequency: 850, to: 2000, q: 0.7, attack: 0.05, decay: 0.17, gain: 0.75 });
          burst(white, now + 0.2, { type: 'lowpass', frequency: 1100, q: 0.5, attack: 0.002, decay: 0.06, gain: 0.45 });
          body(now + 0.2, { frequency: 190, decay: 0.07, gain: 0.22 });
        },
        push(now) {
          burst(friction, now, { type: 'bandpass', frequency: 1800, to: 750, q: 0.7, attack: 0.04, decay: 0.17, gain: 0.65 });
          burst(white, now + 0.22, { type: 'highpass', frequency: 2200, attack: 0.001, decay: 0.01, gain: 0.35 });
          burst(white, now + 0.22, { type: 'lowpass', frequency: 600, q: 0.6, attack: 0.002, decay: 0.08, gain: 0.75 });
          body(now + 0.22, { frequency: 115, decay: 0.09, gain: 0.4 });
        },
        tap(now) {
          burst(friction, now, { type: 'bandpass', frequency: 2600 + Math.random() * 900, to: 1800, attack: 0.004, decay: 0.04, gain: 0.3 });
        },
      };
      return {
        supported: !!Ctx,
        set(v) { on = v; },
        play(name) {
          if (!on || !Ctx) return;
          try {
            if (!ctx) init();
            if (ctx.state === 'suspended') ctx.resume();
            recipes[name](ctx.currentTime);
          } catch (err) { /* audio is optional */ }
        },
      };
    })();
    if (!sounds.supported) { soundBtn.disabled = true; soundBtn.title = 'Sound is not available in this browser'; }
    soundBtn.addEventListener('click', () => {
      const v = soundBtn.getAttribute('aria-checked') !== 'true';
      soundBtn.setAttribute('aria-checked', String(v));
      sounds.set(v);
    });

    // Month change: show that month's books, put the open one back
    function sync() {
      const m = selectedMonth();
      let any = false;
      books.forEach((b) => { b.li.hidden = b.month !== m; if (!b.li.hidden) any = true; });
      if (openBook && openBook.month !== m) {
        const b = openBook;
        openBook = null;
        b.li.classList.remove('is-open', 'is-closing');
        b.btn.setAttribute('aria-pressed', 'false');
      }
      root.hidden = !any;
      foot.hidden = !any;
      const vis = visible();
      setRoving(openBook || vis[0] || null);
      layout();
      setCaption();
      scroller.scrollLeft = 0;
      // One book stands open by default, so the shelf shows what it does
      if (!openBook && vis[0]) openById(vis[0].id, true, true);
    }
    window.matchMedia('(max-width: 60rem)').addEventListener('change', () => layout());
    let resizeQueued = false;
    window.addEventListener('resize', () => {
      if (resizeQueued) return;
      resizeQueued = true;
      requestAnimationFrame(() => { resizeQueued = false; layout(); if (openBook) reveal(openBook); });
    });
    sync();
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.add('is-ready')));

    return { sync, openById, buttonOf: (id) => (byId(id) || {}).btn };
  }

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
      if (shelf) shelf.openById(card.id, true);
      else if (scroll) card.scrollIntoView({ block: 'center', behavior: 'auto' });
      if (!dlg.open) open(card, shelf ? shelf.buttonOf(card.id) : card.querySelector('.eg-card__link'), 0);
    } else if (!document.getElementById(id)) {
      say('That album could not be found.');
    }
  }
  if (cards.length) shelf = buildShelf(); // no albums yet: the empty message stays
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
