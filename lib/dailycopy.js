'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { constants: fsConstants } = require('node:fs');

// First copy of the day in DATA_DIR/backups/NAME-YYYY-MM-DD.json (the state of NAME.json before saving,
// or `fallbackSrc` if there is none yet); the last 14 of each NAME are kept.
async function dailyCopy(dataDir, name, now, fallbackSrc) {
  const d = now();
  const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const dir = path.join(dataDir, 'backups');
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });
  const dest = path.join(dir, `${name}-${day}.json`);
  const copy = async (src) => { await fs.copyFile(src, dest, fsConstants.COPYFILE_EXCL); await fs.chmod(dest, 0o600); };
  try {
    try { await copy(path.join(dataDir, `${name}.json`)); } catch (e) { if (e.code === 'ENOENT') await copy(fallbackSrc); else throw e; }
  } catch (e) { if (e.code !== 'EEXIST') throw e; }
  const ours = new RegExp(`^${name}-\\d{4}-\\d{2}-\\d{2}\\.json$`);
  const old = (await fs.readdir(dir)).filter((n) => ours.test(n)).sort().slice(0, -14);
  for (const n of old) await fs.unlink(path.join(dir, n));
}

module.exports = { dailyCopy };
