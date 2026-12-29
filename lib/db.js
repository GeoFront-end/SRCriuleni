'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { HttpError, nowIso, deepClone } = require('./util');
const { buildSeedContent, SEED_MEDIA } = require('./seed-content');
const { migrateContent } = require('./content-migration');

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'editor',
  status TEXT NOT NULL DEFAULT 'active',
  password_hash TEXT NOT NULL DEFAULT '',
  email_verified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  last_login_at TEXT,
  approved_by INTEGER,
  approved_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ip TEXT,
  user_agent TEXT
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS tokens (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  email TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  role TEXT NOT NULL DEFAULT 'editor',
  payload TEXT,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_tokens_user ON tokens(user_id);

CREATE TABLE IF NOT EXISTS content (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  draft_json TEXT NOT NULL,
  published_json TEXT NOT NULL,
  draft_rev INTEGER NOT NULL DEFAULT 1,
  published_rev INTEGER NOT NULL DEFAULT 1,
  draft_updated_at TEXT NOT NULL,
  draft_updated_by TEXT,
  published_at TEXT NOT NULL,
  published_by TEXT
);

CREATE TABLE IF NOT EXISTS versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  rev INTEGER NOT NULL,
  kind TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  note TEXT NOT NULL DEFAULT '',
  snapshot_json TEXT NOT NULL,
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL DEFAULT '',
  created_by_email TEXT NOT NULL DEFAULT ''
);
CREATE INDEX IF NOT EXISTS idx_versions_kind ON versions(kind);

CREATE TABLE IF NOT EXISTS media (
  id TEXT PRIMARY KEY,
  filename TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  uploaded_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  user_email TEXT NOT NULL DEFAULT '',
  action TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_log(created_at);
`;

function openDb({ dataDir, uploadDir, rootDir }) {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(uploadDir, { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'outbox'), { recursive: true });

  const dbPath = path.join(dataDir, 'srcriuleni.db');
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec(SCHEMA);

  const tx = (fn) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (err) {
      try { db.exec('ROLLBACK'); } catch (_) {}
      throw err;
    }
  };

  function getMeta(key) {
    const row = db.prepare('SELECT value FROM meta WHERE key = ?').get(key);
    return row ? row.value : null;
  }
  function setMeta(key, value) {
    db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, String(value));
  }

  function audit(user, action, details = '') {
    db.prepare('INSERT INTO audit_log (user_id, user_email, action, details, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(user?.id ?? null, user?.email ?? 'system', action, String(details).slice(0, 2000), nowIso());
  }

  function pruneDraftVersions() {
    const rows = db.prepare("SELECT id FROM versions WHERE kind = 'draft' ORDER BY id DESC").all();
    const excess = rows.slice(40);
    for (const row of excess) db.prepare('DELETE FROM versions WHERE id = ?').run(row.id);
  }

  function addVersion(kind, snapshot, user, { label = '', note = '', rev = 0 } = {}) {
    const info = db.prepare(
      'INSERT INTO versions (rev, kind, label, note, snapshot_json, created_at, created_by, created_by_email) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run(rev, kind, String(label).slice(0, 200), String(note).slice(0, 500), JSON.stringify(snapshot), nowIso(), user?.name || user?.email || 'system', user?.email || '');
    if (kind === 'draft') pruneDraftVersions();
    return Number(info.lastInsertRowid);
  }

  function initContent() {
    const existing = db.prepare('SELECT id FROM content WHERE id = 1').get();
    if (existing) return;
    const seed = migrateContent(buildSeedContent());
    const json = JSON.stringify(seed);
    const now = nowIso();
    tx(() => {
      db.prepare(
        'INSERT INTO content (id, draft_json, published_json, draft_rev, published_rev, draft_updated_at, draft_updated_by, published_at, published_by) VALUES (1, ?, ?, 1, 1, ?, ?, ?, ?)'
      ).run(json, json, now, 'system', now, 'system');
      addVersion('publish', seed, { name: 'Sistem', email: 'system' }, { rev: 1, label: 'Versiunea inițială publicată', note: 'Conținut inițial importat din site-ul existent.' });
    });
  }

  function initSeedMedia() {
    const now = nowIso();
    for (const item of SEED_MEDIA) {
      const src = path.join(rootDir, item.file);
      const dest = path.join(uploadDir, `seed-${item.id}.jpg`);
      let size = 0;
      if (fs.existsSync(src)) {
        if (!fs.existsSync(dest)) fs.copyFileSync(src, dest);
        size = fs.statSync(dest).size;
      }
      const existing = db.prepare('SELECT id FROM media WHERE id = ?').get(item.id);
      if (!existing) {
        db.prepare(
          'INSERT INTO media (id, filename, original_name, mime, size, width, height, uploaded_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        ).run(item.id, `seed-${item.id}.jpg`, item.originalName, item.mime, size, null, null, 'system', now, now);
      }
    }
  }

  function migrateStoredContent() {
    const marker = 'content_migration_v4';
    if (getMeta(marker) === '1') return;
    tx(() => {
      const row = db.prepare('SELECT draft_json, published_json FROM content WHERE id = 1').get();
      if (row) {
        try {
          const draft = migrateContent(JSON.parse(row.draft_json));
          const published = migrateContent(JSON.parse(row.published_json));
          db.prepare('UPDATE content SET draft_json = ?, published_json = ? WHERE id = 1')
            .run(JSON.stringify(draft), JSON.stringify(published));
        } catch (err) {
          console.error('[db] Migrarea conținutului curent a eșuat:', err.message);
        }
      }
      const versions = db.prepare('SELECT id, snapshot_json FROM versions').all();
      for (const v of versions) {
        try {
          const migrated = migrateContent(JSON.parse(v.snapshot_json));
          db.prepare('UPDATE versions SET snapshot_json = ? WHERE id = ?').run(JSON.stringify(migrated), v.id);
        } catch (_) {}
      }
      db.prepare("UPDATE audit_log SET details = replace(details, '24/7', '24/24') WHERE details LIKE '%24/7%'").run();
      setMeta(marker, '1');
    });
  }

  initContent();
  initSeedMedia();
  migrateStoredContent();

  function getContentRow() {
    const row = db.prepare('SELECT * FROM content WHERE id = 1').get();
    return {
      draft: JSON.parse(row.draft_json),
      published: JSON.parse(row.published_json),
      draftRev: row.draft_rev,
      publishedRev: row.published_rev,
      draftUpdatedAt: row.draft_updated_at,
      draftUpdatedBy: row.draft_updated_by,
      publishedAt: row.published_at,
      publishedBy: row.published_by
    };
  }

  function getDraft() {
    return JSON.parse(db.prepare('SELECT draft_json FROM content WHERE id = 1').get().draft_json);
  }

  function getPublished() {
    return JSON.parse(db.prepare('SELECT published_json FROM content WHERE id = 1').get().published_json);
  }

  function saveDraft(data, user, { baseRev = null, createVersion = false, versionLabel = '', versionNote = '' } = {}) {
    return tx(() => {
      const row = db.prepare('SELECT draft_rev, draft_json FROM content WHERE id = 1').get();
      if (baseRev !== null && baseRev !== undefined && Number(baseRev) !== row.draft_rev) {
        throw new HttpError(409, 'Ciorna a fost modificată între timp într-o altă sesiune. Reîncărcați datele înainte de a salva.', 'revision_conflict', { currentRev: row.draft_rev });
      }
      const newRev = row.draft_rev + 1;
      const now = nowIso();
      db.prepare('UPDATE content SET draft_json = ?, draft_rev = ?, draft_updated_at = ?, draft_updated_by = ? WHERE id = 1')
        .run(JSON.stringify(data), newRev, now, user?.email || null);
      if (createVersion) {
        addVersion('draft', data, user, { rev: newRev, label: versionLabel || `Ciornă salvată (rev. ${newRev})`, note: versionNote });
      }
      return { draftRev: newRev, draftUpdatedAt: now };
    });
  }

  function publishDraft(user, { baseRev = null, note = '' } = {}) {
    return tx(() => {
      const row = db.prepare('SELECT draft_json, draft_rev, published_rev FROM content WHERE id = 1').get();
      if (baseRev !== null && baseRev !== undefined && Number(baseRev) !== row.draft_rev) {
        throw new HttpError(409, 'Ciorna a fost modificată între timp. Reîncărcați datele și încercați din nou.', 'revision_conflict', { currentRev: row.draft_rev });
      }
      const snapshot = JSON.parse(row.draft_json);
      const newPublishedRev = row.draft_rev;
      const now = nowIso();
      db.prepare('UPDATE content SET published_json = ?, published_rev = ?, published_at = ?, published_by = ? WHERE id = 1')
        .run(row.draft_json, newPublishedRev, now, user?.email || null);
      const versionId = addVersion('publish', snapshot, user, {
        rev: newPublishedRev,
        label: note ? `Publicare: ${note}` : `Publicare rev. ${newPublishedRev}`,
        note
      });
      return { publishedRev: newPublishedRev, publishedAt: now, versionId };
    });
  }

  function listVersions(limit = 100) {
    return db.prepare('SELECT id, rev, kind, label, note, created_at, created_by, created_by_email FROM versions ORDER BY id DESC LIMIT ?').all(limit)
      .map((v) => ({
        id: v.id, rev: v.rev, kind: v.kind, label: v.label, note: v.note,
        createdAt: v.created_at, createdBy: v.created_by, createdByEmail: v.created_by_email
      }));
  }

  function getVersion(id) {
    const v = db.prepare('SELECT * FROM versions WHERE id = ?').get(Number(id));
    if (!v) return null;
    return {
      id: v.id, rev: v.rev, kind: v.kind, label: v.label, note: v.note,
      createdAt: v.created_at, createdBy: v.created_by, createdByEmail: v.created_by_email,
      snapshot: JSON.parse(v.snapshot_json)
    };
  }

  function restoreVersion(id, mode, user) {
    const version = getVersion(id);
    if (!version) throw new HttpError(404, 'Versiunea nu a fost găsită.', 'not_found');
    return tx(() => {
      const row = db.prepare('SELECT draft_rev FROM content WHERE id = 1').get();
      const now = nowIso();
      const snapshot = deepClone(version.snapshot);
      if (mode === 'publish') {
        addVersion('restore', snapshot, user, { rev: row.draft_rev, label: `Restaurare publicată din versiunea #${version.id}`, note: version.label });
        db.prepare('UPDATE content SET draft_json = ?, published_json = ?, draft_rev = ?, published_rev = ?, draft_updated_at = ?, draft_updated_by = ?, published_at = ?, published_by = ? WHERE id = 1')
          .run(JSON.stringify(snapshot), JSON.stringify(snapshot), row.draft_rev, row.draft_rev, now, user?.email || null, now, user?.email || null);
        return { mode: 'publish', rev: row.draft_rev };
      }
      const newRev = row.draft_rev + 1;
      db.prepare('UPDATE content SET draft_json = ?, draft_rev = ?, draft_updated_at = ?, draft_updated_by = ? WHERE id = 1')
        .run(JSON.stringify(snapshot), newRev, now, user?.email || null);
      addVersion('restore', snapshot, user, { rev: newRev, label: `Restaurare ciornă din versiunea #${version.id}`, note: version.label });
      return { mode: 'draft', rev: newRev };
    });
  }

  function listAudit(limit = 100) {
    return db.prepare('SELECT id, user_email, action, details, created_at FROM audit_log ORDER BY id DESC LIMIT ?').all(limit)
      .map((a) => ({ id: a.id, userEmail: a.user_email, action: a.action, details: a.details, createdAt: a.created_at }));
  }

  // ---------- media ----------
  function mediaRow(row) {
    if (!row) return null;
    return {
      id: row.id, filename: row.filename, originalName: row.original_name, mime: row.mime, size: row.size,
      width: row.width, height: row.height, uploadedBy: row.uploaded_by, createdAt: row.created_at, updatedAt: row.updated_at,
      url: `/uploads/media/${row.id}`, isImage: /^image\//.test(row.mime)
    };
  }
  function listMedia() {
    return db.prepare('SELECT * FROM media ORDER BY created_at DESC').all().map(mediaRow);
  }
  function getMedia(id) {
    return mediaRow(db.prepare('SELECT * FROM media WHERE id = ?').get(String(id)));
  }
  function addMedia({ id, filename, originalName, mime, size, width = null, height = null, uploadedBy = '' }) {
    const now = nowIso();
    db.prepare('INSERT INTO media (id, filename, original_name, mime, size, width, height, uploaded_by, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, filename, originalName, mime, size, width, height, uploadedBy, now, now);
    return getMedia(id);
  }
  function updateMediaMeta(id, { originalName, mime, size, width = null, height = null }) {
    db.prepare('UPDATE media SET original_name = ?, mime = ?, size = ?, width = ?, height = ?, updated_at = ? WHERE id = ?')
      .run(originalName, mime, size, width, height, nowIso(), id);
    return getMedia(id);
  }
  function deleteMedia(id) {
    const info = db.prepare('DELETE FROM media WHERE id = ?').run(String(id));
    return info.changes > 0;
  }
  function mediaUsage(id) {
    const url = `/uploads/media/${id}`;
    const haystack = db.prepare('SELECT draft_json, published_json FROM content WHERE id = 1').get();
    return (haystack.draft_json.includes(url) ? 1 : 0) + (haystack.published_json.includes(url) ? 1 : 0);
  }

  return {
    raw: db,
    dbPath,
    tx,
    getMeta,
    setMeta,
    audit,
    getContentRow,
    getDraft,
    getPublished,
    saveDraft,
    publishDraft,
    listVersions,
    getVersion,
    restoreVersion,
    listAudit,
    listMedia,
    getMedia,
    addMedia,
    updateMediaMeta,
    deleteMedia,
    mediaUsage
  };
}

module.exports = { openDb };
