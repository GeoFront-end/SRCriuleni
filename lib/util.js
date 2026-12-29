'use strict';

const crypto = require('node:crypto');

class HttpError extends Error {
  constructor(status, message, code, extra) {
    super(message);
    this.status = status;
    this.code = code || 'error';
    this.extra = extra || null;
  }
}

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeAttr(value) {
  return escapeHtml(value).replace(/`/g, '&#96;');
}

function escapeJsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function deepClone(obj) {
  return obj === undefined ? undefined : JSON.parse(JSON.stringify(obj));
}

function nowIso() {
  return new Date().toISOString();
}

function addMinutes(date, minutes) {
  return new Date(date.getTime() + minutes * 60 * 1000);
}

function addHours(date, hours) {
  return addMinutes(date, hours * 60);
}

function slugify(value, fallback = 'pagina') {
  const slug = String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-+|-+$)/g, '')
    .slice(0, 80);
  return slug || fallback;
}

function isValidEmail(email) {
  const value = String(email ?? '').trim();
  if (value.length < 5 || value.length > 254) return false;
  if (/\s/.test(value)) return false;
  return /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/.test(value);
}

function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

/**
 * Validates a user supplied URL. Returns '' when the URL is not acceptable,
 * so callers can render an empty/disabled attribute instead of an unsafe one.
 */
function safeUrl(value, { allowRelative = true, allowHash = true } = {}) {
  const url = String(value ?? '').trim();
  if (!url) return '';
  if (/[\u0000-\u001f\s]/.test(url)) return '';
  if (url.startsWith('#')) return allowHash ? url : '';
  if (url.startsWith('//')) return '';
  if (/^(https?:|mailto:|tel:)/i.test(url)) return url;
  if (allowRelative && url.startsWith('/')) return url;
  if (allowRelative && /^[A-Za-z0-9._~\-/]+(\?[^#]*)?(#[^#]*)?$/.test(url) && !url.includes(':')) {
    return url.startsWith('/') ? url : `/${url.replace(/^\.?\//, '')}`;
  }
  return '';
}

function phoneToTel(phone) {
  const digits = String(phone ?? '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('373')) return `+${digits}`;
  if (digits.startsWith('0')) return `+373${digits.slice(1)}`;
  return `+${digits}`;
}

function formatBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2).replace(/\.00$/, '')} MB`;
}

function parseCookies(header) {
  const out = {};
  if (!header) return out;
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(part.slice(idx + 1).trim());
    } catch (_) {
      out[key] = part.slice(idx + 1).trim();
    }
  }
  return out;
}

function setCookie(res, name, value, options = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${options.path || '/'}`);
  if (options.maxAge !== undefined) parts.push(`Max-Age=${Math.floor(options.maxAge)}`);
  if (options.httpOnly !== false) parts.push('HttpOnly');
  if (options.sameSite) parts.push(`SameSite=${options.sameSite}`);
  if (options.secure) parts.push('Secure');
  const existing = res.getHeader('Set-Cookie');
  const cookie = parts.join('; ');
  if (existing) res.setHeader('Set-Cookie', Array.isArray(existing) ? [...existing, cookie] : [existing, cookie]);
  else res.setHeader('Set-Cookie', cookie);
}

function sendJson(res, status, payload, headers = {}) {
  const body = JSON.stringify(payload ?? {});
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    ...headers
  });
  res.end(body);
}

function sendHtml(res, status, html, headers = {}) {
  const body = String(html ?? '');
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...headers
  });
  res.end(body);
}

function sendText(res, status, text, headers = {}) {
  const body = String(text ?? '');
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    ...headers
  });
  res.end(body);
}

function redirect(res, location, status = 302) {
  res.writeHead(status, { Location: location, 'Cache-Control': 'no-store' });
  res.end();
}

function readBody(req, limit = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let failed = false;
    req.on('data', (chunk) => {
      if (failed) return;
      size += chunk.length;
      if (size > limit) {
        failed = true;
        reject(new HttpError(413, 'Fișierul sau cererea depășește dimensiunea permisă.', 'too_large'));
        req.pause();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!failed) resolve(Buffer.concat(chunks));
    });
    req.on('error', (err) => {
      if (!failed) reject(err);
    });
  });
}

async function readJson(req, limit = 2 * 1024 * 1024) {
  const buf = await readBody(req, limit);
  if (!buf.length) return {};
  try {
    const parsed = JSON.parse(buf.toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('not object');
    }
    return parsed;
  } catch (_) {
    throw new HttpError(400, 'Datele trimise nu sunt în format JSON valid.', 'invalid_json');
  }
}

function clientIp(req) {
  // X-Forwarded-For is only honoured behind a trusted reverse proxy, otherwise
  // clients could spoof it to bypass login rate limiting.
  if (process.env.TRUST_PROXY === '1') {
    const forwarded = req.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && forwarded.length) {
      const first = forwarded.split(',')[0].trim();
      if (first) return first;
    }
  }
  return req.socket?.remoteAddress || 'unknown';
}

function cleanText(value, max = 5000) {
  return String(value ?? '').replace(/\r\n/g, '\n').replace(/\u0000/g, '').trim().slice(0, max);
}

function normalizeHexColor(value, fallback = '#01338C') {
  const v = String(value ?? '').trim();
  return /^#[0-9a-fA-F]{3,8}$/.test(v) ? v : fallback;
}

module.exports = {
  HttpError,
  escapeHtml,
  escapeAttr,
  escapeJsonForScript,
  deepClone,
  nowIso,
  addMinutes,
  addHours,
  slugify,
  isValidEmail,
  randomToken,
  sha256,
  safeUrl,
  phoneToTel,
  formatBytes,
  parseCookies,
  setCookie,
  sendJson,
  sendHtml,
  sendText,
  redirect,
  readBody,
  readJson,
  clientIp,
  cleanText,
  normalizeHexColor
};
