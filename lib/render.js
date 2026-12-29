'use strict';

const { escapeHtml, escapeAttr, escapeJsonForScript, safeUrl, phoneToTel } = require('./util');
const { resolveHref, resolveTokens, renderPageSections, stripHtml } = require('./sections');
const { medicalIcon } = require('./icons');
const { svg: BRAND_SVG } = require('./brand-svg.json');

const esc = escapeHtml;

const A11Y_STORAGE_KEY = 'srcriuleni_a11y_v2';

function brandSvg(size = 'header') {
  return size === 'footer'
    ? BRAND_SVG.replace('width="44" height="47"', 'width="42" height="45"')
    : BRAND_SVG;
}

function brandMarkHtml(settings, size = 'header') {
  const logo = safeUrl(settings.logoUrl, { allowHash: false });
  if (logo) return `<span class="brand-mark"><img src="${escapeAttr(logo)}" alt="" width="44" height="47"></span>`;
  return `<span class="brand-mark">${brandSvg(size)}</span>`;
}

function headScripts() {
  return `<script>(function(){try{var raw=localStorage.getItem('${A11Y_STORAGE_KEY}');if(!raw)return;var s=JSON.parse(raw);if(!s||typeof s!=='object')return;var d=document.documentElement;var scale=Number(s.fontScale);if(isFinite(scale)&&scale>=0.8&&scale<=1.4){d.style.fontSize=(16*scale).toFixed(2)+'px';}if(s.contrast===true)d.classList.add('a11y-contrast');if(s.grayscale===true)d.classList.add('a11y-grayscale');if(s.underline===true)d.classList.add('a11y-underline');}catch(e){}})();</script>`;
}

function renderTopbar(settings, navigation) {
  const items = (navigation.topbar || []).filter((it) => it && it.visible !== false && it.label);
  const links = items.map((it) => {
    const href = resolveHref(it.url, settings);
    if (it.bookingStyle || it.url === '@booking') {
      if (!href) return '';
      const external = /^https?:\/\//i.test(href);
      return `<a class="programare" href="${escapeAttr(href)}"${external ? ' target="_blank" rel="noopener noreferrer"' : ''} data-booking-link>${esc(it.label)} ↗</a>`;
    }
    if (!href) return `<span>${esc(it.label)}</span>`;
    const external = /^https?:\/\//i.test(href);
    return `<a href="${escapeAttr(href)}"${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>${esc(it.label)}</a>`;
  }).join('\n        ');

  const phoneAdmin = phoneToTel(settings.phoneAdmin);
  const phoneInternare = phoneToTel(settings.phoneInternare);
  return `<div class="topbar">
    <div class="container topbar-inner">
      <div class="topbar-contacts">
        <span class="upu-pill"><span class="pulse" aria-hidden="true"></span> <span>${esc(settings.emergencyBadge)}</span></span>
        ${phoneAdmin ? `<a href="tel:${escapeAttr(phoneAdmin)}">${medicalIcon('phone', 'topbar-icon')} ${esc(settings.phoneAdmin)} / Administrație</a>` : ''}
        ${phoneInternare ? `<a href="tel:${escapeAttr(phoneInternare)}">${medicalIcon('phone', 'topbar-icon')} ${esc(settings.phoneInternare)} / Internare</a>` : ''}
      </div>
      <div class="top-actions">
        ${links}
      </div>
    </div>
  </div>`;
}

function navPath(url) {
  return String(url || '').split('#')[0].split('?')[0] || '';
}

function renderNavigation(settings, navigation, activePath, content) {
  const items = (navigation.main || []).filter((it) => it && it.visible !== false && it.label);
  const current = activePath || '/';
  const departments = ((content && content.collections && content.collections.departments) || [])
    .filter((d) => d && d.visible !== false && d.name);
  return items.map((item) => {
    let children = (item.children || []).filter((c) => c && c.visible !== false && c.label);
    let itemPath = navPath(resolveHref(item.url, settings));
    const isSectionsMenu = itemPath === '/sectii';
    if (isSectionsMenu) {
      const dynamic = [{ label: `Toate secțiile (${departments.length})`, url: '/sectii' }];
      for (const d of departments) dynamic.push({ label: d.name, url: `/sectii#${encodeURIComponent(d.id)}` });
      const seen = new Set();
      children = [...dynamic, ...children].filter((c) => {
        const key = `${c.label}|${c.url}`;
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      itemPath = '/sectii';
    }
    const childActive = children.some((c) => {
      const p = navPath(resolveHref(c.url, settings));
      return p === current && p !== '/' && (!isSectionsMenu || !String(c.url).includes('#'));
    });
    if (!children.length) {
      const href = resolveHref(item.url, settings) || '/';
      const isActive = itemPath === current;
      const external = /^https?:\/\//i.test(href);
      return `<a class="nav-link${isActive ? ' active' : ''}" href="${escapeAttr(href)}"${isActive ? ' aria-current="page"' : ''}${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>${esc(item.label)}</a>`;
    }
    const menuId = `nav-menu-${item.id.replace(/[^a-zA-Z0-9_-]/g, '') || 'x'}`;
    const parentActive = (itemPath !== '/' && itemPath === current) || childActive;
    const mainHref = isSectionsMenu ? '/sectii' : (item.url ? resolveHref(item.url, settings) : '');
    const childrenHtml = children.map((c) => {
      const href = resolveHref(c.url, settings);
      if (!href) return '';
      const p = navPath(href);
      const isActive = p === current && (!isSectionsMenu || !String(c.url).includes('#'));
      const external = /^https?:\/\//i.test(href);
      return `<a href="${escapeAttr(href)}"${isActive ? ' class="active" aria-current="page"' : ''}${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>${esc(c.label)} <span aria-hidden="true">→</span></a>`;
    }).join('');
    if (mainHref) {
      const external = /^https?:\/\//i.test(mainHref);
      const mainCurrent = itemPath === current;
      return `<div class="nav-dropdown${parentActive ? ' active' : ''}">
          <a class="nav-link dropdown-main${parentActive ? ' active' : ''}" href="${escapeAttr(mainHref)}"${mainCurrent ? ' aria-current="page"' : ''}${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>${esc(item.label)}</a>
          <button class="dropdown-toggle" type="button" aria-expanded="false" aria-haspopup="true" aria-controls="${escapeAttr(menuId)}" aria-label="Deschide lista ${escapeAttr(item.label)}"><i aria-hidden="true"></i></button>
          <div class="dropdown-menu" id="${escapeAttr(menuId)}">${childrenHtml}</div>
        </div>`;
    }
    return `<div class="nav-dropdown${parentActive ? ' active' : ''}">
          <button class="dropdown-toggle dropdown-toggle-main" type="button" aria-expanded="false" aria-haspopup="true" aria-controls="${escapeAttr(menuId)}">${esc(item.label)} <i aria-hidden="true"></i></button>
          <div class="dropdown-menu" id="${escapeAttr(menuId)}">${childrenHtml}</div>
        </div>`;
  }).join('\n        ');
}

function renderHeader(settings, navigation, activePath, content) {
  return `<header>
    <div class="container header-inner">
      <a class="brand" href="/" aria-label="${escapeAttr(settings.fullTitle || settings.institutionName)} — Acasă">
        ${brandMarkHtml(settings, 'header')}
        <span>
          <b>${esc(settings.institutionName)}</b>
          <small>${esc(settings.institutionSub)}</small>
        </span>
      </a>

      <nav id="navigation" class="navigation" aria-label="Navigare principală">
        ${renderNavigation(settings, navigation, activePath, content)}
      </nav>

      <div class="header-tools">
        <button class="search-trigger" type="button" data-open-search aria-label="Caută pe site">
          <svg class="search-icon" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.2-3.2"/></svg>
          <span>Caută</span>
        </button>
        <button class="menu" id="menuButton" type="button" aria-label="Deschide meniul" aria-controls="navigation" aria-expanded="false">
          <span></span><span></span>
        </button>
      </div>
    </div>
  </header>`;
}

function renderAccessibility() {
  return `<div class="accessibility" data-accessibility>
    <button class="accessibility-button" id="accessibilityButton" type="button" aria-label="Deschide meniul de accesibilitate" aria-expanded="false" aria-controls="accessibilityMenu"><span aria-hidden="true">A</span></button>
    <div class="accessibility-menu" id="accessibilityMenu" role="dialog" aria-label="Setări de accesibilitate" aria-modal="false" aria-hidden="true">
      <h2>Accesibilitate</h2>
      <div class="accessibility-section">
        <p id="a11yFontLabel">Mărime text</p>
        <div class="accessibility-buttons" role="group" aria-labelledby="a11yFontLabel">
          <button type="button" id="fontDecrease" aria-label="Micșorează textul">A−</button>
          <button type="button" id="fontReset" aria-label="Mărime text implicită">A</button>
          <button type="button" id="fontIncrease" aria-label="Mărește textul">A+</button>
          <span class="accessibility-value" id="a11yFontValue" aria-live="polite">100%</span>
        </div>
      </div>
      <div class="accessibility-section">
        <label class="accessibility-toggle"><span>Contrast ridicat</span><input type="checkbox" id="contrastToggle" role="switch"><span class="toggle-slider" aria-hidden="true"></span></label>
      </div>
      <div class="accessibility-section">
        <label class="accessibility-toggle"><span>Tonuri de gri</span><input type="checkbox" id="grayscaleToggle" role="switch"><span class="toggle-slider" aria-hidden="true"></span></label>
      </div>
      <div class="accessibility-section">
        <label class="accessibility-toggle"><span>Subliniază linkurile</span><input type="checkbox" id="linksToggle" role="switch"><span class="toggle-slider" aria-hidden="true"></span></label>
      </div>
      <button type="button" class="accessibility-reset" id="accessibilityReset">Resetează setările</button>
      <button type="button" class="accessibility-hide" id="accessibilityHide">Ascunde meniul de accesibilitate</button>
    </div>
  </div>`;
}

function footerLinkHtml(link, settings) {
  const label = resolveTokens(link.label || '', settings);
  const url = String(link.url || '').trim();
  if (!url) return `<li><span>${esc(label)}</span></li>`;
  if (url.startsWith('@')) {
    switch (url) {
      case '@booking': {
        const href = resolveHref('@booking', settings);
        return href ? `<li><a href="${escapeAttr(href)}" target="_blank" rel="noopener noreferrer" data-booking-link>${esc(label)}</a></li>` : `<li><span>${esc(label)}</span></li>`;
      }
      case '@phoneAdmin':
      case '@phoneInternare':
      case '@phoneUrgenta': {
        const key = url.slice(1);
        const phone = settings[key] || '';
        const tel = phoneToTel(phone);
        return `<li><strong>${esc(label)}</strong> ${tel ? `<a href="tel:${escapeAttr(tel)}">${esc(phone)}</a>` : esc(phone)}</li>`;
      }
      case '@email':
        return `<li><strong>${esc(label)}</strong> ${settings.email ? `<a href="mailto:${escapeAttr(settings.email)}">${esc(settings.email)}</a>` : ''}</li>`;
      case '@address':
        return `<li><strong>${esc(label)}</strong> <span>${esc(settings.address)}</span></li>`;
      case '@emergency':
        return `<li><strong>${esc(label)}</strong> <span>${esc(settings.emergencyBadge)}</span></li>`;
      default:
        return `<li><span>${esc(label)}</span></li>`;
    }
  }
  const href = resolveHref(url, settings);
  if (!href) return `<li><span>${esc(label)}</span></li>`;
  const external = /^https?:\/\//i.test(href);
  return `<li><a href="${escapeAttr(href)}"${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>${esc(label)}</a></li>`;
}

function renderFooter(settings, navigation) {
  const columns = (navigation.footer?.columns || []).filter((c) => c && c.title);
  const colsHtml = columns.map((col) => {
    const links = (col.links || []).filter((l) => l && l.visible !== false && l.label);
    return `<div class="footer-col">
          <h4>${esc(col.title)}</h4>
          <ul>
            ${links.map((l) => footerLinkHtml(l, settings)).join('\n            ')}
          </ul>
        </div>`;
  }).join('\n        ');
  const credits = settings.footerCredits ? `${esc(settings.footerCredits)} ` : '';
  return `<footer>
    <div class="container">
      <div class="footer-grid">
        <div class="footer-col">
          <a class="brand" href="/" aria-label="${escapeAttr(settings.fullTitle || settings.institutionName)} — Acasă">
            ${brandMarkHtml(settings, 'footer')}
            <span><b>${esc(settings.institutionName)}</b><small>${esc(settings.institutionSub)}</small></span>
          </a>
          <p class="footer-desc">${esc(settings.footerDescription)}</p>
        </div>
        ${colsHtml}
      </div>

      <div class="footer-bottom">
        <span>${esc(settings.footerCopyright)}</span>
        <span>${credits}<a class="footer-admin-link" href="/admin">${esc(settings.adminLinkLabel || 'Panou administrare')}</a></span>
      </div>
    </div>
    <div class="flag" aria-hidden="true"><span></span><span></span><span></span></div>
  </footer>`;
}

function buildSearchIndex(content) {
  const settings = content.settings || {};
  const collections = content.collections || {};
  const pages = (content.pages || []).filter((p) => p.visible !== false);
  const index = [];
  const push = (item) => {
    if (!item.title) return;
    index.push({
      title: stripHtml(item.title).slice(0, 140),
      category: item.category || 'Pagină',
      url: item.url || '/',
      keywords: stripHtml(item.keywords || '').slice(0, 400)
    });
  };
  for (const p of pages) {
    if (p.slug === 'home') continue;
    const text = (p.sections || [])
      .filter((s) => s.visible !== false)
      .map((s) => [s.title, s.heading, s.lead, s.subtitle, s.eyebrow].filter(Boolean).join(' '))
      .join(' ');
    push({ title: p.title, category: 'Pagină', url: `/${p.slug}`, keywords: `${p.seoDescription || ''} ${text}` });
  }
  for (const d of (collections.departments || []).filter((x) => x.visible !== false)) {
    push({ title: d.name, category: 'Secție', url: `/sectii#${d.id}`, keywords: `${d.shortName || ''} ${d.badge || ''} ${d.summary || ''} ${(d.domains || []).join(' ')} ${(d.services || []).join(' ')}` });
  }
  for (const doc of (collections.doctors || []).filter((x) => x.visible !== false)) {
    push({ title: `${doc.name} — ${doc.role || ''}`, category: 'Medic', url: '/medici', keywords: `${doc.role || ''} ${doc.bio || ''} ${doc.schedule || ''}` });
  }
  for (const doc of (collections.transparencyDocs || []).filter((x) => x.visible !== false)) {
    push({ title: doc.title, category: 'Transparență', url: '/transparenta', keywords: `${doc.badge || ''} ${doc.readerMeta || ''} ${doc.meta || ''}` });
  }
  if (settings.bookingUrl) {
    push({ title: 'Programare Online (Portal Extern)', category: 'Extern', url: settings.bookingUrl, keywords: 'programare medic consultatie online' });
  }
  return index.slice(0, 150);
}

function renderDocument({
  content,
  page,
  activePath = '/',
  preview = false,
  previewLabel = '',
  statusCode = 200,
  titleOverride = '',
  descriptionOverride = '',
  bodyHtml = ''
}) {
  const settings = content.settings || {};
  const navigation = content.navigation || {};
  const isHome = page.slug === 'home';
  const title = titleOverride || page.seoTitle || (isHome ? (settings.defaultSeoTitle || settings.fullTitle) : `${page.title} — ${settings.fullTitle}`);
  const description = descriptionOverride || page.seoDescription || settings.defaultSeoDescription || '';
  const ctx = { settings, data: content, page };
  const sectionsHtml = bodyHtml || renderPageSections(page, ctx);
  const previewBanner = preview
    ? `<div class="preview-banner" role="status"><strong>Previzualizare</strong> — ${esc(previewLabel || 'aceasta este o ciornă, nu este vizibilă publicului.')} <a href="/admin">Înapoi la panoul de administrare</a></div>`
    : '';
  const boot = {
    bookingUrl: settings.bookingUrl || '',
    bookingLabel: settings.bookingLabel || 'Programare online',
    page: { slug: page.slug, title: page.title },
    a11yKey: A11Y_STORAGE_KEY,
    searchIndex: buildSearchIndex(content)
  };

  return `<!DOCTYPE html>
<html lang="ro">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${esc(title)}</title>
  <meta name="description" content="${escapeAttr(description)}">
  <meta property="og:title" content="${escapeAttr(title)}">
  <meta property="og:description" content="${escapeAttr(description)}">
  <meta property="og:type" content="website">
  <meta name="robots" content="${preview ? 'noindex, nofollow' : 'index, follow'}">
  <link rel="icon" type="image/svg+xml" href="/styles/svgs/Union.svg">
  <link rel="stylesheet" href="/styles/style.css">
  ${headScripts()}
</head>
<body${preview ? ' class="is-preview"' : ''}>
  <a class="skip-link" href="#main-content">Sari la conținutul principal</a>
  ${previewBanner}
  ${renderTopbar(settings, navigation)}
  ${renderHeader(settings, navigation, activePath, content)}

  <main id="main-content">
${sectionsHtml}
  </main>

  ${renderAccessibility()}

  ${renderFooter(settings, navigation)}

  <div id="modalHost"></div>
  <script type="application/json" id="src-boot">${escapeJsonForScript(boot)}</script>
  <script src="/scripts/a11y.js" defer></script>
  <script src="/scripts/main.js" defer></script>
</body>
</html>`;
}

function renderNotFoundPage(content, { path = '', preview = false } = {}) {
  const home = (content.pages || []).find((p) => p.slug === 'home') || { slug: 'home', title: 'Acasă', sections: [] };
  const bodyHtml = `
    <section class="page-hero">
      <div class="container">
        <nav class="breadcrumbs" aria-label="Breadcrumb"><a href="/">Acasă</a><span aria-hidden="true">/</span><span aria-current="page">Pagina nu a fost găsită</span></nav>
        <span class="eyebrow">EROARE 404</span>
        <h1>Pagina nu a fost <em>găsită.</em></h1>
        <p class="lead">Adresa${path ? ` „${esc(path)}”` : ''} nu există sau a fost mutată. Puteți reveni la prima pagină sau folosi căutarea din meniu.</p>
        <div class="hero-buttons" style="margin-top:22px;">
          <a class="btn primary" href="/">Înapoi la prima pagină</a>
          <a class="btn outline-blue" href="/contact">Contactează-ne</a>
        </div>
      </div>
    </section>`;
  return renderDocument({
    content,
    page: home,
    activePath: '',
    preview,
    titleOverride: 'Pagina nu a fost găsită — ' + (content.settings?.fullTitle || 'IMSP SR Criuleni'),
    descriptionOverride: 'Pagina solicitată nu există pe site-ul IMSP Spitalul Raional Criuleni.',
    bodyHtml
  });
}

module.exports = { renderDocument, renderNotFoundPage, buildSearchIndex, A11Y_STORAGE_KEY };
