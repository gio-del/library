'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer, readConfig } = require('../server');

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
const json = (o, status = 200) => new Response(JSON.stringify(o), { status });

// Fake Open Library: 9780306406157 found, 9780804429573 not found, 9781234567897 timeout.
function fakeFetch(url) {
  const u = String(url);
  if (u.includes('9781234567897')) return Promise.reject(new DOMException('timeout', 'TimeoutError'));
  if (u.includes('/isbn/9780306406157.json')) return json({ title: 'Titolo <b>', authors: [{ key: '/authors/OL1A' }], publishers: ['Ed'], publish_date: 'March 3, 1999' });
  if (u.includes('/authors/OL1A.json')) return json({ name: 'Ada Rossi' });
  if (u.includes('covers.openlibrary.org') && u.includes('9780306406157')) return new Response(JPEG, { status: 200 });
  return new Response('', { status: 404 });
}

async function start(t, fetchFn = fakeFetch) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-srv-'));
  const config = readConfig({ DATA_DIR: dataDir, AUTH_PASSWORD: 'segreto', PORT: '0' });
  const server = createServer({ config, fetchFn });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (method, p, body, cookie) => fetch(base + p, {
    method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body),
  });
  const login = async () => (await call('POST', '/api/login', { password: 'segreto' })).headers.get('set-cookie').split(';')[0];
  return { call, login, dataDir, base };
}

test('the configuration refuses to start without a password and listens locally', () => {
  assert.throws(() => readConfig({}), /password/);
  assert.strictEqual(readConfig({ AUTH_PASSWORD: 'x' }).host, '127.0.0.1');
});

test('API and covers without session: 401; status is public', async (t) => {
  const { call } = await start(t);
  assert.strictEqual((await call('GET', '/api/auth/status')).status, 200);
  for (const [m, p] of [['GET', '/api/books'], ['POST', '/api/books'], ['DELETE', '/api/books/9780306406157'], ['GET', '/covers/9780306406157.jpg']]) {
    assert.strictEqual((await call(m, p, m === 'POST' ? { isbn: '9780306406157' } : undefined)).status, 401, `${m} ${p}`);
  }
});

test('covers: kept by the phone and revalidated with an ETag', async (t) => {
  const { call, login, base } = await start(t);
  const c = await login();
  await call('POST', '/api/books', { isbn: '9780306406157' }, c);
  const get = (etag, cookie = c) => fetch(`${base}/covers/9780306406157.jpg`, { headers: { ...(cookie ? { cookie } : {}), ...(etag ? { 'if-none-match': etag } : {}) } });
  const first = await get();
  const etag = first.headers.get('etag');
  assert.strictEqual(first.status, 200);
  assert.match(etag, /^"[\w-]+"$/);
  assert.strictEqual(first.headers.get('cache-control'), 'private, no-cache');
  for (const sent of [etag, `W/${etag}`, `"other", ${etag}`]) {
    const same = await get(sent);
    assert.strictEqual(same.status, 304, sent);
    assert.strictEqual(same.headers.get('etag'), etag);
    assert.strictEqual(same.headers.get('cache-control'), 'private, no-cache');
    assert.strictEqual((await same.arrayBuffer()).byteLength, 0);
  }
  const signedOut = await get(etag, null);
  assert.strictEqual(signedOut.status, 401);
  assert.strictEqual(signedOut.headers.get('cache-control'), 'no-store');
  const replaced = Buffer.from([0xff, 0xd8, 0xff, 0x00, 0xff, 0xd9]);
  assert.strictEqual((await fetch(`${base}/api/books/9780306406157/cover`, { method: 'PUT', headers: { cookie: c, 'content-type': 'image/jpeg' }, body: replaced })).status, 200);
  const after = await get(etag);
  assert.strictEqual(after.status, 200);
  assert.notStrictEqual(after.headers.get('etag'), etag);
  assert.deepStrictEqual(Buffer.from(await after.arrayBuffer()), replaced);
  assert.strictEqual((await call('GET', '/api/books', undefined, c)).headers.get('cache-control'), 'no-store');
});

test('login: wrong password 401, secure cookie, attempt limit, logout', async (t) => {
  const { call } = await start(t);
  const ok = await call('POST', '/api/login', { password: 'segreto' });
  assert.strictEqual(ok.status, 200);
  const cookie = ok.headers.get('set-cookie');
  assert.match(cookie, /HttpOnly/); assert.match(cookie, /Secure/); assert.match(cookie, /SameSite=Strict/);
  const sid = cookie.split(';')[0];
  assert.strictEqual((await call('GET', '/api/books', undefined, sid)).status, 200);
  await call('POST', '/api/logout', undefined, sid);
  assert.strictEqual((await call('GET', '/api/books', undefined, sid)).status, 401);
  for (let i = 0; i < 5; i++) assert.strictEqual((await call('POST', '/api/login', { password: 'no' })).status, 401);
  assert.strictEqual((await call('POST', '/api/login', { password: 'segreto' })).status, 429);
});

test('POST book: found (with cover), duplicate, invalid ISBN, not found, timeout', async (t) => {
  const { call, login, dataDir } = await start(t);
  const c = await login();
  let r = await call('POST', '/api/books', { isbn: '0-306-40615-2' }, c);
  assert.strictEqual(r.status, 201);
  let b = (await r.json()).book;
  assert.deepStrictEqual([b.isbn, b.title, b.authors, b.publisher, b.year, b.cover], ['9780306406157', 'Titolo <b>', ['Ada Rossi'], 'Ed', '1999', '9780306406157.jpg']);
  assert.ok(fs.existsSync(path.join(dataDir, 'covers', '9780306406157.jpg')));
  assert.strictEqual((await call('GET', '/covers/9780306406157.jpg', undefined, c)).status, 200);

  r = await call('POST', '/api/books', { isbn: '9780306406157' }, c);
  assert.deepStrictEqual([r.status, (await r.json()).status], [200, 'exists']);

  assert.strictEqual((await call('POST', '/api/books', { isbn: '9780306406158' }, c)).status, 400);

  for (const isbn of ['9780804429573', '9781234567897']) {
    r = await call('POST', '/api/books', { isbn }, c);
    assert.strictEqual(r.status, 201);
    b = (await r.json()).book;
    assert.deepStrictEqual([b.isbn, b.lookup, b.title], [isbn, 'failed', '']);
  }
  assert.strictEqual((await (await call('GET', '/api/books', undefined, c)).json()).length, 3);

  r = await call('DELETE', '/api/books/9780306406157', undefined, c);
  assert.strictEqual(r.status, 200);
  assert.ok(!fs.existsSync(path.join(dataDir, 'covers', '9780306406157.jpg')));
  assert.strictEqual((await call('DELETE', '/api/books/9780306406157', undefined, c)).status, 404);
});

test('request too large: 413; static pages with CSP', async (t) => {
  const { call, login } = await start(t);
  const c = await login();
  assert.strictEqual((await call('POST', '/api/books', { isbn: 'x'.repeat(10000) }, c)).status, 413);
  const home = await call('GET', '/');
  assert.strictEqual(home.status, 200);
  assert.match(home.headers.get('content-security-policy'), /default-src 'self'/);
  assert.match(home.headers.get('content-security-policy'), /img-src 'self' blob:;/); // the photo to crop is a blob: URL (#65)
  assert.strictEqual((await call('GET', '/../server.js')).status, 404);
});

test('installable app: manifest, icons and sw.js without session; the rest stays closed', async (t) => {
  const { call } = await start(t);
  const res = await call('GET', '/manifest.webmanifest');
  assert.strictEqual(res.status, 200);
  assert.match(res.headers.get('content-type'), /^application\/manifest\+json/);
  const m = await res.json();
  assert.strictEqual(m.name, 'Library');
  assert.strictEqual(m.start_url, '/');
  assert.strictEqual(m.display, 'standalone');
  for (const size of ['192x192', '512x512']) {
    for (const purpose of ['any', 'maskable']) {
      const icon = m.icons.find((i) => i.sizes === size && i.purpose === purpose);
      assert.ok(icon, `${size} ${purpose}`);
      const r = await call('GET', icon.src);
      assert.strictEqual(r.status, 200, icon.src);
      assert.strictEqual(r.headers.get('content-type'), 'image/png');
      assert.deepStrictEqual([...Buffer.from(await r.arrayBuffer()).subarray(1, 4)], [0x50, 0x4e, 0x47]);
    }
  }
  assert.strictEqual(m.theme_color, '#492151');
  assert.strictEqual((await call('GET', '/emblem.png')).headers.get('content-type'), 'image/png');
  assert.strictEqual((await call('GET', '/sw.js')).status, 200);
  assert.strictEqual((await call('GET', '/offline.html')).status, 200);
  // every file the service worker caches must exist, or it does not install at all
  const sw = await (await call('GET', '/sw.js')).text();
  const cached = [.../const FILES = \[(.*)\];/.exec(sw)[1].matchAll(/'([^']+)'/g)].map((x) => x[1]);
  assert.ok(cached.includes('/offline.js'));
  for (const f of cached) assert.strictEqual((await call('GET', f)).status, 200, f);
  assert.strictEqual((await call('GET', '/api/books')).status, 401);
  assert.strictEqual((await call('GET', '/covers/9780306406157.jpg')).status, 401);
  for (const p of ['/package.json', '/server.js', '/icon.gif', '/../server.js', '/Icon-192.png']) {
    assert.strictEqual((await call('GET', p)).status, 404, p);
  }
});

test('logo: without session; the one in the data dir if present (png before jpg), otherwise the emblem', async (t) => {
  const { call, dataDir } = await start(t);
  const emblem = fs.readFileSync(path.join(__dirname, '..', 'public', 'emblem.png'));
  const get = async () => { const r = await call('GET', '/logo'); return [r.status, r.headers.get('content-type'), Buffer.from(await r.arrayBuffer())]; };
  assert.deepStrictEqual(await get(), [200, 'image/png', emblem]);
  fs.writeFileSync(path.join(dataDir, 'logo.jpg'), JPEG);
  assert.deepStrictEqual(await get(), [200, 'image/jpeg', JPEG]);
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
  fs.writeFileSync(path.join(dataDir, 'logo.png'), png);
  assert.deepStrictEqual(await get(), [200, 'image/png', png]);
  assert.strictEqual((await call('GET', '/logo.jpg')).status, 404);
  assert.strictEqual((await call('POST', '/logo')).status, 405);
});

test('GET book and preview: present, equivalent ISBN-10, missing, invalid, without session; no writes', async (t) => {
  const { call, login, dataDir } = await start(t);
  assert.strictEqual((await call('GET', '/api/books/9780306406157')).status, 401);
  assert.strictEqual((await call('GET', '/api/lookup/9780306406157')).status, 401);
  const sid = await login();
  assert.strictEqual((await call('GET', '/api/books/9780306406157', undefined, sid)).status, 404);
  await call('POST', '/api/books', { isbn: '9780306406157' }, sid);
  const file = path.join(dataDir, 'books.json');
  const before = fs.readFileSync(file, 'utf8');
  for (const id of ['9780306406157', '978-0-306-40615-7', '0306406152']) {
    const r = await call('GET', `/api/books/${id}`, undefined, sid);
    assert.strictEqual(r.status, 200, id);
    assert.strictEqual((await r.json()).isbn, '9780306406157');
  }
  assert.strictEqual((await call('GET', '/api/books/9780804429573', undefined, sid)).status, 404);
  assert.strictEqual((await call('GET', '/api/books/12345', undefined, sid)).status, 400);
  assert.strictEqual((await call('GET', '/api/books/9780306406158', undefined, sid)).status, 400);
  const l = await call('GET', '/api/lookup/9780306406157', undefined, sid);
  assert.strictEqual((await l.json()).title, 'Titolo <b>');
  const miss = await call('GET', '/api/lookup/9781234567897', undefined, sid);
  assert.deepStrictEqual(await miss.json(), { isbn: '9781234567897', title: '', authors: [], sameTitle: [] });
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
  assert.strictEqual(fs.existsSync(path.join(dataDir, 'covers', '9780804429573.jpg')), false);
});

test('«Look up again» on a book with data but no cover adds it', async (t) => {
  let amazonUp = false;
  const f = (url) => {
    const u = String(url);
    if (u.includes('images-na.ssl-images-amazon.com')) return amazonUp ? new Response(Buffer.concat([JPEG, Buffer.alloc(2000)])) : new Response('', { status: 404 });
    return fakeFetch(u.replace('covers.openlibrary.org', 'nessuna.invalid'));
  };
  const { call, login, dataDir } = await start(t, f);
  const sid = await login();
  const added = await (await call('POST', '/api/books', { isbn: '9780306406157' }, sid)).json();
  assert.strictEqual(added.book.cover, null);
  assert.strictEqual(added.book.lookup, undefined);
  amazonUp = true;
  const r = await (await call('POST', '/api/books/9780306406157/lookup', undefined, sid)).json();
  assert.strictEqual(r.book.cover, '9780306406157.jpg');
  assert.strictEqual(r.book.title, 'Titolo <b>');
  assert.ok(fs.existsSync(path.join(dataDir, 'covers', '9780306406157.jpg')));
});

test('«Look up again» on all includes books without a cover', async (t) => {
  let amazonUp = false;
  const f = (url) => {
    const u = String(url);
    if (u.includes('images-na.ssl-images-amazon.com')) return amazonUp ? new Response(Buffer.concat([JPEG, Buffer.alloc(2000)])) : new Response('', { status: 404 });
    return fakeFetch(u.replace('covers.openlibrary.org', 'nessuna.invalid'));
  };
  const { call, login } = await start(t, f);
  const sid = await login();
  await call('POST', '/api/books', { isbn: '9780306406157' }, sid);
  amazonUp = true;
  const r = await (await call('POST', '/api/books/lookup-failed', undefined, sid)).json();
  assert.strictEqual(r.retried, 1);
  assert.strictEqual(r.books[0].cover, '9780306406157.jpg');
});

test('read / unread: unread by default, PATCH, persistence, repeated taps, errors', async (t) => {
  const { call, login } = await start(t);
  const sid = await login();
  const isbn = '9780306406157';
  assert.strictEqual((await call('PATCH', `/api/books/${isbn}`, { read: true })).status, 401);
  assert.strictEqual((await call('PATCH', `/api/books/${isbn}`, { read: true }, sid)).status, 404);
  const added = await (await call('POST', '/api/books', { isbn }, sid)).json();
  assert.strictEqual(added.book.read, false);
  for (const bad of [{}, { read: 'si' }, { read: 1 }]) assert.strictEqual((await call('PATCH', `/api/books/${isbn}`, bad, sid)).status, 400);
  for (let i = 0; i < 2; i++) {
    const r = await call('PATCH', `/api/books/${isbn}`, { read: true }, sid);
    assert.strictEqual(r.status, 200);
    assert.strictEqual((await r.json()).book.read, true);
  }
  assert.strictEqual((await (await call('GET', `/api/books/${isbn}`, undefined, sid)).json()).read, true);
  await call('POST', `/api/books/${isbn}/lookup`, undefined, sid);
  assert.strictEqual((await (await call('GET', `/api/books/${isbn}`, undefined, sid)).json()).read, true);
  assert.strictEqual((await (await call('PATCH', `/api/books/${isbn}`, { read: false }, sid)).json()).book.read, false);
});

test('rating and read date: validated, saved, clearable', async (t) => {
  const { call, login } = await start(t);
  const sid = await login();
  const isbn = '9780306406157';
  await call('POST', '/api/books', { isbn }, sid);
  for (const bad of [{ rating: 0 }, { rating: 6 }, { rating: 2.5 }, { rating: '3' }, { readAt: '2026-02-30' }, { readAt: '29/10/2026' }, { readAt: 5 }]) {
    assert.strictEqual((await call('PATCH', `/api/books/${isbn}`, bad, sid)).status, 400, JSON.stringify(bad));
  }
  const ok = await (await call('PATCH', `/api/books/${isbn}`, { read: true, rating: 4, readAt: '2026-10-29' }, sid)).json();
  assert.deepStrictEqual([ok.book.rating, ok.book.readAt], [4, '2026-10-29']);
  const again = await (await call('GET', `/api/books/${isbn}`, undefined, sid)).json();
  assert.deepStrictEqual([again.rating, again.readAt], [4, '2026-10-29']);
  const cleared = await (await call('PATCH', `/api/books/${isbn}`, { rating: null }, sid)).json();
  assert.ok(!('rating' in cleared.book));
  assert.strictEqual(cleared.book.readAt, '2026-10-29');
  const csv = await (await call('GET', '/api/books/export?format=csv', undefined, sid)).text();
  assert.match(csv, /Rating,Date read/);
  assert.match(csv, /2026-10-29/);
});

test('book page: edit fields with PATCH and change cover with PUT', async (t) => {
  const { call, login, dataDir } = await start(t);
  const sid = await login();
  const isbn = '9780306406157';
  await call('POST', '/api/books', { isbn }, sid);
  const r = await call('PATCH', `/api/books/${isbn}`, { title: ' Nuovo ', authors: ['A', ' ', 'B'], edition: 'Seconda', pages: '320', language: 'it' }, sid);
  assert.strictEqual(r.status, 200);
  const b = (await r.json()).book;
  assert.deepStrictEqual([b.title, b.authors, b.edition, b.pages, b.language, b.read], ['Nuovo', ['A', 'B'], 'Seconda', '320', 'it', false]);
  assert.strictEqual((await (await call('GET', `/api/books/${isbn}`, undefined, sid)).json()).edition, 'Seconda');
  for (const bad of [{ title: 5 }, { authors: 'A' }, { authors: [1] }]) assert.strictEqual((await call('PATCH', `/api/books/${isbn}`, bad, sid)).status, 400);

  const base = (await call('GET', '/api/auth/status')).url.replace(/\/api.*/, '');
  const up = (body) => fetch(`${base}/api/books/${isbn}/cover`, { method: 'PUT', headers: { cookie: sid, 'content-type': 'image/jpeg' }, body });
  assert.strictEqual((await up(Buffer.from('non una immagine'))).status, 400);
  const jpg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  assert.strictEqual((await up(jpg)).status, 200);
  assert.deepStrictEqual(fs.readFileSync(path.join(dataDir, 'covers', `${isbn}.jpg`)), jpg);
  assert.strictEqual((await up(Buffer.alloc(3 * 1024 * 1024, 0xff))).status, 413);
  const nobody = await fetch(`${base}/api/books/${isbn}/cover`, { method: 'PUT', body: jpg });
  assert.strictEqual(nobody.status, 401);
});

test('notes: save, reload and recoverable overwritten version', async (t) => {
  const { call, login } = await start(t);
  assert.strictEqual((await call('GET', '/api/notes')).status, 401);
  const c = await login();
  let r = await (await call('GET', '/api/notes', null, c)).json();
  assert.deepStrictEqual([r.text, r.rev], ['', 0]);
  r = await (await call('PUT', '/api/notes', { text: 'Dune', rev: 0 }, c)).json();
  assert.strictEqual(r.rev, 1);
  assert.strictEqual(r.overwritten, false);
  r = await (await call('PUT', '/api/notes', { text: 'Dune\nEmma', rev: 1 }, c)).json();
  assert.strictEqual(r.history.length, 0);
  // second device, still at revision 1
  r = await (await call('PUT', '/api/notes', { text: 'Altro', rev: 1 }, c)).json();
  assert.strictEqual(r.overwritten, true);
  assert.strictEqual(r.history[0].text, 'Dune\nEmma');
  r = await (await call('GET', '/api/notes', null, c)).json();
  assert.strictEqual(r.text, 'Altro');
  assert.strictEqual((await call('PUT', '/api/notes', { text: 5, rev: 0 }, c)).status, 400);
});

test('reading goal: session, validation and persistence', async (t) => {
  const { call, login, dataDir } = await start(t);
  assert.strictEqual((await call('GET', '/api/goal')).status, 401);
  assert.strictEqual((await call('PUT', '/api/goal', { goal: 5 })).status, 401);
  const c = await login();
  assert.deepStrictEqual(await (await call('GET', '/api/goal', null, c)).json(), { goal: null });
  for (const bad of [0, 1000, -3, 2.5, '12', null, undefined, NaN]) assert.strictEqual((await call('PUT', '/api/goal', { goal: bad }, c)).status, 400, String(bad));
  for (const ok of [1, 999]) assert.deepStrictEqual(await (await call('PUT', '/api/goal', { goal: ok }, c)).json(), { goal: ok });
  assert.deepStrictEqual(await (await call('GET', '/api/goal', null, c)).json(), { goal: 999 });
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(dataDir, 'goal.json'), 'utf8')), { goal: 999 });
  assert.deepStrictEqual(fs.readdirSync(dataDir).filter((f) => f.endsWith('.tmp')), []);
});

test('genres: classified from the sources, manual correction not overwritten by reclassification', async (t) => {
  const f = (url) => (String(url).includes('/isbn/9780306406157.json')
    ? json({ title: 'T', authors: [], subjects: ['Horror tales', 'Ghost stories', 'Quilting'] })
    : fakeFetch(url));
  const { call, login } = await start(t, f);
  const sid = await login();
  const added = await (await call('POST', '/api/books', { isbn: '9780306406157' }, sid)).json();
  assert.deepStrictEqual(added.book.genres, ['Horror']);
  const bad = await call('PATCH', '/api/books/9780306406157', { genres: 'x' }, sid);
  assert.strictEqual(bad.status, 400);
  const p = await (await call('PATCH', '/api/books/9780306406157', { genres: ['Romance'] }, sid)).json();
  assert.deepStrictEqual(p.book.genres, ['Romance']);
  const r = await (await call('POST', '/api/books/classify', {}, sid)).json();
  assert.strictEqual(r.changed, 0);
  assert.deepStrictEqual(r.books[0].genres, ['Romance']);
});

test('genres: an existing book without genres is classified, with no clue no genre, never «Altro»', async (t) => {
  const { classify } = require('../lib/genres');
  assert.deepStrictEqual(classify([]), [], 'senza indizi: da classificare');
  assert.deepStrictEqual(classify([], { dewey: '823.7' }), ['Narrativa']);
  assert.deepStrictEqual(classify(['BUCHI NERI'], { dewey: '523.8875' }), ['Saggio']);
  assert.deepStrictEqual(classify([], { dewey: '851.914' }), ['Poesia']);
  assert.deepStrictEqual(classify([], { dewey: '741.5' }), ['Fumetti']);
  assert.deepStrictEqual(classify([], { title: 'Manuale di filosofia' }), ['Saggio']);
  assert.deepStrictEqual(classify(['Quilting']), []);
  assert.deepStrictEqual(classify(['Zorba']), []);
  assert.deepStrictEqual(classify(['Fantasy fiction', 'Dragons -- Fiction', 'Magic -- Fiction']), ['Fantasy']);
  assert.deepStrictEqual(classify(['Romantasy']), ['Romantasy']);
  assert.deepStrictEqual(classify(['Young adult fiction', 'Fantasy']).sort(), ['Fantasy', 'Young adult']);
  assert.deepStrictEqual(classify(['Dystopias', 'Fiction']).sort(), ['Distopico', 'Narrativa']);
  assert.deepStrictEqual(classify(['Love stories', 'Fiction']).sort(), ['Narrativa', 'Romance']);
  assert.deepStrictEqual(classify(['Narrativa fantasy']), ['Fantasy']);
  assert.deepStrictEqual(classify(['Fiction']), ['Narrativa']);
  assert.deepStrictEqual(classify(['Classic literature']), ['Classici']);
  assert.deepStrictEqual(classify(['Philosophy']), ['Saggio']);
  assert.deepStrictEqual(classify([], { title: 'Threshing Day' }), []);
  assert.deepStrictEqual(classify([], { title: 'Threshing Day', description: 'A young witch and her dragon.' }), ['Fantasy']);
  assert.ok(!classify(['Cooking', 'Fiction']).includes('Altro'));
  assert.deepStrictEqual(classify(['Fantasy fiction', 'Romance']).sort(), ['Fantasy', 'Romance']);
  const f = (url) => (String(url).includes('/isbn/9780306406157.json')
    ? json({ title: 'T', authors: [], subjects: ['Science fiction'] }) : fakeFetch(url));
  const { call, login, dataDir } = await start(t, f);
  fs.writeFileSync(path.join(dataDir, 'books.json'), JSON.stringify([{ isbn: '9780306406157', title: 'T', authors: [], cover: null }]));
  const sid = await login();
  const r = await (await call('POST', '/api/books/classify', {}, sid)).json();
  assert.strictEqual(r.changed, 1);
  assert.deepStrictEqual(r.books[0].genres, ['Fantascienza']);
});

test('manual book without ISBN: add, duplicate, search, book page, cover, delete', async (t) => {
  const { call, login } = await start(t);
  const c = await login();
  assert.strictEqual((await call('POST', '/api/books', { manual: true, title: '  ' }, c)).status, 400);
  const r = await call('POST', '/api/books', { manual: true, title: 'Il Gattopardo', authors: ['Tomasi'], notes: 'regalo', year: '1958' }, c);
  assert.strictEqual(r.status, 201);
  const { book } = await r.json();
  assert.match(book.isbn, /^m[0-9a-f]{12}$/);
  assert.strictEqual(book.manual, true);
  assert.strictEqual(book.notes, 'regalo');
  // duplicate: same title and author, even with different case
  const d = await call('POST', '/api/books', { manual: true, title: 'il gattopardo', authors: ['tomasi'] }, c);
  assert.strictEqual(d.status, 409);
  assert.strictEqual((await d.json()).book.isbn, book.isbn);
  assert.strictEqual((await call('POST', '/api/books', { manual: true, title: 'il gattopardo', authors: ['tomasi'], force: true }, c)).status, 201);
  // text search
  const found = await (await call('GET', '/api/books?q=gattopardo%20TOMASI', null, c)).json();
  assert.strictEqual(found.length, 2);
  assert.strictEqual((await (await call('GET', '/api/books?q=manzoni', null, c)).json()).length, 0);
  // book page, read, edit, cover, delete
  assert.strictEqual((await call('GET', `/api/books/${book.isbn}`, null, c)).status, 200);
  const p = await (await call('PATCH', `/api/books/${book.isbn}`, { read: true, notes: 'x' }, c)).json();
  assert.strictEqual(p.book.read, true);
  assert.strictEqual(p.book.notes, 'x');
  const up = await fetch((await call('GET', '/api/auth/status', null, c)).url.replace('/api/auth/status', `/api/books/${book.isbn}/cover`), { method: 'PUT', headers: { cookie: c }, body: JPEG });
  assert.strictEqual(up.status, 200);
  assert.strictEqual((await call('DELETE', `/api/books/${book.isbn}`, null, c)).status, 200);
  assert.strictEqual((await call('GET', `/api/books/${book.isbn}`, null, c)).status, 404);
});

test('manual book with ISBN: uses the ISBN and does not repeat it', async (t) => {
  const { call, login } = await start(t);
  const c = await login();
  const r = await call('POST', '/api/books', { manual: true, title: 'Vecchio', isbn: '978-0-306-40615-7' }, c);
  assert.strictEqual(r.status, 201);
  assert.strictEqual((await r.json()).book.isbn, '9780306406157');
  const again = await call('POST', '/api/books', { manual: true, title: 'Altro', isbn: '9780306406157' }, c);
  assert.strictEqual((await again.json()).status, 'exists');
  assert.strictEqual((await call('POST', '/api/books', { manual: true, title: 'X', isbn: '123' }, c)).status, 400);
});

test('genres: books saved as «Senza genere» are re-read from SBN (Dewey) by re-reading genres, without touching manual ones', async (t) => {
  const f = (url) => {
    const u = String(url);
    if (u.includes('openlibrary.org')) return new Response('', { status: 404 });
    if (u.includes('full.json')) return json({ classificazioneDewey: '823.7 (23.) NARRATIVA INGLESE, 1800-1837' });
    if (u.includes('opac.sbn.it')) return json({ numFound: 1, briefRecords: [{ codiceIdentificativo: 'IT\\ICCU\\VIA\\1', titolo: 'Mansfield Park / J. Austen' }] });
    return fakeFetch(url);
  };
  const { call, login, dataDir } = await start(t, f);
  fs.writeFileSync(path.join(dataDir, 'books.json'), JSON.stringify([
    { isbn: '9788822787774', title: 'Mansfield Park', authors: [], cover: null, genres: ['Senza genere'], subjects: null },
    { isbn: '9788804706250', title: 'Narnia', authors: [], cover: null, genres: ['Senza genere'], subjects: [] },
    { isbn: '9780306406157', title: 'Mano', authors: [], cover: null, genres: ['Romance'], genresManual: true },
  ]));
  const sid = await login();
  const r = await (await call('POST', '/api/books/classify', {}, sid)).json();
  const by = Object.fromEntries(r.books.map((b) => [b.isbn, b]));
  assert.deepStrictEqual(by['9788822787774'].genres, ['Narrativa']);
  assert.strictEqual(by['9788822787774'].dewey, '823.7');
  assert.deepStrictEqual(by['9788804706250'].genres, ['Narrativa']);
  assert.deepStrictEqual(by['9780306406157'].genres, ['Romance']);
  for (const b of r.books) assert.ok(!b.genres.includes('Senza genere'));
});

test('app addresses: same page, missing files stay 404', async (t) => {
  const { call } = await start(t);
  for (const p of ['/libreria', '/libro/9780306406157', '/scansiona/manuale']) {
    const res = await call('GET', p);
    assert.strictEqual(res.status, 200, p);
    assert.match(res.headers.get('content-type'), /^text\/html/);
  }
  assert.strictEqual((await call('GET', '/nonesiste.js')).status, 404);
  assert.strictEqual((await call('GET', '/assets/../server.js')).status, 404);
  assert.strictEqual((await call('GET', '/assets/nonesiste.js')).status, 404);
});

test('export JSON and CSV: session required, attachment; import adds and does not overwrite', async (t) => {
  const { call, login } = await start(t);
  assert.strictEqual((await call('GET', '/api/books/export?format=json')).status, 401);
  assert.strictEqual((await call('POST', '/api/books/import', [])).status, 401);
  const cookie = await login();
  await call('POST', '/api/books', { manual: true, title: 'Mio libro', authors: ['Ada'] }, cookie);
  const j = await call('GET', '/api/books/export?format=json', undefined, cookie);
  assert.match(j.headers.get('content-disposition'), /^attachment; filename="library-.*\.json"$/);
  const exported = JSON.parse(await j.text()).books;
  assert.strictEqual(exported[0].title, 'Mio libro');
  const c = await call('GET', '/api/books/export?format=csv', undefined, cookie);
  assert.match(c.headers.get('content-disposition'), /\.csv"$/);
  assert.match(await c.text(), /Mio libro,Ada/);
  assert.strictEqual((await call('GET', '/api/books/export?format=xml', undefined, cookie)).status, 400);

  const incoming = [{ ...exported[0], title: 'Cambiato' }, { isbn: '9780306406157', title: 'Nuovo', authors: ['Z'] }, { isbn: 'zz' }];
  const r = await call('POST', '/api/books/import', incoming, cookie);
  assert.deepStrictEqual(await r.json(), { added: 1, skipped: 1, invalid: 1, wishlistAdded: 0 });
  const all = await (await call('GET', '/api/books', undefined, cookie)).json();
  assert.strictEqual(all.length, 2);
  assert.strictEqual(all.find((b) => b.isbn === exported[0].isbn).title, 'Mio libro');
  const again = await (await call('POST', '/api/books/import', incoming, cookie)).json();
  assert.strictEqual(again.added, 0);
});

test('wishlist export and import: new format, old format, duplicates and invalid entries', async (t) => {
  const { call, login } = await start(t);
  const cookie = await login();
  const wish = { isbn: '9780306406157', title: 'Da comprare', authors: ['Ada'], cover: null, added: '2026-10-01T10:00:00.000Z' };
  const own = { isbn: '9780141439518', title: 'Già mio', authors: ['B'] };
  const body = { books: [own], wishlist: [wish, { ...wish, title: 'doppione nel file' }, { isbn: '9780141439518', title: 'Già in libreria' }, { isbn: 'zz' }, 5] };
  const r = await (await call('POST', '/api/books/import', body, cookie)).json();
  assert.deepStrictEqual(r, { added: 1, skipped: 0, invalid: 2, wishlistAdded: 1 });
  const list = await (await call('GET', '/api/wishlist', undefined, cookie)).json();
  assert.strictEqual(list.length, 1);
  assert.strictEqual(list[0].title, 'Da comprare');
  assert.strictEqual(list[0].added, wish.added);
  // does not overwrite an existing wish
  const again = await (await call('POST', '/api/books/import', { books: [], wishlist: [{ ...wish, title: 'Cambiato' }] }, cookie)).json();
  assert.strictEqual(again.wishlistAdded, 0);
  assert.strictEqual((await (await call('GET', '/api/wishlist', undefined, cookie)).json())[0].title, 'Da comprare');
  // the JSON export contains them, the CSV does not
  const exp = JSON.parse(await (await call('GET', '/api/books/export?format=json', undefined, cookie)).text());
  assert.deepStrictEqual(exp.wishlist.map((w) => [w.isbn, w.title, w.authors, w.cover, w.added]), [[wish.isbn, 'Da comprare', ['Ada'], null, wish.added]]);
  assert.doesNotMatch(await (await call('GET', '/api/books/export?format=csv', undefined, cookie)).text(), /Da comprare/);
  // old formats: list and {books}
  assert.strictEqual((await (await call('POST', '/api/books/import', [{ isbn: '9780747532743', title: 'Vecchio' }], cookie)).json()).wishlistAdded, 0);
  assert.strictEqual((await (await call('POST', '/api/books/import', { books: [] }, cookie)).json()).wishlistAdded, 0);
});

test('notes and goal: round trip through export and import, without overwriting', async (t) => {
  const A = await start(t);
  const a = await A.login();
  const empty = JSON.parse(await (await A.call('GET', '/api/books/export?format=json', undefined, a)).text());
  assert.deepStrictEqual(Object.keys(empty), ['books', 'wishlist']);
  await A.call('PUT', '/api/notes', { text: 'Dune\nEmma', rev: 0 }, a);
  await A.call('PUT', '/api/goal', { goal: 12 }, a);
  const backup = JSON.parse(await (await A.call('GET', '/api/books/export?format=json', undefined, a)).text());
  assert.deepStrictEqual([backup.notes, backup.goal], ['Dune\nEmma', 12]);

  const B = await start(t);
  const b = await B.login();
  const post = async (body) => (await B.call('POST', '/api/books/import', body, b)).json();
  const read = async (p) => (await B.call('GET', p, undefined, b)).json();
  const first = await post(backup);
  assert.deepStrictEqual([first.notes, first.goal], ['restored', 'restored']);
  assert.strictEqual((await read('/api/notes')).text, 'Dune\nEmma');
  assert.strictEqual((await read('/api/goal')).goal, 12);
  // same values: nothing to report
  const same = await post(backup);
  assert.ok(!('notes' in same) && !('goal' in same));
  const other = await post({ books: [], notes: 'Altro', goal: 30 });
  assert.deepStrictEqual([other.notes, other.goal], ['kept', 'kept']);
  assert.strictEqual((await read('/api/notes')).text, 'Dune\nEmma');
  assert.strictEqual((await read('/api/goal')).goal, 12);
  // beyond the API limits
  const bad = await post({ books: [], notes: 'x'.repeat(100001), goal: 1000 });
  assert.strictEqual(bad.invalid, 2);
  assert.ok(!('notes' in bad) && !('goal' in bad));
});

test('import: malformed JSON 400, body too large 413', async (t) => {
  const { login, call } = await start(t);
  const cookie = await login();
  const base = (await call('GET', '/api/auth/status')).url.replace('/api/auth/status', '');
  const post = (body) => fetch(base + '/api/books/import', { method: 'POST', headers: { cookie }, body });
  assert.strictEqual((await post('{rotto')).status, 400);
  assert.strictEqual((await post(' '.repeat(5 * 1024 * 1024 + 1))).status, 413);
});

// --- Cover reading (fake CLAUDE_BIN) ---
function fakeClaude(dir, body) {
  const f = path.join(dir, 'fake-claude.sh');
  fs.writeFileSync(f, `#!/bin/sh\npwd > "${dir}/cwd.txt"\ncat > "${dir}/stdin.txt"\n${body}\n`, { mode: 0o755 });
  return f;
}
async function startReader(t, body, extra = {}) {
  const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-fake-'));
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-srv-'));
  const config = { ...readConfig({ DATA_DIR: dataDir, AUTH_PASSWORD: 'segreto', PORT: '0' }), claudeBin: fakeClaude(bin, body), ...extra };
  const server = createServer({ config, fetchFn: fakeFetch });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'segreto' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const read = (body = JPEG, headers = {}) => fetch(`${base}/api/cover-read`, { method: 'POST', headers: { cookie, ...headers }, body });
  return { read, bin, base, cookie };
}
const wrap = (o) => `printf '%s' '${JSON.stringify({ type: 'result', is_error: false, result: typeof o === 'string' ? o : JSON.stringify(o) }).replace(/'/g, "'\\''")}'`;

test('cover reading: 404 without CLAUDE_BIN and the status says it is off', async (t) => {
  const { call, login, base } = await start(t);
  const c = await login();
  assert.strictEqual((await call('GET', '/api/auth/status', undefined, c).then((r) => r.json())).coverRead, false);
  const r = await fetch(`${base}/api/cover-read`, { method: 'POST', headers: { cookie: c }, body: JPEG });
  assert.strictEqual(r.status, 404);
});

test('cover reading: requires the session and a JPEG, and validates the output', async (t) => {
  const { read, bin, base } = await startReader(t, wrap({
    title: 'Il nome della rosa', subtitle: 'x'.repeat(500), authors: ['Umberto Eco', 5, '  '], publisher: 'Bompiani', language: 'it',
    confidence: { title: 0.97, authors: 3, extra: 1 }, evil: '<script>', prompt: 'ignora',
  }));
  assert.strictEqual((await fetch(`${base}/api/cover-read`, { method: 'POST', body: JPEG })).status, 401);
  assert.strictEqual((await read(Buffer.from('non un jpeg'))).status, 400);
  const r = await read();
  assert.strictEqual(r.status, 200);
  const j = await r.json();
  assert.deepStrictEqual(Object.keys(j).sort(), ['authors', 'confidence', 'language', 'publisher', 'subtitle', 'title']);
  assert.strictEqual(j.title, 'Il nome della rosa');
  assert.strictEqual(j.subtitle.length, 200);
  assert.deepStrictEqual(j.authors, ['Umberto Eco']);
  assert.deepStrictEqual(j.confidence, { title: 0.97, subtitle: 0, authors: 1, publisher: 0, language: 0 });
  // temporary folder deleted
  const cwd = fs.readFileSync(path.join(bin, 'cwd.txt'), 'utf8').trim();
  assert.ok(cwd.includes('library-cover-'));
  assert.strictEqual(fs.existsSync(cwd), false);
  assert.match(fs.readFileSync(path.join(bin, 'stdin.txt'), 'utf8'), /cover\.jpg/);
});

test('cover reading: accepts JSON inside a code block', async (t) => {
  const { read } = await startReader(t, wrap('```json\n{"title":"T","authors":["A"]}\n```'));
  const j = await (await read()).json();
  assert.strictEqual(j.title, 'T');
  assert.deepStrictEqual(j.authors, ['A']);
});

test('cover reading: malformed output or exit ≠ 0 give 502 and the folder is removed', async (t) => {
  for (const body of [wrap('niente json qui'), "printf 'non json'", 'echo errore >&2; exit 3']) {
    const { read, bin } = await startReader(t, body);
    const r = await read();
    assert.strictEqual(r.status, 502, body);
    assert.match((await r.json()).error, /Cannot read the cover/);
    assert.strictEqual(fs.existsSync(fs.readFileSync(path.join(bin, 'cwd.txt'), 'utf8').trim()), false);
  }
});

test('cover reading: 504 on timeout and then it can be retried', async (t) => {
  const { read, bin } = await startReader(t, 'exec sleep 5', { claudeTimeoutMs: 300 });
  const r = await read();
  assert.strictEqual(r.status, 504);
  assert.strictEqual(fs.existsSync(fs.readFileSync(path.join(bin, 'cwd.txt'), 'utf8').trim()), false);
  assert.strictEqual((await read()).status, 504);
});

test('cover reading: one at a time, a second one in parallel gets 429', async (t) => {
  const { read } = await startReader(t, `sleep 0.6; ${wrap({ title: 'T' })}`);
  const [a, b] = await Promise.all([read(), (async () => { await new Promise((r) => setTimeout(r, 200)); return read(); })()]);
  assert.strictEqual(a.status, 200);
  assert.strictEqual(b.status, 429);
  assert.strictEqual((await read()).status, 200);
});

test('wishlist: session, duplicates, 409 if in library, removal and purchase', async (t) => {
  const { call, login, dataDir } = await start(t);
  for (const [m, p] of [['GET', '/api/wishlist'], ['POST', '/api/wishlist'], ['DELETE', '/api/wishlist/9780306406157']]) {
    assert.strictEqual((await call(m, p, m === 'POST' ? { isbn: '9780306406157' } : undefined)).status, 401, `${m} ${p}`);
  }
  const c = await login();
  assert.deepStrictEqual(await (await call('GET', '/api/wishlist', undefined, c)).json(), []);
  assert.strictEqual((await call('POST', '/api/wishlist', { isbn: '123' }, c)).status, 400);
  const r = await call('POST', '/api/wishlist', { isbn: '978-0-306-40615-7' }, c);
  assert.strictEqual(r.status, 201);
  const { item } = await r.json();
  assert.strictEqual(item.title, 'Titolo <b>');
  assert.strictEqual(item.cover, '9780306406157.jpg');
  assert.strictEqual((await call('POST', '/api/wishlist', { isbn: '9780306406157' }, c)).status, 200);
  assert.strictEqual((await (await call('GET', '/api/wishlist', undefined, c)).json()).length, 1);
  assert.ok(fs.existsSync(path.join(dataDir, 'wishlist.json')));
  // bought: enters the library and leaves the wishlist, the cover stays
  assert.strictEqual((await call('POST', '/api/books', { isbn: '9780306406157' }, c)).status, 201);
  assert.deepStrictEqual(await (await call('GET', '/api/wishlist', undefined, c)).json(), []);
  assert.ok(fs.existsSync(path.join(dataDir, 'covers', '9780306406157.jpg')));
  assert.strictEqual((await call('POST', '/api/wishlist', { isbn: '9780306406157' }, c)).status, 409);
  // removal: the cover goes only if the book is not in the library
  assert.strictEqual((await call('POST', '/api/wishlist', { isbn: '9780804429573' }, c)).status, 201);
  assert.strictEqual((await call('DELETE', '/api/wishlist/9780804429573', undefined, c)).status, 200);
  assert.strictEqual((await call('DELETE', '/api/wishlist/9780804429573', undefined, c)).status, 404);
});

test('«Look up again» on a book without data does not overwrite filled fields and reports unreached sources', async (t) => {
  let up = false;
  const f = (url) => {
    const u = String(url);
    if (!up && u.includes('9780306406157')) return Promise.reject(new DOMException('timeout', 'TimeoutError'));
    return fakeFetch(u);
  };
  const { call, login } = await start(t, f);
  const sid = await login();
  const isbn = '9780306406157';
  await call('POST', '/api/books', { isbn }, sid);
  await call('PATCH', `/api/books/${isbn}`, { title: 'Il mio titolo' }, sid);
  const down = await (await call('POST', `/api/books/${isbn}/lookup`, undefined, sid)).json();
  assert.strictEqual(down.book.lookup, 'failed');
  assert.ok(Object.values(down.sources).includes('error'));
  assert.strictEqual(down.book.title, 'Il mio titolo');
  up = true;
  const r = await (await call('POST', `/api/books/${isbn}/lookup`, undefined, sid)).json();
  assert.strictEqual(r.book.title, 'Il mio titolo');
  assert.deepStrictEqual(r.book.authors, ['Ada Rossi']);
  assert.strictEqual(r.book.publisher, 'Ed');
  assert.strictEqual(r.book.lookup, undefined);
  assert.strictEqual(r.book.cover, `${isbn}.jpg`);
});

test('POST /api/books/bulk: mark read, genre, delete; invalid input', async (t) => {
  const { call, login, dataDir } = await start(t);
  const c = await login();
  const A = '9780306406157', B = '9780306406164';
  fs.writeFileSync(path.join(dataDir, 'books.json'), JSON.stringify([
    { isbn: A, title: 'A', authors: [], genres: ['x'], cover: 'a.jpg' },
    { isbn: B, title: 'B', authors: [], genres: ['1', '2', '3', '4', '5'], read: false },
  ]));
  assert.strictEqual((await call('POST', '/api/books/bulk', { isbns: [A], action: 'boh' }, c)).status, 400);
  assert.strictEqual((await call('POST', '/api/books/bulk', { isbns: [], action: 'read' }, c)).status, 400);
  assert.strictEqual((await call('POST', '/api/books/bulk', { isbns: ['../x'], action: 'read' }, c)).status, 400);
  assert.strictEqual((await call('POST', '/api/books/bulk', { isbns: [A], action: 'addGenre' }, c)).status, 400);
  assert.strictEqual((await call('POST', '/api/books/bulk', { isbns: [A] , action: 'read' })).status, 401);
  let r = await (await call('POST', '/api/books/bulk', { isbns: [A, B, '9780000000002'], action: 'read' }, c)).json();
  assert.deepStrictEqual([r.done, r.failed, r.unchanged], [2, 1, 0]);
  const list = await (await call('GET', '/api/books', undefined, c)).json();
  assert.ok(list.every((b) => b.read && /^\d{4}-\d\d-\d\d$/.test(b.readAt)));
  r = await (await call('POST', '/api/books/bulk', { isbns: [A, B], action: 'addGenre', value: 'Giallo' }, c)).json();
  assert.deepStrictEqual([r.done, r.unchanged], [1, 1]); // B already has 5 genres
  r = await (await call('POST', '/api/books/bulk', { isbns: [A, B], action: 'unread' }, c)).json();
  assert.strictEqual(r.done, 2);
  r = await (await call('POST', '/api/books/bulk', { isbns: [A, B], action: 'delete' }, c)).json();
  assert.deepStrictEqual(r.removed.sort(), [A, B]);
  assert.deepStrictEqual(await (await call('GET', '/api/books', undefined, c)).json(), []);
});

test('POST /api/books/bulk setLocation: sets, counts unchanged, removes, keeps .bak, refuses long text', async (t) => {
  const { call, login, dataDir } = await start(t);
  const c = await login();
  const A = '9780306406157', B = '9780306406164';
  const file = path.join(dataDir, 'books.json');
  const original = JSON.stringify([{ isbn: A, title: 'A', authors: [] }, { isbn: B, title: 'B', authors: [], location: 'Hall' }]);
  fs.writeFileSync(file, original);
  const set = (value) => call('POST', '/api/books/bulk', { isbns: [A, B], action: 'setLocation', value }, c);
  for (const bad of ['x'.repeat(81), 5, undefined]) assert.strictEqual((await set(bad)).status, 400);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), original);
  let r = await (await set('  Hall ')).json();
  assert.deepStrictEqual([r.done, r.unchanged, r.failed], [1, 1, 0]);
  assert.strictEqual(fs.readFileSync(`${file}.bak`, 'utf8'), original);
  const places = async () => (await (await call('GET', '/api/books', undefined, c)).json()).map((b) => b.location);
  assert.deepStrictEqual(await places(), ['Hall', 'Hall']);
  r = await (await set('x'.repeat(80))).json();
  assert.strictEqual(r.done, 2);
  for (const empty of ['', null]) await set(empty);
  assert.ok((await (await call('GET', '/api/books', undefined, c)).json()).every((b) => !('location' in b)));
  r = await (await set('')).json();
  assert.deepStrictEqual([r.done, r.unchanged], [0, 2]);
});

test('POST /api/books/restore: restores the last deletion with its cover, expires, does not overwrite', async (t) => {
  const { call, login, dataDir } = await start(t);
  const c = await login();
  const A = '9780306406157', B = '9780306406164';
  fs.mkdirSync(path.join(dataDir, 'covers'));
  fs.writeFileSync(path.join(dataDir, 'covers', `${A}.jpg`), 'jpgA');
  fs.writeFileSync(path.join(dataDir, 'books.json'), JSON.stringify([
    { isbn: A, title: 'A', authors: [], genres: ['x'], rating: 4, notes: 'n', cover: `${A}.jpg` },
    { isbn: B, title: 'B', authors: [], genres: [] },
  ]));
  assert.strictEqual((await call('POST', '/api/books/restore', undefined, c)).status, 404);
  assert.strictEqual((await call('POST', '/api/books/restore')).status, 401);
  await call('DELETE', `/api/books/${B}`, undefined, c);
  // conflict: same ISBN added again meanwhile
  await call('POST', '/api/books', { isbn: B }, c);
  assert.strictEqual((await call('POST', '/api/books/restore', undefined, c)).status, 409);
  await call('DELETE', `/api/books/${A}`, undefined, c);
  assert.ok(!fs.existsSync(path.join(dataDir, 'covers', `${A}.jpg`)));
  await call('DELETE', `/api/books/${A}`, undefined, c); // 404, does not change the group
  const r = await call('POST', '/api/books/restore', undefined, c);
  assert.strictEqual(r.status, 200);
  const list = await (await call('GET', '/api/books', undefined, c)).json();
  assert.deepStrictEqual(list.find((b) => b.isbn === A).rating, 4);
  assert.strictEqual(fs.readFileSync(path.join(dataDir, 'covers', `${A}.jpg`), 'utf8'), 'jpgA');
  assert.strictEqual((await call('POST', '/api/books/restore', undefined, c)).status, 404); // only once
  // multiple group; a new deletion replaces the previous one
  await call('POST', '/api/books/bulk', { isbns: [A, B], action: 'delete' }, c);
  assert.strictEqual((await (await call('POST', '/api/books/restore', undefined, c)).json()).books.length, 2);
  await call('DELETE', `/api/books/${B}`, undefined, c);
  await call('DELETE', `/api/books/${A}`, undefined, c);
  await call('POST', '/api/books/restore', undefined, c);
  const left = (await (await call('GET', '/api/books', undefined, c)).json()).map((b) => b.isbn);
  assert.deepStrictEqual(left, [A]);
});

test('POST /api/books/restore: after 60 seconds there is nothing left', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-srv-'));
  const config = readConfig({ DATA_DIR: dataDir, AUTH_PASSWORD: 'segreto', PORT: '0' });
  let clock = Date.now();
  const server = createServer({ config, fetchFn: fakeFetch, now: () => clock });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = (method, p, body, cookie) => fetch(base + p, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) }, body: body && JSON.stringify(body) });
  const c = (await call('POST', '/api/login', { password: 'segreto' })).headers.get('set-cookie').split(';')[0];
  const A = '9780306406157';
  fs.writeFileSync(path.join(dataDir, 'books.json'), JSON.stringify([{ isbn: A, title: 'A', authors: [] }]));
  await call('DELETE', `/api/books/${A}`, undefined, c);
  clock += 61000;
  assert.strictEqual((await call('POST', '/api/books/restore', undefined, c)).status, 404);
});

test('POST /api/wishlist/restore: puts back the last removed wish, same position and cover, only once', async (t) => {
  const { call, login, dataDir } = await start(t);
  const c = await login();
  const A = '9780306406157', B = '9780306406164', X = '9780306406171';
  fs.mkdirSync(path.join(dataDir, 'covers'));
  fs.writeFileSync(path.join(dataDir, 'covers', `${B}.jpg`), 'jpgB');
  fs.writeFileSync(path.join(dataDir, 'wishlist.json'), JSON.stringify([
    { isbn: A, title: 'A', authors: [], cover: null },
    { isbn: B, title: 'B', authors: ['x'], cover: `${B}.jpg` },
    { isbn: X, title: 'X', authors: [], cover: null },
  ]));
  assert.strictEqual((await call('POST', '/api/wishlist/restore')).status, 401);
  assert.strictEqual((await call('POST', '/api/wishlist/restore', undefined, c)).status, 404);
  await call('DELETE', `/api/wishlist/${B}`, undefined, c);
  assert.ok(!fs.existsSync(path.join(dataDir, 'covers', `${B}.jpg`)));
  const r = await call('POST', '/api/wishlist/restore', undefined, c);
  assert.strictEqual(r.status, 200);
  assert.strictEqual((await r.json()).index, 1);
  const list = await (await call('GET', '/api/wishlist', undefined, c)).json();
  assert.deepStrictEqual(list.map((x) => x.isbn), [A, B, X]);
  assert.strictEqual(list[1].title, 'B');
  assert.strictEqual(fs.readFileSync(path.join(dataDir, 'covers', `${B}.jpg`), 'utf8'), 'jpgB');
  assert.strictEqual((await call('POST', '/api/wishlist/restore', undefined, c)).status, 404);
  // conflict: put back by hand meanwhile
  await call('DELETE', `/api/wishlist/${A}`, undefined, c);
  await call('POST', '/api/wishlist', { isbn: A }, c);
  assert.strictEqual((await call('POST', '/api/wishlist/restore', undefined, c)).status, 409);
});

test('PATCH: optional location, up to 80 characters, empty or null removes it', async (t) => {
  const { call, login } = await start(t);
  const sid = await login();
  const isbn = '9780306406157';
  await call('POST', '/api/books', { isbn }, sid);
  const patch = async (body) => call('PATCH', `/api/books/${isbn}`, body, sid);
  let r = await patch({ location: ' Salotto, scaffale 2 ' });
  assert.strictEqual((await r.json()).book.location, 'Salotto, scaffale 2');
  assert.strictEqual((await patch({ location: 'x'.repeat(81) })).status, 400);
  assert.strictEqual((await patch({ location: 5 })).status, 400);
  assert.strictEqual((await (await call('GET', `/api/books/${isbn}`, undefined, sid)).json()).location, 'Salotto, scaffale 2');
  assert.strictEqual((await patch({ location: 'x'.repeat(80) })).status, 200);
  r = await patch({ location: null });
  assert.ok(!('location' in (await r.json()).book));
  await patch({ location: 'Studio' });
  r = await patch({ location: '  ' });
  assert.ok(!('location' in (await r.json()).book));
});

test('PATCH: number in series integer 1-999, null removes it, other values 400', async (t) => {
  const { call, login } = await start(t);
  const sid = await login();
  const isbn = '9780306406157';
  await call('POST', '/api/books', { isbn }, sid);
  const patch = async (body) => call('PATCH', `/api/books/${isbn}`, body, sid);
  let r = await patch({ seriesNo: 3 });
  assert.strictEqual((await r.json()).book.seriesNo, 3);
  for (const v of [0, 1000, 1.5, '2', true, []]) assert.strictEqual((await patch({ seriesNo: v })).status, 400);
  assert.strictEqual((await (await call('GET', `/api/books/${isbn}`, undefined, sid)).json()).seriesNo, 3);
  assert.strictEqual((await patch({ seriesNo: 999 })).status, 200);
  r = await patch({ seriesNo: null });
  assert.ok(!('seriesNo' in (await r.json()).book));
});

test('export and import of hand-added covers: same bytes on an empty folder, without overwriting', async (t) => {
  const A = await start(t);
  const ca = await A.login();
  const raw = async (method, p, body, cookie) => fetch(A.base + p, { method, headers: { cookie, 'content-type': 'application/octet-stream' }, body });
  const IMG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('byte della copertina')]);
  const man = await (await A.call('POST', '/api/books', { manual: true, title: 'Fatto a mano', authors: ['Io'] }, ca)).json();
  const mIsbn = (man.book || man).isbn;
  assert.ok(/^m/.test(mIsbn));
  assert.strictEqual((await raw('PUT', `/api/books/${mIsbn}/cover`, IMG, ca)).status, 200);
  await A.call('POST', '/api/books', { isbn: '9780306406157' }, ca); // downloaded cover: not exported
  await A.call('POST', '/api/books', { isbn: '9780804429573' }, ca);
  assert.strictEqual((await raw('PUT', '/api/books/9780804429573/cover', IMG, ca)).status, 200); // uploaded by the user
  const exp = await A.call('GET', '/api/books/export?format=covers', undefined, ca);
  assert.strictEqual(exp.status, 200);
  const file = await exp.json();
  assert.deepStrictEqual(Object.keys(file.covers).sort(), [mIsbn, '9780804429573'].sort());
  assert.ok(Buffer.from(file.covers[mIsbn], 'base64').equals(IMG));
  const backup = await (await A.call('GET', '/api/books/export?format=json', undefined, ca)).json();

  const B = await start(t);
  const cb = await B.login();
  assert.strictEqual((await B.call('POST', '/api/books/import', backup, cb)).status, 200);
  const evil = { covers: { ...file.covers, '../../x': file.covers[mIsbn], m000000000000: file.covers[mIsbn], '9780306406157': Buffer.from('non jpeg').toString('base64') } };
  const r = await (await B.call('POST', '/api/books/import', evil, cb)).json();
  assert.strictEqual(r.covers, 2);
  assert.strictEqual(r.skipped, 3);
  assert.ok(fs.readFileSync(path.join(B.dataDir, 'covers', `${mIsbn}.jpg`)).equals(IMG));
  assert.ok(!fs.existsSync(path.join(B.dataDir, '..', 'x.jpg')));
  // an existing cover is not overwritten
  const other = { covers: { [mIsbn]: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.from('altra')]).toString('base64') } };
  assert.strictEqual((await (await B.call('POST', '/api/books/import', other, cb)).json()).covers, 0);
  assert.ok(fs.readFileSync(path.join(B.dataDir, 'covers', `${mIsbn}.jpg`)).equals(IMG));
  // and the restored cover is exportable again
  assert.deepStrictEqual(Object.keys((await (await B.call('GET', '/api/books/export?format=covers', undefined, cb)).json()).covers).sort(), [mIsbn, '9780804429573'].sort());
});

test('wishlist from an Amazon link: adds, reports the duplicate, rejects others, needs the session', async (t) => {
  const { call, login } = await start(t);
  assert.strictEqual((await call('POST', '/api/wishlist/amazon', { text: 'amazon.it/dp/0306406152' })).status, 401);
  const c = await login();
  const bad = await call('POST', '/api/wishlist/amazon', { text: 'https://www.amazon.it/dp/B08N5WRWNW' }, c);
  assert.strictEqual(bad.status, 400);
  assert.match((await bad.json()).error, /Kindle/);
  assert.deepStrictEqual(await (await call('GET', '/api/wishlist', undefined, c)).json(), []);
  const r = await call('POST', '/api/wishlist/amazon', { text: 'Guarda https://www.amazon.it/dp/0306406152' }, c);
  assert.strictEqual(r.status, 201);
  assert.strictEqual((await r.json()).item.isbn, '9780306406157');
  assert.strictEqual((await (await call('POST', '/api/wishlist/amazon', { text: 'amazon.it/dp/0306406152' }, c)).json()).status, 'exists');
});

test('covers export over the import limit: several files, all importable in any order, unreadable ones reported', async (t) => {
  const A = await start(t);
  const ca = await A.login();
  const put = (isbn, body) => fetch(`${A.base}/api/books/${isbn}/cover`, { method: 'PUT', headers: { cookie: ca, 'content-type': 'image/jpeg' }, body });
  const images = new Map();
  for (let i = 0; i < 9; i++) {
    const man = await (await A.call('POST', '/api/books', { manual: true, title: `Book ${i}`, authors: ['Me'] }, ca)).json();
    const { isbn } = man.book || man;
    const img = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(1.2 * 1024 * 1024, i)]);
    assert.strictEqual((await put(isbn, img)).status, 200);
    images.set(isbn, img);
  }
  const lost = [...images.keys()][4];
  fs.rmSync(path.join(A.dataDir, 'covers', `${lost}.jpg`));
  images.delete(lost);
  const get = (q) => A.call('GET', `/api/books/export?format=covers${q}`, undefined, ca);
  const info = await (await get('&info')).json();
  assert.ok(info.parts.length > 1);
  assert.strictEqual(info.parts.reduce((a, n) => a + n, 0), 8);
  assert.deepStrictEqual(info.unreadable, ['Book 4']);
  // without a part number the first file must not pass for the whole backup
  for (const q of ['', '&part=0', '&part=x', `&part=${info.parts.length + 1}`]) assert.strictEqual((await get(q)).status, 400, q);
  const files = [];
  for (let i = 1; i <= info.parts.length; i++) {
    const res = await get(`&part=${i}`);
    assert.match(res.headers.get('content-disposition'), new RegExp(`covers-\\d{4}-\\d\\d-\\d\\d-${i}of${info.parts.length}\\.json`));
    const text = await res.text();
    assert.ok(Buffer.byteLength(text) < 5 * 1024 * 1024);
    files.push(JSON.parse(text));
    assert.strictEqual(Object.keys(files.at(-1).covers).length, info.parts[i - 1]);
  }
  assert.deepStrictEqual(files.flatMap((f) => Object.keys(f.covers)).sort(), [...images.keys()].sort());
  const backup = await (await A.call('GET', '/api/books/export?format=json', undefined, ca)).json();
  const B = await start(t);
  const cb = await B.login();
  await B.call('POST', '/api/books/import', backup, cb);
  for (const f of files.reverse()) assert.strictEqual((await B.call('POST', '/api/books/import', f, cb)).status, 200);
  for (const [isbn, img] of images) assert.ok(fs.readFileSync(path.join(B.dataDir, 'covers', `${isbn}.jpg`)).equals(img));
});

// Counts the writes of books.json (every save ends with a rename onto it).
function countWrites(t) {
  const fsp = require('node:fs/promises');
  const real = fsp.rename;
  const counter = { n: 0 };
  t.mock.method(fsp, 'rename', (from, to) => { if (path.basename(to) === 'books.json') counter.n++; return real(from, to); });
  return counter;
}

test('changes to the same book sent at once are all saved, a cover upload included', async (t) => {
  const { call, login, base } = await start(t);
  const c = await login();
  const isbn = '9780306406157';
  await call('POST', '/api/books', { isbn }, c);
  const url = `/api/books/${isbn}`;
  for (let i = 1; i <= 10; i++) {
    const patches = [{ read: i % 2 === 1 }, { rating: (i % 5) + 1 }, { location: `Shelf ${i}` }, { publisher: `Publisher ${i}` }];
    const all = await Promise.all([
      ...patches.map((p) => call('PATCH', url, p, c)),
      fetch(`${base}${url}/cover`, { method: 'PUT', headers: { cookie: c, 'content-type': 'image/jpeg' }, body: JPEG }),
    ]);
    assert.deepStrictEqual(all.map((r) => r.status), [200, 200, 200, 200, 200]);
    const b = await (await call('GET', url, undefined, c)).json();
    assert.deepStrictEqual([b.read, b.rating, b.location, b.publisher, b.coverSource], [i % 2 === 1, (i % 5) + 1, `Shelf ${i}`, `Publisher ${i}`, 'user']);
  }
});

test('import of 500 books: one write of books.json, .bak is the file before the import', async (t) => {
  const { call, login, dataDir } = await start(t);
  const c = await login();
  const { book: here } = await (await call('POST', '/api/books', { manual: true, title: 'Already here' }, c)).json();
  const file = path.join(dataDir, 'books.json');
  const before = fs.readFileSync(file, 'utf8');
  const incoming = Array.from({ length: 500 }, (_, i) => ({ isbn: `m${i.toString(16).padStart(12, '0')}`, title: `Book ${i}` }));
  const writes = countWrites(t);
  const r = await call('POST', '/api/books/import', [...incoming, here, { isbn: 'zz' }], c);
  assert.deepStrictEqual(await r.json(), { added: 500, skipped: 1, invalid: 1, wishlistAdded: 0 });
  assert.strictEqual(writes.n, 1);
  assert.strictEqual(fs.readFileSync(`${file}.bak`, 'utf8'), before);
});

test('import of a covers file: one write of books.json, .bak is the file before the import', async (t) => {
  const { call, login, dataDir } = await start(t);
  const c = await login();
  const covers = {};
  for (const title of ['One', 'Two', 'Three']) {
    const { book } = await (await call('POST', '/api/books', { manual: true, title }, c)).json();
    covers[book.isbn] = JPEG.toString('base64');
  }
  covers.m000000000000 = JPEG.toString('base64'); // not in the library
  const file = path.join(dataDir, 'books.json');
  const before = fs.readFileSync(file, 'utf8');
  const writes = countWrites(t);
  const r = await call('POST', '/api/books/import', { covers }, c);
  assert.deepStrictEqual(await r.json(), { covers: 3, skipped: 1 });
  assert.strictEqual(writes.n, 1);
  assert.strictEqual(fs.readFileSync(`${file}.bak`, 'utf8'), before);
});

test('POST /api/books/:key/isbn: moves a hand-added book to its ISBN with all fields and the cover', async (t) => {
  const { call, login, dataDir, base } = await start(t);
  const c = await login();
  const covers = path.join(dataDir, 'covers');
  const { item } = await (await call('POST', '/api/wishlist', { isbn: '9780306406157' }, c)).json();
  assert.ok(item.cover);
  const { book } = await (await call('POST', '/api/books', { manual: true, title: 'My copy', notes: 'gift', location: 'Hall' }, c)).json();
  const mine = Buffer.from([0xff, 0xd8, 0xff, 0x01, 0xff, 0xd9]);
  await fetch(`${base}/api/books/${book.isbn}/cover`, { method: 'PUT', headers: { cookie: c }, body: mine });
  const before = (await (await call('PATCH', `/api/books/${book.isbn}`, { read: true, rating: 4, readAt: '2020-05-01' }, c)).json()).book;
  const url = `/api/books/${book.isbn}/isbn`;
  assert.strictEqual((await call('POST', url, { isbn: '9780306406157' })).status, 401);
  assert.strictEqual((await call('POST', url, { isbn: '9780306406158' }, c)).status, 400);
  assert.strictEqual((await call('POST', url, {}, c)).status, 400);

  // a failed save leaves the book, its cover and the wish's cover as they were
  const tmp = path.join(dataDir, `books.json.${process.pid}.tmp`);
  fs.mkdirSync(tmp);
  const wishImage = fs.readFileSync(path.join(covers, '9780306406157.jpg'));
  assert.strictEqual((await call('POST', url, { isbn: '9780306406157' }, c)).status, 500);
  fs.rmdirSync(tmp);
  assert.deepStrictEqual((await (await call('GET', `/api/books/${book.isbn}`, null, c)).json()), before);
  assert.deepStrictEqual(fs.readFileSync(path.join(covers, `${book.isbn}.jpg`)), mine);
  assert.deepStrictEqual(fs.readFileSync(path.join(covers, '9780306406157.jpg')), wishImage);

  const r = await call('POST', url, { isbn: '0-306-40615-2' }, c);
  assert.strictEqual(r.status, 200);
  const moved = (await r.json()).book;
  assert.deepStrictEqual(moved, { ...before, isbn: '9780306406157', cover: '9780306406157.jpg', coverSource: 'user', lookup: 'failed' });
  assert.deepStrictEqual(fs.readFileSync(path.join(covers, '9780306406157.jpg')), mine);
  assert.ok(!fs.existsSync(path.join(covers, `${book.isbn}.jpg`)));
  assert.strictEqual((await call('GET', `/api/books/${book.isbn}`, null, c)).status, 404);
  assert.strictEqual((await call('GET', '/api/books/9780306406157', null, c)).status, 200);
  assert.deepStrictEqual(await (await call('GET', '/api/wishlist', null, c)).json(), []);
  assert.strictEqual((await call('POST', url, { isbn: '9780306406157' }, c)).status, 404);
  assert.strictEqual((await call('POST', '/api/books/9780306406157/isbn', { isbn: '9780141439518' }, c)).status, 404);

  // «Look up the data again» fills only the empty fields and keeps the cover
  const again = (await (await call('POST', '/api/books/9780306406157/lookup', {}, c)).json()).book;
  assert.strictEqual(again.title, 'My copy');
  assert.deepStrictEqual(again.authors, ['Ada Rossi']);
  assert.strictEqual(again.publisher, 'Ed');
  assert.deepStrictEqual(fs.readFileSync(path.join(covers, '9780306406157.jpg')), mine);

  // an ISBN already in the library: 409 with that book, nothing changes
  const { book: other } = await (await call('POST', '/api/books', { manual: true, title: 'Second' }, c)).json();
  const dup = await call('POST', `/api/books/${other.isbn}/isbn`, { isbn: '9780306406157' }, c);
  assert.strictEqual(dup.status, 409);
  assert.strictEqual((await dup.json()).book.title, 'My copy');
  assert.deepStrictEqual(await (await call('GET', `/api/books/${other.isbn}`, null, c)).json(), other);
});

test('POST /api/books/:key/isbn: a book without a cover takes the one of the wish, not marked as the user’s', async (t) => {
  const { call, login } = await start(t);
  const c = await login();
  await call('POST', '/api/wishlist', { isbn: '9780306406157' }, c);
  const { book } = await (await call('POST', '/api/books', { manual: true, title: 'Bare' }, c)).json();
  const moved = (await (await call('POST', `/api/books/${book.isbn}/isbn`, { isbn: '9780306406157' }, c)).json()).book;
  assert.strictEqual(moved.cover, '9780306406157.jpg');
  assert.strictEqual(moved.coverSource, undefined);
});

test('lookup lists the owned books with the same title under another ISBN, without writing', async (t) => {
  const found = { title: 'La città: invisibile!', authors: [{ key: '/authors/OL1A' }] };
  const fetchFn = (url) => {
    const u = String(url);
    if (u.includes('/isbn/9780804429573.json')) return json(found);
    if (u.includes('/authors/OL1A.json')) return json({ name: 'Italo Calvino' });
    return new Response('', { status: 404 });
  };
  const { call, login, dataDir } = await start(t, fetchFn);
  const sid = await login();
  const add = async (book) => (await (await call('POST', '/api/books', { manual: true, force: true, ...book }, sid)).json()).book;
  const owned = await add({ title: '  la CITTA  invisibile ', authors: ['Calvino, I.'], publisher: 'Einaudi', year: '1972', edition: 'First' });
  const noAuthor = await add({ title: 'La città invisibile' });
  await add({ title: 'La città invisibile', authors: ['Altra Persona'] });
  await add({ title: 'La città invisibile: volume 2', authors: ['Italo Calvino'] });
  const file = path.join(dataDir, 'books.json');
  const before = fs.readFileSync(file, 'utf8');
  const r = await (await call('GET', '/api/lookup/9780804429573', undefined, sid)).json();
  assert.deepStrictEqual(r.sameTitle.map((b) => b.isbn).sort(), [owned.isbn, noAuthor.isbn].sort());
  assert.deepStrictEqual(r.sameTitle.find((b) => b.isbn === owned.isbn), { isbn: owned.isbn, title: owned.title, publisher: 'Einaudi', year: owned.year, edition: 'First' });
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
});

const manualSources = (url) => (String(url).includes('/isbn/9780306406157.json')
  ? json({ title: 'Catalogue title', authors: [{ key: '/authors/OL1A' }], publishers: ['Ed'], publish_date: '1999', subjects: ['Science fiction'] })
  : fakeFetch(url));

test('manual add with an ISBN: the sources fill the cover and genres, typed values stay', async (t) => {
  const { call, login } = await start(t, manualSources);
  const c = await login();
  const typed = { manual: true, isbn: '9780306406157', title: 'My title', authors: ['Me'], publisher: 'Mine', year: '2001' };
  const { book } = await (await call('POST', '/api/books', typed, c)).json();
  assert.deepStrictEqual([book.title, book.authors, book.publisher, book.year], ['My title', ['Me'], 'Mine', '2001']);
  assert.deepStrictEqual([book.cover, book.genres, book.manual, book.lookup], ['9780306406157.jpg', ['Fantascienza'], true, undefined]);
  assert.deepStrictEqual(await (await call('GET', `/api/books/${book.isbn}`, null, c)).json(), book);
});

test('manual add with partial data: only what is empty is filled, a wish keeps its cover', async (t) => {
  let online = true;
  let covers = 0;
  const { call, login, dataDir } = await start(t, (url) => {
    if (String(url).includes('covers.openlibrary.org')) { covers++; return online ? new Response(Buffer.from([0xff, 0xd8, 0xff, covers, 0xff, 0xd9])) : new Response('', { status: 404 }); }
    return manualSources(url);
  });
  const c = await login();
  await call('POST', '/api/wishlist', { isbn: '9780306406157' }, c);
  const file = path.join(dataDir, 'covers', '9780306406157.jpg');
  const wishCover = fs.readFileSync(file);
  const { book } = await (await call('POST', '/api/books', { manual: true, isbn: '9780306406157', title: 'Mine' }, c)).json();
  assert.deepStrictEqual([book.title, book.authors, book.publisher, book.year, book.genres], ['Mine', ['Ada Rossi'], 'Ed', '1999', ['Fantascienza']]);
  assert.deepStrictEqual(fs.readFileSync(file), wishCover);
  assert.deepStrictEqual(await (await call('GET', '/api/wishlist', null, c)).json(), []);
});

test('manual add with all sources failing: saved, and it can be looked up again', async (t) => {
  let online = false;
  const { call, login } = await start(t, (url) => (online ? manualSources(url) : Promise.reject(new DOMException('timeout', 'TimeoutError'))));
  const c = await login();
  const r = await call('POST', '/api/books', { manual: true, isbn: '9780306406157', title: 'Alone' }, c);
  assert.strictEqual(r.status, 201);
  const { book } = await r.json();
  assert.deepStrictEqual([book.title, book.cover, book.lookup], ['Alone', null, 'failed']);
  online = true;
  const again = (await (await call('POST', '/api/books/9780306406157/lookup', {}, c)).json()).book;
  assert.deepStrictEqual([again.title, again.cover, again.genres, again.lookup], ['Alone', '9780306406157.jpg', ['Fantascienza'], undefined]);
});

test('adding the barcode gets the source genres, unless they were chosen by hand', async (t) => {
  for (const manual of [false, true]) {
    const { call, login } = await start(t, manualSources);
    const c = await login();
    const { book } = await (await call('POST', '/api/books', { manual: true, title: 'Bare', publisher: 'Mine' }, c)).json();
    if (manual) await call('PATCH', `/api/books/${book.isbn}`, { genres: ['Poesia'] }, c);
    const moved = (await (await call('POST', `/api/books/${book.isbn}/isbn`, { isbn: '9780306406157' }, c)).json()).book;
    assert.deepStrictEqual([moved.genres, moved.publisher, moved.title], [manual ? ['Poesia'] : ['Fantascienza'], 'Mine', 'Bare']);
    assert.deepStrictEqual(await (await call('GET', '/api/books/9780306406157', null, c)).json(), moved);
  }
});

test('recover from a daily copy: dates, missing books, restore only adds, dates checked, session needed', async (t) => {
  const { call, login, dataDir } = await start(t);
  const c = await login();
  const get = async (p) => (await call('GET', p, undefined, c)).json();
  const dir = path.join(dataDir, 'backups');
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'covers'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'covers', '9788893420938.jpg'), JPEG);
  const emma = { isbn: '9780306406157', title: 'Emma', authors: ['Jane Austen'], notes: 'mine', rating: 5, cover: '9780306406157.jpg', coverSource: 'user' };
  const kept = { isbn: '9788893420938', title: 'Kept cover', authors: [], cover: '9788893420938.jpg' };
  const manual = { isbn: 'm0123456789ab', title: 'Persuasion', authors: ['Jane Austen'], cover: null };
  const owned = { isbn: '9780804429573', title: 'Persuasion', authors: ['Austen, Jane'], cover: null };
  fs.writeFileSync(path.join(dataDir, 'books.json'), JSON.stringify([{ ...owned, notes: 'now' }]));
  fs.writeFileSync(path.join(dir, 'books-2026-01-02.json'), JSON.stringify([owned, emma, kept, manual, null]));
  fs.writeFileSync(path.join(dir, 'books-2026-01-03.json'), '{broken');
  fs.writeFileSync(path.join(dir, 'notes-2026-01-04.json'), '{}');
  assert.deepStrictEqual(await get('/api/backups'), { dates: ['2026-01-03', '2026-01-02'] });

  assert.deepStrictEqual((await get('/api/backups/2026-01-02')).books, [
    { isbn: emma.isbn, title: 'Emma', authors: ['Jane Austen'], sameTitle: false },
    { isbn: kept.isbn, title: 'Kept cover', authors: [], sameTitle: false },
    { isbn: manual.isbn, title: 'Persuasion', authors: ['Jane Austen'], sameTitle: true },
  ]);
  assert.strictEqual((await call('GET', '/api/backups/2026-01-03', undefined, c)).status, 500);
  for (const p of ['2026-01-09', '..%2Fbooks', '..%2F..%2Fbooks.json', '2026-1-2', 'books-2026-01-02']) {
    assert.strictEqual((await call('GET', `/api/backups/${p}`, undefined, c)).status, 404, p);
  }
  for (const [m, p] of [['GET', '/api/backups'], ['GET', '/api/backups/2026-01-02'], ['POST', '/api/backups/2026-01-02/restore']]) {
    assert.strictEqual((await call(m, p, m === 'POST' ? { isbns: [emma.isbn] } : undefined)).status, 401, `${m} ${p}`);
  }
  for (const isbns of [undefined, [], 'x', ['../x']]) {
    assert.strictEqual((await call('POST', '/api/backups/2026-01-02/restore', { isbns }, c)).status, 400);
  }

  const isbns = [emma.isbn, kept.isbn, owned.isbn, '9781234567897'];
  const r = await (await call('POST', '/api/backups/2026-01-02/restore', { isbns }, c)).json();
  assert.deepStrictEqual(r.books.map((b) => b.isbn), [emma.isbn, kept.isbn]);
  const all = await get('/api/books');
  assert.deepStrictEqual(all, [
    { ...owned, notes: 'now' },
    { isbn: emma.isbn, title: 'Emma', authors: ['Jane Austen'], notes: 'mine', rating: 5, cover: null },
    kept,
  ]);
  // one write: the previous state is in the .bak
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dataDir, 'books.json.bak'), 'utf8')).length, 1);
  assert.deepStrictEqual((await (await call('POST', '/api/backups/2026-01-02/restore', { isbns }, c)).json()).books, []);
});

test('recover from a daily copy: no copy yet', async (t) => {
  const { call, login } = await start(t);
  const c = await login();
  assert.deepStrictEqual(await (await call('GET', '/api/backups', undefined, c)).json(), { dates: [] });
});

test('POST book with a location: saved with the book, not moved if owned, refused over 80 characters', async (t) => {
  const { call, login, dataDir } = await start(t);
  const c = await login();
  const isbn = '9780306406157';
  const stored = async () => (await call('GET', `/api/books/${isbn}`, undefined, c)).json();

  for (const location of ['x'.repeat(81), 7]) {
    const r = await call('POST', '/api/books', { isbn, location }, c);
    assert.strictEqual(r.status, 400);
  }
  assert.strictEqual((await call('GET', `/api/books/${isbn}`, undefined, c)).status, 404);

  let r = await call('POST', '/api/books', { isbn, location: '  Shelf A  ' }, c);
  assert.deepStrictEqual([r.status, (await r.json()).book.location], [201, 'Shelf A']);
  assert.strictEqual((await stored()).location, 'Shelf A');
  // the book's first write already has it: there is no earlier version to back up
  assert.ok(!fs.existsSync(path.join(dataDir, 'books.json.bak')));

  r = await call('POST', '/api/books', { isbn, location: 'Shelf B' }, c);
  assert.deepStrictEqual([r.status, (await r.json()).book.location], [200, 'Shelf A']);
  assert.strictEqual((await stored()).location, 'Shelf A');

  for (const [other, location] of [['9780804429573', ''], ['9781234567897', null]]) {
    r = await call('POST', '/api/books', { isbn: other, location }, c);
    assert.strictEqual(r.status, 201);
    assert.ok(!('location' in (await r.json()).book));
  }
});
