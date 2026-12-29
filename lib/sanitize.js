'use strict';

const { safeUrl, escapeHtml } = require('./util');

const BLOCK_DANGEROUS = /<(script|style|iframe|object|embed|template|noscript|svg|math|form|textarea|title|xmp|plaintext|noembed|noframes)\b[\s\S]*?<\/\1\s*>/gi;
const SELF_DANGEROUS = /<\/?(script|style|iframe|object|embed|template|noscript|svg|math|form|input|button|select|textarea|meta|link|base|frame|frameset|applet|audio|video|source)\b[^>]*>/gi;

const FULL_TAGS = new Set([
  'p', 'br', 'strong', 'b', 'em', 'i', 'u', 's', 'span', 'div', 'ul', 'ol', 'li',
  'h2', 'h3', 'h4', 'h5', 'h6', 'a', 'blockquote', 'table', 'thead', 'tbody', 'tr',
  'th', 'td', 'hr', 'figure', 'figcaption', 'img', 'small', 'sup', 'sub', 'code', 'pre'
]);

const INLINE_TAGS = new Set(['strong', 'b', 'em', 'i', 'u', 's', 'span', 'br', 'a', 'small', 'sup', 'sub']);

const VOID_TAGS = new Set(['br', 'hr', 'img']);

const ALLOWED_CLASS_FULL = /^(badge(\s+(blue|green|amber|red|gray))?|text-link|btn(\s+(primary|outline-blue|outline|light|sm|danger))?|lead|eyebrow(\s+blue)?|callout|muted|highlight|rich-note|small|inline-code)$/;
const ALLOWED_CLASS_INLINE = /^(badge(\s+(blue|green|amber|red|gray))?|text-link|muted|highlight)$/;

function parseAttributes(raw) {
  const attrs = [];
  const re = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  let m;
  while ((m = re.exec(raw))) {
    const name = m[1].toLowerCase();
    let value = m[2] ?? m[3] ?? m[4] ?? '';
    if (value) value = value.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    attrs.push([name, value]);
  }
  return attrs;
}

function sanitizeAttrs(tag, attrs, { inline }) {
  const out = [];
  const classRe = inline ? ALLOWED_CLASS_INLINE : ALLOWED_CLASS_FULL;
  for (const [name, value] of attrs) {
    if (name.startsWith('on') || name === 'style' || name === 'srcdoc' || name === 'formaction' || name === 'xlink:href') continue;
    if (name === 'class') {
      const cls = String(value).trim().replace(/\s+/g, ' ');
      if (classRe.test(cls)) out.push(['class', cls]);
      continue;
    }
    if (name === 'href' && tag === 'a') {
      if (/^@(booking|phoneAdmin|phoneInternare|phoneUrgenta|email|address|emergency)$/.test(value)) {
        out.push(['href', value]);
        continue;
      }
      const href = safeUrl(value, { allowRelative: true, allowHash: true });
      if (href) out.push(['href', href]);
      continue;
    }
    if (name === 'target' && tag === 'a') {
      if (value === '_blank') out.push(['target', '_blank']);
      continue;
    }
    if (name === 'rel' && tag === 'a') {
      out.push(['rel', 'noopener noreferrer']);
      continue;
    }
    if (name === 'src' && tag === 'img') {
      const src = safeUrl(value, { allowRelative: true, allowHash: false });
      if (src && !/^javascript:/i.test(src)) out.push(['src', src]);
      continue;
    }
    if (name === 'alt' && tag === 'img') {
      out.push(['alt', String(value).slice(0, 300)]);
      continue;
    }
    if ((name === 'width' || name === 'height') && tag === 'img') {
      if (/^\d{1,5}$/.test(value)) out.push([name, value]);
      continue;
    }
    if (name === 'loading' && tag === 'img') {
      if (value === 'lazy' || value === 'eager') out.push(['loading', value]);
      continue;
    }
    if (name === 'colspan' || name === 'rowspan') {
      if (/^[1-9]\d?$/.test(value)) out.push([name, value]);
      continue;
    }
    if (name === 'title' && (tag === 'a' || tag === 'span')) {
      out.push(['title', String(value).slice(0, 300)]);
      continue;
    }
  }
  if (tag === 'a') {
    const href = out.find(([k]) => k === 'href');
    if (href && /^https?:\/\//i.test(href[1])) {
      if (!out.some(([k]) => k === 'target')) out.push(['target', '_blank']);
      if (!out.some(([k]) => k === 'rel')) out.push(['rel', 'noopener noreferrer']);
    }
  }
  return out;
}

function serializeAttrs(attrs) {
  return attrs.map(([k, v]) => ` ${k}="${escapeHtml(v)}"`).join('');
}

function sanitizeHtml(input, { inline = false } = {}) {
  let html = String(input ?? '');
  if (!html) return '';

  // Drop comments and dangerous element blocks (including their content).
  html = html.replace(/<!--[\s\S]*?-->/g, '');
  let previous;
  do {
    previous = html;
    html = html.replace(BLOCK_DANGEROUS, '');
  } while (html !== previous);
  html = html.replace(SELF_DANGEROUS, '');

  const allowed = inline ? INLINE_TAGS : FULL_TAGS;
  const tagRe = /<\/?([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^<>]*?)?)\s*(\/?)>/g;
  let result = '';
  let lastIndex = 0;
  let m;
  const stack = [];

  const pushText = (text) => {
    result += text.replace(/</g, '&lt;').replace(/>/g, '&gt;');
  };

  while ((m = tagRe.exec(html))) {
    pushText(html.slice(lastIndex, m.index));
    lastIndex = tagRe.lastIndex;

    const full = m[0];
    const tag = m[1].toLowerCase();
    const rawAttrs = m[2] || '';
    const selfClosing = m[3] === '/' || VOID_TAGS.has(tag);
    const isClosing = full.startsWith('</');

    if (!allowed.has(tag)) continue;

    if (isClosing) {
      if (VOID_TAGS.has(tag)) continue;
      const idx = stack.lastIndexOf(tag);
      if (idx === -1) continue;
      while (stack.length > idx) {
        const t = stack.pop();
        result += `</${t}>`;
      }
      continue;
    }

    const attrs = sanitizeAttrs(tag, parseAttributes(rawAttrs), { inline });
    if (tag === 'img' && !attrs.some(([k]) => k === 'src')) continue;
    result += `<${tag}${serializeAttrs(attrs)}>`;
    if (!selfClosing) stack.push(tag);
  }
  pushText(html.slice(lastIndex));
  while (stack.length) result += `</${stack.pop()}>`;
  return result;
}

function stripHtml(input) {
  return String(input ?? '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
}

function sanitizeInline(input) {
  return sanitizeHtml(input, { inline: true });
}

module.exports = { sanitizeHtml, sanitizeInline, stripHtml };
