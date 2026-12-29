'use strict';

// Uniform 24x24 line-icon set used for medical sections, quick links and contact cards.
const MEDICAL_ICONS = {
  cross: '<path d="M9 3h6v6h6v6h-6v6H9v-6H3V9h6z"/>',
  stethoscope: '<path d="M4 3v5a4 4 0 0 0 8 0V3"/><path d="M8 12v2a5 5 0 0 0 10 0v-2"/><circle cx="18" cy="10" r="2"/>',
  activity: '<path d="M3 12h4l2.5-7 5 14L17 12h4"/>',
  baby: '<circle cx="12" cy="8" r="4"/><path d="M12 12v3"/><path d="M8 20a4 4 0 0 1 8 0"/><path d="M10.5 7.5h.01M13.5 7.5h.01"/>',
  'shield-plus': '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M12 8v6M9 11h6"/>',
  surgery: '<path d="M20 4L9 15l-3 1-2 3 3-1 1-3L19 6z"/><path d="M14 4l6 6"/>',
  siren: '<path d="M6 18a6 6 0 0 1 12 0"/><path d="M5 18h14v3H5z"/><path d="M12 4v3M4.5 7.5l2 2M19.5 7.5l-2 2"/><path d="M9 14h6"/>',
  clipboard: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1"/><path d="M9 10h6M9 14h6M9 18h4"/>',
  scan: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M4 12h16"/>',
  flask: '<path d="M9 3h6"/><path d="M10 3v6l-5 9a2 2 0 0 0 1.8 3h10.4A2 2 0 0 0 19 18l-5-9V3"/><path d="M7.5 15h9"/>',
  droplet: '<path d="M12 3c3.5 4.2 6 7.4 6 10.5a6 6 0 0 1-12 0C6 10.4 8.5 7.2 12 3z"/>',
  'heart-pulse': '<path d="M20.8 5.6a5 5 0 0 0-7.1 0L12 7.3l-1.7-1.7a5 5 0 0 0-7.1 7.1L12 21l8.8-8.3a5 5 0 0 0 0-7.1z"/><path d="M4 12h3l2-3 3 6 2-4 1.5 1H20"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M8 3v4M16 3v4M3 10h18"/><path d="M9 15l2 2 4-4"/>',
  users: '<circle cx="9" cy="8" r="3"/><path d="M3 20a6 6 0 0 1 12 0"/><path d="M16 5.5a3 3 0 0 1 0 5.8"/><path d="M17 14.5a5.5 5.5 0 0 1 4 5.5"/>',
  'map-pin': '<path d="M12 21s7-5.7 7-11a7 7 0 1 0-14 0c0 5.3 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
  phone: '<path d="M5 3h4l2 5-2.5 1.5a12 12 0 0 0 6 6L16 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 5a2 2 0 0 1 2-2z"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3.5 6.5L12 13l8.5-6.5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/>',
  building: '<path d="M4 21V8l8-5 8 5v13"/><path d="M9 21v-6h6v6"/><path d="M9 10h.01M12 10h.01M15 10h.01"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6"/><path d="M12 7h.01"/>'
};

const MEDICAL_ICON_OPTIONS = [
  { value: 'cross', label: 'Cruce medicală' },
  { value: 'stethoscope', label: 'Stetoscop' },
  { value: 'activity', label: 'Puls / activitate' },
  { value: 'baby', label: 'Mamă și copil' },
  { value: 'shield-plus', label: 'Scut medical (infecțioase)' },
  { value: 'surgery', label: 'Chirurgie' },
  { value: 'siren', label: 'Urgențe / Cameră de Gardă' },
  { value: 'clipboard', label: 'Consultații / fișă medicală' },
  { value: 'scan', label: 'Imagistică medicală' },
  { value: 'flask', label: 'Laborator' },
  { value: 'droplet', label: 'Transfuzie / sânge' },
  { value: 'heart-pulse', label: 'Reabilitare / cardiologie' },
  { value: 'calendar', label: 'Programare' },
  { value: 'users', label: 'Echipă medicală' },
  { value: 'map-pin', label: 'Adresă / localizare' },
  { value: 'phone', label: 'Telefon' },
  { value: 'mail', label: 'Email' },
  { value: 'clock', label: 'Program' },
  { value: 'building', label: 'Instituție' },
  { value: 'info', label: 'Informații' }
];

function isMedicalIcon(name) {
  return typeof name === 'string' && Object.prototype.hasOwnProperty.call(MEDICAL_ICONS, name);
}

function medicalIcon(name, className = '') {
  const key = isMedicalIcon(name) ? name : 'cross';
  const cls = className ? `med-icon ${className}` : 'med-icon';
  return `<svg class="${cls}" viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${MEDICAL_ICONS[key]}</svg>`;
}

module.exports = { MEDICAL_ICONS, MEDICAL_ICON_OPTIONS, isMedicalIcon, medicalIcon };
