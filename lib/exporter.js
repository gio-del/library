'use strict';
const { normalize } = require('./isbn');
const { MAX_GENRES } = require('./genres');
const { MAX_TEXT } = require('./notes');
const { isValid: validGoal } = require('./goal');

// user-editable text fields, with their maximum length
const EDITABLE = { title: 300, authors: 200, publisher: 200, year: 20, edition: 200, series: 200, pages: 10, language: 50, notes: 1000, location: 80 };
const MAX_IMPORT_BOOKS = 5000;

// Validates and cleans the editable text fields present in `b`.
function cleanFields(b) {
  const fields = {};
  for (const [k, max] of Object.entries(EDITABLE)) {
    if (!(k in b)) continue;
    if (k === 'authors') {
      if (!Array.isArray(b.authors) || b.authors.length > 20 || b.authors.some((a) => typeof a !== 'string')) return { error: 'Invalid authors' };
      fields.authors = b.authors.map((a) => a.trim().slice(0, max)).filter(Boolean);
    } else if (k === 'location') {
      if (b.location === null) { fields.location = ''; continue; }
      if (typeof b.location !== 'string') return { error: 'Invalid location' };
      const v = b.location.trim();
      if (v.length > max) return { error: `Location too long (maximum ${max} characters)` };
      fields.location = v;
    } else {
      if (typeof b[k] !== 'string') return { error: 'Invalid field' };
      fields[k] = b[k].trim().slice(0, max);
    }
  }
  return { fields };
}

// Rating (integer 1-5) and finish date (YYYY-MM-DD, existing day).
const isRating = (v) => Number.isInteger(v) && v >= 1 && v <= 5;
function isReadAt(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || v < '1000') return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

// Validates `rating` and `readAt` of a change: null removes them. { set, unset } or { error }.
function cleanReading(b) {
  const set = {};
  const unset = [];
  if ('rating' in b) {
    if (b.rating === null) unset.push('rating');
    else if (isRating(b.rating)) set.rating = b.rating;
    else return { error: 'Invalid rating' };
  }
  if ('readAt' in b) {
    if (b.readAt === null) unset.push('readAt');
    else if (isReadAt(b.readAt)) set.readAt = b.readAt;
    else return { error: 'Invalid read date' };
  }
  return { set, unset };
}

// Number in the series: integer 1-999, null removes it. { value } (null = remove) or { error }.
const isSeriesNo = (v) => Number.isInteger(v) && v >= 1 && v <= 999;
function cleanSeriesNo(b) {
  if (!('seriesNo' in b)) return {};
  if (b.seriesNo === null) return { value: null };
  if (isSeriesNo(b.seriesNo)) return { value: b.seriesNo };
  return { error: 'Invalid number in series (from 1 to 999)' };
}

// CSV cell: apostrophe before formulas, quotes if needed.
function cell(v) {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(books) {
  const rows = [['ISBN', 'Title', 'Authors', 'Publisher', 'Year', 'Read', 'Genres', 'Notes', 'Rating', 'Date read', 'Location', 'Series', 'Number in series']];
  for (const b of books) {
    rows.push([/^\d{13}$/.test(b.isbn) ? b.isbn : '', b.title, (b.authors || []).join('; '), b.publisher, b.year, b.read ? 'yes' : 'no', (b.genres || []).join('; '), b.notes, b.rating, b.readAt, b.location, b.series, b.seriesNo]);
  }
  return '﻿' + rows.map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
}

// Reads an exported JSON (list of books or {books, wishlist?, notes?, goal?}): { books, wishlist, invalid, notes?, goal? } or { error }.
function parseImport(text) {
  let data;
  try { data = JSON.parse(text); } catch { return { error: 'Invalid JSON' }; }
  let wishes = [];
  const extra = {};
  let invalid = 0;
  if (data && !Array.isArray(data) && Array.isArray(data.books)) {
    if (Array.isArray(data.wishlist)) wishes = data.wishlist;
    // notes and goal are optional, with the same limits as the APIs; empty = absent
    const { notes, goal } = data;
    if (typeof notes === 'string' && notes.length <= MAX_TEXT) { if (notes.trim()) extra.notes = notes; }
    else if (notes != null) invalid++;
    if (validGoal(goal)) extra.goal = goal;
    else if (goal != null) invalid++;
    data = data.books;
  }
  if (!Array.isArray(data)) return { error: 'The file does not contain a list of books' };
  if (data.length > MAX_IMPORT_BOOKS || wishes.length > MAX_IMPORT_BOOKS) return { error: 'Too many books in the file' };
  const books = [];
  const wishlist = [];
  const seen = new Set();
  for (const b of data) {
    const book = cleanBook(b);
    if (!book || seen.has(book.isbn)) { if (!book) invalid++; continue; }
    seen.add(book.isbn);
    books.push(book);
  }
  const seenWish = new Set();
  for (const w of wishes) {
    const wish = cleanWish(w);
    if (!wish || seenWish.has(wish.isbn)) { if (!wish) invalid++; continue; }
    seenWish.add(wish.isbn);
    wishlist.push(wish);
  }
  return { books, wishlist, invalid, ...extra };
}

// An exported wish: valid ISBN, title, authors and date added (the cover does not travel in the file).
function cleanWish(w) {
  if (!w || typeof w !== 'object' || Array.isArray(w) || typeof w.isbn !== 'string') return null;
  const isbn = normalize(w.isbn);
  if (!isbn) return null;
  const f = cleanFields({ title: w.title ?? '', authors: w.authors ?? [] });
  if (f.error) return null;
  const added = typeof w.added === 'string' && !Number.isNaN(Date.parse(w.added)) ? new Date(w.added).toISOString() : new Date().toISOString();
  return { isbn, title: f.fields.title, authors: f.fields.authors, cover: null, added };
}

function cleanBook(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b) || typeof b.isbn !== 'string') return null;
  const isbn = /^m[0-9a-f]{12}$/.test(b.isbn) ? b.isbn : normalize(b.isbn);
  if (!isbn) return null;
  const f = cleanFields(b);
  if (f.error) return null;
  const book = { isbn, title: '', authors: [], publisher: '', year: '', cover: null, ...f.fields, read: b.read === true };
  if (!book.location) delete book.location;
  if (Array.isArray(b.genres)) {
    if (b.genres.length > MAX_GENRES || b.genres.some((g) => typeof g !== 'string')) return null;
    book.genres = [...new Set(b.genres.map((g) => g.trim().slice(0, 40)).filter((g) => g && g !== 'Altro' && g !== 'Senza genere'))];
    if (b.genresManual === true) book.genresManual = true;
  } else book.genres = [];
  if (typeof b.added === 'string' && !Number.isNaN(Date.parse(b.added))) book.added = new Date(b.added).toISOString();
  if (isRating(b.rating)) book.rating = b.rating;
  if (isReadAt(b.readAt)) book.readAt = b.readAt;
  if (isSeriesNo(b.seriesNo)) book.seriesNo = b.seriesNo;
  if (b.manual === true || !/^\d{13}$/.test(isbn)) book.manual = true;
  if (b.lookup === 'failed') book.lookup = 'failed';
  return book;
}

// Covers that cannot be fetched online: manual books (ISBN «m…») or with a cover uploaded by the user.
// They are split, in order, into parts whose file stays under maxBytes; only the content of part `part`
// (from 1) is kept in memory. Returns { counts (covers per part), unreadable (titles of the books whose
// cover cannot be read or would be refused on import), covers (content of the requested part) }.
async function exportCovers(books, readCover, { maxBytes, maxImage, part = 1 }) {
  const counts = [];
  const unreadable = [];
  const covers = {};
  let size = 0;
  for (const b of books) {
    if (!b.cover || !(/^m/.test(b.isbn) || b.coverSource === 'user')) continue;
    let img = null;
    try { img = await readCover(b); } catch { /* reported below */ }
    const enc = img && img.length <= maxImage && isJpeg(img) ? img.toString('base64') : '';
    const cost = enc.length + b.isbn.length + 8;
    if (!enc || 32 + cost > maxBytes) { unreadable.push(b.title || b.isbn); continue; }
    if (!counts.length || size + cost > maxBytes) { counts.push(0); size = 32; }
    size += cost;
    counts[counts.length - 1]++;
    if (counts.length === part) covers[b.isbn] = enc;
  }
  return { counts, unreadable, covers };
}

const isJpeg = (img) => img.length >= 3 && img[0] === 0xff && img[1] === 0xd8 && img[2] === 0xff;

module.exports = { exportCovers, isJpeg, EDITABLE, cleanFields, cleanReading, cleanSeriesNo, toCsv, parseImport, MAX_IMPORT_BOOKS };
