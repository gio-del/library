'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');

const MAX_HISTORY = 20;
const MAX_TEXT = 100000;

// Note libere in DATA_DIR/notes.json: testo, revisione e versioni sovrascritte da un altro dispositivo.
// Vince l'ultima scrittura; se chi scrive non aveva visto l'ultima revisione, il testo
// sostituito resta in `history`. Scrittura atomica con copia .bak, come wishlist.json.
function createNotes(dataDir) {
  const file = path.join(dataDir, 'notes.json');
  const backup = `${file}.bak`;
  let state = null;
  let fromBackup = false;
  let chain = Promise.resolve();

  async function load() {
    if (state) return;
    const read = async (f) => {
      const s = JSON.parse(await fs.readFile(f, 'utf8'));
      if (!s || typeof s.text !== 'string') throw new Error(`${path.basename(f)} non contiene le note`);
      return { text: s.text, rev: Number(s.rev) || 0, updated: s.updated || null, history: Array.isArray(s.history) ? s.history : [] };
    };
    try {
      state = await read(file);
    } catch (e) {
      if (e.code === 'ENOENT') state = { text: '', rev: 0, updated: null, history: [] };
      else {
        try { state = await read(backup); } catch { throw e; }
        fromBackup = true;
        console.warn(`notes.json illeggibile (${e.message}): si riparte da notes.json.bak`);
      }
    }
  }

  async function save(next) {
    await fs.mkdir(dataDir, { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(next, null, 2) + '\n', { mode: 0o600 });
    // dopo un ripristino il file principale è rovinato: non deve finire sopra la copia buona
    if (!fromBackup) {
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
    // `rev`: la revisione su cui si è basato chi scrive. `overwritten` = ha sostituito una versione che non aveva visto.
    put: (text, rev, at) => serial(async () => {
      if (text === state.text) return { ...state, overwritten: false };
      const overwritten = rev !== state.rev;
      const history = overwritten && state.text.trim()
        ? [{ text: state.text, updated: state.updated }, ...state.history].slice(0, MAX_HISTORY)
        : state.history;
      await save({ text, rev: state.rev + 1, updated: at, history });
      return { ...state, overwritten };
    }),
    // Dall'importazione: scrive solo se qui le note sono vuote. 'restored', 'kept' (ce n'erano altre) o null (già uguali).
    restore: (text, at) => serial(async () => {
      if (text === state.text) return null;
      if (state.text.trim()) return 'kept';
      await save({ ...state, text, rev: state.rev + 1, updated: at });
      return 'restored';
    }),
  };
}

module.exports = { createNotes, MAX_TEXT };
