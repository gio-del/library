import { api } from '../lib/api';
import type { Book, WishItem } from '../lib/types';

// Opt-in copy of the list on this phone, searched by public/offline.js when the server is unreachable (same keys there).
// Only ISBN, title, authors and owned/wishlist: no notes, ratings or covers.
const ON = 'library.phoneList';
const COPY = 'library.phoneList.copy';
type Item = { isbn: string; title: string; authors: string[] };
interface Copy { updated: number; books: Item[]; wishes: Item[] }

let generation = 0; // changes on every erase: a download that was still running is thrown away

const minimal = (list: (Book | WishItem)[]): Item[] => list.map((b) => ({
  isbn: /^\d{13}$/.test(b.isbn) ? b.isbn : '',
  title: b.title || '',
  authors: Array.isArray(b.authors) ? b.authors : [],
}));

export function phoneListOn(): boolean {
  try { return localStorage.getItem(ON) === '1'; } catch { return false; }
}

export function erasePhoneCopy() {
  generation++;
  try { localStorage.removeItem(COPY); } catch { /* nothing can have been saved there */ }
}

/** False if the phone refuses to save. */
export function setPhoneList(on: boolean): boolean {
  if (!on) erasePhoneCopy();
  try {
    if (on) localStorage.setItem(ON, '1');
    else localStorage.removeItem(ON);
    return true;
  } catch { return false; }
}

/** Downloads books and wishes and saves the copy: the only step that sets its date. */
export async function syncPhoneList(): Promise<void> {
  if (!phoneListOn()) return;
  const started = generation;
  const [books, wishes] = await Promise.all([api<Book[]>('GET', '/api/books'), api<WishItem[]>('GET', '/api/wishlist')]);
  if (started !== generation || !phoneListOn()) return;
  const copy: Copy = { updated: Date.now(), books: minimal(books), wishes: minimal(wishes) };
  localStorage.setItem(COPY, JSON.stringify(copy));
}

/** A change made in the app goes into an existing copy; its date stays that of the last full download. */
export function updatePhoneList(part: { books: Book[] } | { wishes: WishItem[] }) {
  if (!phoneListOn()) return;
  try {
    const copy = JSON.parse(localStorage.getItem(COPY) ?? 'null') as Copy | null;
    if (!copy) return;
    const change = 'books' in part ? { books: minimal(part.books) } : { wishes: minimal(part.wishes) };
    localStorage.setItem(COPY, JSON.stringify({ ...copy, ...change }));
  } catch { erasePhoneCopy(); /* better no list than a wrong one */ }
}
