'use strict';

const legacy = require('../content/legacy.json');

const IMG_TEAM = '/uploads/media/seed-about-team';
const IMG_LAB = '/uploads/media/seed-diagnostics-lab';
const IMG_HERO = '/uploads/media/seed-hero-hospital';

const SEED_MEDIA = [
  { id: 'seed-hero-hospital', file: 'styles/images/hero-hospital.jpg', originalName: 'hero-hospital.jpg', mime: 'image/jpeg' },
  { id: 'seed-about-team', file: 'styles/images/about-team.jpg', originalName: 'about-team.jpg', mime: 'image/jpeg' },
  { id: 'seed-diagnostics-lab', file: 'styles/images/diagnostics-lab.jpg', originalName: 'diagnostics-lab.jpg', mime: 'image/jpeg' }
];

function buildSeedContent() {
  const s = legacy.settings;
  const h = legacy.home;

  const settings = {
    institutionName: s.institutionName,
    institutionSub: s.institutionSub,
    fullTitle: s.fullTitle,
    defaultSeoTitle: 'IMSP Spitalul Raional Criuleni — Asistență Medicală de Calitate',
    defaultSeoDescription:
      'Portalul oficial al IMSP Spitalul Raional Criuleni: 12 secții și subdiviziuni medicale, echipa de specialiști, servicii CNAM și informații pentru pacienți.',
    bookingUrl: s.bookingUrl,
    bookingLabel: s.bookingLabel,
    emergencyBadge: s.emergencyBadge,
    phoneAdmin: s.phoneAdmin,
    phoneInternare: s.phoneInternare,
    phoneUrgenta: s.phoneUrgenta,
    email: s.email,
    address: s.address,
    audienceHours: s.audienceHours,
    logoUrl: '',
    footerDescription:
      'Instituție Medico-Sanitară Publică în serviciul sănătății locuitorilor raionului Criuleni. Grijă, profesionalism și respect pentru fiecare pacient.',
    footerCopyright: '© 2026 IMSP Spitalul Raional Criuleni. Toate drepturile rezervate.',
    footerCredits: 'Ministerul Sănătății al Republicii Moldova • Partener CNAM •',
    adminLinkLabel: 'Panou administrare'
  };

  const navigation = {
    topbar: [
      { id: 'top-transparenta', label: 'Transparență', url: '/transparenta', visible: true },
      { id: 'top-contact', label: 'Contacte', url: '/contact', visible: true },
      { id: 'top-booking', label: 'Programare online', url: '@booking', visible: true, bookingStyle: true }
    ],
    main: [
      { id: 'nav-home', label: 'Acasă', url: '/', visible: true, children: [] },
      {
        id: 'nav-despre',
        label: 'Despre noi',
        url: '',
        visible: true,
        children: [
          { id: 'nav-despre-1', label: 'Misiune și istoric', url: '/despre', visible: true },
          { id: 'nav-despre-2', label: 'Administrația spitalului', url: '/despre#administratia', visible: true },
          { id: 'nav-despre-3', label: 'Transparența decizională', url: '/transparenta', visible: true }
        ]
      },
      {
        id: 'nav-sectii',
        label: 'Secții și Medici',
        url: '',
        visible: true,
        children: [
          { id: 'nav-sectii-1', label: 'Toate cele 12 secții', url: '/sectii', visible: true },
          { id: 'nav-sectii-2', label: 'Camera de Gardă (24/24)', url: '/sectii#camera-de-garda', visible: true },
          { id: 'nav-sectii-3', label: 'Chirurgie Generală & ATI', url: '/sectii#chirurgie', visible: true },
          { id: 'nav-sectii-4', label: 'Obstetrică și ginecologie', url: '/sectii#obstetrica', visible: true },
          { id: 'nav-sectii-5', label: 'Reabilitare & Geriatrie', url: '/sectii#reabilitare', visible: true },
          { id: 'nav-sectii-6', label: 'Imagistică și laborator', url: '/sectii#imagistica', visible: true },
          { id: 'nav-sectii-7', label: 'Echipa medicală', url: '/medici', visible: true }
        ]
      },
      { id: 'nav-servicii', label: 'Servicii', url: '/servicii', visible: true, children: [] },
      { id: 'nav-pacienti', label: 'Pacienți', url: '/pacienti', visible: true, children: [] },
      { id: 'nav-contact', label: 'Contact', url: '/contact', visible: true, children: [] }
    ],
    footer: {
      columns: [
        {
          id: 'footer-col-1',
          title: 'Spital și Secții',
          links: [
            { id: 'fl-1', label: 'Despre spital', url: '/despre', visible: true },
            { id: 'fl-2', label: 'Administrația', url: '/despre#administratia', visible: true },
            { id: 'fl-3', label: 'Toate secțiile (12)', url: '/sectii', visible: true },
            { id: 'fl-4', label: 'Echipa medicală', url: '/medici', visible: true },
            { id: 'fl-5', label: 'Servicii și tarife', url: '/servicii', visible: true }
          ]
        },
        {
          id: 'footer-col-2',
          title: 'Pentru Pacienți',
          links: [
            { id: 'fl-6', label: 'Programare online ↗', url: '@booking', visible: true },
            { id: 'fl-7', label: 'Ghidul pacientului', url: '/pacienti', visible: true },
            { id: 'fl-8', label: 'Program de vizite', url: '/pacienti#vizite', visible: true },
            { id: 'fl-9', label: 'Transparență decizională', url: '/transparenta', visible: true }
          ]
        },
        {
          id: 'footer-col-3',
          title: 'Contact și Urgențe',
          links: [
            { id: 'fl-10', label: 'Camera de Gardă:', url: '@emergency', visible: true },
            { id: 'fl-11', label: 'Anticameră:', url: '@phoneAdmin', visible: true },
            { id: 'fl-12', label: 'Email:', url: '@email', visible: true },
            { id: 'fl-13', label: 'Adresă:', url: '@address', visible: true },
            { id: 'fl-14', label: 'Telefoane secții & hartă →', url: '/contact', visible: true }
          ]
        }
      ]
    }
  };

  const homePage = {
    id: 'page-home',
    slug: 'home',
    title: 'Acasă',
    seoTitle: settings.defaultSeoTitle,
    seoDescription: settings.defaultSeoDescription,
    visible: true,
    sections: [
      {
        id: 'sec-home-hero',
        type: 'hero',
        visible: true,
        anchor: '',
        badge: '@emergency',
        eyebrow: h.heroEyebrow,
        title: h.heroTitle,
        titleEm: h.heroTitleEm,
        subtitle: h.heroSubtitle,
        backgroundImage: '',
        buttons: [
          { label: 'Programează o consultație ↗', url: '@booking', style: 'light' },
          { label: 'Explorează toate secțiile (12)', url: '/sectii', style: 'outline' }
        ],
        stats: [
          { value: h.statBeds, label: h.statBedsLabel },
          { value: h.statDepts, label: h.statDeptsLabel },
          { value: h.statDoctors, label: h.statDoctorsLabel },
          { value: h.statCnam, label: h.statCnamLabel }
        ]
      },
      {
        id: 'sec-home-quick',
        type: 'quickLinks',
        visible: true,
        anchor: '',
        items: [
          { icon: '✚', title: 'Programare online', subtitle: 'Acces către portalul de programări', url: '@booking', urgent: false },
          { icon: '⚕', title: 'Echipa medicală', subtitle: 'Profiluri și ore de consultație', url: '/medici', urgent: false },
          { icon: '⌕', title: 'Servicii și tarife', subtitle: 'Catalog CNAM și investigații', url: '/servicii', urgent: false },
          { icon: '!', title: 'Camera de Gardă 24/24', subtitle: 'Urgențe non-stop • str. Națională, 37', url: '/sectii#camera-de-garda', urgent: true }
        ]
      },
      {
        id: 'sec-home-about',
        type: 'photoSplit',
        visible: true,
        anchor: 'despre',
        eyebrow: h.aboutEyebrow,
        title: h.aboutTitle,
        titleEm: h.aboutTitleEm,
        lead: h.aboutLead,
        number: '01 / MISIUNEA NOASTRĂ',
        heading: h.aboutHeading,
        paragraphs: [h.aboutParagraph1, h.aboutParagraph2],
        bullets: [],
        buttons: [
          { label: 'Despre spital și conducere →', url: '/despre', style: 'primary' },
          { label: 'Transparență decizională', url: '/transparenta', style: 'outline-blue' }
        ],
        stats: [
          { value: h.aboutStat1Val, label: h.aboutStat1Lbl },
          { value: h.aboutStat2Val, label: h.aboutStat2Lbl },
          { value: h.aboutStat3Val, label: h.aboutStat3Lbl }
        ],
        image: IMG_TEAM,
        captionLabel: 'IMSP SR Criuleni',
        captionTitle: 'Împreună, pentru sănătate.',
        reverse: false,
        muted: false,
        container: true
      },
      {
        id: 'sec-home-departments',
        type: 'departments',
        visible: true,
        anchor: 'sectii',
        eyebrow: 'STRUCTURA SPITALULUI',
        title: 'Secții și',
        titleEm: 'subdiviziuni medicale.',
        lead: '',
        linkLabel: 'Vezi toate cele 12 secții →',
        linkUrl: '/sectii',
        mode: 'featured',
        featured: ['camera-de-garda', 'terapie', 'obstetrica', 'pediatrie', 'chirurgie', 'imagistica'],
        filterable: false,
        showSearch: false,
        muted: true
      },
      {
        id: 'sec-home-diag',
        type: 'photoSplit',
        visible: true,
        anchor: '',
        eyebrow: '',
        title: '',
        titleEm: '',
        lead: '',
        number: '02 / DIAGNOSTIC & LABORATOR',
        heading: h.diagTitle,
        paragraphs: [h.diagText],
        bullets: h.diagBullets,
        buttons: [{ label: 'Consultă catalogul de servicii și tarife →', url: '/servicii', style: 'primary' }],
        stats: [],
        image: IMG_LAB,
        captionLabel: 'IMAGISTICĂ & DIAGNOSTIC CLINIC',
        captionTitle: 'Precizie în fiecare diagnostic.',
        reverse: true,
        muted: false,
        container: true
      },
      {
        id: 'sec-home-doctors',
        type: 'doctors',
        visible: true,
        anchor: '',
        eyebrow: 'ECHIPA MEDICALĂ',
        title: 'Medici dedicați',
        titleEm: 'comunității.',
        lead: '',
        linkLabel: 'Vezi toată echipa medicală →',
        linkUrl: '/medici',
        mode: 'featured',
        limit: 4,
        filterable: false,
        showSearch: false,
        muted: true
      },
      {
        id: 'sec-home-patients',
        type: 'cardsGrid',
        visible: true,
        anchor: 'pacienti',
        eyebrow: 'INFORMAȚII UTILE',
        title: 'Pentru pacienți',
        titleEm: 'și vizitatori.',
        lead: '',
        linkLabel: 'Deschide ghidul complet →',
        linkUrl: '/pacienti',
        muted: false,
        cards: [
          {
            number: '01',
            title: 'Ghidul pacientului',
            text: 'Acte necesare, regulamentul intern și recomandări utile pentru pregătirea internării.',
            linkLabel: 'Citește ghidul →',
            url: '/pacienti#ghid'
          },
          {
            number: '02',
            title: 'Condiții de internare',
            text: 'Internarea programată și accesul de urgență prin Camera de Gardă 24/24.',
            linkLabel: 'Vezi documentele →',
            url: '/pacienti#internare'
          },
          {
            number: '03',
            title: 'Servicii și tarife',
            text: 'Lista completă a investigațiilor acoperite CNAM și a serviciilor contra plată.',
            linkLabel: 'Vezi tarifele →',
            url: '/servicii'
          },
          {
            number: '04',
            title: 'Programul de vizite',
            text: 'Orele de acces pentru aparținători pe secții și recomandările de protecție sanitară.',
            linkLabel: 'Verifică orarul →',
            url: '/pacienti#vizite'
          }
        ]
      }
    ]
  };

  const desprePage = {
    id: 'page-despre',
    slug: 'despre',
    title: 'Despre noi',
    seoTitle: 'Despre Spital și Administrație — IMSP SR Criuleni',
    seoDescription:
      'Misiunea, valorile, administrația și reperele istorice ale IMSP Spitalul Raional Criuleni.',
    visible: true,
    sections: [
      {
        id: 'sec-despre-hero',
        type: 'pageHero',
        visible: true,
        anchor: '',
        eyebrow: 'DESPRE INSTITUȚIE',
        title: 'Tradiție medicală și',
        titleEm: 'responsabilitate publică.',
        lead: 'IMSP Spitalul Raional Criuleni asigură asistență medicală spitalicească și consultativă de referință prin cele 12 secții și subdiviziuni medicale integrate.',
        breadcrumbs: [
          { label: 'Acasă', url: '/' },
          { label: 'Despre noi', url: '' }
        ]
      },
      {
        id: 'sec-despre-about',
        type: 'photoSplit',
        visible: true,
        anchor: '',
        eyebrow: '',
        title: '',
        titleEm: '',
        lead: '',
        number: '01 / CINE SUNTEM',
        heading: 'Pilonul de sănătate al raionului Criuleni',
        paragraphs: [h.aboutParagraph1, h.aboutParagraph2],
        bullets: [],
        buttons: [],
        stats: [
          { value: '1964', label: 'Anul fondării instituției' },
          { value: h.statBeds, label: 'Paturi acreditate' },
          { value: '12', label: 'Secții & subdiviziuni' }
        ],
        image: IMG_TEAM,
        captionLabel: 'MISIUNEA IMSP SR CRIULENI',
        captionTitle: 'Demnitate, empatie și siguranță clinică.',
        reverse: false,
        muted: false,
        container: true
      },
      {
        id: 'sec-despre-values',
        type: 'cardsGrid',
        visible: true,
        anchor: '',
        eyebrow: 'VALORI & VIZIUNE',
        title: 'Principiile care ne',
        titleEm: 'ghidează.',
        lead: '',
        linkLabel: '',
        linkUrl: '',
        muted: true,
        cards: [
          {
            number: '01',
            title: 'Siguranța pacientului',
            text: 'Aplicăm protocoale clinice naționale validate și control riguros al calității și biosiguranței.',
            linkLabel: '',
            url: ''
          },
          {
            number: '02',
            title: 'Accesibilitate universală',
            text: 'Asistență medicală promptă, echitabilă și nediscriminatorie pentru fiecare cetățean.',
            linkLabel: '',
            url: ''
          },
          {
            number: '03',
            title: 'Transparență și integritate',
            text: 'Gestiune publică responsabilă a resurselor, achizițiilor și trasabilității actului medical.',
            linkLabel: '',
            url: ''
          },
          {
            number: '04',
            title: 'Abordare multidisciplinară',
            text: 'Colaborare strânsă între secțiile clinice, Camera de Gardă, imagistică, laborator și reabilitare.',
            linkLabel: '',
            url: ''
          }
        ]
      },
      {
        id: 'sec-despre-leadership',
        type: 'staffCards',
        visible: true,
        anchor: 'administratia',
        eyebrow: 'CONDUCEREA INSTITUȚIEI',
        title: 'Administrația',
        titleEm: 'spitalului.',
        lead: 'Program de audiență a cetățenilor: {audienceHours}.',
        muted: false,
        items: [
          {
            initials: 'IV',
            name: 'Dr. Ion Vasilache',
            role: 'Director interimar / Manager',
            bio: 'Responsabil de strategia instituțională și managementul calității.',
            metaLeft: 'Audiență: Marți, 14:00 – 16:30',
            metaRight: 'Tel: 0248 12 123',
            url: '',
            linkLabel: ''
          },
          {
            initials: 'ML',
            name: 'Dr. Maria Lungu',
            role: 'Vicedirector medical',
            bio: 'Coordonează activitatea clinică a celor 12 secții și subdiviziuni.',
            metaLeft: 'Audiență: Joi, 14:00 – 16:30',
            metaRight: 'Email: srcriuleni@ms.md',
            url: '',
            linkLabel: ''
          },
          {
            initials: 'AG',
            name: 'Ec. Ana Gherasim',
            role: 'Contabil-șef',
            bio: 'Administrează bugetul instituției și contractele CNAM.',
            metaLeft: 'Luni – Vineri, 08:00 – 16:30',
            metaRight: '',
            url: '/transparenta',
            linkLabel: 'Rapoarte financiare →'
          },
          {
            initials: 'EP',
            name: 'As. Elena Popescu',
            role: 'Asistentă medicală șefă',
            bio: 'Coordonează personalul medical mediu și controlul infecțiilor.',
            metaLeft: 'Luni – Vineri, 08:00 – 16:30',
            metaRight: 'Tel: 0248 12 125',
            url: '',
            linkLabel: ''
          }
        ]
      },
      {
        id: 'sec-despre-history',
        type: 'accordion',
        visible: true,
        anchor: '',
        eyebrow: 'EVOLUȚIE INSTITUȚIONALĂ',
        title: 'Repere',
        titleEm: 'istorice.',
        lead: '',
        muted: true,
        firstOpen: true,
        items: [
          {
            title: '2024 – 2026: Modernizarea Camerei de Gardă, imagisticii și Secției Reabilitare Generală',
            html: '<p>Consolidarea celor 12 subdiviziuni medicale, modernizarea Secției Diagnostic și Imagistică Medicală și a Laboratorului de Diagnostic Clinic.</p>'
          },
          {
            title: '2016 – 2023: Dezvoltarea Secției Obstetrică și ginecologie și eficiență energetică',
            html: '<p>Reabilitarea blocului de maternitate și implementarea proiectelor de modernizare a infrastructurii.</p>'
          },
          {
            title: '1964 – 2015: Consolidarea serviciilor spitalicești raionale',
            html: '<p>Dezvoltarea secțiilor de terapie, chirurgie, pediatrie și boli infecțioase pentru comunitatea din Criuleni.</p>'
          }
        ]
      }
    ]
  };

  const sectiiPage = {
    id: 'page-sectii',
    slug: 'sectii',
    title: 'Secții și subdiviziuni',
    seoTitle: 'Secții și Subdiviziuni Medicale (12) — IMSP SR Criuleni',
    seoDescription:
      'Descrierea completă a celor 12 secții și subdiviziuni medicale ale IMSP Spitalul Raional Criuleni.',
    visible: true,
    sections: [
      {
        id: 'sec-sectii-hero',
        type: 'pageHero',
        visible: true,
        anchor: '',
        eyebrow: 'DESCRIERE PER SECȚIE',
        title: 'Secții și subdiviziuni',
        titleEm: 'medicale (12).',
        lead: 'Descrierea completă a activității, domeniilor clinice, serviciilor medicale acordate, echipei și misiunii fiecărei subdiviziuni din cadrul IMSP Spitalul Raional Criuleni.',
        breadcrumbs: [
          { label: 'Acasă', url: '/' },
          { label: 'Secții și subdiviziuni', url: '' }
        ]
      },
      {
        id: 'sec-sectii-list',
        type: 'departments',
        visible: true,
        anchor: '',
        eyebrow: '',
        title: '',
        titleEm: '',
        lead: '',
        linkLabel: '',
        linkUrl: '',
        mode: 'all',
        featured: [],
        filterable: true,
        showSearch: true,
        muted: false
      }
    ]
  };

  const mediciPage = {
    id: 'page-medici',
    slug: 'medici',
    title: 'Echipa medicală',
    seoTitle: 'Echipa Medicală — Medici Specialiști — IMSP SR Criuleni',
    seoDescription: 'Echipa de medici specialiști a IMSP Spitalul Raional Criuleni și programul de consultații.',
    visible: true,
    sections: [
      {
        id: 'sec-medici-hero',
        type: 'pageHero',
        visible: true,
        anchor: '',
        eyebrow: 'SPECIALIȘTI ACREDITAȚI',
        title: 'Echipa medicală',
        titleEm: 'IMSP SR Criuleni.',
        lead: 'Căutați un medic specialist după nume sau secție și accesați portalul extern pentru programare la consultație.',
        breadcrumbs: [
          { label: 'Acasă', url: '/' },
          { label: 'Secții', url: '/sectii' },
          { label: 'Echipa medicală', url: '' }
        ]
      },
      {
        id: 'sec-medici-list',
        type: 'doctors',
        visible: true,
        anchor: '',
        eyebrow: '',
        title: '',
        titleEm: '',
        lead: '',
        linkLabel: '',
        linkUrl: '',
        mode: 'all',
        limit: 0,
        filterable: true,
        showSearch: true,
        muted: false
      }
    ]
  };

  const serviciiPage = {
    id: 'page-servicii',
    slug: 'servicii',
    title: 'Servicii și tarife',
    seoTitle: 'Servicii Medicale și Tarife CNAM — IMSP SR Criuleni',
    seoDescription: 'Catalogul serviciilor medicale, investigațiilor și tarifelor IMSP Spitalul Raional Criuleni.',
    visible: true,
    sections: [
      {
        id: 'sec-servicii-hero',
        type: 'pageHero',
        visible: true,
        anchor: '',
        eyebrow: 'CATALOG SERVICII & CNAM',
        title: 'Servicii medicale și',
        titleEm: 'investigații.',
        lead: 'Pacienții asigurați CNAM beneficiază de servicii gratuite în baza îndreptării medicale (Formular 027/e). Mai jos puteți consulta catalogul serviciilor și tarifele orientative pentru serviciile contra plată.',
        breadcrumbs: [
          { label: 'Acasă', url: '/' },
          { label: 'Servicii medicale și tarife', url: '' }
        ]
      },
      {
        id: 'sec-servicii-table',
        type: 'services',
        visible: true,
        anchor: '',
        showFilters: true,
        showSearch: true,
        showPrint: true,
        muted: false
      }
    ]
  };

  const pacientiPage = {
    id: 'page-pacienti',
    slug: 'pacienti',
    title: 'Pacienți',
    seoTitle: 'Ghid pentru Pacienți și Vizitatori — IMSP SR Criuleni',
    seoDescription:
      'Acte necesare la internare, programul de vizite, drepturile pacientului și răspunsuri la întrebări frecvente.',
    visible: true,
    sections: [
      {
        id: 'sec-pacienti-hero',
        type: 'pageHero',
        visible: true,
        anchor: '',
        eyebrow: 'INFORMAȚII PENTRU PACIENȚI',
        title: 'Ghid complet pentru',
        titleEm: 'pacienți și vizitatori.',
        lead: 'Tot ce trebuie să știți despre actele necesare la internare, programul de vizite, drepturile pacientului și pregătirea pentru investigații.',
        breadcrumbs: [
          { label: 'Acasă', url: '/' },
          { label: 'Pacienți și vizitatori', url: '' }
        ]
      },
      {
        id: 'sec-pacienti-details',
        type: 'detailCards',
        visible: true,
        anchor: 'ghid',
        eyebrow: 'PREGĂTIREA VIZITEI',
        title: 'Condiții și',
        titleEm: 'acte de internare.',
        lead: '',
        muted: false,
        cards: [
          {
            id: 'internare',
            badge: 'Internare programată',
            badgeClass: 'blue',
            title: 'Documente necesare la biroul de internări',
            html: '<p>Pentru internarea programată, pregătiți din timp documentele necesare și prezentați-vă la Biroul de Internări.</p>',
            list: [
              'Buletinul de identitate sau pașaportul (original)',
              'Polița de asigurare obligatorie de asistență medicală (CNAM)',
              'Îndreptarea pentru spitalizare (Formularul 027/e) de la medicul de familie sau Secția Consultativă',
              'Rezultatele analizelor și investigațiilor efectuate recent',
              'Certificatul de naștere al copilului (pentru internarea în Secția Pediatrie)'
            ],
            note: 'Înregistrarea internărilor programate are loc în zilele lucrătoare, între orele 08:00 și 14:00.',
            footerNote: '',
            footerLabel: '',
            footerUrl: ''
          },
          {
            id: 'internare-urgenta',
            badge: 'Internare de urgență',
            badgeClass: 'red',
            title: 'Acces imediat prin Camera de Gardă (24/24)',
            html: '<p>În cazurile de urgență medico-chirurgicală, internarea se efectuează <strong>24/24 prin Camera de Gardă</strong>, indiferent de deținerea poliței de asigurare sau a îndreptării medicale.</p>',
            list: [
              'Triaj medical imediat în funcție de gravitatea stării clinice',
              'Investigații diagnostice inițiale și stabilizarea funcțiilor vitale',
              'Obiecte personale recomandate: papuci lavabili, pijama, articole de igienă, apă plată'
            ],
            note: '',
            footerNote: 'Telefon Birou Internări: {phoneInternare}',
            footerLabel: 'Programare ambulatorie ↗',
            footerUrl: '@booking'
          }
        ]
      },
      {
        id: 'sec-pacienti-vizite',
        type: 'table',
        visible: true,
        anchor: 'vizite',
        eyebrow: 'ORAR DE ACCES',
        title: 'Programul de',
        titleEm: 'vizite.',
        lead: 'Respectarea orelor de vizită asigură odihna pacienților și efectuarea procedurilor medicale în siguranță.',
        muted: true,
        columns: ['Secția spitalicească', 'Luni – Vineri', 'Sâmbătă – Duminică', 'Condiții speciale de acces'],
        rows: [
          ['<strong>Secția Terapie generală &amp; Secția Chirurgie Generală</strong>', '15:00 – 19:00', '10:00 – 13:00 și 15:00 – 19:00', 'Max. 2 vizitatori simultan per pacient, halat și bahile'],
          ['<strong>Secția Obstetrică și ginecologie &amp; Secția Pediatrie</strong>', '16:00 – 18:30', '11:00 – 13:00 și 16:00 – 18:30', 'Acces permis doar persoanelor fără simptome respiratorii'],
          ['<strong>Secția Reabilitare Generală, Geriatrie și Îngrijiri Cronice</strong>', '14:00 – 19:00', '10:00 – 19:00', 'Sprijin pentru familie și instruirea aparținătorilor privind îngrijirea'],
          ['<strong>Secția Anestezie și Terapie Intensivă (ATI)</strong>', '12:00 – 13:00 și 17:00 – 18:00', '12:00 – 13:00 și 17:00 – 18:00', 'Vizită scurtă (10 min), doar rude de gradul I, cu acordul medicului'],
          ['<strong>Secția Boli Infecțioase</strong>', '<span class="badge amber">Acces restricționat — transmitere pachete prin registratură</span>', '—', 'Informații zilnice la telefonul secției: 0248 12 130']
        ],
        note: ''
      },
      {
        id: 'sec-pacienti-faq',
        type: 'accordion',
        visible: true,
        anchor: 'faq',
        eyebrow: 'DREPTURI & ÎNTREBĂRI FRECVENTE',
        title: 'Răspunsuri rapide',
        titleEm: 'pentru dumneavoastră.',
        lead: '',
        muted: false,
        firstOpen: true,
        items: [
          {
            title: 'Care sunt drepturile pacientului în IMSP SR Criuleni?',
            html: '<p>Pacientul are dreptul la asistență medicală gratuită în volumul stabilit de Programul Unic CNAM, la informare completă și clară privind diagnosticul și tratamentul, la confidențialitatea datelor medicale, la consimțământ informat și la tratament cu respect și demnitate.</p>'
          },
          {
            title: 'Pot solicita o consultație în Secția Consultativă fără îndreptare?',
            html: '<p>Da. În lipsa îndreptării Formular 027/e (sau a poliței de asigurare valabile), consultațiile în cele 13 specialități și investigațiile paraclinice se pot efectua contra plată conform catalogului oficial de tarife.</p>'
          },
          {
            title: 'Cum obțin extrasul din fișa medicală sau certificatul de concediu medical?',
            html: '<p>Extrasul din fișa medicală (epicriza) cu recomandările de conduită după externare și certificatul de concediu medical se eliberează la externare de către medicul curant, în baza buletinului de identitate.</p>'
          },
          {
            title: 'Cum mă programez pentru o consultație sau investigație?',
            html: '<p>Programările se realizează prin portalul extern dedicat (<a href="@booking" data-booking-link class="text-link">Programare online ↗</a>) sau telefonic la registratura instituției.</p>'
          }
        ]
      }
    ]
  };

  const transparentaPage = {
    id: 'page-transparenta',
    slug: 'transparenta',
    title: 'Transparență decizională',
    seoTitle: 'Transparență Decizională, Achiziții și Cariere — IMSP SR Criuleni',
    seoDescription:
      'Rapoarte de activitate, planuri de achiziții publice, buget executat, acte normative interne și posturi vacante.',
    visible: true,
    sections: [
      {
        id: 'sec-transparenta-hero',
        type: 'pageHero',
        visible: true,
        anchor: '',
        eyebrow: 'GUVERNANȚĂ PUBLICĂ',
        title: 'Transparență, achiziții și',
        titleEm: 'cariere.',
        lead: 'Publicăm periodic rapoartele de activitate, planurile de achiziții publice, bugetul executat, actele normative interne și posturile vacante.',
        breadcrumbs: [
          { label: 'Acasă', url: '/' },
          { label: 'Transparență decizională', url: '' }
        ]
      },
      {
        id: 'sec-transparenta-docs',
        type: 'documents',
        visible: true,
        anchor: '',
        showFilters: true,
        showSearch: true,
        muted: false
      }
    ]
  };

  const contactPage = {
    id: 'page-contact',
    slug: 'contact',
    title: 'Contact',
    seoTitle: 'Contacte, Telefoane și Localizare — IMSP SR Criuleni',
    seoDescription: 'Adresa oficială, telefoanele subdiviziunilor medicale și schema orientativă a campusului spitalului.',
    visible: true,
    sections: [
      {
        id: 'sec-contact-hero',
        type: 'pageHero',
        visible: true,
        anchor: '',
        eyebrow: 'DATE DE CONTACT & LOCALIZARE',
        title: 'Date de contact',
        titleEm: 'IMSP SR Criuleni.',
        lead: 'Adresa oficială, numerele de telefon ale subdiviziunilor medicale și schema orientativă a blocurilor spitalului.',
        breadcrumbs: [
          { label: 'Acasă', url: '/' },
          { label: 'Contacte', url: '' }
        ]
      },
      {
        id: 'sec-contact-boxes',
        type: 'contactGrid',
        visible: true,
        anchor: '',
        eyebrow: '',
        title: '',
        titleEm: '',
        items: [
          { label: 'ADRESĂ POȘTALĂ', value: '{address}', linkType: 'text' },
          { label: 'CAMERA DE GARDĂ (24/24)', value: '{phoneUrgenta}', linkType: 'phone', suffix: ' • Urgențe: 112' },
          { label: 'ANTICAMERĂ / SECRETARIAT', value: '{phoneAdmin}', linkType: 'phone', suffix: ' • L–V: 08:00 – 16:30' },
          { label: 'BIROU INTERNĂRI', value: '{phoneInternare}', linkType: 'phone', suffix: '' },
          { label: 'E-MAIL OFICIAL', value: '{email}', linkType: 'email', suffix: '' },
          { label: 'AUDIENȚA CETĂȚENILOR', value: '{audienceHours}', linkType: 'text', suffix: '' }
        ]
      },
      {
        id: 'sec-contact-map',
        type: 'campusMap',
        visible: true,
        anchor: '',
        eyebrow: 'ORIENTARE ÎN SPITAL',
        title: 'Planul campusului și',
        titleEm: 'blocurile clinice.',
        linkLabel: 'Deschide în Google Maps ↗',
        linkUrl: 'https://www.google.com/maps/search/?api=1&query=Criuleni+str.+Nationala+37',
        muted: true,
        blocks: [
          { label: 'BLOC A — URGENȚE', lines: ['Camera de Gardă 24/24', '& Secția ATI'], phone: 'Tel: 0248 12 103', color: '#D92D0B' },
          { label: 'BLOC CENTRAL', lines: ['Terapie generală • Chirurgie', 'Imagistică • Laborator • Transfuzie', 'Secția Consultativă'], phone: 'Tel: 0248 12 123 / 124', color: '#01338C' },
          { label: 'MATERNITATE', lines: ['Obstetrică și ginecologie', '& Secția Pediatrie'], phone: 'Tel: 0248 12 115', color: '#1F9D55' },
          { label: 'BLOC B', lines: ['Reabilitare Generală,', 'Geriatrie & Cronice'], phone: 'Tel: 0248 12 145', color: '#2E64D0' },
          { label: 'PAVILION C', lines: ['Boli Infecțioase'], phone: '0248 12 130', color: '#D97706' }
        ]
      }
    ]
  };

  const departments = legacy.departments.map((d) => ({ ...d, visible: true }));
  const doctors = legacy.doctors.map((d) => ({ ...d, visible: true }));
  const services = legacy.services.map((s) => ({ ...s, visible: true }));
  const transparencyDocs = legacy.transparencyDocs.map((d) => ({
    ...d,
    visible: true,
    fileUrl: '',
    fileName: ''
  }));

  return {
    schemaVersion: 2,
    settings,
    navigation,
    pages: [homePage, desprePage, sectiiPage, mediciPage, serviciiPage, pacientiPage, transparentaPage, contactPage],
    collections: {
      departments,
      doctors,
      services,
      transparencyDocs
    }
  };
}

module.exports = { buildSeedContent, SEED_MEDIA };
