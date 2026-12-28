import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from '../lib/api';
import type { Book } from '../lib/types';
import { syncPhoneList, updatePhoneList } from './phoneList';

interface BooksValue {
  books: Book[];
  loaded: boolean;
  load(): Promise<void>;
  setAll(books: Book[]): void;
  upsert(book: Book): void;
  replace(oldKey: string, book: Book): void; // the book changed key (it got its ISBN)
  upsertMany(books: Book[]): void;
  remove(isbn: string): void;
  bulk(isbns: string[], action: BulkAction, value?: string): Promise<BulkResult>;
}

export type BulkAction = 'read' | 'unread' | 'addGenre' | 'setLocation' | 'delete';
// done: books changed; unchanged: already as requested (or no room for another genre); failed: no longer present.
export interface BulkResult { done: number; failed: number; unchanged: number }

const Ctx = createContext<BooksValue | null>(null);

export function BooksProvider({ children }: { children: ReactNode }) {
  const [books, setBooks] = useState<Book[]>([]);
  const [loaded, setLoaded] = useState(false);

  // The copy on the phone (opt-in) is downloaded at each opening of the app, then follows the changes.
  useEffect(() => { syncPhoneList().catch(() => { /* the previous copy stays, with its date */ }); }, []);
  useEffect(() => { if (loaded) updatePhoneList({ books }); }, [books, loaded]);

  const load = useCallback(async () => {
    setBooks(await api<Book[]>('GET', '/api/books'));
    setLoaded(true);
  }, []);
  const upsert = useCallback((b: Book) => setBooks((cur) => (cur.some((x) => x.isbn === b.isbn) ? cur.map((x) => (x.isbn === b.isbn ? b : x)) : [...cur, b])), []);
  const replace = useCallback((oldKey: string, b: Book) => setBooks((cur) => cur.map((x) => (x.isbn === oldKey ? b : x))), []);
  const upsertMany = useCallback((list: Book[]) => setBooks((cur) => {
    const m = new Map(list.map((b) => [b.isbn, b]));
    return [...cur.map((x) => m.get(x.isbn) ?? x), ...list.filter((b) => !cur.some((x) => x.isbn === b.isbn))];
  }), []);
  const remove = useCallback((isbn: string) => setBooks((cur) => cur.filter((x) => x.isbn !== isbn)), []);

  const bulk = useCallback(async (isbns: string[], action: BulkAction, value?: string): Promise<BulkResult> => {
    const r = await api<BulkResult & { books: Book[]; removed: string[] }>('POST', '/api/books/bulk', { isbns, action, ...(value === undefined ? {} : { value }) });
    const upd = new Map(r.books.map((b) => [b.isbn, b]));
    const gone = new Set(r.removed);
    setBooks((cur) => cur.filter((b) => !gone.has(b.isbn)).map((b) => upd.get(b.isbn) ?? b));
    return { done: r.done, failed: r.failed, unchanged: r.unchanged };
  }, []);

  const value = useMemo(() => ({ books, loaded, load, setAll: setBooks, upsert, replace, upsertMany, remove, bulk }), [books, loaded, load, upsert, replace, upsertMany, remove, bulk]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useBooks(): BooksValue {
  const v = useContext(Ctx);
  if (!v) throw new Error('Missing BooksProvider');
  return v;
}
