// About page: an accessible tablist whose panels a URL hash can open, and a feedback form that opens the visitor's own email app.

// Tabs: arrow keys, Home and End move and open; the hash follows the open tab; a hash opens its tab and scrolls to it.
(function () {
  const list = document.querySelector('.tabs__list[role="tablist"]');
  if (!list) return;
  const tabs = Array.from(list.querySelectorAll('[role="tab"]'));
  const panels = tabs.map((t) => document.getElementById(t.id.replace(/^tab-/, '')));
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');

  function select(index, focus) {
    tabs.forEach((t, i) => {
      const on = i === index;
      t.setAttribute('aria-selected', String(on));
      t.tabIndex = on ? 0 : -1;
      panels[i].classList.toggle('is-active', on);
    });
    if (focus) tabs[index].focus();
  }

  function scrollTo(el) {
    el.scrollIntoView({ block: 'start', behavior: reduce.matches ? 'auto' : 'smooth' });
  }

  // Which tab does this hash belong to? The tab's own id, its panel id, or anything inside a panel.
  function fromHash() {
    const id = decodeURIComponent(location.hash.slice(1));
    if (!id) return false;
    const el = document.getElementById(id);
    const panel = el && el.closest('.panel');
    if (!panel) return false;
    select(panels.indexOf(panel), false);
    scrollTo(el === panel ? list : el);
    return true;
  }

  tabs.forEach((tab, i) => {
    tab.addEventListener('click', () => {
      select(i, false);
      history.replaceState(null, '', '#' + panels[i].id);
    });
    tab.addEventListener('keydown', (e) => {
      const last = tabs.length - 1;
      const to = { ArrowRight: i === last ? 0 : i + 1, ArrowLeft: i === 0 ? last : i - 1, Home: 0, End: last }[e.key];
      if (to === undefined) return;
      e.preventDefault();
      select(to, true);
      history.replaceState(null, '', '#' + panels[to].id);
    });
  });

  window.addEventListener('hashchange', fromHash);
  fromHash();
})();

// Feedback form: visible validation, then a mailto: message. The page has no server, so it never says "sent".
(function () {
  const form = document.querySelector('.fb-form');
  if (!form) return;
  const status = form.querySelector('#fb-status');
  // The address set in the form's action (editable in the content portal).
  const to = (form.getAttribute('action') || '').replace(/^mailto:/, '') || 'contact@shardapublicschool.com';
  form.noValidate = true;

  const messages = {
    fbName: () => 'Enter your name.',
    fbRole: () => 'Choose who you are.',
    fbEmail: (el) => (el.validity.valueMissing ? 'Enter your email address.' : 'Enter an email address like you@example.com.'),
    fbTopic: () => 'Choose a topic.',
    fbMsg: () => 'Write a message.',
  };
  const controls = Array.from(form.querySelectorAll('[required]'));

  function check(el) {
    const field = el.closest('.fb-field');
    const err = form.querySelector('#' + el.id + '-err');
    const ok = el.checkValidity();
    field.classList.toggle('is-invalid', !ok);
    field.classList.toggle('is-valid', ok);
    if (ok) el.removeAttribute('aria-invalid'); else el.setAttribute('aria-invalid', 'true');
    err.hidden = ok;
    err.textContent = ok ? '' : messages[el.id](el);
    return ok;
  }

  function say(text, isError) {
    status.textContent = text;
    status.classList.toggle('is-error', Boolean(isError));
    status.hidden = false;
  }

  controls.forEach((el) => {
    el.addEventListener('blur', () => { if (el.value) check(el); });
    el.addEventListener('input', () => { if (el.closest('.fb-field').classList.contains('is-invalid')) check(el); });
    el.addEventListener('change', () => check(el));
  });

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const bad = controls.filter((el) => !check(el));
    if (bad.length) {
      say('Please fix ' + (bad.length === 1 ? 'the highlighted field' : 'the highlighted fields') + ' and try again.', true);
      bad[0].focus();
      return;
    }
    const v = (id) => form.querySelector('#' + id).value.trim();
    const rating = form.querySelector('input[name="rating"]:checked');
    const body = [
      'Name: ' + v('fbName'),
      'You are a: ' + v('fbRole'),
      'Email: ' + v('fbEmail'),
      'Topic: ' + v('fbTopic'),
      'Rating: ' + (rating ? rating.value + ' of 5' : 'not given'),
      '',
      v('fbMsg'),
    ].join('\r\n');
    const url = 'mailto:' + to + '?subject=' + encodeURIComponent('Feedback: ' + v('fbTopic')) + '&body=' + encodeURIComponent(body);
    say('Your email app should now open with this message ready to send to ' + to + '. Nothing has been sent yet: press send there. If it did not open, copy your message and write to ' + to + ' yourself.', false);
    window.location.href = url;
  });
})();
