'use strict';
// Behind ./ui-shots: screenshots of the main screens into a folder, with invented data only (long lists, real-length
// titles, one long unbroken word). Phone first (405x909 at 2.2, then 390 wide), then 1280, light and dark.
// The server runs on a free local port with a temporary data folder and answers every external request with 404.
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createServer, readConfig } = require('../server');

const LONG = 'Donaudampfschifffahrtsgesellschaftskapitaensmuetzenhalterung';
const TITLES = [
  'The Lighthouse Keeper of the Northern Shore', 'A Short History of Imaginary Gardens', `The ${LONG}`,
  'Notes from a Winter Spent Among the Beekeepers', 'The Clockmaker’s Daughter and the Seventh Bell', 'Salt',
  'Atlas of Rivers That No Longer Reach the Sea', 'The Last Tram to Vellmar', 'How to Read a Mountain: A Field Guide for the Patient',
  'An Orchard in November', 'The Cartographer Who Forgot the South', 'Letters to a Young Translator',
  'The Glass Archive, Book One: The Sealed Room', 'The Glass Archive, Book Two: The Borrowed Key', 'The Glass Archive, Book Four: The Open Door',
  'Ferryman', 'On the Quiet Art of Repairing Old Furniture', 'The Astronomer of Kettle Lane',
  'Seven Kitchens, One Recipe', 'What the Tide Left Behind', 'The Umbrella Maker of Porto Lenzo',
  'A Grammar of Small Birds', 'The Night Shift at the Municipal Library', 'Instructions for Getting Lost Slowly',
];
const AUTHORS = ['Elena Marwick', 'Tobias Grünfeld', 'Amara Okonjo-Bell', 'Pietro Valsecchi', 'Ingrid Solheim', 'Rafael Quintero Ibáñez', 'Margaret Ashdown', 'Kenji Morisawa'];
const GENRES = ['Narrativa', 'Fantasy', 'Storico', 'Saggio', 'Giallo', 'Poesia']; // values as the app saves them
const PUBLISHERS = ['Lantern Press', 'Harbour & Finch', 'Edizioni del Faro', 'Northwind Books'];
const PLACES = ['Living room, shelf 2', 'Study, top shelf', 'Bedroom, by the window', 'Box in the attic'];
const COLOURS = ['#4b2a63', '#1f4e79', '#7a2e2e', '#2f5d46', '#8a6416', '#33415c'];

const isbn13 = (n) => {
  const body = `978000${String(n).padStart(6, '0')}`;
  const sum = [...body].reduce((s, c, i) => s + Number(c) * (i % 2 ? 3 : 1), 0);
  return body + ((10 - (sum % 10)) % 10);
};
const UNKNOWN = isbn13(900);
const day = (now, ago) => {
  const t = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ago);
  return `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
};

function makeBooks(now = new Date()) {
  return TITLES.map((title, i) => {
    const book = {
      isbn: isbn13(i + 1), title, authors: [AUTHORS[i % AUTHORS.length]], publisher: PUBLISHERS[i % PUBLISHERS.length],
      year: String(1998 + i), pages: 120 + i * 23, language: i % 5 ? 'Inglese' : 'Italiano', genres: [GENRES[i % GENRES.length]],
      location: i % 6 === 5 ? '' : PLACES[i % PLACES.length], added: `${day(now, i * 3)}T18:30:00.000Z`, detailsChecked: true,
      cover: i % 7 === 6 ? '' : `${isbn13(i + 1)}.jpg`,
    };
    if (i % 2 === 0) Object.assign(book, { read: true, rating: 1 + ((i / 2 + 3) % 5), readAt: day(now, i * 9) });
    if (i >= 12 && i <= 14) Object.assign(book, { series: 'The Glass Archive', seriesNo: i === 14 ? 4 : i - 11, authors: ['Ingrid Solheim'] });
    if (i === 2) Object.assign(book, { authors: ['Tobias Grünfeld', 'Amara Okonjo-Bell'], genres: ['Narrativa', 'Storico', 'Saggio'], notes: `Lent to a friend in spring. The bookmark says «${LONG}».\nRead again the chapter about the harbour.` });
    return book;
  });
}

const makeWishes = (now = new Date()) => Array.from({ length: 22 }, (_, i) => ({
  isbn: isbn13(100 + i), title: i === 1 ? `A Treatise on the ${LONG}` : `${TITLES[(i + 3) % TITLES.length]}, the Sequel`,
  authors: [AUTHORS[(i + 2) % AUTHORS.length]], cover: i % 4 === 3 ? '' : `${isbn13(100 + i)}.jpg`, added: `${day(now, i)}T09:00:00.000Z`,
}));

function writeData(dir, now = new Date()) {
  const put = (name, value) => fs.writeFileSync(path.join(dir, name), JSON.stringify(value), { mode: 0o600 });
  const books = makeBooks(now);
  fs.mkdirSync(path.join(dir, 'backups'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'covers'), { recursive: true });
  put('books.json', books);
  put('wishlist.json', makeWishes(now));
  put('goal.json', { goal: 20 });
  put('notes.json', {
    text: `Books to lend\n${Array.from({ length: 20 }, (_, i) => `- ${TITLES[i]} to ${AUTHORS[i % AUTHORS.length].split(' ')[0]}`).join('\n')}\n\nReading club: first Friday of the month.\n${LONG}`,
    rev: 3, updated: now.toISOString(), history: [],
  });
  // yesterday's copy has books that are gone now: the «Recover deleted books» screen lists them
  const gone = Array.from({ length: 21 }, (_, i) => ({ isbn: isbn13(200 + i), title: i === 1 ? `Volume of the ${LONG}` : `${TITLES[(i + 5) % TITLES.length]} (second copy)`, authors: [AUTHORS[i % AUTHORS.length]] }));
  put(`backups/books-${day(now, 1)}.json`, [...books, ...gone]);
}

const PHONE = { width: 405, height: 909, scale: 2.2 };
const SIZES = [PHONE, { width: 390, height: 844, scale: 2 }, { width: 1280, height: 800, scale: 1 }];
const THEMES = ['light', 'dark'];

// `ready`: what must be on the page. `act`: what to do before the picture; `overlay`: one screen only (menus, sheets).
const SERIES_BOOK = `/libro/${isbn13(3)}`;
const MAIN_PAGES = [
  { name: 'library', url: '/libreria', ready: 'main a[href^="/libro/"]' },
  { name: 'book', url: SERIES_BOOK, ready: 'main img' },
  { name: 'scan', url: '/scansiona', ready: 'input[placeholder="ISBN, title or author"]' },
  { name: 'wishlist', url: '/desideri', ready: 'a[href*="amazon"]' },
  { name: 'statistics', url: '/statistiche', ready: 'h2' },
];
const OTHER_PAGES = [
  { name: 'menu', url: '/libreria', ready: 'main a[href^="/libro/"]', act: ['click', 'button[aria-label="More"]', '[role="menu"]'], overlay: true },
  { name: 'filters', url: '/libreria', ready: 'main a[href^="/libro/"]', act: ['click', 'button[aria-label="Filters"]', '[role="dialog"]'], overlay: true },
  { name: 'scan-new-book', url: '/scansiona', ready: 'input[placeholder="ISBN, title or author"]', act: ['search', UNKNOWN, 'You don’t have it'] },
  { name: 'scan-results', url: '/scansiona', ready: 'input[placeholder="ISBN, title or author"]', act: ['search', 'the', 'books found'] },
  { name: 'add-by-hand', url: '/scansiona/manuale', ready: 'form' },
  { name: 'series', url: '/serie', ready: 'h2' },
  { name: 'recover', url: '/recupera', ready: 'select', act: ['choose', 'select', 'not in your library'] },
  { name: 'notes', url: '/note', ready: 'textarea' },
  { name: 'offline', url: '/offline.html', ready: '#search:not([hidden])', act: ['type', '#q', 'the'] },
  // last: it needs a signed out browser
  { name: 'login', url: '/', ready: 'input[type="password"]', signedOut: true },
];

function plan() {
  const shots = [];
  for (const size of SIZES) {
    for (const theme of THEMES) {
      for (const page of size === PHONE ? [...MAIN_PAGES, ...OTHER_PAGES] : MAIN_PAGES) shots.push({ ...page, size, theme, file: `${page.name}-${size.width}-${theme}.png` });
    }
  }
  return [...shots.filter((s) => !s.signedOut), ...shots.filter((s) => s.signedOut)];
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function startChromium(profile) {
  const chrome = spawn('chromium', ['--headless', '--no-sandbox', '--disable-gpu', '--disable-dev-shm-usage', '--no-first-run', '--hide-scrollbars', '--remote-debugging-port=0', '--remote-debugging-address=127.0.0.1', `--user-data-dir=${profile}`, 'about:blank'], { stdio: 'ignore' });
  let failed = null;
  chrome.on('error', (e) => { failed = e; });
  const stop = async () => {
    if (!chrome.pid || chrome.exitCode !== null || chrome.signalCode !== null) return;
    const gone = new Promise((r) => chrome.once('exit', r));
    chrome.kill('SIGKILL');
    await gone;
  };
  try {
    for (let i = 0; i < 300; i++) {
      if (failed || chrome.exitCode !== null) throw new Error(`chromium did not start${failed ? `: ${failed.message}` : ''}`);
      try {
        const port = fs.readFileSync(path.join(profile, 'DevToolsActivePort'), 'utf8').split('\n')[0];
        const page = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((x) => x.type === 'page');
        if (page) return { url: page.webSocketDebuggerUrl, stop };
      } catch { /* not ready yet */ }
      await sleep(200);
    }
    throw new Error('chromium does not answer');
  } catch (e) { await stop(); throw e; }
}

async function devtools(url) {
  const ws = new WebSocket(url);
  await new Promise((ok, ko) => { ws.onopen = ok; ws.onerror = () => ko(new Error('DevTools connection')); });
  let id = 0;
  const pending = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); } };
  const send = (method, params = {}) => new Promise((ok, ko) => {
    const timer = setTimeout(() => ko(new Error(`no answer to ${method}`)), 60000);
    pending.set(++id, (m) => { clearTimeout(timer); if (m.error) ko(new Error(m.error.message)); else ok(m.result); });
    ws.send(JSON.stringify({ id, method, params }));
  });
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(`in the page: ${expression}`);
    return r.result.value;
  };
  const waitFor = async (expression, what) => {
    for (let i = 0; i < 150; i++) {
      // while a page is loading there may be no document to ask
      if (await ev(expression).catch(() => false)) return;
      await sleep(100);
    }
    throw new Error(`timeout: ${what}`);
  };
  return { send, ev, waitFor, close: () => ws.close() };
}

// Covers drawn by chromium itself: a colour, the title and the author.
async function writeCovers(page, dir) {
  await page.send('Emulation.setDeviceMetricsOverride', { width: 300, height: 450, deviceScaleFactor: 1, mobile: false });
  const items = [...makeBooks(), ...makeWishes()].filter((b) => b.cover);
  for (const [i, b] of items.entries()) {
    await page.ev(`(() => {
      const box = document.createElement('div');
      box.style.cssText = 'position:fixed;inset:0;box-sizing:border-box;padding:32px;border:10px double #e8d9a8;color:#fff;font:600 32px/1.2 serif;overflow:hidden;overflow-wrap:anywhere;background:${COLOURS[i % COLOURS.length]}';
      const title = document.createElement('div'); title.textContent = ${JSON.stringify(b.title)};
      const author = document.createElement('div'); author.textContent = ${JSON.stringify(b.authors[0])}; author.style.cssText = 'margin-top:28px;font:400 22px serif';
      box.append(title, author); document.body.replaceChildren(box); return true;
    })()`);
    const jpg = await page.send('Page.captureScreenshot', { format: 'jpeg', quality: 80 });
    fs.writeFileSync(path.join(dir, b.cover), Buffer.from(jpg.data, 'base64'), { mode: 0o600 });
  }
}

const q = JSON.stringify;
const visibleText = (text) => `document.body.innerText.includes(${q(text)})`;
// React only notices a value set through the element's own setter
const setValue = (selector, value, event) => `(() => {
  const el = document.querySelector(${q(selector)});
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value').set.call(el, ${value});
  el.dispatchEvent(new Event(${q(event)}, { bubbles: true }));
  return true;
})()`;

async function act(page, [kind, target, expected]) {
  if (kind === 'click') {
    const { x, y } = await page.ev(`(() => { const r = document.querySelector(${q(target)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
    await page.waitFor(`!!document.querySelector(${q(expected)})`, expected);
  } else if (kind === 'search') {
    await page.ev(setValue('input[placeholder="ISBN, title or author"]', q(target), 'input'));
    await page.ev('(() => { document.querySelector(\'input[placeholder="ISBN, title or author"]\').form.requestSubmit(); return true; })()');
    await page.waitFor(visibleText(expected), expected);
  } else if (kind === 'choose') {
    await page.waitFor(`document.querySelector(${q(target)}).options.length > 1`, 'dates');
    await page.ev(setValue(target, `document.querySelector(${q(target)}).options[1].value`, 'change'));
    await page.waitFor(visibleText(expected), expected);
  } else {
    await page.ev(setValue(target, q(expected), 'input'));
  }
}

async function takeShot(page, base, out, shot) {
  const { size, theme, file } = shot;
  const viewport = (height) => page.send('Emulation.setDeviceMetricsOverride', { width: size.width, height, deviceScaleFactor: size.scale, mobile: size.width < 900 });
  await viewport(size.height);
  await page.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
  if (shot.signedOut) await page.send('Network.clearBrowserCookies');
  // through a blank page, so that nothing of the previous screen can pass for the new one
  await page.send('Page.navigate', { url: 'about:blank' });
  await page.waitFor('location.href === "about:blank"', 'blank page');
  await page.send('Page.navigate', { url: base + shot.url });
  await page.waitFor(`location.origin === ${q(base)} && !!document.querySelector(${q(shot.ready)})`, `${file}: ${shot.ready}`);
  await page.ev('document.fonts.ready.then(() => true)');
  await sleep(300);
  if (shot.act) await act(page, shot.act);
  await sleep(300);
  if (await page.ev('document.documentElement.scrollWidth > document.documentElement.clientWidth')) console.error(`${file}: horizontal scroll`);
  // up to three screens of a long page, so that the picture stays readable
  if (!shot.overlay) {
    const height = await page.ev('document.documentElement.scrollHeight');
    await viewport(Math.max(size.height, Math.min(height, size.height * 3)));
    await page.ev('(() => { window.scrollTo(0, 0); return true; })()');
  }
  // covers load only when near the screen
  await page.waitFor('[...document.images].every((i) => i.complete || i.getBoundingClientRect().top > innerHeight)', `${file}: images`);
  await sleep(200);
  const png = await page.send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(path.join(out, file), Buffer.from(png.data, 'base64'));
}

async function main(out) {
  fs.mkdirSync(out, { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'library-ui-shots-'));
  const data = path.join(tmp, 'data');
  fs.mkdirSync(data, { mode: 0o700 });
  writeData(data);
  let server;
  let chrome;
  let page;
  try {
    chrome = await startChromium(path.join(tmp, 'chrome'));
    page = await devtools(chrome.url);
    await page.send('Page.enable');
    await writeCovers(page, path.join(data, 'covers'));
    const config = readConfig({ DATA_DIR: data, AUTH_PASSWORD: 'demo', PORT: '0' });
    server = createServer({ config, fetchFn: async () => new Response('', { status: 404 }) });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${server.address().port}`;
    await page.send('Page.navigate', { url: base });
    await page.waitFor('!!document.querySelector(\'input[type="password"]\')', 'sign-in screen');
    // signs in and turns on the list kept on the phone, which the offline page searches
    if (!await page.ev("fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: 'demo' }) }).then((r) => r.ok)")) throw new Error('sign-in refused');
    await page.ev("(() => { localStorage.setItem('library.phoneList', '1'); return true; })()");
    await page.send('Page.navigate', { url: `${base}/libreria` });
    await page.waitFor("!!localStorage.getItem('library.phoneList.copy')", 'list on the phone');
    const shots = plan();
    for (const shot of shots) await takeShot(page, base, out, shot);
    console.log(`${shots.length} screenshots in ${out}`);
  } finally {
    if (page) page.close();
    if (chrome) await chrome.stop();
    if (server) { server.close(); server.closeAllConnections(); }
    // Chromium may still write for a moment after closing
    try { fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch { /* stays in /tmp */ }
  }
}

if (require.main === module) main(path.resolve(process.argv[2])).catch((e) => { console.error(`ui-shots: ${e.message}`); process.exit(1); });
module.exports = { writeData, plan, LONG };
