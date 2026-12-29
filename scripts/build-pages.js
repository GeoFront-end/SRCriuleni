'use strict';

// Static export of the public site for GitHub Pages (the CMS itself needs Node + SQLite).
const fs = require('node:fs');
const path = require('node:path');
const { openDb } = require('../lib/db');
const { renderDocument, renderNotFoundPage } = require('../lib/render');
const { escapeJsonForScript } = require('../lib/util');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(ROOT, 'uploads');
const OUT_DIR = process.env.PAGES_OUT_DIR || path.join(ROOT, 'docs');
const baseArg = process.argv.find((a) => a.startsWith('--base='));
const BASE = (baseArg ? baseArg.slice('--base='.length) : process.env.PAGES_BASE_PATH || '/SRCriuleni').replace(/\/+$/, '');

const MIME_EXT = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'image/svg+xml': '.svg',
  'application/pdf': '.pdf'
};

function writeFile(dest, content) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, content);
}

function build() {
  const db = openDb({ dataDir: DATA_DIR, uploadDir: UPLOAD_DIR, rootDir: ROOT });
  const content = db.getPublished();
  const pages = (content.pages || []).filter((p) => p && p.slug && p.visible !== false);
  const slugs = new Set(pages.map((p) => p.slug));

  fs.rmSync(OUT_DIR, { recursive: true, force: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, '.nojekyll'), '');

  const mediaExt = new Map();
  for (const m of db.listMedia()) {
    const src = path.join(UPLOAD_DIR, m.filename);
    if (!fs.existsSync(src)) continue;
    const ext = path.extname(m.filename) || path.extname(m.originalName || '') || MIME_EXT[m.mime] || '';
    writeFile(path.join(OUT_DIR, 'uploads', 'media', `${m.id}${ext}`), fs.readFileSync(src));
    mediaExt.set(m.id, ext);
  }

  fs.mkdirSync(path.join(OUT_DIR, 'styles'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'styles', 'style.css'), path.join(OUT_DIR, 'styles', 'style.css'));
  for (const dir of ['images', 'svgs']) {
    fs.cpSync(path.join(ROOT, 'styles', dir), path.join(OUT_DIR, 'styles', dir), { recursive: true });
  }
  fs.mkdirSync(path.join(OUT_DIR, 'scripts'), { recursive: true });
  for (const file of ['a11y.js', 'main.js']) {
    fs.copyFileSync(path.join(ROOT, 'scripts', file), path.join(OUT_DIR, 'scripts', file));
  }

  function mapPath(raw) {
    if (!raw.startsWith('/') || raw.startsWith('//')) return raw;
    const m = /^([^?#]*)(.*)$/.exec(raw);
    const p = m[1];
    const rest = m[2];
    if (p === '/') return `${BASE}/${rest}`;
    const media = /^\/uploads\/media\/([A-Za-z0-9_-]+)(?:\/file)?$/.exec(p);
    if (media) return `${BASE}/uploads/media/${media[1]}${mediaExt.get(media[1]) || ''}${rest}`;
    const slug = p.replace(/^\/+|\/+$/g, '');
    if (slugs.has(slug)) return `${BASE}/${slug}/${rest}`;
    return `${BASE}${p}${rest}`;
  }

  function rewriteHtml(html) {
    let out = html.replace(/\s*•\s*<a class="footer-admin-link" href="\/admin">[^<]*<\/a>/g, '');
    out = out.replace(/\b(href|src)="(\/[^"]*)"/g, (all, attr, val) => `${attr}="${mapPath(val)}"`);
    out = out.replace(/(<script type="application\/json" id="src-boot">)([\s\S]*?)(<\/script>)/, (all, open, json, close) => {
      try {
        const boot = JSON.parse(json);
        if (Array.isArray(boot.searchIndex)) {
          boot.searchIndex = boot.searchIndex.map((it) => ({ ...it, url: mapPath(String(it.url || '/')) }));
        }
        return `${open}${escapeJsonForScript(boot)}${close}`;
      } catch (_) {
        return all;
      }
    });
    return out;
  }

  for (const page of pages) {
    const activePath = page.slug === 'home' ? '/' : `/${page.slug}`;
    const html = rewriteHtml(renderDocument({ content, page, activePath }));
    const dest = page.slug === 'home' ? path.join(OUT_DIR, 'index.html') : path.join(OUT_DIR, page.slug, 'index.html');
    writeFile(dest, html);
  }

  writeFile(path.join(OUT_DIR, '404.html'), rewriteHtml(renderNotFoundPage(content, { path: '' })));

  console.log(`Static export written to ${path.relative(ROOT, OUT_DIR)}/ (base path: ${BASE})`);
  console.log(`Pages: ${pages.map((p) => p.slug).join(', ')}`);
  console.log(`Media files: ${mediaExt.size}`);
}

build();
