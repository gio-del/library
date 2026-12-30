import { Camera, CircleCheck, CircleX, Flashlight, FlashlightOff, Heart, MapPin, Search, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { looksLikeIsbn } from '../lib/isbn';
import { locationOf, norm } from '../lib/books';
import { cn } from '../lib/cn';
import type { Book, SameTitle, WishItem } from '../lib/types';
import { useBooks } from '../state/books';
import { useInventory } from '../state/inventory';
import { useToast } from '../components/Toast';
import { useScanner } from '../hooks/useScanner';
import { Button, Cover, Input, Msg } from '../components/ui';
import { InventorySummary, LocationPicker } from '../components/InventorySummary';

interface Verdict { yes: boolean; wish?: boolean; book: Partial<Book>; text: string }

interface Result { book: Partial<Book> & { isbn: string }; wish?: boolean }

// Same rule as the server's text search: every word, ignoring accents and case.
const wishMatches = (w: WishItem, q: string) => {
  const hay = norm([w.title, ...(w.authors || []), w.isbn].join(' '));
  return norm(q).split(/\s+/).filter(Boolean).every((word) => hay.includes(word));
};

const ownedText = (isbn: string, b?: Book) => `${isbn}: you already have it${b && locationOf(b) ? `, in ${locationOf(b)}` : ''}`;

const buzz = (p: number | number[]) => { if (navigator.vibrate) navigator.vibrate(p); };

export function Scan() {
  const nav = useNavigate();
  const { books, loaded, load, upsert, remove, bulk } = useBooks();
  const { toast } = useToast();
  const booksRef = useRef(books);
  booksRef.current = books;
  const [loadError, setLoadError] = useState('');
  useEffect(() => { if (!loaded) void load().catch((e) => setLoadError((e as Error).message)); }, [loaded, load]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState(false);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [results, setResults] = useState<Result[]>([]);
  // The owned copy of the last looked-up title, under another ISBN than the one checked.
  const [owned, setOwned] = useState<{ isbn: string; copy: SameTitle } | null>(null);
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const seq = useRef(0);
  const [continuous, setContinuous] = useState(false);
  const continuousRef = useRef(false);
  continuousRef.current = continuous;
  const [added, setAdded] = useState<Book[]>([]);
  const [count, setCount] = useState(0);
  const handled = useRef(new Set<string>());
  // Continuous scan: the location given to each new book; '' is none. It ends with the mode.
  const [shelf, setShelf] = useState('');
  const shelfRef = useRef(shelf);
  shelfRef.current = shelf;
  const [{ on: inventory, seen, ticked, location }, setInventory] = useInventory();
  const inventoryRef = useRef(inventory);
  inventoryRef.current = inventory;
  const [addingInv, setAddingInv] = useState<string | null>(null);
  const say = (t: string, e = false) => { setMsg(t); setErr(e); };

  const show = (yes: boolean, book: Partial<Book>, wish = false) =>
    setVerdict({ yes, wish, book, text: yes ? 'You already have it' : wish ? 'It is on your wishlist' : book.isbn ? 'You don’t have it: add it?' : 'You don’t have it' });

  async function checkIsbn(isbn: string) {
    const my = ++seq.current;
    setResults([]);
    setOwned(null);
    say('Checking…');
    try {
      const book = await api<Book>('GET', `/api/books/${encodeURIComponent(isbn)}`);
      if (my !== seq.current) return;
      say('');
      show(true, book);
      buzz(200);
    } catch (e) {
      if (my !== seq.current) return;
      if ((e as { status?: number }).status !== 404) { setVerdict(null); say((e as Error).message, true); return; }
      say('');
      const norm = isbn.replace(/[\s-]/g, '');
      const wished = await api<WishItem[]>('GET', '/api/wishlist').then((l) => l.find((w) => w.isbn === norm), () => undefined);
      if (my !== seq.current) return;
      buzz([80, 60, 80]);
      const pending: Verdict = wished
        ? { yes: false, wish: true, book: wished, text: 'It is on your wishlist' }
        : { yes: false, book: { isbn: norm }, text: 'You don’t have it: add it?' };
      setVerdict(pending);
      api<Partial<Book> & { sameTitle?: SameTitle[] }>('GET', `/api/lookup/${encodeURIComponent(norm)}`).then(({ sameTitle, ...found }) => {
        if (my !== seq.current || !found.title) return;
        if (sameTitle?.length) setOwned({ isbn: norm, copy: sameTitle[0] });
        // a verdict already changed by a tap (added, wished) is not overwritten
        if (!wished) setVerdict((v) => (v === pending ? { ...pending, book: found } : v));
      }).catch(() => {});
    }
  }

  // Search by title or author among the books in the library and on the wishlist.
  async function searchText(q: string) {
    const my = ++seq.current;
    setVerdict(null);
    setOwned(null);
    say('Searching…');
    try {
      // An unreadable wishlist must not prevent searching the library.
      const [found, wishes] = await Promise.all([
        api<Book[]>('GET', `/api/books?q=${encodeURIComponent(q)}`),
        api<WishItem[]>('GET', '/api/wishlist').then((l) => l.filter((w) => wishMatches(w, q)), (): WishItem[] => []),
      ]);
      if (my !== seq.current) return;
      const wished = wishes.filter((w) => !found.some((b) => b.isbn === w.isbn));
      const all: Result[] = [...found.slice(0, 20).map((book) => ({ book })), ...wished.slice(0, 20).map((book) => ({ book, wish: true }))];
      const total = found.length + wished.length;
      if (!total) { setVerdict({ yes: false, book: {}, text: 'You don’t have it' }); say(''); return; }
      say(total === 1 ? '' : `${total} books found`);
      setResults(all);
      if (total === 1) show(!all[0].wish, all[0].book, all[0].wish);
    } catch (e) { if (my === seq.current) say((e as Error).message, true); }
  }

  // Continuous scan: a new book is added at once, a known one only vibrates and warns.
  async function quickAdd(isbn: string) {
    if (handled.current.has(isbn)) return;
    handled.current.add(isbn);
    const location = shelfRef.current; // the one chosen when the book was read
    try {
      const have = booksRef.current.find((b) => b.isbn === isbn);
      if (have) { buzz(200); say(ownedText(isbn, have), true); return; }
      const wished = await api<WishItem[]>('GET', '/api/wishlist').then((l) => l.some((w) => w.isbn === isbn), () => false);
      if (wished) { buzz(200); say(`${isbn}: it is on your wishlist`, true); return; }
      const r = await api<{ book: Book; status: string }>('POST', '/api/books', location ? { isbn, location } : { isbn });
      upsert(r.book);
      if (r.status !== 'saved') { buzz(200); say(ownedText(isbn, r.book), true); return; }
      setCount((n) => n + 1);
      setAdded((l) => [r.book, ...l].slice(0, 5));
      handled.current.add(isbn);
      say('');
      buzz(60);
      return;
    } catch (e) { say((e as Error).message, true); }
    handled.current.delete(isbn);
  }

  // Inventory: the read ISBN is marked as seen only here, without writing to the server.
  function markSeen(raw: string) {
    const isbn = raw.replace(/[\s-]/g, '');
    setInventory((v) => (v.seen.includes(isbn) ? v : { ...v, seen: [...v.seen, isbn] }));
    buzz(60);
  }

  // A book that can't be scanned (no barcode, damaged, added by hand) is ticked by hand; also only here.
  function tick(key: string) {
    setInventory((v) => (v.ticked.includes(key) ? v : { ...v, ticked: [...v.ticked, key] }));
  }
  function untick(key: string) {
    setInventory((v) => ({ ...v, ticked: v.ticked.filter((k) => k !== key) }));
  }

  async function addInventory(isbn: string) {
    if (addingInv) return;
    setAddingInv(isbn);
    try {
      const r = await api<{ book: Book; status: string }>('POST', '/api/books', { isbn });
      upsert(r.book);
      say('');
    } catch (e) { say((e as Error).message, true); }
    setAddingInv(null);
  }

  // Inventory: the only write of a location check, and only on tap.
  const movingRef = useRef(false);
  const [moving, setMoving] = useState(false);
  async function moveHere(isbns: string[]) {
    if (movingRef.current || !location || !isbns.length) return;
    movingRef.current = true;
    setMoving(true);
    try {
      const r = await bulk(isbns, 'setLocation', location);
      const word = `${r.done} ${r.done === 1 ? 'book' : 'books'}`;
      toast(r.failed ? `Moved ${word} to ${location}, ${r.failed} not found.` : `Moved ${word} to ${location}.`, r.failed > 0);
      // A book deleted elsewhere is still listed here: read the library again.
      if (r.failed) await load();
    } catch (e) { toast(`Not moved. ${(e as Error).message}`, true); }
    movingRef.current = false;
    setMoving(false);
  }

  // A typed name that matches an existing location keeps the existing spelling.
  function spelled(name: string) {
    const clean = name.trim().replace(/\s+/g, ' ');
    return books.map(locationOf).find((l) => l && norm(l) === norm(clean)) ?? clean;
  }
  const pickLocation = (name: string) => setInventory((v) => ({ ...v, location: spelled(name) }));

  async function undo(b: Book) {
    try {
      await api('DELETE', `/api/books/${encodeURIComponent(b.isbn)}`);
      remove(b.isbn);
      handled.current.delete(b.isbn);
      setAdded((l) => l.filter((x) => x.isbn !== b.isbn));
      setCount((n) => n - 1);
      say('');
    } catch (e) { say((e as Error).message, true); }
  }

  const scanner = useScanner((isbn) => { if (inventoryRef.current) markSeen(isbn); else if (continuousRef.current) void quickAdd(isbn); else void checkIsbn(isbn); }, (m) => say(m, true));

  function submit(e: FormEvent) {
    e.preventDefault();
    const v = query.trim();
    if (!v) return;
    setResults([]);
    if (looksLikeIsbn(v)) void checkIsbn(v); else void searchText(v);
  }

  async function add() {
    if (saving || !verdict?.book.isbn) return;
    setSaving(true);
    try {
      const r = await api<{ book: Book; status: string }>('POST', '/api/books', { isbn: verdict.book.isbn });
      upsert(r.book);
      setResults((l) => l.map((x) => (x.book.isbn === r.book.isbn ? { book: r.book } : x)));
      setVerdict({ yes: true, book: r.book, text: r.status === 'saved' ? 'Added to the library' : 'You already have it' });
      say('');
    } catch (e) { say((e as Error).message, true); }
    setSaving(false);
  }

  async function wishFor() {
    if (saving || !verdict?.book.isbn) return;
    setSaving(true);
    try {
      const r = await api<{ item: WishItem; status: string }>('POST', '/api/wishlist', { isbn: verdict.book.isbn });
      setVerdict({ yes: false, wish: true, book: r.item, text: r.status === 'saved' ? 'Added to your wishlist' : 'It is on your wishlist' });
      say('');
    } catch (e) { say((e as Error).message, true); }
    setSaving(false);
  }

  const book = verdict?.book;
  const copy = verdict && !verdict.yes && owned && owned.isbn === book?.isbn ? owned.copy : null;
  const mixed = results.some((r) => r.wish);
  const Icon = verdict?.yes ? CircleCheck : CircleX;
  const LightIcon = scanner.torchOn ? Flashlight : FlashlightOff;
  return (
    <section className="flex flex-col gap-3">
      <div className="overflow-hidden rounded-2xl bg-paper shadow-sm">
        <video ref={scanner.videoRef} playsInline muted hidden={!scanner.active} className="block aspect-[4/3] max-h-[32dvh] w-full bg-black object-cover" />
        {!scanner.active && <p className="flex items-center justify-center gap-2 bg-lilac-soft py-6 text-title"><Camera aria-hidden className="size-8" />Point at the barcode</p>}
        <div className="flex gap-2 p-3">
          {scanner.active
            ? <Button key="close" variant="ghost" className="flex-1" onClick={scanner.stop}>Close the camera</Button>
            : <Button key="open" className="flex-1" onClick={() => void scanner.start()}>Open the camera</Button>}
          {scanner.torchAvailable && (
            <Button variant="ghost" aria-pressed={scanner.torchOn} className={cn(scanner.torchOn && 'bg-gold text-on-gold')} onClick={() => void scanner.toggleTorch()}>
              <LightIcon aria-hidden className="size-5" />Light
            </Button>
          )}
        </div>
      </div>
      <label className="flex min-h-11 items-center gap-3">
        <input type="checkbox" role="switch" checked={continuous} className="size-6 accent-title"
          onChange={(e) => { setContinuous(e.target.checked); if (e.target.checked) setInventory((v) => ({ ...v, on: false })); handled.current.clear(); setShelf(''); setVerdict(null); setResults([]); say(''); }} />
        Continuous scan
      </label>
      {/* without the library there are no locations to choose from, nor spellings to keep */}
      {continuous && (loaded
        ? <LocationPicker books={books} location={shelf} onLocation={(l) => setShelf(spelled(l))} label="Location for new books" none="No location" />
        : <Msg text={loadError || 'Loading your library…'} error={Boolean(loadError)} />)}
      <label className="flex min-h-11 items-center gap-3">
        <input type="checkbox" role="switch" checked={inventory} className="size-6 accent-title"
          onChange={(e) => { const on = e.target.checked; setInventory((v) => ({ ...v, on })); if (on) { setContinuous(false); setShelf(''); } setVerdict(null); setResults([]); say(''); }} />
        Inventory
      </label>
      {/* without the library every seen book would look unknown */}
      {inventory && (loaded
        ? <InventorySummary books={books} seen={seen} ticked={ticked} onTick={tick} onUntick={untick} location={location} onLocation={pickLocation} moving={moving} onMove={(l) => void moveHere(l)} adding={addingInv} onAdd={(i) => void addInventory(i)} onStartOver={() => setInventory((v) => ({ ...v, seen: [], ticked: [] }))} />
        : <Msg text={loadError || 'Loading your library…'} error={Boolean(loadError)} />)}
      {continuous && count > 0 && <p aria-live="polite" className="m-0 font-semibold">{count} added</p>}
      {continuous && added.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {added.map((b) => (
            <li key={b.isbn} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                {b.title || b.isbn}
                {locationOf(b) && <span className="flex items-center gap-1 text-sm text-muted"><MapPin aria-hidden className="size-4 shrink-0" /><span className="min-w-0">{locationOf(b)}</span></span>}
              </span>
              <Button variant="ghost" aria-label={`Undo ${b.title || b.isbn}`} onClick={() => void undo(b)}><Undo2 aria-hidden className="size-5" />Undo</Button>
            </li>
          ))}
        </ul>
      )}
      <Msg text={msg} error={err} />

      {!inventory && verdict && book && (
        <article aria-live="polite" className={cn('rounded-2xl p-4 text-white shadow', verdict.yes ? 'bg-ok' : 'bg-ko')}>
          <h2 className="m-0 flex items-center gap-2 text-2xl font-bold"><Icon aria-hidden className="size-7 shrink-0" />{copy && !verdict.wish ? 'You don’t have this edition' : verdict.text}</h2>
          {(book.title || (book.authors || []).length > 0 || ((verdict.yes || verdict.wish) && book.cover)) && (
            <div className="mt-3 flex items-center gap-3">
              {(verdict.yes || verdict.wish) && book.cover && <Cover book={book} className="w-16 shrink-0" />}
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <p className="m-0 font-semibold">{book.title}</p>
                <p className="m-0 text-white/90">{(book.authors || []).join(', ')}</p>
              </div>
            </div>
          )}
          {copy && (
            <div className="mt-3 rounded-xl bg-gold p-3 text-on-gold [overflow-wrap:anywhere]">
              <p className="m-0 font-semibold">You already have this title in another edition</p>
              <p className="m-0">{[copy.publisher, copy.year, copy.edition].filter(Boolean).join(', ') || `ISBN ${copy.isbn}`}</p>
              <Button variant="soft" className="mt-2 w-full" onClick={() => nav(`/libro/${copy.isbn}`)}>Open the one you have</Button>
            </div>
          )}
          {!verdict.yes && book.isbn && <Button variant="soft" className="mt-3 w-full" disabled={saving} onClick={() => void add()}>{verdict.wish ? 'I bought it' : 'Add to library'}</Button>}
          {!verdict.yes && !verdict.wish && book.isbn && <Button variant="ghost" className="mt-2 w-full" disabled={saving} onClick={() => void wishFor()}><Heart aria-hidden className="size-5" />Add to wishlist</Button>}
          {verdict.yes && book.isbn && <Button variant="soft" className="mt-3 w-full" onClick={() => nav(`/libro/${book.isbn}`)}>Open book page</Button>}
        </article>
      )}

      <form onSubmit={submit} className="flex gap-2">
        <label className="relative flex-1">
          <span className="sr-only">ISBN, title or author</span>
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-muted" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" placeholder="ISBN, title or author" className="pl-10" />
        </label>
        <Button type="submit" className="h-12">Check</Button>
      </form>
      {results.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {results.map(({ book: b, wish }) => (
            <li key={b.isbn}>
              <Button variant="ghost" className="w-full justify-start py-2 text-left" onClick={() => show(!wish, b, wish)}>
                <span className="min-w-0 [overflow-wrap:anywhere]">
                  {[b.title || 'Untitled', (b.authors || []).join(', ')].filter(Boolean).join(' — ')}
                  {mixed && <span className="flex items-center gap-1 text-sm font-normal text-muted">{wish && <Heart aria-hidden className="size-4 shrink-0" />}{wish ? 'On your wishlist' : 'In your library'}</span>}
                </span>
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Link to="/scansiona/manuale" state={{ query }} className="flex min-h-11 items-center justify-center text-title underline underline-offset-4">Can’t find it: add it by hand</Link>
    </section>
  );
}
