(() => {
  'use strict';

  const KEY = 'srcriuleni_a11y_v2';
  const MIN = 0.8;
  const MAX = 1.4;
  const STEP = 0.1;
  const DEFAULTS = { fontScale: 1, contrast: false, grayscale: false, underline: false };
  const root = document.documentElement;

  function clampScale(n) {
    const v = Math.round(Number(n) * 10) / 10;
    if (!Number.isFinite(v)) return 1;
    return Math.min(MAX, Math.max(MIN, v));
  }

  function sanitize(raw) {
    const out = { ...DEFAULTS };
    if (!raw || typeof raw !== 'object') return out;
    if (raw.fontScale !== undefined) {
      const n = Number(raw.fontScale);
      out.fontScale = Number.isFinite(n) && n >= MIN && n <= MAX ? clampScale(n) : 1;
    }
    out.contrast = raw.contrast === true;
    out.grayscale = raw.grayscale === true;
    out.underline = raw.underline === true;
    return out;
  }

  function readPrefs() {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return { ...DEFAULTS };
      return sanitize(JSON.parse(raw));
    } catch (_) {
      return { ...DEFAULTS };
    }
  }

  let state = readPrefs();

  function writePrefs() {
    try {
      localStorage.setItem(KEY, JSON.stringify(state));
    } catch (_) {
      // Storage may be unavailable (private mode); settings still apply for this page.
    }
  }

  function apply() {
    const px = 16 * state.fontScale;
    if (Math.abs(state.fontScale - 1) < 0.001) {
      root.style.removeProperty('font-size');
    } else {
      root.style.fontSize = px.toFixed(2) + 'px';
      root.style.setProperty('--a11y-font-scale', String(state.fontScale));
    }
    root.classList.toggle('a11y-contrast', state.contrast);
    root.classList.toggle('a11y-grayscale', state.grayscale);
    root.classList.toggle('a11y-underline', state.underline);
    syncControls();
  }

  function syncControls() {
    const value = document.getElementById('a11yFontValue');
    if (value) value.textContent = Math.round(state.fontScale * 100) + '%';
    const contrast = document.getElementById('contrastToggle');
    const grayscale = document.getElementById('grayscaleToggle');
    const underline = document.getElementById('linksToggle');
    if (contrast) contrast.checked = state.contrast;
    if (grayscale) grayscale.checked = state.grayscale;
    if (underline) underline.checked = state.underline;
    const dec = document.getElementById('fontDecrease');
    const inc = document.getElementById('fontIncrease');
    if (dec) dec.disabled = state.fontScale <= MIN + 0.001;
    if (inc) inc.disabled = state.fontScale >= MAX - 0.001;
  }

  function update(patch) {
    state = sanitize({ ...state, ...patch });
    writePrefs();
    apply();
  }

  function init() {
    const widget = document.querySelector('[data-accessibility]');
    const button = document.getElementById('accessibilityButton');
    const menu = document.getElementById('accessibilityMenu');
    apply();
    if (!widget || !button || !menu) return;

    function setOpen(open, { focusButton = false } = {}) {
      widget.classList.toggle('active', open);
      menu.classList.toggle('active', open);
      menu.setAttribute('aria-hidden', open ? 'false' : 'true');
      button.setAttribute('aria-expanded', open ? 'true' : 'false');
      button.setAttribute('aria-label', open ? 'Închide meniul de accesibilitate' : 'Deschide meniul de accesibilitate');
      if (open) {
        const first = menu.querySelector('button:not([disabled]), input:not([disabled])');
        if (first) window.setTimeout(() => first.focus({ preventScroll: true }), 40);
      } else if (focusButton) {
        button.focus({ preventScroll: true });
      }
    }

    button.addEventListener('click', (e) => {
      e.stopPropagation();
      setOpen(!menu.classList.contains('active'));
    });

    const bind = (id, handler) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('click', handler);
    };

    bind('fontDecrease', () => update({ fontScale: clampScale(state.fontScale - STEP) }));
    bind('fontIncrease', () => update({ fontScale: clampScale(state.fontScale + STEP) }));
    bind('fontReset', () => update({ fontScale: 1 }));

    const bindToggle = (id, prop) => {
      const el = document.getElementById(id);
      if (el) el.addEventListener('change', () => update({ [prop]: el.checked }));
    };
    bindToggle('contrastToggle', 'contrast');
    bindToggle('grayscaleToggle', 'grayscale');
    bindToggle('linksToggle', 'underline');

    bind('accessibilityReset', () => {
      state = { ...DEFAULTS };
      writePrefs();
      apply();
    });

    bind('accessibilityHide', () => setOpen(false, { focusButton: true }));

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && menu.classList.contains('active')) {
        e.stopPropagation();
        setOpen(false, { focusButton: true });
      }
    });

    document.addEventListener('pointerdown', (e) => {
      if (!menu.classList.contains('active')) return;
      if (widget.contains(e.target)) return;
      setOpen(false);
    });

    widget.addEventListener('focusout', (e) => {
      if (!menu.classList.contains('active')) return;
      if (e.relatedTarget && !widget.contains(e.relatedTarget)) setOpen(false);
    });

    window.addEventListener('storage', (e) => {
      if (e.key !== KEY) return;
      state = readPrefs();
      apply();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
