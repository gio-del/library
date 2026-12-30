import { ArrowRightLeft, CircleCheck, CircleHelp, CircleX, MapPin, RotateCcw } from 'lucide-react';
import { useState, type MouseEvent } from 'react';
import { Link } from 'react-router-dom';
import { locationCounts, locationOf, norm } from '../lib/books';
import type { Book } from '../lib/types';
import { Button, Field, Input } from './ui';
import { Confirm } from './Confirm';

interface Props {
  books: Book[];
  seen: string[];
  /** Books marked by hand, without a scan. */
  ticked: string[];
  onTick: (isbn: string) => void;
  onUntick: (isbn: string) => void;
  /** The location being checked; '' is the whole library. */
  location: string;
  onLocation: (location: string) => void;
  moving: boolean;
  onMove: (isbns: string[]) => void;
  adding: string | null;
  onAdd: (isbn: string) => void;
  onStartOver: () => void;
}

const label = (b: Book) => [b.title || b.isbn, (b.authors || []).join(', ')].filter(Boolean).join(' — ');

// The row leaves the list at the first tap, so the second tap of a double tap would hit the row that took its place.
const once = (action: () => void) => (e: MouseEvent) => { if (e.detail <= 1) action(); };

// Option value for «New location…»: locations are trimmed, so none can start with a space.
const NEW = ' new';

type PickerProps = Pick<Props, 'books' | 'location' | 'onLocation'> & { label: string; none: string };

export function LocationPicker({ books, location, onLocation, label, none }: PickerProps) {
  const [typing, setTyping] = useState(false);
  const [name, setName] = useState('');
  const list = locationCounts(books, 'all', location);
  const current = list.find(([l]) => norm(l) === norm(location))?.[0] ?? '';
  return (
    <div>
      <Field label={label}>
        <select className="block min-h-12 w-full rounded-xl border border-lilac bg-field px-3 text-base text-ink" value={typing ? NEW : current}
          onChange={(e) => { const v = e.target.value; setTyping(v === NEW); if (v !== NEW) onLocation(v); }}>
          <option value="">{none}</option>
          {list.map(([l, n]) => <option key={l} value={l}>{l} ({n})</option>)}
          <option value={NEW}>New location…</option>
        </select>
      </Field>
      {typing && (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (!name.trim()) return; onLocation(name); setName(''); setTyping(false); }}>
          <Input autoFocus aria-label="New location" placeholder="New location" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
          <Button type="submit" className="h-12 shrink-0" disabled={!name.trim()}>Use</Button>
        </form>
      )}
    </div>
  );
}

// Inventory summary: computed from the library and the ISBNs seen in this session.
export function InventorySummary({ books, seen, ticked, onTick, onUntick, location, onLocation, moving, onMove, adding, onAdd, onStartOver }: Props) {
  const [ask, setAsk] = useState(false);
  const scanned = new Set(seen);
  const seenSet = new Set([...seen, ...ticked]);
  const owned = new Set(books.map((b) => b.isbn));
  const here = (b: Book) => !location || norm(locationOf(b)) === norm(location);
  const expected = books.filter(here);
  const found = expected.filter((b) => seenSet.has(b.isbn));
  const missing = expected.filter((b) => !seenSet.has(b.isbn));
  const elsewhere = books.filter((b) => seenSet.has(b.isbn) && !here(b));
  const unknown = seen.filter((i) => !owned.has(i));
  return (
    <div className="flex flex-col gap-3" aria-live="polite">
      <LocationPicker books={books} location={location} onLocation={onLocation} label="Check" none="Whole library" />
      <div className="flex items-center gap-2">
        <h2 className="m-0 min-w-0 flex-1 text-xl font-bold">Seen {found.length} of {expected.length}</h2>
        <Button variant="ghost" className="shrink-0" disabled={seen.length === 0 && ticked.length === 0} onClick={() => setAsk(true)}><RotateCcw aria-hidden className="size-5" />Start over</Button>
      </div>
      <Confirm open={ask} onOpenChange={setAsk} title="Start over?" action="Start over" onConfirm={onStartOver} danger>
        The list of seen books will be emptied. Your library does not change.
      </Confirm>
      {unknown.length > 0 && (
        <section aria-label="Not in library" className="flex flex-col gap-2">
          <h3 className="m-0 flex items-center gap-2 text-lg font-semibold"><CircleHelp aria-hidden className="size-5" />Not in library</h3>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {unknown.map((i) => (
              <li key={i} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{i}</span>
                <Button variant="soft" aria-label={`Add ${i}`} disabled={adding === i} onClick={() => onAdd(i)}>Add</Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {elsewhere.length > 0 && (
        <section aria-label="Belongs elsewhere" className="flex flex-col gap-2">
          <h3 className="m-0 flex items-center gap-2 text-lg font-semibold"><ArrowRightLeft aria-hidden className="size-5 shrink-0" />Belongs elsewhere ({elsewhere.length})</h3>
          {elsewhere.length > 1 && (
            <Button className="w-full" disabled={moving} onClick={() => onMove(elsewhere.map((b) => b.isbn))}>Move all {elsewhere.length} here</Button>
          )}
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {elsewhere.map((b) => (
              <li key={b.isbn} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  {label(b)}
                  <span className="flex items-center gap-1 text-sm text-muted"><MapPin aria-hidden className="size-4 shrink-0" /><span className="min-w-0">{locationOf(b) || 'No location'}</span></span>
                </span>
                <Button variant="ghost" className="shrink-0" aria-label={`Move here: ${b.title || b.isbn}`} disabled={moving} onClick={() => onMove([b.isbn])}>Move here</Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section aria-label="Not seen" className="flex flex-col gap-2">
        <h3 className="m-0 flex items-center gap-2 text-lg font-semibold"><CircleX aria-hidden className="size-5" />Not seen ({missing.length})</h3>
        {missing.length === 0 ? <p className="m-0">{expected.length ? 'None: you have seen them all.' : 'No books here yet: scan them, then move them here.'}</p> : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {missing.map((b) => (
              <li key={b.isbn} className="flex items-center gap-2">
                <Link to={`/libro/${b.isbn}`} className="flex min-h-11 min-w-0 flex-1 items-center [overflow-wrap:anywhere] text-title underline underline-offset-4">{label(b)}</Link>
                <Button variant="ghost" className="shrink-0" aria-label={`It's here: ${b.title || b.isbn}`} onClick={once(() => onTick(b.isbn))}>It's here</Button>
              </li>
            ))}
          </ul>
        )}
        <Link to="/" className="flex min-h-11 items-center justify-center text-title underline underline-offset-4">Back to the library</Link>
      </section>
      {found.length > 0 && (
        <section aria-label="Seen" className="flex flex-col gap-2">
          <h3 className="m-0 flex items-center gap-2 text-lg font-semibold"><CircleCheck aria-hidden className="size-5" />Seen ({found.length})</h3>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {found.map((b) => (
              <li key={b.isbn} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{label(b)}</span>
                {!scanned.has(b.isbn) && <Button variant="ghost" className="shrink-0" aria-label={`Undo: ${b.title || b.isbn}`} onClick={once(() => onUntick(b.isbn))}>Undo</Button>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
