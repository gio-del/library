'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer, readConfig } = require('../server');

const A = '9780306406157';
const B = '9788804668237';

// Fake sources: Open Library knows both books; language and pages appear when `full` is on; `down` makes A's requests fail.
async function start(t) {
  const state = { full: false, down: false, calls: 0 };
  const fetchFn = async (url) => {
    const u = String(url);
    state.calls++;
    if (state.down && u.includes(A)) return new Response('', { status: 500 });
    if (u.includes('/isbn/')) return new Response(JSON.stringify({ title: 'T', publishers: ['Ed'], publish_date: '1999', ...(state.full ? { languages: [{ key: '/languages/eng' }], number_of_pages: 200 } : {}) }));
    return new Response('', { status: 404 });
  };
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-details-'));
  const server = createServer({ config: readConfig({ DATA_DIR: dataDir, AUTH_PASSWORD: 'segreto', PORT: '0' }), fetchFn });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const login = await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'segreto' }) });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  const call = async (method, p, body) => (await fetch(base + p, { method, headers: { cookie, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body && JSON.stringify(body) })).json();
  return { state, call };
}

test('a scanned book is saved with language and pages', async (t) => {
  const { state, call } = await start(t);
  state.full = true;
  const { book } = await call('POST', '/api/books', { isbn: A });
  assert.deepStrictEqual([book.language, book.pages, book.detailsChecked], ['Inglese', '200', true]);
});

test('existing books: filled in one go, typed values kept, a failing source does not stop the others', async (t) => {
  const { state, call } = await start(t);
  state.down = true;
  // imported books: saved without ever asking the sources
  await call('POST', '/api/books/import', [{ isbn: A, title: 'A' }, { isbn: B, title: 'B', language: 'Latino' }]);
  state.full = true;
  await call('POST', '/api/books/lookup-failed');
  let a = await call('GET', `/api/books/${A}`);
  const b = await call('GET', `/api/books/${B}`);
  assert.deepStrictEqual([a.language, a.pages, a.detailsChecked], [undefined, undefined, undefined]);
  assert.deepStrictEqual([b.title, b.language, b.pages], ['B', 'Latino', '200']);
  state.down = false;
  a = (await call('POST', `/api/books/${A}/lookup`)).book;
  assert.deepStrictEqual([a.title, a.language, a.pages], ['A', 'Inglese', '200']);
});

test('a book no source knows more about is not looked up again for language and pages', async (t) => {
  const { state, call } = await start(t);
  await call('POST', '/api/books', { manual: true, isbn: A, title: 'A' });
  const first = (await call('POST', `/api/books/${A}/lookup`)).book;
  assert.strictEqual(first.detailsChecked, true);
  const calls = state.calls;
  await call('POST', `/api/books/${A}/lookup`);
  assert.ok(state.calls - calls <= 2, 'only the missing cover is asked again');
});
