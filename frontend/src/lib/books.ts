import type { Book } from './types';

export const hasIsbn = (b: Book) => /^\d{13}$/.test(b.isbn);
export const needsRetry = (b: Book) => hasIsbn(b) && (b.lookup === 'failed' || !b.cover);
/** At least one of cover, authors, publisher and year is missing. */
export const isIncomplete = (b: Book) =>
  !b.cover || authorsOf(b).length === 0 || !(typeof b.publisher === 'string' && b.publisher.trim()) || !(typeof b.year === 'number' ? Number.isFinite(b.year) && b.year !== 0 : typeof b.year === 'string' && b.year.trim());
// Amazon search: by ISBN-13, otherwise (manual code) by title and authors. Only the book's public text.
export function amazonSearchUrl(item: { isbn: string; title?: string; authors?: string[] }): string {
  const q = /^\d{13}$/.test(item.isbn) ? item.isbn : [item.title, ...(item.authors || [])].filter(Boolean).join(' ') || item.isbn;
  return `https://www.amazon.it/s?k=${encodeURIComponent(q)}`;
}
// Amazon search for one volume of a series that is not in the library.
export const seriesSearchUrl = (series: string, n: number, author: string) => amazonSearchUrl({ isbn: '', title: `${series} ${n}`, authors: author ? [author] : [] });
export const bookTitle = (b: Book) => b.title || (hasIsbn(b) ? b.isbn : 'Untitled');

// The genres the server can assign (lib/genres.js); the book page offers them for manual correction.
export const GENRES = ['Fantasy', 'Romantasy', 'Young adult', 'Distopico', 'Fantascienza', 'Giallo', 'Romance', 'Horror', 'Storico', 'Classici', 'Narrativa', 'Biografia', 'Saggio', 'Fumetti', 'Poesia', 'Teatro', 'Ragazzi'];
export const MAX_GENRES = 5;
export const UNCLASSIFIED = 'Unclassified';

// Genres and languages are saved with their original Italian values (books.json, export, import): only what is shown is translated.
const GENRE_LABELS: Record<string, string> = { Distopico: 'Dystopian', Fantascienza: 'Science fiction', Giallo: 'Mystery', Storico: 'Historical', Classici: 'Classics', Narrativa: 'Fiction', Biografia: 'Biography', Saggio: 'Non-fiction', Fumetti: 'Comics', Poesia: 'Poetry', Teatro: 'Drama', Ragazzi: 'Children’s' };
export const genreLabel = (g: string) => (Object.hasOwn(GENRE_LABELS, g) ? GENRE_LABELS[g] : g);
/** A genre typed by the user: the English name of a known genre maps to its saved value. */
export const genreValue = (typed: string) => GENRES.find((g) => genreLabel(g).toLowerCase() === typed.toLowerCase()) ?? typed;
const LANGUAGE_LABELS: Record<string, string> = { italiano: 'Italian', inglese: 'English', francese: 'French', tedesco: 'German', spagnolo: 'Spanish', portoghese: 'Portuguese', latino: 'Latin' };
export const languageLabel = (l: string) => (Object.hasOwn(LANGUAGE_LABELS, l.toLowerCase()) ? LANGUAGE_LABELS[l.toLowerCase()] : l);

// «Altro» and «Senza genere» no longer exist (also in old data): a book without genres is «Unclassified».
export function bookGenres(b: Book): string[] {
  const g = (Array.isArray(b.genres) ? b.genres : []).filter((x) => x !== 'Senza genere' && x !== 'Altro');
  return g.length ? g : [UNCLASSIFIED];
}

export type ReadFilter = 'all' | 'toread' | 'read';
export const matchRead = (b: Book, f: ReadFilter) => f === 'all' || (f === 'read') === !!b.read;

export function genreCounts(books: Book[], f: ReadFilter, selected: string): [string, number][] {
  const counts = new Map<string, number>();
  for (const b of books.filter((x) => matchRead(x, f))) for (const g of bookGenres(b)) counts.set(g, (counts.get(g) || 0) + 1);
  if (selected && !counts.has(selected)) counts.set(selected, 0);
  return [...counts].sort((a, b) => b[1] - a[1] || genreLabel(a[0]).localeCompare(genreLabel(b[0]), 'en'));
}

export const seriesOf = (b: Book) => (typeof b.series === 'string' ? b.series.trim() : '');

/** Comparison key of a series: ignoring case and extra spaces. */
export const seriesKey = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/** How many books the book's series has (itself included) and how many are read; null if there are no others. */
export function seriesSummary(books: Book[], book: Book): { name: string; total: number; read: number } | null {
  const name = seriesOf(book);
  if (!name) return null;
  const key = seriesKey(name);
  const same = books.filter((b) => b.isbn === book.isbn || seriesKey(seriesOf(b)) === key);
  if (!same.some((b) => b.isbn !== book.isbn)) return null;
  return { name, total: same.length, read: same.filter((b) => b.read).length };
}

/** Number in the series, if it is an integer 1-999. */
export const seriesNoOf = (b: Book) => (Number.isInteger(b.seriesNo) && b.seriesNo! >= 1 && b.seriesNo! <= 999 ? b.seriesNo! : 0);

/** Numbers missing between the lowest and highest entered in the series; empty with fewer than two different numbers. */
export function missingInSeries(books: Book[], series: string): number[] {
  const key = seriesKey(series);
  if (!key) return [];
  const have = new Set(books.filter((b) => seriesKey(seriesOf(b)) === key).map(seriesNoOf).filter(Boolean));
  if (have.size < 2) return [];
  const nums = [...have];
  const out: number[] = [];
  for (let n = Math.min(...nums); n <= Math.max(...nums); n++) if (!have.has(n)) out.push(n);
  return out;
}

export function seriesCounts(books: Book[], f: ReadFilter, selected: string): [string, number][] {
  const counts = new Map<string, number>();
  for (const b of books.filter((x) => matchRead(x, f))) {
    const s = seriesOf(b);
    if (s) counts.set(s, (counts.get(s) || 0) + 1);
  }
  if (selected && !counts.has(selected)) counts.set(selected, 0);
  return [...counts].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'en'));
}

export interface SeriesEntry { name: string; total: number; read: number; unnumbered: number; missing: number[]; author: string }

/** One entry per series, grouped like the Library filter (`seriesKey`): those with gaps first, then by name. */
export function seriesList(books: Book[]): SeriesEntry[] {
  const out = new Map<string, SeriesEntry>();
  // most frequent spelling first: it names the group
  for (const [name] of seriesCounts(books, 'all', '')) {
    const key = seriesKey(name);
    if (out.has(key)) continue;
    const same = books.filter((b) => seriesKey(seriesOf(b)) === key);
    const first = sortBooks(same, 'title', true).find((b) => authorsOf(b).length);
    out.set(key, {
      name,
      total: same.length,
      read: same.filter((b) => b.read).length,
      unnumbered: same.filter((b) => !seriesNoOf(b)).length,
      missing: missingInSeries(books, name),
      author: first ? authorsOf(first)[0] : '',
    });
  }
  return [...out.values()].sort((a, b) => Number(!a.missing.length) - Number(!b.missing.length) || a.name.localeCompare(b.name, 'en', { numeric: true }));
}

/** The missing numbers that some wish may be: its title has the series name and, besides it, the number. */
export function wishedNumbers(wishes: { title?: string }[], series: string, numbers: number[]): number[] {
  const name = workKey(series);
  if (!name) return [];
  const found = new Set<number>();
  for (const w of wishes) {
    const title = ` ${workKey(w.title)} `;
    if (!title.includes(` ${name} `)) continue;
    for (const word of title.split(` ${name} `).join(' ').split(' ')) if (/^\d+$/.test(word)) found.add(Number(word));
  }
  return numbers.filter((n) => found.has(n));
}

export const languageOf = (b: Book) => (typeof b.language === 'string' ? languageLabel(b.language.trim().replace(/\s+/g, ' ')) : '');
export const publisherOf = (b: Book) => (typeof b.publisher === 'string' ? b.publisher.trim().replace(/\s+/g, ' ') : '');

function valueCounts(books: Book[], f: ReadFilter, selected: string, of: (b: Book) => string): [string, number][] {
  const counts = new Map<string, [string, number]>();
  for (const b of books.filter((x) => matchRead(x, f))) {
    const v = of(b);
    if (!v) continue;
    const e = counts.get(norm(v)) || [v, 0];
    e[1]++;
    counts.set(norm(v), e);
  }
  if (selected && !counts.has(norm(selected))) counts.set(norm(selected), [selected, 0]);
  return [...counts.values()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'en'));
}

/** Book languages with counts (ignoring case, spaces and accents); empty values are skipped. */
export const languageCounts = (books: Book[], f: ReadFilter, selected: string) => valueCounts(books, f, selected, languageOf);
export const locationOf = (b: Book) => (typeof b.location === 'string' ? b.location.trim().replace(/\s+/g, ' ') : '');
/** Book locations with counts (ignoring case, spaces and accents). */
export const locationCounts = (books: Book[], f: ReadFilter, selected: string) => valueCounts(books, f, selected, locationOf);
export const publisherCounts = (books: Book[], f: ReadFilter, selected: string) => valueCounts(books, f, selected, publisherOf);

export const authorsOf = (b: Book): string[] => (Array.isArray(b.authors) ? b.authors : []).filter((a): a is string => typeof a === 'string' && !!a.trim()).map((a) => a.trim());
export const hasAuthor = (b: Book, author: string) => authorsOf(b).some((a) => norm(a) === norm(author));

export function authorCounts(books: Book[], f: ReadFilter, selected: string): [string, number][] {
  const counts = new Map<string, [string, number]>();
  for (const b of books.filter((x) => matchRead(x, f))) {
    for (const k of new Set(authorsOf(b).map(norm))) {
      const e = counts.get(k) || [authorsOf(b).find((a) => norm(a) === k)!, 0];
      e[1]++;
      counts.set(k, e);
    }
  }
  if (selected && !counts.has(norm(selected))) counts.set(norm(selected), [selected, 0]);
  return [...counts.values()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'en'));
}

export interface AuthorTop { name: string; books: number; read: number }

/** The first `limit` authors with at least 2 books: by books descending, then by surname. */
export function topAuthors(books: Book[], limit = 5): AuthorTop[] {
  const m = new Map<string, AuthorTop>();
  for (const b of books) {
    const names = authorsOf(b);
    for (const k of new Set(names.map(norm))) {
      const e = m.get(k) || { name: names.find((a) => norm(a) === k)!, books: 0, read: 0 };
      e.books++;
      if (b.read) e.read++;
      m.set(k, e);
    }
  }
  return [...m.values()]
    .filter((e) => e.books >= 2)
    .sort((a, b) => b.books - a.books || authorSortKey(a.name).localeCompare(authorSortKey(b.name), 'en'))
    .slice(0, limit);
}

export function filterBooks(books: Book[], f: ReadFilter, genre: string): Book[] {
  return books.filter((b) => matchRead(b, f) && (!genre || bookGenres(b).includes(genre)));
}

// The rating counts only if the book is read and it is an integer from 1 to 5.
export const ratingOf = (b: Book) => (b.read && Number.isInteger(b.rating) && b.rating! >= 1 && b.rating! <= 5 ? b.rating! : 0);
export const todayIso = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

// Comparison key: lowercase, without accents or punctuation, collapsed spaces.
const workKey = (s: string | undefined) => norm(s || '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Same normalized title and same first author (both present). */
export function sameWork(a: Partial<Book>, b: Partial<Book>): boolean {
  const ta = workKey(a.title), tb = workKey(b.title);
  const aa = workKey((a.authors || []).find(Boolean)), ab = workKey((b.authors || []).find(Boolean));
  return !!ta && ta === tb && !!aa && aa === ab;
}

/** Same ISBN, or same title and an author in common: how a result of «More by this author» matches a book or a wish. */
export function sameTitleBy(a: { isbn?: string; title?: string; authors?: string[] }, b: { isbn?: string; title?: string; authors?: string[] }): boolean {
  if (a.isbn && a.isbn === b.isbn) return true;
  const title = workKey(a.title);
  const authors = new Set((a.authors || []).map(workKey).filter(Boolean));
  return !!title && title === workKey(b.title) && (b.authors || []).some((x) => authors.has(workKey(x)));
}

/** A book already in the library with another ISBN that is the same work as the candidate. */
export const findOtherEdition = (books: Book[], candidate: Partial<Book>): Book | undefined =>
  books.find((b) => b.isbn !== candidate.isbn && sameWork(b, candidate));

export type SortOrder = 'recent' | 'read' | 'year' | 'title' | 'author' | 'rating';

/** Numeric publication year (integer of 1-4 digits, also as text), otherwise null. */
export function yearOf(b: Book): number | null {
  const y: unknown = b.year;
  if (typeof y === 'number') return Number.isInteger(y) && y > 0 && y < 10000 ? y : null;
  return typeof y === 'string' && /^\d{1,4}$/.test(y.trim()) && Number(y) > 0 ? Number(y.trim()) : null;
}
/** Read date `YYYY-MM-DD`, otherwise null. */
export const readAtOf = (b: Book): string | null => (typeof b.readAt === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(b.readAt) ? b.readAt : null);
export const norm = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();

// Author sort key: «surname first name». Surname = last word with the particles before it («de», «van», «Le»…);
// a name already «Surname, Name» is used as is; a single name stands for itself.
const PARTICLES = new Set(['de', 'da', 'di', 'del', 'della', 'dei', 'degli', 'delle', 'dal', 'dalla', 'van', 'von', 'der', 'den', 'la', 'le', 'lo', 'du', 'des', 'dos', 'das', 'el', 'al', 'ten', 'ter', 'bin', 'ibn']);
export function authorSortKey(name: string): string {
  const n = norm(name).replace(/\s+/g, ' ').trim();
  if (n.includes(',')) return n.replace(/\s*,\s*/g, ' ').trim();
  const w = n.split(' ');
  let i = w.length - 1;
  while (i > 0 && PARTICLES.has(w[i - 1])) i--;
  return [...w.slice(i), ...w.slice(0, i)].join(' ');
}

/** The searched text (already normalized with `norm`) appears in the title, authors, series, location or notes. */
export const matchesQuery = (b: Book, q: string) => {
  const needle = norm(q.trim());
  return !needle || norm([b.title, ...(b.authors || []), b.series, b.location, b.notes].filter((x) => typeof x === 'string' && x).join(' ')).includes(needle);
};

// Only for the list: books without the value to compare go to the end, ties keep the arrival order.
export function sortBooks(books: Book[], order: SortOrder, bySeriesNo = false): Book[] {
  const text = (b: Book) => (order === 'title' ? norm(b.title || '').trim() : authorSortKey(b.authors.find(Boolean) || ''));
  return [...books].sort((a, b) => {
    if (bySeriesNo) {
      const x = seriesNoOf(a), y = seriesNoOf(b);
      if (x !== y) return x && y ? x - y : x ? -1 : 1;
    }
    if (order === 'rating') {
      const x = ratingOf(a), y = ratingOf(b);
      return x && y ? y - x : x ? -1 : y ? 1 : 0;
    }
    if (order === 'read') {
      const x = readAtOf(a), y = readAtOf(b);
      if (!x || !y) return x ? -1 : y ? 1 : 0;
      return x < y ? 1 : x > y ? -1 : 0;
    }
    if (order === 'year') {
      const x = yearOf(a), y = yearOf(b);
      return x && y ? y - x : x ? -1 : y ? 1 : 0;
    }
    if (order === 'recent') {
      if (!a.added || !b.added) return a.added ? -1 : b.added ? 1 : 0;
      return a.added < b.added ? 1 : a.added > b.added ? -1 : 0;
    }
    const x = text(a), y = text(b);
    if (!x || !y) return x ? -1 : y ? 1 : 0;
    return x.localeCompare(y, 'en');
  });
}

export interface LibraryStats {
  total: number;
  read: number;
  toRead: number;
  genres: [string, number][];
  languages: [string, number][];
  publishers: [string, number][];
  months: { key: string; label: string; count: number }[];
  readMonths: { key: string; label: string; count: number }[];
  rated: number;
  avgRating: number | null;
}

export const STATS_GENRES = 8;
export const STATS_MONTHS = 6;
export const STATS_PUBLISHERS = 5;

// Counts text values by normalized name (case and spaces ignored); empty ones excluded; the first form met is shown.
export function countField(books: Book[], field: 'language' | 'publisher'): [string, number][] {
  const m = new Map<string, [string, number]>();
  for (const b of books) {
    const v = b[field];
    const raw = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
    const label = field === 'language' ? languageLabel(raw) : raw;
    if (!label) continue;
    const k = label.toLowerCase();
    const e = m.get(k);
    if (e) e[1]++; else m.set(k, [label, 1]);
  }
  return [...m.values()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'en'));
}

// Same counts as the Library (matchRead, genreCounts); months are the last 6 up to `now`, in local time.
export function libraryStats(books: Book[], now: Date): LibraryStats {
  const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const blank = () => Array.from({ length: STATS_MONTHS }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (STATS_MONTHS - 1 - i), 1);
    return { key: key(d), label: d.toLocaleDateString('en-GB', { month: 'short', year: '2-digit' }), count: 0 };
  });
  const months = blank();
  const readMonths = blank();
  for (const b of books) {
    const m = b.read && b.readAt ? /^(\d{4}-\d{2})-\d{2}$/.exec(b.readAt) : null;
    const slot = m && readMonths.find((x) => x.key === m[1]);
    if (slot) slot.count++;
  }
  const ratings = books.map(ratingOf).filter(Boolean);
  for (const b of books) {
    const d = b.added ? new Date(b.added) : null;
    if (!d || Number.isNaN(d.getTime())) continue;
    const m = months.find((x) => x.key === key(d));
    if (m) m.count++;
  }
  return {
    total: books.length,
    read: books.filter((b) => matchRead(b, 'read')).length,
    toRead: books.filter((b) => matchRead(b, 'toread')).length,
    genres: genreCounts(books, 'all', '').slice(0, STATS_GENRES),
    languages: countField(books, 'language'),
    publishers: countField(books, 'publisher').slice(0, STATS_PUBLISHERS),
    months,
    readMonths,
    rated: ratings.length,
    avgRating: ratings.length ? ratings.reduce((a, b) => a + b, 0) / ratings.length : null,
  };
}

/** Group label for letter scrolling: initial of the sort key, month for «recent», `#` for the rest; `null` = no scrolling (rating). */
export function groupLabel(b: Book, order: SortOrder): string | null {
  if (order === 'rating') return null;
  if (order === 'year') return String(yearOf(b) ?? '#');
  if (order === 'read') {
    const r = readAtOf(b);
    return r ? new Date(Number(r.slice(0, 4)), Number(r.slice(5, 7)) - 1, 1).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }) : '#';
  }
  if (order === 'recent') {
    const d = b.added ? new Date(b.added) : null;
    return d && !Number.isNaN(d.getTime()) ? d.toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }) : '#';
  }
  const key = order === 'title' ? norm(b.title || '').trim() : authorSortKey(b.authors.find(Boolean) || '');
  const c = key.charAt(0).toUpperCase();
  return /^[A-Z]$/.test(c) ? c : '#';
}

/** The groups in the order they appear in the already sorted list, with the first book of each. */
export function groupStarts(sorted: Book[], order: SortOrder): { label: string; isbn: string }[] {
  const out: { label: string; isbn: string }[] = [];
  for (const b of sorted) {
    const label = groupLabel(b, order);
    if (label !== null && out[out.length - 1]?.label !== label) out.push({ label, isbn: b.isbn });
  }
  return out;
}

/** Text to share: one wish per line, «Title — Authors (ISBN)»; without a title only the ISBN. */
export function wishlistText(items: { isbn: string; title?: string; authors?: string[] }[]): string {
  return items.map((w) => {
    const title = typeof w.title === 'string' ? w.title.trim() : '';
    if (!title) return w.isbn;
    const authors = (Array.isArray(w.authors) ? w.authors : []).filter((a) => typeof a === 'string' && a.trim()).map((a) => a.trim()).join(', ');
    return `${title}${authors ? ` — ${authors}` : ''} (${w.isbn})`;
  }).join('\n');
}

/** Text to recommend a book: title, authors, rating if any and search link. Personal notes never go in. */
export function bookShareText(b: Book): string {
  const authors = authorsOf(b).join(', ');
  const rating = ratingOf(b);
  return [
    bookTitle(b) + (authors ? ` — ${authors}` : ''),
    rating ? `Rating: ${rating}/5` : '',
    amazonSearchUrl(b),
  ].filter(Boolean).join('\n');
}
