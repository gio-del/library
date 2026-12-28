'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createStore } = require('../lib/store');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lib-store-'));

test('add, duplicate, remove and persistence', async () => {
  const dir = tmp();
  const s = createStore(dir);
  assert.deepStrictEqual(await s.list(), []);
  assert.strictEqual(await s.add({ isbn: '1' }), true);
  assert.strictEqual(await s.add({ isbn: '1' }), false);
  assert.strictEqual((await createStore(dir).list()).length, 1);
  assert.deepStrictEqual(await s.remove('1'), { isbn: '1' });
  assert.strictEqual(await s.remove('1'), null);
  assert.deepStrictEqual(await createStore(dir).list(), []);
});

test('atomic write: no temporary file and concurrent writes stay whole', async () => {
  const dir = tmp();
  const s = createStore(dir);
  await Promise.all(Array.from({ length: 20 }, (_, i) => s.add({ isbn: String(i) })));
  assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['backups', 'books.json', 'books.json.bak']);
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'books.json'), 'utf8')).length, 20);
});

test('migration: «Altro» and «Senza genere» disappear from genres, the rest stays', async () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { createStore } = require('../lib/store');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-mig-'));
  fs.writeFileSync(path.join(dir, 'books.json'), JSON.stringify([
    { isbn: '1', title: 'A', genres: ['Altro'] },
    { isbn: '2', title: 'B', genres: ['Senza genere'] },
    { isbn: '3', title: 'C', genres: ['Fantasy', 'Altro'], genresManual: true, notes: 'x' },
  ]));
  const list = await createStore(dir).list();
  assert.deepStrictEqual(list.map((b) => b.genres), [[], [], ['Fantasy']]);
  assert.strictEqual(list[2].notes, 'x');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'books.json'), 'utf8'))[0].genres, []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('books.json.bak: copy at every save, mode 0600', async () => {
  const dir = tmp();
  const s = createStore(dir);
  await s.add({ isbn: '1' });
  await s.add({ isbn: '2' });
  const bak = path.join(dir, 'books.json.bak');
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(bak, 'utf8')), [{ isbn: '1' }]);
  assert.strictEqual(fs.statSync(bak).mode & 0o777, 0o600);
  await s.update('2', (b) => ({ ...b, x: 1 }));
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(bak, 'utf8')), [{ isbn: '1' }, { isbn: '2' }]);
  await s.remove('1');
  assert.strictEqual(JSON.parse(fs.readFileSync(bak, 'utf8')).length, 2);
});

test('damaged books.json with a valid .bak: starts from the .bak', async () => {
  for (const bad of ['{"isbn":', '{"a":1}', '']) {
    const dir = tmp();
    await createStore(dir).add({ isbn: '1' });
    await createStore(dir).add({ isbn: '2' });
    fs.writeFileSync(path.join(dir, 'books.json'), bad);
    const s = createStore(dir);
    assert.deepStrictEqual(await s.list(), [{ isbn: '1' }]);
    await s.add({ isbn: '3' });
    assert.strictEqual((await createStore(dir).list()).length, 2);
    // the good .bak was not replaced by the damaged copy
    assert.doesNotThrow(() => JSON.parse(fs.readFileSync(path.join(dir, 'books.json.bak'), 'utf8')));
  }
});

test('damaged books.json and .bak: load() still throws', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'books.json'), '{rotto');
  fs.writeFileSync(path.join(dir, 'books.json.bak'), 'nope');
  await assert.rejects(createStore(dir).list(), SyntaxError);
  const d2 = tmp();
  fs.writeFileSync(path.join(d2, 'books.json'), '{rotto');
  await assert.rejects(createStore(d2).list(), SyntaxError);
});

test('first start: empty list, no error, no .bak', async () => {
  const dir = tmp();
  assert.deepStrictEqual(await createStore(dir).list(), []);
  assert.ok(!fs.existsSync(path.join(dir, 'books.json.bak')));
});

const dayFile = (dir, d) => path.join(dir, 'backups', `books-${d}.json`);

test('daily copy: 0600, one per day, holds the start-of-day state', async () => {
  const dir = tmp();
  let day = new Date(2026, 0, 5, 10);
  const s = createStore(dir, { now: () => day });
  await s.add({ isbn: '1' });
  const f = dayFile(dir, '2026-01-05');
  assert.strictEqual(fs.statSync(f).mode & 0o777, 0o600);
  assert.strictEqual(fs.statSync(path.join(dir, 'backups')).mode & 0o777, 0o700);
  const first = fs.readFileSync(f, 'utf8');
  await s.add({ isbn: '2' });
  await s.remove('1');
  assert.strictEqual(fs.readFileSync(f, 'utf8'), first);
  day = new Date(2026, 0, 6, 9);
  await s.add({ isbn: '3' });
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(dayFile(dir, '2026-01-06'), 'utf8')), [{ isbn: '2' }]);
});

test('daily copy: the last 14 are kept', async () => {
  const dir = tmp();
  let day = new Date(2026, 0, 1, 12);
  const s = createStore(dir, { now: () => day });
  for (let i = 0; i < 15; i++) {
    day = new Date(2026, 0, 1 + i, 12);
    await s.add({ isbn: String(i) });
  }
  const names = fs.readdirSync(path.join(dir, 'backups')).sort();
  assert.strictEqual(names.length, 14);
  assert.strictEqual(names[0], 'books-2026-01-02.json');
  assert.strictEqual(names[13], 'books-2026-01-15.json');
});

test('daily copy: if the folder is not writable the save still succeeds', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'backups'), 'non una cartella');
  const warn = console.warn;
  const logs = [];
  console.warn = (m) => logs.push(m);
  try {
    const s = createStore(dir);
    assert.strictEqual(await s.add({ isbn: '1' }), true);
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, 'books.json'), 'utf8')).length, 1);
  } finally { console.warn = warn; }
  assert.ok(logs.some((m) => /daily copy/.test(m)));
});

test('bulk: a single write, delete, rollback if the save fails', async () => {
  const dir = tmp();
  const s = createStore(dir);
  for (const i of ['1', '2', '3']) await s.add({ isbn: i, n: 0 });
  const r = await s.bulk(['1', '2', '9', '1'], (b) => (b.isbn === '1' ? { ...b, n: 1 } : null));
  assert.deepStrictEqual([r.updated.length, r.removed.length, r.missing], [1, 1, ['9']]);
  assert.deepStrictEqual(await createStore(dir).list(), [{ isbn: '1', n: 1 }, { isbn: '3', n: 0 }]);
  fs.rmSync(path.join(dir, 'books.json.bak'));
  fs.mkdirSync(path.join(dir, 'books.json.bak'));
  fs.writeFileSync(path.join(dir, 'x'), '');
  await assert.rejects(s.bulk(['3'], () => null));
  assert.strictEqual((await s.list()).length, 2);
});

test('addMissing: adds only the missing ISBNs in one write; update without a change writes nothing', async () => {
  const dir = tmp();
  const s = createStore(dir);
  await s.add({ isbn: '1' });
  await s.add({ isbn: '2' });
  const file = path.join(dir, 'books.json');
  const before = fs.readFileSync(file, 'utf8');
  const r = await s.addMissing([{ isbn: '1', x: 1 }, { isbn: '3' }, { isbn: '3' }, { isbn: '4' }]);
  assert.deepStrictEqual([r.added.map((b) => b.isbn), r.skipped], [['3', '4'], ['1', '3']]);
  assert.strictEqual(fs.readFileSync(`${file}.bak`, 'utf8'), before);
  await s.update('1', (b) => b);
  assert.strictEqual(fs.readFileSync(`${file}.bak`, 'utf8'), before);
});

test('rekey moves a book to its ISBN, refuses a taken one and rolls back a failed save', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-rekey-'));
  const store = createStore(dir);
  await store.add({ isbn: 'm000000000001', title: 'Hand', notes: 'n' });
  await store.add({ isbn: '9780141439518', title: 'Emma' });
  assert.deepStrictEqual(await store.rekey('m000000000009', '9780306406157'), { missing: true });
  assert.strictEqual((await store.rekey('m000000000001', '9780141439518')).exists.title, 'Emma');
  // a folder in the way of the temporary file makes the save fail
  const tmp = path.join(dir, `books.json.${process.pid}.tmp`);
  fs.mkdirSync(tmp);
  await assert.rejects(store.rekey('m000000000001', '9780306406157'));
  assert.strictEqual((await store.get('m000000000001')).title, 'Hand');
  assert.strictEqual(await store.get('9780306406157'), null);
  fs.rmdirSync(tmp);
  const { book } = await store.rekey('m000000000001', '9780306406157');
  assert.deepStrictEqual(book, { isbn: '9780306406157', title: 'Hand', notes: 'n' });
  assert.strictEqual(await store.get('m000000000001'), null);
  assert.ok(JSON.parse(fs.readFileSync(path.join(dir, 'books.json.bak'), 'utf8')).some((b) => b.isbn === 'm000000000001'));
});
