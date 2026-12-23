'use strict';
const { normalize } = require('./isbn');

// From an Amazon link (or shared text) to the ISBN. The server contacts only the short links below, over https,
// and reads only their redirect address: Amazon pages are never downloaded.
const SHOPS = ['amazon.it', 'amazon.com', 'amazon.de', 'amazon.fr', 'amazon.es', 'amazon.co.uk'];
const SHOP_HOSTS = new Set(SHOPS.flatMap((h) => [h, `www.${h}`, `m.${h}`]));
const SHORT_HOSTS = new Set(['amzn.eu', 'amzn.to']);
const TIMEOUT_MS = 8000;
const MAX_HOPS = 3;

const fail = (error, status = 400) => ({ error, status });
const NOT_AMAZON = 'This is not an Amazon link';
const NO_ISBN = 'There is no ISBN in this link: open the page of the printed book and copy its link';
const SHORT_FAILED = 'Cannot open the short link: open the book on Amazon and copy the full link';

// URL with a listed host, always https; null for anything else (ports and credentials too).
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
  if (code.startsWith('B0')) return fail('This is an Amazon code without an ISBN (usually a Kindle ebook): choose the printed edition or use the ISBN on the back of the book');
  const isbn = normalize(code);
  return isbn ? { isbn } : fail(NO_ISBN);
}

// Returns { isbn } or { error, status } with a message for the user.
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
