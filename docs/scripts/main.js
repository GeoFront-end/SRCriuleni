(() => {
  'use strict';

  let boot = {};
  try {
    const node = document.getElementById('src-boot');
    boot = node ? JSON.parse(node.textContent || '{}') : {};
  } catch (_) {
    boot = {};
  }

  const DESKTOP_QUERY = '(min-width: 901px)';
  const desktopMql = window.matchMedia(DESKTOP_QUERY);
  const isDesktop = () => desktopMql.matches;

  function normalizeText(value) {
    return String(value || '')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[ăâ]/g, 'a')
      .replace(/î/g, 'i')
      .replace(/[șş]/g, 's')
      .replace(/[țţ]/g, 't')
      .replace(/\s+/g, ' ')
      .trim();
  }

  // -------------------------------------------------------------------------
  // Navigation dropdowns (click / keyboard / desktop hover / mobile accordion)
  // -------------------------------------------------------------------------
  function initNavigation() {
    const header = document.querySelector('header');
    const nav = document.getElementById('navigation');
    const menuButton = document.getElementById('menuButton');
    const dropdowns = Array.from(document.querySelectorAll('.nav-dropdown'));

    function closeAll(except) {
      dropdowns.forEach((dd) => {
        if (dd === except) return;
        dd.classList.remove('open');
        const toggle = dd.querySelector('.dropdown-toggle');
        if (toggle) toggle.setAttribute('aria-expanded', 'false');
      });
    }

    function setOpen(dd, open) {
      if (open) {
        if (dd._leaveTimer) { clearTimeout(dd._leaveTimer); dd._leaveTimer = null; }
        closeAll(dd);
      }
      dd.classList.toggle('open', open);
      const toggle = dd.querySelector('.dropdown-toggle');
      if (toggle) toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    }

    function menuItems(dd) {
      return Array.from(dd.querySelectorAll('.dropdown-menu a[href]'));
    }

    dropdowns.forEach((dd) => {
      const toggle = dd.querySelector('.dropdown-toggle');
      const menu = dd.querySelector('.dropdown-menu');
      if (!toggle || !menu) return;
      if (!menu.id) menu.id = 'nav-menu-' + Math.random().toString(36).slice(2, 8);
      if (!toggle.getAttribute('aria-controls')) toggle.setAttribute('aria-controls', menu.id);

      toggle.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        setOpen(dd, !dd.classList.contains('open'));
      });

      toggle.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setOpen(dd, true);
          const items = menuItems(dd);
          if (items[0]) items[0].focus();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          setOpen(dd, true);
          const items = menuItems(dd);
          if (items.length) items[items.length - 1].focus();
        } else if (e.key === 'Escape') {
          setOpen(dd, false);
        }
      });

      menu.addEventListener('keydown', (e) => {
        const items = menuItems(dd);
        const idx = items.indexOf(document.activeElement);
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          items[(idx + 1) % items.length]?.focus();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (idx <= 0) toggle.focus();
          else items[idx - 1].focus();
        } else if (e.key === 'Home') {
          e.preventDefault();
          items[0]?.focus();
        } else if (e.key === 'End') {
          e.preventDefault();
          items[items.length - 1]?.focus();
        } else if (e.key === 'Escape') {
          e.preventDefault();
          setOpen(dd, false);
          toggle.focus();
        } else if (e.key === 'Tab' && !e.shiftKey && idx === items.length - 1) {
          setOpen(dd, false);
        }
      });

      dd.addEventListener('mouseenter', () => {
        if (!isDesktop()) return;
        if (dd._leaveTimer) { clearTimeout(dd._leaveTimer); dd._leaveTimer = null; }
        setOpen(dd, true);
      });
      dd.addEventListener('mouseleave', () => {
        if (!isDesktop()) return;
        if (dd._leaveTimer) clearTimeout(dd._leaveTimer);
        dd._leaveTimer = window.setTimeout(() => {
          dd._leaveTimer = null;
          if (dd.contains(document.activeElement)) return;
          setOpen(dd, false);
        }, 180);
      });

      dd.addEventListener('focusout', (e) => {
        if (e.relatedTarget && !dd.contains(e.relatedTarget)) setOpen(dd, false);
      });

      menu.addEventListener('click', (e) => {
        const link = e.target.closest('a');
        if (link) setOpen(dd, false);
      });
    });

    document.addEventListener('click', (e) => {
      if (!e.target.closest('.nav-dropdown')) closeAll(null);
    });

    // Mobile drawer -----------------------------------------------------------
    function syncNavTop() {
      if (!nav || !header) return;
      const bottom = Math.max(0, Math.round(header.getBoundingClientRect().bottom));
      nav.style.top = bottom + 'px';
      nav.style.height = `calc(100dvh - ${bottom}px)`;
    }

    function setDrawer(open, { focusButton = false } = {}) {
      if (!nav || !menuButton) return;
      if (open) syncNavTop();
      nav.classList.toggle('active', open);
      menuButton.classList.toggle('active', open);
      menuButton.setAttribute('aria-expanded', open ? 'true' : 'false');
      menuButton.setAttribute('aria-label', open ? 'Închide meniul' : 'Deschide meniul');
      if (open) {
        document.body.classList.add('nav-open');
      } else {
        document.body.classList.remove('nav-open');
        closeAll(null);
        if (focusButton) menuButton.focus();
      }
    }

    if (menuButton && nav) {
      menuButton.addEventListener('click', (e) => {
        e.stopPropagation();
        setDrawer(!nav.classList.contains('active'));
      });

      nav.addEventListener('click', (e) => {
        const link = e.target.closest('a');
        if (link && !isDesktop()) setDrawer(false);
      });

      document.addEventListener('click', (e) => {
        if (isDesktop() || !nav.classList.contains('active')) return;
        if (nav.contains(e.target) || menuButton.contains(e.target)) return;
        setDrawer(false);
      });

      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && nav.classList.contains('active')) setDrawer(false, { focusButton: true });
      });

      window.addEventListener('resize', () => {
        if (isDesktop() && nav.classList.contains('active')) setDrawer(false);
        if (nav.classList.contains('active')) syncNavTop();
      });
      desktopMql.addEventListener?.('change', () => {
        if (isDesktop() && nav.classList.contains('active')) setDrawer(false);
        closeAll(null);
      });
    }
  }

  // -------------------------------------------------------------------------
  // Modals (search + document reader)
  // -------------------------------------------------------------------------
  let lastFocused = null;

  function initModals() {
    const host = document.getElementById('modalHost') || document.body;
    host.innerHTML = `
      <div class="modal-backdrop" id="searchModal" role="dialog" aria-modal="true" aria-labelledby="searchModalTitle">
        <div class="modal" role="document">
          <div class="modal-header">
            <div>
              <span class="eyebrow blue" style="margin-bottom:4px;">Căutare rapidă</span>
              <h3 id="searchModalTitle">Caută secții, medici sau informații</h3>
            </div>
            <button class="modal-close" type="button" data-close-modal aria-label="Închide căutarea">×</button>
          </div>
          <div class="inline-search" style="max-width:none; width:100%;">
            <input type="search" id="globalSearchInput" placeholder="Ex: Camera de Gardă, pediatrie, transfuzie, reabilitare, CNAM..." autocomplete="off" aria-label="Caută pe site">
          </div>
          <div class="search-results" id="globalSearchResults" aria-live="polite"></div>
        </div>
      </div>
      <div class="modal-backdrop" id="readerModal" role="dialog" aria-modal="true" aria-labelledby="readerModalTitle">
        <div class="modal" role="document">
          <div class="modal-header">
            <div>
              <span class="eyebrow blue" id="readerMeta" style="margin-bottom:4px;">Document</span>
              <h3 id="readerModalTitle">Titlu</h3>
            </div>
            <button class="modal-close" type="button" data-close-modal aria-label="Închide fereastra">×</button>
          </div>
          <div id="readerBody" class="reader-body"></div>
          <div class="modal-footer">
            <button type="button" class="btn outline-blue sm" id="readerPrint" data-print-page>Tipărește</button>
            <button type="button" class="btn primary sm" data-close-modal>Închide</button>
          </div>
        </div>
      </div>`;

    const searchModal = document.getElementById('searchModal');
    const readerModal = document.getElementById('readerModal');
    const input = document.getElementById('globalSearchInput');
    const results = document.getElementById('globalSearchResults');

    function openModal(modal, focusEl) {
      if (!modal) return;
      if (!modal.classList.contains('open')) lastFocused = document.activeElement;
      document.querySelectorAll('.modal-backdrop.open').forEach((m) => {
        if (m !== modal) m.classList.remove('open');
      });
      modal.classList.add('open');
      document.body.style.overflow = 'hidden';
      window.setTimeout(() => focusEl && focusEl.focus(), 30);
    }

    function closeAllModals() {
      const open = document.querySelectorAll('.modal-backdrop.open');
      if (!open.length) return;
      open.forEach((m) => m.classList.remove('open'));
      document.body.style.overflow = '';
      if (lastFocused && typeof lastFocused.focus === 'function') {
        try { lastFocused.focus({ preventScroll: true }); } catch (_) { /* ignore */ }
      }
      lastFocused = null;
    }

    function closeModal(modal) {
      if (!modal) return;
      modal.classList.remove('open');
      if (!document.querySelector('.modal-backdrop.open')) {
        document.body.style.overflow = '';
        if (lastFocused && typeof lastFocused.focus === 'function') {
          try { lastFocused.focus({ preventScroll: true }); } catch (_) { /* ignore */ }
        }
        lastFocused = null;
      }
    }

    document.querySelectorAll('.modal-backdrop').forEach((modal) => {
      modal.addEventListener('mousedown', (e) => {
        if (e.target === modal) closeModal(modal);
      });
      modal.querySelectorAll('[data-close-modal]').forEach((btn) => {
        btn.addEventListener('click', () => closeModal(modal));
      });
    });

    const index = Array.isArray(boot.searchIndex) ? boot.searchIndex : [];
    const normIndex = index.map((item) => ({ ...item, _hay: normalizeText(`${item.title} ${item.category} ${item.keywords || ''}`) }));

    function renderResults(query) {
      if (!results) return;
      const q = normalizeText(query);
      const terms = q.split(' ').filter(Boolean);
      const matches = !terms.length
        ? normIndex.slice(0, 8)
        : normIndex.filter((item) => terms.every((t) => item._hay.includes(t))).slice(0, 12);
      results.innerHTML = '';
      if (!matches.length) {
        const empty = document.createElement('p');
        empty.className = 'search-empty';
        empty.textContent = 'Nu am găsit rezultate. Încercați alt termen (ex: „Camera de Gardă”, „pediatrie”, „CNAM”).';
        results.appendChild(empty);
        return;
      }
      matches.forEach((item) => {
        const a = document.createElement('a');
        a.className = 'search-result-item';
        a.href = item.url || '/';
        const external = /^https?:\/\//i.test(a.href);
        if (external) {
          a.target = '_blank';
          a.rel = 'noopener noreferrer';
        }
        const title = document.createElement('strong');
        title.textContent = item.title;
        const badge = document.createElement('span');
        badge.className = 'badge blue';
        badge.textContent = item.category || 'Pagină';
        a.append(title, badge);
        a.addEventListener('click', () => closeAllModals());
        results.appendChild(a);
      });
    }

    function openSearch() {
      openModal(searchModal, input);
      if (input) {
        input.value = '';
        renderResults('');
      }
    }

    if (input) {
      input.addEventListener('input', () => renderResults(input.value));
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          const first = results?.querySelector('a.search-result-item');
          if (first) first.click();
        }
      });
    }

    document.addEventListener('click', (e) => {
      const trigger = e.target.closest('[data-open-search]');
      if (trigger) {
        e.preventDefault();
        openSearch();
      }
      const reader = e.target.closest('.reader-trigger');
      if (reader) {
        e.preventDefault();
        const title = document.getElementById('readerModalTitle');
        const meta = document.getElementById('readerMeta');
        const body = document.getElementById('readerBody');
        if (title) title.textContent = reader.getAttribute('data-reader-title') || 'Document';
        if (meta) meta.textContent = reader.getAttribute('data-reader-meta') || 'Document';
        if (body) body.innerHTML = reader.getAttribute('data-reader-body') || '';
        openModal(readerModal, readerModal?.querySelector('[data-close-modal]'));
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && document.querySelector('.modal-backdrop.open')) {
        e.preventDefault();
        closeAllModals();
      }
      if ((e.ctrlKey || e.metaKey) && (e.key === 'k' || e.key === 'K')) {
        const tag = (e.target && e.target.tagName) || '';
        if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) return;
        e.preventDefault();
        openSearch();
      }
    });

    renderResults('');
  }

  // -------------------------------------------------------------------------
  // Accordions
  // -------------------------------------------------------------------------
  function initAccordions() {
    document.querySelectorAll('.accordion-trigger').forEach((trigger) => {
      const item = trigger.closest('.accordion-item');
      const panel = item?.querySelector('.accordion-panel');
      if (!item || !panel) return;
      if (!panel.id) panel.id = 'acc-panel-' + Math.random().toString(36).slice(2, 8);
      if (!trigger.id) trigger.id = 'acc-trigger-' + Math.random().toString(36).slice(2, 8);
      trigger.setAttribute('aria-controls', panel.id);
      panel.setAttribute('role', 'region');
      panel.setAttribute('aria-labelledby', trigger.id);
      trigger.addEventListener('click', () => {
        const open = !item.classList.contains('open');
        item.classList.toggle('open', open);
        trigger.setAttribute('aria-expanded', open ? 'true' : 'false');
      });
    });
  }

  // -------------------------------------------------------------------------
  // Generic filters (pills + secondary pills + search)
  // -------------------------------------------------------------------------
  function initFilters() {
    const groups = new Set();
    document.querySelectorAll('[data-filter-item]').forEach((el) => groups.add(el.getAttribute('data-filter-item')));
    document.querySelectorAll('[data-filter-group]').forEach((el) => groups.add(el.getAttribute('data-filter-group')));
    document.querySelectorAll('[data-filter-secondary]').forEach((el) => groups.add(el.getAttribute('data-filter-secondary')));
    document.querySelectorAll('[data-filter-search]').forEach((el) => groups.add(el.getAttribute('data-filter-search')));

    groups.forEach((group) => {
      const items = Array.from(document.querySelectorAll(`[data-filter-item="${CSS.escape(group)}"]`));
      if (!items.length) return;
      const pillWrap = document.querySelector(`[data-filter-group="${CSS.escape(group)}"]`);
      const pills = pillWrap ? Array.from(pillWrap.querySelectorAll('[data-filter-value]')) : [];
      const secondaryWrap = document.querySelector(`[data-filter-secondary="${CSS.escape(group)}"]`);
      const secondaryPills = secondaryWrap ? Array.from(secondaryWrap.querySelectorAll('[data-secondary-value]')) : [];
      const search = document.querySelector(`[data-filter-search="${CSS.escape(group)}"]`);
      const empty = document.querySelector(`[data-filter-empty="${CSS.escape(group)}"]`);
      let primary = 'all';
      let secondary = 'all';
      let query = '';

      const tokens = (item) => item.getAttribute('data-category').split(/\s+/).filter(Boolean);

      items.forEach((item) => {
        const hay = normalizeText(item.textContent || '');
        item._filterHay = hay;
      });

      function apply() {
        let visibleCount = 0;
        items.forEach((item) => {
          const cats = tokens(item);
          const matchPrimary = primary === 'all' || primary === '' || cats.includes(primary);
          const matchSecondary = secondary === 'all' || item.getAttribute('data-secondary') === secondary;
          const matchQuery = !query || item._filterHay.includes(query);
          const show = matchPrimary && matchSecondary && matchQuery;
          item.hidden = !show;
          if (show) visibleCount += 1;
        });
        if (empty) empty.hidden = visibleCount > 0;
      }

      pills.forEach((pill) => {
        pill.addEventListener('click', () => {
          primary = pill.getAttribute('data-filter-value') || 'all';
          pills.forEach((p) => {
            const active = p === pill;
            p.classList.toggle('active', active);
            p.setAttribute('aria-pressed', active ? 'true' : 'false');
          });
          apply();
        });
        pill.setAttribute('aria-pressed', pill.classList.contains('active') ? 'true' : 'false');
      });

      secondaryPills.forEach((pill) => {
        pill.addEventListener('click', () => {
          secondary = pill.getAttribute('data-secondary-value') || 'all';
          secondaryPills.forEach((p) => {
            const active = p === pill;
            p.classList.toggle('active', active);
            p.setAttribute('aria-pressed', active ? 'true' : 'false');
          });
          apply();
        });
        pill.setAttribute('aria-pressed', pill.classList.contains('active') ? 'true' : 'false');
      });

      if (search) {
        search.addEventListener('input', () => {
          query = normalizeText(search.value);
          apply();
        });
      }

      apply();
    });
  }

  // -------------------------------------------------------------------------
  // Print + external links
  // -------------------------------------------------------------------------
  function initMisc() {
    document.addEventListener('click', (e) => {
      const trigger = e.target.closest('[data-print-page]');
      if (trigger) {
        e.preventDefault();
        window.print();
      }
    });

    document.querySelectorAll('main a[href^="http"]').forEach((a) => {
      if (!a.getAttribute('target')) a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
    });

    document.querySelectorAll('main a[href^="mailto:"], main a[href^="tel:"]').forEach((a) => {
      a.removeAttribute('target');
      a.removeAttribute('rel');
    });
  }

  function initDoctorPhotos() {
    const markFallback = (stack) => {
      if (!stack) return;
      stack.classList.remove('is-loaded');
      stack.classList.add('is-fallback');
    };
    const markLoaded = (stack) => {
      if (!stack) return;
      stack.classList.remove('is-fallback');
      stack.classList.add('is-loaded');
    };
    const checkImg = (img) => {
      if (!img) return;
      const stack = img.closest('.avatar-stack');
      if (img.complete && img.naturalWidth > 0) markLoaded(stack);
      else if (img.complete && img.naturalWidth === 0) markFallback(stack);
    };
    const sweep = () => document.querySelectorAll('img.doctor-photo').forEach(checkImg);
    document.querySelectorAll('img.doctor-photo').forEach((img) => {
      img.addEventListener('load', () => markLoaded(img.closest('.avatar-stack')));
      img.addEventListener('error', () => markFallback(img.closest('.avatar-stack')));
      checkImg(img);
    });
    document.addEventListener('error', (e) => {
      const target = e.target;
      if (target && target.matches && target.matches('img.doctor-photo')) markFallback(target.closest('.avatar-stack'));
    }, true);
    if (document.readyState === 'complete') sweep();
    else window.addEventListener('load', sweep, { once: true });
  }

  function init() {
    initNavigation();
    initModals();
    initAccordions();
    initFilters();
    initDoctorPhotos();
    initMisc();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
