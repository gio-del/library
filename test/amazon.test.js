'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { resolveIsbn } = require('../lib/amazon');

const ISBN = '9780306406157';
const noFetch = () => assert.fail('nessuna richiesta attesa');
const redirect = (location, status = 301) => new Response(null, { status, headers: location ? { location } : {} });

test('ISBN-10 dai link di Amazon, anche dentro un testo condiviso, senza contattare nessuno', async () => {
  for (const text of [
    'https://www.amazon.it/dp/0306406152',
    'amazon.it/dp/0306406152',
    'http://amazon.it/gp/product/0306406152?ref=x',
    'https://www.amazon.it/Un-titolo/dp/0306406152/ref=sr_1_1',
    'https://m.amazon.it/gp/aw/d/0306406152',
    'Guarda questo libro: (https://www.amazon.com/dp/0306406152).',
  ]) assert.deepStrictEqual(await resolveIsbn(text, noFetch), { isbn: ISBN }, text);
});

test('senza ISBN o fuori dagli host in lista: errore in italiano e nessuna richiesta', async () => {
  const cases = [
    ['https://www.amazon.it/dp/B08N5WRWNW', /Kindle/],
    ['https://www.amazon.it/dp/0306406153', /ISBN/],
    ['https://www.amazon.it/s?k=dune', /ISBN/],
    ['https://evil.example/dp/0306406152', /not an Amazon link/],
    ['https://amazon.it.evil.example/dp/0306406152', /not an Amazon link/],
    ['https://amzn.eu@evil.example/d/x', /not an Amazon link/],
    ['https://amzn.eu:8443/d/x', /not an Amazon link/],
    ['http://127.0.0.1/dp/0306406152', /not an Amazon link/],
    ['file:///etc/passwd', /not an Amazon link/],
    ['solo parole', /not an Amazon link/],
    [undefined, /not an Amazon link/],
  ];
  for (const [text, msg] of cases) {
    const r = await resolveIsbn(text, noFetch);
    assert.strictEqual(r.status, 400, String(text));
    assert.match(r.error, msg, String(text));
  }
});

test('link corto: una richiesta in https, redirect manuale e timeout; la pagina non si scarica', async () => {
  const calls = [];
  const r = await resolveIsbn('http://amzn.eu/d/abc', async (url, init) => {
    calls.push([url, init.redirect, init.signal instanceof AbortSignal]);
    return redirect('https://www.amazon.it/dp/0306406152?x=1');
  });
  assert.deepStrictEqual(r, { isbn: ISBN });
  assert.deepStrictEqual(calls, [['https://amzn.eu/d/abc', 'manual', true]]);
});

test('link corto: reindirizzamento fuori lista, mancante, in errore o in cerchio', async () => {
  const calls = [];
  const out = await resolveIsbn('https://amzn.to/x', async (url) => { calls.push(url); return redirect('https://evil.example/dp/0306406152'); });
  assert.strictEqual(out.status, 400);
  assert.deepStrictEqual(calls, ['https://amzn.to/x']);
  for (const fetchFn of [async () => redirect(null, 200), async () => { throw new DOMException('timeout', 'TimeoutError'); }]) {
    assert.strictEqual((await resolveIsbn('https://amzn.to/x', fetchFn)).status, 502);
  }
  let n = 0;
  assert.strictEqual((await resolveIsbn('https://amzn.to/x', async () => { n++; return redirect('/x', 302); })).status, 502);
  assert.strictEqual(n, 3);
});
