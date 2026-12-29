# IMSP Spitalul Raional Criuleni — site public și CMS

Site-ul instituțional al IMSP Spitalul Raional Criuleni, cu panou de administrare complet (CMS) pentru personalul ne-tehnic. Proiectul folosește Node.js fără dependențe externe, SQLite (`node:sqlite`) pentru persistență și renderizare pe server pentru paginile publice.

## Cerințe

- Node.js **22.5+** (recomandat 23+), pentru `node:sqlite` și `fetch`/`WebSocket` globale
- Google Chrome (doar pentru testele end-to-end în browser)

## Pornire

```bash
npm start
# sau
node --disable-warning=ExperimentalWarning server.js
```

Site public: <http://127.0.0.1:3000>  
Panou administrare: <http://127.0.0.1:3000/admin>

La primul acces în `/admin`, dacă nu există încă niciun cont, se afișează ecranul de configurare inițială unde se creează contul de super-administrator. Baza de date (`data/srcriuleni.db`) și fișierele încărcate (`uploads/`) se creează automat.

La pornirea pe o bază de date existentă, migrarea conținutului (`content_migration_v4`, idempotentă) se aplică automat o singură dată: înlocuiește `24/7` cu `24/24`, elimină pagina/routele și referințele publice pentru servicii/tarife și harta campusului, trece pe iconițele medicale uniforme și pe noul meniu de secții. Conturile, parolele, setările oficiale și colecția istorică de servicii din baza de date sunt păstrate.

## Variabile de mediu

| Variabilă | Implicit | Rol |
| --- | --- | --- |
| `PORT` | `3000` | Portul HTTP |
| `HOST` | `127.0.0.1` | Interfața de ascultare |
| `DATA_DIR` | `./data` | Directorul bazei de date SQLite și al outbox-ului de email |
| `UPLOAD_DIR` | `./uploads` | Directorul fișierelor media încărcate |
| `APP_BASE_URL` | derivat din request | URL-ul public folosit în linkurile din emailuri |
| `MAIL_WEBHOOK_URL` | gol | Endpoint opțional care primește mesajele de email în format JSON |
| `SESSION_TTL_HOURS` | `24` | Durata sesiunii de administrare |
| `TRUST_PROXY` | `0` | Setați `1` în spatele unui proxy invers de încredere (X-Forwarded-For) |

## Emailuri și outbox

Fără un webhook configurat, mesajele (verificare email, invitație, resetare parolă, notificări) sunt salvate ca fișiere JSON în `${DATA_DIR}/outbox/`. În dezvoltare, linkurile de activare/resetare pot fi copiate din aceste fișiere. Panoul afișează de asemenea linkul de invitație la crearea invitației.

## Autentificare și roluri

- **Fiecare acces la `/admin` cere explicit email și parolă.** Panoul nu restaurează automat sesiunea anterioară, nu afișează interfața de administrare înainte de autentificare și invalidează pe server tokenul sesiunii precedente la deschiderea paginii `/admin`; toate rutele și API-urile de administrare verifică sesiunea pe server.
- O autentificare nouă reînlocuiește tokenul sesiunii anterioare. Deconectarea cere confirmare, invalidează sesiunea pe server și redirecționează la ecranul de autentificare.
- Înregistrarea publică este **dezactivată implicit**. Accesul se face controlat: super-administratorul trimite invitații din **Utilizatori**.
- Dacă înregistrarea publică este activată explicit din **Utilizatori**, un cont nou trece prin: confirmarea adresei de email → aprobarea unui super-administrator → cont activ.
- Parolele sunt stocate doar ca hash `scrypt` cu sare; sesiunile folosesc token aleator stocat ca hash SHA-256, într-un cookie `HttpOnly` + `SameSite=Lax`. Autentificările repetate eșuate sunt limitate, iar cererile de modificare sunt protejate CSRF prin verificarea Origin/Referer.
- Roluri:
  - **Super-administrator**: toate capabilitățile, inclusiv gestionarea utilizatorilor, setările de înregistrare, backup/import și restaurarea versiunilor publicate.
  - **Administrator**: poate edita și publica modificări, gestiona conținutul și fișierele.
  - **Editor**: poate lucra doar cu ciorna și previzualizarea; nu poate publica.

## Funcționalități CMS

- **Pagini**: listă, creare, ștergere (cu confirmare), titlu/SEO, adresă, ordine, vizibilitate.
- **Secțiuni**: adăugare, ștergere, duplicare, ascundere/afișare și reordonare (drag-and-drop și butoane), cu editor vizual bazat pe tipuri de câmpuri.
- **Colecții**: secții medicale, medici, documente de transparență. Datele istorice din colecția `services` rămân în baza de date fără a fi expuse în site-ul public sau în editorul de colecții.
- **Sursă unică de adevăr**: secțiile, medicii și datele de contact introduse în Admin se reflectă automat în meniul principal, pagina principală, pagina `/sectii`, `/medici`, `/contact`, footer și căutare după salvare/publicare.
- **Medici — fotografie de profil**: fiecare medic are fotografia proprie, cu încărcare/înlocuire/ștergere și previzualizare în Admin. Imaginile sunt optimizate în browser (redimensionare max. 900px, WebP/JPEG) pentru încărcare rapidă, afișate uniform la 56×56 cu decupare `cover`/centrată. Fără fotografie (sau dacă fișierul nu poate fi încărcat) se afișează discret avatarul cu inițiale, fără imagini lipsă sau erori.
- **Menuri**: meniul principal (butonul principal al secțiunilor navighează la `/sectii`, săgeata deschide lista tuturor secțiunilor), bara de sus și linkurile din footer, cu submeniuri și ordonare.
- **Media**: încărcare imagini/PDF/DOC/DOCX/XLS/XLSX etc., înlocuire fișier păstrând același URL, ștergere; fișierele aflate în uz cer o confirmare suplimentară.
- **Setări instituționale**: date de contact, adresă, program, rețele sociale.
- **Confirmări unificate**: acțiunile importante sau distructive (deconectare, ștergere secție/medic/articol/pagină/fișier, publicare etc.) folosesc același modal cu explicații clare și opțiunile „Anulează” / „Confirmă”; anularea nu modifică baza de date.
- **Ciornă / previzualizare / publicare**: orice modificare se salvează mai întâi în ciornă; previzualizarea arată ciorna; publicarea o aplică imediat pe site-ul public. Datele persistă în SQLite peste refresh, deconectare și repornirea serverului.
- **Versiuni și jurnal**: istoric versiuni cu previzualizare și restaurare (în ciornă sau publicare directă pentru super-administrator), jurnal de activitate.
- **Backup**: export/import JSON al conținutului (super-administrator).
- **Acces rapid la site**: butonul permanent „Vezi site-ul” din antetul panoului (vizibil pe desktop, tabletă și mobil) deschide pagina publică `/` într-o filă nouă, fără a deconecta administratorul.

## Site public

- Pagini randate pe server cu antet, meniuri, footer și widget de accesibilitate comune: `/`, `/despre`, `/sectii`, `/medici`, `/pacienti`, `/transparenta`, `/contact`.
- Paginile și linkurile pentru servicii/tarife (`/servicii`, `/tarife`, variantele `.html`) și pagina `/noutati` au fost eliminate complet și răspund cu 404.
- Toate aparițiile „24/7” au fost înlocuite cu „24/24”.
- Meniul secțiilor este generat dinamic din colecția „Secții medicale” (nume identice în meniu, pagina principală, `/sectii` și Admin); toate secțiile vizibile apar fără omisiuni, cu iconițe medicale SVG uniforme.
- Pagina `/contact` folosește carduri instituționale și datele oficiale din CMS, fără hartă/plan al campusului.
- Widget de accesibilitate prezent pe toate paginile: contrast ridicat, tonuri de gri, mărirea/micșorarea textului, sublinierea linkurilor, resetare. Preferințele sunt salvate în `localStorage` (`srcriuleni_a11y_v2`) și supraviețuiesc navigării.
- Meniuri dropdown funcționale pe desktop, tabletă și mobil, cu navigare din tastatură și atribute ARIA.

## Teste

```bash
npm test          # API + HTTP + crawl linkuri + persistență la restart (56 teste)
npm run test:e2e  # browser headless Chrome via CDP (28 teste)
```

Testele pornesc serverul pe porturi temporare și folosesc directoare temporare pentru date/upload-uri. Pentru E2E se poate seta `CHROME_PATH`, `E2E_PORT` (implicit 4717) și `E2E_DEBUG_PORT` (implicit 9337).

## Publicare pe GitHub Pages

GitHub Pages servește doar fișiere statice, așa că site-ul public este exportat ca snapshot static în `docs/` (fără panoul de administrare):

```bash
npm run build:pages
# alt nume de repo: npm run build:pages -- --base=/NumeRepo
```

Exportul randează paginile publicate din baza de date locală în `docs/` (`index.html`, `<slug>/index.html`, `404.html`), copiază stilurile, scripturile și fișierele media necesare și rescrie linkurile pentru subcalea repo-ului (implicit `/SRCriuleni`). Pagina publică: <https://geofront-end.github.io/SRCriuleni/>. După modificări de conținut în CMS, rulați din nou `npm run build:pages` și faceți commit/push. Panoul `/admin` și API-ul CMS necesită serverul Node.

## Structură

```
server.js            serverul HTTP, rutele publice și API-ul CMS
lib/                 autentificare, bază de date, mailer, render SSR, secțiuni, iconițe, migrare conținut
content/legacy.json  conținutul inițial importat la prima inițializare (migrat automat)
scripts/             main.js (site public), a11y.js (accesibilitate), admin.js (SPA admin), build-pages.js (export static)
styles/              style.css (site public), admin.css (panou), resurse SVG
docs/                exportul static pentru GitHub Pages (generat de npm run build:pages)
admin.html           punctul de intrare al panoului de administrare
tests/               api.test.js și e2e.js
data/                baza de date SQLite și outbox (generat, ignorat de git)
uploads/             fișiere media încărcate (generat, ignorat de git)
```
