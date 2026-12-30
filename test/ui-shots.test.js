'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { writeData, plan, LONG } = require('../scripts/ui-shots');
const { createStore } = require('../lib/store');
const { createWishlist } = require('../lib/wishlist');
const root = path.join(__dirname, '..');

test('./ui-shots is executable and names the folder of the app page', () => {
  const script = path.join(root, 'ui-shots');
  assert.ok(fs.statSync(script).mode & 0o111);
  assert.match(fs.readFileSync(script, 'utf8'), /^# ui-page: app frontend\/$/m);
});

test('screenshots: phone first, both themes, flat names, at most 60', () => {
  const shots = plan();
  const files = shots.map((s) => s.file);
  assert.ok(files.length <= 60);
  assert.strictEqual(new Set(files).size, files.length);
  for (const f of files) assert.match(f, /^[A-Za-z0-9._-]+\.png$/);
  assert.deepStrictEqual([...new Set(shots.map((s) => s.size.width))], [405, 390, 1280]);
  assert.deepStrictEqual([...new Set(shots.map((s) => s.theme))], ['light', 'dark']);
});

test('invented data: long lists and one long unbroken word, readable by the app', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lib-shots-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  writeData(dir);
  for (const list of [await createStore(dir).list(), await createWishlist(dir).list()]) {
    assert.ok(list.length >= 20);
    assert.ok(list.some((b) => b.title.includes(LONG)));
    assert.strictEqual(new Set(list.map((b) => b.isbn)).size, list.length);
  }
});
