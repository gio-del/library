'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer, readConfig } = require('../server');

const ISBN = '9780306406157';
const CATALOG = Buffer.from([0xff, 0xd8, 0xff, 0x01, 0xff, 0xd9]);
const MINE = Buffer.from([0xff, 0xd8, 0xff, 0x02, 0xff, 0xd9]);
const json = (o) => new Response(JSON.stringify(o));

// Fonti finte e controllabili: spente finché `online` è falso; `hold()` le ferma a metà ricerca.
async function start(t) {
  let online = false;
  let gate = null;
  let reached = () => {};
  const fetchFn = async (url) => {
    const u = String(url);
    reached();
    if (gate) await gate;
    if (!online) return new Response('', { status: 404 });
    if (u.includes(`/isbn/${ISBN}.json`)) return json({ title: 'Dal catalogo', authors: [{ key: '/authors/OL1A' }], publishers: ['Ed'], publish_date: '1999' });
    if (u.includes('/authors/OL1A.json')) return json({ name: 'Ada Rossi' });
    if (u.includes('covers.openlibrary.org') && u.includes(ISBN)) return new Response(CATALOG);
    return new Response('', { status: 404 });
  };
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-retry-'));
  const server = createServer({ config: readConfig({ DATA_DIR: dataDir, AUTH_PASSWORD: 'segreto', PORT: '0' }), fetchFn });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'segreto' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = async (method, p, body) => {
    const raw = Buffer.isBuffer(body);
    const r = await fetch(base + p, { method, headers: { cookie, ...(body ? { 'content-type': raw ? 'image/jpeg' : 'application/json' } : {}) }, body: raw ? body : body && JSON.stringify(body) });
    return r.json();
  };
  assert.strictEqual((await call('POST', '/api/books', { isbn: ISBN })).book.lookup, 'failed');
  online = true;
  // Avvia la ricerca e la tiene ferma: torna la risposta in sospeso e la funzione per liberarla.
  const hold = async (p) => {
    let release;
    gate = new Promise((r) => { release = r; });
    const started = new Promise((r) => { reached = r; });
    const pending = call('POST', p);
    await started;
    return { pending, release: () => { gate = null; release(); } };
  };
  const coverFile = () => fs.readFileSync(path.join(dataDir, 'covers', `${ISBN}.jpg`));
  return { call, hold, coverFile, dataDir };
}

for (const [name, route] of [['ricerca singola', `/api/books/${ISBN}/lookup`], ['ricerca di tutti', '/api/books/lookup-failed']]) {
  test(`${name}: le modifiche fatte durante la ricerca restano`, async (t) => {
    const { call, hold, coverFile } = await start(t);
    const search = await hold(route);
    await call('PATCH', `/api/books/${ISBN}`, { read: true, rating: 4, notes: 'mie note', title: 'Il mio titolo' });
    await call('PUT', `/api/books/${ISBN}/cover`, MINE);
    search.release();
    await search.pending;
    const b = await call('GET', `/api/books/${ISBN}`);
    assert.deepStrictEqual([b.read, b.rating, b.notes, b.title], [true, 4, 'mie note', 'Il mio titolo']);
    assert.deepStrictEqual([b.authors, b.publisher, b.year, b.lookup], [['Ada Rossi'], 'Ed', '1999', undefined]);
    assert.strictEqual(b.coverSource, 'user');
    assert.deepStrictEqual(coverFile(), MINE);
  });

  test(`${name}: un libro eliminato durante la ricerca non ricompare`, async (t) => {
    const { call, hold, dataDir } = await start(t);
    const search = await hold(route);
    await call('DELETE', `/api/books/${ISBN}`);
    search.release();
    await search.pending;
    assert.deepStrictEqual((await call('GET', '/api/books')).books, []);
    assert.ok(!fs.existsSync(path.join(dataDir, 'covers', `${ISBN}.jpg`)));
  });
}

test('titolo e autori scritti a mano restano, i campi vuoti si compilano', async (t) => {
  const { call, coverFile } = await start(t);
  await call('PATCH', `/api/books/${ISBN}`, { title: 'Il mio titolo', authors: ['Io'] });
  const { book } = await call('POST', `/api/books/${ISBN}/lookup`);
  assert.deepStrictEqual([book.title, book.authors, book.publisher, book.year, book.cover], ['Il mio titolo', ['Io'], 'Ed', '1999', `${ISBN}.jpg`]);
  assert.deepStrictEqual(coverFile(), CATALOG);
});

test('una copertina caricata a mano non viene sostituita, anche con i dati già trovati', async (t) => {
  const { call, coverFile } = await start(t);
  await call('PUT', `/api/books/${ISBN}/cover`, MINE);
  for (let i = 0; i < 2; i++) await call('POST', `/api/books/${ISBN}/lookup`);
  assert.deepStrictEqual(coverFile(), MINE);
});
