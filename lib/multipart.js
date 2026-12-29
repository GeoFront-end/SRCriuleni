'use strict';

const { HttpError } = require('./util');

function getBoundary(contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(String(contentType || ''));
  if (!m) return null;
  return (m[1] || m[2] || '').trim();
}

function decodeFilename(raw) {
  // Handles filename*=UTF-8''... as well as plain filename="...".
  try {
    return decodeURIComponent(raw);
  } catch (_) {
    return raw;
  }
}

function parseMultipart(buffer, contentType) {
  const boundary = getBoundary(contentType);
  if (!boundary) throw new HttpError(400, 'Cererea nu conține un formular multipart valid.', 'invalid_multipart');

  const delimiter = Buffer.from(`--${boundary}`);
  const fields = {};
  const files = [];

  let start = buffer.indexOf(delimiter);
  if (start === -1) throw new HttpError(400, 'Formularul multipart este gol sau invalid.', 'invalid_multipart');

  while (start !== -1) {
    const partStart = start + delimiter.length;
    const next = buffer.indexOf(delimiter, partStart);
    if (next === -1) break;
    let part = buffer.subarray(partStart, next);
    if (part.length >= 2 && part[0] === 0x0d && part[1] === 0x0a) part = part.subarray(2);
    if (part.length >= 2 && part[part.length - 2] === 0x0d && part[part.length - 1] === 0x0a) part = part.subarray(0, part.length - 2);
    if (part.length) parsePart(part, fields, files);
    start = next;
  }

  return { fields, files };
}

function parsePart(part, fields, files) {
  const headerEnd = part.indexOf('\r\n\r\n');
  if (headerEnd === -1) return;
  const headerText = part.subarray(0, headerEnd).toString('utf8');
  const body = part.subarray(headerEnd + 4);

  const headers = {};
  for (const line of headerText.split('\r\n')) {
    const idx = line.indexOf(':');
    if (idx === -1) continue;
    headers[line.slice(0, idx).trim().toLowerCase()] = line.slice(idx + 1).trim();
  }
  const disposition = headers['content-disposition'] || '';
  const nameMatch = /(?:^|;)\s*name="([^"]*)"/i.exec(disposition);
  const fieldName = nameMatch ? nameMatch[1] : '';
  const filenameStar = /filename\*=UTF-8''([^;\r\n]+)/i.exec(disposition);
  const filenamePlain = /filename="((?:[^"\\]|\\.)*)"/i.exec(disposition);

  if (filenameStar || filenamePlain) {
    const rawName = filenameStar ? decodeFilename(filenameStar[1]) : filenamePlain[1].replace(/\\(.)/g, '$1');
    const filename = rawName.split(/[\\/]/).pop();
    if (fieldName) files.push({ field: fieldName, filename, mime: headers['content-type'] || 'application/octet-stream', data: Buffer.from(body) });
  } else if (fieldName) {
    fields[fieldName] = body.toString('utf8');
  }
}

function imageDimensions(buf) {
  if (!buf || buf.length < 10) return null;
  // PNG
  if (buf.length >= 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  // GIF
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8) };
  }
  // JPEG
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) { offset += 1; continue; }
      const marker = buf[offset + 1];
      if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue; }
      const len = buf.readUInt16BE(offset + 2);
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        if (offset + 9 <= buf.length) return { width: buf.readUInt16BE(offset + 7), height: buf.readUInt16BE(offset + 5) };
        break;
      }
      offset += 2 + len;
    }
  }
  // WebP
  if (buf.length >= 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const type = buf.toString('ascii', 12, 16);
    if (type === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3) };
    if (type === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    if (type === 'VP8L') {
      const bits = buf.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
  }
  return null;
}

module.exports = { parseMultipart, imageDimensions };
