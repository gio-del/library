'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWishlist } = require('../lib/wishlist');
const { createServer, readConfig } = require('../server');

test('wishlist: no duplicates, survives a restart, .bak copy and damaged file', async () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lib-wish-')), 'dati');
  const w = createWishlist(dir);
  assert.deepStrictEqual(await w.list(), []);
  assert.strictEqual(await w.add({ isbn: '1', title: 'A' }), true);
  assert.strictEqual(await w.add({ isbn: '1', title: 'B' }), false);
  await w.add({ isbn: '2', title: 'C' });
  assert.ok(fs.existsSync(path.join(dir, 'wishlist.json.bak')));
  assert.deepStrictEqual((await createWishlist(dir).list()).map((x) => x.isbn), ['1', '2']);
  assert.strictEqual((await w.remove('1')).title, 'A');
  assert.strictEqual(await w.remove('1'), null);
  fs.writeFileSync(path.join(dir, 'wishlist.json'), '{rotto');
  assert.deepStrictEqual((await createWishlist(dir).list()).map((x) => x.isbn), ['1', '2']);
});

test('wishlist: restore puts the item back in its previous position and saves', async () => {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lib-wish-')), 'dati');
  const w = createWishlist(dir);
  for (const isbn of ['1', '2', '3']) await w.add({ isbn, title: isbn });
  const info = {};
  const gone = await w.remove('2', info);
  assert.strictEqual(info.index, 1);
  assert.strictEqual(await w.restore(gone, info.index), 1);
  assert.strictEqual(await w.restore(gone, 1), false);
  assert.deepStrictEqual((await createWishlist(dir).list()).map((x) => x.isbn), ['1', '2', '3']);
  await w.remove('3'); await w.remove('2');
  assert.strictEqual(await w.restore(gone, 9), 1); // index past the end: appended
});

const ISBN = '9780306406157';
const COVER = Buffer.from([0xff, 0xd8, 0xff, 0x01, 0xff, 0xd9]);
const json = (o) => new Response(JSON.stringify(o));

// Server with one wish (title, authors, cover); `mode` says what the sources answer.
async function start(t) {
  const state = { mode: 'down' };
  const fetchFn = async (url) => {
    const u = String(url);
    if (state.mode === 'down') throw new Error('offline');
    if (u.includes(`/isbn/${ISBN}.json`)) return json({ title: 'From the catalog', publishers: ['Ed'] });
    return new Response('', { status: 404 });
  };
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-bought-'));
  await createWishlist(dataDir).add({ isbn: ISBN, title: 'Wished title', authors: ['Ada Rossi'], cover: `${ISBN}.jpg`, added: '2026-01-01T00:00:00.000Z' });
  fs.mkdirSync(path.join(dataDir, 'covers'));
  fs.writeFileSync(path.join(dataDir, 'covers', `${ISBN}.jpg`), COVER);
  const server = createServer({ config: readConfig({ DATA_DIR: dataDir, AUTH_PASSWORD: 'segreto', PORT: '0' }), fetchFn });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'segreto' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = async (method, p, body) => (await fetch(base + p, { method, headers: { cookie, 'content-type': 'application/json' }, body: body && JSON.stringify(body) })).json();
  const coverOf = async () => Buffer.from(await (await fetch(`${base}/covers/${ISBN}.jpg`, { headers: { cookie } })).arrayBuffer());
  return { state, call, coverOf };
}

test('bought with every source failing: title, authors and cover come from the wish and survive a failed retry', async (t) => {
  const { call, coverOf } = await start(t);
  const { book } = await call('POST', '/api/books', { isbn: ISBN });
  const expected = { title: 'Wished title', authors: ['Ada Rossi'], cover: `${ISBN}.jpg`, lookup: 'failed' };
  const pick = (b) => ({ title: b.title, authors: b.authors, cover: b.cover, lookup: b.lookup });
  assert.deepStrictEqual(pick(book), expected);
  assert.deepStrictEqual(await call('GET', '/api/wishlist'), []);
  assert.deepStrictEqual(pick((await call('POST', `/api/books/${ISBN}/lookup`)).book), expected);
  await call('POST', '/api/books/lookup-failed');
  assert.deepStrictEqual(pick((await call('GET', '/api/books'))[0]), expected);
  assert.deepStrictEqual(await coverOf(), COVER);
});

test('bought with a partial result: only the empty fields come from the wish', async (t) => {
  const { state, call } = await start(t);
  state.mode = 'partial';
  const { book } = await call('POST', '/api/books', { isbn: ISBN });
  assert.strictEqual(book.title, 'From the catalog');
  assert.deepStrictEqual(book.authors, ['Ada Rossi']);
  assert.strictEqual(book.cover, `${ISBN}.jpg`);
  assert.strictEqual(book.lookup, undefined);
});

test('added by hand with the ISBN of a wish: the wish is removed and its cover stays with the book', async (t) => {
  const { call, coverOf } = await start(t);
  const { book } = await call('POST', '/api/books', { manual: true, isbn: ISBN, title: 'Mine' });
  assert.strictEqual(book.title, 'Mine');
  assert.strictEqual(book.cover, `${ISBN}.jpg`);
  assert.deepStrictEqual(await call('GET', '/api/wishlist'), []);
  assert.deepStrictEqual(await coverOf(), COVER);
});

test('wish from a search result: its title and authors are used only where the sources give nothing', async (t) => {
  const { state, call } = await start(t);
  await call('DELETE', `/api/wishlist/${ISBN}`);
  const known = { isbn: ISBN, title: '  Chosen title ', authors: ['Ada Rossi', ' '] };
  const down = await call('POST', '/api/wishlist', known);
  assert.deepStrictEqual([down.status, down.item.title, down.item.authors, down.item.cover], ['saved', 'Chosen title', ['Ada Rossi'], null]);
  assert.strictEqual((await call('POST', '/api/wishlist', known)).status, 'exists');
  assert.strictEqual((await call('GET', '/api/wishlist')).length, 1);
  await call('DELETE', `/api/wishlist/${ISBN}`);
  state.mode = 'partial';
  const partial = await call('POST', '/api/wishlist', known);
  assert.deepStrictEqual([partial.item.title, partial.item.authors], ['From the catalog', ['Ada Rossi']]);
  await call('DELETE', `/api/wishlist/${ISBN}`);
  assert.deepStrictEqual(await call('POST', '/api/wishlist', { isbn: ISBN, title: 3 }), { error: 'Invalid field' });
  assert.deepStrictEqual(await call('POST', '/api/wishlist', { isbn: ISBN, authors: 'Ada' }), { error: 'Invalid authors' });
  assert.deepStrictEqual(await call('GET', '/api/wishlist'), []);
});
