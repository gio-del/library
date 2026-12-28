'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { searchBooks, searchBooksDetailed } = require('../lib/search');
const { createServer, readConfig } = require('../server');

const json = (o, status = 200) => new Response(JSON.stringify(o), { status });
const timeout = () => Promise.reject(new DOMException('timeout', 'TimeoutError'));
const olDocs = { docs: [
  { title: 'Persuasione', author_name: ['Jane Austen'], publisher: ['Newton'], first_publish_year: 1817, isbn: ['bad', '9788893420938'], number_of_pages_median: 250, language: ['ita'] },
  { title: 'Senza ISBN', author_name: ['X'] },
  null, { title: 5 },
] };
const sbnRecs = { briefRecords: [
  { titolo: 'Persuasione / Jane Austen', autorePrincipale: 'Austen, Jane', editore: 'Rizzoli', annoPubblicazione: '2001', isbn: '978-88-93420-93-8' },
  { titolo: 'Altro', autorePrincipale: 'Rossi, Mario', pubblicazione: 'Milano : Ed, 1999' },
] };
const gbItems = { items: [
  { volumeInfo: { title: 'Emma', subtitle: 'romanzo', authors: ['Jane Austen'], publisher: 'Einaudi', publishedDate: '2020-05-01', pageCount: 400, language: 'it', industryIdentifiers: [{ type: 'OTHER', identifier: 'x' }, { type: 'ISBN_13', identifier: '9788806222000' }] } },
  { volumeInfo: { title: 'Persuasione', industryIdentifiers: [{ type: 'ISBN_10', identifier: '8893420937' }] } },
  null, { volumeInfo: {} },
] };
const fake = ({ ol, sbn, gb }) => (url) => {
  const u = String(url);
  if (u.includes('openlibrary.org/search.json')) return typeof ol === 'function' ? ol() : ol;
  if (u.includes('opac.sbn.it')) return typeof sbn === 'function' ? sbn() : sbn;
  if (u.includes('googleapis.com')) return typeof gb === 'function' ? gb() : (gb || new Response('', { status: 404 }));
  return new Response('', { status: 404 });
};

test('valid responses: validated candidates, unique ISBNs, fields from the sources', async () => {
  const r = await searchBooks('Persuasione', 'Austen', fake({ ol: json(olDocs), sbn: json(sbnRecs) }));
  assert.deepStrictEqual(r.map((c) => c.title), ['Persuasione', 'Persuasione', 'Senza ISBN', 'Altro'].filter((_, i) => i !== 1));
  assert.deepStrictEqual(r[0], { isbn: '9788893420938', title: 'Persuasione', authors: ['Jane Austen'], publisher: 'Newton', year: '1817', pages: '250', language: 'Italiano', source: 'openlibrary' });
  const other = r.find((c) => c.title === 'Altro');
  assert.deepStrictEqual([other.isbn, other.authors, other.year, other.source], ['', ['Mario Rossi'], '1999', 'sbn']);
});

test('at most 8 candidates', async () => {
  const many = { docs: Array.from({ length: 20 }, (_, i) => ({ title: `T${i}` })) };
  assert.strictEqual((await searchBooks('T', '', fake({ ol: json(many), sbn: json({ briefRecords: [] }) }))).length, 8);
});

test('empty or malformed responses: empty list', async () => {
  for (const body of [{ docs: [] }, { docs: 'x' }, [], null]) {
    assert.deepStrictEqual(await searchBooks('T', '', fake({ ol: json(body), sbn: json({ briefRecords: 'x' }) })), []);
  }
  assert.deepStrictEqual(await searchBooks('T', '', fake({ ol: new Response('non json'), sbn: new Response('', { status: 500 }) })), []);
});

test('one source down or timing out: the other answers; both down: empty', async () => {
  const a = await searchBooks('P', '', fake({ ol: timeout, sbn: json(sbnRecs) }));
  assert.ok(a.length && a.every((c) => c.source === 'sbn'));
  const b = await searchBooks('P', '', fake({ ol: json(olDocs), sbn: new Response('', { status: 503 }) }));
  assert.ok(b.length && b.every((c) => c.source === 'openlibrary'));
  assert.deepStrictEqual(await searchBooks('P', '', fake({ ol: timeout, sbn: timeout })), []);
});

test('GET /api/search: session, title or author required, candidates', async (t) => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-srch-'));
  const config = readConfig({ DATA_DIR: dataDir, AUTH_PASSWORD: 'segreto', PORT: '0' });
  const server = createServer({ config, fetchFn: fake({ ol: () => json(olDocs), sbn: () => json(sbnRecs), gb: () => json({ items: [] }) }) });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  assert.strictEqual((await fetch(`${base}/api/search?title=x`)).status, 401);
  const sid = (await fetch(`${base}/api/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'segreto' }) })).headers.get('set-cookie').split(';')[0];
  const get = (q) => fetch(`${base}/api/search?${q}`, { headers: { cookie: sid } });
  assert.strictEqual((await get('')).status, 400);
  assert.strictEqual((await get('title=%20&author=%20')).status, 400);
  const byAuthor = await get('author=Jane%20Austen');
  assert.strictEqual(byAuthor.status, 200);
  assert.ok((await byAuthor.json()).candidates.length > 0);
  const ok = await (await get('title=Persuasione&author=Austen')).json();
  assert.ok(ok.candidates.length > 0 && ok.candidates.length <= 8);
  assert.deepStrictEqual(ok.failed, []);
});

test('searchBooksDetailed tells which sources did not answer', async () => {
  const one = await searchBooksDetailed('P', '', fake({ ol: json({ docs: [] }), sbn: new Response('', { status: 503 }), gb: json({ items: [] }) }));
  assert.deepStrictEqual(one, { results: [], failed: ['sbn'] });
  const none = await searchBooksDetailed('P', '', fake({ ol: json({ docs: [] }), sbn: json({ briefRecords: [] }), gb: json({ items: [] }) }));
  assert.deepStrictEqual(none, { results: [], failed: [] });
  const all = await searchBooksDetailed('P', '', fake({ ol: new Response('', { status: 500 }), sbn: new Response('', { status: 500 }), gb: new Response('', { status: 429 }) }));
  assert.deepStrictEqual(all.failed, ['openlibrary', 'sbn', 'googlebooks']);
});

test('Google Books: the only source that finds something', async () => {
  const r = await searchBooks('Emma', '', fake({ ol: json({ docs: [] }), sbn: json({ briefRecords: [] }), gb: json(gbItems) }));
  assert.deepStrictEqual(r[0], { isbn: '9788806222000', title: 'Emma: romanzo', authors: ['Jane Austen'], publisher: 'Einaudi', year: '2020', pages: '400', language: 'Italiano', source: 'googlebooks' });
  assert.strictEqual(r.length, 2);
  assert.ok(r.every((c) => c.source === 'googlebooks'));
});

test('Google Books 429 or timeout: the other two sources remain', async () => {
  for (const gb of [() => new Response('', { status: 429 }), timeout]) {
    const r = await searchBooks('P', '', fake({ ol: json(olDocs), sbn: json(sbnRecs), gb }));
    assert.ok(r.length >= 3 && r.every((c) => c.source !== 'googlebooks'));
  }
});

test('three sources: no duplicate ISBN, at most 8', async () => {
  const many = { docs: Array.from({ length: 20 }, (_, i) => ({ title: `T${i}`, isbn: [`97888934209${String(i % 10)}`.slice(0, 13)] })) };
  const r = await searchBooks('T', '', fake({ ol: json(many), sbn: json(sbnRecs), gb: json(gbItems) }));
  assert.ok(r.length <= 8);
  const isbns = r.map((c) => c.isbn).filter(Boolean);
  assert.strictEqual(new Set(isbns).size, isbns.length);
  assert.ok(r.some((c) => c.source === 'googlebooks'));
});

test('author only: every source is asked for the author, with a limit and a timeout, and no title', async () => {
  const asked = [];
  const inner = fake({ ol: json(olDocs), sbn: json(sbnRecs), gb: json(gbItems) });
  await searchBooks('', 'Jane Austen', (url, init) => { asked.push({ url: new URL(url), signal: init.signal }); return inner(url); });
  const [ol, sbn, gb] = ['openlibrary.org', 'opac.sbn.it', 'www.googleapis.com'].map((h) => asked.find((a) => a.url.hostname === h).url.searchParams);
  assert.deepStrictEqual([ol.get('author'), ol.has('title'), ol.get('limit')], ['Jane Austen', false, '8']);
  assert.deepStrictEqual([sbn.get('autore'), sbn.has('titolo'), sbn.get('rows')], ['Jane Austen', false, '8']);
  assert.deepStrictEqual([gb.get('q'), gb.get('maxResults')], ['inauthor:"Jane Austen"', '8']);
  assert.ok(asked.every((a) => a.signal instanceof AbortSignal));
});

test('author only: a title is listed once, preferring an edition with ISBN; a failing source does not block', async () => {
  const ol = { docs: [{ title: 'Emma' }, { title: 'Persuasione', isbn: ['9788893420938'] }] };
  const sbn = { briefRecords: [{ titolo: 'EMMA / Jane Austen', isbn: '9788806222000' }, { titolo: 'Persuasione', isbn: '9780306406157' }] };
  const r = await searchBooksDetailed('', 'Jane Austen', fake({ ol: json(ol), sbn: json(sbn), gb: timeout }));
  assert.deepStrictEqual(r.results.map((c) => [c.title, c.isbn]), [['EMMA', '9788806222000'], ['Persuasione', '9788893420938']]);
  assert.deepStrictEqual(r.failed, ['googlebooks']);
});
