'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWishlist } = require('../lib/wishlist');
const { createNotes } = require('../lib/notes');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lib-daily-'));
const read = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

// Each kind: how to open it, how to make the n-th save, and what a file of it says.
const kinds = {
  wishlist: {
    open: createWishlist,
    save: (w, n) => w.add({ isbn: String(n) }),
    content: (f) => read(f).map((x) => x.isbn).join(','),
    states: ['1', '1,2', '1,2,3'],
  },
  notes: {
    open: createNotes,
    save: (n, i) => n.put(`text ${i}`, i - 1, `t${i}`),
    content: (f) => read(f).text,
    states: ['text 1', 'text 2', 'text 3'],
  },
};

for (const [name, k] of Object.entries(kinds)) {
  const copyOf = (dir, d) => path.join(dir, 'backups', `${name}-${d}.json`);

  test(`${name}: the first save of a day keeps the state before it, the second leaves the copy alone`, async () => {
    const dir = tmp();
    let day = new Date(2026, 10, 1, 12);
    const s = k.open(dir, { now: () => day });
    await k.save(s, 1);
    day = new Date(2026, 10, 2, 12);
    await k.save(s, 2);
    assert.strictEqual(k.content(copyOf(dir, '2026-11-02')), k.states[0]);
    await k.save(s, 3);
    assert.strictEqual(k.content(copyOf(dir, '2026-11-02')), k.states[0]);
    assert.strictEqual(fs.statSync(copyOf(dir, '2026-11-02')).mode & 0o777, 0o600);
    assert.strictEqual(fs.statSync(path.join(dir, 'backups')).mode & 0o777, 0o700);
  });

  test(`${name}: the last 14 copies are kept and the other kinds are not touched`, async () => {
    const dir = tmp();
    const others = ['books', 'wishlist', 'notes'].filter((o) => o !== name).map((o) => `${o}-2000-01-01.json`);
    fs.mkdirSync(path.join(dir, 'backups'));
    for (const o of others) fs.writeFileSync(path.join(dir, 'backups', o), 'x');
    let day;
    const s = k.open(dir, { now: () => day });
    for (let i = 1; i <= 16; i++) {
      day = new Date(2026, 10, i, 12);
      await k.save(s, i);
    }
    const names = fs.readdirSync(path.join(dir, 'backups'));
    const mine = names.filter((n) => n.startsWith(`${name}-`)).sort();
    assert.strictEqual(mine.length, 14);
    assert.strictEqual(mine[0], `${name}-2026-11-03.json`);
    for (const o of others) assert.ok(names.includes(o));
  });

  test(`${name}: a failed copy is logged and the save goes through`, async (t) => {
    const dir = tmp();
    fs.writeFileSync(path.join(dir, 'backups'), 'not a folder');
    const warn = t.mock.method(console, 'warn', () => {});
    await k.save(k.open(dir), 1);
    assert.strictEqual(k.content(path.join(dir, `${name}.json`)), k.states[0]);
    assert.ok(warn.mock.calls.some((c) => /daily copy/.test(c.arguments[0])));
  });

  test(`${name}: a damaged file started from .bak is not copied`, async (t) => {
    const dir = tmp();
    let day = new Date(2026, 10, 1, 12);
    const first = k.open(dir, { now: () => day });
    await k.save(first, 1);
    await k.save(first, 2);
    fs.writeFileSync(path.join(dir, `${name}.json`), '{broken');
    t.mock.method(console, 'warn', () => {});
    day = new Date(2026, 10, 2, 12);
    const again = k.open(dir, { now: () => day });
    await k.save(again, name === 'notes' ? 2 : 3);
    assert.ok(!fs.existsSync(copyOf(dir, '2026-11-02')));
    await k.save(again, name === 'notes' ? 3 : 4);
    assert.doesNotThrow(() => k.content(copyOf(dir, '2026-11-02')));
  });
}
