/* QA 51: a list of points (project objectives): each point in its own field with a blue dot.
   TammhaPoints.mount(el, { placeholder, addLabel, max, maxLength }) turns an empty element into the editor.
   The element keeps a `value` property (points joined by new lines) so form code can read and set it
   like a textarea. Enter adds a point, Backspace in an empty point removes it, pasting lines splits them. */
(() => {
  'use strict';
  const T = (ar, en) => ((document.documentElement.lang || 'ar').startsWith('en') ? en : ar);
  const clean = (s) => String(s || '').replace(/^[\s\-•*\d.)]+/, '').trim();

  function mount(el, opts = {}) {
    if (!el || el.__points) return el && el.__points;
    const max = opts.max || 10;
    const maxLength = opts.maxLength || 300;
    const placeholder = opts.placeholder || T('اكتب هدفًا…', 'Write an objective…');
    el.classList.add('pts');
    el.innerHTML = `<div class="pts__list"></div><button class="pts__add" type="button">+ ${opts.addLabel || T('إضافة هدف', 'Add an objective')}</button>`;
    const list = el.querySelector('.pts__list');
    const addBtn = el.querySelector('.pts__add');

    const rows = () => [...list.querySelectorAll('.pts__in')];
    const refresh = () => {
      addBtn.hidden = rows().length >= max;
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    function row(text = '', after = null) {
      if (rows().length >= max) return null;
      const r = document.createElement('div');
      r.className = 'pts__row';
      r.innerHTML = `<span class="pts__dot" aria-hidden="true"></span><input class="pts__in" type="text" maxlength="${maxLength}" dir="auto"><button class="pts__del" type="button" aria-label="${T('حذف', 'Remove')}">×</button>`;
      const input = r.querySelector('.pts__in');
      input.value = text; input.placeholder = placeholder;
      if (after) after.after(r); else list.appendChild(r);
      return input;
    }
    function set(values) {
      list.innerHTML = '';
      const v = (values || []).map(clean).filter(Boolean).slice(0, max);
      (v.length ? v : ['']).forEach((t) => row(t));
      refresh();
    }
    const values = () => rows().map((i) => clean(i.value)).filter(Boolean);

    addBtn.addEventListener('click', () => { const i = row(''); if (i) i.focus(); refresh(); });
    list.addEventListener('click', (e) => {
      const del = e.target.closest('.pts__del'); if (!del) return;
      const r = del.closest('.pts__row');
      if (rows().length === 1) r.querySelector('.pts__in').value = '';
      else { const prev = r.previousElementSibling || r.nextElementSibling; r.remove(); if (prev) prev.querySelector('.pts__in').focus(); }
      refresh();
    });
    list.addEventListener('keydown', (e) => {
      const input = e.target.closest('.pts__in'); if (!input) return;
      const r = input.closest('.pts__row');
      if (e.key === 'Enter') {
        e.preventDefault();
        if (!input.value.trim()) return;
        const next = row('', r); if (next) next.focus(); refresh();
      } else if (e.key === 'Backspace' && !input.value && rows().length > 1) {
        e.preventDefault();
        const prev = r.previousElementSibling || r.nextElementSibling; r.remove();
        if (prev) { const p = prev.querySelector('.pts__in'); p.focus(); p.setSelectionRange(p.value.length, p.value.length); }
        refresh();
      }
    });
    list.addEventListener('paste', (e) => {
      const input = e.target.closest('.pts__in'); if (!input) return;
      const text = (e.clipboardData || window.clipboardData).getData('text');
      const parts = text.split(/\r?\n+/).map(clean).filter(Boolean);
      if (parts.length < 2) return;
      e.preventDefault();
      let at = input.closest('.pts__row');
      if (input.value.trim()) { const n = row(parts.shift(), at); if (n) at = n.closest('.pts__row'); }
      else input.value = parts.shift();
      parts.forEach((p) => { const n = row(p, at); if (n) at = n.closest('.pts__row'); });
      refresh();
    });
    list.addEventListener('input', () => el.classList.remove('is-invalid'));

    const api = { set, values, focus: () => { const f = rows()[0]; if (f) f.focus(); } };
    Object.defineProperty(el, 'value', { configurable: true, get: () => values().join('\n'), set: (v) => set(String(v || '').split('\n')) });
    el.focus = api.focus;
    el.__points = api;
    set(opts.values || []);
    return api;
  }

  window.TammhaPoints = { mount };
})();
