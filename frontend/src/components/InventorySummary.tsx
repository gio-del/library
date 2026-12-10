import { CircleCheck, CircleHelp, CircleX } from 'lucide-react';
import { Link } from 'react-router-dom';
import type { Book } from '../lib/types';
import { Button } from './ui';

interface Props {
  books: Book[];
  seen: string[];
  adding: string | null;
  onAdd: (isbn: string) => void;
}

const label = (b: Book) => [b.title || b.isbn, (b.authors || []).join(', ')].filter(Boolean).join(' — ');

// Riepilogo dell'inventario: calcolato dalla libreria e dagli ISBN visti in questa sessione.
export function InventorySummary({ books, seen, adding, onAdd }: Props) {
  const seenSet = new Set(seen);
  const owned = new Set(books.map((b) => b.isbn));
  const found = books.filter((b) => seenSet.has(b.isbn));
  const missing = books.filter((b) => !seenSet.has(b.isbn));
  const unknown = seen.filter((i) => !owned.has(i));
  return (
    <div className="flex flex-col gap-3" aria-live="polite">
      <h2 className="m-0 text-xl font-bold">Visti {found.length} di {books.length}</h2>
      {unknown.length > 0 && (
        <section aria-label="Non in libreria" className="flex flex-col gap-2">
          <h3 className="m-0 flex items-center gap-2 text-lg font-semibold"><CircleHelp aria-hidden className="size-5" />Non in libreria</h3>
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {unknown.map((i) => (
              <li key={i} className="flex items-center gap-2">
                <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{i}</span>
                <Button variant="soft" aria-label={`Aggiungi ${i}`} disabled={adding === i} onClick={() => onAdd(i)}>Aggiungi</Button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section aria-label="Non visti" className="flex flex-col gap-2">
        <h3 className="m-0 flex items-center gap-2 text-lg font-semibold"><CircleX aria-hidden className="size-5" />Non visti ({missing.length})</h3>
        {missing.length === 0 ? <p className="m-0">Nessuno: li hai visti tutti.</p> : (
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {missing.map((b) => (
              <li key={b.isbn}><Link to={`/libro/${b.isbn}`} className="flex min-h-11 items-center [overflow-wrap:anywhere] text-title underline underline-offset-4">{label(b)}</Link></li>
            ))}
          </ul>
        )}
        <Link to="/" className="flex min-h-11 items-center justify-center text-title underline underline-offset-4">Torna alla libreria</Link>
      </section>
      {found.length > 0 && (
        <section aria-label="Visti" className="flex flex-col gap-2">
          <h3 className="m-0 flex items-center gap-2 text-lg font-semibold"><CircleCheck aria-hidden className="size-5" />Visti ({found.length})</h3>
          <ul className="m-0 flex list-none flex-col gap-1 p-0">
            {found.map((b) => <li key={b.isbn} className="[overflow-wrap:anywhere]">{label(b)}</li>)}
          </ul>
        </section>
      )}
    </div>
  );
}
