'use strict';
const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { normalize } = require('./lib/isbn');
const { fold, findSameTitle } = require('./lib/titles');
const { createStore } = require('./lib/store');
const { createNotes, MAX_TEXT } = require('./lib/notes');
const { createWishlist } = require('./lib/wishlist');
const { createGoal, isValid: validGoal } = require('./lib/goal');
const { createAuth } = require('./lib/auth');
const { lookup, lookupDetails, fetchCover } = require('./lib/lookup');
const { searchBooksDetailed } = require('./lib/search');
const { classify, MAX_GENRES } = require('./lib/genres');
const { createCoverReader } = require('./lib/coverread');
const { resolveIsbn } = require('./lib/amazon');
const { exportCovers, isJpeg, cleanFields, cleanReading, cleanSeriesNo, toCsv, parseImport } = require('./lib/exporter');

const MAX_BODY = 4096;
const MAX_COVER_UPLOAD = 2 * 1024 * 1024;
const MAX_BULK_BODY = 64 * 1024;
const MAX_IMPORT = 5 * 1024 * 1024;
// key of a book: ISBN-13, or «m» + 12 hex digits for books added by hand without an ISBN
const KEY = '(?:\\d{13}|m[0-9a-f]{12})';
const keyRe = (before, after = '') => new RegExp(`^${before}(${KEY})${after}$`);
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2',
};
const HEADERS = {
  'content-security-policy': "default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'permissions-policy': 'camera=(self)',
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'cache-control': 'no-store',
};

function readConfig(env) {
  let password = env.AUTH_PASSWORD;
  if (!password && env.AUTH_PASSWORD_FILE) password = fs.readFileSync(env.AUTH_PASSWORD_FILE, 'utf8').replace(/\r?\n$/, '');
  if (!password) throw new Error('missing password: set AUTH_PASSWORD or AUTH_PASSWORD_FILE');
  return {
    host: env.LISTEN_HOST || '127.0.0.1',
    port: Number(env.PORT || 8080),
    dataDir: path.resolve(env.DATA_DIR || './data'),
    user: env.AUTH_USER || 'library',
    password,
    claudeBin: env.CLAUDE_BIN || '',
    claudeTimeoutMs: Number(env.CLAUDE_TIMEOUT_MS) || undefined,
  };
}

function createServer({ config, fetchFn = fetch, now = Date.now }) {
  const store = createStore(config.dataDir);
  const notes = createNotes(config.dataDir);
  const goal = createGoal(config.dataDir);
  const wishlist = createWishlist(config.dataDir);
  const auth = createAuth({ user: config.user, password: config.password, now, dataDir: config.dataDir });
  const coversDir = path.join(config.dataDir, 'covers');
  const coverReader = config.claudeBin ? createCoverReader({ bin: config.claudeBin, timeoutMs: config.claudeTimeoutMs }) : null;
  const publicDir = path.join(__dirname, 'public');

  function send(res, status, body, extra = {}) {
    const isJson = typeof body !== 'string' && !Buffer.isBuffer(body);
    res.writeHead(status, { ...HEADERS, ...(isJson ? { 'content-type': 'application/json; charset=utf-8' } : {}), ...extra });
    res.end(isJson ? JSON.stringify(body) : body);
  }

  function token(req) {
    const m = /(?:^|;\s*)sid=([0-9a-f]{64})(?:;|$)/.exec(req.headers.cookie || '');
    return m && m[1];
  }

  function readJson(req, max = MAX_BODY) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > max) { if (size - c.length <= max) reject(Object.assign(new Error('too large'), { status: 413 })); return; }
        chunks.push(c);
      });
      req.on('end', () => {
        if (size > max) return;
        try {
          const v = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
          if (v && typeof v === 'object' && !Array.isArray(v)) resolve(v); else throw new Error('x');
        } catch { reject(Object.assign(new Error('Invalid JSON'), { status: 400 })); }
      });
      req.on('error', reject);
    });
  }

  function readRaw(req, max) {
    return new Promise((resolve, reject) => {
      let size = 0;
      const chunks = [];
      req.on('data', (c) => {
        size += c.length;
        if (size > max) { if (size - c.length <= max) reject(Object.assign(new Error('too large'), { status: 413 })); return; }
        chunks.push(c);
      });
      req.on('end', () => { if (size <= max) resolve(Buffer.concat(chunks)); });
      req.on('error', reject);
    });
  }

  // Looks up the book data and applies it to `book` (lookup:'failed' if not found).
  async function saveCover(book, cover) {
    try {
      await fsp.mkdir(coversDir, { recursive: true, mode: 0o700 });
      await fsp.writeFile(path.join(coversDir, `${book.isbn}.jpg`), cover, { mode: 0o600 });
      book.cover = `${book.isbn}.jpg`;
    } catch { /* no cover */ }
  }

  const lacksDetails = (b) => !b.language || !b.pages;
  // Worth a lookup: an ISBN and data, cover, or (not yet asked) language or page count missing.
  const needsLookup = (b) => /^\d{13}$/.test(b.isbn) && (b.lookup === 'failed' || !b.cover || (lacksDetails(b) && !b.detailsChecked));

  // Language and page count go only into empty fields: what was typed stays.
  function applyDetails(book, found) {
    for (const k of ['language', 'pages']) if (!book[k] && found[k]) book[k] = found[k];
    if (found.detailsChecked) book.detailsChecked = true;
  }

  async function fillBook(book, outcomes = {}, { details = true } = {}) {
    delete book.lookup;
    let found = null;
    try { found = await lookup(book.isbn, fetchFn, { outcomes, details }); } catch { /* treated as not found */ }
    if (!found) { book.lookup = 'failed'; return; }
    Object.assign(book, { title: found.title, authors: found.authors, publisher: found.publisher, year: found.year, source: found.source });
    book.subjects = found.subjects || [];
    book.dewey = found.dewey || '';
    applyDetails(book, found);
    if (!book.genresManual) book.genres = classify(book.subjects, { dewey: book.dewey, title: book.title, description: book.description });
    if (found.cover) await saveCover(book, found.cover);
  }

  // The wish for a book that enters the library: its cover file (same name as the book's) goes to the book.
  async function useWishCover(book, wish) {
    if (book.cover || !wish || !wish.cover) return;
    const name = `${book.isbn}.jpg`;
    try { await fsp.access(path.join(coversDir, name)); book.cover = name; } catch { /* cover missing */ }
  }

  // An unreadable wishlist must not prevent adding a book.
  const wishFailed = (e) => { console.warn(`Wishlist: ${e.message}`); return null; };

  async function addBook(isbn, location) {
    if (await store.get(isbn)) return { status: 200, body: { status: 'exists', book: await store.get(isbn) } };
    const book = { isbn, title: '', authors: [], publisher: '', year: '', cover: null, genres: classify([]), read: false, added: new Date(now()).toISOString() };
    if (location) book.location = location;
    const wish = await wishlist.get(isbn).catch(wishFailed);
    await fillBook(book);
    // what the sources did not give comes from the wish
    if (wish) {
      if (!book.title && wish.title) {
        book.title = wish.title;
        book.genres = classify(book.subjects || [], { dewey: book.dewey, title: book.title });
      }
      if (!(book.authors || []).length) book.authors = wish.authors || [];
      await useWishCover(book, wish);
    }
    if (!(await store.add(book))) return { status: 200, body: { status: 'exists', book: await store.get(isbn) } };
    await wishlist.remove(isbn).catch(wishFailed); // bought: no longer a wish
    return { status: 201, body: { status: 'saved', book } };
  }

  // `known` ({title, authors}, e.g. from a chosen search result) fills what the sources do not give.
  async function addWish(isbn, known = {}) {
    if (await store.get(isbn)) return { status: 409, body: { error: 'It is already in your library' } };
    const have = await wishlist.get(isbn);
    if (have) return { status: 200, body: { status: 'exists', item: have } };
    const item = { isbn, title: '', authors: [], cover: null, added: new Date(now()).toISOString() };
    await fillBook(item, {}, { details: false }); // a wish keeps neither language nor pages
    const title = item.title || known.title || '';
    const authors = (item.authors || []).length ? item.authors : known.authors || [];
    const { cover } = item;
    const wish = { isbn, title, authors, cover, added: item.added };
    if (!(await wishlist.add(wish))) return { status: 200, body: { status: 'exists', item: await wishlist.get(isbn) } };
    return { status: 201, body: { status: 'saved', item: wish } };
  }

  // Retries the lookup of a book saved without data or without a cover.
  // The network takes seconds: the result is merged into the book as it is now, only in empty fields.
  async function retryBook(isbn) {
    const old = await store.get(isbn);
    if (!old) return null;
    const sources = {};
    let found = null;
    let cover = null;
    let details = null;
    if (old.lookup !== 'failed') {
      // data already there: only what is missing is looked up (cover, language, page count)
      if (!old.cover) cover = await fetchCover(isbn, fetchFn);
      if (lacksDetails(old) && !old.detailsChecked) {
        const d = await lookupDetails(isbn, fetchFn, { outcomes: sources, have: old });
        details = { language: d.language, pages: d.pages, detailsChecked: d.complete };
      }
    } else {
      try { found = await lookup(isbn, fetchFn, { outcomes: sources, details: true }); } catch { /* treated as not found */ }
      cover = found && found.cover;
    }
    const saved = await store.update(isbn, async (cur) => {
      const book = { ...cur };
      if (found) {
        for (const k of ['title', 'authors', 'publisher', 'year']) if (!book[k] || !book[k].length) book[k] = found[k];
        Object.assign(book, { source: found.source, subjects: found.subjects || [], dewey: found.dewey || '' });
        if (!book.genresManual) book.genres = classify(book.subjects, { dewey: book.dewey, title: book.title, description: book.description });
        applyDetails(book, found);
        delete book.lookup;
      }
      if (details) applyDetails(book, details);
      if (cover && !book.cover) await saveCover(book, cover);
      return book;
    });
    return saved ? { book: saved, sources } : null;
  }

  // Re-runs classification on books not corrected by hand; looks up subjects only for those without them.
  async function classifyAll() {
    let changed = 0;
    for (const b of await store.list()) {
      if (b.genresManual) continue;
      let subjects = b.subjects;
      let dewey = b.dewey;
      // re-read the source for books with neither subjects nor Dewey (saved before SBN provided the genre)
      if ((!Array.isArray(subjects) || (!subjects.length && !dewey)) && b.lookup !== 'failed' && /^\d{13}$/.test(b.isbn)) {
        try {
          const f = (await lookup(b.isbn, fetchFn, { cover: false })) || {};
          if (Array.isArray(f.subjects)) subjects = f.subjects;
          if (f.dewey) dewey = f.dewey;
        } catch { /* stays as is */ }
      }
      await store.update(b.isbn, (cur) => {
        if (cur.genresManual) return cur;
        const next = { ...cur, genres: classify(subjects, { dewey, title: cur.title, description: cur.description }) };
        if (Array.isArray(subjects)) next.subjects = subjects;
        if (dewey) next.dewey = dewey;
        if (JSON.stringify(next) === JSON.stringify(cur)) return cur;
        changed++;
        return next;
      });
    }
    return changed;
  }

  const sameText = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();

  // Genres from the sources for a book that just got its ISBN; without subjects or Dewey (or an answer) the book stays as is.
  async function sourceGenres(isbn) {
    let found = null;
    try { found = await lookup(isbn, fetchFn, { cover: false }); } catch { /* stays as is */ }
    if (!found || !((found.subjects || []).length || found.dewey)) return null;
    const subjects = found.subjects || [];
    const dewey = found.dewey || '';
    return store.update(isbn, (cur) => (cur.genresManual ? cur : { ...cur, subjects, dewey, genres: classify(subjects, { dewey, title: cur.title, description: cur.description }) }));
  }

  // Book entered by hand: title required, ISBN optional (with one, the sources fill the empty fields); warns if title and authors already exist.
  async function addManual(b) {
    const f = cleanFields(b);
    if (f.error) return { status: 400, body: { error: f.error } };
    const fields = f.fields;
    if (!fields.location) delete fields.location;
    if (!fields.title) return { status: 400, body: { error: 'The title is required' } };
    let isbn = null;
    if (typeof b.isbn === 'string' && b.isbn.trim()) {
      isbn = normalize(b.isbn);
      if (!isbn) return { status: 400, body: { error: 'Invalid ISBN' } };
      const have = await store.get(isbn);
      if (have) return { status: 200, body: { status: 'exists', book: have } };
    }
    const authors = fields.authors || [];
    if (b.force !== true) {
      const dup = (await store.list()).find((x) => sameText(x.title, fields.title) && sameText((x.authors || []).join(', '), authors.join(', ')));
      if (dup) return { status: 409, body: { status: 'duplicate', error: 'A book with the same title and author already exists', book: dup } };
    }
    const book = { isbn: isbn || `m${crypto.randomBytes(6).toString('hex')}`, title: '', authors: [], publisher: '', year: '', cover: null, read: false, manual: true, genres: classify([], { title: fields.title }), ...fields, added: new Date(now()).toISOString() };
    if (isbn) {
      book.lookup = 'failed'; // until a source answers: retryBook then fills only the empty fields
      await useWishCover(book, await wishlist.get(isbn).catch(wishFailed));
    }
    if (!(await store.add(book))) return { status: 200, body: { status: 'exists', book: await store.get(book.isbn) } };
    if (!isbn) return { status: 201, body: { status: 'saved', book } };
    await wishlist.remove(isbn).catch(wishFailed);
    // the book is already saved: a failed lookup must not turn into a failed save
    const filled = await retryBook(isbn).catch((e) => { console.warn(`Lookup after manual add: ${e.message}`); return null; });
    return { status: 201, body: { status: 'saved', book: filled ? filled.book : book } };
  }

  // A book added by hand gets its ISBN: same book under the new key, its cover file renamed with it.
  async function linkIsbn(key, isbn) {
    const wish = await wishlist.get(isbn).catch(wishFailed);
    const target = path.join(coversDir, `${isbn}.jpg`);
    let oldCover = null; // removed only after the book is saved
    let undoCopy = null; // puts the destination file back as it was if the save fails
    let r;
    try {
      r = await store.rekey(key, isbn, async (cur) => {
        const next = { ...cur, isbn };
        // «Look up the data again» asks the sources only for books marked this way, and fills only the empty fields.
        if (!(next.authors || []).length || !next.publisher || !next.year) next.lookup = 'failed';
        if (cur.cover) {
          const source = path.join(coversDir, cur.cover);
          const img = await fsp.readFile(source).catch((e) => { if (e.code === 'ENOENT') return null; throw e; });
          if (img) {
            const before = await fsp.readFile(target).catch((e) => { if (e.code === 'ENOENT') return null; throw e; });
            await fsp.writeFile(`${target}.tmp`, img, { mode: 0o600 });
            await fsp.rename(`${target}.tmp`, target);
            undoCopy = () => (before ? fsp.writeFile(target, before, { mode: 0o600 }) : fsp.rm(target, { force: true }));
            oldCover = source;
            next.cover = `${isbn}.jpg`;
            next.coverSource = 'user'; // cannot be fetched online for sure: stays in the covers backup
          } else {
            next.cover = null;
            delete next.coverSource;
          }
        }
        await useWishCover(next, wish);
        return next;
      });
    } catch (e) {
      if (undoCopy) await undoCopy().catch((err) => console.warn(`Cover not put back: ${err.message}`));
      throw e;
    }
    if (r.missing) return { status: 404, body: { error: 'Not found' } };
    if (r.exists) return { status: 409, body: { error: 'This ISBN is already in your library', book: r.exists } };
    if (oldCover) await fsp.rm(oldCover, { force: true }).catch((e) => console.warn(`Old cover not removed: ${e.message}`));
    await wishlist.remove(isbn).catch(wishFailed); // owned: no longer a wish
    const withGenres = await sourceGenres(isbn).catch((e) => { console.warn(`Genres after adding the ISBN: ${e.message}`); return null; });
    return { status: 200, body: { book: withGenres || r.book } };
  }

  // Text search (ignoring accents and case) on title, authors and ISBN.
  function matches(book, q) {
    const hay = fold([book.title, ...(book.authors || []), book.isbn, book.series, book.location].join(' '));
    return fold(q).split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
  }

  // Last deleted group, in memory only: 60 seconds to restore it (covers included).
  const UNDO_MS = 60000;
  let lastDeleted = null;
  let lastWishRemoved = null; // last removed wish, with position and cover
  async function rememberDeleted(gone) {
    const items = [];
    for (const book of gone) {
      let cover = null;
      if (book.cover) {
        const f = path.join(coversDir, book.cover);
        try { cover = await fsp.readFile(f); } catch { /* cover missing */ }
        await fsp.rm(f, { force: true });
      }
      items.push({ book, cover });
    }
    lastDeleted = items.length ? { items, at: now() } : null;
  }

  // Books of a daily copy whose ISBN is not in the library now; null if there is no copy of that date.
  async function missingFrom(date) {
    const copy = await store.backupBooks(date).catch((e) => {
      console.warn(`Daily copy unreadable: ${e.message}`);
      throw Object.assign(new Error('That copy cannot be read'), { status: 500 });
    });
    if (!copy) return null;
    const owned = await store.list();
    const seen = new Set(owned.map((b) => b.isbn));
    const isKey = keyRe('');
    const missing = [];
    for (const b of copy) {
      if (!b || typeof b.isbn !== 'string' || !isKey.test(b.isbn) || seen.has(b.isbn)) continue;
      seen.add(b.isbn);
      missing.push(b);
    }
    return { missing, owned };
  }

  // A book taken from a copy keeps its fields; a cover whose file is gone is emptied, so it can be fetched again.
  async function fromCopy(old, wish) {
    const book = { ...old };
    const name = `${book.isbn}.jpg`;
    if (book.cover !== name || !(await fsp.access(path.join(coversDir, name)).then(() => true, () => false))) {
      book.cover = null;
      delete book.coverSource;
      await useWishCover(book, wish);
    }
    return book;
  }

  async function api(req, res, url) {
    const p = url.pathname;
    if (req.method === 'GET' && p === '/api/auth/status') return send(res, 200, { authenticated: auth.valid(token(req)), coverRead: Boolean(coverReader) });
    if (req.method === 'POST' && p === '/api/login') {
      const b = await readJson(req);
      const r = auth.login(String(b.user ?? config.user), String(b.password ?? ''));
      if (r.error === 'troppi') return send(res, 429, { error: 'Too many attempts, try again later' });
      if (r.error) return send(res, 401, { error: 'Wrong credentials' });
      return send(res, 200, { ok: true }, { 'set-cookie': `sid=${r.token}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=${auth.maxAge}` });
    }
    if (!auth.valid(token(req))) return send(res, 401, { error: 'Sign-in required' });
    if (req.method === 'POST' && p === '/api/logout') {
      auth.logout(token(req));
      return send(res, 200, { ok: true }, { 'set-cookie': 'sid=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0' });
    }
    if (p === '/api/notes' && req.method === 'GET') return send(res, 200, await notes.get());
    if (p === '/api/notes' && req.method === 'PUT') {
      const b = await readJson(req, 4 * MAX_TEXT);
      if (typeof b.text !== 'string' || b.text.length > MAX_TEXT || !Number.isInteger(b.rev)) return send(res, 400, { error: 'Invalid notes' });
      return send(res, 200, await notes.put(b.text, b.rev, new Date(now()).toISOString()));
    }
    if (p === '/api/goal' && req.method === 'GET') return send(res, 200, await goal.get());
    if (p === '/api/goal' && req.method === 'PUT') {
      const b = await readJson(req);
      if (!validGoal(b.goal)) return send(res, 400, { error: 'The goal is a whole number from 1 to 999' });
      return send(res, 200, await goal.put(b.goal));
    }
    if (p === '/api/wishlist' && req.method === 'GET') return send(res, 200, await wishlist.list());
    if (p === '/api/wishlist' && req.method === 'POST') {
      const b = await readJson(req);
      const isbn = normalize(b.isbn);
      if (!isbn) return send(res, 400, { error: 'Invalid ISBN' });
      const f = cleanFields({ ...('title' in b && { title: b.title }), ...('authors' in b && { authors: b.authors }) });
      if (f.error) return send(res, 400, { error: f.error });
      const r = await addWish(isbn, f.fields);
      return send(res, r.status, r.body);
    }
    if (p === '/api/wishlist/amazon' && req.method === 'POST') {
      const found = await resolveIsbn((await readJson(req)).text, fetchFn);
      if (!found.isbn) return send(res, found.status, { error: found.error });
      const r = await addWish(found.isbn);
      return send(res, r.status, r.body);
    }
    if (p === '/api/wishlist/restore' && req.method === 'POST') {
      const last = lastWishRemoved;
      if (!last || now() - last.at > UNDO_MS) { lastWishRemoved = null; return send(res, 404, { error: 'Nothing to restore' }); }
      if (await store.get(last.item.isbn)) return send(res, 409, { error: 'It is already in your library' });
      const index = await wishlist.restore(last.item, last.index);
      if (index === false) return send(res, 409, { error: 'It is already on your wishlist' });
      lastWishRemoved = null;
      if (last.cover && last.item.cover) {
        await fsp.mkdir(coversDir, { recursive: true, mode: 0o700 });
        await fsp.writeFile(path.join(coversDir, last.item.cover), last.cover, { mode: 0o600 });
      }
      return send(res, 200, { item: last.item, index });
    }
    const wd = /^\/api\/wishlist\/([\d-]{10,17}|\d{9}X)$/.exec(p);
    if (req.method === 'DELETE' && wd) {
      const isbn = normalize(wd[1]);
      const info = {};
      const gone = isbn && (await wishlist.remove(isbn, info));
      if (!gone) return send(res, 404, { error: 'Not found' });
      let cover = null;
      if (gone.cover && !(await store.get(isbn))) {
        const f = path.join(coversDir, gone.cover);
        try { cover = await fsp.readFile(f); } catch { /* cover missing */ }
        await fsp.rm(f, { force: true });
      }
      lastWishRemoved = { item: gone, index: info.index, cover, at: now() };
      return send(res, 200, { ok: true });
    }
    if (req.method === 'GET' && p === '/api/backups') return send(res, 200, { dates: await store.backupDates() });
    const copy = /^\/api\/backups\/(\d{4}-\d{2}-\d{2})(\/restore)?$/.exec(p);
    if (copy && req.method === (copy[2] ? 'POST' : 'GET')) {
      let isbns = null;
      if (copy[2]) {
        isbns = (await readJson(req, MAX_BULK_BODY)).isbns;
        if (!Array.isArray(isbns) || !isbns.length || isbns.length > 1000 || isbns.some((k) => typeof k !== 'string' || !keyRe('').test(k))) return send(res, 400, { error: 'Invalid books' });
      }
      const found = await missingFrom(copy[1]);
      if (!found) return send(res, 404, { error: 'There is no copy of that date' });
      if (!isbns) {
        const books = found.missing.map((b) => {
          const title = String(b.title || '');
          const authors = Array.isArray(b.authors) ? b.authors.filter((a) => typeof a === 'string') : [];
          return { isbn: b.isbn, title, authors, sameTitle: findSameTitle(found.owned, { isbn: b.isbn, title, authors }).length > 0 };
        });
        return send(res, 200, { books });
      }
      const wanted = new Set(isbns);
      const list = [];
      for (const b of found.missing) if (wanted.has(b.isbn)) list.push(await fromCopy(b, await wishlist.get(b.isbn).catch(wishFailed)));
      const r = await store.addMissing(list);
      for (const b of r.added) await wishlist.remove(b.isbn).catch(wishFailed); // owned: no longer a wish
      return send(res, 200, { books: r.added });
    }
    if (req.method === 'GET' && p === '/api/books') {
      const q = (url.searchParams.get('q') || '').slice(0, 100);
      const all = await store.list();
      return send(res, 200, q.trim() ? all.filter((x) => matches(x, q)) : all);
    }
    if (req.method === 'GET' && p === '/api/books/export') {
      const format = url.searchParams.get('format');
      if (format === 'covers') {
        const day = new Date(now()).toISOString().slice(0, 10);
        const info = url.searchParams.has('info');
        const asked = url.searchParams.get('part');
        const part = asked === null ? 1 : Number(asked);
        const out = await exportCovers(await store.list(), (b) => fsp.readFile(path.join(coversDir, `${b.isbn}.jpg`)), { maxBytes: MAX_IMPORT - 64 * 1024, maxImage: MAX_COVER_UPLOAD, part: info ? 0 : part });
        if (info) return send(res, 200, { parts: out.counts, unreadable: out.unreadable });
        // with no covers there is still one (empty) file
        const parts = out.counts.length || 1;
        // never hand out the first part as if it were the whole backup
        if (asked === null && parts > 1) return send(res, 400, { error: `The covers are in ${parts} files: ask for each part` });
        if (!Number.isInteger(part) || part < 1 || part > parts) return send(res, 400, { error: 'Invalid part' });
        const name = parts > 1 ? `covers-${day}-${part}of${parts}` : `covers-${day}`;
        return send(res, 200, JSON.stringify({ covers: out.covers }) + '\n', { 'content-disposition': `attachment; filename="${name}.json"`, 'content-type': 'application/json; charset=utf-8' });
      }
      if (format !== 'json' && format !== 'csv') return send(res, 400, { error: 'Invalid format' });
      const all = await store.list();
      const day = new Date(now()).toISOString().slice(0, 10);
      const disposition = { 'content-disposition': `attachment; filename="library-${day}.${format}"` };
      if (format === 'json') {
        const out = { books: all, wishlist: await wishlist.list() };
        // an unreadable notes or goal file must not prevent saving the books
        const skip = (what) => (e) => { console.warn(`Export without ${what}: ${e.message}`); };
        const text = (await notes.get().catch(skip('notes')))?.text;
        const target = (await goal.get().catch(skip('goal')))?.goal;
        if (text) out.notes = text;
        if (target) out.goal = target;
        return send(res, 200, JSON.stringify(out, null, 2) + '\n', { ...disposition, 'content-type': 'application/json; charset=utf-8' });
      }
      return send(res, 200, toCsv(all), { ...disposition, 'content-type': 'text/csv; charset=utf-8' });
    }
    if (req.method === 'POST' && p === '/api/books/import') {
      const text = (await readRaw(req, MAX_IMPORT)).toString('utf8');
      let parsed = null;
      try { parsed = JSON.parse(text); } catch { /* parseImport reports it */ }
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && parsed.covers && typeof parsed.covers === 'object' && !Array.isArray(parsed.covers) && !('books' in parsed)) {
        const entries = Object.entries(parsed.covers).slice(0, 5000);
        const images = new Map();
        for (const [key, enc] of entries) {
          const img = typeof enc === 'string' && keyRe('').test(key) ? Buffer.from(enc, 'base64') : null;
          if (img && img.length <= MAX_COVER_UPLOAD && isJpeg(img)) images.set(key, img);
        }
        // the file name comes from the ISBN of the book already in the library, never from the file
        const { updated } = await store.bulk([...images.keys()], async (cur) => {
          if (cur.cover) return undefined;
          const next = { ...cur };
          await saveCover(next, images.get(cur.isbn));
          return next.cover ? { ...next, coverSource: 'user' } : undefined;
        });
        return send(res, 200, { covers: updated.length, skipped: entries.length - updated.length });
      }
      const r = parseImport(text);
      if (r.error) return send(res, 400, { error: r.error });
      const added = (await store.addMissing(r.books)).added.length;
      let wishlistAdded = 0;
      for (const w of r.wishlist) if (!(await store.get(w.isbn)) && (await wishlist.add(w))) wishlistAdded++;
      // a damaged file on the server stays as is: the books have already been imported
      const failed = (e) => { console.warn(`Import: ${e.message}`); return 'failed'; };
      const out = { added, skipped: r.books.length - added, invalid: r.invalid, wishlistAdded };
      const n = r.notes === undefined ? null : await notes.restore(r.notes, new Date(now()).toISOString()).catch(failed);
      const g = r.goal === undefined ? null : await goal.restore(r.goal).catch(failed);
      if (n) out.notes = n;
      if (g) out.goal = g;
      return send(res, 200, out);
    }
    if (req.method === 'POST' && p === '/api/books') {
      const body = await readJson(req);
      if (body.manual === true) {
        const r = await addManual(body);
        return send(res, r.status, r.body);
      }
      const isbn = normalize(body.isbn);
      if (!isbn) return send(res, 400, { error: 'Invalid ISBN' });
      // optional location for the new book; a book already there is not moved
      const f = cleanFields('location' in body ? { location: body.location } : {});
      if (f.error) return send(res, 400, { error: f.error });
      const r = await addBook(isbn, f.fields.location);
      return send(res, r.status, r.body);
    }
    if (req.method === 'POST' && p === '/api/books/lookup-failed') {
      const out = [];
      for (const b of await store.list()) if (needsLookup(b)) { const r = await retryBook(b.isbn); if (r) out.push(r.book); }
      return send(res, 200, { retried: out.length, found: out.filter((b) => b.lookup !== 'failed').length, books: out });
    }
    if (req.method === 'POST' && p === '/api/books/classify') {
      const changed = await classifyAll();
      return send(res, 200, { changed, books: await store.list() });
    }
    if (req.method === 'POST' && p === '/api/books/restore') {
      const last = lastDeleted;
      if (!last || now() - last.at > UNDO_MS) { lastDeleted = null; return send(res, 404, { error: 'Nothing to restore' }); }
      const r = await store.addMissing(last.items.map((i) => i.book));
      if (!r.added.length) return send(res, 409, { error: 'The book is already in the library' });
      lastDeleted = null;
      await fsp.mkdir(coversDir, { recursive: true, mode: 0o700 });
      for (const i of last.items) if (i.cover && r.added.includes(i.book)) await fsp.writeFile(path.join(coversDir, i.book.cover), i.cover, { mode: 0o600 });
      return send(res, 200, { books: r.added, skipped: r.skipped });
    }
    if (req.method === 'POST' && p === '/api/books/bulk') {
      const b = await readJson(req, MAX_BULK_BODY);
      if (!Array.isArray(b.isbns) || !b.isbns.length || b.isbns.length > 1000 || b.isbns.some((k) => typeof k !== 'string' || !keyRe('').test(k))) return send(res, 400, { error: 'Invalid books' });
      if (!['read', 'unread', 'addGenre', 'setLocation', 'delete'].includes(b.action)) return send(res, 400, { error: 'Invalid action' });
      let genre = '';
      if (b.action === 'addGenre') {
        genre = typeof b.value === 'string' ? b.value.trim().slice(0, 40) : '';
        if (!genre || genre === 'Altro' || genre === 'Senza genere') return send(res, 400, { error: 'Invalid genre' });
      }
      let location = '';
      if (b.action === 'setLocation') {
        const f = cleanFields({ location: b.value }); // null or '' removes it; a missing value is refused
        if (f.error) return send(res, 400, { error: f.error });
        location = f.fields.location;
      }
      const today = new Date(now()).toISOString().slice(0, 10);
      const change = {
        read: (x) => (x.read ? undefined : { ...x, read: true, ...(x.readAt ? {} : { readAt: today }) }),
        unread: (x) => (x.read ? { ...x, read: false } : undefined),
        addGenre: (x) => {
          const g = Array.isArray(x.genres) ? x.genres : [];
          return g.includes(genre) || g.length >= MAX_GENRES ? undefined : { ...x, genres: [...g, genre], genresManual: true };
        },
        setLocation: (x) => {
          if ((x.location || '') === location) return undefined;
          const next = { ...x, location };
          if (!location) delete next.location;
          return next;
        },
        delete: () => null,
      }[b.action];
      const r = await store.bulk(b.isbns, change);
      if (r.removed.length) await rememberDeleted(r.removed);
      const done = r.updated.length + r.removed.length;
      return send(res, 200, { updated: r.updated.map((x) => x.isbn), removed: r.removed.map((x) => x.isbn), books: r.updated, done, failed: r.missing.length, unchanged: r.skipped.length });
    }
    const link = /^\/api\/books\/(m[0-9a-f]{12})\/isbn$/.exec(p); // only books without an ISBN
    if (req.method === 'POST' && link) {
      const isbn = normalize((await readJson(req)).isbn);
      if (!isbn) return send(res, 400, { error: 'Invalid ISBN' });
      const r = await linkIsbn(link[1], isbn);
      return send(res, r.status, r.body);
    }
    const lk = /^\/api\/books\/(\d{13})\/lookup$/.exec(p); // only with an ISBN
    if (req.method === 'POST' && lk) {
      const r = await retryBook(lk[1]);
      return r ? send(res, 200, r) : send(res, 404, { error: 'Not found' });
      }
    if (req.method === 'GET' && p === '/api/search') {
      const title = (url.searchParams.get('title') || '').trim().slice(0, 200);
      const author = (url.searchParams.get('author') || '').trim().slice(0, 200);
      if (!title && !author) return send(res, 400, { error: 'A title or an author is required' });
      try { const r = await searchBooksDetailed(title, author, fetchFn); return send(res, 200, { candidates: r.results, failed: r.failed }); } catch { return send(res, 200, { candidates: [], failed: ['openlibrary', 'sbn', 'googlebooks'] }); }
    }
    const one = /^\/api\/(books|lookup)\/([^/]{1,40})$/.exec(p);
    if (req.method === 'GET' && one) {
      let raw = one[2];
      try { raw = decodeURIComponent(raw); } catch { /* stays raw, invalid */ }
      const isbn = one[1] === 'books' && /^m[0-9a-f]{12}$/.test(raw) ? raw : normalize(raw);
      if (!isbn) return send(res, 400, { error: 'Invalid ISBN' });
      if (one[1] === 'books') {
        const book = await store.get(isbn);
        return book ? send(res, 200, book) : send(res, 404, { error: 'Not found' });
      }
      // Preview from the sources for a book not in the library: no writes, never an error.
      // `sameTitle` lists the owned books with that title under another ISBN.
      try {
        const found = await lookup(isbn, fetchFn);
        if (found) {
          const sameTitle = findSameTitle(await store.list(), { isbn, title: found.title, authors: found.authors })
            .map((b) => ({ isbn: b.isbn, title: b.title, publisher: b.publisher || '', year: b.year || '', edition: b.edition || '' }));
          return send(res, 200, { isbn, title: found.title, authors: found.authors, genres: classify(found.subjects, { dewey: found.dewey, title: found.title }), sameTitle });
        }
      } catch { /* same answer as not found */ }
      return send(res, 200, { isbn, title: '', authors: [], sameTitle: [] });
    }
    const pt = keyRe('\\/api\\/books\\/').exec(p);
    if (req.method === 'PATCH' && pt) {
      const b = await readJson(req);
      const patch = {};
      if ('read' in b) {
        if (typeof b.read !== 'boolean') return send(res, 400, { error: 'Invalid status' });
        patch.read = b.read;
      }
      if ('genres' in b) {
        if (!Array.isArray(b.genres) || b.genres.length > MAX_GENRES || b.genres.some((g) => typeof g !== 'string')) return send(res, 400, { error: 'Invalid genres' });
        patch.genres = [...new Set(b.genres.map((g) => g.trim().slice(0, 40)).filter((g) => g && g !== 'Altro' && g !== 'Senza genere'))];
        patch.genresManual = true;
      }
      const f = cleanFields(b);
      if (f.error) return send(res, 400, { error: f.error });
      Object.assign(patch, f.fields);
      const rd = cleanReading(b);
      if (rd.error) return send(res, 400, { error: rd.error });
      Object.assign(patch, rd.set);
      const sn = cleanSeriesNo(b);
      if (sn.error) return send(res, 400, { error: sn.error });
      if ('value' in sn) patch.seriesNo = sn.value;
      if (!Object.keys(patch).length && !rd.unset.length) return send(res, 400, { error: 'Invalid status' });
      const book = await store.update(pt[1], (cur) => {
        const next = { ...cur, ...patch };
        for (const k of rd.unset) delete next[k];
        if (!next.location) delete next.location;
        if (next.seriesNo == null) delete next.seriesNo;
        return next;
      });
      return book ? send(res, 200, { book }) : send(res, 404, { error: 'Not found' });
    }
    if (req.method === 'POST' && p === '/api/cover-read') {
      if (!coverReader) return send(res, 404, { error: 'Reading not available' });
      const img = await readRaw(req, MAX_COVER_UPLOAD);
      if (img.length < 4 || img[0] !== 0xff || img[1] !== 0xd8 || img[2] !== 0xff) return send(res, 400, { error: 'Invalid image (a JPEG is required)' });
      try { return send(res, 200, await coverReader.read(img)); } catch (e) { return send(res, e.status || 502, { error: e.status ? e.message : 'Cannot read the cover' }); }
    }
    const cv = keyRe('\\/api\\/books\\/', '\\/cover').exec(p);
    if (req.method === 'PUT' && cv) {
      const img = await readRaw(req, MAX_COVER_UPLOAD);
      if (img.length < 4 || img[0] !== 0xff || img[1] !== 0xd8 || img[2] !== 0xff) return send(res, 400, { error: 'Invalid image (a JPEG is required)' });
      let failed = false;
      const book = await store.update(cv[1], async (cur) => {
        const next = { ...cur, cover: null };
        await saveCover(next, img);
        if (!next.cover) { failed = true; return cur; }
        return { ...next, coverSource: 'user' };
      });
      if (failed) return send(res, 500, { error: 'Cover not saved' });
      return book ? send(res, 200, { book }) : send(res, 404, { error: 'Not found' });
    }
    const m = /^\/api\/books\/([\d-]{10,17}|\d{9}X|m[0-9a-f]{12})$/.exec(p);
    if (req.method === 'DELETE' && m) {
      const isbn = /^m/.test(m[1]) ? m[1] : normalize(m[1]);
      const gone = isbn && (await store.remove(isbn));
      if (!gone) return send(res, 404, { error: 'Not found' });
      await rememberDeleted([gone]);
      return send(res, 200, { ok: true });
    }
    return send(res, 404, { error: 'Not found' });
  }

  async function handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const p = url.pathname;
    if (p.startsWith('/api/')) return api(req, res, url);
    if (req.method !== 'GET') return send(res, 405, 'Method not allowed');
    const cover = keyRe('\\/covers\\/', '\\.jpg').exec(p);
    if (cover) {
      if (!auth.valid(token(req))) return send(res, 401, 'Sign-in required');
      let img;
      try { img = await fsp.readFile(path.join(coversDir, `${cover[1]}.jpg`)); } catch { return send(res, 404, 'Not found'); }
      // The phone may keep covers, but asks every time (session check above): unchanged ones cost an empty 304.
      const etag = `"${crypto.createHash('sha256').update(img).digest('base64url')}"`;
      const extra = { 'cache-control': 'private, no-cache', etag };
      const known = (req.headers['if-none-match'] || '').split(',').map((v) => v.trim().replace(/^W\//, ''));
      if (known.includes(etag)) return send(res, 304, '', extra);
      return send(res, 200, img, { ...extra, 'content-type': 'image/jpeg' });
    }
    // Login screen logo: the one in the data dir (personal, outside the repo) if present, otherwise the emblem.
    if (p === '/logo') {
      for (const [f, type] of [['logo.png', 'image/png'], ['logo.jpg', 'image/jpeg']]) {
        try { return send(res, 200, await fsp.readFile(path.join(config.dataDir, f)), { 'content-type': type }); } catch { /* next one */ }
      }
      return send(res, 200, await fsp.readFile(path.join(publicDir, 'emblem.png')), { 'content-type': 'image/png' });
    }
    // Build files (frontend/, Vite): hashed files live in /assets/ and never change.
    const asset = /^\/assets\/([A-Za-z0-9_.-]+\.(?:css|js|woff2|svg|png))$/.exec(p);
    const name = asset ? `assets/${asset[1]}` : p.slice(1);
    const isFile = asset || /^[a-z0-9-]+\.(html|css|js|webmanifest|png|svg)$/.test(name);
    // App addresses (/libreria, /libro/123…): same page, the router picks the screen.
    if (!isFile && !path.extname(p)) return fsp.readFile(path.join(publicDir, 'index.html')).then((b) => send(res, 200, b, { 'content-type': TYPES['.html'] }), () => send(res, 404, 'Not found'));
    if (!isFile) return send(res, 404, 'Not found');
    const extra = { 'content-type': TYPES[path.extname(name)], ...(asset ? { 'cache-control': 'public, max-age=31536000, immutable' } : {}) };
    try { return send(res, 200, await fsp.readFile(path.join(publicDir, name)), extra); } catch { return send(res, 404, 'Not found'); }
  }

  return http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      if (!res.headersSent) send(res, e.status || 500, { error: e.status ? e.message : 'Internal error' });
      else res.end();
    });
  });
}

module.exports = { createServer, readConfig };

if (require.main === module) {
  const config = readConfig(process.env);
  createServer({ config }).listen(config.port, config.host, () => {
    console.log(`library listening on ${config.host}:${config.port}`);
  });
}
