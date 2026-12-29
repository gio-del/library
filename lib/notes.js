'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { dailyCopy } = require('./dailycopy');

const MAX_HISTORY = 20;
const MAX_TEXT = 100000;

// Free notes in DATA_DIR/notes.json: text, revision and versions overwritten by another device.
// The last write wins; if the writer had not seen the last revision, the replaced
// text stays in `history`. Atomic write with a .bak copy, like wishlist.json.
function createNotes(dataDir, { now = () => new Date() } = {}) {
  const file = path.join(dataDir, 'notes.json');
  const backup = `${file}.bak`;
  let state = null;
  let fromBackup = false;
  let chain = Promise.resolve();

  async function load() {
    if (state) return;
    const read = async (f) => {
      const s = JSON.parse(await fs.readFile(f, 'utf8'));
      if (!s || typeof s.text !== 'string') throw new Error(`${path.basename(f)} does not contain the notes`);
      return { text: s.text, rev: Number(s.rev) || 0, updated: s.updated || null, history: Array.isArray(s.history) ? s.history : [] };
    };
    try {
      state = await read(file);
    } catch (e) {
      if (e.code === 'ENOENT') state = { text: '', rev: 0, updated: null, history: [] };
      else {
        try { state = await read(backup); } catch { throw e; }
        fromBackup = true;
        console.warn(`notes.json unreadable (${e.message}): starting again from notes.json.bak`);
      }
    }
  }

  async function save(next) {
    await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
    // after a recovery the main file is damaged: it must not end up over the good copy
    if (!fromBackup) {
      try { await dailyCopy(dataDir, 'notes', now, tmp); } catch (e) { console.warn(`daily copy of notes.json failed: ${e.message}`); }
      try { await fs.copyFile(file, backup); await fs.chmod(backup, 0o600); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    }
    await fs.rename(tmp, file);
    fromBackup = false;
    state = next;
  }

  function serial(fn) {
    const run = chain.then(async () => { await load(); return fn(); });
    chain = run.catch(() => {});
    return run;
  }

  return {
    get: () => serial(() => ({ ...state })),
    // `rev`: the revision the writer started from. `overwritten` = it replaced a version they had not seen.
    put: (text, rev, at) => serial(async () => {
      if (text === state.text) return { ...state, overwritten: false };
      const overwritten = rev !== state.rev;
      const history = overwritten && state.text.trim()
        ? [{ text: state.text, updated: state.updated }, ...state.history].slice(0, MAX_HISTORY)
        : state.history;
      await save({ text, rev: state.rev + 1, updated: at, history });
      return { ...state, overwritten };
    }),
    // From import: writes only if the notes here are empty. 'restored', 'kept' (there were others) or null (already equal).
    restore: (text, at) => serial(async () => {
      if (text === state.text) return null;
      if (state.text.trim()) return 'kept';
      await save({ ...state, text, rev: state.rev + 1, updated: at });
      return 'restored';
    }),
  };
}

module.exports = { createNotes, MAX_TEXT };
