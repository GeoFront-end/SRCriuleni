(() => {
  'use strict';

  // -------------------------------------------------------------------------
  // Small DOM + utility helpers
  // -------------------------------------------------------------------------
  function appendChildren(node, children) {
    for (const c of children) {
      if (c === null || c === undefined || c === false) continue;
      if (Array.isArray(c)) appendChildren(node, c);
      else if (c instanceof Node) node.appendChild(c);
      else node.appendChild(document.createTextNode(String(c)));
    }
  }

  function el(tag, props, ...children) {
    const node = document.createElement(tag);
    if (props) {
      for (const [k, v] of Object.entries(props)) {
        if (v === undefined || v === null || v === false) continue;
        if (k === 'class') node.className = v;
        else if (k === 'dataset') {
          for (const [dk, dv] of Object.entries(v)) {
            if (dv !== undefined && dv !== null) node.dataset[dk] = dv;
          }
        } else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
        else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
        else if (k === 'html') node.innerHTML = v;
        else if (k === 'text') node.textContent = v;
        else if (k === 'value') node.value = v;
        else if (k === 'checked') node.checked = Boolean(v);
        else if (k === 'disabled') node.disabled = Boolean(v);
        else if (k === 'readOnly') node.readOnly = Boolean(v);
        else if (k === 'required') node.required = Boolean(v);
        else if (k === 'selected') node.selected = Boolean(v);
        else if (v === true) node.setAttribute(k, '');
        else node.setAttribute(k, String(v));
      }
    }
    appendChildren(node, children);
    return node;
  }

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const deepClone = (obj) => JSON.parse(JSON.stringify(obj));
  const rand = (n = 5) => Math.random().toString(36).slice(2, 2 + n);

  function slugify(str) {
    return String(str || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80);
  }

  function initials(name) {
    return String(name || '')
      .trim()
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0] || '')
      .join('')
      .toUpperCase() || 'A';
  }

  function formatBytes(n) {
    const v = Number(n) || 0;
    if (v < 1024) return `${v} B`;
    if (v < 1024 * 1024) return `${(v / 1024).toFixed(1)} KB`;
    return `${(v / (1024 * 1024)).toFixed(2)} MB`;
  }

  function formatDate(iso) {
    if (!iso) return '—';
    try {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return String(iso);
      return d.toLocaleString('ro-RO', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch (_) {
      return String(iso);
    }
  }

  function moveItem(arr, index, dir) {
    const target = index + dir;
    if (target < 0 || target >= arr.length) return false;
    const [item] = arr.splice(index, 1);
    arr.splice(target, 0, item);
    return true;
  }

  function parseQuery() {
    const out = {};
    const sp = new URLSearchParams(location.search);
    for (const [k, v] of sp.entries()) out[k] = v;
    return out;
  }

  function safeNext(next) {
    return typeof next === 'string' && next.startsWith('/') && !next.startsWith('//') ? next : '';
  }

  // -------------------------------------------------------------------------
  // API + state
  // -------------------------------------------------------------------------
  async function api(method, path, body) {
    const init = { method, credentials: 'same-origin', headers: {} };
    if (body instanceof FormData) {
      init.body = body;
    } else if (body !== undefined) {
      init.headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    let res;
    try {
      res = await fetch('/api/' + path, init);
    } catch (_) {
      const err = new Error('Conexiunea la server nu este disponibilă. Verificați rețeaua și reîncercați.');
      err.status = 0;
      throw err;
    }
    const ct = res.headers.get('content-type') || '';
    let data = {};
    if (ct.includes('application/json')) {
      data = await res.json().catch(() => ({}));
    } else {
      data = { message: await res.text().catch(() => '') };
    }
    if (!res.ok) {
      const err = new Error(data.message || `Eroare ${res.status}`);
      err.status = res.status;
      err.code = data.error || 'error';
      err.extra = data.extra || null;
      throw err;
    }
    return data;
  }

  const state = {
    auth: null,
    user: null,
    schema: null,
    content: null,
    publishedContent: null,
    draftRev: 0,
    publishedRev: 0,
    draftUpdatedAt: null,
    draftUpdatedBy: null,
    publishedAt: null,
    publishedBy: null,
    dirty: false,
    saving: false,
    saveState: 'saved',
    editCounter: 0,
    saveError: '',
    queuedSave: null,
    activeSavePromise: null,
    media: null,
    mediaLoading: false,
    registrationEnabled: true,
    users: null,
    recentVersions: [],
    stats: {},
    openSections: new Set(),
    collectionSelected: {},
    menuTab: 'topbar',
    viewToken: 0,
    pendingNext: '',
    profileFlash: ''
  };

  const activeModal = { current: null };

  // -------------------------------------------------------------------------
  // Toasts + dialogs
  // -------------------------------------------------------------------------
  function toast(message, type = 'info', timeout = 4200) {
    const root = document.getElementById('admToastRoot');
    if (!root) return;
    const node = el('div', { class: `adm-toast ${type}`, role: type === 'error' ? 'alert' : 'status' }, message);
    root.appendChild(node);
    window.setTimeout(() => {
      node.style.opacity = '0';
      node.style.transform = 'translateY(6px)';
      window.setTimeout(() => node.remove(), 220);
    }, timeout);
  }

  function closeModal(result) {
    const cur = activeModal.current;
    if (!cur) return;
    activeModal.current = null;
    document.removeEventListener('keydown', cur.onKey, true);
    cur.backdrop.remove();
    if (cur.prevFocus && typeof cur.prevFocus.focus === 'function') {
      try { cur.prevFocus.focus({ preventScroll: true }); } catch (_) { /* ignore */ }
    }
    if (cur.onClose) cur.onClose(result);
  }

  function openModal({ title, body, footer = [], size = '', dismissible = true, onClose = null }) {
    if (activeModal.current) closeModal();
    const root = document.getElementById('admModalRoot');
    const prevFocus = document.activeElement;
    const backdrop = el('div', { class: 'adm-modal-backdrop' });
    const closeBtn = el('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Închide fereastra', onClick: () => dismissible && closeModal() }, '✕');
    const head = el('div', { class: 'adm-modal-head' }, el('h3', null, title || ''), closeBtn);
    const bodyEl = el('div', { class: 'adm-modal-body' });
    appendChildren(bodyEl, [body]);
    const footEl = footer && footer.length ? el('div', { class: 'adm-modal-foot' }) : null;
    if (footEl) appendChildren(footEl, footer);
    const modal = el('div', { class: `adm-modal${size ? ' ' + size : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title || 'Dialog' }, head, bodyEl, footEl);
    backdrop.appendChild(modal);
    backdrop.addEventListener('mousedown', (e) => {
      if (e.target === backdrop && dismissible) closeModal();
    });
    const onKey = (e) => {
      if (e.key === 'Escape' && dismissible) {
        e.stopPropagation();
        closeModal();
      }
      if (e.key === 'Tab') {
        const focusables = $$('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])', modal)
          .filter((x) => !x.disabled && x.offsetParent !== null);
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey, true);
    activeModal.current = { backdrop, modal, bodyEl, footEl, onKey, onClose, prevFocus };
    root.appendChild(backdrop);
    window.setTimeout(() => {
      const focusable = $$('input:not([type="hidden"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])', bodyEl)[0] || closeBtn;
      if (focusable) focusable.focus();
    }, 30);
    return activeModal.current;
  }

  function confirmDialog({ title = 'Confirmați acțiunea', message = '', danger = false } = {}) {
    return new Promise((resolve) => {
      let result = false;
      const body = el('div', { class: `adm-confirm-body${danger ? ' is-danger' : ''}` });
      if (danger) {
        body.appendChild(el('div', { class: 'adm-confirm-warning', role: 'alert' },
          el('span', { class: 'adm-confirm-warning-icon', 'aria-hidden': 'true' }, '!'),
          el('div', null,
            el('b', null, 'Atenție — acțiune distructivă'),
            el('p', null, 'După confirmare, modificarea se aplică și nu poate fi anulată.')
          )
        ));
      }
      const msg = el('div', { class: 'adm-confirm-message' });
      (Array.isArray(message) ? message : [message]).filter(Boolean).forEach((p) => msg.appendChild(el('p', null, p)));
      body.appendChild(msg);
      const cancelBtn = el('button', { class: 'btn outline', type: 'button', onClick: () => closeModal() }, 'Anulează');
      const okBtn = el('button', { class: `btn ${danger ? 'danger' : 'primary'}`, type: 'button', onClick: () => { result = true; closeModal(); } }, 'Confirmă');
      openModal({ title, body, footer: [cancelBtn, okBtn], dismissible: true, onClose: () => resolve(result) });
    });
  }

  function promptDialog({ title = 'Introduceți valoarea', label = '', value = '', placeholder = '', confirmLabel = 'Confirmă', cancelLabel = 'Anulează', multiline = false, help = '' } = {}) {
    return new Promise((resolve) => {
      let result = null;
      const input = multiline
        ? el('textarea', { class: 'textarea', rows: 3, placeholder })
        : el('input', { class: 'input', type: 'text', placeholder });
      input.value = value || '';
      const body = el('div', { class: 'field' },
        label ? el('label', null, label) : null,
        input,
        help ? el('span', { class: 'field-help' }, help) : null
      );
      const submit = () => {
        result = input.value.trim();
        closeModal();
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' && !multiline) {
          e.preventDefault();
          submit();
        }
      });
      const cancelBtn = el('button', { class: 'btn outline', type: 'button', onClick: () => closeModal() }, cancelLabel);
      const okBtn = el('button', { class: 'btn primary', type: 'button', onClick: submit }, confirmLabel);
      openModal({ title, body, footer: [cancelBtn, okBtn], dismissible: true, onClose: () => resolve(result) });
    });
  }

  function infoDialog({ title = 'Informație', message = '', extra = null, okLabel = 'Am înțeles', size = '' } = {}) {
    return new Promise((resolve) => {
      const body = el('div', { style: { display: 'grid', gap: '10px', fontSize: '0.88rem', color: 'var(--secondary-text)', lineHeight: '1.6' } });
      (Array.isArray(message) ? message : [message]).filter(Boolean).forEach((p) => body.appendChild(el('p', null, p)));
      if (extra) body.appendChild(extra);
      const okBtn = el('button', { class: 'btn primary', type: 'button', onClick: () => closeModal() }, okLabel);
      openModal({ title, body, footer: [okBtn], size, dismissible: true, onClose: () => resolve(true) });
    });
  }

  function copyText(text, okMessage = 'Copiat în clipboard.') {
    const done = () => toast(okMessage, 'success', 2200);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    } else {
      fallbackCopy(text, done);
    }
  }

  function fallbackCopy(text, done) {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      done();
    } catch (_) {
      toast('Copierea nu este disponibilă în acest browser.', 'warn');
    }
  }

  // -------------------------------------------------------------------------
  // Auth screens
  // -------------------------------------------------------------------------
  const BRAND_SVG = '<svg width="36" height="38" viewBox="0 0 44 47" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><rect x="2" y="2" width="40" height="43" rx="8" fill="#FFFFFF" stroke="#C9D9FF" stroke-width="2"/><path d="M22 9V33M10 21H34" stroke="#01338C" stroke-width="5" stroke-linecap="round"/><path d="M10 39H34" stroke="#D92D0B" stroke-width="4" stroke-linecap="round"/></svg>';

  function cleanUrl() {
    if (location.search) history.replaceState(null, '', location.pathname + location.hash);
  }

  function authShell(cardChildren) {
    const app = document.getElementById('adminApp');
    app.className = '';
    app.innerHTML = '';
    const brand = el('div', { class: 'adm-auth-brand' },
      el('div', { class: 'brand-line' },
        el('span', { html: BRAND_SVG }),
        el('span', null, el('b', null, 'IMSP SR CRIULENI'), el('small', null, 'SPITALUL RAIONAL'))
      ),
      el('div', null,
        el('h1', null, 'Panou de ', el('em', null, 'administrare'), ' a conținutului'),
        el('p', null, 'Gestionați paginile, secțiile, medicii, documentele și meniurile site-ului spitalului. Modificările sunt salvate în ciornă, previzualizate și publicate controlat.')
      ),
      el('ul', null,
        el('li', null, 'Autentificare securizată, cu roluri și permisiuni'),
        el('li', null, 'Ciornă, previzualizare și publicare în siguranță'),
        el('li', null, 'Istoric versiuni și posibilitatea de restaurare')
      )
    );
    const panel = el('div', { class: 'adm-auth-panel' }, el('div', { class: 'adm-auth-card' }, cardChildren));
    app.appendChild(el('div', { class: 'adm-auth' }, brand, panel));
  }

  function authErrorBox() {
    return el('div', { class: 'adm-alert error', role: 'alert', hidden: true });
  }

  function showError(box, message) {
    if (!box) return;
    if (!message) {
      box.hidden = true;
      box.textContent = '';
      return;
    }
    box.hidden = false;
    box.textContent = message;
  }

  function brandForAuth() {
    const b = (state.auth && state.auth.branding) || {};
    return b.fullTitle || 'IMSP Spitalul Raional Criuleni';
  }

  function renderSetup() {
    const errBox = authErrorBox();
    const name = el('input', { class: 'input', id: 'setupName', type: 'text', autocomplete: 'name', value: 'Administrator', required: true });
    const email = el('input', { class: 'input', id: 'setupEmail', type: 'email', autocomplete: 'email', required: true });
    const password = el('input', { class: 'input', id: 'setupPassword', type: 'password', autocomplete: 'new-password', required: true, minlength: 10 });
    const confirm = el('input', { class: 'input', id: 'setupConfirm', type: 'password', autocomplete: 'new-password', required: true, minlength: 10 });
    const btn = el('button', { class: 'btn primary block', type: 'submit' }, 'Creează contul de super-administrator');

    const form = el('form', { novalidate: true },
      errBox,
      el('div', { class: 'field' }, el('label', { for: 'setupName' }, 'Nume și prenume'), name),
      el('div', { class: 'field' }, el('label', { for: 'setupEmail' }, 'Adresă de email'),
        email, el('span', { class: 'field-help' }, 'Această adresă va fi folosită pentru autentificare.')),
      el('div', { class: 'field' }, el('label', { for: 'setupPassword' }, 'Parolă'),
        password, el('span', { class: 'field-help' }, 'Minim 10 caractere, cel puțin o literă și o cifră.')),
      el('div', { class: 'field' }, el('label', { for: 'setupConfirm' }, 'Confirmă parola'), confirm),
      btn
    );

    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      showError(errBox, '');
      if (password.value !== confirm.value) return showError(errBox, 'Parolele nu coincid.');
      btn.disabled = true;
      btn.textContent = 'Se creează contul…';
      try {
        const res = await api('POST', 'auth/setup', { name: name.value, email: email.value, password: password.value });
        state.user = res.user;
        toast('Contul de super-administrator a fost creat. Bun venit!', 'success');
        cleanUrl();
        await bootApp();
      } catch (err) {
        showError(errBox, err.message);
        btn.disabled = false;
        btn.textContent = 'Creează contul de super-administrator';
        if (err.code === 'already_setup') {
          state.auth.setupRequired = false;
          renderLogin();
        }
      }
    });

    authShell([
      el('h2', null, 'Configurare inițială'),
      el('p', { class: 'auth-sub' }, `Nu există încă niciun cont de administrare pentru ${brandForAuth()}. Creați primul cont de super-administrator.`),
      form,
      el('p', { class: 'auth-demo-note' }, 'Pasul este disponibil o singură dată. Ulterior, conturile noi se creează doar prin invitație sau cerere aprobată de un super-administrator.')
    ]);
  }

  function renderLogin() {
    const errBox = authErrorBox();
    const email = el('input', { class: 'input', id: 'loginEmail', type: 'email', autocomplete: 'username', required: true });
    const password = el('input', { class: 'input', id: 'loginPassword', type: 'password', autocomplete: 'current-password', required: true });
    const btn = el('button', { class: 'btn primary block', type: 'submit' }, 'Autentificare');
    const form = el('form', { novalidate: true },
      errBox,
      el('div', { class: 'field' }, el('label', { for: 'loginEmail' }, 'Adresă de email'), email),
      el('div', { class: 'field' }, el('label', { for: 'loginPassword' }, 'Parolă'), password),
      btn
    );
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      showError(errBox, '');
      if (!email.value.trim() || !password.value) return showError(errBox, 'Introduceți emailul și parola.');
      btn.disabled = true;
      btn.textContent = 'Se verifică…';
      try {
        const res = await api('POST', 'auth/login', { email: email.value, password: password.value });
        state.user = res.user;
        if (state.pendingNext) {
          location.replace(state.pendingNext);
          return;
        }
        cleanUrl();
        await bootApp();
      } catch (err) {
        showError(errBox, err.message);
        btn.disabled = false;
        btn.textContent = 'Autentificare';
        password.value = '';
        password.focus();
      }
    });

    const registerEnabled = state.auth && state.auth.registrationEnabled;
    const links = el('div', { class: 'auth-links' },
      el('button', { class: 'link', type: 'button', onClick: () => renderForgot() }, 'Am uitat parola'),
      registerEnabled
        ? el('button', { class: 'link', type: 'button', onClick: () => renderRegister() }, 'Solicită un cont de administrare')
        : el('span', { class: 'muted small' }, 'Înregistrarea publică este dezactivată. Solicitați o invitație administratorului.')
    );

    authShell([
      el('h2', null, 'Autentificare'),
      el('p', { class: 'auth-sub' }, 'Accesul este permis exclusiv conturilor de administrare active și aprobate.'),
      form,
      links,
      el('p', { class: 'auth-demo-note' }, el('a', { href: '/' }, '← Înapoi pe site-ul public'))
    ]);
  }

  function renderRegister() {
    const errBox = authErrorBox();
    const okBox = el('div', { class: 'adm-alert success', role: 'status', hidden: true });
    const name = el('input', { class: 'input', type: 'text', autocomplete: 'name', required: true });
    const email = el('input', { class: 'input', type: 'email', autocomplete: 'email', required: true });
    const password = el('input', { class: 'input', type: 'password', autocomplete: 'new-password', required: true, minlength: 10 });
    const confirm = el('input', { class: 'input', type: 'password', autocomplete: 'new-password', required: true, minlength: 10 });
    const btn = el('button', { class: 'btn primary block', type: 'submit' }, 'Trimite cererea de cont');
    const form = el('form', { novalidate: true },
      errBox, okBox,
      el('div', { class: 'field' }, el('label', null, 'Nume și prenume'), name),
      el('div', { class: 'field' }, el('label', null, 'Adresă de email'), email),
      el('div', { class: 'field' }, el('label', null, 'Parolă'), password,
        el('span', { class: 'field-help' }, 'Minim 10 caractere, cel puțin o literă și o cifră.')),
      el('div', { class: 'field' }, el('label', null, 'Confirmă parola'), confirm),
      btn
    );
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      showError(errBox, '');
      okBox.hidden = true;
      if (password.value !== confirm.value) return showError(errBox, 'Parolele nu coincid.');
      btn.disabled = true;
      btn.textContent = 'Se trimite…';
      try {
        const res = await api('POST', 'auth/register', { name: name.value, email: email.value, password: password.value });
        form.reset();
        okBox.hidden = false;
        okBox.textContent = res.message || 'Cererea a fost înregistrată. Verificați adresa de email.';
        btn.disabled = false;
        btn.textContent = 'Trimite cererea de cont';
      } catch (err) {
        showError(errBox, err.message);
        btn.disabled = false;
        btn.textContent = 'Trimite cererea de cont';
      }
    });

    authShell([
      el('a', { class: 'auth-back', href: '#', onClick: (e) => { e.preventDefault(); renderLogin(); } }, '← Înapoi la autentificare'),
      el('h2', null, 'Solicitare cont'),
      el('p', { class: 'auth-sub' }, 'Completați datele. Veți primi pe email un link de confirmare, apoi un super-administrator va aproba contul.'),
      form
    ]);
  }

  function renderForgot() {
    const errBox = authErrorBox();
    const okBox = el('div', { class: 'adm-alert success', role: 'status', hidden: true });
    const email = el('input', { class: 'input', type: 'email', autocomplete: 'email', required: true });
    const btn = el('button', { class: 'btn primary block', type: 'submit' }, 'Trimite linkul de resetare');
    const form = el('form', { novalidate: true },
      errBox, okBox,
      el('div', { class: 'field' }, el('label', null, 'Adresa de email a contului'), email),
      btn
    );
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      showError(errBox, '');
      okBox.hidden = true;
      btn.disabled = true;
      try {
        const res = await api('POST', 'auth/forgot-password', { email: email.value });
        okBox.hidden = false;
        okBox.textContent = res.message || 'Dacă există un cont activ cu această adresă, am trimis un link de resetare.';
        btn.disabled = false;
      } catch (err) {
        showError(errBox, err.message);
        btn.disabled = false;
      }
    });
    authShell([
      el('a', { class: 'auth-back', href: '#', onClick: (e) => { e.preventDefault(); renderLogin(); } }, '← Înapoi la autentificare'),
      el('h2', null, 'Recuperarea parolei'),
      el('p', { class: 'auth-sub' }, 'Introduceți adresa de email asociată contului. Veți primi un link de resetare valabil 1 oră.'),
      form
    ]);
  }

  async function renderVerifyFlow(token) {
    const errBox = authErrorBox();
    const okBox = el('div', { class: 'adm-alert success', role: 'status', hidden: true });
    const back = el('button', { class: 'btn primary block', type: 'button', onClick: () => { cleanUrl(); renderLogin(); } }, 'Mergi la autentificare');
    authShell([
      el('h2', null, 'Confirmare adresă de email'),
      el('p', { class: 'auth-sub' }, 'Se verifică linkul de confirmare…'),
      errBox, okBox, back
    ]);
    try {
      const res = await api('POST', 'auth/verify-email', { token });
      okBox.hidden = false;
      okBox.textContent = res.message || 'Adresa de email a fost confirmată. Contul așteaptă aprobarea unui super-administrator.';
      cleanUrl();
    } catch (err) {
      showError(errBox, err.message || 'Linkul de confirmare este invalid sau a expirat.');
    }
  }

  async function renderInviteFlow(token) {
    const errBox = authErrorBox();
    const card = el('div', null, el('h2', null, 'Activare cont'),
      el('p', { class: 'auth-sub' }, 'Se verifică invitația…'));
    authShell([card]);
    let info;
    try {
      info = await api('GET', 'auth/invite/' + encodeURIComponent(token));
    } catch (err) {
      card.innerHTML = '';
      card.append(el('h2', null, 'Invitație invalidă'), el('div', { class: 'adm-alert error' }, err.message),
        el('button', { class: 'btn primary block mt-16', type: 'button', onClick: () => { cleanUrl(); renderLogin(); } }, 'Mergi la autentificare'));
      return;
    }
    if (!info.valid) {
      card.innerHTML = '';
      card.append(el('h2', null, 'Invitație expirată'),
        el('div', { class: 'adm-alert error' }, 'Linkul de invitație este invalid sau a expirat. Solicitați un nou link unui super-administrator.'),
        el('button', { class: 'btn primary block mt-16', type: 'button', onClick: () => { cleanUrl(); renderLogin(); } }, 'Mergi la autentificare'));
      return;
    }
    const name = el('input', { class: 'input', type: 'text', value: info.name || '', autocomplete: 'name', required: true });
    const email = el('input', { class: 'input', type: 'email', value: info.email || '', disabled: true });
    const password = el('input', { class: 'input', type: 'password', autocomplete: 'new-password', required: true, minlength: 10 });
    const confirm = el('input', { class: 'input', type: 'password', autocomplete: 'new-password', required: true, minlength: 10 });
    const btn = el('button', { class: 'btn primary block', type: 'submit' }, 'Activează contul');
    const form = el('form', { novalidate: true },
      errBox,
      el('div', { class: 'adm-alert info' }, `Ați fost invitat(ă) cu rolul „${info.roleLabel || info.role}”. Stabiliți parola contului pentru a activa accesul.`),
      el('div', { class: 'field' }, el('label', null, 'Nume și prenume'), name),
      el('div', { class: 'field' }, el('label', null, 'Adresă de email'), email),
      el('div', { class: 'field' }, el('label', null, 'Parolă'), password,
        el('span', { class: 'field-help' }, 'Minim 10 caractere, cel puțin o literă și o cifră.')),
      el('div', { class: 'field' }, el('label', null, 'Confirmă parola'), confirm),
      btn
    );
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      showError(errBox, '');
      if (password.value !== confirm.value) return showError(errBox, 'Parolele nu coincid.');
      btn.disabled = true;
      try {
        const res = await api('POST', 'auth/accept-invite', { token, name: name.value, password: password.value });
        state.user = res.user;
        toast('Contul a fost activat. Bun venit!', 'success');
        cleanUrl();
        await bootApp();
      } catch (err) {
        showError(errBox, err.message);
        btn.disabled = false;
      }
    });
    card.innerHTML = '';
    card.append(
      el('h2', null, 'Activare cont'),
      el('p', { class: 'auth-sub' }, 'Aveți o invitație de administrare pentru site-ul spitalului.'),
      form
    );
  }

  async function renderResetFlow(token) {
    const errBox = authErrorBox();
    const okBox = el('div', { class: 'adm-alert success', role: 'status', hidden: true });
    const card = el('div', null, el('h2', null, 'Resetarea parolei'), el('p', { class: 'auth-sub' }, 'Se verifică linkul…'));
    authShell([card]);
    let info;
    try {
      info = await api('GET', 'auth/reset/' + encodeURIComponent(token));
    } catch (err) {
      info = { valid: false };
    }
    if (!info.valid) {
      card.innerHTML = '';
      card.append(el('h2', null, 'Link invalid'),
        el('div', { class: 'adm-alert error' }, 'Linkul de resetare este invalid sau a expirat. Solicitați un link nou.'),
        el('button', { class: 'btn primary block mt-16', type: 'button', onClick: () => { cleanUrl(); renderLogin(); } }, 'Mergi la autentificare'));
      return;
    }
    const email = el('input', { class: 'input', type: 'email', value: info.email || '', disabled: true });
    const password = el('input', { class: 'input', type: 'password', autocomplete: 'new-password', required: true, minlength: 10 });
    const confirm = el('input', { class: 'input', type: 'password', autocomplete: 'new-password', required: true, minlength: 10 });
    const btn = el('button', { class: 'btn primary block', type: 'submit' }, 'Schimbă parola');
    const form = el('form', { novalidate: true },
      errBox, okBox,
      el('div', { class: 'field' }, el('label', null, 'Cont'), email),
      el('div', { class: 'field' }, el('label', null, 'Parolă nouă'), password,
        el('span', { class: 'field-help' }, 'Minim 10 caractere, cel puțin o literă și o cifră.')),
      el('div', { class: 'field' }, el('label', null, 'Confirmă parola nouă'), confirm),
      btn
    );
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      showError(errBox, '');
      if (password.value !== confirm.value) return showError(errBox, 'Parolele nu coincid.');
      btn.disabled = true;
      try {
        const res = await api('POST', 'auth/reset-password', { token, password: password.value });
        form.hidden = true;
        okBox.hidden = false;
        okBox.textContent = (res.message || 'Parola a fost schimbată.') + ' Vă puteți autentifica cu noua parolă.';
        cleanUrl();
        card.appendChild(el('button', { class: 'btn primary block mt-16', type: 'button', onClick: () => renderLogin() }, 'Mergi la autentificare'));
      } catch (err) {
        showError(errBox, err.message);
        btn.disabled = false;
      }
    });
    card.innerHTML = '';
    card.append(el('h2', null, 'Resetarea parolei'), el('p', { class: 'auth-sub' }, 'Stabiliți o parolă nouă pentru contul dumneavoastră.'), form);
  }

  // -------------------------------------------------------------------------
  // App shell + save pipeline
  // -------------------------------------------------------------------------
  function applyBootstrap(b) {
    state.user = b.user;
    state.schema = b.schema;
    state.content = b.content.draft;
    state.publishedContent = b.content.published;
    state.draftRev = b.draftRev;
    state.publishedRev = b.publishedRev;
    state.draftUpdatedAt = b.draftUpdatedAt;
    state.draftUpdatedBy = b.draftUpdatedBy;
    state.publishedAt = b.publishedAt;
    state.publishedBy = b.publishedBy;
    state.users = b.users || null;
    state.recentVersions = b.recentVersions || [];
    state.stats = b.stats || {};
    state.registrationEnabled = Boolean(b.registrationEnabled);
    state.dirty = false;
    state.saving = false;
    state.saveState = 'saved';
    state.saveError = '';
    state.queuedSave = null;
    state.activeSavePromise = null;
    state.media = null;
  }

  async function bootApp() {
    try {
      const b = await api('GET', 'admin/bootstrap');
      applyBootstrap(b);
      if (state.pendingNext) {
        const target = state.pendingNext;
        state.pendingNext = '';
        location.replace(target);
        return;
      }
      state.openSections = new Set();
      renderShell();
      if (!location.hash || location.hash === '#' || location.hash === '#/') location.hash = '#/dashboard';
      else await renderRoute();
    } catch (err) {
      if (err.status === 401) {
        state.user = null;
        renderLogin();
      } else {
        renderFatal(err);
      }
    }
  }

  function renderFatal(err) {
    const app = document.getElementById('adminApp');
    app.className = 'admin-app';
    app.innerHTML = '';
    app.append(el('div', { class: 'adm-loading' },
      el('h2', null, 'Panoul de administrare nu a putut fi încărcat'),
      el('p', null, err && err.message ? err.message : 'Eroare necunoscută.'),
      el('button', { class: 'btn primary', type: 'button', onClick: () => location.reload() }, 'Reîncarcă pagina')
    ));
  }

  function navLinks() {
    const c = state.content;
    const counts = {
      pages: c.pages.length,
      departments: c.collections.departments.length,
      doctors: c.collections.doctors.length,
      docs: c.collections.transparencyDocs.length
    };
    const link = (href, ico, label, key) => el('a', { href, dataset: { nav: key || href } },
      el('span', { class: 'ico', 'aria-hidden': 'true' }, ico),
      el('span', null, label),
      key && counts[key] !== undefined ? el('span', { class: 'count' }, String(counts[key])) : null
    );
    const groups = [
      { title: 'General', items: [link('#/dashboard', '▦', 'Tablou de bord', 'dashboard')] },
      { title: 'Conținut site', items: [
        link('#/pages', '▤', 'Pagini', 'pages'),
        link('#/menus', '☰', 'Meniuri și navigare', 'menus'),
        link('#/media', '◫', 'Media și fișiere', 'media'),
        link('#/settings', '⚙', 'Setări site', 'settings')
      ] },
      { title: 'Colecții', items: [
        link('#/collections/departments', '▥', 'Secții medicale', 'departments'),
        link('#/collections/doctors', '◉', 'Medici', 'doctors'),
        link('#/collections/transparencyDocs', '▤', 'Documente transparență', 'docs')
      ] },
      { title: 'Sistem', items: [
        link('#/versions', '◷', 'Versiuni și istoric', 'versions'),
        ...(state.user.isSuperadmin ? [link('#/users', '◍', 'Administratori', 'users')] : []),
        link('#/profile', '◌', 'Profilul meu', 'profile')
      ] }
    ];
    const wrap = el('nav', { class: 'adm-nav', 'aria-label': 'Navigare panou de administrare' });
    groups.forEach((g) => {
      wrap.appendChild(el('div', { class: 'nav-group-title' }, g.title));
      g.items.forEach((it) => wrap.appendChild(it));
    });
    return wrap;
  }

  function renderShell() {
    const app = document.getElementById('adminApp');
    app.className = '';
    app.innerHTML = '';
    const sidebar = el('aside', { class: 'adm-sidebar', id: 'admSidebar', 'aria-label': 'Meniu panou de administrare' },
      el('a', { class: 'adm-side-brand', href: '#/dashboard' },
        el('span', { class: 'mark', html: BRAND_SVG }),
        el('span', null, el('b', null, 'IMSP SR CRIULENI'), el('small', null, 'PANOU ADMINISTRARE'))
      ),
      navLinks(),
      el('div', { class: 'adm-side-foot' },
        el('div', { class: 'adm-side-user' },
          el('span', { class: 'avatar', 'aria-hidden': 'true' }, initials(state.user.name || state.user.email)),
          el('span', null, el('b', null, state.user.name || state.user.email), el('small', null, state.user.roleLabel || state.user.role))
        ),
        el('div', { class: 'adm-side-links' },
          el('a', { href: '/', target: '_blank', rel: 'noopener' }, 'Vezi site-ul ↗'),
          el('button', { type: 'button', onClick: logout }, 'Deconectare')
        )
      )
    );

    const statusPill = el('span', { class: 'adm-status saved', id: 'admSaveStatus', role: 'status' },
      el('span', { class: 'dot', 'aria-hidden': 'true' }),
      el('span', { class: 'pill-text' }, 'Salvat')
    );
    const publishBtn = el('button', {
      class: 'btn primary', type: 'button', id: 'admPublishBtn',
      onClick: openPublishModal,
      title: state.user.canPublish ? 'Publică ciorna pe site-ul public' : 'Doar administratorii pot publica modificări',
      disabled: !state.user.canPublish
    }, ' Publică modificările');
    const viewSiteLink = el('a', {
      class: 'btn adm-view-site', href: '/', target: '_blank', rel: 'noopener noreferrer', id: 'admViewSiteBtn',
      title: 'Deschide pagina principală publică într-o filă nouă'
    },
      el('span', { class: 'adm-view-site-icon', 'aria-hidden': 'true', html: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" focusable="false"><path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M9.5 21v-6h5v6"/></svg>' }),
      el('span', { class: 'adm-view-site-label' }, 'Vezi site-ul')
    );
    const topbar = el('div', { class: 'adm-topbar' },
      el('button', { class: 'icon-btn adm-burger', type: 'button', 'aria-label': 'Deschide meniul', 'aria-controls': 'admSidebar', 'aria-expanded': 'false', onClick: toggleMobileSidebar }, '☰'),
      el('div', { class: 'top-title' },
        el('h1', { id: 'admTopTitle' }, 'Tablou de bord'),
        el('small', { id: 'admTopSub' }, '')
      ),
      statusPill,
      viewSiteLink,
      el('div', { class: 'adm-actions' },
        el('button', { class: 'btn outline', type: 'button', id: 'admPreviewBtn', onClick: openPreviewModal }, ' Previzualizare'),
        el('button', { class: 'btn outline', type: 'button', id: 'admCancelBtn', onClick: cancelChanges }, ' Anulează'),
        el('button', { class: 'btn outline-blue', type: 'button', id: 'admSaveBtn', onClick: saveNow }, ' Salvează'),
        publishBtn
      )
    );

    const view = el('div', { class: 'adm-content', id: 'admView' });
    app.append(el('div', { class: 'adm-shell' }, sidebar, el('div', { class: 'adm-main' }, topbar, view)));
    updateTopbarStatus();
  }

  function syncBurgerState(open) {
    const burger = document.querySelector('.adm-burger');
    if (burger) {
      burger.setAttribute('aria-expanded', open ? 'true' : 'false');
      burger.setAttribute('aria-label', open ? 'Închide meniul' : 'Deschide meniul');
    }
  }

  function toggleMobileSidebar() {
    const sb = document.getElementById('admSidebar');
    if (!sb) return;
    const open = !sb.classList.contains('open');
    sb.classList.toggle('open', open);
    syncBurgerState(open);
    let scrim = document.querySelector('.adm-side-scrim');
    if (open && !scrim) {
      scrim = el('div', { class: 'adm-side-scrim', onClick: closeMobileSidebar });
      document.body.appendChild(scrim);
    } else if (!open && scrim) {
      scrim.remove();
    }
  }

  function closeMobileSidebar() {
    const sb = document.getElementById('admSidebar');
    if (sb) sb.classList.remove('open');
    syncBurgerState(false);
    const scrim = document.querySelector('.adm-side-scrim');
    if (scrim) scrim.remove();
  }

  function setTopbar(title, subtitle = '') {
    const t = document.getElementById('admTopTitle');
    const s = document.getElementById('admTopSub');
    if (t) t.textContent = title || '';
    if (s) s.textContent = subtitle || '';
  }

  function updateTopbarStatus() {
    const pill = document.getElementById('admSaveStatus');
    if (!pill) return;
    let cls = 'saved';
    let text = 'Salvat';
    if (state.saving || state.saveState === 'saving') { cls = 'saving'; text = 'Se salvează…'; }
    else if (state.saveState === 'error') { cls = 'error'; text = 'Eroare la salvare'; }
    else if (state.dirty) { cls = 'dirty'; text = 'Modificări nesalvate'; }
    else if (state.draftRev > state.publishedRev) { cls = 'published-diff'; text = 'Ciornă salvată • nepublicată'; }
    else { cls = 'saved'; text = 'Sincronizat cu site-ul'; }
    pill.className = 'adm-status ' + cls;
    const pt = pill.querySelector('.pill-text');
    if (pt) pt.textContent = text;
    pill.title = `Ciornă: rev. ${state.draftRev} • salvată ${formatDate(state.draftUpdatedAt)} • Publicat: rev. ${state.publishedRev}${state.publishedAt ? ' • ' + formatDate(state.publishedAt) : ''}`;
    const saveBtn = document.getElementById('admSaveBtn');
    if (saveBtn) saveBtn.disabled = state.saving;
  }

  function markDirty() {
    state.dirty = true;
    state.editCounter += 1;
    if (state.saveState !== 'error') state.saveState = 'dirty';
    updateTopbarStatus();
    scheduleAutosave();
  }

  let autosaveTimer = null;

  function scheduleAutosave() {
    window.clearTimeout(autosaveTimer);
    autosaveTimer = window.setTimeout(() => {
      if (state.dirty && state.content && !state.saving && !activeModal.current) {
        saveDraft({ createVersion: false, silent: true }).catch(() => {});
      } else if (state.dirty && activeModal.current) {
        scheduleAutosave();
      }
    }, 2200);
  }

  async function saveDraft({ createVersion = false, versionLabel = '', versionNote = '', silent = false } = {}) {
    if (state.saving && state.activeSavePromise) {
      if (createVersion) state.queuedSave = { createVersion, versionLabel, versionNote };
      return state.activeSavePromise;
    }
    window.clearTimeout(autosaveTimer);
    state.saving = true;
    state.saveState = 'saving';
    state.saveError = '';
    updateTopbarStatus();
    const counterAtStart = state.editCounter;
    const payload = {
      data: state.content,
      baseRev: state.draftRev,
      createVersion: Boolean(createVersion),
      versionLabel: versionLabel || '',
      versionNote: versionNote || ''
    };
    state.activeSavePromise = (async () => {
      try {
        const res = await api('PUT', 'admin/draft', payload);
        state.draftRev = res.draftRev;
        state.draftUpdatedAt = res.draftUpdatedAt;
        state.draftUpdatedBy = state.user ? state.user.email : state.draftUpdatedBy;
        state.dirty = state.editCounter !== counterAtStart;
        state.saveState = state.dirty ? 'dirty' : 'saved';
        if (createVersion) {
          toast(`Ciorna a fost salvată (rev. ${res.draftRev}) și înregistrată în istoricul versiunilor.`, 'success');
          if (parseRoute().seg[0] === 'versions') refreshVersionsView();
        } else if (!silent) {
          toast(`Ciorna a fost salvată (rev. ${res.draftRev}).`, 'success');
        }
        return res;
      } catch (err) {
        state.saveState = 'error';
        state.saveError = err.message;
        if (err.code === 'revision_conflict') {
          showConflictDialog();
        } else if (!silent) {
          toast('Salvarea a eșuat: ' + err.message, 'error', 6000);
        } else {
          toast('Salvarea automată a eșuat: ' + err.message, 'error', 6000);
        }
        throw err;
      } finally {
        state.saving = false;
        updateTopbarStatus();
        const q = state.queuedSave;
        state.queuedSave = null;
        if (q && q.createVersion) {
          saveDraft(q).catch(() => {});
        } else if (state.dirty && state.saveState !== 'error') {
          scheduleAutosave();
        }
      }
    })();
    return state.activeSavePromise;
  }

  function showConflictDialog() {
    const body = el('div', { style: { display: 'grid', gap: '10px', fontSize: '0.88rem', color: 'var(--secondary-text)', lineHeight: '1.6' } },
      el('p', null, 'Ciorna a fost modificată între timp într-o altă sesiune sau de un alt utilizator. Modificările locale nu au fost salvate, pentru a nu suprascrie munca celorlalți.'),
      el('p', null, 'Reîncărcați datele de pe server pentru a continua. Dacă aveți text important nesalvat, copiați-l înainte.')
    );
    openModal({
      title: 'Conflict de versiune',
      body,
      dismissible: true,
      footer: [
        el('button', { class: 'btn outline', type: 'button', onClick: () => closeModal() }, 'Rămân pe pagină'),
        el('button', { class: 'btn primary', type: 'button', onClick: async () => { closeModal(); await reloadBootstrap(); } }, 'Reîncarcă datele de pe server')
      ]
    });
  }

  async function saveNow() {
    if (!state.content || state.saving) return;
    try {
      await saveDraft({
        createVersion: true,
        versionLabel: `Salvare manuală — rev. ${state.draftRev + 1}`,
        versionNote: 'Salvat din panoul de administrare'
      });
    } catch (_) { /* handled in saveDraft */ }
  }

  async function reloadBootstrap() {
    try {
      const b = await api('GET', 'admin/bootstrap');
      applyBootstrap(b);
      state.openSections = new Set();
      renderShell();
      await renderRoute();
    } catch (err) {
      if (err.status === 401) renderLogin();
      else toast('Reîncărcarea a eșuat: ' + err.message, 'error');
    }
  }

  async function cancelChanges() {
    if (state.dirty) {
      const ok = await confirmDialog({
        title: 'Anulează modificările?',
        message: 'Modificările nesalvate din această sesiune vor fi pierdute, iar pagina va reveni la ultima ciornă salvată pe server.',
        confirmLabel: 'Anulează modificările',
        cancelLabel: 'Continuă editarea',
        danger: true
      });
      if (!ok) return;
    }
    await reloadBootstrap();
    toast('Afișat conținutul salvat pe server.', 'info', 2600);
  }

  async function logout() {
    const ok = await confirmDialog({
      title: 'Deconectare',
      message: [
        'Sesiunea de administrare va fi închisă, tokenul de acces va fi invalidat, iar dumneavoastră veți fi redirecționat(ă) la pagina de autentificare.',
        state.dirty ? 'Atenție: aveți modificări nesalvate care vor fi pierdute dacă vă deconectați acum.' : 'Conținutul salvat pe server nu va fi afectat.'
      ],
      danger: true
    });
    if (!ok) return;
    try {
      await api('POST', 'auth/logout');
    } catch (err) {
      toast('Deconectarea a eșuat: ' + (err && err.message ? err.message : 'eroare necunoscută'), 'error', 6000);
      return;
    }
    state.user = null;
    state.content = null;
    state.publishedContent = null;
    state.schema = null;
    state.media = null;
    state.dirty = false;
    state.saving = false;
    window.clearTimeout(autosaveTimer);
    location.hash = '';
    cleanUrl();
    await refreshAuthStatus();
    renderLogin();
    toast('V-ați deconectat cu succes.', 'success', 3000);
  }

  async function refreshAuthStatus() {
    try {
      state.auth = await api('GET', 'auth/status');
    } catch (_) { /* ignore */ }
  }

  async function openPreviewModal() {
    if (!state.content) return;
    if (state.dirty) {
      try { await saveDraft({ createVersion: false, silent: true }); } catch (_) { return; }
    }
    const pages = state.content.pages || [];
    const list = el('div', { class: 'adm-list' });
    pages.forEach((p) => {
      const url = `/preview/${encodeURIComponent(p.slug)}`;
      list.appendChild(el('div', { class: 'adm-row' },
        el('div', { class: 'row-main' },
          el('b', null, p.title || p.slug),
          el('small', null, (p.slug === 'home' ? '/' : '/' + p.slug) + (p.visible === false ? ' • ascunsă public' : ''))
        ),
        el('div', { class: 'row-actions' },
          el('a', { class: 'btn outline-blue sm', href: url, target: '_blank', rel: 'noopener' }, 'Deschide previzualizarea ↗')
        )
      ));
    });
    openModal({
      title: 'Previzualizare ciornă',
      size: 'wide',
      body: [
        el('div', { class: 'adm-alert info' }, 'Previzualizarea afișează ciorna salvată curentă, inclusiv paginile ascunse publicului. Nu este vizibilă vizitatorilor neautentificați.'),
        list
      ],
      footer: [el('button', { class: 'btn primary', type: 'button', onClick: () => closeModal() }, 'Închide')]
    });
  }

  async function openPublishModal() {
    if (!state.user.canPublish) {
      toast('Nu aveți permisiunea de a publica modificări. Doar administratorii pot publica.', 'warn');
      return;
    }
    if (state.dirty) {
      try { await saveDraft({ createVersion: false, silent: true }); } catch (_) { return; }
    }
    const noteInput = el('textarea', { class: 'textarea', rows: 2, placeholder: 'Ex: Actualizare program vizite și tarife 2027' });
    const visiblePages = state.content.pages.filter((p) => p.visible !== false);
    const previewList = el('div', { class: 'flex' },
      visiblePages.map((p) => el('a', { class: 'btn outline sm', href: `/preview/${encodeURIComponent(p.slug)}`, target: '_blank', rel: 'noopener' }, 'Previzualizează: ' + (p.title || p.slug) + ' ↗'))
    );
    const body = [
      el('div', { class: 'adm-alert warn' }, `Publicarea face modificările vizibile imediat pe site-ul public (rev. ${state.draftRev}). Verificați previzualizarea înainte de a continua.`),
      el('div', { class: 'field' }, el('label', null, 'Notă publicare (opțională, apare în istoric)'), noteInput),
      el('div', null, el('p', { class: 'field-label mb-8' }, 'Previzualizare rapidă'), previewList)
    ];
    const cancelBtn = el('button', { class: 'btn outline', type: 'button', onClick: () => closeModal() }, 'Anulează');
    const publishBtn = el('button', { class: 'btn primary', type: 'button' }, 'Publică modificările');
    publishBtn.addEventListener('click', async () => {
      publishBtn.disabled = true;
      publishBtn.textContent = 'Se publică…';
      try {
        if (state.dirty) await saveDraft({ createVersion: false, silent: true });
        const res = await api('POST', 'admin/publish', { note: noteInput.value.trim(), baseRev: state.draftRev });
        state.publishedRev = res.publishedRev;
        state.publishedAt = res.publishedAt;
        state.publishedBy = state.user.email;
        state.publishedContent = deepClone(state.content);
        state.saveState = 'saved';
        closeModal();
        updateTopbarStatus();
        toast(`Modificările au fost publicate pe site (rev. ${res.publishedRev}).`, 'success', 5000);
        if (['dashboard', 'versions'].includes(parseRoute().seg[0] || 'dashboard')) await renderRoute();
      } catch (err) {
        publishBtn.disabled = false;
        publishBtn.textContent = 'Publică modificările';
        if (err.code === 'revision_conflict') { closeModal(); showConflictDialog(); }
        else toast('Publicarea a eșuat: ' + err.message, 'error', 6000);
      }
    });
    openModal({
      title: 'Publică modificările pe site',
      size: 'wide',
      body,
      footer: [cancelBtn, publishBtn]
    });
  }

  // -------------------------------------------------------------------------
  // Routing
  // -------------------------------------------------------------------------
  function parseRoute() {
    const raw = location.hash.replace(/^#\/?/, '');
    const [pathPart, queryPart] = raw.split('?');
    const seg = pathPart.split('/').filter(Boolean).map((s) => {
      try { return decodeURIComponent(s); } catch (_) { return s; }
    });
    return { seg, query: new URLSearchParams(queryPart || '') };
  }

  function updateSidebarActive(routeName) {
    $$('.adm-nav a').forEach((a) => {
      const href = a.getAttribute('href') || '';
      const key = href.replace(/^#\//, '').split('/')[0];
      const active = key === routeName || (routeName === 'pages' && key === 'pages');
      a.classList.toggle('active', active);
      if (active) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
    const navWrap = document.querySelector('.adm-nav');
    if (navWrap) {
      const old = navWrap.querySelector('a');
      const fresh = navLinks();
      navWrap.replaceWith(fresh);
      $$('.adm-nav a').forEach((a) => {
        const href = a.getAttribute('href') || '';
        const key = href.replace(/^#\//, '').split('/')[0];
        const active = key === routeName;
        a.classList.toggle('active', active);
        if (active) a.setAttribute('aria-current', 'page');
      });
    }
  }

  let routeRendering = false;
  let routePending = false;

  async function renderRoute() {
    if (!state.content || !state.schema) return;
    if (routeRendering) {
      routePending = true;
      return;
    }
    routeRendering = true;
    try {
      do {
        routePending = false;
        await renderRouteNow();
      } while (routePending);
    } finally {
      routeRendering = false;
    }
  }

  async function renderRouteNow() {
    closeMobileSidebar();
    const { seg } = parseRoute();
    const name = seg[0] || 'dashboard';
    const view = document.getElementById('admView');
    if (!view) return;
    const token = ++state.viewToken;
    window.scrollTo({ top: 0, behavior: 'auto' });
    updateSidebarActive(name);

    switch (name) {
      case 'dashboard': return renderDashboard(view, token);
      case 'pages':
        if (seg[1]) return renderPageEditor(view, token, seg[1]);
        return renderPagesList(view, token);
      case 'collections':
        if (seg[1] && state.schema.collections[seg[1]]) return renderCollectionView(view, token, seg[1]);
        location.hash = '#/dashboard';
        return;
      case 'menus': return renderMenusView(view, token);
      case 'media': return renderMediaView(view, token);
      case 'settings': return renderSettingsView(view, token);
      case 'versions': return renderVersionsView(view, token);
      case 'users':
        if (!state.user.isSuperadmin) return renderForbidden(view, 'Administratori');
        return renderUsersView(view, token);
      case 'profile': return renderProfileView(view, token);
      default: return renderNotFoundView(view);
    }
  }

  function renderForbidden(view, section) {
    setTopbar('Acces restricționat', section);
    view.innerHTML = '';
    view.append(el('div', { class: 'adm-card', style: { textAlign: 'center', padding: '40px 20px' } },
      el('h2', { style: { fontFamily: 'var(--heading-font)', fontWeight: '400', color: 'var(--primary-dark)', fontSize: '1.6rem', marginBottom: '8px' } }, 'Nu aveți permisiunea necesară'),
      el('p', { class: 'muted' }, 'Această secțiune este disponibilă exclusiv super-administratorilor.'),
      el('a', { class: 'btn primary mt-16', href: '#/dashboard' }, 'Înapoi la tablou de bord')
    ));
  }

  function renderNotFoundView(view) {
    setTopbar('Pagina nu există', '');
    view.innerHTML = '';
    view.append(el('div', { class: 'adm-card', style: { textAlign: 'center', padding: '40px 20px' } },
      el('h2', { style: { fontFamily: 'var(--heading-font)', fontWeight: '400', color: 'var(--primary-dark)', fontSize: '1.6rem', marginBottom: '8px' } }, 'Secțiunea nu a fost găsită'),
      el('a', { class: 'btn primary mt-16', href: '#/dashboard' }, 'Înapoi la tablou de bord')
    ));
  }

  // -------------------------------------------------------------------------
  // Generic field renderer (schema driven)
  // -------------------------------------------------------------------------
  function emptyValueForField(field) {
    switch (field.type) {
      case 'boolean': return field.default !== undefined ? Boolean(field.default) : false;
      case 'number': return field.default !== undefined ? field.default : 0;
      case 'select': return field.options && field.options[0] ? field.options[0].value : '';
      case 'list': return [];
      case 'objectList': return [];
      case 'table': return { columns: [], rows: [] };
      case 'color': return field.default || '#01338C';
      default: return '';
    }
  }

  function makeEmptyObject(fields) {
    const out = {};
    (fields || []).forEach((field) => { out[field.key] = emptyValueForField(field); });
    return out;
  }

  function fieldIsWide(field) {
    return ['html', 'textarea', 'objectList', 'list', 'table', 'image', 'file'].includes(field.type) || field.type === 'textarea';
  }

  function buildFieldsForm(fields, target, opts = {}) {
    const grid = el('div', { class: 'form-grid' });
    (fields || []).forEach((field) => {
      const wrapper = buildFieldWrapper(field, target, opts);
      if (fieldIsWide(field)) wrapper.classList.add('span-2');
      grid.appendChild(wrapper);
    });
    return grid;
  }

  function buildFieldWrapper(field, target, opts = {}) {
    const notify = (value) => {
      markDirty();
      if (opts.onValue) opts.onValue(field, value, target);
    };
    const helpEl = field.help ? el('span', { class: 'field-help' }, field.help) : null;

    if (field.type === 'boolean') {
      const cb = el('input', { type: 'checkbox', checked: Boolean(target[field.key]) });
      cb.addEventListener('change', () => {
        target[field.key] = cb.checked;
        notify(cb.checked);
      });
      return el('div', { class: 'field' }, el('label', { class: 'field-check' }, cb, el('span', null, field.label)), helpEl);
    }

    const labelEl = el('label', null, field.label || field.key, field.required ? el('span', { class: 'req', 'aria-hidden': 'true' }, '*') : null);
    const wrap = el('div', { class: 'field' });
    wrap.appendChild(labelEl);
    const controlHost = el('div', { class: 'field-control' });
    wrap.appendChild(controlHost);

    const renderControl = (container) => {
      container.innerHTML = '';
      switch (field.type) {
        case 'textarea': {
          const ta = el('textarea', { class: 'textarea', rows: field.rows || 3, placeholder: field.placeholder || '' });
          ta.value = target[field.key] ?? '';
          ta.addEventListener('input', () => { target[field.key] = ta.value; notify(ta.value); });
          container.appendChild(ta);
          break;
        }
        case 'number': {
          const inp = el('input', { class: 'input', type: 'number', min: field.min !== undefined ? field.min : 0, max: field.max !== undefined ? field.max : 100000 });
          inp.value = target[field.key] ?? '';
          inp.addEventListener('input', () => {
            const v = inp.value === '' ? 0 : Number(inp.value);
            target[field.key] = Number.isFinite(v) ? v : 0;
            notify(target[field.key]);
          });
          container.appendChild(inp);
          break;
        }
        case 'select': {
          const sel = el('select', { class: 'select' }, (field.options || []).map((o) => el('option', { value: o.value }, o.label)));
          sel.value = target[field.key] ?? '';
          if (sel.value !== (target[field.key] ?? '') && field.options && field.options[0]) sel.value = field.options[0].value;
          sel.addEventListener('change', () => { target[field.key] = sel.value; notify(sel.value); });
          container.appendChild(sel);
          break;
        }
        case 'color': {
          const colorInput = el('input', { type: 'color', value: /^#[0-9a-fA-F]{6}$/.test(target[field.key] || '') ? target[field.key] : '#01338C', style: { width: '46px', height: '38px', padding: '2px', border: '1px solid var(--lines)', borderRadius: '7px', background: '#fff', cursor: 'pointer' } });
          const textInput = el('input', { class: 'input mono', type: 'text', value: target[field.key] || '#01338C', style: { flex: '1' } });
          colorInput.addEventListener('input', () => { target[field.key] = colorInput.value; textInput.value = colorInput.value; notify(colorInput.value); });
          textInput.addEventListener('input', () => {
            target[field.key] = textInput.value;
            if (/^#[0-9a-fA-F]{6}$/.test(textInput.value)) colorInput.value = textInput.value;
            notify(textInput.value);
          });
          container.appendChild(el('div', { class: 'flex' }, colorInput, textInput));
          break;
        }
        case 'url': {
          const inp = el('input', { class: 'input', type: 'text', value: target[field.key] ?? '', placeholder: field.placeholder || '/pagina, https://… sau @booking' });
          inp.addEventListener('input', () => { target[field.key] = inp.value; notify(inp.value); });
          container.appendChild(inp);
          if (!helpEl) container.appendChild(el('span', { class: 'field-help' }, 'Link intern (/sectii), extern (https://…), ancoră (/sectii#terapie) sau token (@booking, @email, @emergency).'));
          break;
        }
        case 'image':
        case 'file': {
          container.appendChild(buildMediaField(field, target, notify));
          break;
        }
        case 'list': {
          container.appendChild(buildListField(field, target, notify));
          break;
        }
        case 'objectList': {
          container.appendChild(buildObjectListField(field, target, notify));
          break;
        }
        case 'table': {
          container.appendChild(buildTableField(field, target, notify));
          break;
        }
        case 'html': {
          container.appendChild(buildRichEditor(field, target, notify));
          break;
        }
        case 'inlineHtml': {
          const inp = el('input', { class: 'input', type: 'text', value: target[field.key] ?? '' });
          inp.addEventListener('input', () => { target[field.key] = inp.value; notify(inp.value); });
          container.appendChild(inp);
          break;
        }
        default: {
          const inp = el('input', { class: 'input', type: 'text', value: target[field.key] ?? '', placeholder: field.placeholder || '', maxlength: field.max ? field.max : undefined });
          inp.addEventListener('input', () => { target[field.key] = inp.value; notify(inp.value); });
          container.appendChild(inp);
        }
      }
    };

    renderControl(controlHost);
    if (helpEl) wrap.appendChild(helpEl);
    return wrap;
  }

  // ---------- list field ----------
  function buildListField(field, target, notify) {
    const wrap = el('div', { class: 'sub-list' });
    if (!Array.isArray(target[field.key])) target[field.key] = [];
    const arr = target[field.key];
    function renderRows() {
      wrap.innerHTML = '';
      arr.forEach((val, i) => {
        const inp = el('input', { class: 'input', type: 'text', value: val ?? '', placeholder: field.placeholder || '' });
        inp.addEventListener('input', () => { arr[i] = inp.value; notify(arr[i]); });
        const del = el('button', { class: 'icon-btn danger sm', type: 'button', 'aria-label': 'Elimină elementul', title: 'Elimină', onClick: () => { arr.splice(i, 1); renderRows(); notify(''); } }, '✕');
        wrap.appendChild(el('div', { class: 'sub-list-row' },
          el('span', { class: 'small muted', style: { width: '22px', textAlign: 'right', flexShrink: '0' } }, String(i + 1) + '.'),
          inp, del));
      });
      wrap.appendChild(el('div', null,
        el('button', { class: 'btn outline sm', type: 'button', onClick: () => { arr.push(''); renderRows(); notify(''); const inputs = $$('input', wrap); if (inputs.length) inputs[inputs.length - 1].focus(); } }, '＋ Adaugă element')
      ));
    }
    renderRows();
    return wrap;
  }

  // ---------- object list field ----------
  function buildObjectListField(field, target, notify) {
    const wrap = el('div', { class: 'obj-list' });
    if (!Array.isArray(target[field.key])) target[field.key] = [];
    const arr = target[field.key];
    const itemFields = field.itemFields || [];
    const labelKey = field.itemLabel || (itemFields[0] ? itemFields[0].key : '');
    if (!field.help) wrap.appendChild(el('span', { class: 'field-help' }, 'Trageți de mâner pentru a reordona sau folosiți săgețile. Fiecare element poate fi pliat.'));
    function renderItems() {
      wrap.innerHTML = '';
      if (!arr.length) {
        wrap.appendChild(el('div', { class: 'adm-empty', style: { padding: '16px' } }, 'Niciun element încă. Adăugați primul element.'));
      }
      arr.forEach((item, i) => {
        const itemEl = el('div', { class: 'obj-item', dataset: { key: item.__key || '' } });
        const titleB = el('b', null, (labelKey && String(item[labelKey] || '').trim()) || `${field.label || 'Element'} #${i + 1}`);
        const collapseBtn = el('button', { class: 'icon-btn sm', type: 'button', 'aria-label': 'Pliază / extinde elementul', title: 'Pliază / extinde', onClick: (e) => { e.stopPropagation(); itemEl.classList.toggle('collapsed'); collapseBtn.textContent = itemEl.classList.contains('collapsed') ? '▸' : '▾'; } }, itemEl.classList.contains('collapsed') ? '▸' : '▾');
        const upBtn = el('button', { class: 'icon-btn sm', type: 'button', 'aria-label': 'Mută mai sus', title: 'Mută mai sus', disabled: i === 0, onClick: () => { moveItem(arr, i, -1); renderItems(); notify(''); } }, '↑');
        const downBtn = el('button', { class: 'icon-btn sm', type: 'button', 'aria-label': 'Mută mai jos', title: 'Mută mai jos', disabled: i === arr.length - 1, onClick: () => { moveItem(arr, i, 1); renderItems(); notify(''); } }, '↓');
        const dupBtn = el('button', { class: 'icon-btn sm', type: 'button', 'aria-label': 'Duplică elementul', title: 'Duplică', onClick: () => { const copy = deepClone(item); if (copy.__key) copy.__key = `${cleanKeyPrefix(copy.__key)}-${rand(5)}`; arr.splice(i + 1, 0, copy); renderItems(); notify(''); } }, '⧉');
        const delBtn = el('button', { class: 'icon-btn sm danger', type: 'button', 'aria-label': 'Șterge elementul', title: 'Șterge', onClick: async () => {
          const label = (labelKey && String(item[labelKey] || '').trim()) || `elementul #${i + 1}`;
          const ok = await confirmDialog({ title: 'Șterge elementul?', message: `Elementul „${label}” va fi eliminat din listă.`, confirmLabel: 'Șterge elementul', danger: true });
          if (!ok) return;
          arr.splice(i, 1);
          renderItems();
          notify('');
        } }, '🗑');
        const head = el('div', { class: 'obj-item-head' },
          collapseBtn,
          titleB,
          el('div', { class: 'flex', style: { gap: '4px' } }, upBtn, downBtn, dupBtn, delBtn)
        );
        const body = el('div', { class: 'obj-item-body' });
        body.appendChild(buildFieldsForm(itemFields, item, {
          onValue: (f2, v2) => {
            if (f2.key === labelKey) titleB.textContent = String(v2 || '').trim() || `${field.label || 'Element'} #${i + 1}`;
            notify(v2);
          }
        }));
        itemEl.append(head, body);
        wrap.appendChild(itemEl);
      });
      wrap.appendChild(el('div', { class: 'mt-8' },
        el('button', { class: 'btn outline-blue sm', type: 'button', onClick: () => {
          const fresh = makeEmptyObject(itemFields);
          if (labelKey) fresh.__key = `${slugify(labelKey)}-${rand(6)}`;
          arr.push(fresh);
          renderItems();
          notify('');
          const items = $$('.obj-item', wrap);
          const lastItem = items[items.length - 1];
          if (lastItem) {
            const firstInput = lastItem.querySelector('input, textarea, select');
            if (firstInput) firstInput.focus();
          }
        } }, '＋ Adaugă ' + (field.label ? field.label.toLowerCase().replace(/\(.*\)/g, '').trim() : 'element'))
      ));
    }
    renderItems();
    return wrap;
  }

  function cleanKeyPrefix(key) {
    return String(key || 'item').replace(/-\d+-[a-z0-9]+$/i, '');
  }

  // ---------- table field ----------
  function buildTableField(field, target, notify) {
    const wrap = el('div');
    if (!target[field.key] || typeof target[field.key] !== 'object') target[field.key] = { columns: [], rows: [] };
    const tbl = target[field.key];
    if (!Array.isArray(tbl.columns)) tbl.columns = [];
    if (!Array.isArray(tbl.rows)) tbl.rows = [];
    if (!tbl.columns.length) {
      tbl.columns = ['Coloana 1', 'Coloana 2'];
    }
    function renderTable() {
      wrap.innerHTML = '';
      tbl.rows.forEach((r) => { while (r.length < tbl.columns.length) r.push(''); });
      const table = el('table');
      const thead = el('thead');
      const headRow = el('tr');
      tbl.columns.forEach((col, ci) => {
        const inp = el('input', { class: 'input', type: 'text', value: col ?? '', 'aria-label': `Titlu coloană ${ci + 1}` });
        inp.addEventListener('input', () => { tbl.columns[ci] = inp.value; notify(inp.value); });
        const rm = el('button', { class: 'icon-btn sm danger', type: 'button', title: 'Elimină coloana', 'aria-label': 'Elimină coloana', disabled: tbl.columns.length <= 1, onClick: () => {
          tbl.columns.splice(ci, 1);
          tbl.rows.forEach((row) => row.splice(ci, 1));
          renderTable();
          notify('');
        } }, '✕');
        headRow.appendChild(el('th', null, el('div', { class: 'flex', style: { gap: '4px', flexWrap: 'nowrap' } }, inp, rm)));
      });
      headRow.appendChild(el('th', { style: { width: '46px' } }, el('span', { class: 'small muted' }, 'Șterge')));
      thead.appendChild(headRow);
      const tbody = el('tbody');
      tbl.rows.forEach((row, ri) => {
        const tr = el('tr');
        tbl.columns.forEach((_, ci) => {
          const inp = el('input', { class: 'input', type: 'text', value: row[ci] ?? '', 'aria-label': `Rândul ${ri + 1}, coloana ${ci + 1}` });
          inp.addEventListener('input', () => { row[ci] = inp.value; notify(inp.value); });
          tr.appendChild(el('td', null, inp));
        });
        tr.appendChild(el('td', null, el('button', { class: 'icon-btn sm danger', type: 'button', title: 'Elimină rândul', 'aria-label': 'Elimină rândul', onClick: () => { tbl.rows.splice(ri, 1); renderTable(); notify(''); } }, '✕')));
        tbody.appendChild(tr);
      });
      table.append(thead, tbody);
      const actions = el('div', { class: 'table-actions' },
        el('button', { class: 'btn outline sm', type: 'button', onClick: () => { tbl.rows.push(tbl.columns.map(() => '')); renderTable(); notify(''); } }, '＋ Adaugă rând'),
        el('button', { class: 'btn outline sm', type: 'button', onClick: () => { tbl.columns.push(`Coloana ${tbl.columns.length + 1}`); tbl.rows.forEach((r) => r.push('')); renderTable(); notify(''); } }, '＋ Adaugă coloană')
      );
      const box = el('div', { class: 'table-editor' }, table);
      wrap.append(box, actions);
    }
    renderTable();
    return wrap;
  }

  // ---------- rich text editor ----------
  function buildRichEditor(field, target, notify) {
    const area = el('div', { class: 'rich-area', contenteditable: 'true', role: 'textbox', 'aria-multiline': 'true', 'aria-label': field.label || 'Conținut formatat', spellcheck: 'true' });
    area.innerHTML = String(target[field.key] ?? '');
    let savedRange = null;
    area.addEventListener('input', () => { target[field.key] = area.innerHTML; notify(area.innerHTML); });
    area.addEventListener('blur', () => { target[field.key] = area.innerHTML; notify(area.innerHTML); });
    area.addEventListener('keyup', () => {
      const sel = window.getSelection();
      if (sel && sel.rangeCount && area.contains(sel.anchorNode)) savedRange = sel.getRangeAt(0).cloneRange();
    });
    area.addEventListener('mouseup', () => {
      const sel = window.getSelection();
      if (sel && sel.rangeCount && area.contains(sel.anchorNode)) savedRange = sel.getRangeAt(0).cloneRange();
    });
    function restoreSel() {
      area.focus();
      const sel = window.getSelection();
      if (savedRange) {
        sel.removeAllRanges();
        sel.addRange(savedRange);
      }
    }
    function exec(cmd, val = null) {
      restoreSel();
      try { document.execCommand(cmd, false, val); } catch (_) { /* ignore */ }
      target[field.key] = area.innerHTML;
      notify(area.innerHTML);
    }
    const TOOLS = [
      { label: 'B', title: 'Aldin', cmd: 'bold', style: { fontWeight: '800' } },
      { label: 'I', title: 'Cursiv', cmd: 'italic', style: { fontStyle: 'italic' } },
      { label: 'U', title: 'Subliniat', cmd: 'underline', style: { textDecoration: 'underline' } },
      { label: 'H3', title: 'Titlu secțiune', cmd: 'formatBlock', val: '<h3>' },
      { label: 'H4', title: 'Subtitlu', cmd: 'formatBlock', val: '<h4>' },
      { label: '¶', title: 'Paragraf', cmd: 'formatBlock', val: '<p>' },
      { label: '• Listă', title: 'Listă cu puncte', cmd: 'insertUnorderedList' },
      { label: '1. Listă', title: 'Listă numerotată', cmd: 'insertOrderedList' },
      { label: '❝', title: 'Citat', cmd: 'formatBlock', val: '<blockquote>' },
      { label: '🔗', title: 'Adaugă link', action: 'link' },
      { label: '✕ Format', title: 'Elimină formatarea', cmd: 'removeFormat' }
    ];
    const toolbar = el('div', { class: 'rich-toolbar', role: 'toolbar', 'aria-label': 'Formatare text' });
    TOOLS.forEach((t) => {
      const btn = el('button', { type: 'button', title: t.title, 'aria-label': t.title, style: t.style || {} }, t.label);
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', async () => {
        if (t.action === 'link') {
          const url = await promptDialog({
            title: 'Adaugă link',
            label: 'Adresa linkului',
            placeholder: '/sectii, https://… sau @booking',
            help: 'Pentru linkuri externe se adaugă automat deschiderea într-o filă nouă.',
            confirmLabel: 'Inserează link'
          });
          if (!url) return;
          restoreSel();
          if (!document.execCommand('createLink', false, url)) {
            area.appendChild(el('a', { href: url }, url));
          }
          target[field.key] = area.innerHTML;
          notify(area.innerHTML);
          return;
        }
        exec(t.cmd, t.val);
      });
      toolbar.appendChild(btn);
    });
    const editor = el('div', { class: 'rich-editor' }, toolbar, area);
    if (field.type === 'html' && !field.help) {
      return el('div', null, editor, el('span', { class: 'field-help' }, 'Editor vizual. Acceptă titluri, liste, citate, linkuri și tabele. Pentru linkuri externe se aplică automat rel="noopener noreferrer".'));
    }
    return editor;
  }

  // ---------- media field (image / file) ----------
  function optimizeImageFile(file, { maxDimension = 900, quality = 0.85 } = {}) {
    return new Promise((resolve) => {
      if (!file || !/^image\/(jpeg|png|webp)$/i.test(file.type)) { resolve(file); return; }
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const w0 = img.naturalWidth || 0;
          const h0 = img.naturalHeight || 0;
          if (!w0 || !h0) { URL.revokeObjectURL(url); resolve(file); return; }
          const scale = Math.min(1, maxDimension / Math.max(w0, h0));
          if (scale === 1 && file.size <= 300 * 1024 && /^image\/webp$/i.test(file.type)) {
            URL.revokeObjectURL(url);
            resolve(file);
            return;
          }
          const w = Math.max(1, Math.round(w0 * scale));
          const h = Math.max(1, Math.round(h0 * scale));
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) { URL.revokeObjectURL(url); resolve(file); return; }
          ctx.drawImage(img, 0, 0, w, h);
          const finish = (blob) => {
            URL.revokeObjectURL(url);
            if (!blob || (blob.size >= file.size && scale === 1)) { resolve(file); return; }
            const ext = blob.type === 'image/jpeg' ? '.jpg' : '.webp';
            const name = String(file.name || 'fotografie').replace(/\.[^.]+$/, '') + ext;
            try { resolve(new File([blob], name, { type: blob.type, lastModified: Date.now() })); }
            catch (_) { resolve(file); }
          };
          canvas.toBlob((webp) => {
            if (webp && webp.size > 0) finish(webp);
            else canvas.toBlob((jpg) => finish(jpg), 'image/jpeg', quality);
          }, 'image/webp', quality);
        } catch (_) {
          URL.revokeObjectURL(url);
          resolve(file);
        }
      };
      img.onerror = () => { URL.revokeObjectURL(url); resolve(file); };
      img.src = url;
    });
  }

  function buildMediaField(field, target, notify) {
    const isImage = field.type === 'image';
    const isDoctorPhoto = isImage && field.key === 'photo';
    const shouldOptimize = isImage && field.optimize === true;
    const wrap = el('div', { class: `image-field${isDoctorPhoto ? ' photo-field' : ''}` });
    const preview = el('div', { class: 'img-preview' });
    const input = el('input', { class: 'input', type: 'text', value: target[field.key] ?? '', placeholder: isImage ? '/uploads/media/… sau https://…' : '/uploads/media/… (PDF, DOC, XLS…)' });
    const hint = el('span', { class: 'field-help' });
    let uploadBtn = null;
    let clearBtn = null;
    const updatePreview = () => {
      const val = String(target[field.key] || '').trim();
      if (!val) {
        preview.style.backgroundImage = '';
        preview.textContent = isDoctorPhoto ? 'Fără fotografie' : 'Fără fișier';
        hint.textContent = isDoctorPhoto ? 'Fără fotografie — pe site se afișează automat avatarul cu inițiale.' : '';
      } else if (isImage) {
        preview.style.backgroundImage = `url("${val.replace(/"/g, '%22')}")`;
        preview.style.backgroundSize = 'cover';
        preview.style.backgroundPosition = 'center';
        preview.style.backgroundRepeat = 'no-repeat';
        preview.textContent = '';
        hint.textContent = val;
      } else {
        preview.style.backgroundImage = '';
        const ext = (val.split('.').pop() || '').split('?')[0].toUpperCase().slice(0, 5);
        preview.textContent = ext || 'FIȘIER';
        hint.textContent = val;
      }
      if (uploadBtn) {
        uploadBtn.textContent = isDoctorPhoto
          ? (val ? 'Înlocuiește fotografia' : 'Încarcă fotografie')
          : (isImage ? 'Încarcă imagine' : 'Încarcă fișier');
      }
      if (clearBtn) {
        clearBtn.textContent = isDoctorPhoto ? 'Elimină fotografia' : 'Golește';
        clearBtn.disabled = !val;
      }
    };
    input.addEventListener('input', () => { target[field.key] = input.value; updatePreview(); notify(input.value); });
    const setVal = (val) => {
      target[field.key] = val || '';
      input.value = val || '';
      updatePreview();
      notify(val || '');
    };
    const libBtn = el('button', { class: 'btn outline sm', type: 'button', onClick: async () => {
      const picked = await openMediaPicker({ filter: isImage ? 'image' : 'file' });
      if (picked) setVal(picked);
    } }, isImage ? 'Bibliotecă imagini' : 'Bibliotecă fișiere');
    const uploadInput = el('input', { type: 'file', hidden: true, accept: isImage ? 'image/jpeg,image/png,image/webp,image/gif' : '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt' });
    uploadBtn = el('button', { class: 'btn outline-blue sm', type: 'button', onClick: () => uploadInput.click() }, isImage ? 'Încarcă imagine' : 'Încarcă fișier');
    uploadInput.addEventListener('change', async () => {
      const file = uploadInput.files && uploadInput.files[0];
      uploadInput.value = '';
      if (!file) return;
      const prevText = uploadBtn.textContent;
      uploadBtn.disabled = true;
      uploadBtn.textContent = shouldOptimize ? 'Se optimizează…' : 'Se încarcă…';
      try {
        const fileToUpload = shouldOptimize ? await optimizeImageFile(file) : file;
        uploadBtn.textContent = 'Se încarcă…';
        const media = await uploadMediaFile(fileToUpload);
        setVal(media.url);
        toast(`Fișier încărcat: ${media.originalName}`, 'success');
      } catch (err) {
        toast('Încărcarea a eșuat: ' + err.message, 'error', 6000);
      } finally {
        uploadBtn.disabled = false;
        uploadBtn.textContent = prevText;
        updatePreview();
      }
    });
    clearBtn = el('button', { class: 'btn outline sm', type: 'button', onClick: () => setVal('') }, 'Golește');
    wrap.append(
      preview,
      el('div', { class: 'img-controls' },
        input,
        el('div', { class: 'img-buttons' }, libBtn, uploadBtn, clearBtn, uploadInput),
        hint
      )
    );
    updatePreview();
    return wrap;
  }

  // -------------------------------------------------------------------------
  // Media helpers
  // -------------------------------------------------------------------------
  async function ensureMedia(force = false) {
    if (state.media && !force) return state.media;
    const res = await api('GET', 'admin/media');
    state.media = res.media || [];
    return state.media;
  }

  async function uploadMediaFile(file) {
    const fd = new FormData();
    fd.append('file', file, file.name);
    const res = await api('POST', 'admin/media', fd);
    state.media = null;
    return res.media;
  }

  function mediaCacheBust(m) {
    return m.url + (m.updatedAt ? `?v=${encodeURIComponent(m.updatedAt)}` : '');
  }

  function openMediaPicker({ filter = 'all' } = {}) {
    return new Promise((resolve) => {
      let picked = null;
      let mode = filter;
      let query = '';
      let items = [];
      const grid = el('div', { class: 'picker-grid' });
      const searchInput = el('input', { class: 'input', type: 'search', placeholder: 'Caută fișier după nume…', 'aria-label': 'Caută în biblioteca media' });
      const modeSelect = el('select', { class: 'select', 'aria-label': 'Tip fișier' },
        el('option', { value: 'all' }, 'Toate fișierele'),
        el('option', { value: 'image' }, 'Doar imagini'),
        el('option', { value: 'file' }, 'Doar documente')
      );
      modeSelect.value = filter;
      mode = filter;
      const uploadInput = el('input', { type: 'file', hidden: true });
      uploadInput.addEventListener('change', async () => {
        const file = uploadInput.files && uploadInput.files[0];
        uploadInput.value = '';
        if (!file) return;
        try {
          const media = await uploadMediaFile(file);
          items = await ensureMedia(true);
          renderGrid();
          toast(`Fișier încărcat: ${media.originalName}`, 'success');
        } catch (err) {
          toast('Încărcarea a eșuat: ' + err.message, 'error', 6000);
        }
      });
      const uploadBtn = el('button', { class: 'btn outline-blue sm', type: 'button', onClick: () => uploadInput.click() }, '＋ Încarcă fișier nou');

      function filterItems() {
        const q = query.trim().toLowerCase();
        return items.filter((m) => {
          if (mode === 'image' && !m.isImage) return false;
          if (mode === 'file' && m.isImage) return false;
          if (q && !String(m.originalName || '').toLowerCase().includes(q) && !String(m.id).toLowerCase().includes(q)) return false;
          return true;
        });
      }

      function renderGrid() {
        grid.innerHTML = '';
        const shown = filterItems();
        if (!shown.length) {
          grid.appendChild(el('div', { class: 'adm-empty', style: { gridColumn: '1 / -1' } }, items.length ? 'Niciun fișier nu corespunde filtrului.' : 'Biblioteca media este goală. Încărcați un fișier.'));
          return;
        }
        shown.forEach((m) => {
          const thumb = m.isImage
            ? el('div', { class: 'thumb' }, el('img', { src: mediaCacheBust(m), alt: m.originalName || '', loading: 'lazy' }))
            : el('div', { class: 'thumb' }, '📄');
          grid.appendChild(el('button', { class: 'picker-item', type: 'button', title: m.originalName, onClick: () => { picked = m.url; closeModal(); } },
            thumb,
            el('b', null, m.originalName || m.id),
            el('small', null, `${formatBytes(m.size)}${m.width ? ` • ${m.width}×${m.height}` : ''}`)
          ));
        });
      }

      searchInput.addEventListener('input', () => { query = searchInput.value; renderGrid(); });
      modeSelect.addEventListener('change', () => { mode = modeSelect.value; renderGrid(); });

      const body = [
        el('div', { class: 'picker-toolbar' }, searchInput, modeSelect, uploadBtn, uploadInput),
        grid,
        el('p', { class: 'field-help' }, 'Faceți clic pe un fișier pentru a-l selecta. Fișierele încărcate aici devin imediat disponibile la adresa lor stabilă /uploads/media/…')
      ];
      openModal({
        title: 'Bibliotecă media',
        size: 'wide',
        body,
        footer: [el('button', { class: 'btn outline', type: 'button', onClick: () => closeModal() }, 'Anulează')],
        onClose: () => resolve(picked)
      });
      grid.appendChild(el('div', { class: 'adm-empty', style: { gridColumn: '1 / -1' } }, 'Se încarcă biblioteca media…'));
      ensureMedia(true).then((m) => {
        items = m;
        if (activeModal.current && activeModal.current.bodyEl && activeModal.current.bodyEl.contains(grid)) renderGrid();
      }).catch((err) => {
        grid.innerHTML = '';
        grid.appendChild(el('div', { class: 'adm-alert error', style: { gridColumn: '1 / -1' } }, 'Nu am putut încărca biblioteca media: ' + err.message));
      });
    });
  }

  // -------------------------------------------------------------------------
  // Dashboard
  // -------------------------------------------------------------------------
  async function renderDashboard(view, token) {
    setTopbar('Tablou de bord', `Bun venit, ${state.user.name || state.user.email}`);
    const c = state.content;
    const totalSections = c.pages.reduce((n, p) => n + (p.sections ? p.sections.length : 0), 0);
    const mediaCount = state.media ? state.media.length : (state.stats.media || 0);
    const pendingUsers = state.user.isSuperadmin && state.users ? state.users.filter((u) => ['pending_approval', 'pending_verification', 'invited'].includes(u.status)).length : 0;

    const statCard = (href, ico, value, label) => el('a', { class: 'stat-card', href },
      el('span', { class: 'stat-ico', 'aria-hidden': 'true' }, ico),
      el('span', null, el('b', null, String(value)), el('span', null, label))
    );

    const unpublished = state.draftRev > state.publishedRev;
    const statusCard = el('div', { class: 'adm-card' },
      el('div', { class: 'adm-card-head' }, el('h3', null, 'Starea conținutului'), statusPillInline()),
      el('div', { class: 'adm-grid-3' },
        el('div', null, el('small', { class: 'muted small' }, 'Ciornă curentă'), el('p', { style: { fontWeight: '700', color: 'var(--primary-dark)' } }, `rev. ${state.draftRev}`), el('small', { class: 'muted small' }, `Salvată ${formatDate(state.draftUpdatedAt)}${state.draftUpdatedBy ? ' de ' + state.draftUpdatedBy : ''}`)),
        el('div', null, el('small', { class: 'muted small' }, 'Publicat pe site'), el('p', { style: { fontWeight: '700', color: 'var(--primary-dark)' } }, `rev. ${state.publishedRev}`), el('small', { class: 'muted small' }, `${state.publishedAt ? 'Publicat ' + formatDate(state.publishedAt) : 'Nepublicat încă'}${state.publishedBy ? ' de ' + state.publishedBy : ''}`)),
        el('div', null, el('small', { class: 'muted small' }, 'Modificări în așteptare'), el('p', { style: { fontWeight: '700', color: unpublished ? 'var(--yellow-primary)' : 'var(--green-primary)' } }, unpublished ? 'Ciornă nepublicată' : 'Nimic în așteptare'), el('small', { class: 'muted small' }, unpublished ? 'Previzualizați și publicați când sunteți gata.' : 'Site-ul public este la zi.'))
      ),
      el('div', { class: 'flex mt-16' },
        el('a', { class: 'btn primary sm', href: '#/pages' }, 'Editează paginile'),
        el('a', { class: 'btn outline sm', href: '#/media' }, 'Gestionează fișierele'),
        state.user.canPublish ? el('button', { class: 'btn outline-blue sm', type: 'button', onClick: openPublishModal }, 'Publică modificările') : el('span', { class: 'badge amber' }, 'Rol editor — doar ciornă'),
        el('button', { class: 'btn outline sm', type: 'button', onClick: openPreviewModal }, 'Previzualizează')
      )
    );

    const recent = el('div', { class: 'adm-card' },
      el('div', { class: 'adm-card-head' }, el('h3', null, 'Versiuni recente'), el('a', { class: 'btn outline sm', href: '#/versions' }, 'Vezi tot istoricul →')),
      state.recentVersions.length
        ? el('div', { class: 'adm-table-wrap table-scroll' }, el('table', { class: 'adm-table' },
            el('thead', null, el('tr', null, el('th', null, '#'), el('th', null, 'Tip'), el('th', null, 'Etichetă'), el('th', null, 'Autor'), el('th', null, 'Data'))),
            el('tbody', null, state.recentVersions.map((v) => el('tr', null,
              el('td', null, '#' + v.id),
              el('td', null, kindBadge(v.kind)),
              el('td', null, v.label || '—'),
              el('td', null, v.createdByEmail || v.createdBy || '—'),
              el('td', { class: 'nowrap' }, formatDate(v.createdAt))
            )))
          ))
        : el('div', { class: 'adm-empty' }, 'Nu există versiuni salvate încă.')
    );

    const backupCard = el('div', { class: 'adm-card' },
      el('h3', null, 'Backup și restaurare conținut'),
      el('p', { class: 'muted small mb-8' }, 'Descărcați o copie completă a conținutului (ciornă + publicat) în format JSON sau importați un backup anterior în ciornă. Fișierele media nu sunt incluse în fișierul JSON.'),
      el('div', { class: 'flex' },
        el('a', { class: 'btn outline sm', href: '/api/admin/backup', download: 'srcriuleni-backup.json' }, '⬇ Descarcă backup JSON'),
        (() => {
          const inp = el('input', { type: 'file', accept: 'application/json,.json', hidden: true });
          inp.addEventListener('change', async () => {
            const file = inp.files && inp.files[0];
            inp.value = '';
            if (!file) return;
            try {
              const parsed = JSON.parse(await file.text());
              const ok = await confirmDialog({
                title: 'Importă backup în ciornă?',
                message: 'Conținutul ciornei curente va fi înlocuit cu datele din fișierul de backup. Site-ul public nu va fi modificat până la publicare. Se va crea o versiune în istoric.',
                confirmLabel: 'Importă în ciornă'
              });
              if (!ok) return;
              const res = await api('POST', 'admin/backup/import', parsed);
              state.content = res.draft;
              state.draftRev = res.draftRev;
              state.draftUpdatedAt = res.draftUpdatedAt;
              state.dirty = false;
              state.saveState = 'saved';
              toast(`Backup importat în ciornă (rev. ${res.draftRev}). Verificați previzualizarea înainte de publicare.`, 'success', 6000);
              await renderRoute();
            } catch (err) {
              toast('Importul a eșuat: ' + (err && err.message ? err.message : 'fișier JSON invalid'), 'error', 6000);
            }
          });
          return [el('button', { class: 'btn outline sm', type: 'button', onClick: () => inp.click() }, '⬆ Importă backup'), inp];
        })()
      )
    );

    const content = el('div', null,
      el('div', { class: 'stat-grid' },
        statCard('#/pages', '▤', c.pages.length, 'Pagini'),
        statCard('#/pages', '▥', totalSections, 'Secțiuni de conținut'),
        statCard('#/collections/departments', '✚', c.collections.departments.length, 'Secții medicale'),
        statCard('#/collections/doctors', '◉', c.collections.doctors.length, 'Medici'),
        statCard('#/collections/transparencyDocs', '▤', c.collections.transparencyDocs.length, 'Documente'),
        statCard('#/media', '◫', mediaCount, 'Fișiere media'),
        statCard('#/versions', '◷', state.stats.versions || 0, 'Versiuni în istoric')
      ),
      statusCard,
      el('div', { class: 'adm-grid-2 mt-16' },
        recent,
        el('div', null,
          state.user.isSuperadmin ? el('div', { class: 'adm-card', style: { marginBottom: '16px' } },
            el('div', { class: 'adm-card-head' }, el('h3', null, 'Administratori'), el('a', { class: 'btn outline sm', href: '#/users' }, 'Gestionează conturile →')),
            el('p', { class: 'muted small' }, `Conturi active: ${(state.users || []).filter((u) => u.status === 'active').length} • Cereri/invitații în așteptare: ${pendingUsers}`),
            pendingUsers ? el('p', { class: 'mt-8' }, el('span', { class: 'badge amber' }, `${pendingUsers} în așteptare`)) : null
          ) : null,
          state.user.isSuperadmin ? backupCard : null
        )
      )
    );

    view.innerHTML = '';
    view.appendChild(content);
    // refresh media count silently for accuracy
    ensureMedia().then((m) => {
      if (token !== state.viewToken) return;
      const cards = $$('.stat-card', view);
      if (cards.length >= 6) {
        const b = cards[5].querySelector('b');
        if (b) b.textContent = String(m.length);
      }
    }).catch(() => {});
    loadRecentAuditInto(view);

    if (!state.user.canPublish) {
      const pub = document.getElementById('admPublishBtn');
      if (pub) pub.disabled = true;
    }
  }

  function statusPillInline() {
    const unpublished = state.draftRev > state.publishedRev;
    return el('span', { class: `badge ${unpublished ? 'amber' : 'green'}` }, unpublished ? 'Ciornă nepublicată' : 'Site sincronizat');
  }

  function kindBadge(kind) {
    const map = { draft: ['Ciornă', 'gray'], publish: ['Publicare', 'green'], restore: ['Restaurare', 'amber'] };
    const [label, cls] = map[kind] || [kind || '—', 'gray'];
    return el('span', { class: `badge ${cls}` }, label);
  }

  async function loadRecentAuditInto(view) {
    try {
      const res = await api('GET', 'admin/audit');
      const card = el('div', { class: 'adm-card mt-16' },
        el('div', { class: 'adm-card-head' }, el('h3', null, 'Activitate recentă'), el('a', { class: 'btn outline sm', href: '#/versions' }, 'Vezi tot istoricul →')),
        el('div', { class: 'table-scroll' }, el('table', { class: 'adm-table' },
          el('thead', null, el('tr', null, el('th', null, 'Data'), el('th', null, 'Utilizator'), el('th', null, 'Acțiune'), el('th', null, 'Detalii'))),
          el('tbody', null, (res.entries || []).slice(0, 8).map((a) => el('tr', null,
            el('td', { class: 'nowrap' }, formatDate(a.createdAt)),
            el('td', null, a.userEmail || '—'),
            el('td', null, el('span', { class: 'badge blue' }, a.action)),
            el('td', null, a.details || '—')
          )))
        ))
      );
      if (document.getElementById('admView') && document.getElementById('admView').contains(view.firstChild)) {
        const root = view.firstChild;
        if (root && !root.querySelector('.audit-recent-loaded')) {
          card.classList.add('audit-recent-loaded');
          root.appendChild(card);
        }
      }
    } catch (_) { /* ignore */ }
  }

  // -------------------------------------------------------------------------
  // Pages list
  // -------------------------------------------------------------------------
  function uniqueId(base, existing) {
    let id = slugify(base) || 'item';
    if (!existing.has(id)) return id;
    let n = 2;
    while (existing.has(`${id}-${n}`)) n += 1;
    return `${id}-${n}`;
  }

  function makeSection(type, overrides = {}) {
    const def = state.schema.sections.find((s) => s.type === type);
    if (!def) throw new Error('Tip de secțiune necunoscut: ' + type);
    const base = deepClone(def.defaults || {});
    const out = { id: `sec-${type}-${rand(6)}`, type, visible: true, ...base, anchor: '', ...overrides };
    return out;
  }

  function sectionTitleText(sec) {
    const t = state.schema.sections.find((s) => s.type === sec.type);
    const candidates = [sec.title, sec.heading, sec.eyebrow, sec.lead, sec.subtitle, sec.label];
    const first = candidates.find((v) => typeof v === 'string' && v.trim());
    let text = first ? first.trim() : '';
    if (sec.title && sec.titleEm) text = `${sec.title} ${sec.titleEm}`.trim();
    else if (sec.heading) text = String(sec.heading).trim();
    if (!text) text = t ? t.label : sec.type;
    return text.length > 70 ? text.slice(0, 67) + '…' : text;
  }

  function renderPagesList(view, token) {
    setTopbar('Pagini', 'Structura site-ului, ordinea paginilor și secțiunile fiecărei pagini');
    const pages = state.content.pages;
    const list = el('div', { class: 'adm-list' });

    pages.forEach((p, idx) => {
      const isHome = p.slug === 'home';
      const url = isHome ? '/' : '/' + p.slug;
      list.appendChild(el('div', { class: 'adm-row' },
        el('div', { class: 'row-main', style: { flex: '1 1 260px' } },
          el('b', null, p.title || '(fără titlu)', ' ', isHome ? el('span', { class: 'badge blue' }, 'Pagina de start') : null, ' ', p.visible === false ? el('span', { class: 'badge gray' }, 'Ascunsă') : null),
          el('small', null, `${url} • ${p.sections.length} ${p.sections.length === 1 ? 'secțiune' : 'secțiuni'}${p.seoTitle ? ' • SEO: ' + p.seoTitle : ''}`)
        ),
        el('div', { class: 'row-actions' },
          el('button', { class: 'icon-btn sm', type: 'button', 'aria-label': 'Mută pagina mai sus', title: 'Mută mai sus', disabled: idx === 0 || isHome || idx === 1, onClick: () => { moveItem(pages, idx, -1); state.content.pages = pages; markDirty(); renderRoute(); } }, '↑'),
          el('button', { class: 'icon-btn sm', type: 'button', 'aria-label': 'Mută pagina mai jos', title: 'Mută mai jos', disabled: idx === pages.length - 1 || isHome, onClick: () => { moveItem(pages, idx, 1); state.content.pages = pages; markDirty(); renderRoute(); } }, '↓'),
          el('a', { class: 'btn outline-blue sm', href: '#/pages/' + encodeURIComponent(p.id) }, 'Editează'),
          el('a', { class: 'btn outline sm', href: `/preview/${encodeURIComponent(p.slug)}`, target: '_blank', rel: 'noopener', title: 'Previzualizează ciorna acestei pagini' }, 'Previzualizare ↗'),
          el('button', { class: 'btn outline sm', type: 'button', onClick: () => duplicatePage(p) }, 'Duplică'),
          el('button', { class: 'btn danger-outline sm', type: 'button', disabled: isHome, title: isHome ? 'Pagina de start nu poate fi ștearsă' : 'Șterge pagina', onClick: () => deletePage(p) }, 'Șterge')
        )
      ));
    });

    const content = el('div', null,
      el('div', { class: 'adm-page-head' },
        el('div', null, el('h2', null, 'Pagini'), el('p', null, 'Adăugați, reordonați, ascundeți sau ștergeți pagini. Fiecare pagină este construită din secțiuni editabile. Pagina „Acasă” rămâne întotdeauna prima.')),
        el('div', { class: 'flex' }, el('button', { class: 'btn primary', type: 'button', onClick: openNewPageDialog }, '＋ Pagină nouă'))
      ),
      el('div', { class: 'adm-card' }, list)
    );
    view.innerHTML = '';
    view.appendChild(content);
  }

  function openNewPageDialog() {
    const titleInput = el('input', { class: 'input', type: 'text', placeholder: 'Ex: Cariere', required: true });
    const slugInput = el('input', { class: 'input mono', type: 'text', placeholder: 'cariere' });
    const visibleCb = el('input', { type: 'checkbox', checked: true });
    const templateSel = el('select', { class: 'select' },
      el('option', { value: 'hero' }, 'Standard — antet de pagină (recomandat)'),
      el('option', { value: 'text' }, 'Doar antet + bloc de text formatat'),
      el('option', { value: 'empty' }, 'Pagină goală')
    );
    let slugTouched = false;
    titleInput.addEventListener('input', () => {
      if (!slugTouched) slugInput.value = slugify(titleInput.value);
    });
    slugInput.addEventListener('input', () => { slugTouched = true; });
    const errBox = el('div', { class: 'adm-alert error', role: 'alert', hidden: true });
    const body = [
      errBox,
      el('div', { class: 'field' }, el('label', null, 'Titlu pagină *'), titleInput),
      el('div', { class: 'field' }, el('label', null, 'Adresă (slug)'), slugInput,
        el('span', { class: 'field-help' }, 'Adresa va fi /slug. Doar litere mici, cifre și cratime. Se poate modifica ulterior din editorul paginii.')),
      el('div', { class: 'field' }, el('label', null, 'Șablon inițial'), templateSel),
      el('label', { class: 'field-check' }, visibleCb, el('span', null, 'Vizibilă public pe site'))
    ];
    const createBtn = el('button', { class: 'btn primary', type: 'button' }, 'Creează pagina');
    const doCreate = () => {
      const title = titleInput.value.trim();
      if (!title) { errBox.hidden = false; errBox.textContent = 'Introduceți titlul paginii.'; titleInput.focus(); return; }
      const existingSlugs = new Set(state.content.pages.map((p) => p.slug));
      let slug = slugify(slugInput.value || title) || 'pagina';
      if (state.schema.reservedSlugs.includes(slug)) slug = slug + '-pagina';
      if (existingSlugs.has(slug)) { errBox.hidden = false; errBox.textContent = `Adresa „/${slug}” este deja folosită de altă pagină. Alegeți alt slug.`; slugInput.focus(); return; }
      const existingIds = new Set(state.content.pages.map((p) => p.id));
      const id = uniqueId('page-' + slug, existingIds);
      const sections = [];
      const template = templateSel.value;
      if (template === 'hero' || template === 'text') {
        sections.push(makeSection('pageHero', {
          eyebrow: 'INFORMAȚII',
          title,
          titleEm: '',
          lead: '',
          breadcrumbs: [{ label: 'Acasă', url: '/' }, { label: title, url: '' }]
        }));
      }
      if (template === 'text') {
        sections.push(makeSection('richText', { html: '<p>Completați aici conținutul paginii.</p>', narrow: true }));
      }
      const page = { id, slug, title, seoTitle: '', seoDescription: '', visible: visibleCb.checked, sections };
      state.content.pages.push(page);
      markDirty();
      closeModal();
      location.hash = '#/pages/' + encodeURIComponent(id);
      if (location.hash === '#/pages/' + encodeURIComponent(id)) renderRoute();
    };
    createBtn.addEventListener('click', doCreate);
    titleInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doCreate(); } });
    openModal({
      title: 'Pagină nouă',
      body,
      footer: [el('button', { class: 'btn outline', type: 'button', onClick: () => closeModal() }, 'Anulează'), createBtn]
    });
  }

  async function duplicatePage(p) {
    const existingSlugs = new Set(state.content.pages.map((x) => x.slug));
    const existingIds = new Set(state.content.pages.map((x) => x.id));
    let slug = `${p.slug}-copie`;
    let n = 2;
    while (existingSlugs.has(slug) || state.schema.reservedSlugs.includes(slug)) { slug = `${p.slug}-copie-${n}`; n += 1; }
    const copy = deepClone(p);
    copy.id = uniqueId('page-' + slug, existingIds);
    copy.slug = slug;
    copy.title = `${p.title} (copie)`;
    copy.visible = false;
    (copy.sections || []).forEach((s) => { s.id = `sec-${s.type}-${rand(6)}`; });
    const idx = state.content.pages.indexOf(p);
    state.content.pages.splice(idx + 1, 0, copy);
    markDirty();
    toast(`Pagina a fost duplicată ca „/${slug}” (ascunsă public).`, 'success');
    await renderRoute();
  }

  async function deletePage(p) {
    if (p.slug === 'home') return;
    const ok = await confirmDialog({
      title: 'Șterge pagina?',
      message: [`Pagina „${p.title}” (/${p.slug}) cu toate cele ${p.sections.length} secțiuni ale sale va fi ștearsă din ciornă.`, 'Pagina nu va dispărea de pe site-ul public până când nu publicați modificările. Linkurile din meniuri către această pagină vor trebui actualizate manual.'],
      confirmLabel: 'Șterge pagina',
      danger: true
    });
    if (!ok) return;
    const idx = state.content.pages.indexOf(p);
    if (idx !== -1) state.content.pages.splice(idx, 1);
    markDirty();
    toast(`Pagina „${p.title}” a fost ștearsă din ciornă.`, 'success');
    await renderRoute();
  }

  // -------------------------------------------------------------------------
  // Page editor
  // -------------------------------------------------------------------------
  function renderPageEditor(view, token, pageId) {
    const page = state.content.pages.find((p) => p.id === pageId) || state.content.pages.find((p) => p.slug === pageId);
    if (!page) return renderNotFoundView(view);
    const isHome = page.slug === 'home';
    state.currentPageId = page.id;
    setTopbar(page.title || 'Pagină', `Editare pagină • ${isHome ? '/' : '/' + page.slug}`);

    const titleInput = el('input', { class: 'input', type: 'text', value: page.title || '', maxlength: 160 });
    titleInput.addEventListener('input', () => {
      page.title = titleInput.value;
      setTopbar(page.title || 'Pagină', `Editare pagină • ${isHome ? '/' : '/' + page.slug}`);
      markDirty();
      const heading = view.querySelector('[data-page-heading]');
      if (heading) heading.textContent = page.title || 'Pagină';
    });
    const slugInput = el('input', { class: 'input mono', type: 'text', value: page.slug || '', disabled: isHome });
    if (!isHome) {
      slugInput.addEventListener('input', () => {
        const clean = slugify(slugInput.value);
        page.slug = clean || page.slug;
        markDirty();
      });
      slugInput.addEventListener('blur', () => {
        let slug = slugify(slugInput.value) || 'pagina';
        if (state.schema.reservedSlugs.includes(slug)) slug += '-pagina';
        const duplicate = state.content.pages.some((p2) => p2 !== page && p2.slug === slug);
        if (duplicate) {
          toast(`Adresa „/${slug}” este deja folosită. Alegeți altă adresă.`, 'warn');
        } else {
          page.slug = slug;
        }
        slugInput.value = page.slug;
        setTopbar(page.title || 'Pagină', `Editare pagină • /${page.slug}`);
        markDirty();
      });
    }
    const seoTitle = el('input', { class: 'input', type: 'text', value: page.seoTitle || '', maxlength: 200, placeholder: 'Opțional. Implicit: titlul paginii — denumirea spitalului' });
    seoTitle.addEventListener('input', () => { page.seoTitle = seoTitle.value; markDirty(); });
    const seoDesc = el('textarea', { class: 'textarea', rows: 2, maxlength: 400, placeholder: 'Opțional. Descrierea afișată în rezultatele motoarelor de căutare.' });
    seoDesc.value = page.seoDescription || '';
    seoDesc.addEventListener('input', () => { page.seoDescription = seoDesc.value; markDirty(); });
    const visibleCb = el('input', { type: 'checkbox', checked: page.visible !== false, disabled: isHome });
    visibleCb.addEventListener('change', () => { page.visible = visibleCb.checked; markDirty(); });
    const previewLink = el('a', { class: 'btn outline sm', href: `/preview/${encodeURIComponent(page.slug)}`, target: '_blank', rel: 'noopener' }, 'Previzualizează pagina ↗');

    const metaCard = el('div', { class: 'adm-card' },
      el('div', { class: 'adm-card-head' },
        el('div', null, el('a', { class: 'small', href: '#/pages', style: { textDecoration: 'none' } }, '← Toate paginile'), el('h3', { 'data-page-heading': '1', style: { marginTop: '4px', fontSize: '1.15rem' } }, page.title || 'Pagină')),
        el('div', { class: 'flex' }, previewLink)
      ),
      el('div', { class: 'page-meta-grid' },
        el('div', { class: 'field' }, el('label', null, 'Titlu pagină (H1 în meniu / browser) *'), titleInput),
        el('div', { class: 'field' }, el('label', null, 'Adresă (slug)', isHome ? el('span', { class: 'badge blue' }, 'Pagină de start') : null), slugInput,
          !isHome ? el('span', { class: 'field-help' }, `Adresa publică: /${page.slug}`) : null),
        el('div', { class: 'field', style: { justifyContent: 'flex-end' } },
          el('label', { class: 'field-check' }, visibleCb, el('span', null, isHome ? 'Mereu vizibilă public' : 'Vizibilă public pe site'))),
        el('div', { class: 'field span-all' }, el('label', null, 'Titlu SEO (opțional)'), seoTitle),
        el('div', { class: 'field span-all' }, el('label', null, 'Descriere SEO (opțional)'), seoDesc)
      )
    );

    const addBtn = el('button', { class: 'btn primary', type: 'button', onClick: () => openSectionPalette(page) }, '＋ Adaugă secțiune');
    const secList = el('div', { id: 'sectionList' });
    if (!page.sections.length) {
      secList.appendChild(el('div', { class: 'adm-empty' }, el('b', null, 'Pagina nu are încă secțiuni'), 'Adăugați prima secțiune din biblioteca de mai jos.'));
    }
    page.sections.forEach((sec, idx) => {
      secList.appendChild(buildSectionCard(page, sec, idx));
    });

    const sectionsCard = el('div', { class: 'adm-card' },
      el('div', { class: 'adm-card-head' },
        el('div', null, el('h3', null, `Secțiuni (${page.sections.length})`), el('span', { class: 'small muted' }, 'Trageți secțiunile de mâner pentru a le reordona, sau folosiți săgețile.')),
        el('div', { class: 'flex' }, addBtn)
      ),
      secList
    );

    const content = el('div', null, metaCard, sectionsCard);
    view.innerHTML = '';
    view.appendChild(content);
  }

  function buildSectionCard(page, sec, idx) {
    const def = state.schema.sections.find((s) => s.type === sec.type) || { label: sec.type, icon: '▫', fields: [] };
    const open = state.openSections.has(sec.id);
    const card = el('div', { class: `adm-section-item${open ? ' open' : ''}${sec.visible === false ? ' hidden-sec' : ''}`, dataset: { secId: sec.id } });

    const handle = el('button', { class: 'drag-handle', type: 'button', title: 'Trageți pentru a reordona secțiunea', 'aria-label': 'Trageți pentru a reordona secțiunea', draggable: 'true' }, '⠿');
    handle.addEventListener('dragstart', (e) => {
      e.stopPropagation();
      e.dataTransfer.effectAllowed = 'move';
      try { e.dataTransfer.setData('text/plain', sec.id); } catch (_) { /* ignore */ }
      card.classList.add('dragging');
      dragState.id = sec.id;
    });
    handle.addEventListener('dragend', () => {
      card.classList.remove('dragging');
      $$('.adm-section-item.drag-over', document).forEach((x) => x.classList.remove('drag-over'));
      dragState.id = null;
    });

    const titleEl = el('span', { class: 'sec-title' }, el('b', null, sectionTitleText(sec)), el('small', null, `${def.label}${sec.anchor ? ' • #' + sec.anchor : ''}`));

    const toggleOpen = () => {
      if (state.openSections.has(sec.id)) state.openSections.delete(sec.id);
      else state.openSections.add(sec.id);
      card.classList.toggle('open', state.openSections.has(sec.id));
      if (!card.querySelector('.adm-section-body')) {
        card.appendChild(buildSectionBody());
      }
      chevronBtn.textContent = state.openSections.has(sec.id) ? '▾' : '▸';
      chevronBtn.setAttribute('aria-expanded', state.openSections.has(sec.id) ? 'true' : 'false');
    };

    const chevronBtn = el('button', { class: 'icon-btn sm', type: 'button', 'aria-label': 'Extinde / pliază secțiunea', 'aria-expanded': open ? 'true' : 'false', title: 'Extinde / pliază', onClick: (e) => { e.stopPropagation(); toggleOpen(); } }, open ? '▾' : '▸');

    const upBtn = el('button', { class: 'icon-btn sm', type: 'button', 'aria-label': 'Mută secțiunea mai sus', title: 'Mută mai sus', disabled: idx === 0, onClick: (e) => { e.stopPropagation(); if (moveItem(page.sections, idx, -1)) { markDirty(); renderRoute(); } } }, '↑');
    const downBtn = el('button', { class: 'icon-btn sm', type: 'button', 'aria-label': 'Mută secțiunea mai jos', title: 'Mută mai jos', disabled: idx === page.sections.length - 1, onClick: (e) => { e.stopPropagation(); if (moveItem(page.sections, idx, 1)) { markDirty(); renderRoute(); } } }, '↓');

    const visBtn = el('button', { class: 'icon-btn sm', type: 'button', title: sec.visible === false ? 'Secțiune ascunsă — faceți vizibilă' : 'Secțiune vizibilă — ascundeți', 'aria-label': sec.visible === false ? 'Afișează secțiunea' : 'Ascunde secțiunea', 'aria-pressed': sec.visible === false ? 'false' : 'true', onClick: (e) => {
      e.stopPropagation();
      sec.visible = sec.visible === false;
      markDirty();
      card.classList.toggle('hidden-sec', sec.visible === false);
      visBtn.textContent = sec.visible === false ? '◌' : '◉';
      toast(sec.visible === false ? 'Secțiunea va fi ascunsă pe site după salvare/publicare.' : 'Secțiunea este vizibilă.', 'info', 2400);
    } }, sec.visible === false ? '◌' : '◉');

    const dupBtn = el('button', { class: 'icon-btn sm', type: 'button', 'aria-label': 'Duplică secțiunea', title: 'Duplică secțiunea', onClick: (e) => {
      e.stopPropagation();
      const copy = deepClone(sec);
      copy.id = `sec-${sec.type}-${rand(6)}`;
      copy.anchor = '';
      page.sections.splice(idx + 1, 0, copy);
      state.openSections.add(copy.id);
      markDirty();
      renderRoute();
    } }, '⧉');

    const delBtn = el('button', { class: 'icon-btn sm danger', type: 'button', 'aria-label': 'Șterge secțiunea', title: 'Șterge secțiunea', onClick: async (e) => {
      e.stopPropagation();
      const ok = await confirmDialog({
        title: 'Șterge secțiunea?',
        message: [`Secțiunea „${def.label}” — ${sectionTitleText(sec)} — va fi eliminată din pagina „${page.title}”.`, 'Puteți anula modificarea cu „Anulează” înainte de salvare sau publicare.'],
        confirmLabel: 'Șterge secțiunea',
        danger: true
      });
      if (!ok) return;
      const i = page.sections.indexOf(sec);
      if (i !== -1) page.sections.splice(i, 1);
      state.openSections.delete(sec.id);
      markDirty();
      renderRoute();
    } }, '🗑');

    const head = el('div', { class: 'adm-section-head', onClick: (e) => { if (e.target.closest('button')) return; toggleOpen(); } },
      handle,
      el('span', { class: 'sec-ico', 'aria-hidden': 'true' }, def.icon || '▫'),
      titleEl,
      el('div', { class: 'row-actions', style: { flexWrap: 'nowrap' } },
        el('button', { class: 'icon-btn sm', type: 'button', 'aria-label': 'Mută secțiunea mai sus', title: 'Mută mai sus', disabled: idx === 0, onClick: (e) => { e.stopPropagation(); if (moveItem(page.sections, idx, -1)) { markDirty(); renderRoute(); } } }, '↑'),
        el('button', { class: 'icon-btn sm', type: 'button', 'aria-label': 'Mută secțiunea mai jos', title: 'Mută mai jos', disabled: idx === page.sections.length - 1, onClick: (e) => { e.stopPropagation(); if (moveItem(page.sections, idx, 1)) { markDirty(); renderRoute(); } } }, '↓'),
        visBtn, dupBtn, delBtn, chevronBtn
      )
    );

    function buildSectionBody() {
      const body = el('div', { class: 'adm-section-body' });
      const fields = def.fields || [];
      const grid = buildFieldsForm(fields, sec, {
        onValue: (field, value) => {
          const b = titleEl.querySelector('b');
          if (b) b.textContent = sectionTitleText(sec);
          const small = titleEl.querySelector('small');
          if (small) small.textContent = `${def.label}${sec.anchor ? ' • #' + sec.anchor : ''}`;
          if (typeof value === 'string') updateHeadSmall?.();
        }
      });
      body.appendChild(grid);
      return body;
    }
    function updateHeadSmall() { /* no-op hook for value updates */ }

    card.append(head);
    if (open) card.appendChild(buildSectionBody());

    // Drag & drop target
    card.addEventListener('dragover', (e) => {
      if (!dragState.id || dragState.id === sec.id) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      card.classList.add('drag-over');
    });
    card.addEventListener('dragleave', () => card.classList.remove('drag-over'));
    card.addEventListener('drop', (e) => {
      e.preventDefault();
      card.classList.remove('drag-over');
      const fromId = dragState.id;
      dragState.id = null;
      if (!fromId || fromId === sec.id) return;
      const fromIdx = page.sections.findIndex((s) => s.id === fromId);
      const toIdx = page.sections.findIndex((s) => s.id === sec.id);
      if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;
      const [moved] = page.sections.splice(fromIdx, 1);
      page.sections.splice(toIdx, 0, moved);
      markDirty();
      renderRoute();
    });

    return card;
  }

  const dragState = { id: null };

  function openSectionPalette(page) {
    const byCategory = {};
    state.schema.sections.forEach((s) => {
      const cat = s.category || 'Altele';
      if (!byCategory[cat]) byCategory[cat] = [];
      byCategory[cat].push(s);
    });
    const body = el('div', null);
    Object.entries(byCategory).forEach(([cat, items]) => {
      const grid = el('div', { class: 'section-palette' });
      items.forEach((s) => {
        grid.appendChild(el('button', { class: 'palette-item', type: 'button', onClick: () => {
          const sec = makeSection(s.type, {});
          page.sections.push(sec);
          state.openSections.add(sec.id);
          markDirty();
          closeModal();
          renderRoute().then(() => {
            const node = document.querySelector(`[data-sec-id="${cssEscape(sec.id)}"]`);
            if (node) node.scrollIntoView({ behavior: 'smooth', block: 'center' });
          });
        } },
          el('span', { class: 'p-ico', 'aria-hidden': 'true' }, s.icon || '▫'),
          el('span', null, el('b', null, s.label), el('small', null, s.description || ''))
        ));
      });
      body.appendChild(el('div', { class: 'palette-group' }, el('h4', null, cat), grid));
    });
    openModal({
      title: 'Adaugă o secțiune',
      size: 'xwide',
      body: [el('p', { class: 'field-help' }, 'Alegeți tipul de secțiune. Aceasta va fi adăugată la finalul paginii și deschisă pentru editare.'), body],
      footer: [el('button', { class: 'btn outline', type: 'button', onClick: () => closeModal() }, 'Anulează')]
    });
  }

  function cssEscape(str) {
    if (window.CSS && CSS.escape) return CSS.escape(str);
    return String(str).replace(/["\\]/g, '\\$&');
  }

  // -------------------------------------------------------------------------
  // Collections
  // -------------------------------------------------------------------------
  function collectionItemLabel(key, item) {
    if (key === 'departments') return item.name || item.id;
    if (key === 'doctors') return item.name || item.id;
    if (key === 'transparencyDocs') return item.title || item.id;
    return item.name || item.title || item.id;
  }

  function collectionItemSub(key, item) {
    if (key === 'departments') return `#${item.id} • ${item.badge || 'secție'}${item.number ? ' • ' + item.number : ''}`;
    if (key === 'doctors') return `${item.role || 'medic'}${item.category ? ' • ' + item.category : ''}`;
    if (key === 'transparencyDocs') return `${item.badge || item.category || ''}${item.date ? ' • ' + item.date : ''}`;
    return item.id;
  }

  function renderCollectionView(view, token, key) {
    const def = state.schema.collections[key];
    const items = state.content.collections[key];
    setTopbar(def.label, def.description || '');
    if (!state.collectionSelected[key] || !items.some((it) => it.id === state.collectionSelected[key])) {
      state.collectionSelected[key] = items[0] ? items[0].id : null;
    }
    const selected = items.find((it) => it.id === state.collectionSelected[key]) || null;

    const listRows = items.map((item, idx) => {
      const active = selected && selected.id === item.id;
      return el('div', {
        class: 'adm-row',
        style: active ? { borderColor: 'var(--primary-light)', background: 'var(--primary-soft)' } : {},
        onClick: (e) => { if (e.target.closest('button')) return; state.collectionSelected[key] = item.id; renderRoute(); },
        role: 'button', tabindex: '0',
        onKeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); state.collectionSelected[key] = item.id; renderRoute(); } }
      },
        el('div', { class: 'row-main' },
          el('b', null, collectionItemLabel(key, item), ' ', item.visible === false ? el('span', { class: 'badge gray' }, 'Ascuns') : null),
          el('small', null, collectionItemSub(key, item))
        ),
        el('div', { class: 'row-actions' },
          el('button', { class: 'icon-btn sm', type: 'button', title: 'Mută mai sus', 'aria-label': 'Mută mai sus', disabled: idx === 0, onClick: (e) => { e.stopPropagation(); if (moveItem(items, idx, -1)) { markDirty(); renderRoute(); } } }, '↑'),
          el('button', { class: 'icon-btn sm', type: 'button', title: 'Mută mai jos', 'aria-label': 'Mută mai jos', disabled: idx === items.length - 1, onClick: (e) => { e.stopPropagation(); if (moveItem(items, idx, 1)) { markDirty(); renderRoute(); } } }, '↓'),
          el('button', { class: 'icon-btn sm', type: 'button', title: item.visible === false ? 'Afișează' : 'Ascunde', 'aria-label': item.visible === false ? 'Afișează elementul' : 'Ascunde elementul', onClick: (e) => { e.stopPropagation(); item.visible = item.visible === false; markDirty(); renderRoute(); } }, item.visible === false ? '◌' : '◉'),
          el('button', { class: 'icon-btn sm danger', type: 'button', title: 'Șterge', 'aria-label': 'Șterge elementul', onClick: (e) => { e.stopPropagation(); deleteCollectionItem(key, item); } }, '🗑')
        )
      );
    });

    const listCard = el('div', { class: 'adm-card' },
      el('div', { class: 'adm-card-head' },
        el('div', null, el('h3', null, `${def.label} (${items.length})`), el('span', { class: 'small muted' }, 'Ordinea din listă este ordinea afișată pe site.')),
        el('div', { class: 'flex' },
          el('button', { class: 'btn primary sm', type: 'button', onClick: () => addCollectionItem(key) }, '＋ Adaugă ' + (def.singular || 'element').toLowerCase()),
          selected ? el('button', { class: 'btn outline sm', type: 'button', onClick: () => duplicateCollectionItem(key, selected) }, 'Duplică') : null
        )
      ),
      items.length ? el('div', { class: 'adm-list' }, listRows) : el('div', { class: 'adm-empty' }, el('b', null, 'Niciun element încă'), `Adăugați primul element din butonul „Adaugă ${(def.singular || 'element').toLowerCase()}”.`)
    );

    let editorCard;
    if (selected) {
      const editorBody = el('div');
      const fieldsGrid = buildFieldsForm(def.fields, selected, {
        onValue: () => {
          // keep list labels in sync without re-render
          const activeRow = listCard.querySelector('.adm-row[style*="primary-soft"] .row-main b');
          if (activeRow) {
            const badge = selected.visible === false ? el('span', { class: 'badge gray' }, 'Ascuns') : null;
            activeRow.textContent = collectionItemLabel(key, selected) + (selected.visible === false ? ' Ascuns' : '');
          }
          const heading = editorCard.querySelector('[data-item-heading]');
          if (heading) heading.textContent = collectionItemLabel(key, selected);
        }
      });
      const visibleCb = el('input', { type: 'checkbox', checked: selected.visible !== false });
      visibleCb.addEventListener('change', () => { selected.visible = visibleCb.checked; markDirty(); renderRoute(); });
      editorBody.append(
        fieldsGrid,
        el('div', { class: 'mt-16' }, el('label', { class: 'field-check' }, visibleCb, el('span', null, 'Vizibil public pe site')))
      );
      const dupBtn = el('button', { class: 'btn outline sm', type: 'button', onClick: () => duplicateCollectionItem(key, selected) }, 'Duplică');
      const delBtn = el('button', { class: 'btn danger-outline sm', type: 'button', onClick: () => deleteCollectionItem(key, selected) }, 'Șterge');
      editorCard = el('div', { class: 'adm-card' },
        el('div', { class: 'adm-card-head' },
          el('div', null, el('small', { class: 'muted small' }, 'Element selectat'), el('h3', { 'data-item-heading': '1', style: { fontSize: '1.08rem' } }, collectionItemLabel(key, selected))),
          el('div', { class: 'flex' }, dupBtn, delBtn)
        ),
        editorBody
      );
    } else {
      editorCard = el('div', { class: 'adm-card' }, el('div', { class: 'adm-empty' }, 'Selectați un element din listă pentru a-l edita.'));
    }

    const layout = el('div', { style: { display: 'grid', gridTemplateColumns: 'minmax(0, 0.9fr) minmax(0, 1.1fr)', gap: '16px', alignItems: 'start' } },
      listCard, editorCard);
    const style = el('style', null, '@media (max-width: 1050px){ .adm-collection-layout{ grid-template-columns: 1fr !important; } }');
    layout.classList.add('adm-collection-layout');
    const content = el('div', null,
      el('div', { class: 'adm-page-head' },
        el('div', null, el('h2', null, def.label), el('p', null, def.description || '')),
        el('div', { class: 'flex' }, el('button', { class: 'btn primary', type: 'button', onClick: () => addCollectionItem(key) }, '＋ Adaugă ' + (def.singular || 'element').toLowerCase()))
      ),
      layout
    );
    view.innerHTML = '';
    view.appendChild(content);
  }

  function collectionBaseId(key, item, def) {
    if (key === 'departments') return slugify(item.id || item.name || def.singular);
    if (key === 'doctors') return slugify(item.id || item.name || def.singular);
    if (key === 'transparencyDocs') return slugify(item.id || item.title || def.singular);
    return slugify(item.id || def.singular);
  }

  function addCollectionItem(key) {
    const def = state.schema.collections[key];
    const items = state.content.collections[key];
    const existing = new Set(items.map((it) => it.id));
    const fresh = deepClone(def.defaults || {});
    Object.keys(fresh).forEach((k) => { if (Array.isArray(fresh[k])) fresh[k] = []; });
    if (key === 'departments') {
      fresh.number = String(items.length + 1).padStart(2, '0');
      fresh.name = 'Secție nouă';
      fresh.shortName = 'Secție nouă';
    } else if (key === 'doctors') {
      fresh.name = 'Nume Prenume';
      fresh.role = 'Medic';
    } else if (key === 'transparencyDocs') {
      fresh.title = 'Document nou';
    }
    fresh.id = uniqueId(collectionBaseId(key, fresh, def) || key, existing);
    fresh.visible = true;
    items.push(fresh);
    state.collectionSelected[key] = fresh.id;
    markDirty();
    renderRoute();
    toast(`${def.singular || 'Element'} adăugat(ă). Completați câmpurile și apăsați „Salvează”.`, 'success', 3200);
  }

  async function duplicateCollectionItem(key, item) {
    const def = state.schema.collections[key];
    const items = state.content.collections[key];
    const existing = new Set(items.map((it) => it.id));
    const copy = deepClone(item);
    copy.id = uniqueId((item.id || key) + '-copie', existing);
    copy.visible = false;
    if (key === 'departments') copy.name = `${item.name} (copie)`;
    else if (key === 'doctors') copy.name = `${item.name} (copie)`;
    else if (key === 'transparencyDocs') copy.title = `${item.title} (copie)`;
    const idx = items.indexOf(item);
    items.splice(idx + 1, 0, copy);
    state.collectionSelected[key] = copy.id;
    markDirty();
    await renderRoute();
    toast(`Element duplicat (${def.singular || 'element'} ascuns public).`, 'success', 3200);
  }

  async function deleteCollectionItem(key, item) {
    const def = state.schema.collections[key];
    const items = state.content.collections[key];
    const ok = await confirmDialog({
      title: `Șterge ${(def.singular || 'elementul').toLowerCase()}?`,
      message: [`„${collectionItemLabel(key, item)}” va fi șters din ciornă.`, 'Elementul rămâne vizibil pe site-ul public până la publicarea modificărilor.'],
      confirmLabel: `Șterge ${(def.singular || 'elementul').toLowerCase()}`,
      danger: true
    });
    if (!ok) return;
    const idx = items.indexOf(item);
    if (idx !== -1) items.splice(idx, 1);
    if (state.collectionSelected[key] === item.id) state.collectionSelected[key] = items[Math.min(idx, items.length - 1)] ? items[Math.min(idx, items.length - 1)].id : null;
    markDirty();
    await renderRoute();
    toast('Element șters din ciornă.', 'success');
  }

  // -------------------------------------------------------------------------
  // Menus
  // -------------------------------------------------------------------------
  function tokenHelp() {
    return el('div', { class: 'token-help' },
      el('strong', null, 'Linkuri speciale (tokenuri) și variabile disponibile: '),
      el('span', null,
        el('code', null, '@booking'), ' — portalul de programări; ',
        el('code', null, '@emergency'), ' — pagina de contact/urgențe; ',
        el('code', null, '@email'), ' — email oficial; ',
        el('code', null, '@address'), ' — pagina de contact și adresă; ',
        el('code', null, '@phoneAdmin'), ', ', el('code', null, '@phoneInternare'), ', ', el('code', null, '@phoneUrgenta'), ' — linkuri telefonice. '
      ),
      el('br'),
      el('span', null, 'În texte și etichete puteți folosi ', el('code', null, '{phoneAdmin}'), ', ', el('code', null, '{phoneUrgenta}'), ', ', el('code', null, '{email}'), ', ', el('code', null, '{address}'), ', ', el('code', null, '{emergencyBadge}'), ' — valorile din „Setări site”.')
    );
  }

  function urlDatalist(id) {
    const tokens = ['@booking', '@emergency', '@email', '@address', '@phoneAdmin', '@phoneInternare', '@phoneUrgenta'];
    const pages = state.content.pages.filter((p) => p.visible !== false).map((p) => (p.slug === 'home' ? '/' : '/' + p.slug));
    return el('datalist', { id }, [...tokens, ...pages].map((v) => el('option', { value: v })));
  }

  function moveButtons(arr, idx, rerender) {
    return [
      el('button', { class: 'icon-btn sm', type: 'button', title: 'Mută mai sus', 'aria-label': 'Mută mai sus', disabled: idx === 0, onClick: () => { if (moveItem(arr, idx, -1)) { markDirty(); rerender(); } } }, '↑'),
      el('button', { class: 'icon-btn sm', type: 'button', title: 'Mută mai jos', 'aria-label': 'Mută mai jos', disabled: idx === arr.length - 1, onClick: () => { if (moveItem(arr, idx, 1)) { markDirty(); rerender(); } } }, '↓')
    ];
  }

  function ensureNavId(prefix) {
    return `${prefix}-${rand(6)}`;
  }

  function renderMenusView(view, token) {
    setTopbar('Meniuri și navigare', 'Linkurile din bara de sus, meniul principal (cu submeniuri) și coloanele din subsol');
    const nav = state.content.navigation;
    const tabs = [
      ['topbar', 'Bară superioară'],
      ['main', 'Meniu principal'],
      ['footer', 'Subsol (coloane)']
    ];
    const tabsEl = el('div', { class: 'adm-tabs', role: 'tablist' },
      tabs.map(([key, label]) => el('button', {
        type: 'button', role: 'tab', class: state.menuTab === key ? 'active' : '', 'aria-selected': state.menuTab === key ? 'true' : 'false',
        onClick: () => { state.menuTab = key; renderRoute(); }
      }, label))
    );

    const bodyWrap = el('div', { class: 'adm-card' });
    const rerender = () => renderRoute();

    const navItemRow = (arr, item, idx, opts = {}) => {
      const labelInput = el('input', { class: 'input', type: 'text', value: item.label || '', placeholder: opts.labelPlaceholder || 'Etichetă', 'aria-label': 'Etichetă link', list: 'navUrlList' });
      labelInput.addEventListener('input', () => { item.label = labelInput.value; markDirty(); });
      const urlInput = el('input', { class: 'input url', type: 'text', value: item.url || '', placeholder: opts.urlPlaceholder || '/pagina sau @booking', 'aria-label': 'URL link', list: 'navUrlList' });
      urlInput.addEventListener('input', () => { item.url = urlInput.value; markDirty(); });
      const visCb = el('input', { type: 'checkbox', checked: item.visible !== false });
      visCb.addEventListener('change', () => { item.visible = visCb.checked; markDirty(); });
      const row = el('div', { class: 'nav-item-grid' },
        el('span', { class: 'drag-handle', 'aria-hidden': 'true', style: { cursor: 'default' } }, '•'),
        labelInput, urlInput,
        el('label', { class: 'chk' }, visCb, 'Vizibil'),
        opts.booking && item.bookingStyle !== undefined || (opts.booking && item.url === '@booking')
          ? (() => {
              const bCb = el('input', { type: 'checkbox', checked: Boolean(item.bookingStyle) });
              bCb.addEventListener('change', () => { item.bookingStyle = bCb.checked; markDirty(); });
              return el('label', { class: 'chk' }, bCb, 'Buton programare');
            })()
          : null,
        el('div', { class: 'flex', style: { gap: '4px' } },
          ...moveButtons(arr, idx, rerender),
          el('button', { class: 'icon-btn sm danger', type: 'button', title: 'Șterge linkul', 'aria-label': 'Șterge linkul', onClick: async () => {
            const ok = await confirmDialog({ title: 'Șterge linkul?', message: `Linkul „${item.label || item.url || 'fără titlu'}” va fi eliminat din meniu.`, confirmLabel: 'Șterge linkul', danger: true });
            if (!ok) return;
            arr.splice(idx, 1);
            markDirty();
            rerender();
          } }, '🗑')
        )
      );
      return row;
    };

    if (state.menuTab === 'topbar') {
      const arr = nav.topbar;
      const block = el('div', { class: 'menu-block' },
        el('h4', null, 'Bară superioară (topbar)'),
        el('p', null, 'Linkurile utilitare din partea dreaptă-sus a site-ului (ex. Transparență, Contacte, Programare online). Bifa „Buton programare” afișează linkul ca buton evidențiat.'),
        arr.length ? arr.map((item, i) => el('div', { class: 'nav-item-card' }, navItemRow(arr, item, i, { booking: true }))) : el('div', { class: 'adm-empty' }, 'Nu există linkuri în bara superioară.'),
        el('button', { class: 'btn outline-blue sm mt-8', type: 'button', onClick: () => { arr.push({ id: ensureNavId('top'), label: 'Link nou', url: '/', visible: true }); markDirty(); rerender(); } }, '＋ Adaugă link în bara superioară')
      );
      bodyWrap.appendChild(block);
    } else if (state.menuTab === 'main') {
      const arr = nav.main;
      const block = el('div', { class: 'menu-block' },
        el('h4', null, 'Meniu principal'),
        el('p', null, 'Elementele din meniul de navigare. Completați „URL” pentru un link direct sau lăsați gol pentru un grup care deschide submeniul. Submeniurile apar ca listă derulantă pe desktop și acordeon pe mobil.'),
        arr.map((item, i) => {
          const card = el('div', { class: 'nav-item-card' });
          card.appendChild(navItemRow(arr, item, i, { urlPlaceholder: '/sau gol pentru grup' }));
          const children = Array.isArray(item.children) ? item.children : (item.children = []);
          const kidsWrap = el('div', { class: 'nav-children' });
          children.forEach((child, ci) => {
            kidsWrap.appendChild(navItemRow(children, child, ci, { labelPlaceholder: 'Etichetă submeniu' }));
          });
          kidsWrap.appendChild(el('div', null, el('button', { class: 'btn outline sm', type: 'button', onClick: () => {
            children.push({ id: ensureNavId('sub'), label: 'Submeniu nou', url: '/', visible: true });
            markDirty();
            rerender();
          } }, '＋ Adaugă submeniu')));
          if (children.length) card.appendChild(kidsWrap);
          return card;
        }),
        el('button', { class: 'btn outline-blue sm mt-8', type: 'button', onClick: () => { arr.push({ id: ensureNavId('nav'), label: 'Meniu nou', url: '', visible: true, children: [] }); markDirty(); rerender(); } }, '＋ Adaugă element în meniul principal')
      );
      bodyWrap.appendChild(block);
    } else {
      const cols = nav.footer.columns;
      const block = el('div', { class: 'menu-block' },
        el('h4', null, 'Coloane subsol'),
        el('p', null, 'Fiecare coloană are un titlu și o listă de linkuri. Pentru datele de contact folosiți tokenurile @phoneAdmin, @email, @address etc. în câmpul URL al unui link.'),
        cols.map((col, ci) => {
          const card = el('div', { class: 'nav-item-card' });
          const titleInput = el('input', { class: 'input', type: 'text', value: col.title || '', placeholder: 'Titlu coloană (ex. Contact și Urgențe)', 'aria-label': 'Titlu coloană' });
          titleInput.addEventListener('input', () => { col.title = titleInput.value; markDirty(); });
          card.appendChild(el('div', { class: 'nav-item-grid' },
            titleInput,
            el('div', { class: 'flex', style: { gap: '4px' } },
              ...moveButtons(cols, ci, rerender),
              el('button', { class: 'icon-btn sm danger', type: 'button', title: 'Șterge coloana', 'aria-label': 'Șterge coloana', onClick: async () => {
                const ok = await confirmDialog({ title: 'Șterge coloana?', message: `Coloana „${col.title || 'fără titlu'}” cu toate linkurile ei va fi eliminată din subsol.`, confirmLabel: 'Șterge coloana', danger: true });
                if (!ok) return;
                cols.splice(ci, 1);
                markDirty();
                rerender();
              } }, '🗑')
            )
          ));
          const links = Array.isArray(col.links) ? col.links : (col.links = []);
          const linksWrap = el('div', { class: 'nav-children' });
          links.forEach((link, li) => linksWrap.appendChild(navItemRow(links, link, li, { labelPlaceholder: 'Etichetă link', urlPlaceholder: '/pagina sau @phoneAdmin' })));
          linksWrap.appendChild(el('div', null, el('button', { class: 'btn outline sm', type: 'button', onClick: () => {
            links.push({ id: ensureNavId('flink'), label: 'Link nou', url: '/', visible: true });
            markDirty();
            rerender();
          } }, '＋ Adaugă link în coloană')));
          card.appendChild(linksWrap);
          return card;
        }),
        el('button', { class: 'btn outline-blue sm mt-8', type: 'button', onClick: () => { cols.push({ id: ensureNavId('fcol'), title: 'Coloană nouă', links: [] }); markDirty(); rerender(); } }, '＋ Adaugă coloană în subsol')
      );
      bodyWrap.appendChild(block);
    }

    const content = el('div', null,
      el('div', { class: 'adm-page-head' },
        el('div', null, el('h2', null, 'Meniuri și navigare'), el('p', null, 'Modificați structura meniurilor fără cod. Schimbările apar pe site după salvare și publicare.'))
      ),
      tabsEl,
      bodyWrap,
      el('div', { class: 'adm-card' }, el('h3', null, 'Tokenuri și variabile acceptate'), tokenHelp()),
      urlDatalist('navUrlList')
    );
    view.innerHTML = '';
    view.appendChild(content);
  }

  // -------------------------------------------------------------------------
  // Settings
  // -------------------------------------------------------------------------
  function renderSettingsView(view, token) {
    setTopbar('Setări site', 'Datele instituției, contactele, programările și textele generale folosite pe tot site-ul');
    const settings = state.content.settings;
    const grid = buildFieldsForm(state.schema.settingsFields, settings, {});
    const card = el('div', { class: 'adm-card' },
      el('div', { class: 'adm-card-head' }, el('h3', null, 'Date instituție și contact'), el('span', { class: 'small muted' }, 'Se salvează în ciornă și se aplică pe site la publicare')),
      grid
    );
    const content = el('div', null,
      el('div', { class: 'adm-page-head' }, el('div', null, el('h2', null, 'Setări site'), el('p', null, 'Aceste valori sunt folosite în antet, subsol, pagini și în tokenurile din conținut ({phoneAdmin}, {email}, {address} etc.).'))),
      card,
      el('div', { class: 'adm-card' }, el('h3', null, 'Tokenuri disponibile în texte'), tokenHelp())
    );
    view.innerHTML = '';
    view.appendChild(content);
  }

  // -------------------------------------------------------------------------
  // Media view
  // -------------------------------------------------------------------------
  async function renderMediaView(view, token) {
    setTopbar('Media și fișiere', 'Imagini, banner-e, galerii și documente PDF, DOC, XLS încărcate pe site');
    view.innerHTML = '';
    view.appendChild(el('div', { class: 'adm-loading', style: { minHeight: '200px' } }, el('span', { class: 'adm-spinner' }), el('p', null, 'Se încarcă biblioteca media…')));
    let media;
    try {
      media = await ensureMedia(true);
    } catch (err) {
      if (token !== state.viewToken) return;
      view.innerHTML = '';
      view.appendChild(el('div', { class: 'adm-alert error' }, 'Nu am putut încărca biblioteca media: ' + err.message));
      return;
    }
    if (token !== state.viewToken) return;

    const grid = el('div', { class: 'media-grid' });
    const searchInput = el('input', { class: 'input', type: 'search', placeholder: 'Caută fișier după nume…', style: { maxWidth: '320px' }, 'aria-label': 'Caută fișiere' });
    const typeSelect = el('select', { class: 'select', style: { maxWidth: '190px' }, 'aria-label': 'Filtrează după tip' },
      el('option', { value: 'all' }, 'Toate fișierele'),
      el('option', { value: 'image' }, 'Imagini'),
      el('option', { value: 'file' }, 'Documente')
    );

    function renderGrid() {
      grid.innerHTML = '';
      const q = searchInput.value.trim().toLowerCase();
      const type = typeSelect.value;
      const shown = media.filter((m) => {
        if (type === 'image' && !m.isImage) return false;
        if (type === 'file' && m.isImage) return false;
        if (q && !String(m.originalName || '').toLowerCase().includes(q) && !String(m.id).toLowerCase().includes(q)) return false;
        return true;
      });
      if (!shown.length) {
        grid.appendChild(el('div', { class: 'adm-empty', style: { gridColumn: '1 / -1' } }, media.length ? 'Niciun fișier nu corespunde filtrului.' : 'Biblioteca media este goală. Încărcați primul fișier folosind zona de mai sus.'));
        return;
      }
      shown.forEach((m) => {
        const thumb = m.isImage
          ? el('div', { class: 'media-thumb' }, el('img', { src: mediaCacheBust(m), alt: m.originalName || '' }))
          : el('div', { class: 'media-thumb', 'aria-hidden': 'true' }, '📄');
        const replaceInput = el('input', { type: 'file', hidden: true });
        replaceInput.addEventListener('change', async () => {
          const file = replaceInput.files && replaceInput.files[0];
          replaceInput.value = '';
          if (!file) return;
          const ok = await confirmDialog({
            title: 'Înlocuiește fișierul?',
            message: `Fișierul „${m.originalName}” va fi înlocuit cu „${file.name}”. Adresa /uploads/media/${m.id} rămâne aceeași, deci toate paginile care îl folosesc vor afișa noul conținut.`,
            confirmLabel: 'Înlocuiește fișierul'
          });
          if (!ok) return;
          try {
            const fd = new FormData();
            fd.append('file', file, file.name);
            await api('PUT', `admin/media/${encodeURIComponent(m.id)}/file`, fd);
            toast('Fișierul a fost înlocuit. Toate referințele folosesc automat noua versiune.', 'success', 4500);
            state.media = null;
            await renderRoute();
          } catch (err) {
            toast('Înlocuirea a eșuat: ' + err.message, 'error', 6000);
          }
        });
        grid.appendChild(el('div', { class: 'media-card' },
          thumb,
          el('div', { class: 'media-body' },
            el('b', null, m.originalName || m.id),
            el('small', null, `${formatBytes(m.size)}${m.width ? ` • ${m.width}×${m.height}` : ''} • ${m.isImage ? 'Imagine' : (m.mime || 'Fișier')}`),
            el('small', { class: 'mono' }, m.url),
            el('div', { class: 'media-actions' },
              el('button', { class: 'btn outline sm', type: 'button', onClick: () => copyText(location.origin + m.url, 'URL copiat: ' + m.url) }, 'Copiază URL'),
              el('button', { class: 'btn outline sm', type: 'button', onClick: () => replaceInput.click() }, 'Înlocuiește'),
              el('button', { class: 'btn danger-outline sm', type: 'button', onClick: () => deleteMedia(m) }, 'Șterge')
            ),
            replaceInput
          )
        ));
      });
    }

    async function handleFiles(files) {
      const list = Array.from(files || []).filter(Boolean);
      if (!list.length) return;
      let okCount = 0;
      for (const file of list) {
        try {
          await uploadMediaFile(file);
          okCount += 1;
        } catch (err) {
          toast(`„${file.name}”: ${err.message}`, 'error', 6000);
        }
      }
      if (okCount) {
        toast(`${okCount} ${okCount === 1 ? 'fișier încărcat' : 'fișiere încărcate'} cu succes.`, 'success');
        state.media = null;
        if (parseRoute().seg[0] === 'media') await renderRoute();
      }
    }

    const fileInput = el('input', { type: 'file', multiple: true, hidden: true });
    fileInput.addEventListener('change', () => { handleFiles(fileInput.files); fileInput.value = ''; });
    const uploadZone = el('div', { class: 'upload-zone', role: 'button', tabindex: '0', 'aria-label': 'Încarcă fișiere' },
      el('b', null, '⬆ Trageți fișiere aici sau faceți clic pentru a încărca'),
      el('small', null, 'Imagini (JPG, PNG, WebP, GIF) și documente (PDF, DOC, DOCX, XLS, XLSX, PPT, PPTX, CSV, TXT). Maxim 25 MB per fișier.'),
      fileInput
    );
    uploadZone.addEventListener('click', (e) => { if (e.target !== fileInput) fileInput.click(); });
    uploadZone.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fileInput.click(); } });
    uploadZone.addEventListener('dragover', (e) => { e.preventDefault(); uploadZone.classList.add('drag-over'); });
    uploadZone.addEventListener('dragleave', () => uploadZone.classList.remove('drag-over'));
    uploadZone.addEventListener('drop', (e) => {
      e.preventDefault();
      uploadZone.classList.remove('drag-over');
      if (e.dataTransfer && e.dataTransfer.files) handleFiles(e.dataTransfer.files);
    });

    searchInput.addEventListener('input', renderGrid);
    typeSelect.addEventListener('change', renderGrid);
    renderGrid();

    const content = el('div', null,
      el('div', { class: 'adm-page-head' },
        el('div', null, el('h2', null, 'Media și fișiere'), el('p', null, 'Toate fișierele încărcate au adrese stabile de forma /uploads/media/&lt;id&gt;. Înlocuirea unui fișier păstrează adresa, deci actualizează automat toate paginile care îl folosesc.'))
      ),
      el('div', { class: 'adm-card' }, uploadZone),
      el('div', { class: 'adm-card' },
        el('div', { class: 'adm-card-head' },
          el('h3', null, `Biblioteca media (${media.length})`),
          el('div', { class: 'flex' }, searchInput, typeSelect)
        ),
        grid
      )
    );
    view.innerHTML = '';
    view.appendChild(content);
  }

  async function deleteMedia(m) {
    const ok = await confirmDialog({
      title: 'Șterge fișierul?',
      message: [`Fișierul „${m.originalName || m.id}” (${formatBytes(m.size)}) va fi șters definitiv din biblioteca media și de pe disc.`, 'Dacă fișierul este folosit în conținut, ștergerea necesită o confirmare suplimentară.'],
      confirmLabel: 'Șterge fișierul',
      danger: true
    });
    if (!ok) return;
    try {
      await api('DELETE', `admin/media/${encodeURIComponent(m.id)}`);
      toast('Fișierul a fost șters.', 'success');
      state.media = null;
      await renderRoute();
    } catch (err) {
      if (err.code === 'media_in_use') {
        const usage = (err.extra && err.extra.usage) || '?';
        const force = await confirmDialog({
          title: 'Fișierul este folosit pe site',
          message: [err.message, `Sigur doriți să ștergeți fișierul? Cele ${usage} referințe vor rămâne cu o imagine/link lipsă până când le actualizați manual.`],
          confirmLabel: 'Șterge forțat fișierul',
          danger: true
        });
        if (!force) return;
        try {
          await api('DELETE', `admin/media/${encodeURIComponent(m.id)}?force=1`);
          toast('Fișierul a fost șters forțat. Verificați paginile care îl foloseau.', 'warn', 5000);
          state.media = null;
          await renderRoute();
        } catch (err2) {
          toast('Ștergerea a eșuat: ' + err2.message, 'error', 6000);
        }
      } else {
        toast('Ștergerea a eșuat: ' + err.message, 'error', 6000);
      }
    }
  }

  // -------------------------------------------------------------------------
  // Versions + audit
  // -------------------------------------------------------------------------
  function refreshVersionsView() {
    if (parseRoute().seg[0] === 'versions') renderRoute();
  }

  async function renderVersionsView(view, token) {
    setTopbar('Versiuni și istoric', 'Fiecare salvare manuală, publicare și restaurare este păstrată în istoric');
    view.innerHTML = '';
    view.appendChild(el('div', { class: 'adm-loading', style: { minHeight: '180px' } }, el('span', { class: 'adm-spinner' }), el('p', null, 'Se încarcă istoricul…')));
    let versions = [];
    let audit = [];
    let current = {};
    try {
      const [vRes, aRes] = await Promise.all([api('GET', 'admin/versions'), api('GET', 'admin/audit')]);
      versions = vRes.versions || [];
      current = vRes.current || {};
      audit = aRes.entries || [];
    } catch (err) {
      if (token !== state.viewToken) return;
      view.innerHTML = '';
      view.appendChild(el('div', { class: 'adm-alert error' }, 'Nu am putut încărca istoricul: ' + err.message));
      return;
    }
    if (token !== state.viewToken) return;

    const rows = versions.map((v) => el('tr', null,
      el('td', null, '#' + v.id),
      el('td', null, kindBadge(v.kind)),
      el('td', null, 'rev. ' + v.rev),
      el('td', null, el('b', null, v.label || '—'), v.note ? el('div', { class: 'small muted' }, v.note) : null),
      el('td', null, v.createdByEmail || v.createdBy || '—'),
      el('td', { class: 'nowrap' }, formatDate(v.createdAt)),
      el('td', null, el('div', { class: 'flex', style: { gap: '4px' } },
        el('button', { class: 'btn outline sm', type: 'button', onClick: () => openVersionPreview(v) }, 'Previzualizează'),
        el('button', { class: 'btn outline-blue sm', type: 'button', onClick: () => restoreVersion(v, 'draft') }, 'Restaurează în ciornă'),
        state.user.canPublish ? el('button', { class: 'btn outline sm', type: 'button', onClick: () => restoreVersion(v, 'publish') }, 'Restaurează și publică') : null
      ))
    ));

    const versionsCard = el('div', { class: 'adm-card' },
      el('div', { class: 'adm-card-head' },
        el('h3', null, `Versiuni salvate (${versions.length})`),
        el('span', { class: 'small muted' }, `Ciornă curentă: rev. ${state.draftRev} • Publicat: rev. ${state.publishedRev}`)
      ),
      versions.length
        ? el('div', { class: 'table-scroll' }, el('table', { class: 'adm-table' },
            el('thead', null, el('tr', null, el('th', null, '#'), el('th', null, 'Tip'), el('th', null, 'Revizie'), el('th', null, 'Etichetă / notă'), el('th', null, 'Autor'), el('th', null, 'Data'), el('th', null, 'Acțiuni'))),
            el('tbody', null, rows)
          ))
        : el('div', { class: 'adm-empty' }, 'Nu există versiuni în istoric.')
    );

    const auditCard = el('div', { class: 'adm-card' },
      el('h3', null, 'Jurnal de activitate (ultimele 150 acțiuni)'),
      audit.length
        ? el('div', { class: 'table-scroll', style: { maxHeight: '520px', overflowY: 'auto' } }, el('table', { class: 'adm-table' },
            el('thead', null, el('tr', null, el('th', null, 'Data'), el('th', null, 'Utilizator'), el('th', null, 'Acțiune'), el('th', null, 'Detalii'))),
            el('tbody', null, audit.map((a) => el('tr', null,
              el('td', { class: 'nowrap' }, formatDate(a.createdAt)),
              el('td', null, a.userEmail || '—'),
              el('td', null, el('span', { class: 'badge blue' }, a.action)),
              el('td', null, a.details || '—')
            )))
          ))
        : el('div', { class: 'adm-empty' }, 'Jurnalul este gol.')
    );

    const content = el('div', null,
      el('div', { class: 'adm-page-head' },
        el('div', null, el('h2', null, 'Versiuni și istoric'), el('p', null, 'Restaurarea în ciornă vă permite să verificați în previzualizare înainte de publicare. Restaurarea și publicarea afișează imediat versiunea aleasă pe site.'))
      ),
      versionsCard,
      auditCard
    );
    view.innerHTML = '';
    view.appendChild(content);
  }

  async function openVersionPreview(v) {
    try {
      const res = await api('GET', `admin/versions/${v.id}`);
      const pages = res.pages || [];
      const list = el('div', { class: 'adm-list' }, pages.map((p) => el('div', { class: 'adm-row' },
        el('div', { class: 'row-main' }, el('b', null, p.title || p.slug), el('small', null, p.slug === 'home' ? '/' : '/' + p.slug)),
        el('div', { class: 'row-actions' }, el('a', { class: 'btn outline-blue sm', href: `/preview/version/${v.id}/${encodeURIComponent(p.slug)}`, target: '_blank', rel: 'noopener' }, 'Deschide previzualizarea ↗'))
      )));
      openModal({
        title: `Previzualizare versiunea #${v.id} — ${v.label || ''}`,
        size: 'wide',
        body: [
          el('div', { class: 'adm-alert info' }, `Previzualizați versiunea din ${formatDate(v.createdAt)} (rev. ${v.rev}). Previzualizarea nu modifică site-ul public.`),
          list
        ],
        footer: [el('button', { class: 'btn primary', type: 'button', onClick: () => closeModal() }, 'Închide')]
      });
    } catch (err) {
      toast('Nu am putut încărca versiunea: ' + err.message, 'error', 6000);
    }
  }

  async function restoreVersion(v, mode) {
    const isPublish = mode === 'publish';
    if (isPublish && !state.user.canPublish) {
      toast('Nu aveți permisiunea de a publica.', 'warn');
      return;
    }
    const ok = await confirmDialog({
      title: isPublish ? 'Restaurează și publică?' : 'Restaurează în ciornă?',
      message: isPublish
        ? [`Versiunea #${v.id} („${v.label || 'fără titlu'}”, ${formatDate(v.createdAt)}) va înlocui imediat conținutul publicat pe site și ciorna curentă.`, 'Această acțiune este reversibilă din istoricul versiunilor.']
        : [`Versiunea #${v.id} („${v.label || 'fără titlu'}”, ${formatDate(v.createdAt)}) va înlocui ciorna curentă. Site-ul public rămâne neschimbat până la publicare.`],
      confirmLabel: isPublish ? 'Restaurează și publică' : 'Restaurează în ciornă',
      danger: isPublish
    });
    if (!ok) return;
    if (state.dirty) {
      const ok2 = await confirmDialog({
        title: 'Modificări nesalvate',
        message: 'Aveți modificări nesalvate în ciornă care vor fi pierdute prin restaurare. Continuați?',
        confirmLabel: 'Continuați restaurarea',
        danger: true
      });
      if (!ok2) return;
    }
    try {
      const res = await api('POST', `admin/versions/${v.id}/restore`, { mode });
      state.content = res.content.draft;
      state.publishedContent = res.content.published;
      state.draftRev = res.draftRev;
      state.publishedRev = res.publishedRev;
      state.publishedAt = res.publishedAt;
      state.dirty = false;
      state.saveState = 'saved';
      state.openSections = new Set();
      toast(isPublish ? `Versiunea #${v.id} a fost restaurată și publicată pe site.` : `Versiunea #${v.id} a fost restaurată în ciornă. Verificați previzualizarea înainte de publicare.`, 'success', 5500);
      renderShell();
      await renderRoute();
    } catch (err) {
      toast('Restaurarea a eșuat: ' + err.message, 'error', 6000);
    }
  }

  // -------------------------------------------------------------------------
  // Users (superadmin)
  // -------------------------------------------------------------------------
  const STATUS_META = {
    active: ['Activ', 'green'],
    pending_verification: ['Email neconfirmat', 'amber'],
    pending_approval: ['În așteptarea aprobării', 'amber'],
    invited: ['Invitat', 'blue'],
    disabled: ['Dezactivat', 'red']
  };

  function statusBadge(status) {
    const [label, cls] = STATUS_META[status] || [status, 'gray'];
    return el('span', { class: `badge ${cls}` }, label);
  }

  function showInviteLinkModal(email, inviteUrl) {
    const input = el('input', { class: 'input mono', type: 'text', value: inviteUrl, readOnly: true });
    input.addEventListener('focus', () => input.select());
    const body = [
      el('div', { class: 'adm-alert info' }, `Invitația pentru ${email} a fost creată. Dacă serverul de email nu este configurat, copiați linkul de mai jos și trimiteți-l persoanei invitate. Linkul este valabil 48 de ore.`),
      el('div', { class: 'field' }, el('label', null, 'Link de activare'), el('div', { class: 'copy-row' }, input, el('button', { class: 'btn primary sm', type: 'button', onClick: () => copyText(inviteUrl, 'Link de invitație copiat.') }, 'Copiază')))
    ];
    openModal({ title: 'Link de invitație', size: 'wide', body, footer: [el('button', { class: 'btn primary', type: 'button', onClick: () => closeModal() }, 'Închide')] });
  }

  async function renderUsersView(view, token) {
    setTopbar('Administratori', 'Conturi, roluri, invitații și aprobarea cererilor de acces');
    view.innerHTML = '';
    view.appendChild(el('div', { class: 'adm-loading', style: { minHeight: '180px' } }, el('span', { class: 'adm-spinner' }), el('p', null, 'Se încarcă utilizatorii…')));
    let users;
    try {
      const res = await api('GET', 'admin/users');
      users = res.users || [];
      state.users = users;
    } catch (err) {
      if (token !== state.viewToken) return;
      view.innerHTML = '';
      view.appendChild(el('div', { class: 'adm-alert error' }, 'Nu am putut încărca utilizatorii: ' + err.message));
      return;
    }
    if (token !== state.viewToken) return;

    const regCb = el('input', { type: 'checkbox', checked: state.registrationEnabled });
    regCb.addEventListener('change', async () => {
      regCb.disabled = true;
      try {
        const res = await api('POST', 'admin/users/settings/registration', { enabled: regCb.checked });
        state.registrationEnabled = res.registrationEnabled;
        toast(res.registrationEnabled ? 'Înregistrarea publică a fost activată. Cererile noi necesită confirmare email și aprobare.' : 'Înregistrarea publică a fost dezactivată. Conturile noi se pot crea doar prin invitație.', 'success', 4500);
      } catch (err) {
        regCb.checked = !regCb.checked;
        toast('Actualizarea a eșuat: ' + err.message, 'error');
      }
      regCb.disabled = false;
    });
    const regCard = el('div', { class: 'adm-card' },
      el('label', { class: 'field-check' }, regCb, el('span', null, 'Permite cererile publice de înregistrare („Solicită un cont”)')),
      el('p', { class: 'field-help' }, 'Chiar și cu înregistrarea activată, un cont nou nu devine activ automat: utilizatorul trebuie să confirme adresa de email, iar un super-administrator trebuie să aprobe cererea și să stabilească rolul. Recomandat: păstrați dezactivată înregistrarea publică și invitați direct persoanele necesare.')
    );

    const roleSelect = (value, onChange, attrs = {}) => {
      const sel = el('select', { class: 'select', style: { minWidth: '120px' }, 'aria-label': 'Rol', ...attrs },
        el('option', { value: 'editor' }, 'Editor (doar ciornă)'),
        el('option', { value: 'admin' }, 'Administrator (poate publica)'),
        el('option', { value: 'superadmin' }, 'Super-administrator')
      );
      sel.value = value;
      if (onChange) sel.addEventListener('change', () => onChange(sel.value, sel));
      return sel;
    };

    const userRows = users.map((u) => {
      const isSelf = u.id === state.user.id;
      const actions = [];
      if (u.status === 'pending_approval') {
        const roleSel = roleSelect(u.role);
        actions.push(roleSel);
        actions.push(el('button', { class: 'btn primary sm', type: 'button', onClick: async () => {
          const ok = await confirmDialog({ title: 'Aprobă contul?', message: `Contul ${u.email} (${u.name || 'fără nume'}) va fi activat cu rolul „${roleSel.options[roleSel.selectedIndex].text}”.`, confirmLabel: 'Aprobă contul' });
          if (!ok) return;
          try {
            await api('POST', `admin/users/${u.id}/approve`, { role: roleSel.value });
            toast(`Contul ${u.email} a fost aprobat.`, 'success');
            await renderRoute();
          } catch (err) { toast('Aprobarea a eșuat: ' + err.message, 'error'); }
        } }, 'Aprobă'));
        actions.push(el('button', { class: 'btn danger-outline sm', type: 'button', onClick: async () => {
          const ok = await confirmDialog({ title: 'Respinge cererea?', message: `Cererea de cont a ${u.email} va fi ștearsă definitiv.`, confirmLabel: 'Respinge cererea', danger: true });
          if (!ok) return;
          try { await api('POST', `admin/users/${u.id}/reject`); toast('Cererea a fost respinsă.', 'success'); await renderRoute(); }
          catch (err) { toast('Respingerea a eșuat: ' + err.message, 'error'); }
        } }, 'Respinge'));
      } else if (u.status === 'pending_verification') {
        actions.push(el('span', { class: 'small muted' }, 'Așteaptă confirmarea emailului'));
        actions.push(el('button', { class: 'btn danger-outline sm', type: 'button', onClick: async () => {
          const ok = await confirmDialog({ title: 'Șterge cererea neconfirmată?', message: `Cererea pentru ${u.email} nu a fost confirmată prin email și va fi ștearsă.`, confirmLabel: 'Șterge cererea', danger: true });
          if (!ok) return;
          try { await api('POST', `admin/users/${u.id}/reject`); toast('Cererea a fost ștearsă.', 'success'); await renderRoute(); }
          catch (err) { toast('Ștergerea a eșuat: ' + err.message, 'error'); }
        } }, 'Șterge'));
      } else if (u.status === 'invited') {
        actions.push(roleSelect(u.role));
        actions.push(el('button', { class: 'btn outline-blue sm', type: 'button', onClick: async () => {
          try {
            const res = await api('POST', `admin/users/${u.id}/resend-invite`);
            showInviteLinkModal(u.email, res.inviteUrl);
            await renderRoute();
          } catch (err) { toast('Retrimiterea a eșuat: ' + err.message, 'error'); }
        } }, 'Retrimite invitația'));
        actions.push(el('button', { class: 'btn danger-outline sm', type: 'button', onClick: async () => {
          const ok = await confirmDialog({ title: 'Anulează invitația?', message: `Invitația pentru ${u.email} va fi anulată și contul șters.`, confirmLabel: 'Anulează invitația', danger: true });
          if (!ok) return;
          try { await api('DELETE', `admin/users/${u.id}`); toast('Invitația a fost anulată.', 'success'); await renderRoute(); }
          catch (err) { toast('Anularea a eșuat: ' + err.message, 'error'); }
        } }, 'Anulează'));
      } else if (isSelf) {
        actions.push(el('span', { class: 'badge blue' }, 'Contul dumneavoastră'));
        actions.push(el('a', { class: 'btn outline sm', href: '#/profile' }, 'Profil'));
      } else {
        const roleSel = roleSelect(u.role, async (val, sel) => {
          const prev = u.role;
          try {
            await api('PATCH', `admin/users/${u.id}`, { role: val });
            u.role = val;
            toast(`Rolul pentru ${u.email} a fost schimbat.`, 'success');
            await renderRoute();
          } catch (err) {
            sel.value = prev;
            toast('Schimbarea rolului a eșuat: ' + err.message, 'error', 6000);
          }
        });
        const statusSel = el('select', { class: 'select', style: { minWidth: '120px' }, 'aria-label': 'Stare cont' },
          el('option', { value: 'active' }, 'Activ'),
          el('option', { value: 'disabled' }, 'Dezactivat')
        );
        statusSel.value = u.status === 'active' ? 'active' : 'disabled';
        statusSel.addEventListener('change', async () => {
          try {
            await api('PATCH', `admin/users/${u.id}`, { status: statusSel.value });
            toast(`Contul ${u.email} este acum ${statusSel.value === 'active' ? 'activ' : 'dezactivat'}.`, 'success');
            await renderRoute();
          } catch (err) {
            statusSel.value = u.status === 'active' ? 'active' : 'disabled';
            toast('Actualizarea a eșuat: ' + err.message, 'error', 6000);
          }
        });
        actions.push(roleSel, statusSel);
        actions.push(el('button', { class: 'btn danger-outline sm', type: 'button', onClick: async () => {
          const ok = await confirmDialog({
            title: 'Șterge utilizatorul?',
            message: [`Contul ${u.email} (${u.name || 'fără nume'}) va fi șters definitiv, iar toate sesiunile sale vor fi închise.`, 'Această acțiune nu poate fi anulată.'],
            confirmLabel: 'Șterge utilizatorul',
            danger: true
          });
          if (!ok) return;
          try { await api('DELETE', `admin/users/${u.id}`); toast('Utilizatorul a fost șters.', 'success'); await renderRoute(); }
          catch (err) { toast('Ștergerea a eșuat: ' + err.message, 'error', 6000); }
        } }, 'Șterge'));
      }
      return el('tr', null,
        el('td', null, el('b', null, u.name || '—'), el('div', { class: 'small muted' }, u.email)),
        el('td', null, statusBadge(u.status)),
        el('td', null, u.emailVerified ? 'Da' : 'Nu'),
        el('td', { class: 'nowrap' }, u.lastLoginAt ? formatDate(u.lastLoginAt) : 'Niciodată'),
        el('td', null, el('div', { class: 'flex' }, actions))
      );
    });

    const usersCard = el('div', { class: 'adm-card' },
      el('div', { class: 'adm-card-head' },
        el('h3', null, `Conturi de administrare (${users.length})`),
        el('button', { class: 'btn primary sm', type: 'button', onClick: openInviteDialog }, '＋ Invită administrator')
      ),
      el('div', { class: 'table-scroll' }, el('table', { class: 'adm-table' },
        el('thead', null, el('tr', null, el('th', null, 'Utilizator'), el('th', null, 'Stare'), el('th', null, 'Email confirmat'), el('th', null, 'Ultima autentificare'), el('th', null, 'Rol și acțiuni'))),
        el('tbody', null, userRows)
      ))
    );

    const rolesCard = el('div', { class: 'adm-card' },
      el('h3', null, 'Roluri și permisiuni'),
      el('ul', { style: { paddingLeft: '18px', display: 'grid', gap: '6px', fontSize: '0.84rem', color: 'var(--secondary-text)' } },
        el('li', null, el('strong', null, 'Editor: '), 'poate edita și salva ciorne, poate previzualiza, dar nu poate publica modificările pe site.'),
        el('li', null, el('strong', null, 'Administrator: '), 'poate edita, previzualiza și publica modificările pe site. Nu poate gestiona conturile.'),
        el('li', null, el('strong', null, 'Super-administrator: '), 'acces complet, inclusiv invitarea, aprobarea, dezactivarea și ștergerea conturilor și setarea înregistrării publice.')
      )
    );

    const content = el('div', null,
      el('div', { class: 'adm-page-head' },
        el('div', null, el('h2', null, 'Administratori'), el('p', null, 'Gestionați cine are acces la panou. Înregistrarea noilor administratori este controlată: doar prin invitație sau prin cerere confirmată și aprobată.'))
      ),
      usersCard, regCard, rolesCard
    );
    view.innerHTML = '';
    view.appendChild(content);
  }

  function openInviteDialog() {
    const nameInput = el('input', { class: 'input', type: 'text', placeholder: 'Nume și prenume', required: true });
    const emailInput = el('input', { class: 'input', type: 'email', placeholder: 'nume@srcriuleni.md', required: true });
    const roleSel = el('select', { class: 'select' },
      el('option', { value: 'editor' }, 'Editor — poate edita ciorne, fără publicare'),
      el('option', { value: 'admin' }, 'Administrator — poate publica modificările'),
      el('option', { value: 'superadmin' }, 'Super-administrator — acces complet, inclusiv conturi')
    );
    const errBox = el('div', { class: 'adm-alert error', role: 'alert', hidden: true });
    const body = [
      errBox,
      el('div', { class: 'field' }, el('label', null, 'Nume și prenume'), nameInput),
      el('div', { class: 'field' }, el('label', null, 'Adresă de email *'), emailInput),
      el('div', { class: 'field' }, el('label', null, 'Rol'), roleSel),
      el('p', { class: 'field-help' }, 'Persoana va primi un link de activare valabil 48 de ore. Dacă serverul de email nu este configurat, linkul va fi afișat după trimitere pentru a-l transmite manual.')
    ];
    const sendBtn = el('button', { class: 'btn primary', type: 'button' }, 'Trimite invitația');
    sendBtn.addEventListener('click', async () => {
      showError(errBox, '');
      if (!emailInput.value.trim()) { showError(errBox, 'Introduceți adresa de email.'); emailInput.focus(); return; }
      sendBtn.disabled = true;
      try {
        const res = await api('POST', 'admin/users/invite', { name: nameInput.value, email: emailInput.value, role: roleSel.value });
        closeModal();
        toast('Invitația a fost creată și trimisă pe email.', 'success');
        await renderRoute();
        if (res.inviteUrl) showInviteLinkModal(res.user.email, res.inviteUrl);
      } catch (err) {
        showError(errBox, err.message);
        sendBtn.disabled = false;
      }
    });
    openModal({
      title: 'Invită un administrator',
      body,
      footer: [el('button', { class: 'btn outline', type: 'button', onClick: () => closeModal() }, 'Anulează'), sendBtn]
    });
  }

  // -------------------------------------------------------------------------
  // Profile
  // -------------------------------------------------------------------------
  function renderProfileView(view, token) {
    setTopbar('Profilul meu', 'Datele contului, schimbarea parolei și deconectarea');
    const u = state.user;
    const nameInput = el('input', { class: 'input', type: 'text', value: u.name || '', maxlength: 120, required: true });
    const nameErr = el('div', { class: 'adm-alert error', role: 'alert', hidden: true });
    const saveNameBtn = el('button', { class: 'btn primary', type: 'button' }, 'Salvează numele');
    saveNameBtn.addEventListener('click', async () => {
      nameErr.hidden = true;
      if (!nameInput.value.trim()) { nameErr.hidden = false; nameErr.textContent = 'Numele nu poate fi gol.'; return; }
      saveNameBtn.disabled = true;
      try {
        const res = await api('PATCH', 'auth/profile', { name: nameInput.value });
        state.user = res.user;
        toast('Numele a fost actualizat.', 'success');
        renderShell();
        await renderRoute();
      } catch (err) {
        nameErr.hidden = false;
        nameErr.textContent = err.message;
        saveNameBtn.disabled = false;
      }
    });

    const curPwd = el('input', { class: 'input', type: 'password', autocomplete: 'current-password', required: true });
    const newPwd = el('input', { class: 'input', type: 'password', autocomplete: 'new-password', required: true, minlength: 10 });
    const confPwd = el('input', { class: 'input', type: 'password', autocomplete: 'new-password', required: true, minlength: 10 });
    const pwdErr = el('div', { class: 'adm-alert error', role: 'alert', hidden: true });
    const pwdOk = el('div', { class: 'adm-alert success', role: 'status', hidden: true });
    const changePwdBtn = el('button', { class: 'btn primary', type: 'button' }, 'Schimbă parola');
    changePwdBtn.addEventListener('click', async () => {
      pwdErr.hidden = true;
      pwdOk.hidden = true;
      if (!curPwd.value || !newPwd.value) { pwdErr.hidden = false; pwdErr.textContent = 'Completați toate câmpurile de parolă.'; return; }
      if (newPwd.value !== confPwd.value) { pwdErr.hidden = false; pwdErr.textContent = 'Parola nouă și confirmarea nu coincid.'; return; }
      changePwdBtn.disabled = true;
      try {
        const res = await api('POST', 'auth/change-password', { currentPassword: curPwd.value, newPassword: newPwd.value });
        curPwd.value = '';
        newPwd.value = '';
        confPwd.value = '';
        pwdOk.hidden = false;
        pwdOk.textContent = res.message || 'Parola a fost schimbată.';
        toast('Parola a fost schimbată.', 'success');
      } catch (err) {
        pwdErr.hidden = false;
        pwdErr.textContent = err.message;
      }
      changePwdBtn.disabled = false;
    });

    const content = el('div', null,
      el('div', { class: 'adm-page-head' }, el('div', null, el('h2', null, 'Profilul meu'), el('p', null, 'Gestionați datele contului cu care sunteți autentificat(ă).'))),
      el('div', { class: 'adm-grid-2' },
        el('div', null,
          el('div', { class: 'adm-card' },
            el('h3', null, 'Datele contului'),
            el('div', { class: 'adm-list' },
              el('div', null, el('small', { class: 'muted small' }, 'Email (nu poate fi modificat)'), el('p', { class: 'mono', style: { fontWeight: '700' } }, u.email)),
              el('div', null, el('small', { class: 'muted small' }, 'Rol'), el('p', null, el('span', { class: 'badge blue' }, u.roleLabel || u.role))),
              el('div', null, el('small', { class: 'muted small' }, 'Ultima autentificare'), el('p', { class: 'small' }, u.lastLoginAt ? formatDate(u.lastLoginAt) : '—'))
            ),
            el('div', { class: 'field mt-16' }, el('label', null, 'Nume afișat'), nameInput, nameErr),
            el('div', { class: 'flex mt-16' }, saveNameBtn)
          ),
          el('div', { class: 'adm-card' },
            el('h3', null, 'Sesiune'),
            el('p', { class: 'muted small mb-8' }, 'Deconectarea închide sesiunea curentă pe acest browser. Sesiunile expiră automat după 24 de ore.'),
            el('button', { class: 'btn danger-outline', type: 'button', onClick: logout }, 'Deconectare')
          )
        ),
        el('div', { class: 'adm-card' },
          el('h3', null, 'Schimbă parola'),
          el('p', { class: 'muted small mb-8' }, 'Din motive de securitate, la schimbarea parolei sunt închise sesiunile de pe celelalte dispozitive. Parola trebuie să aibă minim 10 caractere, o literă și o cifră.'),
          el('div', { class: 'field' }, el('label', null, 'Parola actuală'), curPwd),
          el('div', { class: 'field mt-8' }, el('label', null, 'Parola nouă'), newPwd),
          el('div', { class: 'field mt-8' }, el('label', null, 'Confirmă parola nouă'), confPwd),
          pwdErr, pwdOk,
          el('div', { class: 'flex mt-16' }, changePwdBtn)
        )
      )
    );
    view.innerHTML = '';
    view.appendChild(content);
  }

  // -------------------------------------------------------------------------
  // Boot
  // -------------------------------------------------------------------------
  function isTypingContext(target) {
    if (!target) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }

  async function init() {
    window.addEventListener('hashchange', () => {
      if (state.content && state.schema) renderRoute();
    });
    window.addEventListener('beforeunload', (e) => {
      if (state.dirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    });
    document.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && state.content) {
        e.preventDefault();
        if (!isTypingContext(document.activeElement) || true) saveNow();
      }
    });

    const q = parseQuery();
    state.pendingNext = safeNext(q.next);
    try {
      state.auth = await api('GET', 'auth/status');
    } catch (err) {
      renderFatal(err);
      return;
    }
    if (q.verify) return renderVerifyFlow(q.verify);
    if (q.invite) return renderInviteFlow(q.invite);
    if (q.reset) return renderResetFlow(q.reset);
    if (state.auth.setupRequired) return renderSetup();
    renderLogin();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
