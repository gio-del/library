'use strict';
const { cleanName } = require('./names');
const { languageName, pageCount } = require('./details');

const OL = 'https://openlibrary.org';
const SBN = 'https://opac.sbn.it';
const GB = 'https://www.googleapis.com';
const COVERS = 'https://covers.openlibrary.org';
const TIMEOUT_MS = 10000;
const MAX_COVER = 2 * 1024 * 1024;

async function getJson(fetchFn, url) {
  const res = await fetchFn(url, { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json' } });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

const str = (v, max = 300) => (typeof v === 'string' ? v.slice(0, max) : '');

// Open Library. Returns { title, authors, publisher, year, subjects, language, pages } or null if not found; throws on
// error/timeout. `names: false` skips the requests for the author names.
async function fromOpenLibrary(isbn, fetchFn, { names = true } = {}) {
  const data = await getJson(fetchFn, `${OL}/isbn/${isbn}.json`);
  if (!data) return null;
  const authors = [];
  for (const a of names && Array.isArray(data.authors) ? data.authors.slice(0, 5) : []) {
    const key = a && a.key;
    if (typeof key !== 'string' || !/^\/authors\/OL\d+A$/.test(key)) continue;
    try {
      const au = await getJson(fetchFn, `${OL}${key}.json`);
      if (au && cleanName(str(au.name))) authors.push(cleanName(str(au.name)));
    } catch { /* the author is missing, the book stays */ }
  }
  const lang = Array.isArray(data.languages) && data.languages[0] ? str(data.languages[0].key, 30) : '';
  return {
    language: languageName(lang.replace('/languages/', '')),
    pages: pageCount(data.number_of_pages),
    title: str(data.title),
    authors,
    publisher: Array.isArray(data.publishers) ? str(data.publishers[0], 200) : '',
    year: (str(data.publish_date, 50).match(/\d{4}/) || [''])[0],
    subjects: [].concat(data.genres, data.subjects).filter((s) => typeof s === 'string').slice(0, 30).map((s) => s.slice(0, 100)),
  };
}

// 'Austen, Jane' -> 'Jane Austen'
function invertName(name) {
  const parts = cleanName(str(name)).split(',').map((p) => p.trim()).filter(Boolean);
  return parts.length === 2 ? `${parts[1]} ${parts[0]}` : parts.join(' ');
}

// Full SBN record: the Dewey classification («823.7 (23.) NARRATIVA INGLESE, 1800-1837») gives a genre also to books
// without subjects. Best-effort: returns { dewey: '823.7', label: 'NARRATIVA INGLESE, 1800-1837' } or null.
async function sbnDewey(bid, fetchFn) {
  if (typeof bid !== 'string' || !/^[A-Za-z0-9\\/_.-]{1,60}$/.test(bid)) return null;
  try {
    const d = await getJson(fetchFn, `${SBN}/opacmobilegw/full.json?bid=${encodeURIComponent(bid)}`);
    const m = /^\s*(\d{1,3}(?:\.\d+)?)\s*(?:\([^)]*\))?\s*(.*)$/.exec(str(d && d.classificazioneDewey, 300));
    return m ? { dewey: m[1], label: str(m[2], 150).trim() } : null;
  } catch { return null; }
}

// SBN catalogue (OPAC). Same shape as fromOpenLibrary; malformed response = not found.
async function fromSbn(isbn, fetchFn) {
  const data = await getJson(fetchFn, `${SBN}/opacmobilegw/search.json?isbn=${isbn}`);
  const rec = data && Array.isArray(data.briefRecords) ? data.briefRecords[0] : null;
  if (!rec || typeof rec !== 'object') return null;
  const title = str(str(rec.titolo, 1000).split(' / ')[0].trim());
  if (!title) return null;
  const author = invertName(rec.autorePrincipale);
  const d = await sbnDewey(rec.codiceIdentificativo, fetchFn);
  return {
    title,
    authors: author ? [author] : [],
    publisher: str(rec.editore || rec.pubblicazione, 200).trim(),
    year: (str(rec.annoPubblicazione || rec.anno || rec.pubblicazione, 100).match(/\d{4}/) || [''])[0],
    subjects: d && d.label ? [d.label] : [],
    dewey: d ? d.dewey : '',
  };
}

// Google Books (volumes?q=isbn:). Without a key the shared daily quota often runs out (429 = error, not 'not found');
// GOOGLE_BOOKS_API_KEY (optional) raises it. Same shape as the other sources; malformed response = not found.
async function fromGoogleBooks(isbn, fetchFn) {
  const key = process.env.GOOGLE_BOOKS_API_KEY;
  const data = await getJson(fetchFn, `${GB}/books/v1/volumes?q=isbn:${isbn}&maxResults=1${key ? `&key=${encodeURIComponent(key)}` : ''}`);
  const item = data && Array.isArray(data.items) ? data.items[0] : null;
  const v = item && typeof item === 'object' && item.volumeInfo;
  if (!v || typeof v !== 'object') return null;
  const title = str([str(v.title, 300), str(v.subtitle, 300)].filter(Boolean).join(': '));
  if (!title) return null;
  return {
    title,
    authors: Array.isArray(v.authors) ? v.authors.filter((a) => typeof a === 'string' && a.trim()).slice(0, 5).map((a) => a.slice(0, 300).trim()) : [],
    publisher: str(v.publisher, 200).trim(),
    year: (str(v.publishedDate, 50).match(/\d{4}/) || [''])[0],
    language: languageName(v.language),
    pages: pageCount(v.pageCount),
    subjects: Array.isArray(v.categories) ? v.categories.filter((s) => typeof s === 'string').slice(0, 30).map((s) => s.slice(0, 100)) : [],
  };
}

const SOURCES = [['openlibrary', fromOpenLibrary], ['sbn', fromSbn], ['googlebooks', fromGoogleBooks]];

const AMAZON = 'https://images-na.ssl-images-amazon.com';
const MIN_COVER = 1024;

// ISBN-13 starting with 978 -> ISBN-10 with check digit; null for 979 or invalid input.
function toIsbn10(isbn13) {
  if (typeof isbn13 !== 'string' || !/^978\d{10}$/.test(isbn13)) return null;
  const body = isbn13.slice(3, 12);
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += (10 - i) * Number(body[i]);
  const c = (11 - (sum % 11)) % 11;
  return body + (c === 10 ? 'X' : String(c));
}

// Downloads an image and accepts it only if it is a real JPEG of plausible size.
async function getJpeg(fetchFn, url, min) {
  try {
    const res = await fetchFn(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.ok) {
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length >= min && buf.length <= MAX_COVER && buf[0] === 0xff && buf[1] === 0xd8) return buf;
    }
  } catch { /* no cover */ }
  return null;
}

// Open Library, then Amazon (unofficial endpoint, last source: for an unknown ISBN it answers 200 with a 1x1 GIF).
async function fetchCover(isbn, fetchFn) {
  const ol = await getJpeg(fetchFn, `${COVERS}/b/isbn/${isbn}-M.jpg?default=false`, 1);
  if (ol) return ol;
  const isbn10 = toIsbn10(isbn);
  if (!isbn10) return null;
  return getJpeg(fetchFn, `${AMAZON}/images/P/${isbn10}.01.L.jpg`, MIN_COVER);
}

// Book found without an author: ask the other sources (best-effort), the first one that has it wins.
async function authorsFromOthers(isbn, skip, fetchFn) {
  for (const [source, fn] of SOURCES) {
    if (source === skip) continue;
    try {
      const r = await fn(isbn, fetchFn);
      if (r && (r.authors || []).length) return r.authors;
    } catch { /* stays without */ }
  }
  return [];
}

// Language and page count from the sources that have them (SBN does not), until both are known. `skip` is a source
// already asked. `complete` is false if one did not answer: it is worth asking again later.
async function lookupDetails(isbn, fetchFn = fetch, { outcomes = {}, have = {}, skip = '' } = {}) {
  const found = { language: have.language || '', pages: have.pages || '' };
  let complete = true;
  for (const [source, fn] of [['openlibrary', fromOpenLibrary], ['googlebooks', fromGoogleBooks]]) {
    if (source === skip || (found.language && found.pages)) continue;
    try {
      const r = await fn(isbn, fetchFn, { names: false });
      outcomes[source] = r ? 'found' : 'notfound';
      for (const k of ['language', 'pages']) if (r && !found[k]) found[k] = r[k] || '';
    } catch {
      outcomes[source] = 'error';
      complete = false;
    }
  }
  return { ...found, complete: complete || Boolean(found.language && found.pages) };
}

// Tries the sources in order, the first that finds it wins. Returns
// { title, authors, publisher, year, source, cover: Buffer|null } or null if no source finds it
// (or if all of them error/time out).
// `outcomes` (optional, an object) receives the outcome per source: { openlibrary: 'found'|'notfound'|'error', sbn: …, googlebooks: … }; sources
// not queried (the first one found it) are absent.
// `details: true` also asks for language and page count if the source that finds the book lacks them; `detailsChecked`
// tells that there is nothing more to ask.
// `cover: false` skips the cover (genre re-reading). If the source that finds the book gives neither subjects nor Dewey,
// the genre is asked to SBN (best-effort), so no book stays without one.
async function lookup(isbn, fetchFn = fetch, { cover = true, outcomes = {}, details = false } = {}) {
  for (const [source, fn] of SOURCES) {
    let found;
    try { found = await fn(isbn, fetchFn); } catch { outcomes[source] = 'error'; continue; }
    if (!found) { outcomes[source] = 'notfound'; continue; }
    outcomes[source] = 'found';
    if (!(found.subjects || []).length && !found.dewey && source !== 'sbn') {
      try {
        const s = await fromSbn(isbn, fetchFn);
        if (s) { found.subjects = s.subjects; found.dewey = s.dewey; }
      } catch { /* stays without */ }
    }
    if (!(found.authors || []).length) found.authors = await authorsFromOthers(isbn, source, fetchFn);
    if (details) {
      const d = await lookupDetails(isbn, fetchFn, { have: found, skip: source });
      const failed = ['openlibrary', 'googlebooks'].some((s) => outcomes[s] === 'error');
      Object.assign(found, { language: d.language, pages: d.pages, detailsChecked: Boolean(d.language && d.pages) || (d.complete && !failed) });
    }
    return { ...found, source, cover: cover ? await fetchCover(isbn, fetchFn) : null };
  }
  return null;
}

module.exports = { lookup, lookupDetails, fetchCover, toIsbn10 };
