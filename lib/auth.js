'use strict';
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
const MAX_FAILS = 5;
const FAIL_WINDOW_MS = 15 * 60 * 1000;

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

const hashToken = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');

// Ties saved sessions to the credentials they were created with: slow and salted, so the file
// does not help guessing the password. The JSON array keeps user and password apart.
const fingerprintOf = (user, password, salt) => crypto.scryptSync(JSON.stringify([user, password]), salt, 32);

// Sessions in memory, saved (only the token hash) to DATA_DIR/sessions.json if dataDir is set,
// with a fingerprint of the credentials: if they change, the saved sessions are dropped at startup;
// failed attempts stay in memory and are counted together (behind the proxy the IP is always the same).
function createAuth({ user, password, now = Date.now, dataDir }) {
  const sessions = new Map(); // token hash -> expiry
  const file = dataDir && path.join(dataDir, 'sessions.json');
  let fails = [];
  let salt;
  let fingerprint;

  function save() {
    if (!file) return;
    try {
      fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ salt, fingerprint, sessions: Object.fromEntries(sessions) }) + '\n', { mode: 0o600 });
      fs.renameSync(tmp, file);
    } catch (e) {
      console.warn(`sessions.json not saved: ${e.message}`);
    }
  }

  function prune() {
    let changed = false;
    for (const [h, exp] of sessions) if (exp < now()) { sessions.delete(h); changed = true; }
    return changed;
  }

  // True if the saved data belongs to the current credentials (and then keeps its salt).
  function sameCredentials(v) {
    if (typeof v.salt !== 'string' || typeof v.fingerprint !== 'string') return false;
    const saved = Buffer.from(v.fingerprint, 'hex');
    const current = fingerprintOf(user, password, v.salt);
    if (saved.length !== current.length || !crypto.timingSafeEqual(saved, current)) return false;
    ({ salt, fingerprint } = v);
    return true;
  }

  function load() {
    try {
      const v = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('invalid format');
      if (!sameCredentials(v)) {
        console.warn('sessions.json: credentials changed or old format, saved sessions dropped');
        return false;
      }
      for (const [h, exp] of Object.entries(v.sessions || {})) if (/^[0-9a-f]{64}$/.test(h) && Number.isFinite(exp)) sessions.set(h, exp);
    } catch (e) {
      if (e.code === 'ENOENT') return true;
      console.warn(`sessions.json unreadable (${e.message}): starting with no sessions`);
      return false;
    }
    return !prune();
  }

  if (file) {
    const upToDate = load();
    if (!fingerprint) {
      salt = crypto.randomBytes(16).toString('hex');
      fingerprint = fingerprintOf(user, password, salt).toString('hex');
    }
    // Rewritten at once, so that going back to old credentials cannot revive dropped sessions.
    if (!upToDate) save();
  }

  return {
    login(u, p) {
      fails = fails.filter((t) => now() - t < FAIL_WINDOW_MS);
      if (fails.length >= MAX_FAILS) return { error: 'troppi' };
      const ok = safeEqual(u, user) & safeEqual(p, password); // eslint-disable-line no-bitwise
      if (!ok) { fails.push(now()); return { error: 'credenziali' }; }
      const token = crypto.randomBytes(32).toString('hex');
      prune();
      sessions.set(hashToken(token), now() + SESSION_TTL_MS);
      save();
      return { token };
    },
    valid(token) {
      if (!token) return false;
      const h = hashToken(token);
      const exp = sessions.get(h);
      if (!exp) return false;
      if (exp < now()) { sessions.delete(h); save(); return false; }
      return true;
    },
    logout(token) {
      if (token && sessions.delete(hashToken(token))) save();
    },
    maxAge: SESSION_TTL_MS / 1000,
  };
}

module.exports = { createAuth };
