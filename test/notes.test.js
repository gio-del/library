'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createNotes } = require('../lib/notes');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lib-notes-'));
const disk = (dir, name) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));

test('notes: with a damaged file it starts from the .bak copy, which stays good', async () => {
  for (const broken of ['{rotto', '', 'null', '{"rev":3}']) {
    const dir = tmp();
    const n = createNotes(dir);
    await n.put('prima', 0, 't1');
    await n.put('seconda', 1, 't2');
    assert.strictEqual(disk(dir, 'notes.json.bak').text, 'prima');
    fs.writeFileSync(path.join(dir, 'notes.json'), broken);
    const again = createNotes(dir);
    assert.strictEqual((await again.get()).text, 'prima');
    await again.put('terza', 1, 't3');
    assert.strictEqual(disk(dir, 'notes.json').text, 'terza');
    assert.strictEqual(disk(dir, 'notes.json.bak').text, 'prima');
    await again.put('quarta', 2, 't4');
    assert.strictEqual(disk(dir, 'notes.json.bak').text, 'terza');
    assert.strictEqual(fs.statSync(path.join(dir, 'notes.json.bak')).mode & 0o777, 0o600);
  }
});

test('notes: damaged without a copy, error and file untouched', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'notes.json'), '{rotto');
  const n = createNotes(dir);
  await assert.rejects(n.get());
  await assert.rejects(n.restore('nuove', 't'));
  assert.strictEqual(fs.readFileSync(path.join(dir, 'notes.json'), 'utf8'), '{rotto');
});
