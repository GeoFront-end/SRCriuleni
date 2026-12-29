'use strict';

const crypto = require('node:crypto');
const { HttpError, nowIso, randomToken, sha256, addMinutes, addHours } = require('./util');

const ROLES = ['superadmin', 'admin', 'editor'];
const ROLE_LABELS = { superadmin: 'Super-administrator', admin: 'Administrator', editor: 'Redactor' };
const SESSION_COOKIE = 'src_session';
const SESSION_TTL_HOURS = Number(process.env.SESSION_TTL_HOURS) || 24;

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;

function validatePassword(password) {
  const pwd = String(password ?? '');
  if (pwd.length < 10) return 'Parola trebuie să conțină cel puțin 10 caractere.';
  if (pwd.length > 200) return 'Parola este prea lungă.';
  if (!/[A-Za-zĂÂÎȘȚăâîșț]/.test(pwd) || !/[0-9]/.test(pwd)) return 'Parola trebuie să conțină cel puțin o literă și o cifră.';
  if (/^(.)\1+$/.test(pwd)) return 'Parola este prea simplă.';
  return null;
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(String(password), salt, KEY_LEN, { N: SCRYPT_N, r: SCRYPT_R, p: SCRYPT_P, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

function verifyPassword(password, stored) {
  try {
    const parts = String(stored || '').split('$');
    if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
    const [, n, r, p, saltB64, hashB64] = parts;
    const salt = Buffer.from(saltB64, 'base64');
    const expected = Buffer.from(hashB64, 'base64');
    const actual = crypto.scryptSync(String(password), salt, expected.length, { N: Number(n), r: Number(r), p: Number(p), maxmem: 64 * 1024 * 1024 });
    return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
  } catch (_) {
    return false;
  }
}

// Dummy hash used to equalize timing for unknown accounts.
const DUMMY_HASH = hashPassword('dummy-password-for-timing-1');

function createAuth(db) {
  const raw = db.raw;

  function publicUser(row) {
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      role: row.role,
      roleLabel: ROLE_LABELS[row.role] || row.role,
      status: row.status,
      emailVerified: !!row.email_verified,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      lastLoginAt: row.last_login_at,
      canPublish: row.role === 'admin' || row.role === 'superadmin',
      isSuperadmin: row.role === 'superadmin'
    };
  }

  function countUsers() {
    return raw.prepare('SELECT COUNT(*) AS c FROM users').get().c;
  }
  function findUserById(id) {
    return raw.prepare('SELECT * FROM users WHERE id = ?').get(Number(id)) || null;
  }
  function findUserByEmail(email) {
    return raw.prepare('SELECT * FROM users WHERE email = ?').get(String(email || '').trim().toLowerCase()) || null;
  }
  function listUsers() {
    return raw.prepare('SELECT * FROM users ORDER BY created_at ASC').all().map(publicUser);
  }
  function createUser({ email, name = '', role = 'editor', status = 'active', password = '', emailVerified = false, approvedBy = null }) {
    const now = nowIso();
    const info = raw.prepare(
      'INSERT INTO users (email, name, role, status, password_hash, email_verified, created_at, updated_at, approved_by, approved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(
      String(email).trim().toLowerCase(), name, role, status,
      password ? hashPassword(password) : '', emailVerified ? 1 : 0, now, now,
      approvedBy, status === 'active' && approvedBy ? now : null
    );
    return findUserById(Number(info.lastInsertRowid));
  }
  function updateUser(id, fields) {
    const current = findUserById(id);
    if (!current) throw new HttpError(404, 'Utilizatorul nu a fost găsit.', 'not_found');
    const next = { ...current, ...fields };
    raw.prepare('UPDATE users SET name = ?, role = ?, status = ?, password_hash = ?, email_verified = ?, updated_at = ?, approved_by = ?, approved_at = ? WHERE id = ?')
      .run(next.name, next.role, next.status, next.password_hash, next.email_verified ? 1 : 0, nowIso(), next.approved_by ?? null, next.approved_at ?? null, id);
    return findUserById(id);
  }
  function deleteUser(id) {
    const info = raw.prepare('DELETE FROM users WHERE id = ?').run(Number(id));
    return info.changes > 0;
  }

  // ---------- sessions ----------
  function createSession(userId, { ip = '', userAgent = '' } = {}) {
    const token = randomToken(32);
    const now = new Date();
    const expires = addHours(now, SESSION_TTL_HOURS);
    raw.prepare('INSERT INTO sessions (token_hash, user_id, created_at, expires_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?)')
      .run(sha256(token), userId, now.toISOString(), expires.toISOString(), ip, String(userAgent).slice(0, 300));
    raw.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now.toISOString());
    return { token, expiresAt: expires.toISOString(), maxAge: SESSION_TTL_HOURS * 3600 };
  }
  function getSessionUser(token) {
    if (!token) return null;
    const hash = sha256(token);
    const row = raw.prepare(
      `SELECT u.*, s.expires_at AS session_expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ?`
    ).get(hash);
    if (!row) return null;
    if (row.session_expires_at < nowIso()) {
      raw.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hash);
      return null;
    }
    if (row.status !== 'active') return null;
    return row;
  }
  function destroySession(token) {
    if (!token) return;
    raw.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
  }
  function destroyUserSessions(userId, exceptToken = '') {
    if (exceptToken) {
      raw.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(userId, sha256(exceptToken));
    } else {
      raw.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
    }
  }

  // ---------- one-time tokens ----------
  function createToken({ userId = null, type, email, name = '', role = 'editor', ttlMs, payload = null }) {
    const token = randomToken(32);
    const now = new Date();
    const expires = new Date(now.getTime() + ttlMs);
    if (userId) {
      raw.prepare('DELETE FROM tokens WHERE user_id = ? AND type = ? AND used_at IS NULL').run(userId, type);
    } else {
      raw.prepare('DELETE FROM tokens WHERE email = ? AND type = ? AND used_at IS NULL').run(email, type);
    }
    raw.prepare('INSERT INTO tokens (token_hash, user_id, type, email, name, role, payload, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(sha256(token), userId, type, String(email).trim().toLowerCase(), name, role, payload ? JSON.stringify(payload) : null, now.toISOString(), expires.toISOString());
    return { token, expiresAt: expires.toISOString() };
  }
  function peekToken(rawToken, type) {
    const row = raw.prepare('SELECT * FROM tokens WHERE token_hash = ? AND type = ?').get(sha256(String(rawToken || '')), type);
    if (!row) return null;
    return row;
  }
  function consumeToken(rawToken, type) {
    const row = peekToken(rawToken, type);
    if (!row) throw new HttpError(400, 'Linkul este invalid sau a fost deja utilizat.', 'invalid_token');
    if (row.used_at) throw new HttpError(400, 'Linkul a fost deja utilizat.', 'token_used');
    if (row.expires_at < nowIso()) throw new HttpError(400, 'Linkul a expirat. Solicitați un link nou.', 'token_expired');
    raw.prepare('UPDATE tokens SET used_at = ? WHERE token_hash = ?').run(nowIso(), row.token_hash);
    return row;
  }

  function hasActiveSuperadmin() {
    return !!raw.prepare("SELECT 1 FROM users WHERE role = 'superadmin' AND status = 'active' LIMIT 1").get();
  }

  function isSetupRequired() {
    return countUsers() === 0;
  }

  return {
    publicUser,
    countUsers,
    findUserById,
    findUserByEmail,
    listUsers,
    createUser,
    updateUser,
    deleteUser,
    createSession,
    getSessionUser,
    destroySession,
    destroyUserSessions,
    createToken,
    peekToken,
    consumeToken,
    hasActiveSuperadmin,
    isSetupRequired
  };
}

function createRateLimiter({ max = 8, windowMs = 15 * 60 * 1000, blockMs = 15 * 60 * 1000 } = {}) {
  const buckets = new Map();
  function check(key) {
    const now = Date.now();
    const entry = buckets.get(key);
    if (!entry) return { allowed: true };
    if (entry.blockedUntil && entry.blockedUntil > now) {
      return { allowed: false, retryAfter: Math.ceil((entry.blockedUntil - now) / 1000) };
    }
    if (now - entry.firstAt > windowMs) {
      buckets.delete(key);
      return { allowed: true };
    }
    if (entry.count >= max) {
      entry.blockedUntil = now + blockMs;
      return { allowed: false, retryAfter: Math.ceil(blockMs / 1000) };
    }
    return { allowed: true };
  }
  function fail(key) {
    const now = Date.now();
    const entry = buckets.get(key) || { count: 0, firstAt: now, blockedUntil: 0 };
    if (now - entry.firstAt > windowMs) {
      entry.count = 0;
      entry.firstAt = now;
    }
    entry.count += 1;
    buckets.set(key, entry);
  }
  function reset(key) {
    buckets.delete(key);
  }
  function size() {
    return buckets.size;
  }
  return { check, fail, reset, size };
}

module.exports = {
  ROLES,
  ROLE_LABELS,
  SESSION_COOKIE,
  SESSION_TTL_HOURS,
  validatePassword,
  hashPassword,
  verifyPassword,
  DUMMY_HASH,
  createAuth,
  createRateLimiter
};
