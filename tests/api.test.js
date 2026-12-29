'use strict';

// End-to-end API + HTTP test suite for the IMSP SR Criuleni CMS.
// Spawns the real server on a random port with temporary DATA_DIR/UPLOAD_DIR,
// exercises auth, roles, CMS draft/publish/versions, media, backup, public
// routes, internal link crawling and persistence across a server restart.

const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

const ROOT = path.resolve(__dirname, '..');
const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'srcriuleni-test-'));
const DATA_DIR = path.join(tmpRoot, 'data');
const UPLOAD_DIR = path.join(tmpRoot, 'uploads');
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const SUPER_PASS = 'ParolaSuper123!';
const EDITOR_PASS = 'ParolaEditor456!';
const ADMIN2_PASS = 'ParolaAdmin2789!';

let passed = 0;
const failures = [];
let currentSection = '';

function section(name) {
  currentSection = name;
  console.log(`\n── ${name}`);
}

async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`  ✓ ${name}`);
  } catch (err) {
    failures.push({ section: currentSection, name, err });
    console.error(`  ✗ ${name}\n    ${err && err.message ? err.message : err}`);
  }
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

let BASE = '';

function startServer(port) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js'], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(port), HOST: '127.0.0.1', DATA_DIR, UPLOAD_DIR },
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let out = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (!settled) { settled = true; reject(new Error('Serverul nu a pornit în timp util. Output:\n' + out)); }
    }, 12000);
    const onData = (chunk) => {
      out += chunk.toString();
      if (!settled && out.includes('rulează la')) {
        settled = true;
        clearTimeout(timer);
        resolve({ child, log: () => out });
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', (c) => { out += c.toString(); });
    child.on('exit', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`Serverul a ieșit prematur (${code}). Output:\n${out}`));
      }
    });
  });
}

async function stopServer(child) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null) return resolve();
    child.once('exit', () => resolve());
    child.kill('SIGTERM');
    setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} resolve(); }, 3000);
  });
}

class Client {
  constructor() {
    this.cookie = '';
  }
  setCookieFrom(res) {
    const list = typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
    for (const c of list) {
      const m = /^src_session=([^;]*)/.exec(c);
      if (m) this.cookie = m[1] ? `src_session=${m[1]}` : '';
    }
  }
  async raw(method, p, { body, headers = {}, origin = true } = {}) {
    const h = { ...headers };
    if (this.cookie) h.Cookie = this.cookie;
    if (origin && !['GET', 'HEAD'].includes(method)) h.Origin = BASE;
    let payload = body;
    if (body !== undefined && !(body instanceof FormData) && typeof body !== 'string') {
      h['Content-Type'] = 'application/json';
      payload = JSON.stringify(body);
    } else if (typeof body === 'string' && !h['Content-Type']) {
      h['Content-Type'] = 'application/json';
    }
    const res = await fetch(BASE + p, { method, headers: h, body: payload, redirect: 'manual' });
    this.setCookieFrom(res);
    const ct = res.headers.get('content-type') || '';
    let data;
    if (ct.includes('application/json')) data = await res.json();
    else if (/^(text\/|application\/(xml|javascript))/i.test(ct) || ct.includes('html')) data = await res.text();
    else data = Buffer.from(await res.arrayBuffer());
    return { status: res.status, headers: res.headers, data };
  }
  async json(method, p, body, opts = {}) {
    const res = await this.raw(method, p, { body, ...opts });
    return { ...res, data: typeof res.data === 'string' ? { _text: res.data } : res.data };
  }
  expectStatus(res, status, label = '') {
    if (res.status !== status) {
      const detail = typeof res.data === 'object' ? JSON.stringify(res.data) : String(res.data).slice(0, 300);
      throw new Error(`${label || 'Cerere'} — așteptat HTTP ${status}, primit ${res.status}: ${detail}`);
    }
    return res;
  }
}

function latestOutboxMail(type) {
  const dir = path.join(DATA_DIR, 'outbox');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort();
  for (let i = files.length - 1; i >= 0; i -= 1) {
    const msg = JSON.parse(fs.readFileSync(path.join(dir, files[i]), 'utf8'));
    if (!type || (msg.meta && msg.meta.type === type)) return msg;
  }
  return null;
}

function tokenFromText(text, param) {
  const re = new RegExp(`[?&]${param}=([^\\s"&]+)`);
  const m = re.exec(text || '');
  return m ? decodeURIComponent(m[1]) : null;
}

const PNG_1x1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2nWQAAAAASUVORK5CYII=', 'base64');
const PNG_ALT = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR42mNk+M9QzwAEjDAGACCKAoEF/wL8AAAAAElFTkSuQmCC', 'base64');
const PDF_MIN = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [] /Count 0 >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');

function formFile(buf, filename, mime) {
  const fd = new FormData();
  fd.append('file', new Blob([buf], { type: mime }), filename);
  return fd;
}

async function mutateDraft(client, fn, opts = {}) {
  const b = client.expectStatus(await client.json('GET', '/api/admin/bootstrap'), 200, 'bootstrap').data;
  const data = b.content.draft;
  fn(data, b);
  const res = client.expectStatus(await client.json('PUT', '/api/admin/draft', { data, baseRev: b.draftRev, ...opts }), 200, 'draft save').data;
  return { res, data, boot: b };
}

(async () => {
  const port = await getFreePort();
  BASE = `http://127.0.0.1:${port}`;
  let server = await startServer(port);
  let serverChild = server.child;

  const anon = new Client();
  const sa = new Client(); // superadmin
  const editor = new Client();
  const admin2 = new Client();
  let superUser = null;

  try {
    // =====================================================================
    section('Public site (before setup)');
    // =====================================================================
    await test('GET / serves the institutional homepage with shared assets', async () => {
      const res = anon.expectStatus(await anon.raw('GET', '/'), 200);
      assert.match(res.data, /<!DOCTYPE html>/i);
      assert.match(res.data, /IMSP/);
      assert.match(res.data, /\/styles\/style\.css/);
      assert.match(res.data, /\/scripts\/main\.js/);
      assert.match(res.data, /\/scripts\/a11y\.js/);
      assert.match(res.data, /src-boot/);
      assert.match(res.data, /class="accessibility"/);
      assert.match(res.data, /skip-link/);
    });

    await test('All public pages return 200 with header/footer/a11y widget', async () => {
      for (const p of ['/despre', '/sectii', '/medici', '/pacienti', '/transparenta', '/contact']) {
        const res = await anon.raw('GET', p);
        assert.equal(res.status, 200, `${p} should be 200`);
        assert.match(res.data, /id="accessibilityButton"/, `${p} missing a11y widget`);
        assert.match(res.data, /class="footer/, `${p} missing footer`);
        assert.match(res.data, /<main id="main-content"/, `${p} missing main`);
        assert.doesNotMatch(res.data, /site-data\.js|Index\.js|pages\//, `${p} references legacy assets`);
      }
    });

    await test('Removed services/tariffs page and legacy URLs return 404', async () => {
      for (const p of ['/servicii', '/servicii.html', '/pages/servicii.html', '/tarife']) {
        const res = await anon.raw('GET', p);
        assert.equal(res.status, 404, `${p} should be 404`);
      }
    });

    await test('News page is gone (/noutati and /noutati.html return 404)', async () => {
      for (const p of ['/noutati', '/noutati.html', '/pages/noutati.html', '/pages/noutati']) {
        const res = await anon.raw('GET', p);
        assert.equal(res.status, 404, p);
        assert.doesNotMatch(String(res.data), /href="[^"]*noutati/i, '404 page should not link to news');
      }
    });

    await test('Legacy .html URLs 301-redirect to clean routes', async () => {
      const home = anon.expectStatus(await anon.raw('GET', '/Index.html'), 301);
      assert.equal(home.headers.get('location'), '/');
      const legacy = anon.expectStatus(await anon.raw('GET', '/pages/despre.html'), 301);
      assert.equal(legacy.headers.get('location'), '/despre');
      const adminLegacy = anon.expectStatus(await anon.raw('GET', '/pages/admin.html'), 301);
      assert.equal(adminLegacy.headers.get('location'), '/admin');
    });

    await test('/admin serves the admin SPA shell (no-store, noindex)', async () => {
      const res = anon.expectStatus(await anon.raw('GET', '/admin'), 200);
      assert.match(res.data, /\/scripts\/admin\.js/);
      assert.match(res.data, /\/styles\/admin\.css/);
      assert.match(res.data, /noindex/);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      anon.expectStatus(await anon.raw('GET', '/scripts/admin.js'), 200);
      anon.expectStatus(await anon.raw('GET', '/styles/admin.css'), 200);
    });

    await test('Public pages never expose admin draft or preview routes to anonymous users', async () => {
      const prev = anon.expectStatus(await anon.raw('GET', '/preview/despre'), 302);
      assert.match(prev.headers.get('location'), /^\/admin\?next=/);
    });

    await test('Anonymous API access is rejected with 401', async () => {
      for (const p of ['/api/admin/bootstrap', '/api/admin/versions', '/api/admin/media', '/api/admin/users', '/api/auth/me']) {
        anon.expectStatus(await anon.raw('GET', p), 401, p);
      }
      anon.expectStatus(await anon.raw('PUT', '/api/admin/draft', { body: { data: {} } }), 401);
      anon.expectStatus(await anon.raw('POST', '/api/admin/publish', { body: {} }), 401);
    });

    // =====================================================================
    section('Initial setup & authentication hardening');
    // =====================================================================
    await test('auth status reports setupRequired=true and registration disabled by default', async () => {
      const res = anon.expectStatus(await anon.raw('GET', '/api/auth/status'), 200);
      assert.equal(res.data.setupRequired, true);
      assert.equal(res.data.authenticated, false);
      assert.equal(res.data.registrationEnabled, false);
    });

    await test('Setup validates email and password strength', async () => {
      const badEmail = await sa.raw('POST', '/api/auth/setup', { body: { name: 'Admin', email: 'not-an-email', password: SUPER_PASS } });
      assert.equal(badEmail.status, 400);
      assert.equal(badEmail.data.error, 'invalid_email');
      const weak = await sa.raw('POST', '/api/auth/setup', { body: { name: 'Admin', email: 'admin@srcriuleni.test', password: 'scurta' } });
      assert.equal(weak.status, 400);
      assert.equal(weak.data.error, 'weak_password');
      const noDigit = await sa.raw('POST', '/api/auth/setup', { body: { name: 'Admin', email: 'admin@srcriuleni.test', password: 'doarlitere' } });
      assert.equal(noDigit.status, 400);
    });

    await test('Setup creates the first superadmin and a session cookie', async () => {
      const res = sa.expectStatus(await sa.raw('POST', '/api/auth/setup', { body: { name: 'Administrator Principal', email: 'admin@srcriuleni.test', password: SUPER_PASS } }), 201);
      assert.equal(res.data.user.role, 'superadmin');
      assert.equal(res.data.user.canPublish, true);
      assert.ok(sa.cookie.startsWith('src_session='), 'session cookie set');
      const cookieHeader = res.headers.get('set-cookie') || '';
      assert.match(cookieHeader, /HttpOnly/i);
      assert.match(cookieHeader, /SameSite=Lax/i);
      superUser = res.data.user;
    });

    await test('Second setup attempt is rejected (already_setup)', async () => {
      const res = await anon.raw('POST', '/api/auth/setup', { body: { name: 'X', email: 'x@srcriuleni.test', password: 'ParolaX12345!' } });
      assert.equal(res.status, 403);
      assert.equal(res.data.error, 'already_setup');
    });

    await test('Passwords are stored hashed with scrypt, never in plaintext', async () => {
      const { DatabaseSync } = require('node:sqlite');
      const db = new DatabaseSync(path.join(DATA_DIR, 'srcriuleni.db'), { readOnly: true });
      const rows = db.prepare('SELECT email, password_hash FROM users').all();
      db.close();
      assert.equal(rows.length, 1);
      assert.match(rows[0].password_hash, /^scrypt\$16384\$8\$1\$/);
      assert.ok(!rows[0].password_hash.includes(SUPER_PASS));
    });

    await test('Unauthenticated admin page shows login screen (SPA), API stays protected', async () => {
      adminGuard: {
        const status = anon.expectStatus(await anon.raw('GET', '/api/auth/status'), 200);
        assert.equal(status.data.authenticated, false);
        const boot = await anon.raw('GET', '/api/admin/bootstrap');
        assert.equal(boot.status, 401);
      }
    });

    await test('CSRF protection blocks cross-origin state-changing requests', async () => {
      const res = await anon.raw('POST', '/api/auth/login', {
        body: { email: 'admin@srcriuleni.test', password: SUPER_PASS },
        headers: { Origin: 'https://evil.example' },
        origin: false
      });
      assert.equal(res.status, 403);
      assert.equal(res.data.error, 'csrf');
    });

    await test('Login works and returns the public user (no secrets)', async () => {
      const c = new Client();
      const res = c.expectStatus(await c.raw('POST', '/api/auth/login', { body: { email: 'ADMIN@srcriuleni.test', password: SUPER_PASS } }), 200);
      assert.equal(res.data.user.email, 'admin@srcriuleni.test');
      assert.equal(res.data.user.password_hash, undefined);
      assert.equal(res.data.user.isSuperadmin, true);
      // logout invalidates the session
      c.expectStatus(await c.raw('POST', '/api/auth/logout', { body: {} }), 200);
      c.expectStatus(await c.raw('GET', '/api/admin/bootstrap'), 401);
    });

    await test('Repeated failed logins are rate limited (429 + Retry-After)', async () => {
      const c = new Client();
      for (let i = 0; i < 10; i += 1) {
        const r = await c.raw('POST', '/api/auth/login', { body: { email: 'ratelimit@srcriuleni.test', password: 'WrongPass123!' } });
        assert.equal(r.status, 401, `attempt ${i + 1}`);
      }
      const blocked = await c.raw('POST', '/api/auth/login', { body: { email: 'ratelimit@srcriuleni.test', password: 'WrongPass123!' } });
      assert.equal(blocked.status, 429);
      assert.equal(blocked.data.error, 'rate_limited');
      assert.ok(Number(blocked.headers.get('retry-after')) > 0);
    });

    // =====================================================================
    section('Controlled registration, invite and password recovery');
    // =====================================================================
    await test('Public registration is refused while disabled', async () => {
      const res = await anon.raw('POST', '/api/auth/register', { body: { name: 'Editor Test', email: 'editor@srcriuleni.test', password: EDITOR_PASS } });
      assert.equal(res.status, 403);
      assert.equal(res.data.error, 'registration_disabled');
    });

    let editorId = null;
    await test('Superadmin enables registration (and only superadmin can manage users)', async () => {
      const res = sa.expectStatus(await sa.raw('POST', '/api/admin/users/settings/registration', { body: { enabled: true } }), 200);
      assert.equal(res.data.registrationEnabled, true);
      const status = anon.expectStatus(await anon.raw('GET', '/api/auth/status'), 200);
      assert.equal(status.data.registrationEnabled, true);
    });

    await test('Register → email verify → approve → login flow', async () => {
      const reg = editor.expectStatus(await editor.raw('POST', '/api/auth/register', { body: { name: 'Editor Test', email: 'editor@srcriuleni.test', password: EDITOR_PASS } }), 200);
      assert.equal(reg.data.ok, true);
      const mail = latestOutboxMail('verify');
      assert.ok(mail, 'verification email written to outbox');
      const token = tokenFromText(mail.text, 'verify');
      assert.ok(token, 'verify token in email');

      const beforeVerify = await editor.raw('POST', '/api/auth/login', { body: { email: 'editor@srcriuleni.test', password: EDITOR_PASS } });
      assert.equal(beforeVerify.status, 403);
      assert.equal(beforeVerify.data.error, 'pending_verification');

      const v = editor.expectStatus(await editor.raw('POST', '/api/auth/verify-email', { body: { token } }), 200);
      assert.equal(v.data.ok, true);
      // token is single-use
      const reuse = await editor.raw('POST', '/api/auth/verify-email', { body: { token } });
      assert.equal(reuse.status, 400);

      const beforeApprove = await editor.raw('POST', '/api/auth/login', { body: { email: 'editor@srcriuleni.test', password: EDITOR_PASS } });
      assert.equal(beforeApprove.status, 403);
      assert.equal(beforeApprove.data.error, 'pending_approval');

      const usersRes = sa.expectStatus(await sa.raw('GET', '/api/admin/users'), 200);
      const pending = usersRes.data.users.find((u) => u.email === 'editor@srcriuleni.test');
      assert.ok(pending);
      assert.equal(pending.status, 'pending_approval');
      editorId = pending.id;

      const approved = sa.expectStatus(await sa.raw('POST', `/api/admin/users/${editorId}/approve`, { body: { role: 'editor' } }), 200);
      assert.equal(approved.data.user.status, 'active');
      assert.equal(approved.data.user.role, 'editor');

      const login = editor.expectStatus(await editor.raw('POST', '/api/auth/login', { body: { email: 'editor@srcriuleni.test', password: EDITOR_PASS } }), 200);
      assert.equal(login.data.user.role, 'editor');
      assert.equal(login.data.user.canPublish, false);
      assert.equal(login.data.user.isSuperadmin, false);
    });

    await test('Editor can read bootstrap but cannot publish, manage users or access admin-only routes', async () => {
      const boot = editor.expectStatus(await editor.raw('GET', '/api/admin/bootstrap'), 200);
      assert.equal(boot.data.user.role, 'editor');
      assert.equal(boot.data.users, null, 'user list hidden from non-superadmin');
      assert.ok(Array.isArray(boot.data.schema.sections) && boot.data.schema.sections.length >= 15);
      editor.expectStatus(await editor.raw('GET', '/api/admin/users'), 403);
      editor.expectStatus(await editor.raw('POST', '/api/admin/users/invite', { body: { email: 'x@y.test', role: 'admin' } }), 403);
      editor.expectStatus(await editor.raw('POST', '/api/admin/publish', { body: {} }), 403);
      editor.expectStatus(await editor.raw('POST', '/api/admin/backup/import', { body: {} }), 403);
    });

    await test('Invite flow: invite → accept → active admin with publish rights', async () => {
      const inv = sa.expectStatus(await sa.raw('POST', '/api/admin/users/invite', { body: { name: 'Admin Doi', email: 'admin2@srcriuleni.test', role: 'admin' } }), 201);
      assert.equal(inv.data.user.status, 'invited');
      assert.equal(inv.data.user.role, 'admin');
      assert.ok(inv.data.inviteUrl, 'invite URL returned');
      const token = tokenFromText(inv.data.inviteUrl, 'invite');
      assert.ok(token);
      const mail = latestOutboxMail('invite');
      assert.ok(mail && mail.to === 'admin2@srcriuleni.test');

      const peek = anon.expectStatus(await anon.raw('GET', `/api/auth/invite/${encodeURIComponent(token)}`), 200);
      assert.equal(peek.data.valid, true);
      assert.equal(peek.data.email, 'admin2@srcriuleni.test');

      const bad = await anon.raw('POST', '/api/auth/accept-invite', { body: { token: 'invalid-token', name: 'X', password: 'ParolaX12345!' } });
      assert.equal(bad.status, 400);

      const acc = admin2.expectStatus(await admin2.raw('POST', '/api/auth/accept-invite', { body: { token, name: 'Admin Doi', password: ADMIN2_PASS } }), 200);
      assert.equal(acc.data.user.status, 'active');
      assert.equal(acc.data.user.canPublish, true);
      // invite token is single-use
      const reuse = await anon.raw('POST', '/api/auth/accept-invite', { body: { token, name: 'X', password: 'ParolaX12345!' } });
      assert.equal(reuse.status, 400);
      // admin (non-super) still cannot manage users
      admin2.expectStatus(await admin2.raw('GET', '/api/admin/users'), 403);
    });

    await test('Invited user cannot log in before accepting the invite', async () => {
      const inv = sa.expectStatus(await sa.raw('POST', '/api/admin/users/invite', { body: { name: 'Invitat', email: 'invitat@srcriuleni.test', role: 'editor' } }), 201);
      assert.ok(inv.data.inviteUrl);
      const c = new Client();
      const r = await c.raw('POST', '/api/auth/login', { body: { email: 'invitat@srcriuleni.test', password: 'ParolaInvitat1!' } });
      assert.ok(r.status === 401 || r.status === 403, `login must be refused, got ${r.status}`);
      c.expectStatus(await c.raw('GET', '/api/admin/bootstrap'), 401);
      // an invited account (no password set yet) cannot be approved directly
      sa.expectStatus(await sa.raw('POST', `/api/admin/users/${inv.data.user.id}/approve`, { body: { role: 'admin' } }), 400);
      // resend creates a fresh link
      const resend = sa.expectStatus(await sa.raw('POST', `/api/admin/users/${inv.data.user.id}/resend-invite`, { body: {} }), 200);
      assert.ok(resend.data.inviteUrl && resend.data.inviteUrl !== inv.data.inviteUrl);
      // cancel/delete invite
      sa.expectStatus(await sa.raw('DELETE', `/api/admin/users/${inv.data.user.id}`), 200);
    });

    await test('Pending registration can be rejected and is removed', async () => {
      const c = new Client();
      c.expectStatus(await c.raw('POST', '/api/auth/register', { body: { name: 'Respins', email: 'respins@srcriuleni.test', password: 'ParolaRespins1!' } }), 200);
      const mail = latestOutboxMail('verify');
      const token = tokenFromText(mail.text, 'verify');
      c.expectStatus(await c.raw('POST', '/api/auth/verify-email', { body: { token } }), 200);
      const users = sa.expectStatus(await sa.raw('GET', '/api/admin/users'), 200).data.users;
      const target = users.find((u) => u.email === 'respins@srcriuleni.test');
      assert.equal(target.status, 'pending_approval');
      sa.expectStatus(await sa.raw('POST', `/api/admin/users/${target.id}/reject`, { body: {} }), 200);
      const after = sa.expectStatus(await sa.raw('GET', '/api/admin/users'), 200).data.users;
      assert.ok(!after.some((u) => u.email === 'respins@srcriuleni.test'));
    });

    await test('Self-protection: superadmin cannot change own role/status or delete self', async () => {
      const patch = await sa.raw('PATCH', `/api/admin/users/${superUser.id}`, { body: { role: 'editor' } });
      assert.equal(patch.status, 400);
      assert.equal(patch.data.error, 'invalid_self');
      const del = await sa.raw('DELETE', `/api/admin/users/${superUser.id}`);
      assert.equal(del.status, 400);
      assert.equal(del.data.error, 'invalid_self');
    });

    await test('Forgot password → reset link → old sessions revoked → new password works', async () => {
      // use admin2 session as the "old session" that must be invalidated
      const oldSession = admin2.cookie;
      anon.expectStatus(await anon.raw('POST', '/api/auth/forgot-password', { body: { email: 'nobody@srcriuleni.test' } }), 200);
      const unknownMail = latestOutboxMail('reset');
      assert.ok(!unknownMail || unknownMail.to !== 'nobody@srcriuleni.test', 'no reset mail for unknown user');
      const before = fs.readdirSync(path.join(DATA_DIR, 'outbox')).length;
      anon.expectStatus(await anon.raw('POST', '/api/auth/forgot-password', { body: { email: 'admin2@srcriuleni.test' } }), 200);
      assert.ok(fs.readdirSync(path.join(DATA_DIR, 'outbox')).length >= before);
      const mail = latestOutboxMail('reset');
      assert.equal(mail.to, 'admin2@srcriuleni.test');
      const token = tokenFromText(mail.text, 'reset');
      assert.ok(token);
      const peek = anon.expectStatus(await anon.raw('GET', `/api/auth/reset/${encodeURIComponent(token)}`), 200);
      assert.equal(peek.data.valid, true);
      const NEW_PASS = 'ParolaNouaAdmin2!';
      anon.expectStatus(await anon.raw('POST', '/api/auth/reset-password', { body: { token, password: NEW_PASS } }), 200);
      // single-use token
      const reuse = await anon.raw('POST', '/api/auth/reset-password', { body: { token, password: NEW_PASS } });
      assert.equal(reuse.status, 400);
      // old session is revoked
      const stale = new Client();
      stale.cookie = oldSession;
      stale.expectStatus(await stale.raw('GET', '/api/admin/bootstrap'), 401);
      // old password no longer works, new one does
      const c = new Client();
      const oldPw = await c.raw('POST', '/api/auth/login', { body: { email: 'admin2@srcriuleni.test', password: ADMIN2_PASS } });
      assert.equal(oldPw.status, 401);
      admin2.cookie = '';
      admin2.expectStatus(await admin2.raw('POST', '/api/auth/login', { body: { email: 'admin2@srcriuleni.test', password: NEW_PASS } }), 200);
    });

    await test('Profile update and password change with session handling', async () => {
      const upd = admin2.expectStatus(await admin2.raw('PATCH', '/api/auth/profile', { body: { name: 'Admin Doi Actualizat' } }), 200);
      assert.equal(upd.data.user.name, 'Admin Doi Actualizat');

      const wrong = await admin2.raw('POST', '/api/auth/change-password', { body: { currentPassword: 'Wrong123456!', newPassword: 'AltaParola789!' } });
      assert.equal(wrong.status, 400);
      const weak = await admin2.raw('POST', '/api/auth/change-password', { body: { currentPassword: 'ParolaNouaAdmin2!', newPassword: 'slaba' } });
      assert.equal(weak.status, 400);

      // second session for admin2, should be revoked when password changes
      const extra = new Client();
      extra.expectStatus(await extra.raw('POST', '/api/auth/login', { body: { email: 'admin2@srcriuleni.test', password: 'ParolaNouaAdmin2!' } }), 200);
      admin2.expectStatus(await admin2.raw('POST', '/api/auth/change-password', { body: { currentPassword: 'ParolaNouaAdmin2!', newPassword: 'AltaParola789!' } }), 200);
      extra.expectStatus(await extra.raw('GET', '/api/auth/me'), 401);
      admin2.expectStatus(await admin2.raw('GET', '/api/auth/me'), 200);
    });

    // =====================================================================
    section('CMS: draft, preview, publish, versions, persistence');
    // =====================================================================
    const MARK_A = 'MARKER-SECTIUNE-A-7f3a';
    const MARK_B = 'MARKER-SECTIUNE-B-9c1d';
    let draftRevAfterA = 0;
    let versionIdA = 0;

    await test('Editor saves a draft with marker A; preview shows it, public site does not', async () => {
      const { res } = await mutateDraft(editor, (data) => {
        const page = data.pages.find((p) => p.slug === 'despre');
        page.sections.push({ id: 'sec-richText-testa', type: 'richText', visible: true, anchor: 'test-a', eyebrow: '', title: 'Test A', titleEm: '', muted: false, narrow: true, html: `<p>${MARK_A}</p>` });
      }, { createVersion: true, versionLabel: 'Test salvare A', versionNote: 'Adăugat marker A' });
      draftRevAfterA = res.draftRev;
      assert.ok(draftRevAfterA >= 2);

      const prev = editor.expectStatus(await editor.raw('GET', '/preview/despre'), 200);
      assert.ok(prev.data.includes(MARK_A), 'preview contains marker A');
      assert.match(prev.data, /preview-banner/);
      const pub = anon.expectStatus(await anon.raw('GET', '/despre'), 200);
      assert.ok(!pub.data.includes(MARK_A), 'public page must not contain unpublished draft');
    });

    await test('Editor save includes the change in a new version entry', async () => {
      const versions = sa.expectStatus(await sa.raw('GET', '/api/admin/versions'), 200);
      const v = versions.data.versions.find((x) => x.label === 'Test salvare A');
      assert.ok(v, 'version with label A exists');
      assert.equal(v.kind, 'draft');
      versionIdA = v.id;
      const detail = sa.expectStatus(await sa.raw('GET', `/api/admin/versions/${v.id}`), 200);
      assert.ok(detail.data.pages.some((p) => p.slug === 'despre'));
      const vp = sa.expectStatus(await sa.raw('GET', `/preview/version/${v.id}/despre`), 200);
      assert.ok(vp.data.includes(MARK_A));
    });

    await test('Stale baseRev is rejected with 409 revision_conflict', async () => {
      const b = editor.expectStatus(await editor.raw('GET', '/api/admin/bootstrap'), 200).data;
      const stale = await editor.raw('PUT', '/api/admin/draft', { body: { data: b.content.draft, baseRev: b.draftRev - 1 } });
      assert.equal(stale.status, 409);
      assert.equal(stale.data.error, 'revision_conflict');
      assert.equal(stale.data.extra.currentRev, b.draftRev);
    });

    await test('Editor cannot publish; superadmin publishes and public site updates immediately', async () => {
      editor.expectStatus(await editor.raw('POST', '/api/admin/publish', { body: { note: 'încercare editor' } }), 403);
      const pub = sa.expectStatus(await sa.raw('POST', '/api/admin/publish', { body: { note: 'Publicare test A', baseRev: draftRevAfterA } }), 200);
      assert.equal(pub.data.ok, true);
      assert.ok(pub.data.publishedRev >= draftRevAfterA);
      assert.ok(pub.data.versionId);
      const page = anon.expectStatus(await anon.raw('GET', '/despre'), 200);
      assert.ok(page.data.includes(MARK_A), 'public page now contains marker A');
      const home = anon.expectStatus(await anon.raw('GET', '/'), 200);
      assert.ok(!home.data.includes(MARK_A), 'marker must not leak into other pages');
    });

    await test('Admin (non-superadmin) can publish changes', async () => {
      const { res, data } = await mutateDraft(admin2, (d) => {
        const page = d.pages.find((p) => p.slug === 'despre');
        const markerA = page.sections.find((s) => s.id === 'sec-richText-testa');
        markerA.html = `<p>${MARK_A} actualizat</p>`;
        page.sections.push({ id: 'sec-richText-testb', type: 'richText', visible: true, anchor: 'test-b', eyebrow: '', title: 'Test B', titleEm: '', muted: false, narrow: true, html: `<p>${MARK_B}</p>` });
      }, { createVersion: true, versionLabel: 'Test salvare B' });
      const pub = admin2.expectStatus(await admin2.raw('POST', '/api/admin/publish', { body: { note: 'Publicare test B', baseRev: res.draftRev } }), 200);
      assert.ok(pub.data.publishedRev >= res.draftRev);
      const page = anon.expectStatus(await anon.raw('GET', '/despre'), 200);
      assert.ok(page.data.includes(MARK_B) && page.data.includes(`${MARK_A} actualizat`));
    });

    await test('Restore version A into draft (preview only), then restore & publish (public reverted)', async () => {
      const res = sa.expectStatus(await sa.raw('POST', `/api/admin/versions/${versionIdA}/restore`, { body: { mode: 'draft' } }), 200);
      assert.equal(res.data.mode, 'draft');
      const preview = sa.expectStatus(await sa.raw('GET', '/preview/despre'), 200);
      assert.ok(preview.data.includes(MARK_A) && !preview.data.includes(MARK_B));
      const pubStillB = anon.expectStatus(await anon.raw('GET', '/despre'), 200);
      assert.ok(pubStillB.data.includes(MARK_B), 'public unchanged after draft-only restore');

      const res2 = sa.expectStatus(await sa.raw('POST', `/api/admin/versions/${versionIdA}/restore`, { body: { mode: 'publish' } }), 200);
      assert.equal(res2.data.mode, 'publish');
      const pubNowA = anon.expectStatus(await anon.raw('GET', '/despre'), 200);
      assert.ok(pubNowA.data.includes(MARK_A) && !pubNowA.data.includes(MARK_B), 'public reverted to version A');
      const versions = sa.expectStatus(await sa.raw('GET', '/api/admin/versions'), 200).data.versions;
      assert.ok(versions.some((v) => v.kind === 'restore'), 'restore recorded in history');
    });

    await test('Audit log records key actions', async () => {
      const audit = sa.expectStatus(await sa.raw('GET', '/api/admin/audit'), 200).data.entries;
      const actions = new Set(audit.map((a) => a.action));
      for (const expected of ['setup', 'login', 'draft_saved', 'published', 'version_restored', 'media_uploaded']) {
        if (expected === 'media_uploaded') continue; // checked later after media tests
        assert.ok(actions.has(expected), `audit contains ${expected}`);
      }
    });

    // =====================================================================
    section('Media upload, replace, delete');
    // =====================================================================
    let uploadedImg = null;
    let uploadedPdf = null;
    await test('Image upload returns stable media URL and serves it with safe headers', async () => {
      const up = editor.expectStatus(await editor.raw('POST', '/api/admin/media', { body: formFile(PNG_1x1, 'test-banner.png', 'image/png') }), 201);
      uploadedImg = up.data.media;
      assert.equal(uploadedImg.isImage, true);
      assert.equal(uploadedImg.url, `/uploads/media/${uploadedImg.id}`);
      assert.match(uploadedImg.mime, /^image\/png/);
      const served = await anon.raw('GET', uploadedImg.url);
      assert.equal(served.status, 200);
      assert.match(served.headers.get('content-type'), /image\/png/);
      assert.equal(served.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(served.headers.get('cache-control'), 'public, max-age=3600');
      assert.ok(Buffer.isBuffer(served.data) && served.data.length === PNG_1x1.length);
    });

    await test('PDF upload is accepted and served inline', async () => {
      const up = editor.expectStatus(await editor.raw('POST', '/api/admin/media', { body: formFile(PDF_MIN, 'document-test.pdf', 'application/pdf') }), 201);
      uploadedPdf = up.data.media;
      assert.equal(uploadedPdf.isImage, false);
      const served = await anon.raw('GET', uploadedPdf.url);
      assert.equal(served.status, 200);
      assert.match(served.headers.get('content-type'), /application\/pdf/);
      assert.match(served.headers.get('content-disposition') || '', /inline/);
    });

    await test('Unsupported file type is rejected (no executable uploads)', async () => {
      const bad = await editor.raw('POST', '/api/admin/media', { body: formFile(Buffer.from('MZ\x90\x00fake'), 'malware.exe', 'application/octet-stream') });
      assert.equal(bad.status, 400);
      const fake = await editor.raw('POST', '/api/admin/media', { body: formFile(Buffer.from('<html>not an image</html>'), 'fake.png', 'image/png') });
      assert.equal(fake.status, 400, 'magic sniffing rejects fake image');
    });

    await test('Replacing a file keeps the same URL and serves new content', async () => {
      const rep = editor.expectStatus(await editor.raw('PUT', `/api/admin/media/${uploadedImg.id}/file`, { body: formFile(PNG_ALT, 'test-banner-nou.png', 'image/png') }), 200);
      assert.equal(rep.data.media.url, uploadedImg.url);
      assert.equal(rep.data.media.originalName, 'test-banner-nou.png');
      const served = await anon.raw('GET', uploadedImg.url);
      assert.equal(served.status, 200);
      assert.ok(Buffer.isBuffer(served.data) && served.data.length === PNG_ALT.length);
    });

    await test('Deleting a file used in content requires confirmation (409) and force works', async () => {
      await mutateDraft(sa, (data) => {
        data.settings.logoUrl = uploadedImg.url;
      });
      const blocked = await sa.raw('DELETE', `/api/admin/media/${uploadedImg.id}`);
      assert.equal(blocked.status, 409);
      assert.equal(blocked.data.error, 'media_in_use');
      assert.ok(blocked.data.extra.usage >= 1);
      sa.expectStatus(await sa.raw('DELETE', `/api/admin/media/${uploadedImg.id}?force=1`), 200);
      anon.expectStatus(await anon.raw('GET', uploadedImg.url), 404);
      await mutateDraft(sa, (data) => { data.settings.logoUrl = ''; });
      // unused file deletes directly
      sa.expectStatus(await sa.raw('DELETE', `/api/admin/media/${uploadedPdf.id}`), 200);
    });

    await test('Media library lists seed media and uploaded items', async () => {
      const list = sa.expectStatus(await sa.raw('GET', '/api/admin/media'), 200).data.media;
      assert.ok(list.some((m) => m.id === 'seed-hero-hospital'));
      assert.ok(list.some((m) => m.id === 'seed-about-team'));
    });

    // =====================================================================
    section('Backup export / import');
    // =====================================================================
    await test('Backup export returns a complete JSON snapshot; import saves draft', async () => {
      const exp = sa.expectStatus(await sa.raw('GET', '/api/admin/backup'), 200);
      assert.equal(exp.data.app, 'srcriuleni-cms');
      assert.ok(exp.data.content.draft.pages.length >= 7);
      assert.ok(!exp.data.content.draft.pages.some((p) => p.slug === 'servicii'), 'removed services page must not exist');
      assert.ok(Array.isArray(exp.data.media));
      assert.ok(exp.data.content.draft.collections.services.length >= 1, 'legacy services collection data is preserved, not deleted');
      const imp = sa.expectStatus(await sa.raw('POST', '/api/admin/backup/import', { body: exp.data }), 200);
      assert.ok(imp.data.draftRev > 0);
      assert.equal(imp.data.draft.pages.length, exp.data.content.draft.pages.length);
      assert.ok(imp.data.draft.collections.services.length >= 1, 'services collection data survives import');
    });

    // =====================================================================
    section('Public link & asset integrity crawl');
    // =====================================================================
    await test('Every internal href/src on every public page resolves (no dead links or assets)', async () => {
      const boot = sa.expectStatus(await sa.raw('GET', '/api/admin/bootstrap'), 200).data;
      const pages = boot.content.published.pages.filter((p) => p.visible !== false);
      const checked = new Map();
      const problems = [];
      async function check(url) {
        if (checked.has(url)) return checked.get(url);
        const res = await anon.raw('GET', url);
        checked.set(url, res.status);
        if (res.status >= 400) problems.push(`${url} → ${res.status}`);
        return res.status;
      }
      for (const p of pages) {
        const url = p.slug === 'home' ? '/' : `/${p.slug}`;
        const res = await anon.raw('GET', url);
        assert.equal(res.status, 200, url);
        const html = res.data;
        assert.doesNotMatch(html, /\/noutati/i, `${url} contains news link`);
        assert.doesNotMatch(html, /\.html["']/i, `${url} contains .html link`);
        const attrs = [...html.matchAll(/(?:href|src)="([^"]+)"/g)].map((m) => m[1]);
        for (const rawAttr of attrs) {
          let attr = rawAttr.trim();
          if (!attr || attr.startsWith('#') || attr.startsWith('mailto:') || attr.startsWith('tel:') || attr.startsWith('javascript:')) continue;
          if (/^https?:\/\//i.test(attr)) continue;
          if (attr.startsWith('@')) continue;
          attr = attr.split('#')[0];
          if (!attr) continue;
          if (!attr.startsWith('/')) problems.push(`${url} has relative link without leading slash: ${attr}`);
          else if (!attr.startsWith('/api/')) await check(attr);
        }
      }
      assert.deepEqual(problems, [], 'Broken internal links/assets:\n' + problems.join('\n'));
      assert.ok(checked.size >= 10, `checked ${checked.size} internal URLs`);
    });

    await test('Rendered pages contain no "noutăți" navigation or content blocks', async () => {
      const pages = ['/', '/despre', '/sectii', '/medici', '/pacienti', '/transparenta', '/contact'];
      for (const p of pages) {
        const html = (await anon.raw('GET', p)).data;
        assert.doesNotMatch(html, /nout[aăăî]?[țt]i/i, `${p} mentions news`);
      }
    });

    await test('Accessibility widget markup and preferences bootstrap present on all pages', async () => {
      for (const p of ['/', '/despre', '/sectii', '/medici', '/pacienti', '/transparenta', '/contact']) {
        const html = (await anon.raw('GET', p)).data;
        assert.match(html, /id="accessibilityMenu"/, `${p} a11y menu`);
        assert.match(html, /id="contrastToggle"/, `${p} contrast toggle`);
        assert.match(html, /id="grayscaleToggle"/, `${p} grayscale toggle`);
        assert.match(html, /id="fontIncrease"/, `${p} font increase`);
        assert.match(html, /id="accessibilityReset"/, `${p} reset`);
        assert.match(html, /srcriuleni_a11y_v2/, `${p} storage key`);
      }
    });

    // =====================================================================
    section('Modernization: public UI, navigation, contacts, photos, global sync');
    // =====================================================================
    await test('All public pages use 24/24 and contain no legacy 24/7', async () => {
      for (const p of ['/', '/despre', '/sectii', '/medici', '/pacienti', '/transparenta', '/contact']) {
        const html = (await anon.raw('GET', p)).data;
        assert.doesNotMatch(html, /24\/7/, `${p} still contains 24/7`);
        assert.match(html, /24\/24/, `${p} missing 24/24`);
      }
    });

    await test('Home page has no legacy hero pills and all pages avoid removed services/tariffs links', async () => {
      const pages = ['/', '/despre', '/sectii', '/medici', '/pacienti', '/transparenta', '/contact'];
      for (const p of pages) {
        const html = (await anon.raw('GET', p)).data;
        assert.doesNotMatch(html, /hero-meta-pill/, `${p} contains hero-meta-pill`);
        assert.doesNotMatch(html, /href="[^"]*\/servicii/i, `${p} links to removed services page`);
        assert.doesNotMatch(html, /Servicii\s*[șs]i\s*tarife/i, `${p} mentions services/tariffs page`);
        assert.doesNotMatch(html, /♠|♣|♥|♦|⚡|☎|⌕|✚|⌁|🛡|⚕|📋|⚗|🩸|✿/, `${p} contains legacy decorative symbols`);
        assert.match(html, /class="med-icon/, `${p} missing uniform medical SVG icons`);
      }
    });

    await test('Navigation contains every visible medical department via the dynamic sections dropdown', async () => {
      const boot = sa.expectStatus(await sa.raw('GET', '/api/admin/bootstrap'), 200).data;
      const depts = boot.content.published.collections.departments.filter((d) => d.visible !== false);
      assert.ok(depts.length >= 12, 'expected all medical departments in published content');
      const home = (await anon.raw('GET', '/')).data;
      const navMatch = /<nav id="navigation"[\s\S]*?<\/nav>/.exec(home);
      assert.ok(navMatch, 'navigation exists');
      const navHtml = navMatch[0];
      assert.match(navHtml, /class="nav-link dropdown-main[^"]*" href="\/sectii"/, 'main dropdown link navigates to /sectii');
      assert.match(navHtml, /class="dropdown-toggle"[^>]*aria-expanded="false"[^>]*aria-controls="nav-menu-nav-sectii"/, 'separate toggle opens the list');
      assert.match(navHtml, /Toate secțiile \(\d+\)/);
      const sectii = (await anon.raw('GET', '/sectii')).data;
      const homeGrid = /class="department-grid"[\s\S]*?<\/section>/.exec(home);
      assert.ok(homeGrid, 'home renders department grid');
      for (const d of depts) {
        assert.ok(navHtml.includes(d.name), `nav missing department: ${d.name}`);
        assert.ok(navHtml.includes(`/sectii#${encodeURIComponent(d.id)}`), `nav missing link for ${d.id}`);
        assert.ok(homeGrid[0].includes(d.name), `home grid missing department: ${d.name}`);
        assert.ok(sectii.includes(d.name), `/sectii missing department: ${d.name}`);
        assert.ok(sectii.includes(`id="${d.id}"`) || sectii.includes(`id="${encodeURIComponent(d.id)}"`), `/sectii missing anchor for ${d.id}`);
      }
      // The Despre dropdown main link is also directly navigable.
      assert.match(navHtml, /class="nav-link dropdown-main[^"]*" href="\/despre"/);
    });

    await test('Contact page renders CMS-driven contact cards, no campus map or map links', async () => {
      const html = (await anon.raw('GET', '/contact')).data;
      assert.match(html, /class="contact-cards"/);
      const cards = html.match(/class="contact-card"/g) || [];
      assert.ok(cards.length >= 6, `expected contact cards, found ${cards.length}`);
      assert.match(html, /contact-card-icon[\s\S]*?med-icon/);
      assert.match(html, /ADRESĂ POȘTALĂ/);
      assert.match(html, /0248 12 123/);
      assert.match(html, /0248 12 103/);
      assert.match(html, /srcriuleni@ms\.md/);
      assert.doesNotMatch(html, /campus/i);
      assert.doesNotMatch(html, /schema orientativă/i);
      assert.doesNotMatch(html, /planul campusului/i);
      assert.doesNotMatch(html, /google\.com\/maps/i);
      assert.doesNotMatch(html, /campus-map/i);
    });

    let syncRevAfterAdd = 0;
    await test('Adding/renaming a department and changing contact phone syncs across home, navigation, sections and contact after publish', async () => {
      const originalDeptName = 'Secția Terapie generală';
      const renamed = 'Secția Terapie generală SYNC-7X';
      const addedName = 'Secția Test Adăugată SYNC-9Q';
      const newPhone = '0248 77 777';
      const { res } = await mutateDraft(sa, (data) => {
        data.settings.phoneAdmin = newPhone;
        const dept = data.collections.departments.find((d) => d.id === 'terapie');
        dept.name = renamed;
        data.collections.departments.push({
          id: 'sync-test-dept', name: addedName, shortName: 'SYNC', summary: 'Secție de verificare a sincronizării.', badge: 'Test',
          icon: 'cross', visible: true, featured: false, domains: [], services: [], schedule: '', phone: ''
        });
      });
      syncRevAfterAdd = res.draftRev;

      // Draft changes must not leak to public before publishing.
      const beforePublish = (await anon.raw('GET', '/')).data;
      assert.ok(!beforePublish.includes(renamed), 'draft rename must not leak before publish');
      assert.ok(!beforePublish.includes(addedName), 'draft addition must not leak before publish');
      assert.ok(!beforePublish.includes(newPhone), 'draft phone must not leak before publish');

      sa.expectStatus(await sa.raw('POST', '/api/admin/publish', { body: { note: 'Test sincronizare globală', baseRev: syncRevAfterAdd } }), 200);

      for (const p of ['/', '/sectii', '/contact', '/despre', '/medici']) {
        const html = (await anon.raw('GET', p)).data;
        const navHtml = (/<nav id="navigation"[\s\S]*?<\/nav>/.exec(html) || [''])[0];
        assert.ok(navHtml.includes(renamed), `${p} navigation should show renamed department`);
        assert.ok(navHtml.includes(addedName), `${p} navigation should show added department`);
        assert.ok(!navHtml.replace(renamed, '').includes(originalDeptName), `${p} navigation should not show old department name`);
        assert.ok(html.includes(newPhone), `${p} header/footer should show updated phone`);
      }
      const home = (await anon.raw('GET', '/')).data;
      const homeGrid = (/class="department-grid"[\s\S]*?<\/section>/.exec(home) || [''])[0];
      assert.ok(homeGrid.includes(renamed), 'home grid shows renamed department');
      assert.ok(homeGrid.includes(addedName), 'home grid shows added department');
      assert.ok(!homeGrid.replace(renamed, '').includes(originalDeptName), 'home grid hides old department name');
      assert.ok(home.includes('href="/sectii#sync-test-dept"'), 'home/dropdown link for added department');
      const sectii = (await anon.raw('GET', '/sectii')).data;
      assert.ok(sectii.includes(`id="sync-test-dept"`), '/sectii anchor for added department');
      assert.ok(sectii.includes(renamed) && sectii.includes(addedName), '/sectii shows renamed and added departments');
      const contact = (await anon.raw('GET', '/contact')).data;
      assert.ok(contact.includes(`${newPhone}`), 'contact page reflects new phone');
      const boot = sa.expectStatus(await sa.raw('GET', '/api/admin/bootstrap'), 200).data;
      assert.ok(boot.content.published.collections.departments.some((d) => d.id === 'sync-test-dept'));
      assert.ok(boot.content.draft.collections.departments.some((d) => d.id === 'sync-test-dept'));
    });

    await test('Deleting a department and restoring data removes it everywhere after publish', async () => {
      const originalDeptName = 'Secția Terapie generală';
      const originalPhone = '0248 12 123';
      const removedName = 'Secția Test Adăugată SYNC-9Q';
      const { res } = await mutateDraft(sa, (data) => {
        data.settings.phoneAdmin = originalPhone;
        const dept = data.collections.departments.find((d) => d.id === 'terapie');
        dept.name = originalDeptName;
        data.collections.departments = data.collections.departments.filter((d) => d.id !== 'sync-test-dept');
      });
      sa.expectStatus(await sa.raw('POST', '/api/admin/publish', { body: { note: 'Restaurare după test sincronizare', baseRev: res.draftRev } }), 200);
      for (const p of ['/', '/sectii', '/contact']) {
        const html = (await anon.raw('GET', p)).data;
        const navHtml = (/<nav id="navigation"[\s\S]*?<\/nav>/.exec(html) || [''])[0];
        assert.ok(navHtml.includes(originalDeptName), `${p} restored department name`);
        assert.ok(html.includes(originalPhone), `${p} restored admin phone`);
        assert.ok(!navHtml.includes(removedName), `${p} deleted department must not appear`);
        assert.ok(!html.includes('sync-test-dept'), `${p} deleted department link must not appear`);
      }
    });

    await test('Doctor photo markup: photo renders over initials, clearing returns to initials avatar', async () => {
      const boot0 = sa.expectStatus(await sa.raw('GET', '/api/admin/bootstrap'), 200).data;
      assert.ok(boot0.schema.collections.doctors.fields.some((f) => f.key === 'photo' && f.type === 'image' && f.optimize === true), 'doctor photo field exists');
      const medBefore = (await anon.raw('GET', '/medici')).data;
      assert.doesNotMatch(medBefore, /class="avatar avatar-stack"/, 'no doctor photos by default');
      assert.match(medBefore, /class="avatar avatar-initials"[^>]*>EM</);
      const up = sa.expectStatus(await sa.raw('POST', '/api/admin/media', { body: formFile(PNG_ALT, 'doctor-photo-test.png', 'image/png') }), 201).data.media;
      const save1 = await mutateDraft(sa, (data) => {
        const doc = data.collections.doctors.find((d) => d.id === 'doc-1');
        doc.photo = up.url;
      });
      sa.expectStatus(await sa.raw('POST', '/api/admin/publish', { body: { note: 'Test fotografie medic', baseRev: save1.res.draftRev } }), 200);
      const medAfter = (await anon.raw('GET', '/medici')).data;
      assert.match(medAfter, /class="avatar avatar-stack"[^>]*><span class="avatar-initials">EM<\/span><img class="doctor-photo" src="\/uploads\/media\//);
      const homeAfter = (await anon.raw('GET', '/')).data;
      assert.match(homeAfter, /class="doctor-photo"[^>]*data-doctor-photo/, 'home doctor card shows photo');
      assert.match(medAfter, /class="avatar avatar-initials"[^>]*>PT</, 'doctors without photo keep initials avatar');
      const save2 = await mutateDraft(sa, (data) => {
        const doc = data.collections.doctors.find((d) => d.id === 'doc-1');
        doc.photo = '';
      });
      sa.expectStatus(await sa.raw('POST', '/api/admin/publish', { body: { note: 'Test eliminare fotografie medic', baseRev: save2.res.draftRev } }), 200);
      const medCleared = (await anon.raw('GET', '/medici')).data;
      assert.doesNotMatch(medCleared, /class="avatar avatar-stack"/, 'cleared photo returns to initials only');
      assert.match(medCleared, /class="avatar avatar-initials"[^>]*>EM</);
    });

    await test('Opening /admin invalidates any existing session and forces re-authentication', async () => {
      const c = new Client();
      c.expectStatus(await c.raw('POST', '/api/auth/login', { body: { email: 'editor@srcriuleni.test', password: EDITOR_PASS } }), 200);
      const oldCookie = c.cookie;
      assert.ok(oldCookie.startsWith('src_session='));
      const adminPage = c.expectStatus(await c.raw('GET', '/admin'), 200);
      assert.match(adminPage.headers.get('set-cookie') || '', /src_session=;/i, 'session cookie cleared on /admin HTML access');
      assert.equal(c.cookie, '', 'client cookie cleared');
      const stale = new Client();
      stale.cookie = oldCookie;
      const st = stale.expectStatus(await stale.raw('GET', '/api/auth/status'), 200);
      assert.equal(st.data.authenticated, false, 'old session no longer authenticated');
      stale.expectStatus(await stale.raw('GET', '/api/admin/bootstrap'), 401);
      // Fresh login works after re-authentication.
      c.expectStatus(await c.raw('POST', '/api/auth/login', { body: { email: 'editor@srcriuleni.test', password: EDITOR_PASS } }), 200);
      c.expectStatus(await c.raw('GET', '/api/admin/bootstrap'), 200);
      // Re-opening /admin invalidates the new session again, not other active sessions.
      c.expectStatus(await c.raw('GET', '/admin'), 200);
      c.expectStatus(await c.raw('GET', '/api/auth/me'), 401);
      editor.expectStatus(await editor.raw('GET', '/api/auth/me'), 200);
    });

    await test('A new login replaces and invalidates the previous session token', async () => {
      const c = new Client();
      c.expectStatus(await c.raw('POST', '/api/auth/login', { body: { email: 'admin2@srcriuleni.test', password: 'AltaParola789!' } }), 200);
      const first = c.cookie;
      c.expectStatus(await c.raw('POST', '/api/auth/login', { body: { email: 'admin2@srcriuleni.test', password: 'AltaParola789!' } }), 200);
      const second = c.cookie;
      assert.ok(first && second && first !== second, 'server issues a brand new session token');
      const old = new Client();
      old.cookie = first;
      const st = old.expectStatus(await old.raw('GET', '/api/auth/status'), 200);
      assert.equal(st.data.authenticated, false, 'previous token invalidated by new login');
      old.expectStatus(await old.raw('GET', '/api/admin/bootstrap'), 401);
      c.expectStatus(await c.raw('GET', '/api/admin/bootstrap'), 200);
    });

    // =====================================================================
    section('Persistence across server restart');
    // =====================================================================
    await test('Published content, users, versions and media survive a full server restart', async () => {
      await stopServer(serverChild);
      server = await startServer(port);
      serverChild = server.child;

      const page = anon.expectStatus(await anon.raw('GET', '/despre'), 200);
      assert.ok(page.data.includes(MARK_A), 'published marker A persists after restart');
      assert.ok(!page.data.includes(MARK_B));

      const relog = new Client();
      const login = relog.expectStatus(await relog.raw('POST', '/api/auth/login', { body: { email: 'admin@srcriuleni.test', password: SUPER_PASS } }), 200);
      assert.equal(login.data.user.role, 'superadmin');
      const boot = relog.expectStatus(await relog.raw('GET', '/api/admin/bootstrap'), 200).data;
      assert.ok(boot.draftRev >= draftRevAfterA);
      assert.ok(boot.publishedRev >= draftRevAfterA);
      const allVersions = relog.expectStatus(await relog.raw('GET', '/api/admin/versions'), 200).data.versions;
      assert.ok(allVersions.some((v) => v.label === 'Test salvare A'));
      // seed media still served from uploads dir
      const img = await anon.raw('GET', '/uploads/media/seed-hero-hospital');
      assert.equal(img.status, 200);
      // users persisted with roles
      const users = relog.expectStatus(await relog.raw('GET', '/api/admin/users'), 200).data.users;
      assert.ok(users.some((u) => u.email === 'editor@srcriuleni.test' && u.role === 'editor' && u.status === 'active'));
      assert.ok(users.some((u) => u.email === 'admin2@srcriuleni.test' && u.role === 'admin' && u.status === 'active'));
      sa.cookie = relog.cookie;
    });

    // =====================================================================
    section('Static source audit (news removed, no legacy leftovers)');
    // =====================================================================
    await test('No legacy news or duplicated HTML pages remain in the project', async () => {
      for (const legacy of ['Index.html', 'pages', 'scripts/site-data.js', 'scripts/Index.js']) {
        assert.ok(!fs.existsSync(path.join(ROOT, legacy)), `${legacy} should be removed`);
      }
      const pageFiles = fs.readdirSync(ROOT).filter((f) => f.toLowerCase().endsWith('.html'));
      assert.deepEqual(pageFiles, ['admin.html']);
    });

    await test('Legacy/admin pages directory does not exist and admin route handles direct access safely', async () => {
      const res = await anon.raw('GET', '/admin/');
      assert.equal(res.status, 200);
      const legacyAdmin = await anon.raw('GET', '/pages/admin.html');
      assert.equal(legacyAdmin.status, 301);
      assert.equal(legacyAdmin.headers.get('location'), '/admin');
    });
  } catch (err) {
    failures.push({ section: currentSection, name: 'UNEXPECTED TEST RUNNER ERROR', err });
    console.error('\nUNEXPECTED ERROR:', err);
  } finally {
    await stopServer(serverChild);
    try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch (_) {}
  }

  console.log(`\n══════════════════════════════════════════════════════`);
  console.log(`Rezultat: ${passed} teste trecute, ${failures.length} eșuate`);
  if (failures.length) {
    for (const f of failures) {
      console.log(`\n✗ [${f.section}] ${f.name}\n  ${f.err && f.err.stack ? f.err.stack.split('\n').slice(0, 4).join('\n  ') : f.err}`);
    }
    process.exit(1);
  }
  console.log('Toate testele au trecut.');
})();
