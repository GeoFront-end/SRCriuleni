'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomToken, nowIso } = require('./util');

function createMailer({ dataDir, webhookUrl = '' }) {
  const outboxDir = path.join(dataDir, 'outbox');
  fs.mkdirSync(outboxDir, { recursive: true });

  async function send({ to, subject, text, html = '', meta = {} }) {
    const id = `${Date.now()}-${randomToken(4)}`;
    const message = { id, to, subject, text, html, meta, createdAt: nowIso() };
    const file = path.join(outboxDir, `${id}.json`);
    try {
      fs.writeFileSync(file, JSON.stringify(message, null, 2));
    } catch (err) {
      console.error('[mailer] Nu s-a putut salva mesajul în outbox:', err.message);
    }
    if (webhookUrl) {
      try {
        await fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(message)
        });
      } catch (err) {
        console.error('[mailer] Trimiterea către webhook a eșuat:', err.message);
      }
    }
    console.log(`[mailer] Către: ${to} | Subiect: ${subject}\n${text}\n`);
    return message;
  }

  return { send, outboxDir };
}

module.exports = { createMailer };
