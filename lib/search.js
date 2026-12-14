'use strict';

const { normalize } = require('./isbn');
const { cleanName } = require('./names');

const OL = 'https://openlibrary.org';
const SBN = 'https://opac.sbn.it';
const GB = 'https://www.googleapis.com';
const TIMEOUT_MS = 10000;
const MAX = 8;
const LANGS = { ita: 'Italiano', eng: 'Inglese', fre: 'Francese', fra: 'Francese', ger: 'Tedesco', deu: 'Tedesco', spa: 'Spagnolo', por: 'Portoghese', lat: 'Latino' };
// Codici lingua di Google Books (ISO 639-1).
const GB_LANGS = { it: 'Italiano', en: 'Inglese', fr: 'Francese', de: 'Tedesco', es: 'Spagnolo', pt: 'Portoghese', la: 'Latino' };

const str = (v, max = 300) => (typeof v === 'string' ? v.slice(0, max).trim() : '');
const year = (v) => (str(v, 100).match(/\d{4}/) || [''])[0];
const count = (v) => (Number.isInteger(v) && v > 0 && v < 10000 ? String(v) : '');

async function getJson(fetchFn, url) {
  const res = await fetchFn(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

function invertName(name) {
  const parts = cleanName(str(name)).split(',').map((p) => p.trim()).filter(Boolean);
  return parts.length === 2 ? `${parts[1]} ${parts[0]}` : parts.join(' ');
}

// Primo ISBN valido (normalizzato a ISBN-13) tra quelli dati, o ''.
function firstIsbn(list) {
  for (const x of [].concat(list)) {
    const n = typeof x === 'string' ? normalize(x) : null;
    if (n) return n;
  }
  return '';
}

async function searchOpenLibrary(title, author, fetchFn) {
  const q = new URLSearchParams({ title, limit: String(MAX), fields: 'title,author_name,publisher,first_publish_year,isbn,number_of_pages_median,language' });
  if (author) q.set('author', author);
  const data = await getJson(fetchFn, `${OL}/search.json?${q}`);
  if (!data || !Array.isArray(data.docs)) return [];
  const out = [];
  for (const d of data.docs) {
    if (!d || typeof d !== 'object' || !str(d.title)) continue;
    const langs = Array.isArray(d.language) ? d.language : [];
    out.push({
      isbn: firstIsbn(d.isbn || []),
      title: str(d.title),
      authors: (Array.isArray(d.author_name) ? d.author_name : []).filter((a) => typeof a === 'string' && a.trim()).slice(0, 5).map((a) => cleanName(str(a, 200))).filter(Boolean),
      publisher: Array.isArray(d.publisher) ? str(d.publisher[0], 200) : '',
      year: count(d.first_publish_year) ? String(d.first_publish_year) : '',
      pages: count(d.number_of_pages_median),
      language: LANGS[langs[0]] || '',
      source: 'openlibrary',
    });
  }
  return out;
}

async function searchSbn(title, author, fetchFn) {
  const q = new URLSearchParams({ titolo: title, rows: String(MAX) });
  if (author) q.set('autore', author);
  const data = await getJson(fetchFn, `${SBN}/opacmobilegw/search.json?${q}`);
  if (!data || !Array.isArray(data.briefRecords)) return [];
  const out = [];
  for (const rec of data.briefRecords) {
    if (!rec || typeof rec !== 'object') continue;
    const t = str(str(rec.titolo, 1000).split(' / ')[0]);
    if (!t) continue;
    const a = invertName(rec.autorePrincipale);
    out.push({
      isbn: firstIsbn(rec.isbn || ''),
      title: t,
      authors: a ? [a] : [],
      publisher: str(rec.editore || rec.pubblicazione, 200),
      year: year(rec.annoPubblicazione || rec.anno || rec.pubblicazione),
      pages: '',
      language: '',
      source: 'sbn',
    });
  }
  return out;
}

// Google Books (volumes?q=intitle:…+inauthor:…). GOOGLE_BOOKS_API_KEY (facoltativa) alza la quota; 429 = errore della fonte.
async function searchGoogleBooks(title, author, fetchFn) {
  const key = process.env.GOOGLE_BOOKS_API_KEY;
  const terms = [`intitle:${title}`];
  if (author) terms.push(`inauthor:${author}`);
  const q = new URLSearchParams({ q: terms.join(' '), maxResults: String(MAX), printType: 'books' });
  if (key) q.set('key', key);
  const data = await getJson(fetchFn, `${GB}/books/v1/volumes?${q}`);
  if (!data || !Array.isArray(data.items)) return [];
  const out = [];
  for (const item of data.items) {
    const v = item && typeof item === 'object' ? item.volumeInfo : null;
    if (!v || typeof v !== 'object') continue;
    const t = str([str(v.title), str(v.subtitle)].filter(Boolean).join(': '));
    if (!t) continue;
    const ids = Array.isArray(v.industryIdentifiers) ? v.industryIdentifiers : [];
    out.push({
      isbn: firstIsbn(ids.map((x) => (x && typeof x === 'object' ? x.identifier : null))),
      title: t,
      authors: (Array.isArray(v.authors) ? v.authors : []).filter((a) => typeof a === 'string' && a.trim()).slice(0, 5).map((a) => cleanName(str(a, 200))).filter(Boolean),
      publisher: str(v.publisher, 200),
      year: year(v.publishedDate),
      pages: count(v.pageCount),
      language: GB_LANGS[str(v.language, 10).toLowerCase()] || '',
      source: 'googlebooks',
    });
  }
  return out;
}

// Candidati da Open Library, SBN e Google Books (in parallelo, alternati), al massimo MAX, senza ISBN ripetuti.
// Una fonte in errore o in timeout non blocca le altre: ritorna {results, failed} con le fonti che non hanno risposto.
async function searchBooksDetailed(title, author, fetchFn = fetch) {
  const names = ['openlibrary', 'sbn', 'googlebooks'];
  const settled = await Promise.allSettled([searchOpenLibrary(title, author, fetchFn), searchSbn(title, author, fetchFn), searchGoogleBooks(title, author, fetchFn)]);
  const failed = names.filter((_, i) => settled[i].status !== 'fulfilled');
  const lists = settled.map((r) => (r.status === 'fulfilled' ? r.value : []));
  const seen = new Set();
  const results = [];
  for (let i = 0; results.length < MAX && lists.some((l) => i < l.length); i++) {
    for (const l of lists) {
      const c = l[i];
      if (!c || results.length >= MAX) continue;
      const key = c.isbn || `${c.title}|${c.authors.join(',')}`.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      results.push(c);
    }
  }
  return { results, failed };
}

// Solo i candidati (per i chiamanti che non guardano le fonti in errore).
async function searchBooks(title, author, fetchFn = fetch) {
  return (await searchBooksDetailed(title, author, fetchFn)).results;
}

module.exports = { searchBooks, searchBooksDetailed };
