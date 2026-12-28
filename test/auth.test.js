'use strict';
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAuth } = require('../lib/auth');

const mk = (dir, now) => createAuth({ user: 'u', password: 'p', now, dataDir: dir });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'auth-'));
const read = (dir) => JSON.parse(fs.readFileSync(path.join(dir, 'sessions.json'), 'utf8'));
const open = (dir, user, password) => createAuth({ user, password, dataDir: dir });

test('the session survives a restart, logout still applies afterwards', () => {
  const dir = tmp();
  const { token } = mk(dir).login('u', 'p');
  const b = mk(dir);
  assert.ok(b.valid(token));
  assert.ok(!b.valid('sconosciuto'));
  b.logout(token);
  assert.ok(!mk(dir).valid(token));
});

test('sessions.json does not contain the plain token, has mode 0600', () => {
  const dir = tmp();
  const { token } = mk(dir).login('u', 'p');
  const f = path.join(dir, 'sessions.json');
  assert.ok(!fs.readFileSync(f, 'utf8').includes(token));
  assert.strictEqual(fs.statSync(f).mode & 0o777, 0o600);
});

test('expiry and file cleanup', () => {
  const dir = tmp();
  let t = 1000;
  const now = () => t;
  const { token } = mk(dir, now).login('u', 'p');
  t += 31 * 24 * 3600 * 1000;
  const b = mk(dir, now);
  assert.ok(!b.valid(token));
  assert.deepStrictEqual(read(dir).sessions, {});
  const t2 = b.login('u', 'p').token;
  assert.strictEqual(Object.keys(read(dir).sessions).length, 1);
  assert.ok(mk(dir, now).valid(t2));
});

test('damaged or missing file: starts with no sessions', () => {
  const dir = tmp();
  assert.ok(!mk(dir).valid('x'));
  fs.writeFileSync(path.join(dir, 'sessions.json'), '{rotto');
  const warn = console.warn; let msg = '';
  console.warn = (m) => { msg += m; };
  try { const a = mk(dir); assert.ok(!a.valid('x')); assert.ok(a.login('u', 'p').token); } finally { console.warn = warn; }
  assert.match(msg, /sessions\.json/);
});

test('5 failed attempts give «troppi» and are not persisted', () => {
  const dir = tmp();
  const a = mk(dir);
  for (let i = 0; i < 5; i++) assert.strictEqual(a.login('u', 'x').error, 'credenziali');
  assert.strictEqual(a.login('u', 'p').error, 'troppi');
  assert.ok(mk(dir).login('u', 'p').token);
});

for (const [name, user, password] of [['password', 'u', 'new'], ['user', 'new', 'p']]) {
  test(`a restart with a new ${name} drops the saved sessions for good`, () => {
    const dir = tmp();
    const { token } = mk(dir).login('u', 'p');
    assert.ok(!open(dir, user, password).valid(token));
    assert.ok(!mk(dir).valid(token), 'going back to the old credentials does not revive them');
  });
}

test('user and password are not interchangeable across the boundary', () => {
  const dir = tmp();
  const { token } = open(dir, 'ab', 'c').login('ab', 'c');
  assert.ok(!open(dir, 'a', 'bc').valid(token));
});

test('sessions.json holds neither the password nor the token, also after a change', () => {
  const dir = tmp();
  const { token } = open(dir, 'u', 'secret-password-1').login('u', 'secret-password-1');
  const f = path.join(dir, 'sessions.json');
  for (const password of ['secret-password-1', 'secret-password-2']) {
    open(dir, 'u', password);
    const text = fs.readFileSync(f, 'utf8');
    assert.ok(!text.includes('secret-password') && !text.includes(token));
    assert.strictEqual(fs.statSync(f).mode & 0o777, 0o600);
  }
});

test('the old format loads, its sessions are dropped once', () => {
  const dir = tmp();
  const token = 'a'.repeat(64);
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  fs.writeFileSync(path.join(dir, 'sessions.json'), JSON.stringify({ [hash]: Date.now() + 60000 }), { mode: 0o600 });
  const a = mk(dir);
  assert.ok(!a.valid(token));
  assert.deepStrictEqual(read(dir).sessions, {});
  const fresh = a.login('u', 'p').token;
  assert.ok(mk(dir).valid(fresh));
});
