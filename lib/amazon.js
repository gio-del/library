'use strict';
const { normalize } = require('./isbn');

// Dal link (o testo condiviso) di Amazon all'ISBN. Il server contatta solo i link corti qui sotto, in https,
// e ne legge solo l'indirizzo del reindirizzamento: le pagine di Amazon non vengono mai scaricate.
const SHOPS = ['amazon.it', 'amazon.com', 'amazon.de', 'amazon.fr', 'amazon.es', 'amazon.co.uk'];
const SHOP_HOSTS = new Set(SHOPS.flatMap((h) => [h, `www.${h}`, `m.${h}`]));
const SHORT_HOSTS = new Set(['amzn.eu', 'amzn.to']);
const TIMEOUT_MS = 8000;
const MAX_HOPS = 3;

const fail = (error, status = 400) => ({ error, status });
const NOT_AMAZON = 'Non è un link di Amazon';
const NO_ISBN = 'In questo link non c’è un ISBN: apri la pagina del libro di carta e copia il suo link';
const SHORT_FAILED = 'Non riesco ad aprire il link corto: apri il libro su Amazon e copia il link completo';

// URL con host in lista, sempre in https; null per tutto il resto (anche porte e credenziali).
function parseLink(raw, base) {
  let u;
  try { u = new URL(raw, base); } catch { return null; }
  if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || u.port) return null;
  if (!SHOP_HOSTS.has(u.hostname) && !SHORT_HOSTS.has(u.hostname)) return null;
  u.protocol = 'https:';
  return u;
}

function findLink(text) {
  for (const word of text.split(/\s+/)) {
    const clean = word.replace(/^[("'<«“]+|[)"'>»”.,;:!]+$/g, '');
    const u = clean && parseLink(/^https?:\/\//i.test(clean) ? clean : `https://${clean}`);
    if (u) return u;
  }
  return null;
}

function fromPath(pathname) {
  const m = /\/(?:dp|gp\/product|gp\/aw\/d|exec\/obidos\/ASIN)\/([A-Z0-9]{10})(?:\/|$)/i.exec(pathname);
  if (!m) return fail(NO_ISBN);
  const code = m[1].toUpperCase();
  if (code.startsWith('B0')) return fail('È un codice Amazon senza ISBN (di solito un ebook Kindle): scegli l’edizione di carta o usa l’ISBN sul retro del libro');
  const isbn = normalize(code);
  return isbn ? { isbn } : fail(NO_ISBN);
}

// Ritorna { isbn } oppure { error, status } con un messaggio in italiano.
async function resolveIsbn(text, fetchFn = fetch) {
  let url = typeof text === 'string' ? findLink(text) : null;
  if (!url) return fail(NOT_AMAZON);
  for (let hop = 0; SHORT_HOSTS.has(url.hostname); hop++) {
    if (hop === MAX_HOPS) return fail(SHORT_FAILED, 502);
    let location = null;
    try {
      const res = await fetchFn(url.href, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (res.status >= 300 && res.status < 400) location = res.headers.get('location');
      await res.body?.cancel();
    } catch { return fail(SHORT_FAILED, 502); }
    if (!location) return fail(SHORT_FAILED, 502);
    url = parseLink(location, url);
    if (!url) return fail(NO_ISBN);
  }
  return fromPath(url.pathname);
}

module.exports = { resolveIsbn };
