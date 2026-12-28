'use strict';

const { normalize } = require('./isbn');
const { cleanName } = require('./names');

const OL = 'https://openlibrary.org';
const SBN = 'https://opac.sbn.it';
const GB = 'https://www.googleapis.com';
const TIMEOUT_MS = 10000;
const MAX = 8;
const LANGS = { ita: 'Italiano', eng: 'Inglese', fre: 'Francese', fra: 'Francese', ger: 'Tedesco', deu: 'Tedesco', spa: 'Spagnolo', por: 'Portoghese', lat: 'Latino' };
// Google Books language codes (ISO 639-1).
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

// First valid ISBN (normalized to ISBN-13) among those given, or ''.
function firstIsbn(list) {
  for (const x of [].concat(list)) {
    const n = typeof x === 'string' ? normalize(x) : null;
    if (n) return n;
  }
  return '';
}

async function searchOpenLibrary(title, author, fetchFn) {
  const q = new URLSearchParams({ limit: String(MAX), fields: 'title,author_name,publisher,first_publish_year,isbn,number_of_pages_median,language' });
  if (title) q.set('title', title);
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
  const q = new URLSearchParams({ rows: String(MAX) });
  if (title) q.set('titolo', title);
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

// Google Books (volumes?q=intitle:…+inauthor:…). GOOGLE_BOOKS_API_KEY (optional) raises the quota; 429 = source error.
async function searchGoogleBooks(title, author, fetchFn) {
  const key = process.env.GOOGLE_BOOKS_API_KEY;
  const terms = title ? [`intitle:${title}`] : [];
  // alone, the name is quoted: otherwise only its first word is tied to the author
  if (author) terms.push(title ? `inauthor:${author}` : `inauthor:"${author.replace(/"/g, ' ')}"`);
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

const titleKey = (t) => t.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// Candidates from Open Library, SBN and Google Books (in parallel, interleaved), at most MAX, without repeated ISBNs.
// Without a title (books by an author) a title is listed once, with an edition that has an ISBN if there is one.
// A source that errors or times out does not block the others: returns {results, failed} with the sources that did not answer.
async function searchBooksDetailed(title, author, fetchFn = fetch) {
  const names = ['openlibrary', 'sbn', 'googlebooks'];
  const settled = await Promise.allSettled([searchOpenLibrary(title, author, fetchFn), searchSbn(title, author, fetchFn), searchGoogleBooks(title, author, fetchFn)]);
  const failed = names.filter((_, i) => settled[i].status !== 'fulfilled');
  const lists = settled.map((r) => (r.status === 'fulfilled' ? r.value : []));
  const seen = new Set();
  const works = new Map(); // title -> position in results, only without a title
  const results = [];
  for (let i = 0; lists.some((l) => i < l.length); i++) {
    for (const l of lists) {
      const c = l[i];
      if (!c) continue;
      const key = c.isbn || `${c.title}|${c.authors.join(',')}`.toLowerCase();
      if (seen.has(key)) continue;
      const work = title ? '' : titleKey(c.title);
      if (work && works.has(work)) {
        const at = works.get(work);
        if (c.isbn && !results[at].isbn) { results[at] = c; seen.add(key); }
        continue;
      }
      if (results.length >= MAX) continue;
      seen.add(key);
      if (work) works.set(work, results.length);
      results.push(c);
    }
  }
  return { results, failed };
}

// Only the candidates (for callers that do not care about failed sources).
async function searchBooks(title, author, fetchFn = fetch) {
  return (await searchBooksDetailed(title, author, fetchFn)).results;
}

module.exports = { searchBooks, searchBooksDetailed };
