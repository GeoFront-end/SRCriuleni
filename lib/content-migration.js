'use strict';

const { isMedicalIcon } = require('./icons');

const DEPT_ICON_BY_ID = {
  terapie: 'stethoscope',
  ati: 'activity',
  obstetrica: 'baby',
  pediatrie: 'baby',
  infectioase: 'shield-plus',
  chirurgie: 'surgery',
  'camera-de-garda': 'siren',
  consultativa: 'clipboard',
  imagistica: 'scan',
  laborator: 'flask',
  transfuzie: 'droplet',
  reabilitare: 'heart-pulse'
};

const SYMBOL_TO_ICON = {
  '1': 'stethoscope',
  '2': 'activity',
  '3': 'baby',
  '4': 'baby',
  '5': 'shield-plus',
  '6': 'surgery',
  '7': 'cross',
  '8': 'clipboard',
  '9': 'scan',
  '10': 'flask',
  '11': 'droplet',
  '12': 'heart-pulse'
};

const QUICK_ICONS = {
  '✚': 'calendar',
  '⚕': 'users',
  '⌕': 'scan',
  '!': 'siren'
};

function deepClone(value) {
  if (Array.isArray(value)) return value.map(deepClone);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value)) out[key] = deepClone(value[key]);
    return out;
  }
  return value;
}

function replace247(value) {
  if (typeof value === 'string') return value.replace(/24\/7/g, '24/24');
  if (Array.isArray(value)) return value.map(replace247);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value)) out[key] = replace247(value[key]);
    return out;
  }
  return value;
}

function navPath(url) {
  return String(url || '').split('#')[0].split('?')[0] || '';
}

function isServicesUrl(url) {
  return /^\/servicii(?:[/?#]|$)/i.test(String(url || '').trim());
}

function isServicesLabel(label) {
  return /(servicii|tarife)/i.test(String(label || ''));
}

function quickLinkIcon(it) {
  const url = String(it.url || '');
  if (url.startsWith('@booking')) return 'calendar';
  if (url.startsWith('/medici')) return 'users';
  if (url.includes('camera-de-garda') || it.urgent) return 'siren';
  if (url.startsWith('/contact')) return 'phone';
  if (url.startsWith('/sectii')) return 'building';
  if (isMedicalIcon(it.icon)) return it.icon;
  return QUICK_ICONS[it.icon] || 'cross';
}

function contactIcon(it) {
  if (isMedicalIcon(it.icon)) return it.icon;
  const label = String(it.label || '').toLowerCase();
  const value = String(it.value || '');
  if (it.linkType === 'email' || value.includes('{email}')) return 'mail';
  if (label.includes('gard')) return 'siren';
  if (label.includes('adres') || value.includes('{address}')) return 'map-pin';
  if (label.includes('intern')) return 'clipboard';
  if (label.includes('audien') || value.includes('{audienceHours}')) return 'clock';
  if (it.linkType === 'phone') return 'phone';
  return 'building';
}

function migrateSection(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  const s = { ...raw };
  switch (s.type) {
    case 'hero':
      delete s.badge;
      break;
    case 'quickLinks': {
      const items = Array.isArray(s.items) ? s.items : [];
      const filtered = items.filter((it) => it && !isServicesUrl(it.url)).map((it) => {
        const next = { ...it, icon: quickLinkIcon(it) };
        if (next.subtitle && /str\.|Criuleni/i.test(next.subtitle)) {
          next.subtitle = next.subtitle.replace(/•.*$/, '• {address}');
        }
        return next;
      });
      s.items = filtered;
      break;
    }
    case 'photoSplit':
      if (Array.isArray(s.buttons)) s.buttons = s.buttons.filter((b) => b && !isServicesUrl(b.url));
      if (/transparen[țt]ă tarifară/i.test(String(s.heading || ''))) {
        s.heading = 'Investigații moderne și diagnostic de precizie';
      }
      break;
    case 'cardsGrid': {
      const cards = Array.isArray(s.cards) ? s.cards : [];
      const filtered = cards.filter((c) => c && !isServicesUrl(c.url) && !/servicii\s*și\s*tarife/i.test(String(c.title || '')));
      s.cards = filtered.length === cards.length
        ? filtered
        : filtered.map((c, i) => ({ ...c, number: String(i + 1).padStart(2, '0') }));
      break;
    }
    case 'departments':
      s.featured = [];
      if (s.linkLabel) s.linkLabel = String(s.linkLabel).replace(/cele\s+12\s+sec[țt]ii/i, 'toate secțiile');
      break;
    case 'doctors':
      if (s.linkLabel) s.linkLabel = String(s.linkLabel).replace(/cele\s+12\s+sec[țt]ii/i, 'toate secțiile');
      break;
    case 'contactGrid':
      s.items = (Array.isArray(s.items) ? s.items : []).map((it) => (it && typeof it === 'object' ? { ...it, icon: contactIcon(it) } : it));
      break;
    default:
      break;
  }
  return s;
}

function migrateNavigation(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  const nav = { ...raw };
  const filterItems = (items) => (Array.isArray(items) ? items : [])
    .filter((it) => it && typeof it === 'object' && !isServicesUrl(it.url) && !isServicesLabel(it.label))
    .map((it) => {
      const out = { ...it };
      if (Array.isArray(it.children)) {
        out.children = it.children
          .filter((c) => c && typeof c === 'object' && !isServicesUrl(c.url) && !isServicesLabel(c.label))
          .map((c) => ({ ...c }));
      }
      const path = navPath(out.url);
      const childHasSectii = (out.children || []).some((c) => navPath(c.url) === '/sectii');
      const isSections = out.id === 'nav-sectii' || path === '/sectii' || childHasSectii || /^sec[tț]ii\b/i.test(String(out.label || '').trim());
      if (isSections) {
        out.url = '/sectii';
        out.children = (out.children || []).filter((c) => navPath(c.url) !== '/sectii');
      }
      if ((out.id === 'nav-despre' || /^despre\b/i.test(String(out.label || '').trim())) && !out.url) {
        out.url = '/despre';
      }
      return out;
    });

  nav.main = filterItems(nav.main);
  nav.topbar = (Array.isArray(nav.topbar) ? nav.topbar : []).filter((it) => it && typeof it === 'object' && !isServicesUrl(it.url) && !isServicesLabel(it.label));
  if (nav.footer && typeof nav.footer === 'object' && Array.isArray(nav.footer.columns)) {
    nav.footer = {
      ...nav.footer,
      columns: nav.footer.columns.map((col) => ({
        ...col,
        links: (Array.isArray(col?.links) ? col.links : [])
          .filter((l) => l && typeof l === 'object' && !isServicesUrl(l.url) && !isServicesLabel(l.label))
          .map((l) => {
            const next = { ...l };
            if (/hart[ăa]/i.test(String(next.label || ''))) next.label = 'Telefoane secții și program →';
            return next;
          })
      }))
    };
  }
  return nav;
}

function migrateCollections(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  const collections = { ...raw };
  if (Array.isArray(collections.departments)) {
    collections.departments = collections.departments.map((d) => {
      if (!d || typeof d !== 'object') return d;
      const out = { ...d };
      const legacyIcon = out.icon || SYMBOL_TO_ICON[out.symbol] || '';
      delete out.symbol;
      out.icon = DEPT_ICON_BY_ID[out.id] || (isMedicalIcon(legacyIcon) ? legacyIcon : 'cross');
      return out;
    });
  }
  if (Array.isArray(collections.doctors)) {
    collections.doctors = collections.doctors.map((d) => {
      if (!d || typeof d !== 'object') return d;
      return { ...d, photo: typeof d.photo === 'string' ? d.photo : '' };
    });
  }
  return collections;
}

function cleanContactStrings(value) {
  if (typeof value === 'string') {
    return value
      .replace(/\s*și schema orientativă a campusului spitalului/gi, '')
      .replace(/\s*și schema orientativă a blocurilor spitalului/gi, '')
      .replace(/DATE DE CONTACT & LOCALIZARE/g, 'DATE DE CONTACT');
  }
  if (Array.isArray(value)) return value.map(cleanContactStrings);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value)) out[key] = cleanContactStrings(value[key]);
    return out;
  }
  return value;
}

// Idempotent content migration: safe to run on every save/import and on stored DB rows.
function migrateContent(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return raw;
  let out = deepClone(raw);
  out = replace247(out);
  out = cleanContactStrings(out);

  delete out.home;

  if (Array.isArray(out.pages)) {
    out.pages = out.pages
      .filter((p) => p && typeof p === 'object' && p.slug !== 'servicii')
      .map((p) => ({
        ...p,
        sections: (Array.isArray(p.sections) ? p.sections : [])
          .filter((sec) => sec && typeof sec === 'object' && sec.type !== 'campusMap' && sec.type !== 'services')
          .map(migrateSection)
      }));
  }

  if (out.navigation) out.navigation = migrateNavigation(out.navigation);
  if (out.collections) out.collections = migrateCollections(out.collections);

  return out;
}

module.exports = {
  migrateContent,
  replace247,
  DEPT_ICON_BY_ID,
  quickLinkIcon,
  contactIcon
};
