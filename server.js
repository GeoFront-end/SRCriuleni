'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const {
  HttpError, escapeHtml, nowIso, isValidEmail, randomToken,
  parseCookies, setCookie, sendJson, sendHtml, sendText, redirect, readBody, readJson, clientIp, cleanText
} = require('./lib/util');
const { openDb } = require('./lib/db');
const { createMailer } = require('./lib/mailer');
const {
  ROLES, ROLE_LABELS, SESSION_COOKIE, validatePassword, verifyPassword, hashPassword, DUMMY_HASH, createAuth, createRateLimiter
} = require('./lib/auth');
const { parseMultipart, imageDimensions } = require('./lib/multipart');
const { getSchema, normalizeContent } = require('./lib/sections');
const { renderDocument, renderNotFoundPage } = require('./lib/render');

const ROOT = __dirname;
const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

const EXT_MIME = {
  jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif',
  pdf: 'application/pdf', doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  csv: 'text/csv', txt: 'text/plain'
};

const STATIC_MIME = {
  '.css': 'text/css; charset=utf-8', '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.webp': 'image/webp', '.gif': 'image/gif', '.ico': 'image/x-icon', '.json': 'application/json; charset=utf-8',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain; charset=utf-8'
};

const LEGACY_REDIRECTS = {
  'Index.html': '/', 'index.html': '/',
  'pages/Index.html': '/', 'pages/index.html': '/',
  'pages/despre.html': '/despre', 'pages/sectii.html': '/sectii', 'pages/medici.html': '/medici',
  'pages/pacienti.html': '/pacienti', 'pages/transparenta.html': '/transparenta',
  'pages/contact.html': '/contact', 'pages/admin.html': '/admin',
  'pages/noutati.html': null, 'noutati.html': null, 'noutati': null, 'pages/noutati': null
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; script-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'"
};

function sniffMatches(ext, buf) {
  if (!buf || !buf.length) return false;
  const startsWith = (bytes, offset = 0) => bytes.every((b, i) => buf[offset + i] === b);
  switch (ext) {
    case 'jpg': case 'jpeg': return startsWith([0xff, 0xd8, 0xff]);
    case 'png': return startsWith([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    case 'gif': return buf.subarray(0, 4).toString('ascii') === 'GIF8';
    case 'webp': return buf.subarray(0, 4).toString('ascii') === 'RIFF' && buf.subarray(8, 12).toString('ascii') === 'WEBP';
    case 'pdf': return buf.subarray(0, 5).toString('ascii') === '%PDF-';
    case 'docx': case 'xlsx': case 'pptx': return startsWith([0x50, 0x4b, 0x03, 0x04]);
    case 'doc': case 'xls': case 'ppt': return startsWith([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
    case 'csv': case 'txt': return !buf.subarray(0, 512).includes(0x00);
    default: return false;
  }
}

function validateUpload(file) {
  const original = String(file.filename || '').trim();
  const ext = (original.split('.').pop() || '').toLowerCase();
  if (!original || !ext || !EXT_MIME[ext]) {
    throw new HttpError(400, 'Tipul fișierului nu este permis. Sunt acceptate imagini (JPG, PNG, WEBP, GIF) și documente (PDF, DOC, DOCX, XLS, XLSX, PPT, PPTX, CSV, TXT).', 'invalid_file_type');
  }
  if (!file.data || !file.data.length) throw new HttpError(400, 'Fișierul este gol.', 'empty_file');
  if (file.data.length > MAX_UPLOAD_BYTES) throw new HttpError(413, 'Fișierul depășește limita de 25 MB.', 'file_too_large');
  if (!sniffMatches(ext, file.data)) {
    throw new HttpError(400, 'Conținutul fișierului nu corespunde extensiei sale.', 'file_signature_mismatch');
  }
  const mime = EXT_MIME[ext];
  const isImage = mime.startsWith('image/');
  const dims = isImage ? imageDimensions(file.data) : null;
  const safeName = original.replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 180) || `fisier.${ext}`;
  return { ext, mime, isImage, originalName: safeName, width: dims?.width || null, height: dims?.height || null };
}

function createApp(options = {}) {
  const rootDir = options.rootDir || ROOT;
  const dataDir = options.dataDir || (process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(rootDir, 'data'));
  const uploadDir = options.uploadDir || (process.env.UPLOAD_DIR ? path.resolve(process.env.UPLOAD_DIR) : path.join(rootDir, 'uploads'));
  const mailWebhookUrl = options.mailWebhookUrl ?? process.env.MAIL_WEBHOOK_URL ?? '';
  const baseUrlOption = options.baseUrl ?? process.env.APP_BASE_URL ?? '';

  const db = openDb({ dataDir, uploadDir, rootDir });
  const mailer = createMailer({ dataDir, webhookUrl: mailWebhookUrl });
  const auth = createAuth(db);

  const limiterLogin = createRateLimiter({ max: 10, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 });
  const limiterLoginIp = createRateLimiter({ max: 50, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 });
  const limiterSensitive = createRateLimiter({ max: 30, windowMs: 15 * 60 * 1000, blockMs: 15 * 60 * 1000 });

  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(uploadDir, { recursive: true });

  function baseUrl(req) {
    if (baseUrlOption) return String(baseUrlOption).replace(/\/+$/, '');
    const host = req.headers.host || 'localhost';
    const proto = req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http';
    return `${proto}://${host}`;
  }

  function setSessionCookie(req, res, session) {
    const secure = req.headers['x-forwarded-proto'] === 'https' || Boolean(req.socket.encrypted);
    setCookie(res, SESSION_COOKIE, session.token, { maxAge: session.maxAge, httpOnly: true, sameSite: 'Lax', secure, path: '/' });
  }
  function clearSessionCookie(res) {
    setCookie(res, SESSION_COOKIE, '', { maxAge: 0, httpOnly: true, sameSite: 'Lax', path: '/' });
  }
  function currentAuth(req) {
    const cookies = parseCookies(req.headers.cookie);
    const token = cookies[SESSION_COOKIE] || '';
    const row = auth.getSessionUser(token);
    return { token, row, user: row ? auth.publicUser(row) : null };
  }
  function requireUser(req) {
    const ctx = currentAuth(req);
    if (!ctx.row) throw new HttpError(401, 'Autentificare necesară.', 'unauthenticated');
    return ctx;
  }
  function requirePublish(req) {
    const ctx = requireUser(req);
    if (!ctx.user.canPublish) throw new HttpError(403, 'Nu aveți permisiunea de a publica modificări. Doar administratorii pot publica.', 'forbidden');
    return ctx;
  }
  function requireSuperadmin(req) {
    const ctx = requireUser(req);
    if (!ctx.user.isSuperadmin) throw new HttpError(403, 'Această acțiune este permisă doar super-administratorilor.', 'forbidden');
    return ctx;
  }

  function registrationEnabled() {
    // Controlled by default: public self-registration stays off until a
    // super-administrator explicitly enables it (invite-only otherwise).
    return db.getMeta('registration_enabled') === '1';
  }

  async function sendMailSafe(message) {
    try {
      await mailer.send(message);
    } catch (err) {
      console.error('[mailer] Eroare:', err.message);
    }
  }

  // -------------------------------------------------------------------------
  // Static + media
  // -------------------------------------------------------------------------
  async function serveStatic(req, res, urlPath, baseDir, allowExts) {
    let rel;
    try {
      rel = decodeURIComponent(urlPath);
    } catch (_) {
      throw new HttpError(400, 'Cale invalidă.', 'bad_path');
    }
    const safeRel = rel.replace(/\\/g, '/').replace(/\/+/g, '/');
    if (safeRel.includes('..') || safeRel.includes('\u0000')) throw new HttpError(400, 'Cale invalidă.', 'bad_path');
    const full = path.resolve(baseDir, '.' + (safeRel.startsWith('/') ? safeRel : `/${safeRel}`));
    if (!full.startsWith(path.resolve(baseDir) + path.sep)) throw new HttpError(403, 'Acces interzis.', 'forbidden');
    const ext = path.extname(full).toLowerCase();
    if (!allowExts.includes(ext)) throw new HttpError(404, 'Resursa nu a fost găsită.', 'not_found');
    let stat;
    try {
      stat = await fs.promises.stat(full);
    } catch (_) {
      throw new HttpError(404, 'Resursa nu a fost găsită.', 'not_found');
    }
    if (!stat.isFile()) throw new HttpError(404, 'Resursa nu a fost găsită.', 'not_found');
    res.writeHead(200, {
      'Content-Type': STATIC_MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': 'no-cache',
      'Last-Modified': stat.mtime.toUTCString()
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(full).pipe(res);
  }

  async function serveMedia(req, res, id) {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) throw new HttpError(404, 'Fișierul nu a fost găsit.', 'not_found');
    const media = db.getMedia(id);
    if (!media) throw new HttpError(404, 'Fișierul nu a fost găsit.', 'not_found');
    const full = path.join(uploadDir, media.filename);
    let stat;
    try {
      stat = await fs.promises.stat(full);
    } catch (_) {
      throw new HttpError(404, 'Fișierul nu a fost găsit pe disc.', 'not_found');
    }
    const isPdf = media.mime === 'application/pdf';
    const inline = media.isImage || isPdf;
    const asciiName = media.originalName.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
    const disposition = `${inline ? 'inline' : 'attachment'}; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(media.originalName)}`;
    res.writeHead(200, {
      'Content-Type': media.mime,
      'Content-Length': stat.size,
      'Content-Disposition': disposition,
      'Cache-Control': 'public, max-age=3600',
      'Last-Modified': stat.mtime.toUTCString()
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(full).pipe(res);
  }

  // -------------------------------------------------------------------------
  // Public pages
  // -------------------------------------------------------------------------
  function findPageBySlug(content, slug) {
    return (content.pages || []).find((p) => p.slug === slug) || null;
  }

  function renderPublicPage(res, content, page, activePath, status = 200) {
    const html = renderDocument({ content, page, activePath });
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': Buffer.byteLength(html), 'Cache-Control': 'no-store' });
    res.end(html);
  }

  function renderNotFound(res, content, pathStr, status = 404) {
    const html = renderNotFoundPage(content, { path: pathStr });
    res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8', 'Content-Length': Buffer.byteLength(html), 'Cache-Control': 'no-store' });
    res.end(html);
  }

  function handlePublicPage(req, res, pathname) {
    const published = db.getPublished();
    let key = pathname.replace(/^\/+/, '').replace(/\/+$/, '');
    if (key === '') key = 'home';

    if (key === 'favicon.ico') {
      res.writeHead(204);
      return res.end();
    }
    if (key === 'robots.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
      return res.end('User-agent: *\nDisallow: /admin\nDisallow: /preview\nDisallow: /api\n');
    }
    if (key === 'sitemap.xml') {
      const base = baseUrl(req);
      const urls = (published.pages || []).filter((p) => p.visible !== false)
        .map((p) => `  <url><loc>${escapeHtml(`${base}${p.slug === 'home' ? '/' : `/${p.slug}`}`)}</loc></url>`).join('\n');
      const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
      res.writeHead(200, { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=600' });
      return res.end(xml);
    }

    if (Object.prototype.hasOwnProperty.call(LEGACY_REDIRECTS, key)) {
      const target = LEGACY_REDIRECTS[key];
      if (target === null) return renderNotFound(res, published, `/${key}`);
      return redirect(res, target, 301);
    }
    if (key.endsWith('.html')) {
      const slugCandidate = key.replace(/\.html$/, '');
      if (findPageBySlug(published, slugCandidate)) return redirect(res, `/${slugCandidate}`, 301);
      return renderNotFound(res, published, `/${key}`);
    }
    if (key === 'admin' || key === 'admin/') return serveAdminHtml(req, res);
    const page = findPageBySlug(published, key);
    if (!page || page.visible === false) {
      return renderNotFound(res, published, `/${key}`);
    }
    return renderPublicPage(res, published, page, key === 'home' ? '/' : `/${key}`);
  }

  function serveAdminHtml(req, res) {
    const file = path.join(rootDir, 'admin.html');
    const c = currentAuth(req);
    if (c.token) auth.destroySession(c.token);
    if (c.row) db.audit(c.row, 'logout', 'Sesiune invalidată la accesarea paginii de autentificare');
    clearSessionCookie(res);
    fs.readFile(file, 'utf8', (err, html) => {
      if (err) {
        sendText(res, 500, 'Panoul de administrare nu este disponibil.');
        return;
      }
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': Buffer.byteLength(html),
        'Cache-Control': 'no-store'
      });
      res.end(req.method === 'HEAD' ? undefined : html);
    });
  }

  function handlePreview(req, res, pathname) {
    const c = currentAuth(req);
    if (!c.row) {
      const next = encodeURIComponent(pathname);
      return redirect(res, `/admin?next=${next}`, 302);
    }
    const parts = pathname.split('/').filter(Boolean);
    // /preview/:slug
    if (parts[0] === 'preview' && parts.length === 2) {
      const slug = decodeURIComponent(parts[1]);
      const row = db.getContentRow();
      const page = findPageBySlug(row.draft, slug);
      if (!page) {
        return sendHtml(res, 404, renderNotFoundPage(row.draft, { path: pathname, preview: true }), { 'Cache-Control': 'no-store' });
      }
      const html = renderDocument({
        content: row.draft,
        page,
        activePath: slug === 'home' ? '/' : `/${slug}`,
        preview: true,
        previewLabel: `Ciornă rev. ${row.draftRev} (${row.draftUpdatedAt}) — nu este vizibilă publicului.`
      });
      return sendHtml(res, 200, html, { 'Cache-Control': 'no-store' });
    }
    // /preview/version/:id/:slug
    if (parts[0] === 'preview' && parts[1] === 'version' && parts.length === 4) {
      const versionId = Number(parts[2]);
      const slug = decodeURIComponent(parts[3]);
      const version = db.getVersion(versionId);
      if (!version) {
        return sendHtml(res, 404, renderNotFoundPage(db.getDraft(), { path: pathname, preview: true }), { 'Cache-Control': 'no-store' });
      }
      const page = findPageBySlug(version.snapshot, slug);
      if (!page) {
        return sendHtml(res, 404, renderNotFoundPage(version.snapshot, { path: pathname, preview: true }), { 'Cache-Control': 'no-store' });
      }
      const html = renderDocument({
        content: version.snapshot,
        page,
        activePath: slug === 'home' ? '/' : `/${slug}`,
        preview: true,
        previewLabel: `Versiunea #${version.id} — ${version.label} (${version.createdAt}) — previzualizare.`
      });
      return sendHtml(res, 200, html, { 'Cache-Control': 'no-store' });
    }
    throw new HttpError(404, 'Previzualizarea nu a fost găsită.', 'not_found');
  }

  // -------------------------------------------------------------------------
  // Auth API
  // -------------------------------------------------------------------------
  async function handleAuth(req, res, method, sub) {
    const ip = clientIp(req);
    if (method === 'GET' && sub === 'status') {
      const c = currentAuth(req);
      const settings = db.getPublished().settings || {};
      return sendJson(res, 200, {
        setupRequired: auth.isSetupRequired(),
        authenticated: Boolean(c.user),
        user: c.user,
        registrationEnabled: registrationEnabled(),
        branding: { institutionName: settings.institutionName || 'IMSP SR CRIULENI', fullTitle: settings.fullTitle || 'IMSP Spitalul Raional Criuleni' }
      });
    }

    if (method === 'POST' && sub === 'setup') {
      const body = await readJson(req, 16 * 1024);
      if (!auth.isSetupRequired()) throw new HttpError(403, 'Configurarea inițială a fost deja finalizată.', 'already_setup');
      const name = cleanText(body.name, 120) || 'Administrator';
      const email = String(body.email || '').trim().toLowerCase();
      if (!isValidEmail(email)) throw new HttpError(400, 'Introduceți o adresă de email validă.', 'invalid_email');
      const pwdErr = validatePassword(body.password);
      if (pwdErr) throw new HttpError(400, pwdErr, 'weak_password');
      const result = db.tx(() => {
        if (auth.countUsers() > 0) throw new HttpError(403, 'Configurarea inițială a fost deja finalizată.', 'already_setup');
        const user = auth.createUser({ email, name, role: 'superadmin', status: 'active', password: body.password, emailVerified: true });
        db.audit(user, 'setup', `Cont super-administrator creat: ${email}`);
        return user;
      });
      const previous = currentAuth(req);
      if (previous.token) auth.destroySession(previous.token);
      const session = auth.createSession(result.id, { ip, userAgent: req.headers['user-agent'] || '' });
      setSessionCookie(req, res, session);
      return sendJson(res, 201, { ok: true, user: auth.publicUser(result) });
    }

    if (method === 'POST' && sub === 'login') {
      const body = await readJson(req, 16 * 1024);
      const email = String(body.email || '').trim().toLowerCase();
      const password = String(body.password || '');
      const key = `${ip}|${email}`;
      const c1 = limiterLogin.check(key);
      const c2 = limiterLoginIp.check(ip);
      if (!c1.allowed || !c2.allowed) {
        const retry = Math.max(c1.retryAfter || 0, c2.retryAfter || 0, 60);
        res.setHeader('Retry-After', String(retry));
        throw new HttpError(429, `Prea multe încercări eșuate. Reîncercați peste ${Math.ceil(retry / 60)} minute.`, 'rate_limited');
      }
      const user = isValidEmail(email) ? auth.findUserByEmail(email) : null;
      const storedHash = user ? user.password_hash : DUMMY_HASH;
      const ok = verifyPassword(password, storedHash);
      if (!user || !ok) {
        limiterLogin.fail(key);
        limiterLoginIp.fail(ip);
        db.audit(null, 'login_failed', `Email: ${email.slice(0, 120)} • IP: ${ip}`);
        throw new HttpError(401, 'Email sau parolă incorectă.', 'invalid_credentials');
      }
      if (user.status === 'invited') {
        throw new HttpError(403, 'Contul nu a fost activat. Folosiți linkul de invitație primit pe email.', 'invite_pending');
      }
      if (user.status === 'pending_verification') {
        throw new HttpError(403, 'Adresa de email nu a fost încă verificată. Accesați linkul primit pe email.', 'pending_verification');
      }
      if (user.status === 'pending_approval') {
        throw new HttpError(403, 'Contul este în așteptarea aprobării unui super-administrator.', 'pending_approval');
      }
      if (user.status !== 'active') {
        throw new HttpError(403, 'Contul este dezactivat. Contactați administratorul.', 'account_disabled');
      }
      limiterLogin.reset(key);
      const previous = currentAuth(req);
      if (previous.token) auth.destroySession(previous.token);
      const session = auth.createSession(user.id, { ip, userAgent: req.headers['user-agent'] || '' });
      db.raw.prepare('UPDATE users SET last_login_at = ? WHERE id = ?').run(nowIso(), user.id);
      db.audit(user, 'login', `Autentificare reușită • IP: ${ip}`);
      setSessionCookie(req, res, session);
      return sendJson(res, 200, { ok: true, user: auth.publicUser(user) });
    }

    if (method === 'POST' && sub === 'logout') {
      const c = currentAuth(req);
      if (c.token) auth.destroySession(c.token);
      if (c.row) db.audit(c.row, 'logout', 'Deconectare');
      clearSessionCookie(res);
      return sendJson(res, 200, { ok: true });
    }

    if (method === 'POST' && sub === 'register') {
      const rl = limiterSensitive.check(`register|${ip}`);
      if (!rl.allowed) throw new HttpError(429, 'Prea multe solicitări. Reîncercați mai târziu.', 'rate_limited');
      limiterSensitive.fail(`register|${ip}`);
      if (!registrationEnabled()) throw new HttpError(403, 'Înregistrarea publică este dezactivată. Solicitați o invitație de la un super-administrator.', 'registration_disabled');
      const body = await readJson(req, 16 * 1024);
      const name = cleanText(body.name, 120);
      const email = String(body.email || '').trim().toLowerCase();
      if (!name) throw new HttpError(400, 'Introduceți numele complet.', 'invalid_name');
      if (!isValidEmail(email)) throw new HttpError(400, 'Introduceți o adresă de email validă.', 'invalid_email');
      const pwdErr = validatePassword(body.password);
      if (pwdErr) throw new HttpError(400, pwdErr, 'weak_password');
      const existing = auth.findUserByEmail(email);
      if (existing) {
        // Do not disclose whether the account exists.
        if (existing.status === 'pending_verification') {
          const t = auth.createToken({ userId: existing.id, type: 'verify', email, name: existing.name, role: existing.role, ttlMs: 24 * 3600 * 1000 });
          const verifyUrl = `${baseUrl(req)}/admin?verify=${encodeURIComponent(t.token)}`;
          await sendMailSafe({ to: email, subject: 'Verificare cont — IMSP SR Criuleni', text: `Bună ziua, ${existing.name || ''}\n\nConfirmați adresa de email pentru contul de administrare: ${verifyUrl}\n\nLinkul expiră în 24 de ore.`, meta: { type: 'verify' } });
        }
        return sendJson(res, 200, { ok: true, message: 'Dacă adresa de email este validă, am trimis un link de verificare. Un super-administrator va aproba apoi contul.' });
      }
      const user = auth.createUser({ email, name, role: 'editor', status: 'pending_verification', password: body.password, emailVerified: false });
      const t = auth.createToken({ userId: user.id, type: 'verify', email, name, role: user.role, ttlMs: 24 * 3600 * 1000 });
      const verifyUrl = `${baseUrl(req)}/admin?verify=${encodeURIComponent(t.token)}`;
      db.audit(user, 'register', `Cerere de cont nou: ${email}`);
      await sendMailSafe({
        to: email,
        subject: 'Confirmare adresă de email — IMSP SR Criuleni',
        text: `Bună ziua, ${name}\n\nAți solicitat un cont de administrare pentru site-ul IMSP Spitalul Raional Criuleni.\nConfirmați adresa de email accesând: ${verifyUrl}\n\nLinkul expiră în 24 de ore. După confirmare, contul va fi aprobat de un super-administrator.`,
        meta: { type: 'verify' }
      });
      return sendJson(res, 200, { ok: true, message: 'Cererea a fost înregistrată. Verificați adresa de email pentru linkul de confirmare.' });
    }

    if (method === 'POST' && sub === 'verify-email') {
      const body = await readJson(req, 16 * 1024);
      const row = auth.consumeToken(body.token, 'verify');
      const user = auth.findUserById(row.user_id);
      if (!user) throw new HttpError(400, 'Contul asociat nu mai există.', 'invalid_token');
      if (user.status === 'pending_verification') {
        auth.updateUser(user.id, { email_verified: 1, status: 'pending_approval' });
        db.audit(user, 'verify_email', `Email confirmat: ${user.email}`);
      }
      return sendJson(res, 200, { ok: true, status: user.status === 'pending_verification' ? 'pending_approval' : user.status, message: 'Adresa de email a fost confirmată. Contul așteaptă aprobarea unui super-administrator.' });
    }

    if (method === 'GET' && sub.startsWith('invite/')) {
      const token = decodeURIComponent(sub.slice('invite/'.length));
      const row = auth.peekToken(token, 'invite');
      if (!row || row.used_at || row.expires_at < nowIso()) return sendJson(res, 200, { valid: false });
      return sendJson(res, 200, { valid: true, email: row.email, name: row.name, role: row.role, roleLabel: ROLE_LABELS[row.role] || row.role });
    }

    if (method === 'POST' && sub === 'accept-invite') {
      const body = await readJson(req, 16 * 1024);
      const pwdErr = validatePassword(body.password);
      if (pwdErr) throw new HttpError(400, pwdErr, 'weak_password');
      const preview = auth.peekToken(body.token, 'invite');
      if (!preview || preview.used_at || preview.expires_at < nowIso()) throw new HttpError(400, 'Linkul de invitație este invalid sau a expirat.', 'invalid_token');
      const name = cleanText(body.name, 120) || preview.name || 'Administrator';
      const user = auth.findUserById(preview.user_id);
      if (!user) throw new HttpError(400, 'Contul asociat invitației nu mai există.', 'invalid_token');
      auth.consumeToken(body.token, 'invite');
      const updated = auth.updateUser(user.id, { name, password_hash: hashPassword(body.password), status: 'active', email_verified: 1, approved_at: nowIso() });
      db.audit(updated, 'invite_accepted', `Invitație acceptată: ${updated.email}`);
      const session = auth.createSession(updated.id, { ip, userAgent: req.headers['user-agent'] || '' });
      setSessionCookie(req, res, session);
      return sendJson(res, 200, { ok: true, user: auth.publicUser(updated) });
    }

    if (method === 'POST' && sub === 'forgot-password') {
      const rl = limiterSensitive.check(`forgot|${ip}`);
      if (!rl.allowed) throw new HttpError(429, 'Prea multe solicitări. Reîncercați mai târziu.', 'rate_limited');
      limiterSensitive.fail(`forgot|${ip}`);
      const body = await readJson(req, 16 * 1024);
      const email = String(body.email || '').trim().toLowerCase();
      const user = isValidEmail(email) ? auth.findUserByEmail(email) : null;
      if (user && user.status === 'active') {
        const t = auth.createToken({ userId: user.id, type: 'reset', email, name: user.name, role: user.role, ttlMs: 60 * 60 * 1000 });
        const resetUrl = `${baseUrl(req)}/admin?reset=${encodeURIComponent(t.token)}`;
        db.audit(user, 'forgot_password', `Link de resetare parolei generat pentru ${email}`);
        await sendMailSafe({
          to: email,
          subject: 'Resetarea parolei — IMSP SR Criuleni',
          text: `Bună ziua, ${user.name || ''}\n\nAți solicitat resetarea parolei contului de administrare.\nAccesați linkul: ${resetUrl}\n\nLinkul expiră în 1 oră. Dacă nu ați solicitat acest lucru, ignorați mesajul.`,
          meta: { type: 'reset' }
        });
      }
      return sendJson(res, 200, { ok: true, message: 'Dacă există un cont activ cu această adresă, am trimis un link de resetare a parolei.' });
    }

    if (method === 'GET' && sub.startsWith('reset/')) {
      const token = decodeURIComponent(sub.slice('reset/'.length));
      const row = auth.peekToken(token, 'reset');
      if (!row || row.used_at || row.expires_at < nowIso()) return sendJson(res, 200, { valid: false });
      return sendJson(res, 200, { valid: true, email: row.email });
    }

    if (method === 'POST' && sub === 'reset-password') {
      const body = await readJson(req, 16 * 1024);
      const pwdErr = validatePassword(body.password);
      if (pwdErr) throw new HttpError(400, pwdErr, 'weak_password');
      const preview = auth.peekToken(body.token, 'reset');
      if (!preview || preview.used_at || preview.expires_at < nowIso()) throw new HttpError(400, 'Linkul de resetare este invalid sau a expirat.', 'invalid_token');
      const user = auth.findUserById(preview.user_id);
      if (!user || user.status !== 'active') throw new HttpError(400, 'Contul nu este activ.', 'invalid_token');
      auth.consumeToken(body.token, 'reset');
      auth.updateUser(user.id, { password_hash: hashPassword(body.password) });
      auth.destroyUserSessions(user.id);
      db.audit(user, 'reset_password', 'Parola a fost resetată prin link de recuperare');
      return sendJson(res, 200, { ok: true, message: 'Parola a fost schimbată. Vă puteți autentifica cu noua parolă.' });
    }

    if (method === 'GET' && sub === 'me') {
      const c = requireUser(req);
      return sendJson(res, 200, { user: c.user });
    }

    if (method === 'POST' && sub === 'change-password') {
      const c = requireUser(req);
      const body = await readJson(req, 16 * 1024);
      if (!verifyPassword(String(body.currentPassword || ''), c.row.password_hash)) {
        throw new HttpError(400, 'Parola actuală este incorectă.', 'invalid_password');
      }
      const pwdErr = validatePassword(body.newPassword);
      if (pwdErr) throw new HttpError(400, pwdErr, 'weak_password');
      if (body.currentPassword === body.newPassword) throw new HttpError(400, 'Parola nouă trebuie să fie diferită de cea actuală.', 'same_password');
      auth.updateUser(c.row.id, { password_hash: hashPassword(body.newPassword) });
      auth.destroyUserSessions(c.row.id, c.token);
      db.audit(c.row, 'change_password', 'Parola contului a fost schimbată');
      return sendJson(res, 200, { ok: true, message: 'Parola a fost schimbată cu succes.' });
    }

    if (method === 'PATCH' && sub === 'profile') {
      const c = requireUser(req);
      const body = await readJson(req, 16 * 1024);
      const name = cleanText(body.name, 120);
      if (!name) throw new HttpError(400, 'Numele nu poate fi gol.', 'invalid_name');
      const updated = auth.updateUser(c.row.id, { name });
      db.audit(updated, 'profile_update', 'Numele contului a fost actualizat');
      return sendJson(res, 200, { ok: true, user: auth.publicUser(updated) });
    }

    throw new HttpError(404, 'Ruta nu a fost găsită.', 'not_found');
  }

  // -------------------------------------------------------------------------
  // Admin API
  // -------------------------------------------------------------------------
  async function handleAdmin(req, res, method, sub) {
    const c = requireUser(req);
    const userRow = c.row;

    if (method === 'GET' && sub === 'bootstrap') {
      const row = db.getContentRow();
      const users = c.user.isSuperadmin ? auth.listUsers() : null;
      const versions = db.listVersions(5);
      return sendJson(res, 200, {
        user: c.user,
        content: { draft: row.draft, published: row.published },
        draftRev: row.draftRev,
        publishedRev: row.publishedRev,
        draftUpdatedAt: row.draftUpdatedAt,
        draftUpdatedBy: row.draftUpdatedBy,
        publishedAt: row.publishedAt,
        publishedBy: row.publishedBy,
        schema: getSchema(),
        users,
        recentVersions: versions,
        stats: {
          pages: row.draft.pages.length,
          sections: row.draft.pages.reduce((n, p) => n + p.sections.length, 0),
          media: db.listMedia().length,
          departments: row.draft.collections.departments.length,
          doctors: row.draft.collections.doctors.length,
          services: row.draft.collections.services.length,
          docs: row.draft.collections.transparencyDocs.length,
          versions: db.listVersions(1000).length
        },
        registrationEnabled: registrationEnabled()
      });
    }

    if (method === 'GET' && sub === 'schema') {
      return sendJson(res, 200, { schema: getSchema() });
    }

    if (method === 'PUT' && sub === 'draft') {
      const body = await readJson(req, 6 * 1024 * 1024);
      const normalized = normalizeContent(body.data);
      normalized.updatedAt = undefined;
      const baseRev = body.baseRev !== undefined && body.baseRev !== null ? Number(body.baseRev) : null;
      const saved = db.saveDraft(normalized, userRow, {
        baseRev,
        createVersion: Boolean(body.createVersion),
        versionLabel: cleanText(body.versionLabel, 160),
        versionNote: cleanText(body.versionNote, 400)
      });
      db.audit(userRow, 'draft_saved', `Ciornă salvată — rev. ${saved.draftRev}${body.createVersion ? ' (versiune salvată în istoric)' : ''}`);
      return sendJson(res, 200, { ok: true, draftRev: saved.draftRev, draftUpdatedAt: saved.draftUpdatedAt, draft: normalized });
    }

    if (method === 'POST' && sub === 'publish') {
      const cpub = requirePublish(req);
      const body = await readJson(req, 64 * 1024);
      const note = cleanText(body.note, 300);
      const baseRev = body.baseRev !== undefined && body.baseRev !== null ? Number(body.baseRev) : null;
      const result = db.publishDraft(cpub.row, { baseRev, note });
      db.audit(cpub.row, 'published', `Modificări publicate — rev. ${result.publishedRev}${note ? ` • Notă: ${note}` : ''}`);
      return sendJson(res, 200, { ok: true, ...result });
    }

    if (method === 'GET' && sub === 'versions') {
      const row = db.getContentRow();
      return sendJson(res, 200, { versions: db.listVersions(100), current: { draftRev: row.draftRev, publishedRev: row.publishedRev, draftUpdatedAt: row.draftUpdatedAt, publishedAt: row.publishedAt } });
    }

    const versionMatch = /^versions\/(\d+)$/.exec(sub);
    if (method === 'GET' && versionMatch) {
      const version = db.getVersion(Number(versionMatch[1]));
      if (!version) throw new HttpError(404, 'Versiunea nu a fost găsită.', 'not_found');
      const pages = (version.snapshot.pages || []).map((p) => ({ slug: p.slug, title: p.title }));
      return sendJson(res, 200, { version: { ...version, snapshot: undefined }, pages });
    }

    const restoreMatch = /^versions\/(\d+)\/restore$/.exec(sub);
    if (method === 'POST' && restoreMatch) {
      const body = await readJson(req, 16 * 1024);
      const mode = body.mode === 'publish' ? 'publish' : 'draft';
      if (mode === 'publish') requirePublish(req);
      const result = db.restoreVersion(Number(restoreMatch[1]), mode, userRow);
      db.audit(userRow, 'version_restored', `Versiunea #${restoreMatch[1]} restaurată în ${mode === 'publish' ? 'publicat' : 'ciornă'}`);
      const row = db.getContentRow();
      return sendJson(res, 200, {
        ok: true, ...result,
        content: { draft: row.draft, published: row.published },
        draftRev: row.draftRev, publishedRev: row.publishedRev, publishedAt: row.publishedAt
      });
    }

    if (method === 'GET' && sub === 'audit') {
      return sendJson(res, 200, { entries: db.listAudit(150) });
    }

    // ---------- media ----------
    if (method === 'GET' && sub === 'media') {
      return sendJson(res, 200, { media: db.listMedia() });
    }

    if (method === 'POST' && sub === 'media') {
      const ctype = String(req.headers['content-type'] || '');
      if (!ctype.toLowerCase().startsWith('multipart/form-data')) throw new HttpError(400, 'Trimiteți fișierul ca formular multipart.', 'invalid_multipart');
      const buf = await readBody(req, MAX_UPLOAD_BYTES + 1024 * 1024);
      const { files } = parseMultipart(buf, ctype);
      const file = files.find((f) => f.field === 'file') || files[0];
      if (!file) throw new HttpError(400, 'Nu a fost primit niciun fișier.', 'no_file');
      const info = validateUpload(file);
      const id = `m-${randomToken(8)}`;
      const filename = `${id}.${info.ext}`;
      fs.writeFileSync(path.join(uploadDir, filename), file.data);
      const media = db.addMedia({ id, filename, originalName: info.originalName, mime: info.mime, size: file.data.length, width: info.width, height: info.height, uploadedBy: userRow.email });
      db.audit(userRow, 'media_uploaded', `Fișier încărcat: ${info.originalName} (${file.data.length} B) → ${media.url}`);
      return sendJson(res, 201, { ok: true, media });
    }

    const mediaFileMatch = /^media\/([A-Za-z0-9_-]{1,64})\/file$/.exec(sub);
    if (method === 'PUT' && mediaFileMatch) {
      const media = db.getMedia(mediaFileMatch[1]);
      if (!media) throw new HttpError(404, 'Fișierul nu a fost găsit.', 'not_found');
      const ctype = String(req.headers['content-type'] || '');
      if (!ctype.toLowerCase().startsWith('multipart/form-data')) throw new HttpError(400, 'Trimiteți fișierul ca formular multipart.', 'invalid_multipart');
      const buf = await readBody(req, MAX_UPLOAD_BYTES + 1024 * 1024);
      const { files } = parseMultipart(buf, ctype);
      const file = files.find((f) => f.field === 'file') || files[0];
      if (!file) throw new HttpError(400, 'Nu a fost primit niciun fișier.', 'no_file');
      const info = validateUpload(file);
      const newFilename = `${media.id}.${info.ext}`;
      fs.writeFileSync(path.join(uploadDir, newFilename), file.data);
      if (media.filename !== newFilename) {
        try { fs.unlinkSync(path.join(uploadDir, media.filename)); } catch (_) {}
      }
      db.raw.prepare('UPDATE media SET filename = ? WHERE id = ?').run(newFilename, media.id);
      const updated = db.updateMediaMeta(media.id, { originalName: info.originalName, mime: info.mime, size: file.data.length, width: info.width, height: info.height });
      db.audit(userRow, 'media_replaced', `Fișier înlocuit: ${info.originalName} → ${updated.url}`);
      return sendJson(res, 200, { ok: true, media: updated });
    }

    const mediaMatch = /^media\/([A-Za-z0-9_-]{1,64})$/.exec(sub);
    if (method === 'DELETE' && mediaMatch) {
      const media = db.getMedia(mediaMatch[1]);
      if (!media) throw new HttpError(404, 'Fișierul nu a fost găsit.', 'not_found');
      const usage = db.mediaUsage(media.id);
      if (usage > 0 && !(req.url.includes('force=1'))) {
        throw new HttpError(409, `Fișierul este folosit în conținutul site-ului (${usage} referințe). Ștergeți mai întâi referințele sau confirmați ștergerea forțată.`, 'media_in_use', { usage });
      }
      try { fs.unlinkSync(path.join(uploadDir, media.filename)); } catch (_) {}
      db.deleteMedia(media.id);
      db.audit(userRow, 'media_deleted', `Fișier șters: ${media.originalName} (${media.url})`);
      return sendJson(res, 200, { ok: true });
    }

    // ---------- users (superadmin) ----------
    if (sub === 'users' || sub.startsWith('users/')) {
      requireSuperadmin(req);

      if (method === 'GET' && sub === 'users') {
        return sendJson(res, 200, { users: auth.listUsers() });
      }

      if (method === 'POST' && sub === 'users/invite') {
        const body = await readJson(req, 16 * 1024);
        const email = String(body.email || '').trim().toLowerCase();
        const name = cleanText(body.name, 120);
        const role = ROLES.includes(body.role) ? body.role : 'editor';
        if (!isValidEmail(email)) throw new HttpError(400, 'Introduceți o adresă de email validă.', 'invalid_email');
        const existing = auth.findUserByEmail(email);
        if (existing && existing.status === 'active') throw new HttpError(409, 'Există deja un cont activ cu această adresă de email.', 'email_exists');
        if (existing && existing.status === 'pending_approval') throw new HttpError(409, 'Există deja o cerere în așteptare pentru această adresă.', 'email_exists');
        if (existing && existing.status === 'pending_verification') throw new HttpError(409, 'Există deja o cerere neconfirmată pentru această adresă.', 'email_exists');
        let target = existing;
        if (!target) {
          target = auth.createUser({ email, name: name || email.split('@')[0], role, status: 'invited', emailVerified: false });
        } else {
          target = auth.updateUser(target.id, { name: name || target.name, role, status: 'invited' });
        }
        const t = auth.createToken({ userId: target.id, type: 'invite', email, name: target.name, role, ttlMs: 48 * 3600 * 1000 });
        const inviteUrl = `${baseUrl(req)}/admin?invite=${encodeURIComponent(t.token)}`;
        db.audit(userRow, 'invite', `Invitație trimisă către ${email} (${ROLE_LABELS[role]})`);
        await sendMailSafe({
          to: email,
          subject: 'Invitație de administrare — IMSP SR Criuleni',
          text: `Bună ziua, ${target.name}\n\nAți fost invitat(ă) să administrați site-ul IMSP Spitalul Raional Criuleni cu rolul „${ROLE_LABELS[role]}”.\nActivați contul accesând: ${inviteUrl}\n\nLinkul expiră în 48 de ore.`,
          meta: { type: 'invite' }
        });
        return sendJson(res, 201, { ok: true, user: auth.publicUser(target), inviteUrl });
      }

      if (method === 'POST' && sub === 'users/settings/registration') {
        const body = await readJson(req, 4096);
        db.setMeta('registration_enabled', body.enabled ? '1' : '0');
        db.audit(userRow, 'settings_update', `Înregistrarea publică ${body.enabled ? 'activată' : 'dezactivată'}`);
        return sendJson(res, 200, { ok: true, registrationEnabled: registrationEnabled() });
      }

      const actionMatch = /^users\/(\d+)\/(approve|reject|resend-invite)$/.exec(sub);
      if (method === 'POST' && actionMatch) {
        const target = auth.findUserById(Number(actionMatch[1]));
        if (!target) throw new HttpError(404, 'Utilizatorul nu a fost găsit.', 'not_found');
        const action = actionMatch[2];
        if (action === 'approve') {
          if (target.status === 'pending_verification') throw new HttpError(400, 'Adresa de email nu a fost confirmată de utilizator.', 'not_verified');
          if (target.status !== 'pending_approval') throw new HttpError(400, 'Contul nu poate fi aprobat în starea actuală.', 'invalid_state');
          const body = await readJson(req, 4096);
          const role = ROLES.includes(body.role) ? body.role : target.role;
          const updated = auth.updateUser(target.id, { role, status: 'active', approved_by: userRow.id, approved_at: nowIso(), email_verified: 1 });
          db.audit(userRow, 'approve', `Cont aprobat: ${target.email} (${ROLE_LABELS[role]})`);
          await sendMailSafe({ to: target.email, subject: 'Cont aprobat — IMSP SR Criuleni', text: `Bună ziua, ${target.name}\n\nContul dumneavoastră a fost aprobat. Vă puteți autentifica la ${baseUrl(req)}/admin cu adresa ${target.email}.`, meta: { type: 'approved' } });
          return sendJson(res, 200, { ok: true, user: auth.publicUser(updated) });
        }
        if (action === 'reject') {
          if (target.status === 'active') throw new HttpError(400, 'Conturile active pot fi dezactivate, nu respinse.', 'invalid_state');
          auth.deleteUser(target.id);
          db.audit(userRow, 'reject', `Cerere de cont respinsă: ${target.email}`);
          return sendJson(res, 200, { ok: true });
        }
        if (action === 'resend-invite') {
          if (target.status !== 'invited') throw new HttpError(400, 'Utilizatorul nu are o invitație în așteptare.', 'invalid_state');
          const t = auth.createToken({ userId: target.id, type: 'invite', email: target.email, name: target.name, role: target.role, ttlMs: 48 * 3600 * 1000 });
          const inviteUrl = `${baseUrl(req)}/admin?invite=${encodeURIComponent(t.token)}`;
          db.audit(userRow, 'invite', `Invitație retrimisă către ${target.email}`);
          await sendMailSafe({ to: target.email, subject: 'Invitație de administrare (reamintire) — IMSP SR Criuleni', text: `Bună ziua, ${target.name}\n\nLink nou de activare a contului: ${inviteUrl}\n\nLinkul expiră în 48 de ore.`, meta: { type: 'invite' } });
          return sendJson(res, 200, { ok: true, inviteUrl });
        }
      }

      const userMatch = /^users\/(\d+)$/.exec(sub);
      if (userMatch) {
        const target = auth.findUserById(Number(userMatch[1]));
        if (!target) throw new HttpError(404, 'Utilizatorul nu a fost găsit.', 'not_found');
        if (method === 'PATCH') {
          const body = await readJson(req, 4096);
          if (target.id === userRow.id) throw new HttpError(400, 'Nu vă puteți modifica propriul rol sau propria stare.', 'invalid_self');
          const nextRole = body.role !== undefined && ROLES.includes(body.role) ? body.role : target.role;
          const nextStatus = body.status !== undefined && ['active', 'disabled'].includes(body.status) ? body.status : target.status;
          const superadmins = auth.listUsers().filter((u) => u.role === 'superadmin' && u.status === 'active');
          const wasActiveSuper = target.role === 'superadmin' && target.status === 'active';
          const stillActiveSuper = nextRole === 'superadmin' && nextStatus === 'active';
          if (wasActiveSuper && !stillActiveSuper && superadmins.length <= 1) {
            throw new HttpError(400, 'Trebuie să rămână cel puțin un super-administrator activ.', 'last_superadmin');
          }
          const updated = auth.updateUser(target.id, { role: nextRole, status: nextStatus });
          if (nextStatus !== 'active') auth.destroyUserSessions(target.id);
          db.audit(userRow, 'user_updated', `Utilizator ${target.email}: rol ${ROLE_LABELS[nextRole]}, stare ${nextStatus}`);
          return sendJson(res, 200, { ok: true, user: auth.publicUser(updated) });
        }
        if (method === 'DELETE') {
          if (target.id === userRow.id) throw new HttpError(400, 'Nu vă puteți șterge propriul cont.', 'invalid_self');
          if (target.role === 'superadmin' && target.status === 'active') {
            const superadmins = auth.listUsers().filter((u) => u.role === 'superadmin' && u.status === 'active');
            if (superadmins.length <= 1) throw new HttpError(400, 'Trebuie să rămână cel puțin un super-administrator activ.', 'last_superadmin');
          }
          auth.deleteUser(target.id);
          db.audit(userRow, 'user_deleted', `Utilizator șters: ${target.email}`);
          return sendJson(res, 200, { ok: true });
        }
      }
      throw new HttpError(404, 'Ruta nu a fost găsită.', 'not_found');
    }

    // ---------- backup ----------
    if (method === 'GET' && sub === 'backup') {
      const cbk = requireSuperadmin(req);
      const row = db.getContentRow();
      const payload = {
        app: 'srcriuleni-cms',
        version: 2,
        exportedAt: nowIso(),
        exportedBy: cbk.user.email,
        content: {
          draft: row.draft, published: row.published,
          draftRev: row.draftRev, publishedRev: row.publishedRev,
          draftUpdatedAt: row.draftUpdatedAt, publishedAt: row.publishedAt
        },
        media: db.listMedia().map((m) => ({ id: m.id, originalName: m.originalName, mime: m.mime, size: m.size, url: m.url, createdAt: m.createdAt }))
      };
      const body = JSON.stringify(payload, null, 2);
      res.writeHead(200, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Disposition': `attachment; filename="srcriuleni-backup-${new Date().toISOString().slice(0, 10)}.json"`,
        'Cache-Control': 'no-store',
        'Content-Length': Buffer.byteLength(body)
      });
      return res.end(body);
    }

    if (method === 'POST' && sub === 'backup/import') {
      const cbk = requireSuperadmin(req);
      const body = await readJson(req, 8 * 1024 * 1024);
      const source = body.content && body.content.draft ? body.content.draft : body.content;
      const normalized = normalizeContent(source);
      const saved = db.saveDraft(normalized, cbk.row, { createVersion: true, versionLabel: 'Import backup', versionNote: 'Conținut importat din fișier de backup' });
      db.audit(cbk.row, 'backup_imported', `Backup importat în ciornă — rev. ${saved.draftRev}`);
      return sendJson(res, 200, { ok: true, draftRev: saved.draftRev, draftUpdatedAt: saved.draftUpdatedAt, draft: normalized });
    }

    throw new HttpError(404, 'Ruta nu a fost găsită.', 'not_found');
  }

  // -------------------------------------------------------------------------
  // Main request handler
  // -------------------------------------------------------------------------
  async function handleRequest(req, res) {
    for (const [k, v] of Object.entries(SECURITY_HEADERS)) res.setHeader(k, v);
    const method = (req.method || 'GET').toUpperCase();
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch (_) {
      return sendText(res, 400, 'Cerere invalidă.');
    }
    const pathname = url.pathname;

    try {
      // CSRF protection for state-changing API calls.
      if (pathname.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
        const origin = req.headers.origin;
        const host = req.headers.host || '';
        if (origin) {
          let originHost = '';
          try { originHost = new URL(origin).host; } catch (_) {}
          if (originHost !== host) throw new HttpError(403, 'Cerere blocată de protecția CSRF (origine diferită).', 'csrf');
        } else if (req.headers.referer) {
          let refHost = '';
          try { refHost = new URL(req.headers.referer).host; } catch (_) {}
          if (refHost && refHost !== host) throw new HttpError(403, 'Cerere blocată de protecția CSRF (referrer diferit).', 'csrf');
        }
      }

      if (method === 'OPTIONS') {
        res.writeHead(204);
        return res.end();
      }

      if (pathname.startsWith('/api/')) {
        const rest = pathname.slice('/api/'.length).replace(/\/+$/, '');
        if (rest === 'auth' || rest.startsWith('auth/')) {
          return await handleAuth(req, res, method, rest.slice('auth'.length).replace(/^\//, ''));
        }
        if (rest === 'admin' || rest.startsWith('admin/')) {
          return await handleAdmin(req, res, method, rest.slice('admin'.length).replace(/^\//, ''));
        }
        if (rest === 'health' && method === 'GET') {
          return sendJson(res, 200, { ok: true, time: nowIso() });
        }
        throw new HttpError(404, 'Ruta API nu a fost găsită.', 'not_found');
      }

      if (!['GET', 'HEAD'].includes(method)) {
        return sendText(res, 405, 'Metodă nepermisă.');
      }

      if (pathname.startsWith('/styles/')) {
        return await serveStatic(req, res, pathname.slice('/styles/'.length), path.join(rootDir, 'styles'), ['.css', '.jpg', '.jpeg', '.png', '.webp', '.gif', '.svg', '.ico', '.woff2', '.woff']);
      }
      if (pathname.startsWith('/scripts/')) {
        return await serveStatic(req, res, pathname.slice('/scripts/'.length), path.join(rootDir, 'scripts'), ['.js']);
      }
      if (pathname.startsWith('/uploads/media/')) {
        const id = pathname.slice('/uploads/media/'.length);
        return await serveMedia(req, res, id);
      }
      if (pathname.startsWith('/preview/')) {
        return handlePreview(req, res, pathname);
      }
      if (pathname === '/admin' || pathname === '/admin/') {
        return serveAdminHtml(req, res);
      }
      if (pathname.startsWith('/admin/')) {
        return redirect(res, '/admin', 302);
      }
      return handlePublicPage(req, res, pathname);
    } catch (err) {
      if (res.headersSent) {
        try { res.end(); } catch (_) {}
        return;
      }
      if (err instanceof HttpError) {
        if (err.code === 'too_large' || err.code === 'file_too_large') {
          res.setHeader('Connection', 'close');
        }
        if (pathname.startsWith('/api/')) {
          return sendJson(res, err.status, { error: err.code || 'error', message: err.message, ...(err.extra ? { extra: err.extra } : {}) });
        }
        return sendText(res, err.status, err.message);
      }
      console.error('[server] Eroare neașteptată:', err);
      if (pathname.startsWith('/api/')) {
        return sendJson(res, 500, { error: 'internal_error', message: 'A apărut o eroare internă de server.' });
      }
      return sendText(res, 500, 'A apărut o eroare internă de server.');
    }
  }

  const server = http.createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      console.error('[server] Eroare necontrolată:', err);
      if (!res.headersSent) sendText(res, 500, 'Eroare internă.');
      else try { res.end(); } catch (_) {}
    });
  });

  return { server, db, auth, mailer, handleRequest };
}

function start() {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '127.0.0.1';
  const app = createApp();
  app.server.listen(port, host, () => {
    console.log(`IMSP SR Criuleni rulează la http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
    console.log(`Panou administrare: http://${host === '0.0.0.0' ? 'localhost' : host}:${port}/admin`);
    console.log(`Baza de date: ${app.db.dbPath}`);
  });
  const shutdown = () => {
    app.server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  return app;
}

if (require.main === module) start();

module.exports = { createApp, start };
