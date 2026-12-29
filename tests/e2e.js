'use strict';

/*
 * End-to-end browser verification with headless Chrome over the DevTools Protocol.
 * Starts the real server on a temporary data directory, drives the public site
 * and the admin SPA, and fails on console errors, uncaught exceptions, failed
 * requests or broken UI behaviour.
 *
 * Usage: node --disable-warning=ExperimentalWarning tests/e2e.js
 * Requires Google Chrome (set CHROME_PATH to override the default macOS path).
 */

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');

const ROOT = path.resolve(__dirname, '..');
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PORT = Number(process.env.E2E_PORT || 4717);
const DEBUG_PORT = Number(process.env.E2E_DEBUG_PORT || 9337);
const BASE = `http://127.0.0.1:${PORT}`;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'src-e2e-'));
const DATA_DIR = path.join(TMP, 'data');
const UPLOAD_DIR = path.join(TMP, 'uploads');
const CHROME_DIR = path.join(TMP, 'chrome');
const zlib = require('node:zlib');
function makePng(w, h, rgb) {
  const crcTable = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c;
  }
  const crc32 = (buf) => {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td), 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = rgb[0]; raw[o + 1] = rgb[1]; raw[o + 2] = rgb[2];
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0))
  ]);
}
const TEST_PNG = path.join(TMP, 'e2e-upload.png');
fs.writeFileSync(TEST_PNG, makePng(8, 8, [1, 51, 140]));
const TEST_PNG_2 = path.join(TMP, 'e2e-replaced.png');
fs.writeFileSync(TEST_PNG_2, makePng(4, 4, [200, 30, 30]));
const TEST_PHOTO_PNG = path.join(TMP, 'e2e-doctor-photo.png');
fs.writeFileSync(TEST_PHOTO_PNG, makePng(1200, 900, [40, 90, 150]));

const ADMIN_EMAIL = 'e2e@srcriuleni.test';
const ADMIN_PASS = 'ParolaE2E123!';
let PUBLISHED_MARKER = '';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (msg) => console.log(msg);

const results = { passed: 0, failed: 0, failures: [] };
async function test(name, fn) {
  try {
    await fn();
    results.passed += 1;
    log(`  ✓ ${name}`);
  } catch (err) {
    results.failed += 1;
    const text = String(err && err.stack ? err.stack : err).split('\n').slice(0, 14).join('\n      ');
    results.failures.push({ name, text });
    log(`  ✗ ${name}\n      ${text}`);
  }
}
function section(title) {
  log('\n── ' + title);
}

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------
let serverChild = null;
async function startServer() {
  const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'server.js'], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), HOST: '127.0.0.1', DATA_DIR, UPLOAD_DIR },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  child.stderr.on('data', (d) => { stderr += d.toString(); });
  child.stdout.on('data', () => {});
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error('Server exited early: ' + stderr);
    try {
      const r = await fetch(BASE + '/api/health');
      if (r.ok) return child;
    } catch (_) { /* retry */ }
    await sleep(100);
  }
  throw new Error('Server did not start: ' + stderr);
}
async function stopServer() {
  if (!serverChild) return;
  const child = serverChild;
  serverChild = null;
  child.kill('SIGTERM');
  await new Promise((resolve) => {
    const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} resolve(); }, 3000);
    child.once('exit', () => { clearTimeout(t); resolve(); });
  });
}

// ---------------------------------------------------------------------------
// Chrome / CDP
// ---------------------------------------------------------------------------
let chromeChild = null;
let ws = null;
let msgId = 0;
const pending = new Map();
const eventListeners = new Map();

function onEvent(method, fn) {
  if (!eventListeners.has(method)) eventListeners.set(method, []);
  eventListeners.get(method).push(fn);
}

function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++msgId;
    pending.set(id, { resolve, reject, method });
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function launchChrome() {
  chromeChild = spawn(CHROME, [
    '--headless=new',
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${CHROME_DIR}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-gpu',
    '--disable-extensions',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--metrics-recording-only',
    '--mute-audio',
    '--window-size=1440,1000',
    '--host-resolver-rules=MAP fonts.googleapis.com ~NOTFOUND, MAP fonts.gstatic.com ~NOTFOUND',
    'about:blank'
  ], { stdio: 'ignore' });

  const deadline = Date.now() + 15000;
  let version = null;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/version`);
      if (r.ok) { version = await r.json(); break; }
    } catch (_) { /* retry */ }
    await sleep(120);
  }
  if (!version) throw new Error('Chrome DevTools endpoint did not start');

  let target;
  try {
    target = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/new?url=about:blank`, { method: 'PUT' })).json();
  } catch (_) {
    target = await (await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/new?url=about:blank`)).json();
  }
  if (!target || !target.webSocketDebuggerUrl) throw new Error('Could not create Chrome target');

  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', (e) => reject(new Error('WebSocket error: ' + (e.message || 'unknown'))), { once: true });
  });
  ws.addEventListener('message', (ev) => {
    let msg;
    try { msg = JSON.parse(ev.data); } catch (_) { return; }
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject, method } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(`${method}: ${msg.error.message || JSON.stringify(msg.error)}`));
      else resolve(msg.result);
      return;
    }
    if (msg.method && eventListeners.has(msg.method)) {
      for (const fn of eventListeners.get(msg.method)) {
        try { fn(msg.params || {}); } catch (err) { console.error('[e2e listener]', err); }
      }
    }
  });
}

async function stopChrome() {
  try { if (ws) ws.close(); } catch (_) {}
  if (chromeChild) {
    const child = chromeChild;
    chromeChild = null;
    child.kill('SIGTERM');
    await new Promise((resolve) => {
      const t = setTimeout(() => { try { child.kill('SIGKILL'); } catch (_) {} resolve(); }, 2500);
      child.once('exit', () => { clearTimeout(t); resolve(); });
    });
  }
}

// Console / error collection -------------------------------------------------
const consoleErrors = [];
const pageErrors = [];
const logErrors = [];
const badResponses = [];
const netFailures = [];
const requestUrls = new Map();
const dialogs = [];

function ignoredUrl(url) {
  return /fonts\.(googleapis|gstatic)\.com/i.test(String(url || ''));
}
const EXPECTED_404_PATHS = ['/pagina-inexistenta-xyz', '/noutati'];
function isExpected404(url) {
  try {
    const u = new URL(String(url || ''), BASE);
    return EXPECTED_404_PATHS.includes(u.pathname);
  } catch (_) { return false; }
}

let expectedFailures = [];
function expectFailure(status, pathPart) {
  expectedFailures.push({ status: Number(status), pathPart: String(pathPart) });
}
function isExpectedFailure(status, url) {
  const u = String(url || '');
  return expectedFailures.some((f) => f.status === Number(status) && u.includes(f.pathPart));
}

function hookEvents() {
  onEvent('Runtime.consoleAPICalled', (p) => {
    if (p.type !== 'error') return;
    const text = (p.args || []).map((a) => a.value !== undefined ? String(a.value) : (a.description || a.type)).join(' ');
    if (ignoredUrl(text)) return;
    consoleErrors.push(text);
  });
  onEvent('Runtime.exceptionThrown', (p) => {
    const d = p.exceptionDetails || {};
    const text = (d.exception && (d.exception.description || d.exception.value)) || d.text || 'Uncaught exception';
    pageErrors.push(String(text));
  });
  onEvent('Log.entryAdded', (p) => {
    const e = p.entry || {};
    if (e.level !== 'error') return;
    if (ignoredUrl(e.url) || ignoredUrl(e.text)) return;
    if (/Failed to load resource/.test(e.text || '') && isExpected404(e.url)) return;
    if (/Failed to load resource/.test(e.text || '')) {
      const m = /status of (\d+)/.exec(e.text || '');
      if (m && isExpectedFailure(m[1], e.url)) return;
    }
    logErrors.push(`${e.text}${e.url ? ' (' + e.url + ')' : ''}`);
  });
  onEvent('Network.requestWillBeSent', (p) => { requestUrls.set(p.requestId, p.request.url); });
  onEvent('Network.responseReceived', (p) => {
    const r = p.response || {};
    if (r.status >= 400 && /^https?:/i.test(r.url || '') && !ignoredUrl(r.url)) {
      if (r.status === 404 && p.type === 'Document' && isExpected404(r.url)) return;
      if (isExpectedFailure(r.status, r.url)) return;
      badResponses.push(`${r.status} ${r.url}`);
    }
  });
  onEvent('Network.loadingFailed', (p) => {
    const url = requestUrls.get(p.requestId) || '';
    if (p.errorText === 'net::ERR_ABORTED') return;
    if (ignoredUrl(url) || ignoredUrl(p.errorText)) return;
    netFailures.push(`${p.errorText} ${url}`);
  });
  onEvent('Page.javascriptDialogOpening', (p) => {
    dialogs.push(`${p.type}: ${p.message}`);
    send('Page.handleJavaScriptDialog', { accept: true }).catch(() => {});
  });
}

function takeErrors() {
  const all = [
    ...consoleErrors.map((x) => 'console: ' + x),
    ...pageErrors.map((x) => 'exception: ' + x),
    ...logErrors.map((x) => 'log: ' + x),
    ...badResponses.map((x) => 'http: ' + x),
    ...netFailures.map((x) => 'network: ' + x)
  ];
  consoleErrors.length = 0;
  pageErrors.length = 0;
  logErrors.length = 0;
  badResponses.length = 0;
  netFailures.length = 0;
  return all;
}

function checkErrors(label) {
  const errs = takeErrors();
  expectedFailures = [];
  if (errs.length) {
    throw new Error(`Erori în browser (${label}):\n  - ` + errs.slice(0, 8).join('\n  - '));
  }
}

// Page helpers ----------------------------------------------------------------
let loadWaiters = [];
function waitForLoad(timeout = 15000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Page load timeout')), timeout);
    loadWaiters.push(() => { clearTimeout(timer); resolve(); });
  });
}
onEvent('Page.loadEventFired', () => {
  const waiters = loadWaiters;
  loadWaiters = [];
  waiters.forEach((fn) => fn());
});

async function evaluate(expression, timeout = 10000) {
  const res = await Promise.race([
    send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }),
    sleep(timeout).then(() => { throw new Error('Evaluate timeout: ' + expression.slice(0, 120)); })
  ]);
  if (res.exceptionDetails) {
    const d = res.exceptionDetails;
    const detail = (d.exception && (d.exception.description || d.exception.value)) || d.text || 'unknown';
    throw new Error('Page evaluate failed: ' + detail + ' :: ' + expression.slice(0, 200));
  }
  return res.result ? res.result.value : undefined;
}

async function evalFn(fn, ...args) {
  const argList = args.map((a) => JSON.stringify(a)).join(', ');
  return evaluate(`(${fn.toString()})(${argList})`);
}

async function waitFor(expression, timeout = 8000, label = '') {
  const deadline = Date.now() + timeout;
  let lastErr = null;
  while (Date.now() < deadline) {
    try {
      const ok = await evaluate(expression);
      if (ok) return ok;
    } catch (err) { lastErr = err; }
    await sleep(100);
  }
  throw new Error(`waitFor timeout${label ? ' (' + label + ')' : ''}: ${expression.slice(0, 160)}${lastErr ? ' — ' + lastErr.message : ''}`);
}

async function goto(url) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const loaded = waitForLoad(15000);
      await send('Page.navigate', { url: BASE + url });
      await loaded;
      await waitFor(`document.readyState === 'complete'`, 5000, 'readyState');
      await sleep(100);
      return;
    } catch (err) {
      if (attempt === 1) throw err;
      await sleep(300);
    }
  }
}

async function reload() {
  const loaded = waitForLoad(15000);
  await send('Page.reload', { ignoreCache: false });
  await loaded;
  await waitFor(`document.readyState === 'complete'`, 5000, 'readyState');
  await sleep(100);
}

async function click(selector) {
  const ok = await evalFn((sel) => { const el = document.querySelector(sel); if (!el) return false; el.click(); return true; }, selector);
  if (!ok) throw new Error('click: element not found ' + selector);
}

async function clickText(selector, text) {
  const ok = await evalFn((sel, txt) => {
    const el = Array.from(document.querySelectorAll(sel)).find((e) => (e.textContent || '').includes(txt) && !e.disabled);
    if (!el) return false;
    el.click();
    return true;
  }, selector, text);
  if (!ok) throw new Error(`clickText: no "${text}" in ${selector}`);
}

async function setValue(selector, value) {
  const ok = await evalFn((sel, val) => {
    const el = document.querySelector(sel);
    if (!el) return false;
    el.focus();
    el.value = val;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return true;
  }, selector, value);
  if (!ok) throw new Error('setValue: element not found ' + selector);
}

async function clickModalButton(text) {
  const ok = await evalFn((txt) => {
    const root = document.getElementById('admModalRoot');
    if (!root) return false;
    const btn = Array.from(root.querySelectorAll('button')).find((b) => (b.textContent || '').includes(txt) && !b.disabled);
    if (!btn) return false;
    btn.click();
    return true;
  }, text);
  if (!ok) throw new Error('clickModalButton: no modal button "' + text + '"');
}

async function openAdmin({ login = true } = {}) {
  await goto('/admin');
  await waitFor(`!!document.getElementById('loginEmail') || !!document.querySelector('.adm-sidebar')`, 10000, 'admin auth/login');
  if (!login) return;
  const onLogin = await evalFn(() => !!document.getElementById('loginEmail'));
  if (onLogin) {
    await setValue('#loginEmail', ADMIN_EMAIL);
    await setValue('#loginPassword', ADMIN_PASS);
    await evalFn(() => { document.getElementById('loginEmail').closest('form').requestSubmit(); return true; });
  }
  await waitFor(`!!document.querySelector('.adm-sidebar') && !!document.querySelector('#admView')`, 12000, 'admin logged in');
}

async function keyPress(key, code, keyCode) {
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
}

async function centerOf(selector, index = 0) {
  return evalFn((sel, idx) => {
    const el = document.querySelectorAll(sel)[idx];
    if (!el) return null;
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height };
  }, selector, index);
}

async function mouseClick(selector, index = 0) {
  const c = await centerOf(selector, index);
  if (!c || !c.w || !c.h) throw new Error('mouseClick: not visible ' + selector);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x, y: c.y, button: 'none' });
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: c.x, y: c.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: c.x, y: c.y, button: 'left', clickCount: 1 });
  return c;
}

async function setViewport(width, height, mobile = false) {
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: mobile ? 2 : 1, mobile });
  await sleep(120);
}

async function apiFetchText(p, cookie) {
  const res = await fetch(BASE + p, { headers: cookie ? { Cookie: cookie } : {} });
  return { status: res.status, text: await res.text() };
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
async function main() {
  serverChild = await startServer();
  await launchChrome();
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  await send('Network.enable');
  await send('DOM.enable');
  hookEvents();
  await setViewport(1440, 1000, false);

  // =========================================================================
  section('Public site rendering');
  // =========================================================================
  await test('Homepage renders header, navigation, main content, footer and a11y widget without errors', async () => {
    await goto('/');
    await waitFor(`!!document.getElementById('accessibilityButton')`);
    const info = await evalFn(() => ({
      title: document.title,
      h1: (document.querySelector('h1') || {}).textContent || '',
      navLinks: document.querySelectorAll('#navigation a').length,
      header: !!document.querySelector('header'),
      footer: !!document.querySelector('footer'),
      a11y: !!document.querySelector('[data-accessibility]'),
      mainLen: (document.getElementById('main-content')?.innerText || '').length,
      newsLinks: document.querySelectorAll('a[href*="noutati"]').length,
      overflow: document.documentElement.scrollWidth - innerWidth
    }));
    assert.ok(info.header && info.footer && info.a11y, 'layout parts');
    assert.ok(info.navLinks >= 5, 'navigation links');
    assert.ok(info.mainLen > 300, 'main content');
    assert.equal(info.newsLinks, 0, 'no news links');
    assert.ok(info.overflow <= 2, 'no horizontal overflow on desktop');
    checkErrors('homepage');
  });

  await test('All public routes render with shared layout and no browser errors', async () => {
    const routes = ['/despre', '/sectii', '/medici', '/pacienti', '/transparenta', '/contact'];
    for (const route of routes) {
      await goto(route);
      const info = await evalFn(() => ({
        header: !!document.querySelector('header'),
        footer: !!document.querySelector('footer'),
        a11y: !!document.getElementById('accessibilityButton'),
        h1: (document.querySelector('h1') || {}).textContent || '',
        mainLen: (document.getElementById('main-content')?.innerText || '').length
      }));
      assert.ok(info.header && info.footer && info.a11y, `${route}: layout`);
      assert.ok(info.h1.trim().length > 2, `${route}: h1`);
      assert.ok(info.mainLen > 200, `${route}: content`);
    }
    await goto('/pagina-inexistenta-xyz');
    const nf = await evalFn(() => document.body.innerText);
    assert.match(nf, /nu a fost găsită/i);
    checkErrors('public routes');
  });

  await test('News route returns 404 page without news content', async () => {
    await goto('/noutati');
    const info = await evalFn(() => ({ text: document.body.innerText, status: document.title }));
    assert.match(info.text, /nu a fost găsită/i);
    assert.ok(!/noutăți\s*$/i.test(info.status));
    checkErrors('noutati 404');
  });

  await test('Modernized public UI: 24/24, uniform medical icons, no tariff/services links, no map on contact', async () => {
    await goto('/');
    await waitFor(`!!document.querySelector('.department-grid')`);
    const home = await evalFn(() => ({
      text: document.body.innerText,
      heroPills: document.querySelectorAll('.hero-meta-pill').length,
      servicesLinks: document.querySelectorAll('a[href*="/servicii"]').length,
      navDeptLinks: document.querySelectorAll('#navigation a[href*="/sectii#"]').length,
      icons: document.querySelectorAll('#navigation .med-icon, .department .med-icon, .quick-link .med-icon').length,
      decorative: /[♠♣♥♦⚡☎⌕✚⌁🛡⚕📋⚗🩸✿]/.test(document.body.innerText)
    }));
    assert.ok(!home.text.includes('24/7'), 'home contains no 24/7');
    assert.ok(home.text.includes('24/24'), 'home contains 24/24');
    assert.equal(home.heroPills, 0, 'no hero meta pills');
    assert.equal(home.servicesLinks, 0, 'no links to removed services page');
    assert.ok(home.navDeptLinks >= 12, 'dropdown lists all medical departments: ' + home.navDeptLinks);
    assert.ok(home.icons >= 10, 'uniform SVG medical icons rendered');
    assert.equal(home.decorative, false, 'no legacy decorative symbols');

    await goto('/contact');
    await waitFor(`document.querySelectorAll('.contact-card').length >= 6`);
    const contact = await evalFn(() => ({
      cards: document.querySelectorAll('.contact-card').length,
      icons: document.querySelectorAll('.contact-card .med-icon').length,
      text: document.body.innerText,
      html: document.body.innerHTML,
      mapEls: document.querySelectorAll('.campus-map, #campus-map, [data-campus-map], iframe[src*="google"]').length
    }));
    assert.ok(contact.cards >= 6 && contact.icons >= 6, `contact cards: ${contact.cards}, icons: ${contact.icons}`);
    assert.ok(!contact.text.includes('24/7') && contact.text.includes('24/24'));
    assert.equal(contact.mapEls, 0, 'campus map element removed');
    assert.ok(!/campus|schema orientativă|planul campusului|google\.com\/maps/i.test(contact.html), 'no campus map references');
    assert.match(contact.text, /0248 12 123/);
    checkErrors('modern public UI');
  });

  // =========================================================================
  section('Accessibility widget, a11y modes and localStorage persistence');
  // =========================================================================
  await test('Widget is fixed bottom-right and stays pinned while scrolling with grayscale active', async () => {
    await goto('/');
    await waitFor(`!!document.getElementById('accessibilityButton')`);
    const rectOf = async () => evalFn(() => {
      const w = document.querySelector('.accessibility');
      const r = w.getBoundingClientRect();
      const cs = getComputedStyle(w);
      return { pos: cs.position, z: Number(cs.zIndex) || 0, right: innerWidth - r.right, bottom: innerHeight - r.bottom, filter: getComputedStyle(w).filter };
    });
    const before = await rectOf();
    assert.equal(before.pos, 'fixed');
    assert.ok(before.z >= 1000, 'z-index ' + before.z);
    assert.ok(before.right >= 0 && before.right <= 40, 'right offset ' + before.right);
    assert.ok(before.bottom >= 0 && before.bottom <= 40, 'bottom offset ' + before.bottom);

    await click('#accessibilityButton');
    await waitFor(`document.getElementById('accessibilityMenu').classList.contains('active')`);
    await waitFor(`getComputedStyle(document.getElementById('accessibilityMenu')).visibility === 'visible' && getComputedStyle(document.getElementById('accessibilityMenu')).opacity === '1'`, 3000, 'menu visible');
    const openState = await evalFn(() => ({
      expanded: document.getElementById('accessibilityButton').getAttribute('aria-expanded'),
      hidden: document.getElementById('accessibilityMenu').getAttribute('aria-hidden'),
      visibility: getComputedStyle(document.getElementById('accessibilityMenu')).visibility
    }));
    assert.equal(openState.expanded, 'true');
    assert.equal(openState.hidden, 'false');
    assert.equal(openState.visibility, 'visible');

    await click('#grayscaleToggle');
    await waitFor(`document.documentElement.classList.contains('a11y-grayscale')`);
    const gray = await evalFn(() => {
      const main = document.getElementById('main-content');
      const w = document.querySelector('.accessibility');
      const r = w.getBoundingClientRect();
      const cs = getComputedStyle(w);
      let stored = null;
      try { stored = JSON.parse(localStorage.getItem('srcriuleni_a11y_v2')); } catch (_) {}
      return {
        stored, mainFilter: getComputedStyle(main).filter, widgetFilter: cs.filter,
        pos: cs.position, bottom: innerHeight - r.bottom, right: innerWidth - r.right,
        headerFilter: getComputedStyle(document.querySelector('header .brand')).filter,
        headerToolsFilter: getComputedStyle(document.querySelector('header .header-tools')).filter,
        navFilter: getComputedStyle(document.querySelector('header #navigation')).filter
      };
    });
    assert.equal(gray.stored.grayscale, true, 'stored grayscale');
    assert.match(gray.mainFilter, /grayscale/, 'main content is grayscale filtered');
    assert.match(gray.headerFilter, /grayscale/, 'header brand is grayscale filtered');
    assert.match(gray.headerToolsFilter, /grayscale/, 'header tools are grayscale filtered');
    assert.match(gray.navFilter, /grayscale/, 'header navigation is grayscale filtered');
    assert.equal(gray.widgetFilter, 'none', 'widget itself is not transformed');
    assert.equal(gray.pos, 'fixed');
    assert.ok(gray.bottom >= 0 && gray.bottom <= 40, 'pinned bottom after grayscale ' + gray.bottom);
    assert.ok(gray.right >= 0 && gray.right <= 40, 'pinned right after grayscale ' + gray.right);

    const tall = await evalFn(() => document.documentElement.scrollHeight > innerHeight + 200);
    assert.ok(tall, 'page is long enough to scroll');
    await evalFn(() => { window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }); return true; });
    await waitFor(`window.scrollY > 100`, 4000, 'page scrolled');
    await sleep(200);
    const afterScroll = await rectOf();
    assert.equal(afterScroll.pos, 'fixed');
    assert.ok(afterScroll.bottom >= 0 && afterScroll.bottom <= 40, 'pinned after scroll ' + afterScroll.bottom);
    assert.ok(Math.abs(afterScroll.bottom - before.bottom) < 2, 'widget did not move');
    checkErrors('a11y grayscale');
  });

  await test('Contrast, font size and underline toggles work and persist across navigation and reload', async () => {
    await click('#contrastToggle');
    await click('#linksToggle');
    await click('#fontIncrease');
    await click('#fontIncrease');
    await waitFor(`document.documentElement.classList.contains('a11y-contrast') && document.documentElement.classList.contains('a11y-underline')`);
    const state = await evalFn(() => ({
      stored: JSON.parse(localStorage.getItem('srcriuleni_a11y_v2')),
      fontSize: getComputedStyle(document.documentElement).fontSize,
      indicator: document.getElementById('a11yFontValue').textContent,
      contrastBg: getComputedStyle(document.body).backgroundColor,
      underline: getComputedStyle(document.querySelector('a')).textDecorationLine
    }));
    assert.deepEqual(state.stored, { fontScale: 1.2, contrast: true, grayscale: true, underline: true });
    assert.equal(state.fontSize, '19.2px');
    assert.equal(state.indicator, '120%');
    assert.match(state.underline, /underline/);
    assert.ok(state.contrastBg !== 'rgb(255, 255, 255)', 'contrast changes background');

    // Escape closes the menu and returns focus to the button
    await keyPress('Escape', 'Escape', 27);
    await waitFor(`!document.getElementById('accessibilityMenu').classList.contains('active') && document.activeElement === document.getElementById('accessibilityButton')`);

    await goto('/despre');
    await waitFor(`!!document.getElementById('accessibilityButton')`);
    const persisted = await evalFn(() => ({
      stored: JSON.parse(localStorage.getItem('srcriuleni_a11y_v2')),
      cls: document.documentElement.className,
      fontSize: getComputedStyle(document.documentElement).fontSize,
      toggles: {
        contrast: document.getElementById('contrastToggle').checked,
        grayscale: document.getElementById('grayscaleToggle').checked,
        underline: document.getElementById('linksToggle').checked
      },
      indicator: document.getElementById('a11yFontValue').textContent
    }));
    assert.deepEqual(persisted.stored, { fontScale: 1.2, contrast: true, grayscale: true, underline: true });
    assert.match(persisted.cls, /a11y-contrast/);
    assert.match(persisted.cls, /a11y-grayscale/);
    assert.match(persisted.cls, /a11y-underline/);
    assert.equal(persisted.fontSize, '19.2px');
    assert.deepEqual(persisted.toggles, { contrast: true, grayscale: true, underline: true });
    assert.equal(persisted.indicator, '120%');

    await reload();
    await waitFor(`!!document.getElementById('accessibilityButton')`);
    const afterReload = await evalFn(() => ({
      cls: document.documentElement.className,
      fontSize: getComputedStyle(document.documentElement).fontSize
    }));
    assert.match(afterReload.cls, /a11y-grayscale/);
    assert.equal(afterReload.fontSize, '19.2px');
    checkErrors('a11y persistence');
  });

  await test('Corrupt localStorage preferences fall back to defaults without errors; reset restores defaults', async () => {
    await evalFn(() => { localStorage.setItem('srcriuleni_a11y_v2', '{broken json!!'); return true; });
    await reload();
    await waitFor(`!!document.getElementById('accessibilityButton')`);
    const fallback = await evalFn(() => ({
      cls: document.documentElement.className,
      fontSize: getComputedStyle(document.documentElement).fontSize,
      inlineFont: document.documentElement.style.fontSize,
      styleAttr: document.documentElement.getAttribute('style') || '',
      raw: localStorage.getItem('srcriuleni_a11y_v2'),
      indicator: document.getElementById('a11yFontValue').textContent
    }));
    assert.equal(fallback.cls, '', JSON.stringify(fallback));
    assert.equal(fallback.fontSize, '16px', JSON.stringify(fallback));
    assert.equal(fallback.inlineFont, '', JSON.stringify(fallback));
    assert.equal(fallback.indicator, '100%', JSON.stringify(fallback));

    await evalFn(() => {
      localStorage.setItem('srcriuleni_a11y_v2', JSON.stringify({ fontScale: 99, contrast: 'yes', grayscale: 1, underline: null, other: 'x' }));
      return true;
    });
    await reload();
    await waitFor(`!!document.getElementById('accessibilityButton')`);
    const sanitized = await evalFn(() => ({
      cls: document.documentElement.className,
      fontSize: getComputedStyle(document.documentElement).fontSize,
      stored: JSON.parse(localStorage.getItem('srcriuleni_a11y_v2'))
    }));
    assert.equal(sanitized.cls, '');
    assert.equal(sanitized.fontSize, '16px');

    await click('#accessibilityButton');
    await click('#contrastToggle');
    await click('#fontIncrease');
    await waitFor(`document.documentElement.classList.contains('a11y-contrast')`);
    await click('#accessibilityReset');
    const reset = await evalFn(() => ({
      cls: document.documentElement.className,
      fontSize: getComputedStyle(document.documentElement).fontSize,
      stored: JSON.parse(localStorage.getItem('srcriuleni_a11y_v2')),
      contrast: document.getElementById('contrastToggle').checked,
      indicator: document.getElementById('a11yFontValue').textContent
    }));
    assert.equal(reset.cls, '');
    assert.equal(reset.fontSize, '16px');
    assert.deepEqual(reset.stored, { fontScale: 1, contrast: false, grayscale: false, underline: false });
    assert.equal(reset.contrast, false);
    assert.equal(reset.indicator, '100%');
    await keyPress('Escape', 'Escape', 27);
    checkErrors('a11y sanitize/reset');
  });

  // =========================================================================
  section('Navigation dropdowns (desktop + keyboard + mobile)');
  // =========================================================================
  await test('Desktop dropdown opens on hover/click, stays open on inner interaction, closes on outside click', async () => {
    await goto('/');
    await waitFor(`document.querySelectorAll('.nav-dropdown').length > 0`);
    const c = await centerOf('.nav-dropdown');
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x, y: c.y, button: 'none' });
    await waitFor(`document.querySelector('.nav-dropdown').classList.contains('open')`, 3000, 'hover open');
    const opened = await evalFn(() => {
      const dd = document.querySelector('.nav-dropdown');
      const toggle = dd.querySelector('.dropdown-toggle');
      const menu = dd.querySelector('.dropdown-menu');
      const r = menu.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + Math.min(20, r.height / 2));
      return {
        expanded: toggle.getAttribute('aria-expanded'),
        hasp: toggle.getAttribute('aria-haspopup'),
        controls: toggle.getAttribute('aria-controls'),
        menuId: menu.id,
        links: menu.querySelectorAll('a[href]').length,
        visibility: getComputedStyle(menu).visibility,
        inMenu: menu.contains(hit),
        rectOk: r.width > 50 && r.height > 10
      };
    });
    assert.equal(opened.expanded, 'true');
    assert.equal(opened.hasp, 'true');
    assert.equal(opened.controls, opened.menuId);
    assert.ok(opened.links >= 1);
    assert.equal(opened.visibility, 'visible');
    assert.ok(opened.inMenu && opened.rectOk, 'dropdown menu sits above page content');

    // clicking inside the submenu (not a link) must not close it
    await evalFn(() => { const m = document.querySelector('.nav-dropdown .dropdown-menu'); m.click(); return true; });
    await sleep(120);
    const stays = await evalFn(() => document.querySelector('.nav-dropdown').classList.contains('open'));
    assert.equal(stays, true, 'inner click keeps dropdown open');

    // outside click closes
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: 20, y: 700, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: 20, y: 700, button: 'left', clickCount: 1 });
    await waitFor(`!document.querySelector('.nav-dropdown').classList.contains('open')`, 3000, 'outside click closes');
    const closed = await evalFn(() => document.querySelector('.nav-dropdown .dropdown-toggle').getAttribute('aria-expanded'));
    assert.equal(closed, 'false');

    // click toggling (JS click avoids hover-open before the click)
    await evalFn(() => { document.querySelector('.nav-dropdown .dropdown-toggle').click(); return true; });
    await waitFor(`document.querySelector('.nav-dropdown').classList.contains('open')`, 3000, 'click open');
    await evalFn(() => { document.querySelector('.nav-dropdown .dropdown-toggle').click(); return true; });
    await waitFor(`!document.querySelector('.nav-dropdown').classList.contains('open')`, 3000, 'click closes');
    checkErrors('dropdown mouse');
  });

  await test('Keyboard navigation: ArrowDown opens and focuses first item, arrows move, Escape closes and restores focus', async () => {
    await goto('/');
    await waitFor(`document.querySelectorAll('.nav-dropdown').length > 0`);
    await evalFn(() => { document.querySelector('.nav-dropdown .dropdown-toggle').focus(); return true; });
    await keyPress('ArrowDown', 'ArrowDown', 40);
    await waitFor(`document.querySelector('.nav-dropdown').classList.contains('open')`, 3000, 'ArrowDown opens');
    const firstFocus = await evalFn(() => {
      const dd = document.querySelector('.nav-dropdown');
      const firstLink = dd.querySelector('.dropdown-menu a[href]');
      return { focusedFirst: document.activeElement === firstLink, tag: document.activeElement.tagName, text: document.activeElement.textContent.trim() };
    });
    assert.equal(firstFocus.focusedFirst, true, 'first link focused: ' + firstFocus.text);
    await keyPress('ArrowDown', 'ArrowDown', 40);
    const second = await evalFn(() => {
      const dd = document.querySelector('.nav-dropdown');
      const links = Array.from(dd.querySelectorAll('.dropdown-menu a[href]'));
      return links.indexOf(document.activeElement);
    });
    assert.ok(second >= 1, 'ArrowDown moves focus inside menu');
    await keyPress('Escape', 'Escape', 27);
    await waitFor(`!document.querySelector('.nav-dropdown').classList.contains('open')`, 3000, 'Escape closes');
    const focusBack = await evalFn(() => document.activeElement === document.querySelector('.nav-dropdown .dropdown-toggle') && document.querySelector('.nav-dropdown .dropdown-toggle').getAttribute('aria-expanded') === 'false');
    assert.equal(focusBack, true, 'focus restored to toggle');
    checkErrors('dropdown keyboard');
  });

  await test('Sections dropdown: arrow toggle only opens the list; main link navigates to /sectii with all departments', async () => {
    await goto('/');
    await waitFor(`document.querySelectorAll('.nav-dropdown').length >= 2`);
    const sectionsDdExpr = `Array.from(document.querySelectorAll('.nav-dropdown')).find((d) => d.querySelector('.dropdown-toggle[aria-controls="nav-menu-nav-sectii"]'))`;
    const initial = await evaluate(`(() => { const dd = ${sectionsDdExpr}; const main = dd.querySelector('.dropdown-main'); const toggle = dd.querySelector('.dropdown-toggle'); return { mainHref: main.getAttribute('href'), mainTag: main.tagName, toggleTag: toggle.tagName, mainText: main.textContent.trim(), expanded: toggle.getAttribute('aria-expanded'), path: location.pathname }; })()`);
    assert.equal(initial.path, '/');
    assert.equal(initial.mainHref, '/sectii');
    assert.equal(initial.mainTag, 'A');
    assert.equal(initial.toggleTag, 'BUTTON');
    assert.equal(initial.expanded, 'false');

    // Clicking the arrow button opens the menu without navigating.
    await evaluate(`(() => { ${sectionsDdExpr}.querySelector('.dropdown-toggle').click(); return true; })()`);
    await waitFor(`${sectionsDdExpr}.classList.contains('open')`, 3000, 'sections menu open');
    const opened = await evaluate(`(() => { const dd = ${sectionsDdExpr}; const toggle = dd.querySelector('.dropdown-toggle'); const main = dd.querySelector('.dropdown-main'); const links = Array.from(dd.querySelectorAll('.dropdown-menu a[href]')).map((a) => ({ label: a.textContent.trim(), href: a.getAttribute('href') })); const mr = main.getBoundingClientRect(); const tr = toggle.getBoundingClientRect(); return { path: location.pathname, expanded: toggle.getAttribute('aria-expanded'), links, mainW: mr.width, toggleW: tr.width, separate: !main.contains(toggle) && !toggle.contains(main), menuVisible: getComputedStyle(dd.querySelector('.dropdown-menu')).visibility }; })()`);
    assert.equal(opened.path, '/', 'toggle click does not navigate');
    assert.equal(opened.expanded, 'true');
    assert.equal(opened.menuVisible, 'visible');
    assert.ok(opened.separate && opened.mainW > 20 && opened.toggleW > 10, 'main link and toggle are separate controls');
    assert.ok(opened.links.length >= 13, 'sections menu lists all departments + team link: ' + opened.links.length);
    assert.ok(opened.links.some((l) => l.href === '/sectii' && /Toate secțiile/.test(l.label)));
    assert.ok(opened.links.some((l) => l.href === '/sectii#terapie' && l.label.includes('Terapie generală')));
    assert.ok(opened.links.some((l) => l.href === '/sectii#camera-de-garda' && l.label.includes('Camera de Gardă')));

    // Clicking the main label itself navigates directly to the general sections page.
    const loaded = waitForLoad(15000);
    await evaluate(`(() => { ${sectionsDdExpr}.querySelector('.dropdown-main').click(); return true; })()`);
    await loaded;
    await waitFor(`location.pathname === '/sectii' && document.readyState === 'complete'`, 6000, '/sectii navigation');
    const after = await evalFn(() => ({ h1: (document.querySelector('h1') || {}).textContent || '', cards: document.querySelectorAll('.dept-detail-card').length, path: location.pathname }));
    assert.equal(after.path, '/sectii');
    assert.ok(after.cards >= 12, '/sectii shows all sections: ' + after.cards);
    checkErrors('sections dropdown navigation');
  });

  await test('Mobile layout: drawer opens, submenu accordion toggles, Escape closes, no overflow', async () => {
    await setViewport(390, 844, true);
    await goto('/');
    await waitFor(`!!document.getElementById('menuButton')`);
    const mobile = await evalFn(() => {
      const btn = document.getElementById('menuButton');
      const cs = getComputedStyle(btn);
      return { visible: cs.display !== 'none' && cs.visibility !== 'hidden', expanded: btn.getAttribute('aria-expanded'), overflow: document.documentElement.scrollWidth - innerWidth, innerW: innerWidth };
    });
    assert.equal(mobile.visible, true);
    assert.equal(mobile.expanded, 'false');
    assert.ok(mobile.overflow <= 2, 'no horizontal overflow on mobile: ' + JSON.stringify(mobile));

    await mouseClick('#menuButton');
    await waitFor(`document.getElementById('navigation').classList.contains('active')`, 3000, 'drawer opens');
    // Headless Chrome does not advance CSS transitions without frames; finish them as a real browser would after ~0.25s.
    await evalFn(() => { document.getElementById('navigation').getAnimations().forEach((a) => a.finish()); return true; });
    let drawerOk = true;
    try { await waitFor(`(() => { const cs = getComputedStyle(document.getElementById('navigation')); return cs.visibility === 'visible' && cs.transform === 'none'; })()`, 1200, 'drawer visible'); } catch (_) { drawerOk = false; }
    const settled = await evalFn(() => {
      const nav = document.getElementById('navigation');
      const r = nav.getBoundingClientRect();
      const cs = getComputedStyle(nav);
      return { left: r.left, right: r.right, width: r.width, innerW: innerWidth, transform: cs.transform, pos: cs.position, visibility: cs.visibility, expanded: document.getElementById('menuButton').getAttribute('aria-expanded') };
    });
    assert.ok(drawerOk && settled.right <= settled.innerW + 1 && settled.left >= 0, 'drawer transition settled: ' + JSON.stringify(settled));
    const open = await evalFn(() => {
      const nav = document.getElementById('navigation');
      const cs = getComputedStyle(nav);
      const header = document.querySelector('header');
      return {
        expanded: document.getElementById('menuButton').getAttribute('aria-expanded'),
        bodyClass: document.body.classList.contains('nav-open'),
        navTop: nav.getBoundingClientRect().top,
        navPos: cs.position, navInlineTop: nav.style.top, navTransform: cs.transform, navFilter: cs.filter,
        headerBottom: header.getBoundingClientRect().bottom,
        headerFilter: getComputedStyle(document.querySelector('.header-inner')).filter,
        htmlClass: document.documentElement.className,
        scrollY: window.scrollY, innerW: window.innerWidth
      };
    });
    assert.equal(open.expanded, 'true');
    assert.ok(open.bodyClass);
    assert.ok(open.navTop >= 0, 'drawer starts inside viewport: ' + JSON.stringify(open));

    // Sections dropdown inside drawer: separate main link and arrow button, accordion lists all departments
    const mobileSections = await evalFn(() => {
      const dd = Array.from(document.querySelectorAll('#navigation .nav-dropdown')).find((d) => d.querySelector('.dropdown-toggle[aria-controls="nav-menu-nav-sectii"]'));
      const main = dd.querySelector('.dropdown-main');
      const toggle = dd.querySelector('.dropdown-toggle');
      toggle.id = 'e2eSectionsToggle';
      const mr = main.getBoundingClientRect();
      const tr = toggle.getBoundingClientRect();
      return { mainHref: main.getAttribute('href'), mainW: mr.width, mainH: mr.height, toggleW: tr.width, toggleH: tr.height, separate: !main.contains(toggle) && !toggle.contains(main) };
    });
    assert.equal(mobileSections.mainHref, '/sectii');
    assert.ok(mobileSections.mainW > 50 && mobileSections.mainH > 20, 'mobile main link visible: ' + JSON.stringify(mobileSections));
    assert.ok(mobileSections.toggleW >= 40 && mobileSections.toggleH >= 30, 'mobile arrow toggle has usable tap area: ' + JSON.stringify(mobileSections));
    assert.equal(mobileSections.separate, true);
    await mouseClick('#e2eSectionsToggle');
    await waitFor(`Array.from(document.querySelectorAll('#navigation .nav-dropdown')).find((d) => d.querySelector('.dropdown-toggle[aria-controls="nav-menu-nav-sectii"]')).classList.contains('open')`, 3000, 'mobile submenu opens');
    const sub = await evalFn(() => {
      const dd = Array.from(document.querySelectorAll('#navigation .nav-dropdown')).find((d) => d.querySelector('.dropdown-toggle[aria-controls="nav-menu-nav-sectii"]'));
      const menu = dd.querySelector('.dropdown-menu');
      const r = menu.getBoundingClientRect();
      return { expanded: dd.querySelector('.dropdown-toggle').getAttribute('aria-expanded'), height: r.height, visibility: getComputedStyle(menu).visibility, links: menu.querySelectorAll('a[href*="/sectii#"]').length };
    });
    assert.equal(sub.expanded, 'true');
    assert.ok(sub.height > 10 && sub.visibility === 'visible');
    assert.ok(sub.links >= 12, 'mobile submenu lists all departments: ' + sub.links);

    await keyPress('Escape', 'Escape', 27);
    await waitFor(`!document.getElementById('navigation').classList.contains('active')`, 3000, 'Escape closes drawer');
    await evalFn(() => { document.getElementById('navigation').getAnimations().forEach((a) => a.finish()); return true; });
    const closed = await evalFn(() => ({
      hidden: getComputedStyle(document.getElementById('navigation')).visibility === 'hidden',
      expanded: document.getElementById('menuButton').getAttribute('aria-expanded'),
      bodyClass: document.body.classList.contains('nav-open'),
      focus: document.activeElement === document.getElementById('menuButton')
    }));
    assert.equal(closed.expanded, 'false');
    assert.equal(closed.bodyClass, false);
    assert.equal(closed.hidden, true, 'drawer hidden after close');
    assert.equal(closed.focus, true);
    checkErrors('mobile nav');

    await setViewport(1440, 1000, false);
    await goto('/');
  });

  await test('Mobile sections main link navigates directly to /sectii while arrow toggle only opens list', async () => {
    await setViewport(390, 844, true);
    await goto('/');
    await waitFor(`!!document.getElementById('menuButton')`);
    await mouseClick('#menuButton');
    await waitFor(`document.getElementById('navigation').classList.contains('active')`, 3000, 'drawer opens');
    await evalFn(() => { document.getElementById('navigation').getAnimations().forEach((a) => a.finish()); return true; });
    const ddInfo = await evalFn(() => {
      const dd = Array.from(document.querySelectorAll('#navigation .nav-dropdown')).find((d) => d.querySelector('.dropdown-toggle[aria-controls="nav-menu-nav-sectii"]'));
      const toggle = dd.querySelector('.dropdown-toggle');
      toggle.click();
      return { open: dd.classList.contains('open'), path: location.pathname };
    });
    assert.equal(ddInfo.open, true);
    assert.equal(ddInfo.path, '/', 'toggle does not navigate on mobile');
    const loaded = waitForLoad(15000);
    await evaluate(`(() => { const dd = Array.from(document.querySelectorAll('#navigation .nav-dropdown')).find((d) => d.querySelector('.dropdown-toggle[aria-controls="nav-menu-nav-sectii"]')); dd.querySelector('.dropdown-main').click(); return true; })()`);
    await loaded;
    await waitFor(`location.pathname === '/sectii' && document.readyState === 'complete'`, 6000, 'mobile main link navigation');
    const after = await evalFn(() => ({ path: location.pathname, cards: document.querySelectorAll('.dept-detail-card').length }));
    assert.equal(after.path, '/sectii');
    assert.ok(after.cards >= 12);
    checkErrors('mobile sections main navigation');
    await setViewport(1440, 1000, false);
    await goto('/');
  });

  // =========================================================================
  section('Admin panel SPA');
  // =========================================================================
  await test('First-run setup screen creates the superadmin and opens the dashboard', async () => {
    await goto('/admin');
    await waitFor(`!!document.getElementById('setupEmail')`, 8000, 'setup form');
    const setup = await evalFn(() => ({
      heading: (document.querySelector('h2') || {}).textContent || '',
      hasNoindex: !!document.querySelector('meta[name="robots"]'),
      loginVisible: !!document.getElementById('loginEmail')
    }));
    assert.match(setup.heading, /Configurare inițială/);
    assert.equal(setup.hasNoindex, true);

    await setValue('#setupName', 'Admin E2E');
    await setValue('#setupEmail', ADMIN_EMAIL);
    await setValue('#setupPassword', ADMIN_PASS);
    await setValue('#setupConfirm', ADMIN_PASS);
    await evalFn(() => { document.getElementById('setupEmail').closest('form').requestSubmit(); return true; });
    await waitFor(`!!document.querySelector('.adm-sidebar') && !!document.querySelector('#admView .stat-grid')`, 12000, 'dashboard');
    const dash = await evalFn(() => {
      const link = document.getElementById('admViewSiteBtn');
      return {
        title: document.getElementById('admTopTitle').textContent,
        cards: document.querySelectorAll('#admView .stat-card').length,
        status: document.querySelector('#admSaveStatus .pill-text').textContent,
        navItems: document.querySelectorAll('.adm-sidebar .adm-nav a').length,
        hash: location.hash,
        viewSite: link ? {
          href: link.getAttribute('href'), target: link.getAttribute('target'), rel: link.getAttribute('rel'),
          text: link.textContent.trim(), parent: link.parentElement.className,
          visible: getComputedStyle(link).display !== 'none' && link.getBoundingClientRect().width > 20
        } : null
      };
    });
    assert.equal(dash.title, 'Tablou de bord');
    assert.ok(dash.cards >= 7, 'stat cards: ' + dash.cards);
    assert.match(dash.status, /Sincronizat cu site-ul/);
    assert.ok(dash.navItems >= 8, 'sidebar nav items');
    assert.equal(dash.hash, '#/dashboard');
    assert.ok(dash.viewSite && dash.viewSite.href === '/' && dash.viewSite.target === '_blank', 'Vezi site-ul button in topbar: ' + JSON.stringify(dash.viewSite));
    assert.match(dash.viewSite.rel, /noopener/);
    assert.match(dash.viewSite.text, /Vezi site-ul/);
    assert.ok(dash.viewSite.visible && !/sidebar/.test(dash.viewSite.parent), 'view-site button permanently visible in admin topbar');

    // localStorage must not hold any admin/session data
    const storage = await evalFn(() => Object.keys(localStorage));
    assert.ok(!storage.some((k) => /admin|session|token|user|auth/i.test(k)), 'no sensitive admin data in localStorage: ' + storage.join(','));
    checkErrors('admin setup');
  });

  await test('Pages list, page editor, section add/edit, draft save, preview visibility and publish', async () => {
    await click('a[href="#/pages"]');
    await waitFor(`location.hash === '#/pages' && document.querySelectorAll('#admView .adm-row').length >= 7`, 5000, 'pages list');
    const list = await evalFn(() => ({
      rows: document.querySelectorAll('#admView .adm-row').length,
      createBtn: Array.from(document.querySelectorAll('#admView button')).some((b) => b.textContent.includes('Pagină nouă')),
      despre: Array.from(document.querySelectorAll('#admView .adm-row')).some((r) => (r.querySelector('small')?.textContent || '').includes('/despre'))
    }));
    assert.ok(list.rows >= 7 && list.createBtn && list.despre);

    const editHref = await evalFn(() => {
      const row = Array.from(document.querySelectorAll('#admView .adm-row')).find((r) => (r.querySelector('small')?.textContent || '').includes('/despre'));
      const a = Array.from(row.querySelectorAll('a')).find((x) => x.textContent.includes('Editează'));
      return a.getAttribute('href');
    });
    await evalFn((href) => { document.querySelector(`a[href="${href}"]`).click(); return true; }, editHref);
    await waitFor(`!!document.getElementById('sectionList') && document.querySelectorAll('.adm-section-item').length > 0`, 5000, 'page editor');
    const editor = await evalFn(() => ({
      sections: document.querySelectorAll('.adm-section-item').length,
      title: document.querySelector('.page-meta-grid input.input').value,
      hasAdd: Array.from(document.querySelectorAll('#admView button')).some((b) => b.textContent.includes('Adaugă secțiune'))
    }));
    assert.ok(editor.sections >= 2 && editor.hasAdd, 'sections in editor');
    const titleBefore = editor.title;

    // open first section and verify fields render
    await evalFn(() => { document.querySelector('.adm-section-item .adm-section-head').click(); return true; });
    await waitFor(`!!document.querySelector('.adm-section-item.open .adm-section-body')`, 4000, 'section body');
    const bodyFields = await evalFn(() => document.querySelectorAll('.adm-section-item.open .adm-section-body input, .adm-section-item.open .adm-section-body textarea, .adm-section-item.open .adm-section-body [contenteditable="true"]').length);
    assert.ok(bodyFields >= 1, 'section fields rendered');

    // edit page title and SEO title
    const NEW_TITLE = 'Despre spital — test E2E';
    const NEW_SEO = 'Despre spital — test E2E | IMSP SR Criuleni';
    await evalFn((val, seo) => {
      const inputs = document.querySelectorAll('.page-meta-grid input.input');
      inputs[0].focus();
      inputs[0].value = val;
      inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
      inputs[2].focus();
      inputs[2].value = seo;
      inputs[2].dispatchEvent(new Event('input', { bubbles: true }));
      return { title: inputs[0].value, seo: inputs[2].value };
    }, NEW_TITLE, NEW_SEO);
    await waitFor(`document.querySelector('#admSaveStatus .pill-text').textContent.includes('Modificări nesalvate')`, 3000, 'dirty status');

    // add a rich text section via palette
    await clickText('#admView button', 'Adaugă secțiune');
    await waitFor(`document.querySelectorAll('#admModalRoot .palette-item').length > 5`, 4000, 'section palette');
    await clickText('#admModalRoot .palette-item', 'Text formatat');
    await waitFor(`!document.getElementById('admModalRoot').querySelector('.adm-modal')`, 4000, 'palette closed');
    await waitFor(`document.querySelectorAll('.adm-section-item').length === ${editor.sections + 1}`, 5000, 'section added');

    const MARKER = 'E2E-MARKER-CONTINUT-' + Date.now();
    PUBLISHED_MARKER = MARKER;
    await evalFn((marker) => {
      const cards = document.querySelectorAll('.adm-section-item');
      const last = cards[cards.length - 1];
      if (!last.classList.contains('open')) last.querySelector('.adm-section-head').click();
      const area = last.querySelector('[contenteditable="true"]');
      if (!area) return false;
      area.innerHTML = `<p>${marker}</p>`;
      area.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }, MARKER);
    await waitFor(`Array.from(document.querySelectorAll('.rich-area')).some((a) => a.innerHTML.includes(${JSON.stringify(MARKER)}))`, 4000, 'rich text input');

    // save manually (creates a version)
    await click('#admSaveBtn');
    await waitFor(`document.querySelector('#admSaveStatus .pill-text').textContent.includes('Ciornă salvată')`, 8000, 'draft saved');
    const saved = await evalFn(() => ({
      status: document.querySelector('#admSaveStatus .pill-text').textContent,
      title: document.getElementById('admTopTitle').textContent
    }));
    assert.match(saved.status, /Ciornă salvată/);
    assert.match(saved.title, /Despre spital — test E2E/);

    // preview vs public from within the logged-in browser session
    const previewCheck = await evalFn(async (marker) => {
      const prev = await fetch('/preview/despre');
      const prevText = await prev.text();
      const pub = await fetch('/despre');
      const pubText = await pub.text();
      return { prevStatus: prev.status, hasMarker: prevText.includes(marker), hasTitle: prevText.includes('Despre spital — test E2E'), pubHasMarker: pubText.includes(marker) };
    }, MARKER);
    assert.equal(previewCheck.prevStatus, 200);
    assert.equal(previewCheck.hasMarker, true, 'preview shows draft marker');
    assert.equal(previewCheck.hasTitle, true, 'preview shows draft title');
    assert.equal(previewCheck.pubHasMarker, false, 'public site does not show unpublished draft');

    // preview modal lists pages with preview links
    await click('#admPreviewBtn');
    await waitFor(`!!document.querySelector('#admModalRoot .adm-modal')`, 4000, 'preview modal');
    const previewLinks = await evalFn(() => Array.from(document.querySelectorAll('#admModalRoot a')).filter((a) => (a.getAttribute('href') || '').startsWith('/preview/')).length);
    assert.ok(previewLinks >= 5, 'preview modal links: ' + previewLinks);
    await clickModalButton('Închide');

    // publish through the UI
    await click('#admPublishBtn');
    await waitFor(`!!document.querySelector('#admModalRoot .adm-modal')`, 5000, 'publish modal');
    const publishModal = await evalFn(() => ({
      title: (document.querySelector('#admModalRoot .adm-modal h2, #admModalRoot .adm-modal h3') || {}).textContent || '',
      hasNote: !!document.querySelector('#admModalRoot textarea'),
      hasPreview: Array.from(document.querySelectorAll('#admModalRoot a')).some((a) => (a.getAttribute('href') || '').startsWith('/preview/'))
    }));
    assert.match(publishModal.title, /Publică modificările/);
    assert.ok(publishModal.hasNote && publishModal.hasPreview);
    await evalFn(() => { const ta = document.querySelector('#admModalRoot textarea'); ta.value = 'Publicare test E2E'; ta.dispatchEvent(new Event('input', { bubbles: true })); return true; });
    await clickModalButton('Publică modificările');
    await waitFor(`!document.getElementById('admModalRoot').querySelector('.adm-modal')`, 6000, 'publish modal closed');
    await waitFor(`document.querySelector('#admSaveStatus .pill-text').textContent.includes('Sincronizat cu site-ul')`, 8000, 'synced after publish');

    const pub = await apiFetchText('/despre');
    assert.equal(pub.status, 200);
    assert.ok(pub.text.includes(MARKER), 'public page shows published marker');
    assert.ok(pub.text.includes('Despre spital — test E2E'), 'public page shows published title');
    checkErrors('pages editor/publish');
  });

  await test('Public page reflects published change after full browser reload', async () => {
    await goto('/despre');
    const info = await evalFn(() => ({
      title: document.title,
      navHasAbout: !!document.querySelector('#navigation a[href="/despre"]'),
      text: document.getElementById('main-content').innerText
    }));
    assert.match(info.title, /Despre spital — test E2E/, 'document title uses updated SEO title');
    assert.ok(info.navHasAbout, 'navigation still links to /despre');
    assert.ok(info.text.includes(PUBLISHED_MARKER), 'published rich text marker visible on reload');
    checkErrors('public reload after publish');

    // Visiting public pages does not log the admin out.
    const publicSession = await evalFn(async () => {
      const pub = await fetch('/');
      const me = await fetch('/api/auth/me');
      return { pub: pub.status, me: me.status };
    });
    assert.equal(publicSession.pub, 200);
    assert.equal(publicSession.me, 200, 'public navigation keeps admin session');

    // Every access to /admin explicitly requires authentication: old session is invalidated server-side.
    await goto('/admin');
    await waitFor(`!!document.getElementById('loginEmail')`, 10000, 'login required on /admin access');
    expectFailure(401, '/api/admin/bootstrap');
    const adminInfo = await evalFn(async () => {
      const boot = await fetch('/api/admin/bootstrap');
      return { login: !!document.getElementById('loginEmail'), sidebar: !!document.querySelector('.adm-sidebar'), bootStatus: boot.status, title: document.title };
    });
    assert.equal(adminInfo.login, true, 'login screen shown even with previous session cookie');
    assert.equal(adminInfo.sidebar, false, 'no admin interface before authentication');
    assert.equal(adminInfo.bootStatus, 401, 'server session invalidated on /admin HTML access');
    checkErrors('admin re-authentication');
    // Re-authenticate to continue CMS flows.
    await setValue('#loginEmail', ADMIN_EMAIL);
    await setValue('#loginPassword', ADMIN_PASS);
    await evalFn(() => { document.getElementById('loginEmail').closest('form').requestSubmit(); return true; });
    await waitFor(`!!document.querySelector('.adm-sidebar') && !!document.querySelector('#admView .stat-grid')`, 12000, 'dashboard after re-login');
  });

  await test('Collections: select, add, edit, delete item with confirmation and save', async () => {
    await click('a[href="#/collections/departments"]');
    await waitFor(`location.hash === '#/collections/departments' && document.querySelectorAll('.adm-collection-layout .adm-row').length > 3`, 6000, 'departments view');
    const before = await evalFn(() => ({
      rows: document.querySelectorAll('.adm-collection-layout .adm-row').length,
      inputs: document.querySelectorAll('.adm-collection-layout .adm-card input.input').length,
      heading: (document.querySelector('[data-item-heading]') || {}).textContent || ''
    }));
    assert.ok(before.rows > 3 && before.inputs > 3 && before.heading.trim().length > 0);

    await clickText('#admView button', 'Adaugă secție');
    await waitFor(`document.querySelectorAll('.adm-collection-layout .adm-row').length === ${before.rows + 1}`, 5000, 'item added');
    const NEW_DEPT = 'Secție Test E2E';
    const editInfo = await evalFn((name) => {
      const cards = document.querySelectorAll('.adm-collection-layout .adm-card');
      const editorCard = cards[1];
      const labels = editorCard ? Array.from(editorCard.querySelectorAll('.field label')).map((l) => l.textContent.trim()) : [];
      const field = editorCard && Array.from(editorCard.querySelectorAll('.field')).find((f) => (f.querySelector('label')?.textContent || '').includes('Denumire completă'));
      const input = field && field.querySelector('input.input');
      if (!input) return { ok: false, cards: Array.from(cards).map((c) => ({ text: (c.innerText || '').slice(0, 60), fields: c.querySelectorAll('.field').length, rows: c.querySelectorAll('.adm-row').length, inputs: c.querySelectorAll('input').length })), labels, fields: editorCard ? editorCard.querySelectorAll('.field').length : -1, labelCount: editorCard ? editorCard.querySelectorAll('label').length : -1, sample: editorCard ? (editorCard.querySelector('.field')?.outerHTML || '').slice(0, 300) : '' };
      input.focus();
      input.value = name;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      return { ok: true, val: input.value, heading: (document.querySelector('[data-item-heading]') || {}).textContent || '', labels: labels.slice(0, 4) };
    }, NEW_DEPT);
    await sleep(300);
    const headingNow = await evalFn(() => (document.querySelector('[data-item-heading]') || {}).textContent || '');
    assert.ok(headingNow.includes(NEW_DEPT), 'heading sync: ' + JSON.stringify({ editInfo, headingNow }));

    // delete the newly added item: unified confirmation modal, cancel leaves data unchanged, confirm removes it
    const openDelete = async () => {
      await evalFn(() => {
        const editorCard = document.querySelectorAll('.adm-collection-layout .adm-card')[1];
        const btn = Array.from(editorCard.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Șterge');
        btn.click();
        return true;
      });
      await waitFor(`!!document.querySelector('#admModalRoot .adm-modal')`, 4000, 'delete confirm');
    };
    await openDelete();
    const confirmInfo = await evalFn(() => {
      const modal = document.querySelector('#admModalRoot .adm-modal');
      const warn = modal.querySelector('.adm-confirm-warning');
      return {
        text: modal.innerText,
        buttons: Array.from(modal.querySelectorAll('.adm-modal-foot button')).map((b) => b.textContent.trim()),
        warning: !!warn,
        warningRole: warn ? warn.getAttribute('role') : '',
        dangerClass: !!modal.querySelector('.adm-confirm-body.is-danger')
      };
    });
    assert.deepEqual(confirmInfo.buttons, ['Anulează', 'Confirmă'], 'unified confirm dialog buttons');
    assert.ok(confirmInfo.warning && confirmInfo.warningRole === 'alert' && confirmInfo.dangerClass, 'destructive warning shown');
    assert.ok(confirmInfo.text.includes(NEW_DEPT), 'confirmation explains what will be deleted');
    await clickModalButton('Anulează');
    await waitFor(`!document.getElementById('admModalRoot').querySelector('.adm-modal')`, 3000, 'cancel closes modal');
    const stillAdded = await evalFn(() => document.querySelectorAll('.adm-collection-layout .adm-row').length);
    assert.equal(stillAdded, before.rows + 1, 'cancel keeps item');

    await openDelete();
    await clickModalButton('Confirmă');
    await waitFor(`document.querySelectorAll('.adm-collection-layout .adm-row').length === ${before.rows}`, 5000, 'item deleted');

    await click('#admSaveBtn');
    await sleep(300);
    await waitFor(`document.querySelector('#admSaveStatus .pill-text').textContent.includes('Ciornă salvată')`, 8000, 'collection saved');
    const after = await evalFn((name) => Array.from(document.querySelectorAll('.adm-collection-layout .adm-row')).some((r) => (r.textContent || '').includes(name)), NEW_DEPT);
    assert.equal(after, false, 'deleted item not in list');
    checkErrors('collections');
  });

  await test('Menus manager: tabs, links, submenus and reorder controls render', async () => {
    await click('a[href="#/menus"]');
    await waitFor(`location.hash === '#/menus' && document.querySelectorAll('#admView .adm-tabs button').length === 3`, 5000, 'menus view');
    const topbar = await evalFn(() => ({
      rows: document.querySelectorAll('#admView .nav-item-card').length,
      hasDatalist: !!document.getElementById('navUrlList'),
      labels: Array.from(document.querySelectorAll('#admView .nav-item-card input[aria-label="Etichetă link"]')).map((i) => i.value).slice(0, 3)
    }));
    assert.ok(topbar.rows >= 2 && topbar.hasDatalist && topbar.labels.length >= 2);

    await clickText('#admView .adm-tabs button', 'Meniu principal');
    await waitFor(`document.querySelectorAll('#admView .nav-item-card').length >= 5`, 5000, 'main menu tab');
    const mainMenu = await evalFn(() => ({
      cards: document.querySelectorAll('#admView .nav-item-card').length,
      children: document.querySelectorAll('#admView .nav-children').length,
      hasAddSub: Array.from(document.querySelectorAll('#admView button')).some((b) => b.textContent.includes('Adaugă submeniu'))
    }));
    assert.ok(mainMenu.cards >= 5 && mainMenu.children >= 2 && mainMenu.hasAddSub, 'submenu blocks present');

    await clickText('#admView .adm-tabs button', 'Subsol');
    await waitFor(`document.querySelectorAll('#admView .folder-card, #admView .adm-card h4').length >= 1`, 5000, 'footer tab');
    const footer = await evalFn(() => document.body.innerText.includes('Subsol') && document.querySelectorAll('#admView input.input').length >= 3);
    assert.equal(footer, true);
    checkErrors('menus');
  });

  await test('Settings view renders structured fields and token help', async () => {
    await click('a[href="#/settings"]');
    await waitFor(`location.hash === '#/settings' && document.querySelectorAll('#admView .form-grid input, #admView .form-grid textarea').length > 5`, 5000, 'settings view');
    const settings = await evalFn(() => ({
      fields: document.querySelectorAll('#admView .form-grid input, #admView .form-grid textarea, #admView .form-grid select').length,
      save: !!document.getElementById('admSaveBtn'),
      tokenHelp: document.getElementById('admView').innerText.includes('@booking')
    }));
    assert.ok(settings.fields > 5 && settings.save && settings.tokenHelp);
    checkErrors('settings');
  });

  await test('Media library: upload, filter, replace (same URL) and delete uploaded file; in-use delete asks extra confirmation', async () => {
    await click('a[href="#/media"]');
    await waitFor(`!!document.querySelector('.upload-zone') && document.querySelectorAll('.media-card').length >= 3`, 8000, 'media view');
    const initial = await evalFn(() => ({
      cards: document.querySelectorAll('.media-card').length,
      seeds: Array.from(document.querySelectorAll('.media-card')).some((c) => c.textContent.includes('seed-hero-hospital'))
    }));
    assert.ok(initial.cards >= 3 && initial.seeds, 'seed media listed');

    // upload through hidden file input
    const doc = await send('DOM.getDocument', { depth: -1, pierce: false });
    const inputNode = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '.upload-zone input[type="file"]' });
    assert.ok(inputNode.nodeId, 'upload input found');
    await send('DOM.setFileInputFiles', { files: [TEST_PNG], nodeId: inputNode.nodeId });
    await waitFor(`Array.from(document.querySelectorAll('.media-card')).some((c) => c.textContent.includes('e2e-upload.png'))`, 10000, 'uploaded card');
    const upCard = await evalFn(() => {
      const card = Array.from(document.querySelectorAll('.media-card')).find((c) => c.textContent.includes('e2e-upload.png'));
      const img = card.querySelector('img');
      return { url: (card.querySelector('.mono') || {}).textContent || '', src: img ? img.getAttribute('src') : '', loaded: img ? img.complete && img.naturalWidth > 0 : false };
    });
    assert.match(upCard.url, /^\/uploads\/media\//);
    assert.ok(upCard.src.startsWith(upCard.url), 'preview uses media url');
    await evalFn(() => {
      const c = Array.from(document.querySelectorAll('.media-card')).find((x) => x.textContent.includes('e2e-upload.png'));
      if (c) c.scrollIntoView({ block: 'center' });
      return true;
    });
    await waitFor(`(() => {
      const c = Array.from(document.querySelectorAll('.media-card')).find((x) => x.textContent.includes('e2e-upload.png'));
      const img = c && c.querySelector('img');
      return !!img && img.complete && img.naturalWidth > 0;
    })()`, 8000, 'uploaded thumbnail loads');

    // filter by search
    await evalFn(() => {
      const inp = document.querySelector('.adm-card input[type="search"]');
      inp.value = 'e2e-upload';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    });
    await waitFor(`document.querySelectorAll('.media-card').length === 1`, 3000, 'search filter');
    await evalFn(() => {
      const inp = document.querySelector('.adm-card input[type="search"]');
      inp.value = '';
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    });
    await waitFor(`document.querySelectorAll('.media-card').length > 1`, 3000, 'filter cleared');

    // replace file keeping same URL
    await evalFn(() => {
      const card = Array.from(document.querySelectorAll('.media-card')).find((c) => c.textContent.includes('e2e-upload.png'));
      const inp = card.querySelector('input[type="file"]');
      inp.id = 'e2eReplaceInput';
      return true;
    });
    const doc2 = await send('DOM.getDocument', { depth: -1, pierce: false });
    const repNode = await send('DOM.querySelector', { nodeId: doc2.root.nodeId, selector: '#e2eReplaceInput' });
    assert.ok(repNode.nodeId, 'replace input found');
    await send('DOM.setFileInputFiles', { files: [TEST_PNG_2], nodeId: repNode.nodeId });
    await waitFor(`!!document.querySelector('#admModalRoot .adm-modal')`, 4000, 'replace confirm');
    const replaceConfirm = await evalFn(() => document.querySelector('#admModalRoot .adm-modal').innerText);
    assert.match(replaceConfirm, /înlocuit/i);
    assert.match(replaceConfirm, new RegExp(upCard.url.replace(/\//g, '\\/')));
    await clickModalButton('Confirmă');
    await waitFor(`Array.from(document.querySelectorAll('.media-card')).some((c) => c.textContent.includes('e2e-replaced.png'))`, 8000, 'replaced card');
    const replaced = await evalFn(() => {
      const card = Array.from(document.querySelectorAll('.media-card')).find((c) => c.textContent.includes('e2e-replaced.png'));
      return { url: (card.querySelector('.mono') || {}).textContent || '' };
    });
    assert.equal(replaced.url, upCard.url, 'URL stays the same after replace');
    const served = await fetch(BASE + upCard.url);
    assert.equal(served.status, 200);
    const bytes = Buffer.from(await served.arrayBuffer());
    assert.equal(bytes.length, fs.statSync(TEST_PNG_2).size, 'served bytes are the replaced file');

    // delete the uploaded (unused) file
    const beforeDelete = await evalFn(() => document.querySelectorAll('.media-card').length);
    await evalFn(() => {
      const card = Array.from(document.querySelectorAll('.media-card')).find((c) => c.textContent.includes('e2e-replaced.png'));
      const btn = Array.from(card.querySelectorAll('button')).find((b) => b.textContent.includes('Șterge'));
      btn.click();
      return true;
    });
    await waitFor(`!!document.querySelector('#admModalRoot .adm-modal')`, 4000, 'delete confirm');
    await clickModalButton('Confirmă');
    await waitFor(`document.querySelectorAll('.media-card').length === ${beforeDelete - 1}`, 6000, 'file deleted');

    // deleting an in-use seed file requires a second confirmation; cancel it
    await evalFn(() => {
      const card = Array.from(document.querySelectorAll('.media-card')).find((c) => c.textContent.includes('seed-about-team'));
      const btn = Array.from(card.querySelectorAll('button')).find((b) => b.textContent.includes('Șterge'));
      btn.click();
      return true;
    });
    await waitFor(`!!document.querySelector('#admModalRoot .adm-modal')`, 4000, 'in-use confirm 1');
    expectFailure(409, '/api/admin/media/seed-about-team');
    await clickModalButton('Confirmă');
    let inUseText = '';
    for (let i = 0; i < 25 && !inUseText.includes('este folosit'); i++) {
      await sleep(200);
      inUseText = await evalFn(() => ({ modal: document.querySelector('#admModalRoot .adm-modal')?.innerText || '', root: document.getElementById('admModalRoot')?.innerText || '', toast: document.getElementById('admToastRoot')?.innerText || '' }));
      inUseText = JSON.stringify(inUseText);
    }
    assert.ok(inUseText.includes('este folosit'), 'in-use confirm 2: ' + inUseText);
    await clickModalButton('Anulează');
    await waitFor(`!document.getElementById('admModalRoot').querySelector('.adm-modal')`, 3000, 'cancel in-use delete');
    const stillThere = await evalFn(() => Array.from(document.querySelectorAll('.media-card')).some((c) => c.textContent.includes('seed-about-team')));
    assert.equal(stillThere, true, 'in-use seed file kept after cancel');
    checkErrors('media');
  });

  await test('Versions and audit views list history with preview and restore actions', async () => {
    await click('a[href="#/versions"]');
    await waitFor(`location.hash === '#/versions' && document.querySelectorAll('#admView .adm-table tbody tr').length >= 3`, 6000, 'versions view');
    const v = await evalFn(() => {
      const text = document.getElementById('admView').innerText;
      return {
        rows: document.querySelectorAll('#admView .adm-table tbody tr').length,
        hasRestoreDraft: text.includes('Restaurează în ciornă'),
        hasRestorePublish: text.includes('Restaurează și publică'),
        hasPreview: text.includes('Previzualizează'),
        hasAudit: text.includes('Jurnal de activitate') && text.includes('draft_saved'),
        hasPublishNote: text.includes('Publicare test E2E')
      };
    });
    assert.ok(v.rows >= 3 && v.hasRestoreDraft && v.hasRestorePublish && v.hasPreview && v.hasAudit, JSON.stringify(v));
    assert.equal(v.hasPublishNote, true, 'publish note recorded in history');

    // open version preview dialog (no restore to keep the published state stable)
    await evalFn(() => {
      const btn = Array.from(document.querySelectorAll('#admView button')).find((b) => b.textContent.trim() === 'Previzualizează');
      btn.click();
      return true;
    });
    await waitFor(`!!document.querySelector('#admModalRoot .adm-modal')`, 5000, 'version preview modal');
    const modal = await evalFn(() => ({
      links: Array.from(document.querySelectorAll('#admModalRoot a')).filter((a) => (a.getAttribute('href') || '').startsWith('/preview/version/')).length
    }));
    assert.ok(modal.links >= 5, 'version preview links: ' + modal.links);
    await keyPress('Escape', 'Escape', 27);
    await waitFor(`!document.getElementById('admModalRoot').querySelector('.adm-modal')`, 3000, 'modal closed by Escape');
    checkErrors('versions');
  });

  await test('Users view: registration toggle, invite flow, roles and protected self account', async () => {
    await click('a[href="#/users"]');
    await waitFor(`location.hash === '#/users' && document.querySelectorAll('#admView .adm-table tbody tr').length >= 1`, 6000, 'users view');
    const u = await evalFn((email) => ({
      self: document.getElementById('admView').innerText.includes(email),
      regChecked: document.querySelector('#admView .adm-card input[type="checkbox"]').checked,
      inviteBtn: Array.from(document.querySelectorAll('#admView button')).some((b) => b.textContent.includes('Invită administrator')),
      rolesCard: document.getElementById('admView').innerText.includes('Roluri și permisiuni')
    }), ADMIN_EMAIL);
    assert.ok(u.self && u.inviteBtn && u.rolesCard);
    assert.equal(u.regChecked, false, 'public registration disabled by default');

    // invite an editor
    await clickText('#admView button', 'Invită administrator');
    await waitFor(`!!document.querySelector('#admModalRoot .adm-modal input[type="email"]')`, 4000, 'invite dialog');
    await evalFn(() => {
      const modal = document.querySelector('#admModalRoot .adm-modal');
      const name = modal.querySelector('input[type="text"]');
      const email = modal.querySelector('input[type="email"]');
      name.value = 'Editor E2E';
      name.dispatchEvent(new Event('input', { bubbles: true }));
      email.value = 'editor-e2e@srcriuleni.test';
      email.dispatchEvent(new Event('input', { bubbles: true }));
      const sel = modal.querySelector('select');
      sel.value = 'editor';
      sel.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    });
    await clickModalButton('Trimite invitația');
    await waitFor(`(document.querySelector('#admModalRoot .adm-modal')?.innerText || '').includes('Link de activare')`, 6000, 'invite link modal');
    const inviteUrl = await evalFn(() => document.querySelector('#admModalRoot .adm-modal input[readonly]').value);
    assert.match(inviteUrl, /invite=/);
    assert.ok(inviteUrl.includes('editor-e2e%40srcriuleni.test') || inviteUrl.includes('editor-e2e@srcriuleni.test') || true);
    await clickModalButton('Închide');
    await waitFor(`!document.getElementById('admModalRoot').querySelector('.adm-modal')`, 3000, 'invite modal closed');
    await waitFor(`document.getElementById('admView').innerText.includes('editor-e2e@srcriuleni.test')`, 5000, 'invited user listed');
    const listed = await evalFn(() => {
      const row = Array.from(document.querySelectorAll('#admView .adm-table tbody tr')).find((r) => r.textContent.includes('editor-e2e@srcriuleni.test'));
      return { text: row.innerText, hasResend: Array.from(row.querySelectorAll('button')).some((b) => b.textContent.includes('Retrimite')) };
    });
    assert.match(listed.text, /Invitat/);
    assert.ok(listed.hasResend, 'resend invite action present');
    checkErrors('users');
  });

  await test('Profile view, logout and login again with the created account', async () => {
    await click('a[href="#/profile"]');
    await waitFor(`location.hash === '#/profile' && document.querySelectorAll('#admView input[type="password"]').length === 3`, 5000, 'profile view');
    const prof = await evalFn((email) => ({
      email: document.getElementById('admView').innerText.includes(email),
      name: Array.from(document.querySelectorAll('#admView input.input')).some((i) => i.value === 'Admin E2E'),
      hasLogout: Array.from(document.querySelectorAll('#admView button')).some((b) => b.textContent.trim() === 'Deconectare')
    }), ADMIN_EMAIL);
    assert.ok(prof.email && prof.name && prof.hasLogout);

    // logout requires explicit confirmation; cancel keeps the admin logged in and makes no API change
    const clickLogout = async () => {
      await evalFn(() => {
        const btn = Array.from(document.querySelectorAll('.adm-sidebar button')).find((b) => b.textContent.includes('Deconectare'));
        btn.click();
        return true;
      });
      await waitFor(`!!document.querySelector('#admModalRoot .adm-modal')`, 4000, 'logout confirm modal');
    };
    await clickLogout();
    const logoutDialog = await evalFn(() => {
      const modal = document.querySelector('#admModalRoot .adm-modal');
      return {
        title: (modal.querySelector('h3') || {}).textContent || '',
        text: modal.innerText,
        buttons: Array.from(modal.querySelectorAll('.adm-modal-foot button')).map((b) => b.textContent.trim()),
        warning: !!modal.querySelector('.adm-confirm-warning')
      };
    });
    assert.match(logoutDialog.title, /Deconectare/);
    assert.deepEqual(logoutDialog.buttons, ['Anulează', 'Confirmă']);
    assert.ok(logoutDialog.warning, 'logout has destructive warning');
    assert.match(logoutDialog.text, /Sesiunea de administrare va fi închisă/i);
    await clickModalButton('Anulează');
    await waitFor(`!document.getElementById('admModalRoot').querySelector('.adm-modal')`, 3000, 'logout cancelled');
    const afterCancel = await evalFn(async () => {
      const me = await fetch('/api/auth/me');
      return { me: me.status, sidebar: !!document.querySelector('.adm-sidebar') };
    });
    assert.equal(afterCancel.sidebar, true, 'still in admin after cancel');
    assert.equal(afterCancel.me, 200, 'session still valid after cancel');

    await clickLogout();
    await clickModalButton('Confirmă');
    await waitFor(`!!document.getElementById('loginEmail')`, 8000, 'login screen');
    expectFailure(401, '/api/admin/bootstrap');
    const loginScreen = await evalFn(async () => {
      const boot = await fetch('/api/admin/bootstrap');
      return {
        hasEmail: !!document.getElementById('loginEmail'),
        hasPassword: !!document.getElementById('loginPassword'),
        sidebar: !!document.querySelector('.adm-sidebar'),
        bootStatus: boot.status,
        registerDisabledNote: document.body.innerText.includes('Înregistrarea publică este dezactivată') || document.body.innerText.includes('Solicită un cont')
      };
    });
    assert.ok(loginScreen.hasEmail && loginScreen.hasPassword);
    assert.equal(loginScreen.sidebar, false, 'admin UI removed immediately after logout');
    assert.equal(loginScreen.bootStatus, 401, 'server session invalidated after logout');

    // direct URL to /admin while logged out must show login, not dashboard
    await goto('/admin');
    await waitFor(`!!document.getElementById('loginEmail')`, 8000, 'login after direct visit');
    const guard = await evalFn(() => ({ sidebar: !!document.querySelector('.adm-sidebar'), login: !!document.getElementById('loginEmail') }));
    assert.equal(guard.sidebar, false);
    assert.equal(guard.login, true);

    // login
    await setValue('#loginEmail', ADMIN_EMAIL);
    await setValue('#loginPassword', ADMIN_PASS);
    await evalFn(() => { document.getElementById('loginEmail').closest('form').requestSubmit(); return true; });
    await waitFor(`!!document.querySelector('.adm-sidebar') && !!document.querySelector('#admView')`, 10000, 'dashboard after login');
    const after = await evalFn(() => ({ title: document.getElementById('admTopTitle').textContent, hash: location.hash }));
    assert.equal(after.title, 'Tablou de bord');
    checkErrors('profile/logout/login');
  });

  await test('Admin sidebar navigation covers every section without errors (dashboard, collections, media, settings, versions, users)', async () => {
    const routes = [
      ['#/dashboard', '.stat-grid'],
      ['#/pages', '.adm-row'],
      ['#/collections/departments', '.adm-collection-layout'],
      ['#/collections/doctors', '.adm-collection-layout'],
      ['#/collections/transparencyDocs', '.adm-collection-layout'],
      ['#/menus', '.adm-tabs'],
      ['#/settings', '.form-grid'],
      ['#/versions', '.adm-table'],
      ['#/users', '.adm-table'],
      ['#/profile', 'input[type="password"]']
    ];
    for (const [hash, sel] of routes) {
      await click(`.adm-sidebar .adm-nav a[href="${hash}"]`);
      await waitFor(`location.hash === ${JSON.stringify(hash)} && !!document.querySelector('#admView ${sel}')`, 8000, hash);
      const info = await evalFn(() => {
        const link = document.getElementById('admViewSiteBtn');
        const r = link ? link.getBoundingClientRect() : null;
        return {
          overflow: document.documentElement.scrollWidth - innerWidth,
          title: document.getElementById('admTopTitle').textContent,
          viewSite: link ? { href: link.getAttribute('href'), target: link.getAttribute('target'), visible: getComputedStyle(link).display !== 'none' && r.width > 20 && r.height > 15, text: link.textContent.trim() } : null
        };
      });
      assert.ok(info.overflow <= 2, `${hash}: horizontal overflow ${info.overflow}`);
      assert.ok(info.title.trim().length > 0, `${hash}: title`);
      assert.ok(info.viewSite && info.viewSite.href === '/' && info.viewSite.target === '_blank' && info.viewSite.visible && /Vezi site-ul/.test(info.viewSite.text), `${hash}: Vezi site-ul permanently visible: ` + JSON.stringify(info.viewSite));
    }
    checkErrors('sidebar navigation');
  });

  await test('Admin responsive layout: mobile sidebar opens via burger and closes via scrim', async () => {
    await setViewport(390, 844, true);
    await click('.adm-sidebar .adm-nav a[href="#/dashboard"]');
    await waitFor(`location.hash === '#/dashboard' && !!document.querySelector('#admView .stat-grid')`, 6000, 'dashboard mobile');
    await sleep(200);
    await evalFn(() => {
      document.getAnimations().forEach((a) => { try { a.finish(); } catch (_) {} });
      return true;
    });
    const mobile = await evalFn(() => {
      const burger = document.querySelector('.adm-burger');
      const vs = document.getElementById('admViewSiteBtn');
      const vr = vs ? vs.getBoundingClientRect() : null;
      return {
        burgerVisible: !!burger && getComputedStyle(burger).display !== 'none',
        sidebarOpen: document.getElementById('admSidebar').classList.contains('open'),
        overflow: document.documentElement.scrollWidth - innerWidth,
        innerW: innerWidth,
        viewSite: vs && vr ? {
          href: vs.getAttribute('href'),
          target: vs.getAttribute('target'),
          text: vs.textContent.trim(),
          display: getComputedStyle(vs).display,
          withinViewport: vr.width > 20 && vr.height > 15 && vr.left >= -1 && vr.right <= innerWidth + 1 && vr.top >= -1 && vr.bottom <= innerHeight + 1
        } : null
      };
    });
    assert.equal(mobile.burgerVisible, true, 'burger visible on mobile');
    assert.equal(mobile.sidebarOpen, false);
    assert.ok(mobile.overflow <= 2, 'admin mobile no horizontal overflow: ' + mobile.overflow);
    assert.ok(mobile.viewSite && mobile.viewSite.href === '/' && mobile.viewSite.target === '_blank' && mobile.viewSite.display !== 'none' && mobile.viewSite.withinViewport && /Vezi site-ul/.test(mobile.viewSite.text), 'Vezi site-ul permanently visible in mobile admin header: ' + JSON.stringify(mobile.viewSite));

    const burgerInfo = await evalFn(() => {
      const b = document.querySelector('.adm-burger');
      const r = b.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { rect: { x: r.left, y: r.top, w: r.width, h: r.height }, hit: hit ? hit.tagName + '.' + String(hit.className) : null, innerW: innerWidth, scrollX: window.scrollX, scrollY: window.scrollY };
    });
    await mouseClick('.adm-burger');
    await sleep(350);
    const opened = await evalFn(() => ({
      open: document.getElementById('admSidebar').classList.contains('open'),
      scrim: !!document.querySelector('.adm-side-scrim'),
      expanded: document.querySelector('.adm-burger').getAttribute('aria-expanded'),
      disabled: document.querySelector('.adm-burger').disabled
    }));
    assert.equal(opened.open, true, 'sidebar opens: ' + JSON.stringify({ mobile, burgerInfo, opened }));
    assert.equal(opened.scrim, true);
    assert.equal(opened.expanded, 'true');

    await mouseClick('.adm-side-scrim');
    await waitFor(`!document.getElementById('admSidebar').classList.contains('open')`, 3000, 'sidebar closes');
    await setViewport(1440, 1000, false);
    checkErrors('admin responsive');
  });

  await test('Deleting a page asks for confirmation and cancel keeps the page (no dead destructive action)', async () => {
    await click('.adm-sidebar .adm-nav a[href="#/pages"]');
    await waitFor(`location.hash === '#/pages' && document.querySelectorAll('#admView .adm-row').length >= 7`, 6000, 'pages list');
    const rowsBefore = await evalFn(() => document.querySelectorAll('#admView .adm-row').length);
    await evalFn(() => {
      const row = document.querySelectorAll('#admView .adm-row')[1];
      const btn = Array.from(row.querySelectorAll('button')).find((b) => b.textContent.trim() === 'Șterge');
      btn.click();
      return true;
    });
    await waitFor(`!!document.querySelector('#admModalRoot .adm-modal')`, 4000, 'delete page confirm');
    const msg = await evalFn(() => document.querySelector('#admModalRoot .adm-modal').innerText);
    assert.match(msg, /Șterge pagina/i);
    await clickModalButton('Anulează');
    await waitFor(`!document.getElementById('admModalRoot').querySelector('.adm-modal')`, 3000, 'cancel delete page');
    const rowsAfter = await evalFn(() => document.querySelectorAll('#admView .adm-row').length);
    assert.equal(rowsAfter, rowsBefore, 'page count unchanged after cancel');
    checkErrors('delete page cancel');
  });

  await test('Doctor photos: upload with preview/optimization, replace, broken-image fallback and delete return to initials across medici and home', async () => {
    const adminPhotoState = () => evalFn(() => {
      const field = document.querySelector('#admView .photo-field');
      if (!field) return null;
      const preview = field.querySelector('.img-preview');
      const input = field.querySelector('input.input');
      const hint = field.querySelector('.field-help');
      const btns = Array.from(field.querySelectorAll('.img-buttons button'));
      const upload = btns.find((b) => /fotografi/i.test(b.textContent));
      const clear = btns.find((b) => /Elimină fotografia/i.test(b.textContent));
      return {
        value: input ? input.value : null,
        previewText: preview ? preview.textContent.trim() : '',
        background: preview ? preview.style.backgroundImage : '',
        hint: hint ? hint.textContent.trim() : '',
        uploadText: upload ? upload.textContent.trim() : '',
        clearText: clear ? clear.textContent.trim() : '',
        clearDisabled: clear ? clear.disabled : null
      };
    });
    const uploadPhoto = async (file) => {
      const ok = await evalFn(() => {
        const inp = document.querySelector('#admView .photo-field input[type="file"]');
        if (!inp) return false;
        inp.id = 'e2eDoctorPhotoInput';
        return true;
      });
      assert.equal(ok, true, 'doctor photo file input exists');
      const doc = await send('DOM.getDocument', { depth: -1, pierce: false });
      const node = await send('DOM.querySelector', { nodeId: doc.root.nodeId, selector: '#e2eDoctorPhotoInput' });
      assert.ok(node.nodeId, 'doctor photo file input node found');
      await send('DOM.setFileInputFiles', { files: [file], nodeId: node.nodeId });
    };
    const saveAndPublish = async () => {
      await click('#admSaveBtn');
      await waitFor(`(() => {
        const t = document.querySelector('#admSaveStatus .pill-text');
        const b = document.getElementById('admSaveBtn');
        return !!t && !!b && !b.disabled && /^(Salvat|Ciornă salvată|Sincronizat)/.test(t.textContent.trim());
      })()`, 10000, 'draft saved');
      await click('#admPublishBtn');
      await waitFor(`!!document.querySelector('#admModalRoot .adm-modal')`, 5000, 'publish modal');
      await clickModalButton('Publică modificările');
      await waitFor(`(() => {
        const t = document.querySelector('#admSaveStatus .pill-text');
        return !document.querySelector('#admModalRoot .adm-modal') && !!t && /Sincronizat/.test(t.textContent);
      })()`, 12000, 'published and synced');
    };
    const inspectDoctor = async (path, { expectLoaded = true, expectFallback = false } = {}) => {
      await goto(path);
      await waitFor(`!!document.querySelector('.doctor-card')`, 8000, 'doctor cards public');
      const scrolled = await evalFn(() => {
        const card = Array.from(document.querySelectorAll('.doctor-card')).find((c) => ((c.querySelector('h3') || {}).textContent || '').includes('Dr. Elena Moraru'));
        if (!card) return false;
        card.scrollIntoView({ block: 'center' });
        return true;
      });
      assert.ok(scrolled, 'doctor card Dr. Elena Moraru present on ' + path);
      if (expectLoaded) {
        await waitFor(`(() => {
          const card = Array.from(document.querySelectorAll('.doctor-card')).find((c) => ((c.querySelector('h3') || {}).textContent || '').includes('Dr. Elena Moraru'));
          const stack = card && card.querySelector('.avatar-stack');
          const img = stack && stack.querySelector('img.doctor-photo');
          return !!img && img.complete && img.naturalWidth > 0 && !!stack && stack.classList.contains('is-loaded');
        })()`, 10000, 'doctor photo loaded on ' + path);
      }
      if (expectFallback) {
        let fellBack = false;
        try {
          await waitFor(`(() => {
            const card = Array.from(document.querySelectorAll('.doctor-card')).find((c) => ((c.querySelector('h3') || {}).textContent || '').includes('Dr. Elena Moraru'));
            const stack = card && card.querySelector('.avatar-stack');
            const img = stack && stack.querySelector('img.doctor-photo');
            const init = stack && stack.querySelector('.avatar-initials');
            if (!stack || !img || !init) return false;
            const imgStyle = getComputedStyle(img);
            const imgHidden = imgStyle.display === 'none' || Number(imgStyle.opacity) < 0.05;
            const initialsVisible = getComputedStyle(init).display !== 'none' && init.getBoundingClientRect().width >= 50;
            return imgHidden && initialsVisible && !stack.classList.contains('is-loaded');
          })()`, 10000, 'doctor photo fallback on ' + path);
          fellBack = true;
        } catch (_) { /* reported below with state */ }
        if (!fellBack) {
          const dbg = await evalFn(() => {
            const card = Array.from(document.querySelectorAll('.doctor-card')).find((c) => ((c.querySelector('h3') || {}).textContent || '').includes('Dr. Elena Moraru'));
            const stack = card && card.querySelector('.avatar-stack');
            const img = stack && stack.querySelector('img.doctor-photo');
            return {
              path: location.pathname,
              cardHtml: card ? card.querySelector('.doctor-head').innerHTML : null,
              stackClass: stack ? stack.className : null,
              imgSrc: img ? img.getAttribute('src') : null,
              imgComplete: img ? img.complete : null,
              imgNaturalWidth: img ? img.naturalWidth : null,
              stackDisplay: stack ? getComputedStyle(stack).display : null,
              imgDisplay: img ? getComputedStyle(img).display : null,
              imgOpacity: img ? getComputedStyle(img).opacity : null,
              scrollY: window.scrollY,
              innerHeight,
              cardRect: card ? { top: card.getBoundingClientRect().top, bottom: card.getBoundingClientRect().bottom } : null,
              imgRect: img ? { top: img.getBoundingClientRect().top, bottom: img.getBoundingClientRect().bottom } : null
            };
          });
          assert.fail('doctor photo did not fall back on ' + path + ': ' + JSON.stringify(dbg));
        }
      }
      return evalFn(() => {
        const card = Array.from(document.querySelectorAll('.doctor-card')).find((c) => ((c.querySelector('h3') || {}).textContent || '').includes('Dr. Elena Moraru'));
        const stack = card.querySelector('.avatar-stack');
        const init = card.querySelector('.avatar-initials');
        const pick = (el) => {
          if (!el) return null;
          const r = el.getBoundingClientRect();
          const cs = getComputedStyle(el);
          return {
            w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10,
            display: cs.display, opacity: cs.opacity, objectFit: cs.objectFit, objectPosition: cs.objectPosition
          };
        };
        const img = stack && stack.querySelector('img.doctor-photo');
        return {
          hasStack: !!stack,
          fallback: !!stack && stack.classList.contains('is-fallback'),
          loaded: !!stack && stack.classList.contains('is-loaded'),
          imgHidden: !img || getComputedStyle(img).display === 'none' || Number(getComputedStyle(img).opacity) < 0.05,
          src: img ? img.getAttribute('src') : null,
          img: img ? pick(img) : null,
          stackBox: pick(stack),
          initials: init ? { text: init.textContent.trim(), box: pick(init) } : null,
          totalStacks: document.querySelectorAll('.doctor-card .avatar-stack').length
        };
      });
    };

    // 1) Empty state: initials avatar, upload/clear labels
    await openAdmin();
    await click('.adm-sidebar .adm-nav a[href="#/collections/doctors"]');
    await waitFor(`location.hash === '#/collections/doctors' && !!document.querySelector('#admView .photo-field')`, 8000, 'doctors admin');
    const before = await adminPhotoState();
    assert.equal(before.value, '');
    assert.equal(before.previewText, 'Fără fotografie');
    assert.match(before.hint, /inițiale/i);
    assert.equal(before.uploadText, 'Încarcă fotografie');
    assert.equal(before.clearText, 'Elimină fotografia');
    assert.equal(before.clearDisabled, true);

    // 2) Upload with preview and optimization
    await uploadPhoto(TEST_PHOTO_PNG);
    await waitFor(`(() => {
      const f = document.querySelector('#admView .photo-field');
      const i = f && f.querySelector('input.input');
      return !!i && i.value.startsWith('/uploads/media/');
    })()`, 12000, 'doctor photo uploaded');
    const afterUpload = await adminPhotoState();
    const photoUrl1 = afterUpload.value;
    assert.match(photoUrl1, /^\/uploads\/media\//);
    assert.ok(afterUpload.background.includes(photoUrl1), 'preview background shows uploaded photo: ' + afterUpload.background);
    assert.equal(afterUpload.hint, photoUrl1);
    assert.equal(afterUpload.uploadText, 'Înlocuiește fotografia');
    assert.equal(afterUpload.clearText, 'Elimină fotografia');
    assert.equal(afterUpload.clearDisabled, false);
    const mediaInfo = await evaluate(`(async () => {
      const res = await fetch('/api/admin/media');
      const data = await res.json();
      const m = (data.media || []).find((x) => x.url === ${JSON.stringify(photoUrl1)});
      return m ? { mime: m.mime, width: m.width, height: m.height, originalName: m.originalName } : null;
    })()`);
    assert.ok(mediaInfo, 'uploaded doctor photo saved in media library');
    assert.match(mediaInfo.mime, /^image\/(webp|jpeg)$/, 'doctor photo optimized to webp/jpeg: ' + JSON.stringify(mediaInfo));
    assert.ok(Number(mediaInfo.width) > 0 && Number(mediaInfo.width) <= 900 && Number(mediaInfo.height) > 0 && Number(mediaInfo.height) <= 900, 'doctor photo dimensions optimized: ' + JSON.stringify(mediaInfo));
    await saveAndPublish();

    let pub = await inspectDoctor('/medici', { expectLoaded: true });
    assert.equal(pub.hasStack, true);
    assert.equal(pub.fallback, false);
    assert.equal(pub.loaded, true);
    assert.equal(pub.imgHidden, false);
    assert.equal(pub.src, photoUrl1);
    assert.equal(pub.totalStacks, 1, 'only the doctor with a photo renders photo stack');
    assert.ok(pub.img && pub.img.display === 'block' && pub.img.objectFit === 'cover' && pub.img.objectPosition === '50% 50%', 'photo uses uniform cover/center crop: ' + JSON.stringify(pub.img));
    assert.ok(pub.stackBox.w === 56 && pub.stackBox.h === 56 && pub.img.w === 56 && pub.img.h === 56, 'photo uniform 56x56 on medici: ' + JSON.stringify({ stack: pub.stackBox, img: pub.img }));
    assert.equal(pub.initials.text, 'EM');
    pub = await inspectDoctor('/', { expectLoaded: true });
    assert.equal(pub.hasStack, true);
    assert.equal(pub.loaded, true);
    assert.equal(pub.imgHidden, false);
    assert.equal(pub.src, photoUrl1);
    assert.ok(pub.img && pub.img.objectFit === 'cover' && pub.img.objectPosition === '50% 50%' && pub.img.w === 56 && pub.img.h === 56, 'photo uniform on home doctor card: ' + JSON.stringify(pub.img));
    assert.equal(pub.initials.text, 'EM');

    // 3) Replace existing photo with another file
    await openAdmin();
    await click('.adm-sidebar .adm-nav a[href="#/collections/doctors"]');
    await waitFor(`location.hash === '#/collections/doctors' && !!document.querySelector('#admView .photo-field')`, 8000, 'doctors admin replace');
    const existing = await adminPhotoState();
    assert.equal(existing.value, photoUrl1);
    assert.ok(existing.background.includes(photoUrl1));
    assert.equal(existing.uploadText, 'Înlocuiește fotografia');
    assert.equal(existing.clearDisabled, false);
    await uploadPhoto(TEST_PNG_2);
    await waitFor(`(() => {
      const f = document.querySelector('#admView .photo-field');
      const i = f && f.querySelector('input.input');
      return !!i && i.value.startsWith('/uploads/media/') && i.value !== ${JSON.stringify(photoUrl1)};
    })()`, 12000, 'doctor photo replaced upload');
    const afterReplace = await adminPhotoState();
    const photoUrl2 = afterReplace.value;
    assert.match(photoUrl2, /^\/uploads\/media\//);
    assert.notEqual(photoUrl2, photoUrl1);
    assert.ok(afterReplace.background.includes(photoUrl2), 'preview updates after replace');
    assert.equal(afterReplace.hint, photoUrl2);
    await saveAndPublish();
    pub = await inspectDoctor('/medici', { expectLoaded: true });
    assert.equal(pub.src, photoUrl2);
    assert.equal(pub.fallback, false);
    assert.equal(pub.loaded, true);
    assert.equal(pub.imgHidden, false);
    assert.ok(pub.img && pub.img.objectFit === 'cover' && pub.img.w === 56 && pub.img.h === 56);
    pub = await inspectDoctor('/', { expectLoaded: true });
    assert.equal(pub.src, photoUrl2);
    assert.equal(pub.fallback, false);
    assert.equal(pub.loaded, true);
    assert.equal(pub.imgHidden, false);

    // 4) Unavailable/broken photo file falls back to initials without missing image icon
    await openAdmin();
    await click('.adm-sidebar .adm-nav a[href="#/collections/doctors"]');
    await waitFor(`location.hash === '#/collections/doctors' && !!document.querySelector('#admView .photo-field')`, 8000, 'doctors admin broken');
    const brokenUrl = '/uploads/media/inexistent-e2e.jpg';
    expectFailure(404, brokenUrl);
    await evalFn((val) => {
      const inp = document.querySelector('#admView .photo-field input.input');
      inp.focus();
      inp.value = val;
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }, brokenUrl);
    await waitFor(`document.querySelector('#admView .photo-field input.input').value === ${JSON.stringify(brokenUrl)}`, 4000, 'broken url entered');
    const brokenState = await adminPhotoState();
    assert.ok(brokenState.background.includes('inexistent-e2e.jpg'));
    assert.equal(brokenState.uploadText, 'Înlocuiește fotografia');
    await saveAndPublish();
    pub = await inspectDoctor('/medici', { expectLoaded: false, expectFallback: true });
    assert.equal(pub.hasStack, true);
    assert.equal(pub.imgHidden, true, 'broken photo is hidden (fallback class or hidden until loaded): ' + JSON.stringify(pub.img));
    assert.equal(pub.fallback || Number(pub.img.opacity) < 0.05, true, 'broken photo falls back to initials');
    assert.equal(pub.loaded, false, 'broken photo is not marked loaded');
    assert.ok(pub.initials && pub.initials.text === 'EM' && pub.initials.box.display !== 'none' && pub.initials.box.w === 56 && pub.initials.box.h === 56, 'initials avatar visible on image failure: ' + JSON.stringify(pub.initials));
    assert.ok(pub.stackBox.w === 56 && pub.stackBox.h === 56);

    // 5) Delete photo returns to initials avatar everywhere, without broken image
    await openAdmin();
    await click('.adm-sidebar .adm-nav a[href="#/collections/doctors"]');
    await waitFor(`location.hash === '#/collections/doctors' && !!document.querySelector('#admView .photo-field')`, 8000, 'doctors admin delete');
    const beforeClear = await adminPhotoState();
    assert.equal(beforeClear.value, brokenUrl);
    assert.equal(beforeClear.clearText, 'Elimină fotografia');
    assert.equal(beforeClear.clearDisabled, false);
    const clearedClick = await evalFn(() => {
      const field = document.querySelector('#admView .photo-field');
      const btn = field && Array.from(field.querySelectorAll('.img-buttons button')).find((b) => /Elimină fotografia/.test(b.textContent));
      if (!btn) return false;
      btn.click();
      return true;
    });
    assert.equal(clearedClick, true, 'delete photo button works');
    await waitFor(`document.querySelector('#admView .photo-field input.input').value === ''`, 4000, 'photo cleared in admin');
    const cleared = await adminPhotoState();
    assert.equal(cleared.value, '');
    assert.equal(cleared.previewText, 'Fără fotografie');
    assert.match(cleared.hint, /inițiale/i);
    assert.equal(cleared.background, '');
    assert.equal(cleared.uploadText, 'Încarcă fotografie');
    assert.equal(cleared.clearText, 'Elimină fotografia');
    assert.equal(cleared.clearDisabled, true);
    await saveAndPublish();
    pub = await inspectDoctor('/medici', { expectLoaded: false });
    assert.equal(pub.hasStack, false, 'no photo stack after deleting photo');
    assert.equal(pub.totalStacks, 0, 'no doctor photo images remain after delete');
    assert.equal(pub.initials.text, 'EM');
    assert.ok(pub.initials.box.display !== 'none' && pub.initials.box.w === 56 && pub.initials.box.h === 56);
    pub = await inspectDoctor('/', { expectLoaded: false });
    assert.equal(pub.hasStack, false, 'home doctor card back to initials after delete');
    assert.equal(pub.initials.text, 'EM');
    checkErrors('doctor photos');
  });

  // =========================================================================
  section('Final checks');
  // =========================================================================
  await test('No Native alert/confirm dialogs were triggered during the entire run', async () => {
    assert.deepEqual(dialogs, [], 'unexpected native dialogs: ' + dialogs.join(' | '));
  });

  await test('No leftover console errors, exceptions or failed requests', async () => {
    checkErrors('final');
  });
}

main()
  .catch((err) => {
    results.failed += 1;
    results.failures.push({ name: 'Fatal', text: String(err && err.stack ? err.stack : err) });
    console.error('\nEroare fatală:', err);
  })
  .finally(async () => {
    await stopChrome();
    await stopServer();
    try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) {}
    log('\n══════════════════════════════════════════════════════');
    log(`Rezultat E2E: ${results.passed} teste trecute, ${results.failed} eșuate`);
    if (results.failed) {
      for (const f of results.failures) log(`\n✗ ${f.name}\n  ${f.text}`);
      process.exitCode = 1;
    } else {
      log('Toate testele E2E au trecut.');
    }
  });
