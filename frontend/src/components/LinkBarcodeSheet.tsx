import { Flashlight, FlashlightOff } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import { bookTitle } from '../lib/books';
import { cn } from '../lib/cn';
import type { Book } from '../lib/types';
import { useScanner } from '../hooks/useScanner';
import { useLock } from '../hooks/useLock';
import { Sheet } from './Sheet';
import { Button, Field, Input } from './ui';

interface Props { bookKey: string; books: Book[]; onLinked(book: Book): void; onLeave(): void }

// Mounted only while the sheet is open: closing it forgets the field and switches the camera off.
function Body({ bookKey, books, onLinked, onLeave }: Props) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const [taken, setTaken] = useState<Book | null>(null);
  const [busy, setBusy] = useState(false);
  const lock = useLock();
  const fail = (text: string) => { setError(text); setTaken(null); };
  // A read code only fills the field: the link cannot be undone, so it takes a tap.
  const scanner = useScanner((isbn) => {
    scanner.stop();
    setValue(isbn);
    fail('');
    if (navigator.vibrate) navigator.vibrate(60);
  }, fail);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!value.trim()) { fail('Type the ISBN or scan the barcode'); return; }
    await lock('link', async () => {
      setBusy(true);
      fail('');
      try {
        onLinked((await api<{ book: Book }>('POST', `/api/books/${bookKey}/isbn`, { isbn: value.trim() })).book);
      } catch (err) {
        setError((err as Error).message);
        if (err instanceof ApiError && err.status === 409) setTaken((err.data as { book?: Book }).book ?? null);
      } finally { setBusy(false); }
    });
  }

  // the list may be fresher than the answer (cover, title changed since)
  const other = taken && (books.find((b) => b.isbn === taken.isbn) ?? taken);
  const LightIcon = scanner.torchOn ? Flashlight : FlashlightOff;
  return (
    <div className="flex flex-col gap-3 pt-2">
      <p className="m-0 text-muted">Scan the barcode on the back cover, or type the ISBN. Your notes, rating and cover stay.</p>
      <video ref={scanner.videoRef} playsInline muted hidden={!scanner.active} aria-label="Camera preview" className="block aspect-[4/3] max-h-[28dvh] w-full rounded-lg bg-scrim object-cover" />
      <div className="flex gap-2">
        {scanner.active
          ? <Button key="close" variant="ghost" className="flex-1" onClick={scanner.stop}>Close the camera</Button>
          : <Button key="open" variant="ghost" className="flex-1" onClick={() => { fail(''); void scanner.start(); }}>Open the camera</Button>}
        {scanner.torchAvailable && (
          <Button variant="ghost" aria-pressed={scanner.torchOn} className={cn(scanner.torchOn && 'bg-gold text-on-gold')} onClick={() => void scanner.toggleTorch()}>
            <LightIcon aria-hidden className="size-5" />Light
          </Button>
        )}
      </div>
      <form onSubmit={(e) => void submit(e)} noValidate>
        <Field label="ISBN" error={error}><Input value={value} autoComplete="off" onChange={(e) => { setValue(e.target.value); fail(''); }} /></Field>
        {other && <Link to={`/libro/${other.isbn}`} onClick={onLeave} className="mb-3 flex min-h-11 items-center text-title underline underline-offset-4 [overflow-wrap:anywhere]"><span className="line-clamp-2 min-w-0">Open «{bookTitle(other)}»</span></Link>}
        <Button type="submit" className="w-full" disabled={busy} aria-busy={busy}>{busy ? 'Adding…' : 'Add this ISBN'}</Button>
      </form>
    </div>
  );
}

export function LinkBarcodeSheet({ open, onOpenChange, ...props }: Props & { open: boolean; onOpenChange(o: boolean): void }) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="Add its barcode">
      <Body {...props} />
    </Sheet>
  );
}
