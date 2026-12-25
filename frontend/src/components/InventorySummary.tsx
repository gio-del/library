import { CircleCheck, CircleHelp, CircleX, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Book } from '../lib/types';
import { Button } from './ui';
import { Confirm } from './Confirm';

interface Props {
  books: Book[];
  seen: string[];
  adding: string | null;
  onAdd: (isbn: string) => void;
  onStartOver: () => void;
}

const label = (b: Book) => [b.title || b.isbn, (b.authors || []).join(', ')].filter(Boolean).join(' — ');

// Inventory summary: computed from the library and the ISBNs seen in this session.
export function InventorySummary({ books, seen, adding, onAdd, onStartOver }: Props) {
  const [ask, setAsk] = useState(false);
  const seenSet = new Set(seen);
  const owned = new Set(books.map((b) => b.isbn));
  const found = books.filter((b) => seenSet.has(b.isbn));
  const missing = books.filter((b) => !seenSet.has(b.isbn));
  const unknown = seen.filter((i) => !owned.has(i));
  return (
    <div className="flex flex-col gap-3" aria-live="polite">
      <div className="flex items-center gap-2">
        <h2 className="m-0 min-w-0 flex-1 text-xl font-bold">Seen {found.length} of {books.length}</h2>
        <Button variant="ghost" className="shrink-0" disabled={seen.length === 0} onClick={() => setAsk(true)}><RotateCcw aria-hidden className="size-5" />Start over</Button>
      </div>
      <Confirm open={ask} onOpenChange={setAsk} title="Start over?" action="Start over" onConfirm={onStartOver} danger>
        The list of scanned books will be emptied. Your library does not change.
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
      <section aria-label="Not seen" className="flex flex-col gap-2">
        <h3 className="m-0 flex items-center gap-2 text-lg font-semibold"><CircleX aria-hidden className="size-5" />Not seen ({missing.length})</h3>
        {missing.length === 0 ? <p className="m-0">None: you have seen them all.</p> : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {missing.map((b) => (
              <li key={b.isbn}><Link to={`/libro/${b.isbn}`} className="flex min-h-11 items-center [overflow-wrap:anywhere] text-title underline underline-offset-4">{label(b)}</Link></li>
            ))}
          </ul>
        )}
        <Link to="/" className="flex min-h-11 items-center justify-center text-title underline underline-offset-4">Back to the library</Link>
      </section>
      {found.length > 0 && (
        <section aria-label="Seen" className="flex flex-col gap-2">
          <h3 className="m-0 flex items-center gap-2 text-lg font-semibold"><CircleCheck aria-hidden className="size-5" />Seen ({found.length})</h3>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {found.map((b) => <li key={b.isbn} className="[overflow-wrap:anywhere]">{label(b)}</li>)}
          </ul>
        </section>
      )}
    </div>
  );
}
