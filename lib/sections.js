'use strict';

const { escapeHtml, escapeAttr, safeUrl, phoneToTel, normalizeHexColor, cleanText, slugify, HttpError } = require('./util');
const { sanitizeHtml, sanitizeInline, stripHtml } = require('./sanitize');
const { medicalIcon, MEDICAL_ICON_OPTIONS } = require('./icons');
const { migrateContent } = require('./content-migration');

const esc = escapeHtml;

const SETTING_TOKEN_KEYS = [
  'institutionName', 'institutionSub', 'fullTitle', 'bookingUrl', 'bookingLabel', 'emergencyBadge',
  'phoneAdmin', 'phoneInternare', 'phoneUrgenta', 'email', 'address', 'audienceHours'
];

const RESERVED_SLUGS = ['admin', 'api', 'preview', 'uploads', 'styles', 'scripts', 'favicon.ico', 'robots.txt', 'sitemap.xml'];

const BADGE_CLASSES = [
  { value: 'blue', label: 'Albastru' },
  { value: 'green', label: 'Verde' },
  { value: 'amber', label: 'Galben/Amber' },
  { value: 'red', label: 'Roșu' },
  { value: 'gray', label: 'Gri' }
];

// ---------------------------------------------------------------------------
// Field helpers
// ---------------------------------------------------------------------------
const f = {
  text: (key, label, extra = {}) => ({ key, label, type: 'text', ...extra }),
  textarea: (key, label, extra = {}) => ({ key, label, type: 'textarea', ...extra }),
  html: (key, label, extra = {}) => ({ key, label, type: 'html', ...extra }),
  inlineHtml: (key, label, extra = {}) => ({ key, label, type: 'inlineHtml', ...extra }),
  url: (key, label, extra = {}) => ({ key, label, type: 'url', ...extra }),
  image: (key, label, extra = {}) => ({ key, label, type: 'image', ...extra }),
  file: (key, label, extra = {}) => ({ key, label, type: 'file', ...extra }),
  boolean: (key, label, extra = {}) => ({ key, label, type: 'boolean', ...extra }),
  number: (key, label, extra = {}) => ({ key, label, type: 'number', ...extra }),
  select: (key, label, options, extra = {}) => ({ key, label, type: 'select', options, ...extra }),
  color: (key, label, extra = {}) => ({ key, label, type: 'color', ...extra }),
  list: (key, label, extra = {}) => ({ key, label, type: 'list', ...extra }),
  objectList: (key, label, itemFields, extra = {}) => ({ key, label, type: 'objectList', itemFields, ...extra }),
  table: (key, label, extra = {}) => ({ key, label, type: 'table', ...extra }),
  anchor: () => ({ key: 'anchor', label: 'Ancoră URL (id)', type: 'text', placeholder: 'ex. despre', help: 'Identificator opțional pentru linkuri directe, ex. /pagina#ancora. Doar litere mici, cifre și cratime.' })
};

const BUTTON_FIELDS = (prefix = '') => [
  f.text('label', 'Text buton'),
  f.url('url', 'Link (URL)', { placeholder: '/sectii sau @booking' }),
  f.select('style', 'Stil', [
    { value: 'primary', label: 'Principal (albastru)' },
    { value: 'primary sm', label: 'Principal mic' },
    { value: 'outline-blue', label: 'Contur albastru' },
    { value: 'outline-blue sm', label: 'Contur albastru mic' },
    { value: 'light', label: 'Deschis (pentru hero)' },
    { value: 'outline', label: 'Contur deschis (pentru hero)' }
  ])
];

const HEADING_FIELDS = () => [
  f.text('eyebrow', 'Supra-titlu (eyebrow)', { placeholder: 'ex. DESPRE INSTITUȚIE' }),
  f.text('title', 'Titlu', { placeholder: 'Partea simplă a titlului' }),
  f.text('titleEm', 'Titlu — parte evidențiată', { placeholder: 'Partea scrisă cu italic' }),
  f.textarea('lead', 'Text introductiv', { rows: 2 })
];

// ---------------------------------------------------------------------------
// Token + URL resolution
// ---------------------------------------------------------------------------
function resolveTokens(text, settings) {
  const str = String(text ?? '');
  if (!str || str.indexOf('{') === -1) return str;
  return str.replace(/\{([a-zA-Z][a-zA-Z0-9]*)\}/g, (m, key) => {
    if (SETTING_TOKEN_KEYS.includes(key) && settings && settings[key] != null) return String(settings[key]);
    return m;
  });
}

function resolveTokenHref(token, settings) {
  const s = settings || {};
  switch (token) {
    case '@booking': return s.bookingUrl || '';
    case '@phoneAdmin': return s.phoneAdmin ? `tel:${phoneToTel(s.phoneAdmin)}` : '';
    case '@phoneInternare': return s.phoneInternare ? `tel:${phoneToTel(s.phoneInternare)}` : '';
    case '@phoneUrgenta': return s.phoneUrgenta ? `tel:${phoneToTel(s.phoneUrgenta)}` : '';
    case '@email': return s.email ? `mailto:${s.email}` : '';
    case '@address': return '/contact';
    case '@emergency': return '/contact';
    case '@text': return '';
    default: return '';
  }
}

function resolveHref(url, settings) {
  const raw = String(url ?? '').trim();
  if (!raw) return '';
  if (raw.startsWith('@')) return resolveTokenHref(raw, settings);
  return safeUrl(raw, { allowRelative: true, allowHash: true });
}

function resolveHtml(rawHtml, settings, { inline = false } = {}) {
  let out = resolveTokens(String(rawHtml ?? ''), settings);
  out = out.replace(/(href|src)\s*=\s*"@([a-zA-Z]+)"/g, (m, attr, key) => {
    const href = resolveTokenHref(`@${key}`, settings);
    return href ? `${attr}="${escapeAttr(href)}"` : `${attr}="#"`;
  });
  return inline ? sanitizeInline(out) : sanitizeHtml(out);
}

// ---------------------------------------------------------------------------
// Shared render helpers
// ---------------------------------------------------------------------------
function buttonHtml(btn, settings, fallbackStyle = 'primary') {
  if (!btn || !btn.label) return '';
  const href = resolveHref(btn.url, settings);
  const style = /^(primary|primary sm|outline-blue|outline-blue sm|light|outline|outline sm)$/.test(btn.style || '') ? btn.style : fallbackStyle;
  const label = esc(resolveTokens(btn.label, settings));
  if (!href) return `<span class="btn ${style}" aria-disabled="true">${label}</span>`;
  const external = /^https?:\/\//i.test(href);
  return `<a class="btn ${style}" href="${escapeAttr(href)}"${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>${label}</a>`;
}

function headingHtml(s, settings, rightHtml = '') {
  const eyebrow = s.eyebrow ? `<span class="eyebrow blue">${esc(resolveTokens(s.eyebrow, settings))}</span>` : '';
  const title = s.title || s.titleEm
    ? `<h2>${s.title ? `<span>${esc(resolveTokens(s.title, settings))}</span>` : ''}${s.title && s.titleEm ? ' ' : ''}${s.titleEm ? `<em>${esc(resolveTokens(s.titleEm, settings))}</em>` : ''}</h2>`
    : '';
  if (!eyebrow && !title) return '';
  const right = rightHtml || (s.lead ? `<p>${esc(resolveTokens(s.lead, settings))}</p>` : '');
  return `<div class="section-heading"><div>${eyebrow}${title}</div>${right}</div>`;
}

function headingLinkHtml(s, settings) {
  if (!s.linkLabel) return '';
  const href = resolveHref(s.linkUrl, settings);
  if (!href) return '';
  const external = /^https?:\/\//i.test(href);
  return `<a class="text-link" href="${escapeAttr(href)}"${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>${esc(resolveTokens(s.linkLabel, settings))}</a>`;
}

function renderButtonRow(buttons, settings, fallbackStyle = 'primary') {
  const list = Array.isArray(buttons) ? buttons.filter((b) => b && b.label) : [];
  if (!list.length) return '';
  return `<div class="about-actions">${list.map((b) => buttonHtml(b, settings, fallbackStyle)).join('')}</div>`;
}

function renderStats(stats, settings) {
  const list = Array.isArray(stats) ? stats.filter((x) => x && (x.value || x.label)) : [];
  if (!list.length) return '';
  return `<div class="stats">${list.map((x) => `<div><b>${esc(resolveTokens(x.value, settings))}</b><small>${esc(resolveTokens(x.label, settings))}</small></div>`).join('')}</div>`;
}

function sectionOpen(s, baseClass = 'section') {
  const cls = [baseClass, s.muted ? 'section-muted' : '', s.container === false ? '' : 'container'].filter(Boolean).join(' ');
  return `<section class="${cls}"${s.anchor ? ` id="${escapeAttr(s.anchor)}"` : ''}>`;
}

function filterPillsHtml(group, pills) {
  return `<div class="filter-pills" data-filter-group="${esc(group)}" role="group" aria-label="Filtrează lista">${pills.map((p, i) => `<button type="button" class="pill-btn${i === 0 ? ' active' : ''}" data-filter-value="${escapeAttr(p.value)}">${esc(p.label)}</button>`).join('')}</div>`;
}

function searchBoxHtml(group, placeholder) {
  return `<div class="inline-search"><input type="search" data-filter-search="${esc(group)}" placeholder="${escapeAttr(placeholder)}" aria-label="${escapeAttr(placeholder)}"></div>`;
}

function emptyStateHtml(group, text) {
  return `<p data-filter-empty="${esc(group)}" class="filter-empty" hidden>${esc(text)}</p>`;
}

const filterBadge = (cls) => (/^(blue|green|amber|red|gray)$/.test(cls || '') ? cls : 'blue');
const clip = (v, n) => String(v ?? '').slice(0, n);

// ---------------------------------------------------------------------------
// Section renderers
// ---------------------------------------------------------------------------
const HERO_GRADIENT = 'linear-gradient(105deg, rgba(0,22,66,.95) 0%, rgba(1,51,140,.88) 48%, rgba(1,51,140,.55) 100%)';

function renderHero(s, ctx) {
  const { settings } = ctx;
  const img = safeUrl(s.backgroundImage, { allowHash: false });
  const style = img ? ` style="background-image:${HERO_GRADIENT},url('${escapeAttr(img)}')"` : '';
  const buttons = Array.isArray(s.buttons) ? s.buttons.map((b) => buttonHtml(b, settings, 'light')).join('') : '';
  return `
    <section class="hero"${style}>
      <div class="container hero-content">
        ${s.eyebrow ? `<span class="eyebrow">${esc(resolveTokens(s.eyebrow, settings))}</span>` : ''}
        <h1><span>${esc(resolveTokens(s.title, settings))}</span>${s.titleEm ? `<br><em>${esc(resolveTokens(s.titleEm, settings))}</em>` : ''}</h1>
        ${s.subtitle ? `<p>${esc(resolveTokens(s.subtitle, settings))}</p>` : ''}
        ${buttons ? `<div class="hero-buttons">${buttons}</div>` : ''}
        ${renderStats(s.stats, settings).replace('class="stats"', 'class="stats hero-quick-stats"')}
      </div>
    </section>`;
}

function renderPageHero(s, ctx) {
  const { settings } = ctx;
  const crumbs = Array.isArray(s.breadcrumbs) ? s.breadcrumbs.filter((b) => b && b.label) : [];
  const crumbsHtml = crumbs.length
    ? `<nav class="breadcrumbs" aria-label="Breadcrumb">${crumbs.map((b, i) => {
      const href = b.url ? resolveHref(b.url, settings) : '';
      const part = href && i < crumbs.length - 1 ? `<a href="${escapeAttr(href)}">${esc(resolveTokens(b.label, settings))}</a>` : `<span${i === crumbs.length - 1 ? ' aria-current="page"' : ''}>${esc(resolveTokens(b.label, settings))}</span>`;
      return `${i > 0 ? '<span aria-hidden="true">/</span>' : ''}${part}`;
    }).join('')}</nav>`
    : '';
  return `
    <section class="page-hero"${s.anchor ? ` id="${escapeAttr(s.anchor)}"` : ''}>
      <div class="container">
        ${crumbsHtml}
        ${s.eyebrow ? `<span class="eyebrow">${esc(resolveTokens(s.eyebrow, settings))}</span>` : ''}
        <h1>${s.title ? `<span>${esc(resolveTokens(s.title, settings))}</span>` : ''}${s.title && s.titleEm ? ' ' : ''}${s.titleEm ? `<em>${esc(resolveTokens(s.titleEm, settings))}</em>` : ''}</h1>
        ${s.lead ? `<p class="lead">${esc(resolveTokens(s.lead, settings))}</p>` : ''}
      </div>
    </section>`;
}

function renderQuickLinks(s, ctx) {
  const { settings } = ctx;
  const items = Array.isArray(s.items) ? s.items.filter((it) => it && it.title) : [];
  if (!items.length) return '';
  return `
    <section class="quick container" aria-label="Acces rapid"${s.anchor ? ` id="${escapeAttr(s.anchor)}"` : ''}>
      ${items.map((it) => {
        const href = resolveHref(it.url, settings) || '#';
        const external = /^https?:\/\//i.test(href);
        return `<a href="${escapeAttr(href)}"${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>
          <span class="quick-icon${it.urgent ? ' urgent' : ''}">${medicalIcon(it.icon || 'cross')}</span>
          <span><b>${esc(resolveTokens(it.title, settings))}</b><small>${esc(resolveTokens(it.subtitle, settings))}</small></span>
          <strong aria-hidden="true">↗</strong>
        </a>`;
      }).join('')}
    </section>`;
}

function renderPhotoSplit(s, ctx) {
  const { settings } = ctx;
  const img = safeUrl(s.image, { allowHash: false });
  const captionText = resolveTokens(`${s.captionLabel || ''} ${s.captionTitle || ''}`, settings).trim();
  const altText = captionText || settings.fullTitle || 'IMSP Spitalul Raional Criuleni';
  const photo = `<div class="about-photo${img ? '' : ' default-photo'}">
      ${img ? `<img class="about-photo-img" src="${escapeAttr(img)}" alt="${escapeAttr(altText)}" loading="lazy" decoding="async">` : ''}
      ${s.captionLabel || s.captionTitle ? `<div class="photo-caption">${s.captionLabel ? `<span>${esc(resolveTokens(s.captionLabel, settings))}</span>` : ''}${s.captionTitle ? `<b>${esc(resolveTokens(s.captionTitle, settings))}</b>` : ''}</div>` : ''}
    </div>`;
  const paragraphs = (Array.isArray(s.paragraphs) ? s.paragraphs : []).filter(Boolean).map((p) => `<p>${esc(resolveTokens(p, settings))}</p>`).join('');
  const bullets = (Array.isArray(s.bullets) ? s.bullets : []).filter(Boolean);
  const bulletsHtml = bullets.length ? `<ul class="check-list">${bullets.map((b) => `<li>✓ ${esc(resolveTokens(b, settings))}</li>`).join('')}</ul>` : '';
  const copy = `<div class="about-copy">
      ${s.number ? `<span class="number">${esc(resolveTokens(s.number, settings))}</span>` : ''}
      ${s.heading ? `<h3>${esc(resolveTokens(s.heading, settings))}</h3>` : ''}
      ${paragraphs}
      ${bulletsHtml}
      ${renderButtonRow(s.buttons, settings, 'primary sm')}
      ${renderStats(s.stats, settings)}
    </div>`;
  return `
    ${sectionOpen(s)}
      <div class="about-grid${s.reverse ? ' reverse' : ''}">
        ${s.reverse ? copy + photo : photo + copy}
      </div>
    </section>`;
}

const DEPT_PILLS = [
  { value: 'urgenta', label: 'Camera de Gardă & ATI' },
  { value: 'terapie', label: 'Terapie, Infecțioase & Reabilitare' },
  { value: 'chirurgie', label: 'Chirurgie' },
  { value: 'mama-copil', label: 'Obstetrică & Pediatrie' },
  { value: 'ambulatoriu', label: 'Consultativă' },
  { value: 'paraclinic', label: 'Diagnostic, Laborator & Transfuzie' }
];

function deptCardHtml(d) {
  return `<a class="department" href="/sectii#${encodeURIComponent(d.id)}">
      <span class="dept-symbol" aria-hidden="true">${medicalIcon(d.icon || 'cross')}</span>
      <h3>${esc(d.name)}</h3>
      <p>${esc(d.summary)}</p>
      <div class="dept-meta">
        <span>${esc(d.hours)}</span>
        <span class="badge ${filterBadge(d.badgeClass)}">${esc(d.badge)}</span>
      </div>
      <span class="arrow" aria-hidden="true">↗</span>
    </a>`;
}

function renderDepartments(s, ctx) {
  const { settings, data } = ctx;
  const all = (data.collections.departments || []).filter((d) => d.visible !== false);
  if (!all.length) return '';
  if (s.mode === 'all') {
    const hasFilter = s.filterable !== false;
    const pills = [{ value: 'all', label: `Toate (${all.length})` }, ...DEPT_PILLS];
    const toolbar = hasFilter
      ? `<div class="toolbar">${filterPillsHtml('depts', pills)}${s.showSearch ? searchBoxHtml('depts', 'Caută secție, afecțiune sau serviciu...') : ''}</div>`
      : '';
    const cards = all.map((d, i) => renderDeptFullCardSafe(d, i, settings)).join('');
    return `
      ${sectionOpen(s)}
        ${toolbar}
        <div class="dept-detail-grid">${cards}</div>
        ${hasFilter ? emptyStateHtml('depts', 'Nu am găsit nicio secție care să corespundă criteriilor selectate.') : ''}
      </section>`;
  }
  const head = headingHtml(s, settings, headingLinkHtml(s, settings));
  return `
    ${sectionOpen(s)}
      ${head}
      <div class="department-grid">${all.map(deptCardHtml).join('')}</div>
    </section>`;
}

function renderDeptFullCardSafe(d, index, settings) {
  const domainHeading = d.id === 'consultativa' ? 'Specialități medicale disponibile (13)' : 'Principalele domenii de activitate';
  const servicesHeading = d.id === 'transfuzie' ? 'Servicii și activități desfășurate' : 'Servicii medicale acordate';
  const bookingUrl = resolveHref('@booking', settings);
  return `<article class="dept-detail-card dept-full-card" id="${escapeAttr(d.id)}" data-filter-item="depts" data-category="${escapeAttr(d.category || '')}">
      <div class="dept-detail-head">
        <div>
          <span class="badge ${filterBadge(d.badgeClass)}">${esc(`${d.number || ''} • ${d.badge || ''}`.replace(/^ • /, ''))}</span>
          <h3>${esc(d.name)}</h3>
        </div>
        <span class="dept-symbol" aria-hidden="true">${medicalIcon(d.icon || 'cross')}</span>
      </div>
      <p class="dept-summary">${esc(d.summary)}</p>
      <p class="dept-approach">${esc(d.approach)}</p>
      <div class="dept-info-row">
        <div><small>Program / Capacitate</small><strong>${esc(d.capacity)}</strong></div>
        <div><small>Regim activitate</small><strong>${esc(d.hours)}</strong></div>
        <div><small>${d.phone ? 'Telefon / Locație' : 'Locație'}</small><strong>${esc([d.phone, d.location].filter(Boolean).join(' • '))}</strong></div>
      </div>
      <div class="dept-columns">
        <div class="dept-block"><h4>${esc(domainHeading)}</h4><ul>${(d.domains || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>
        <div class="dept-block"><h4>${esc(servicesHeading)}</h4><ul>${(d.services || []).map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>
      </div>
      <div class="dept-team-mission">
        <div><h4>Echipa medicală</h4><p>${esc(d.team)}</p></div>
        <div><h4>Misiunea secției</h4><p>${esc(d.mission)}</p></div>
      </div>
      <div class="dept-detail-foot">
        ${d.phone ? `<span class="dept-foot-note">Telefon intern: <strong>${esc(d.phone)}</strong></span>` : ''}
        ${bookingUrl ? `<a class="btn primary sm" href="${escapeAttr(bookingUrl)}" target="_blank" rel="noopener noreferrer" data-booking-link>Programare online ↗</a>` : ''}
      </div>
    </article>`;
}

const DOCTOR_PILLS = [
  { value: 'terapie', label: 'Terapie, Infecțioase & Reabilitare' },
  { value: 'chirurgie', label: 'Chirurgie' },
  { value: 'urgenta', label: 'Camera de Gardă & ATI' },
  { value: 'mama-copil', label: 'Obstetrică & Pediatrie' },
  { value: 'diagnostic', label: 'Imagistică, Laborator & Transfuzie' },
  { value: 'ambulatoriu', label: 'Secția Consultativă' }
];

function doctorAvatarHtml(doc) {
  const photo = safeUrl(doc.photo, { allowHash: false });
  const initials = esc(doc.initials || '');
  if (photo) {
    return `<div class="avatar avatar-stack" aria-hidden="true"><span class="avatar-initials">${initials}</span><img class="doctor-photo" src="${escapeAttr(photo)}" alt="" width="56" height="56" loading="lazy" decoding="async" data-doctor-photo></div>`;
  }
  return `<div class="avatar avatar-initials" aria-hidden="true">${initials}</div>`;
}

function doctorCardHtml(doc, { filterable = false, ctaStyle = 'text-link', bookingUrl = '' } = {}) {
  const cta = bookingUrl
    ? ctaStyle === 'btn'
      ? `<a class="btn primary sm" href="${escapeAttr(bookingUrl)}" target="_blank" rel="noopener noreferrer" data-booking-link>Programează online ↗</a>`
      : `<a class="text-link" href="${escapeAttr(bookingUrl)}" target="_blank" rel="noopener noreferrer" data-booking-link>Programează consultație ↗</a>`
    : '';
  return `<article class="doctor-card"${filterable ? ` data-filter-item="doctors" data-category="${escapeAttr(doc.category || '')}"` : ''}>
      <div class="doctor-head">
        ${doctorAvatarHtml(doc)}
        <div>
          <h3>${esc(doc.name)}</h3>
          <div class="doctor-role">${esc(doc.role)}</div>
        </div>
      </div>
      <p>${esc(doc.bio)}</p>
      <div class="doctor-meta">
        <span>${esc(doc.schedule)}</span>
        ${cta}
      </div>
    </article>`;
}

function renderDoctors(s, ctx) {
  const { settings, data } = ctx;
  const all = (data.collections.doctors || []).filter((d) => d.visible !== false);
  if (!all.length) return '';
  const bookingUrl = resolveHref('@booking', settings);
  if (s.mode === 'all') {
    const hasFilter = s.filterable !== false;
    const toolbar = hasFilter
      ? `<div class="toolbar">${filterPillsHtml('doctors', [{ value: 'all', label: 'Toți medicii' }, ...DOCTOR_PILLS])}${s.showSearch ? searchBoxHtml('doctors', 'Caută medic sau specialitate...') : ''}</div>`
      : '';
    return `
      ${sectionOpen(s)}
        ${toolbar}
        <div class="doctor-grid three-col">${all.map((d) => doctorCardHtml(d, { filterable: hasFilter, ctaStyle: 'btn', bookingUrl })).join('')}</div>
        ${hasFilter ? emptyStateHtml('doctors', 'Nu am găsit niciun medic pentru căutarea introdusă.') : ''}
      </section>`;
  }
  const limit = Number(s.limit) > 0 ? Number(s.limit) : 4;
  const list = all.slice(0, limit);
  return `
    ${sectionOpen(s)}
      ${headingHtml(s, settings, headingLinkHtml(s, settings))}
      <div class="doctor-grid">${list.map((d) => doctorCardHtml(d, { filterable: false, ctaStyle: 'text-link', bookingUrl })).join('')}</div>
    </section>`;
}

const DOC_PILLS = [
  { value: 'achizitii', label: 'Achiziții Publice' },
  { value: 'financiar', label: 'Rapoarte Financiare' },
  { value: 'cariere', label: 'Posturi Vacante' },
  { value: 'regulamente', label: 'Acte Normative' },
  { value: 'donatii', label: 'Donații & Parteneriate' }
];

function renderDocuments(s, ctx) {
  const { settings, data } = ctx;
  const docs = (data.collections.transparencyDocs || []).filter((d) => d.visible !== false);
  const hasFilter = s.showFilters !== false;
  const toolbar = hasFilter
    ? `<div class="toolbar">${filterPillsHtml('docs', [{ value: 'all', label: 'Toate documentele' }, ...DOC_PILLS])}${s.showSearch !== false ? searchBoxHtml('docs', 'Caută document, an, post...') : ''}</div>`
    : '';
  const items = docs.map((doc) => {
    const bodyHtml = resolveHtml(doc.body || '', settings);
    const fileHref = safeUrl(doc.fileUrl, { allowHash: false });
    const download = fileHref
      ? `<a class="btn primary sm" href="${escapeAttr(fileHref)}" target="_blank" rel="noopener noreferrer"${fileHref.startsWith('/uploads/') ? ` download="${escapeAttr(doc.fileName || 'document')}"` : ''}>Descarcă fișierul${doc.fileName ? ` (${esc(doc.fileName)})` : ''}</a>`
      : '';
    return `<article class="doc-item" data-filter-item="docs" data-category="${escapeAttr(doc.category || '')}">
        <div>
          <h3>${esc(doc.title)}</h3>
          <div class="doc-meta">
            <span class="badge ${filterBadge(doc.badgeClass)}">${esc(doc.badge)}</span>
            <span>${esc(doc.date)}</span>
            <span>${esc(doc.meta)}</span>
          </div>
        </div>
        <div class="doc-actions">
          ${download}
          ${bodyHtml ? `<button type="button" class="btn outline-blue sm reader-trigger"
            data-reader-title="${escapeAttr(doc.title)}"
            data-reader-meta="${escapeAttr(doc.readerMeta || doc.badge)}"
            data-reader-body="${escapeAttr(bodyHtml)}">Vizualizează rezumatul →</button>` : ''}
        </div>
      </article>`;
  }).join('');
  return `
    ${sectionOpen(s)}
      ${toolbar}
      <div class="doc-list">${items}</div>
      ${hasFilter ? emptyStateHtml('docs', 'Nu există documente care să corespundă căutării.') : ''}
    </section>`;
}

function renderDetailCards(s, ctx) {
  const { settings } = ctx;
  const cards = Array.isArray(s.cards) ? s.cards.filter((c) => c && (c.title || c.html)) : [];
  const cardHtml = cards.map((c) => {
    const body = resolveHtml(c.html || '', settings);
    const list = (Array.isArray(c.list) ? c.list : []).filter(Boolean);
    const footer = c.footerNote || c.footerLabel
      ? `<div class="dept-detail-foot">
          <span>${esc(resolveTokens(c.footerNote || '', settings))}</span>
          ${buttonHtml({ label: c.footerLabel, url: c.footerUrl, style: 'primary sm' }, settings, 'primary sm')}
        </div>`
      : '';
    return `<article class="dept-detail-card"${c.id ? ` id="${escapeAttr(slugify(c.id, ''))}"` : ''}>
        ${c.badge ? `<span class="badge ${filterBadge(c.badgeClass)}">${esc(resolveTokens(c.badge, settings))}</span>` : ''}
        <h3>${esc(resolveTokens(c.title, settings))}</h3>
        ${body}
        ${list.length ? `<ul class="detail-list">${list.map((li) => `<li>${esc(resolveTokens(li, settings))}</li>`).join('')}</ul>` : ''}
        ${c.note ? `<p class="detail-note">${esc(resolveTokens(c.note, settings))}</p>` : ''}
        ${footer}
      </article>`;
  }).join('');
  return `
    ${sectionOpen(s)}
      ${headingHtml(s, settings, headingLinkHtml(s, settings))}
      <div class="dept-detail-grid">${cardHtml}</div>
    </section>`;
}

function renderTable(s, ctx) {
  const { settings } = ctx;
  const columns = (Array.isArray(s.columns) ? s.columns : []).map((c) => resolveTokens(c, settings));
  const rows = (Array.isArray(s.rows) ? s.rows : []).filter(Array.isArray);
  const width = Math.max(columns.length, ...rows.map((r) => r.length), 1);
  const head = `<tr>${Array.from({ length: width }, (_, i) => `<th>${esc(columns[i] ?? '')}</th>`).join('')}</tr>`;
  const body = rows.map((row) => `<tr>${Array.from({ length: width }, (_, i) => `<td>${resolveHtml(row[i] ?? '', settings, { inline: true })}</td>`).join('')}</tr>`).join('');
  return `
    ${sectionOpen(s)}
      ${headingHtml(s, settings, headingLinkHtml(s, settings))}
      <div class="table-wrap">
        <table class="data-table">
          <thead>${head}</thead>
          <tbody>${body}</tbody>
        </table>
      </div>
      ${s.note ? `<p class="table-note">${esc(resolveTokens(s.note, settings))}</p>` : ''}
    </section>`;
}

function renderAccordion(s, ctx) {
  const { settings } = ctx;
  const items = (Array.isArray(s.items) ? s.items : []).filter((it) => it && it.title);
  if (!items.length) return '';
  const firstOpen = s.firstOpen !== false;
  return `
    ${sectionOpen(s)}
      ${headingHtml(s, settings, headingLinkHtml(s, settings))}
      <div class="accordion">
        ${items.map((it, i) => {
          const open = firstOpen && i === 0;
          const pid = `${s.id}-panel-${i}`;
          const tid = `${s.id}-trigger-${i}`;
          return `<div class="accordion-item${open ? ' open' : ''}">
            <button class="accordion-trigger" type="button" id="${escapeAttr(tid)}" aria-expanded="${open}" aria-controls="${escapeAttr(pid)}">${esc(resolveTokens(it.title, settings))}</button>
            <div class="accordion-panel" id="${escapeAttr(pid)}" role="region" aria-labelledby="${escapeAttr(tid)}">${resolveHtml(it.html || '', settings)}</div>
          </div>`;
        }).join('')}
      </div>
    </section>`;
}

function renderContactGrid(s, ctx) {
  const { settings } = ctx;
  const items = (Array.isArray(s.items) ? s.items : []).filter((it) => it && it.label);
  if (!items.length) return '';
  const html = items.map((it) => {
    const value = resolveTokens(it.value || '', settings);
    let valueHtml = esc(value);
    let note = resolveTokens(it.suffix || '', settings).replace(/^\s*•\s*/, '').trim();
    if (it.linkType === 'phone') {
      const tel = phoneToTel(value);
      if (tel) valueHtml = `<a href="tel:${escapeAttr(tel)}">${esc(value)}</a>`;
    } else if (it.linkType === 'email') {
      if (value) valueHtml = `<a href="mailto:${escapeAttr(value)}">${esc(value)}</a>`;
    }
    const icon = medicalIcon(it.icon || (it.linkType === 'email' ? 'mail' : it.linkType === 'phone' ? 'phone' : 'building'));
    return `<article class="contact-card">
        <span class="contact-card-icon" aria-hidden="true">${icon}</span>
        <div class="contact-card-body">
          <h3 class="contact-card-label">${esc(resolveTokens(it.label, settings))}</h3>
          <p class="contact-card-value">${valueHtml}</p>
          ${note ? `<p class="contact-card-note">${esc(note)}</p>` : ''}
        </div>
      </article>`;
  }).join('');
  return `
    ${sectionOpen(s)}
      ${headingHtml(s, settings, headingLinkHtml(s, settings))}
      <div class="contact-cards" aria-label="Date de contact">${html}</div>
    </section>`;
}

function renderRichText(s, ctx) {
  const { settings } = ctx;
  return `
    ${sectionOpen(s)}
      ${headingHtml(s, settings, headingLinkHtml(s, settings))}
      <div class="rich-content${s.narrow ? ' narrow' : ''}">${resolveHtml(s.html || '', settings)}</div>
    </section>`;
}

function renderGallery(s, ctx) {
  const { settings } = ctx;
  const items = (Array.isArray(s.items) ? s.items : []).filter((it) => it && it.image);
  if (!items.length) return '';
  const cols = s.columns === '2' || Number(s.columns) === 2 ? 2 : s.columns === '4' || Number(s.columns) === 4 ? 4 : 3;
  return `
    ${sectionOpen(s)}
      ${headingHtml(s, settings, headingLinkHtml(s, settings))}
      <div class="gallery-grid cols-${cols}">
        ${items.map((it) => {
          const src = safeUrl(it.image, { allowHash: false });
          if (!src) return '';
          return `<figure>
            <a href="${escapeAttr(src)}" target="_blank" rel="noopener noreferrer"><img src="${escapeAttr(src)}" alt="${escapeAttr(resolveTokens(it.caption || '', settings))}" loading="lazy"></a>
            ${it.caption ? `<figcaption>${esc(resolveTokens(it.caption, settings))}</figcaption>` : ''}
          </figure>`;
        }).join('')}
      </div>
    </section>`;
}

function renderHtml(s, ctx) {
  const { settings } = ctx;
  return `
    ${sectionOpen(s)}
      <div class="rich-content">${resolveHtml(s.html || '', settings)}</div>
    </section>`;
}

// ---------------------------------------------------------------------------
// Section definitions registry
// ---------------------------------------------------------------------------
const SECTION_TYPES = [
  {
    type: 'hero',
    label: 'Banner principal (Hero)',
    description: 'Bannerul mare de sus cu titlu, butoane și statistici.',
    category: 'Prezentare',
    icon: '▣',
    defaults: () => ({
      eyebrow: '', title: 'Titlu principal', titleEm: '', subtitle: '', backgroundImage: '',
      buttons: [{ label: 'Programează o consultație ↗', url: '@booking', style: 'light' }],
      stats: [{ value: '', label: '' }]
    }),
    fields: () => [
      f.text('eyebrow', 'Supra-titlu'),
      f.text('title', 'Titlu', { required: true }),
      f.text('titleEm', 'Titlu — parte evidențiată (italic)'),
      f.textarea('subtitle', 'Subtitlu', { rows: 3 }),
      f.image('backgroundImage', 'Imagine de fundal', { help: 'Opțional. Dacă lipsă, se folosește imaginea implicită a spitalului.' }),
      f.objectList('buttons', 'Butoane', BUTTON_FIELDS(), { itemLabel: 'label' }),
      f.objectList('stats', 'Statistici', [f.text('value', 'Valoare'), f.text('label', 'Etichetă')], { itemLabel: 'value' }),
      f.anchor()
    ],
    render: renderHero
  },
  {
    type: 'pageHero',
    label: 'Titlu pagină (Page Hero)',
    description: 'Antetul paginilor interioare, cu breadcrumbs, titlu și descriere.',
    category: 'Prezentare',
    icon: '▤',
    defaults: () => ({
      eyebrow: '', title: 'Titlu pagină', titleEm: '', lead: '',
      breadcrumbs: [{ label: 'Acasă', url: '/' }, { label: 'Pagină', url: '' }]
    }),
    fields: () => [
      ...HEADING_FIELDS(),
      f.objectList('breadcrumbs', 'Breadcrumbs', [f.text('label', 'Etichetă'), f.text('url', 'Link (URL)')], { itemLabel: 'label', help: 'Ultimul element nu are link.' }),
      f.anchor()
    ],
    render: renderPageHero
  },
  {
    type: 'quickLinks',
    label: 'Acces rapid (carduri scurte)',
    description: 'Bara de 4 carduri de acces rapid de sub banner.',
    category: 'Prezentare',
    icon: '▦',
    defaults: () => ({
      items: [{ icon: 'calendar', title: 'Programare online', subtitle: 'Acces către portalul de programări', url: '@booking', urgent: false }]
    }),
    fields: () => [
      f.objectList('items', 'Carduri', [
        f.select('icon', 'Pictogramă', MEDICAL_ICON_OPTIONS),
        f.text('title', 'Titlu'),
        f.text('subtitle', 'Subtitlu'),
        f.url('url', 'Link (URL)'),
        f.boolean('urgent', 'Evidențiat ca urgență (roșu)')
      ], { itemLabel: 'title' }),
      f.anchor()
    ],
    render: renderQuickLinks
  },
  {
    type: 'photoSplit',
    label: 'Text + imagine (2 coloane)',
    description: 'Bloc cu fotografie și text, statistici, butoane sau listă de avantaje.',
    category: 'Conținut',
    icon: '◧',
    defaults: () => ({
      eyebrow: '', title: '', titleEm: '', lead: '', number: '', heading: 'Titlu bloc', paragraphs: ['Text...'], bullets: [],
      buttons: [], stats: [], image: '', captionLabel: '', captionTitle: '', reverse: false, muted: false, container: true
    }),
    fields: () => [
      f.text('number', 'Număr / etichetă mică', { placeholder: '01 / MISIUNEA NOASTRĂ' }),
      f.text('heading', 'Titlu bloc (h3)'),
      f.textarea('eyebrow', 'Supra-titlu secțiune (opțional)', { rows: 1 }),
      f.text('title', 'Titlu secțiune (opțional)'),
      f.text('titleEm', 'Titlu secțiune — parte evidențiată'),
      f.textarea('lead', 'Text introductiv secțiune', { rows: 2 }),
      f.image('image', 'Imagine'),
      f.text('captionLabel', 'Legendă imagine — etichetă'),
      f.text('captionTitle', 'Legendă imagine — titlu'),
      f.list('paragraphs', 'Paragrafe', { itemLabel: 'Paragraf' }),
      f.list('bullets', 'Listă cu bife (✓)', { itemLabel: 'Element' }),
      f.objectList('buttons', 'Butoane', BUTTON_FIELDS(), { itemLabel: 'label' }),
      f.objectList('stats', 'Statistici', [f.text('value', 'Valoare'), f.text('label', 'Etichetă')], { itemLabel: 'value' }),
      f.boolean('reverse', 'Imaginea în dreapta (text în stânga)'),
      f.boolean('muted', 'Fundal gri-albăstrui (secțiune alternativă)'),
      f.boolean('container', 'Conținut centrat cu margini (container)', { default: true }),
      f.anchor()
    ],
    render: renderPhotoSplit
  },
  {
    type: 'departments',
    label: 'Secții medicale',
    description: 'Afișează toate secțiile medicale din colecția „Secții”: carduri compacte pe pagina principală sau descrieri complete cu filtre.',
    category: 'Colecții',
    icon: '▥',
    defaults: () => ({
      eyebrow: 'STRUCTURA SPITALULUI', title: 'Secții și', titleEm: 'subdiviziuni medicale.', lead: '',
      linkLabel: '', linkUrl: '', mode: 'featured', filterable: true, showSearch: true, muted: false
    }),
    fields: () => [
      ...HEADING_FIELDS(),
      f.text('linkLabel', 'Text link „vezi tot”'),
      f.url('linkUrl', 'Link „vezi tot”'),
      f.select('mode', 'Mod afișare', [
        { value: 'featured', label: 'Carduri compacte (toate secțiile)' },
        { value: 'all', label: 'Toate secțiile — descriere completă' }
      ]),
      f.boolean('filterable', 'Afișează filtre pe categorii (mod „toate”)', { default: true }),
      f.boolean('showSearch', 'Afișează câmpul de căutare (mod „toate”)', { default: true }),
      f.boolean('muted', 'Fundal gri-albăstrui'),
      f.anchor()
    ],
    render: renderDepartments
  },
  {
    type: 'doctors',
    label: 'Echipa medicală',
    description: 'Afișează medicii selectați sau toată echipa, cu filtre și programare.',
    category: 'Colecții',
    icon: '◉',
    defaults: () => ({
      eyebrow: 'ECHIPA MEDICALĂ', title: 'Medici dedicați', titleEm: 'comunității.', lead: '', linkLabel: '', linkUrl: '',
      mode: 'featured', limit: 4, filterable: true, showSearch: true, muted: false
    }),
    fields: () => [
      ...HEADING_FIELDS(),
      f.text('linkLabel', 'Text link „vezi tot”'),
      f.url('linkUrl', 'Link „vezi tot”'),
      f.select('mode', 'Mod afișare', [
        { value: 'featured', label: 'Selecție scurtă (carduri)' },
        { value: 'all', label: 'Toată echipa (cu filtre)' }
      ]),
      f.number('limit', 'Număr maxim de medici (mod selecție)', { min: 1, max: 24, default: 4 }),
      f.boolean('filterable', 'Afișează filtre pe categorii (mod „toate”)', { default: true }),
      f.boolean('showSearch', 'Afișează câmpul de căutare (mod „toate”)', { default: true }),
      f.boolean('muted', 'Fundal gri-albăstrui'),
      f.anchor()
    ],
    render: renderDoctors
  },
  {
    type: 'documents',
    label: 'Listă documente (transparență)',
    description: 'Documente publice cu filtre, rezumat și fișier descărcabil.',
    category: 'Colecții',
    icon: '▤',
    defaults: () => ({ showFilters: true, showSearch: true, muted: false }),
    fields: () => [
      f.boolean('showFilters', 'Afișează filtrele', { default: true }),
      f.boolean('showSearch', 'Afișează căutarea', { default: true }),
      f.boolean('muted', 'Fundal gri-albăstrui'),
      f.anchor()
    ],
    render: renderDocuments
  },
  {
    type: 'cardsGrid',
    label: 'Grilă carduri numerotate',
    description: 'Carduri simple cu număr, titlu, text și link (ex. „Pentru pacienți”, valori).',
    category: 'Conținut',
    icon: '▦',
    defaults: () => ({
      eyebrow: '', title: '', titleEm: '', lead: '', linkLabel: '', linkUrl: '', muted: false,
      cards: [{ number: '01', title: 'Titlu card', text: 'Text card', linkLabel: '', url: '' }]
    }),
    fields: () => [
      ...HEADING_FIELDS(),
      f.text('linkLabel', 'Text link „vezi tot”'),
      f.url('linkUrl', 'Link „vezi tot”'),
      f.objectList('cards', 'Carduri', [
        f.text('number', 'Număr (01, 02...)'),
        f.text('title', 'Titlu'),
        f.textarea('text', 'Text', { rows: 2 }),
        f.text('linkLabel', 'Text link (opțional)'),
        f.url('url', 'Link card (opțional)')
      ], { itemLabel: 'title' }),
      f.boolean('muted', 'Fundal gri-albăstrui'),
      f.anchor()
    ],
    render: renderCardsGrid
  },
  {
    type: 'staffCards',
    label: 'Carduri persoane (conducere / echipă)',
    description: 'Carduri cu inițiale, nume, funcție, descriere și date de contact.',
    category: 'Conținut',
    icon: '◍',
    defaults: () => ({
      eyebrow: 'CONDUCEREA INSTITUȚIEI', title: 'Administrația', titleEm: 'spitalului.', lead: '', muted: false,
      items: [{ initials: 'IV', name: 'Nume Prenume', role: 'Funcție', bio: '', metaLeft: '', metaRight: '', url: '', linkLabel: '' }]
    }),
    fields: () => [
      ...HEADING_FIELDS(),
      f.objectList('items', 'Persoane', [
        f.text('initials', 'Inițiale', { max: 4 }),
        f.text('name', 'Nume'),
        f.text('role', 'Funcție'),
        f.textarea('bio', 'Descriere', { rows: 2 }),
        f.text('metaLeft', 'Meta stânga (ex. audiență)'),
        f.text('metaRight', 'Meta dreapta (ex. telefon)'),
        f.text('linkLabel', 'Text link (opțional)'),
        f.url('url', 'Link (opțional)')
      ], { itemLabel: 'name' }),
      f.boolean('muted', 'Fundal gri-albăstrui'),
      f.anchor()
    ],
    render: renderStaffCards
  },
  {
    type: 'detailCards',
    label: 'Carduri detaliate (2 coloane)',
    description: 'Carduri cu badge, titlu, text, listă, notă și buton.',
    category: 'Conținut',
    icon: '◫',
    defaults: () => ({
      eyebrow: '', title: '', titleEm: '', lead: '', muted: false,
      cards: [{ id: '', badge: '', badgeClass: 'blue', title: 'Titlu', html: '<p>Text...</p>', list: [], note: '', footerNote: '', footerLabel: '', footerUrl: '' }]
    }),
    fields: () => [
      ...HEADING_FIELDS(),
      f.objectList('cards', 'Carduri', [
        f.text('id', 'Ancoră (id)', { placeholder: 'ex. internare' }),
        f.text('badge', 'Etichetă (badge)'),
        f.select('badgeClass', 'Culoare badge', BADGE_CLASSES),
        f.text('title', 'Titlu'),
        f.html('html', 'Text (formatat)'),
        f.list('list', 'Listă cu puncte'),
        f.text('note', 'Notă jos (text simplu)'),
        f.text('footerNote', 'Text subsol card'),
        f.text('footerLabel', 'Text buton subsol'),
        f.url('footerUrl', 'Link buton subsol')
      ], { itemLabel: 'title' }),
      f.boolean('muted', 'Fundal gri-albăstrui'),
      f.anchor()
    ],
    render: renderDetailCards
  },
  {
    type: 'table',
    label: 'Tabel editabil',
    description: 'Tabel simplu cu coloane și rânduri (ex. programul de vizite).',
    category: 'Conținut',
    icon: '▦',
    defaults: () => ({
      eyebrow: '', title: '', titleEm: '', lead: '', muted: false, note: '',
      columns: ['Coloana 1', 'Coloana 2'], rows: [['Valoare 1', 'Valoare 2']]
    }),
    fields: () => [
      ...HEADING_FIELDS(),
      f.table('table', 'Tabel', { help: 'Celulele acceptă formatare simplă (îngroșat, badge etc.).' }),
      f.text('note', 'Notă sub tabel'),
      f.boolean('muted', 'Fundal gri-albăstrui'),
      f.anchor()
    ],
    render: renderTable,
    customNormalize: (props, raw) => ({
      columns: Array.isArray(raw.columns) ? raw.columns.slice(0, 12).map((c) => cleanText(c, 160)) : [],
      rows: Array.isArray(raw.rows) ? raw.rows.slice(0, 200).filter(Array.isArray).map((r) => Array.from({ length: 12 }, (_, i) => sanitizeInline(String(r[i] ?? '').slice(0, 2000)))) : []
    })
  },
  {
    type: 'accordion',
    label: 'Acordeon (întrebări / repere)',
    description: 'Listă pliabilă de întrebări și răspunsuri sau repere istorice.',
    category: 'Conținut',
    icon: '▥',
    defaults: () => ({
      eyebrow: '', title: '', titleEm: '', lead: '', muted: false, firstOpen: true,
      items: [{ title: 'Întrebare', html: '<p>Răspuns...</p>' }]
    }),
    fields: () => [
      ...HEADING_FIELDS(),
      f.objectList('items', 'Elemente', [f.text('title', 'Titlu / întrebare'), f.html('html', 'Conținut')], { itemLabel: 'title' }),
      f.boolean('firstOpen', 'Primul element deschis implicit', { default: true }),
      f.boolean('muted', 'Fundal gri-albăstrui'),
      f.anchor()
    ],
    render: renderAccordion
  },
  {
    type: 'contactGrid',
    label: 'Grilă date de contact',
    description: 'Carduri cu informații de contact; folosiți {phoneAdmin}, {phoneUrgenta}, {email}, {address} etc.',
    category: 'Conținut',
    icon: '☎',
    defaults: () => ({
      eyebrow: '', title: '', titleEm: '', muted: false,
      items: [{ icon: 'phone', label: 'TELEFON', value: '{phoneAdmin}', linkType: 'phone', suffix: '' }]
    }),
    fields: () => [
      ...HEADING_FIELDS(),
      f.objectList('items', 'Date de contact', [
        f.select('icon', 'Pictogramă', MEDICAL_ICON_OPTIONS),
        f.text('label', 'Etichetă'),
        f.text('value', 'Valoare', { help: 'Acceptă {phoneAdmin}, {phoneInternare}, {phoneUrgenta}, {email}, {address}, {audienceHours}.' }),
        f.select('linkType', 'Tip legătură', [
          { value: 'text', label: 'Text simplu' },
          { value: 'phone', label: 'Telefon (tel:)' },
          { value: 'email', label: 'Email (mailto:)' }
        ]),
        f.text('suffix', 'Notă suplimentară (ex. L–V: 08:00 – 16:30)')
      ], { itemLabel: 'label' }),
      f.boolean('muted', 'Fundal gri-albăstrui'),
      f.anchor()
    ],
    render: renderContactGrid
  },
  {
    type: 'richText',
    label: 'Text formatat (rich text)',
    description: 'Bloc liber de text cu formatare (titluri, liste, tabele, linkuri, imagini).',
    category: 'Conținut',
    icon: '¶',
    defaults: () => ({ eyebrow: '', title: '', titleEm: '', muted: false, narrow: false, html: '<p>Text...</p>' }),
    fields: () => [
      ...HEADING_FIELDS(),
      f.html('html', 'Conținut'),
      f.boolean('narrow', 'Lățime redusă (coloană de text)'),
      f.boolean('muted', 'Fundal gri-albăstrui'),
      f.anchor()
    ],
    render: renderRichText
  },
  {
    type: 'gallery',
    label: 'Galerie imagini',
    description: 'Grilă de fotografii cu descrieri.',
    category: 'Media',
    icon: '▦',
    defaults: () => ({ eyebrow: '', title: '', titleEm: '', lead: '', muted: false, columns: '3', items: [{ image: '', caption: '' }] }),
    fields: () => [
      ...HEADING_FIELDS(),
      f.select('columns', 'Coloane', [
        { value: '2', label: '2 coloane' },
        { value: '3', label: '3 coloane' },
        { value: '4', label: '4 coloane' }
      ]),
      f.objectList('items', 'Imagini', [f.image('image', 'Imagine'), f.text('caption', 'Descriere')], { itemLabel: 'caption' }),
      f.boolean('muted', 'Fundal gri-albăstrui'),
      f.anchor()
    ],
    render: renderGallery
  },
  {
    type: 'html',
    label: 'HTML personalizat (avansat)',
    description: 'Fragment HTML filtrat prin sanitizator (pentru utilizatori avansați).',
    category: 'Avansat',
    icon: '</>',
    defaults: () => ({ muted: false, html: '<p>Conținut HTML</p>' }),
    fields: () => [
      f.textarea('html', 'Cod HTML', { rows: 10, help: 'Scripturile, formularele și stilurile inline sunt eliminate automat.' }),
      f.boolean('muted', 'Fundal gri-albăstrui'),
      f.anchor()
    ],
    render: renderHtml
  }
];

const TYPE_MAP = new Map(SECTION_TYPES.map((t) => [t.type, t]));

function renderStaffCards(s, ctx) {
  const { settings } = ctx;
  const items = (Array.isArray(s.items) ? s.items : []).filter((it) => it && it.name);
  if (!items.length) return '';
  const cards = items.map((it) => {
    const href = it.url ? resolveHref(it.url, settings) : '';
    const external = /^https?:\/\//i.test(href);
    const metaRight = href && it.linkLabel
      ? `<a class="text-link" href="${escapeAttr(href)}"${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>${esc(resolveTokens(it.linkLabel, settings))}</a>`
      : (it.metaRight ? `<span>${esc(resolveTokens(it.metaRight, settings))}</span>` : '');
    return `<article class="doctor-card">
        <div class="doctor-head">
          <div class="avatar" aria-hidden="true">${esc(clip(it.initials || '', 4))}</div>
          <div><h3>${esc(resolveTokens(it.name, settings))}</h3><div class="doctor-role">${esc(resolveTokens(it.role, settings))}</div></div>
        </div>
        ${it.bio ? `<p>${esc(resolveTokens(it.bio, settings))}</p>` : ''}
        ${it.metaLeft || metaRight ? `<div class="doctor-meta">${it.metaLeft ? `<span>${esc(resolveTokens(it.metaLeft, settings))}</span>` : ''}${metaRight}</div>` : ''}
      </article>`;
  }).join('');
  return `
    ${sectionOpen(s)}
      ${headingHtml(s, settings, headingLinkHtml(s, settings))}
      <div class="doctor-grid">${cards}</div>
    </section>`;
}

function renderCardsGrid(s, ctx) {
  const { settings } = ctx;
  const cards = (Array.isArray(s.cards) ? s.cards : []).filter((c) => c && (c.title || c.text));
  const html = cards.map((c) => {
    const href = c.url ? resolveHref(c.url, settings) : '';
    const external = /^https?:\/\//i.test(href);
    const inner = `<span>${esc(c.number || '')}</span>
      <h3>${esc(resolveTokens(c.title, settings))}</h3>
      <p>${esc(resolveTokens(c.text, settings))}</p>
      ${c.linkLabel ? `<b>${esc(resolveTokens(c.linkLabel, settings))}</b>` : ''}`;
    if (!href) return `<div class="patient-card">${inner}</div>`;
    return `<a class="patient-card" href="${escapeAttr(href)}"${external ? ' target="_blank" rel="noopener noreferrer"' : ''}>${inner}</a>`;
  }).join('');
  return `
    ${sectionOpen(s)}
      ${headingHtml(s, settings, headingLinkHtml(s, settings))}
      <div class="patient-grid">${html}</div>
    </section>`;
}

// ---------------------------------------------------------------------------
// Rendering entry point
// ---------------------------------------------------------------------------
function renderSection(section, ctx) {
  if (!section || section.visible === false) return '';
  const def = TYPE_MAP.get(section.type);
  if (!def) return '';
  try {
    return def.render(section, ctx);
  } catch (err) {
    console.error(`[sections] Eroare la randarea secțiunii ${section.type} (${section.id}):`, err.message);
    return '';
  }
}

function renderPageSections(page, ctx) {
  return (page.sections || []).map((sec) => renderSection(sec, ctx)).filter(Boolean).join('\n');
}

// ---------------------------------------------------------------------------
// Settings / collections schema (for admin + normalization)
// ---------------------------------------------------------------------------
const SETTINGS_FIELDS = [
  f.text('institutionName', 'Nume scurt instituție', { placeholder: 'IMSP SR CRIULENI', required: true }),
  f.text('institutionSub', 'Subtitlu instituție', { placeholder: 'SPITALUL RAIONAL' }),
  f.text('fullTitle', 'Denumire completă', { required: true }),
  f.image('logoUrl', 'Sigla personalizată', { help: 'Opțional. Dacă lipsește, se folosește sigla oficială.' }),
  f.text('defaultSeoTitle', 'Titlu SEO implicit'),
  f.textarea('defaultSeoDescription', 'Descriere SEO implicită', { rows: 2 }),
  f.url('bookingUrl', 'Link portal programări'),
  f.text('bookingLabel', 'Etichetă programare'),
  f.text('emergencyBadge', 'Text cameră de gardă (badge)'),
  f.text('phoneAdmin', 'Telefon anticameră / secretariat'),
  f.text('phoneInternare', 'Telefon birou internări'),
  f.text('phoneUrgenta', 'Telefon cameră de gardă'),
  f.text('email', 'Email oficial'),
  f.text('address', 'Adresă poștală'),
  f.text('audienceHours', 'Program audiență'),
  f.textarea('footerDescription', 'Descriere subsol', { rows: 2 }),
  f.text('footerCopyright', 'Text copyright'),
  f.text('footerCredits', 'Text credite / parteneri'),
  f.text('adminLinkLabel', 'Text link „Panou administrare”')
];

const COLLECTIONS = {
  departments: {
    label: 'Secții medicale',
    singular: 'Secție',
    description: 'Cele 12 secții și subdiviziuni afișate pe pagina „Secții” și în cardurile de pe prima pagină.',
    defaults: () => ({
      id: '', number: '', name: 'Secție nouă', shortName: '', category: 'terapie', badge: 'Medicină internă', badgeClass: 'blue',
      icon: 'cross', capacity: '', hours: '', phone: '', location: '', summary: '', approach: '', domains: [], services: [], team: '', mission: ''
    }),
    fields: [
      f.text('id', 'Identificator (ancoră)', { required: true, help: 'Litere mici, cifre și cratime. Ex: terapie → /sectii#terapie', placeholder: 'terapie' }),
      f.text('number', 'Număr', { placeholder: '01', max: 6 }),
      f.text('name', 'Denumire completă', { required: true }),
      f.text('shortName', 'Denumire scurtă'),
      f.text('category', 'Categorii filtru', { help: 'Cuvinte din lista: urgenta, terapie, chirurgie, mama-copil, ambulatoriu, paraclinic (separate prin spațiu).' }),
      f.text('badge', 'Etichetă (badge)'),
      f.select('badgeClass', 'Culoare badge', BADGE_CLASSES),
      f.select('icon', 'Pictogramă medicală', MEDICAL_ICON_OPTIONS),
      f.text('capacity', 'Capacitate / paturi'),
      f.text('hours', 'Program / regim'),
      f.text('phone', 'Telefon'),
      f.text('location', 'Locație'),
      f.textarea('summary', 'Rezumat', { rows: 3 }),
      f.textarea('approach', 'Abordare / descriere', { rows: 3 }),
      f.list('domains', 'Domenii de activitate'),
      f.list('services', 'Servicii medicale acordate'),
      f.textarea('team', 'Echipa medicală', { rows: 2 }),
      f.textarea('mission', 'Misiunea secției', { rows: 2 })
    ]
  },
  doctors: {
    label: 'Medici',
    singular: 'Medic',
    description: 'Echipa medicală afișată pe pagina „Medici” și pe prima pagină. Fotografia este opțională; fără fotografie se afișează automat avatarul cu inițiale.',
    defaults: () => ({ id: '', initials: '', name: 'Dr. Nume Prenume', role: '', category: 'terapie', photo: '', bio: '', schedule: '' }),
    fields: [
      f.text('id', 'Identificator', { required: true, placeholder: 'doc-1' }),
      f.text('initials', 'Inițiale avatar', { max: 4, help: 'Afișate automat când medicul nu are fotografie.' }),
      f.text('name', 'Nume', { required: true }),
      f.text('role', 'Funcție / specialitate'),
      f.select('category', 'Categorie filtru', [
        { value: 'terapie', label: 'Terapie, Infecțioase & Reabilitare' },
        { value: 'chirurgie', label: 'Chirurgie' },
        { value: 'urgenta', label: 'Camera de Gardă & ATI' },
        { value: 'mama-copil', label: 'Obstetrică & Pediatrie' },
        { value: 'diagnostic', label: 'Imagistică, Laborator & Transfuzie' },
        { value: 'ambulatoriu', label: 'Secția Consultativă' }
      ]),
      f.image('photo', 'Fotografie de profil', {
        optimize: true,
        help: 'Opțional. Fotografia este redimensionată automat pentru încărcare rapidă și afișată uniform în cardurile medicilor.'
      }),
      f.textarea('bio', 'Descriere / experiență', { rows: 3 }),
      f.text('schedule', 'Program consultații')
    ]
  },
  services: {
    label: 'Servicii și tarife',
    singular: 'Serviciu',
    description: 'Catalogul serviciilor medicale, investigațiilor și tarifelor.',
    defaults: () => ({ id: '', name: 'Serviciu nou', note: '', department: '', category: 'consultativ', cnam: 'cnam', cnamLabel: 'Gratuit cu îndreptare CNAM', prep: '', price: '' }),
    fields: [
      f.text('id', 'Identificator', { required: true, placeholder: 'srv-1' }),
      f.text('name', 'Denumire serviciu', { required: true }),
      f.text('note', 'Detaliu / note'),
      f.text('department', 'Subdiviziune responsabilă'),
      f.select('category', 'Categorie filtru', [
        { value: 'consultativ', label: 'Secția Consultativă' },
        { value: 'imagistica', label: 'Diagnostic & Imagistică' },
        { value: 'laborator', label: 'Laborator Diagnostic Clinic' },
        { value: 'stationar', label: 'Staționar, Chirurgie & Reabilitare' }
      ]),
      f.select('cnam', 'Acoperire', [
        { value: 'cnam', label: 'Acoperit CNAM' },
        { value: 'plata', label: 'Cu plată' }
      ]),
      f.text('cnamLabel', 'Etichetă acoperire'),
      f.text('prep', 'Pregătire / durată'),
      f.text('price', 'Tarif fără poliță (MDL)')
    ]
  },
  transparencyDocs: {
    label: 'Documente transparență',
    singular: 'Document',
    description: 'Rapoarte, planuri de achiziții, acte normative și posturi vacante.',
    defaults: () => ({ id: '', title: 'Document nou', category: 'achizitii', badge: 'Achiziții Publice', badgeClass: 'blue', date: '', meta: '', readerMeta: '', body: '<p></p>', fileUrl: '', fileName: '' }),
    fields: [
      f.text('id', 'Identificator', { required: true, placeholder: 'doc-1' }),
      f.text('title', 'Titlu document', { required: true }),
      f.select('category', 'Categorie filtru', [
        { value: 'achizitii', label: 'Achiziții Publice' },
        { value: 'financiar', label: 'Rapoarte Financiare' },
        { value: 'cariere', label: 'Posturi Vacante' },
        { value: 'regulamente', label: 'Acte Normative' },
        { value: 'donatii', label: 'Donații & Parteneriate' }
      ]),
      f.text('badge', 'Etichetă (badge)'),
      f.select('badgeClass', 'Culoare badge', BADGE_CLASSES),
      f.text('date', 'Dată publicare', { placeholder: 'Publicat: 10 Decembrie 2026' }),
      f.text('meta', 'Meta (tip fișier / mărime)', { placeholder: 'PDF • 1.2 MB' }),
      f.text('readerMeta', 'Meta cititor (rezumat)'),
      f.html('body', 'Conținut rezumat'),
      f.file('fileUrl', 'Fișier atașat (PDF, DOC, XLS...)', { help: 'Opțional. Încărcați fișierul din biblioteca media.' }),
      f.text('fileName', 'Nume fișier afișat', { help: 'Opțional. Ex: plan-achizitii-2026.pdf' })
    ]
  }
};

function normalizeCollectionItem(def, raw, index) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const field of def.fields) {
    out[field.key] = normalizeFieldValue(field, src[field.key]);
  }
  if (!out.id) out.id = slugify(`${def.singular || 'item'}-${index + 1}`, 'item');
  else out.id = slugify(out.id, `item-${index + 1}`);
  out.visible = src.visible !== false;
  return out;
}

function normalizeFieldValue(field, value) {
  const max = field.max;
  switch (field.type) {
    case 'text': return cleanText(value, max || 500);
    case 'textarea': return cleanText(value, max || 5000);
    case 'html': return sanitizeHtml(String(value ?? '').slice(0, max || 80000));
    case 'inlineHtml': return sanitizeInline(String(value ?? '').slice(0, max || 3000));
    case 'url': return cleanText(value, 600);
    case 'image':
    case 'file': return cleanText(value, 600);
    case 'boolean': return Boolean(value);
    case 'number': {
      const n = Number(value);
      if (!Number.isFinite(n)) return field.default ?? 0;
      const min = field.min ?? 0;
      const upper = field.max ?? 100000;
      return Math.min(upper, Math.max(min, Math.round(n)));
    }
    case 'select': {
      const opts = field.options || [];
      if (opts.some((o) => o.value === value)) return value;
      return opts[0]?.value ?? '';
    }
    case 'color': return normalizeHexColor(value, field.default || '#01338C');
    case 'list': {
      const arr = Array.isArray(value) ? value : (typeof value === 'string' && value ? value.split(/\r?\n/) : []);
      return arr.slice(0, field.maxItems || 80).map((v) => cleanText(v, field.itemMax || 400)).filter((v) => v !== '');
    }
    case 'objectList': {
      const arr = Array.isArray(value) ? value : [];
      return arr.slice(0, field.maxItems || 80).map((item, i) => normalizeObject(field.itemFields || [], item, {}, field.itemLabel, i));
    }
    default:
      return value;
  }
}

function normalizeObject(fields, raw, base = {}, labelKey = '', index = 0) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = { ...base };
  for (const field of fields) {
    out[field.key] = normalizeFieldValue(field, src[field.key]);
  }
  if (labelKey && src[`__key`]) out.__key = cleanText(src.__key, 40);
  else if (labelKey) out.__key = `${labelKey}-${index + 1}-${Math.random().toString(36).slice(2, 7)}`;
  return out;
}

function normalizeSection(def, raw, index) {
  const props = typeof def.defaults === 'function' ? def.defaults() : (def.defaults || {});
  const fields = typeof def.fields === 'function' ? def.fields() : (def.fields || []);
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = { id: '', type: def.type, visible: src.visible !== false };
  for (const field of fields) {
    out[field.key] = normalizeFieldValue(field, src[field.key] !== undefined ? src[field.key] : props[field.key]);
  }
  if (def.customNormalize) Object.assign(out, def.customNormalize(props, src));
  const rawId = String(src.id || '').trim();
  out.id = /^[a-zA-Z0-9_-]{3,60}$/.test(rawId) ? rawId : `sec-${def.type}-${index + 1}-${Math.random().toString(36).slice(2, 6)}`;
  if (out.anchor) out.anchor = slugify(out.anchor, '');
  else out.anchor = '';
  return out;
}

function normalizeSettings(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const out = {};
  for (const field of SETTINGS_FIELDS) {
    out[field.key] = normalizeFieldValue(field, src[field.key]);
  }
  return out;
}

function normalizeNavItems(items, max = 30) {
  const arr = Array.isArray(items) ? items : [];
  return arr.slice(0, max).map((it, i) => {
    const src = it && typeof it === 'object' ? it : {};
    return {
      id: /^[a-zA-Z0-9_-]{2,60}$/.test(String(src.id || '')) ? src.id : `nav-${i + 1}-${Math.random().toString(36).slice(2, 6)}`,
      label: cleanText(src.label, 80),
      url: normalizeNavUrl(src.url),
      visible: src.visible !== false,
      ...(src.bookingStyle !== undefined ? { bookingStyle: Boolean(src.bookingStyle) } : {})
    };
  });
}

function normalizeNavUrl(url) {
  const raw = String(url ?? '').trim();
  if (!raw) return '';
  if (/^@(booking|phoneAdmin|phoneInternare|phoneUrgenta|email|address|emergency|text)$/.test(raw)) return raw;
  return safeUrl(raw, { allowRelative: true, allowHash: true });
}

function normalizeNavigation(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const main = (Array.isArray(src.main) ? src.main : []).slice(0, 20).map((it, i) => {
    const base = normalizeNavItems([it], 1)[0];
    const children = normalizeNavItems(Array.isArray(it?.children) ? it.children.map((c) => ({ ...c, bookingStyle: undefined })) : [], 30);
    return { ...base, children };
  });
  const footerRaw = src.footer && typeof src.footer === 'object' ? src.footer : {};
  const columns = (Array.isArray(footerRaw.columns) ? footerRaw.columns : []).slice(0, 6).map((col, i) => ({
    id: /^[a-zA-Z0-9_-]{2,60}$/.test(String(col?.id || '')) ? col.id : `footer-col-${i + 1}`,
    title: cleanText(col?.title, 80),
    links: normalizeNavItems(Array.isArray(col?.links) ? col.links.map((l) => ({ ...l, bookingStyle: undefined })) : [], 20)
  }));
  return { topbar: normalizeNavItems(src.topbar, 10), main, footer: { columns } };
}

function normalizeContent(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new HttpError(400, 'Conținutul trimis nu este valid.', 'invalid_content');
  }
  raw = migrateContent(raw);
  const settings = normalizeSettings(raw.settings);
  const navigation = normalizeNavigation(raw.navigation);

  const rawPages = Array.isArray(raw.pages) ? raw.pages : [];
  if (!rawPages.length) throw new HttpError(400, 'Site-ul trebuie să conțină cel puțin pagina „Acasă”.', 'invalid_content');

  const usedSlugs = new Set();
  const pages = rawPages.slice(0, 100).map((p, pi) => {
    const src = p && typeof p === 'object' ? p : {};
    let slug = slugify(src.slug || src.title || '', 'pagina');
    if (pi === 0 && src.id === 'page-home') slug = 'home';
    if (RESERVED_SLUGS.includes(slug)) {
      if (slug === 'admin') slug = 'pagina-admin';
      else slug = `${slug}-pagina`;
    }
    if (usedSlugs.has(slug)) slug = `${slug}-${pi + 1}`;
    usedSlugs.add(slug);
    const rawSections = Array.isArray(src.sections) ? src.sections : [];
    const usedIds = new Set();
    const sections = rawSections.slice(0, 60).map((sec, si) => {
      const def = TYPE_MAP.get(sec?.type);
      if (!def) throw new HttpError(400, `Tip de secțiune necunoscut: „${String(sec?.type ?? '')}”.`, 'invalid_section');
      const normalized = normalizeSection(def, sec, si);
      if (usedIds.has(normalized.id)) normalized.id = `${normalized.id}-${si + 1}`;
      usedIds.add(normalized.id);
      return normalized;
    });
    return {
      id: /^[a-zA-Z0-9_-]{3,60}$/.test(String(src.id || '')) ? src.id : `page-${slug}`,
      slug,
      title: cleanText(src.title, 160) || 'Pagină',
      seoTitle: cleanText(src.seoTitle, 200),
      seoDescription: cleanText(src.seoDescription, 400),
      visible: src.visible !== false,
      sections
    };
  });

  const homeIndex = pages.findIndex((p) => p.slug === 'home');
  if (homeIndex === -1) throw new HttpError(400, 'Pagina „Acasă” (slug „home”) nu poate fi ștearsă sau redenumită.', 'missing_home');
  if (homeIndex !== 0) pages.unshift(pages.splice(homeIndex, 1)[0]);
  pages[0].visible = true;

  const collections = {};
  for (const [key, def] of Object.entries(COLLECTIONS)) {
    const arr = Array.isArray(raw.collections?.[key]) ? raw.collections[key] : [];
    const used = new Set();
    collections[key] = arr.slice(0, 300).map((item, i) => {
      const norm = normalizeCollectionItem(def, item, i);
      if (used.has(norm.id)) norm.id = `${norm.id}-${i + 1}`;
      used.add(norm.id);
      return norm;
    });
  }

  return {
    schemaVersion: 2,
    settings,
    navigation,
    pages,
    collections,
    updatedAt: new Date().toISOString()
  };
}

function getSchema() {
  return {
    sections: SECTION_TYPES.map((t) => ({
      type: t.type,
      label: t.label,
      description: t.description,
      category: t.category,
      icon: t.icon,
      defaults: t.defaults(),
      fields: t.fields()
    })),
    settingsFields: SETTINGS_FIELDS,
    collections: Object.fromEntries(Object.entries(COLLECTIONS).filter(([key]) => key !== 'services').map(([key, def]) => [key, {
      key, label: def.label, singular: def.singular, description: def.description,
      fields: def.fields, defaults: def.defaults()
    }])),
    reservedSlugs: RESERVED_SLUGS,
    tokens: ['@booking', '@phoneAdmin', '@phoneInternare', '@phoneUrgenta', '@email', '@address', '@emergency', '@text']
  };
}

function defaultSectionProps(type) {
  const def = TYPE_MAP.get(type);
  return def ? def.defaults() : null;
}

module.exports = {
  SECTION_TYPES,
  TYPE_MAP,
  COLLECTIONS,
  SETTINGS_FIELDS,
  RESERVED_SLUGS,
  getSchema,
  defaultSectionProps,
  normalizeContent,
  normalizeFieldValue,
  normalizeObject,
  resolveTokens,
  resolveHref,
  resolveHtml,
  renderSection,
  renderPageSections,
  sanitizeHtml,
  sanitizeInline,
  stripHtml
};
