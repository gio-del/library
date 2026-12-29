import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';
import { bookTitle } from '../lib/books';
import type { Book } from '../lib/types';
import { useLock } from '../hooks/useLock';
import { useBooks } from '../state/books';
import { useToast } from '../components/Toast';
import { SubPage } from '../components/SubPage';
import { Button, Field, Msg, Select } from '../components/ui';

type Missing = Book & { sameTitle: boolean };

// «2026-12-29» as a local date: no time zone can move it to another day.
function dayLabel(date: string) {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'long', year: 'numeric' });
}

export function Recover() {
  const { load } = useBooks();
  const { toast } = useToast();
  const lock = useLock();
  const [dates, setDates] = useState<string[] | null>(null);
  const [date, setDate] = useState('');
  const [books, setBooks] = useState<Missing[] | null>(null);
  const [ticked, setTicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const asked = useRef(''); // only the answer for the date on screen counts

  useEffect(() => {
    api<{ dates: string[] }>('GET', '/api/backups').then((r) => setDates(r.dates)).catch((e: Error) => setErr(e.message));
  }, []);

  async function pick(d: string) {
    asked.current = d;
    setDate(d); setBooks(null); setTicked(new Set()); setErr('');
    if (!d) return;
    try {
      const r = await api<{ books: Missing[] }>('GET', `/api/backups/${d}`);
      if (asked.current === d) setBooks(r.books);
    } catch (e) { if (asked.current === d) setErr((e as Error).message); }
  }

  function tick(isbn: string) {
    setTicked((cur) => {
      const next = new Set(cur);
      if (!next.delete(isbn)) next.add(isbn);
      return next;
    });
  }

  async function addBack() {
    await lock('recover', async () => {
      const from = date;
      setBusy(true); setErr('');
      try {
        const r = await api<{ books: Book[] }>('POST', `/api/backups/${from}/restore`, { isbns: [...ticked] });
        const n = r.books.length;
        toast(n ? `Added back ${n} ${n === 1 ? 'book' : 'books'}` : 'Those books are already in your library');
        await load().catch(() => { /* the Library loads again by itself */ });
        if (asked.current === from) await pick(from);
      } catch (e) { setErr((e as Error).message); }
      setBusy(false);
    });
  }

  const all = !!books?.length && ticked.size === books.length;

  return (
    <SubPage title="Recover deleted books" fallback="/libreria">
      {!dates ? (!err && <Msg text="Loading…" />) : dates.length === 0 ? (
        <Msg text="No daily copy yet. One is saved on the first change of each day, and the last 14 are kept." />
      ) : (
        <Field label="Copy from">
          <Select value={date} disabled={busy} onChange={(e) => void pick(e.target.value)}>
            <option value="">Choose a date</option>
            {dates.map((d) => <option key={d} value={d}>{dayLabel(d)}</option>)}
          </Select>
        </Field>
      )}
      {!!dates?.length && !date && <p className="m-0 text-sm text-muted">Each copy is your library as it was before the first change of that day. Recovering only adds books: the ones you have are not changed.</p>}
      {err && <Msg text={err} error />}
      {date && !books && !err && <Msg text="Loading…" />}
      {books && books.length === 0 && <Msg text="Nothing is missing: every book in this copy is in your library." />}
      {books && books.length > 0 && (
        <>
          <p className="mb-2 mt-0 text-sm text-muted">Covers come back with «Complete missing data» in the menu of the Library. Photos you added by hand may not come back.</p>
          <div className="flex items-center justify-between gap-3">
            <p className="m-0 font-medium text-title">{books.length} {books.length === 1 ? 'book' : 'books'} not in your library</p>
            <Button variant="ghost" disabled={busy} onClick={() => setTicked(all ? new Set() : new Set(books.map((b) => b.isbn)))}>{all ? 'Clear all' : 'Select all'}</Button>
          </div>
          <ul className="mx-0 my-3 flex list-none flex-col gap-2 p-0">
            {books.map((b) => (
              <li key={b.isbn}>
                <label className="flex min-h-14 cursor-pointer items-center gap-3 rounded-xl bg-paper px-4 py-2 shadow-sm">
                  <input type="checkbox" className="size-6 shrink-0 accent-blue" checked={ticked.has(b.isbn)} disabled={busy} onChange={() => tick(b.isbn)} />
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span className="block font-medium text-title">{bookTitle(b)}</span>
                    {!!b.authors?.length && <span className="block text-sm text-muted">{b.authors.join(', ')}</span>}
                    {b.sameTitle && <span className="mt-1 inline-block rounded-lg bg-gold px-2 py-0.5 text-xs font-semibold text-on-gold">You own a book with this title</span>}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <div className="sticky bottom-0 -mx-4 border-t border-lilac/60 bg-paper px-4 pb-[calc(.75rem+env(safe-area-inset-bottom))] pt-3">
            <p className="mb-1 mt-0 text-center text-sm text-muted">Copy of {dayLabel(date)}</p>
            <Button variant={ticked.size ? 'primary' : 'ghost'} className="w-full disabled:opacity-100" disabled={busy || ticked.size === 0} onClick={() => void addBack()}>
              {busy ? 'Adding…' : ticked.size === 0 ? 'Tick the books to add back' : `Add back ${ticked.size} ${ticked.size === 1 ? 'book' : 'books'}`}
            </Button>
          </div>
        </>
      )}
    </SubPage>
  );
}
