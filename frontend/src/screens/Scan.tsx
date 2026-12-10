import { Camera, CircleCheck, CircleX, Heart, Search, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { looksLikeIsbn } from '../lib/isbn';
import { findOtherEdition } from '../lib/books';
import { cn } from '../lib/cn';
import type { Book, WishItem } from '../lib/types';
import { useBooks } from '../state/books';
import { useScanner } from '../hooks/useScanner';
import { Button, Cover, Input, Msg } from '../components/ui';
import { InventorySummary } from '../components/InventorySummary';

interface Verdict { yes: boolean; wish?: boolean; book: Partial<Book>; text: string; other?: Book }

const buzz = (p: number | number[]) => { if (navigator.vibrate) navigator.vibrate(p); };

export function Scan() {
  const nav = useNavigate();
  const { books, loaded, load, upsert, remove } = useBooks();
  const booksRef = useRef(books);
  booksRef.current = books;
  useEffect(() => { if (!loaded) void load().catch(() => {}); }, [loaded, load]);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState(false);
  const [verdict, setVerdict] = useState<Verdict | null>(null);
  const [results, setResults] = useState<Book[]>([]);
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const seq = useRef(0);
  const [continuous, setContinuous] = useState(false);
  const continuousRef = useRef(false);
  continuousRef.current = continuous;
  const [added, setAdded] = useState<Book[]>([]);
  const [count, setCount] = useState(0);
  const handled = useRef(new Set<string>());
  const [inventory, setInventory] = useState(false);
  const inventoryRef = useRef(false);
  inventoryRef.current = inventory;
  const [seen, setSeen] = useState<string[]>([]);
  const [addingInv, setAddingInv] = useState<string | null>(null);
  const say = (t: string, e = false) => { setMsg(t); setErr(e); };

  const show = (yes: boolean, book: Partial<Book>, wish = false) =>
    setVerdict({ yes, wish, book, text: yes ? 'Ce l’hai già' : wish ? 'È nei tuoi desideri' : book.isbn ? 'Non ce l’hai: lo aggiungo?' : 'Non ce l’hai' });

  async function checkIsbn(isbn: string) {
    const my = ++seq.current;
    setResults([]);
    say('Controllo…');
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
      if (wished) { show(false, wished, true); return; }
      show(false, { isbn: norm });
      api<Partial<Book>>('GET', `/api/lookup/${encodeURIComponent(norm)}`).then((f) => { if (my !== seq.current || !f.title) return;
        const other = findOtherEdition(booksRef.current, f);
        if (other) setVerdict({ yes: false, book: f, other, text: `Hai già un’altra edizione: ${other.title} (ISBN ${other.isbn})` });
        else show(false, f);
      }).catch(() => {});
    }
  }

  // Ricerca per titolo o autore tra i libri già in libreria.
  async function searchText(q: string) {
    const my = ++seq.current;
    setVerdict(null);
    say('Cerco…');
    try {
      const found = await api<Book[]>('GET', `/api/books?q=${encodeURIComponent(q)}`);
      if (my !== seq.current) return;
      if (!found.length) { setVerdict({ yes: false, book: {}, text: 'Non ce l’hai' }); say(''); return; }
      say(found.length === 1 ? '' : `${found.length} libri trovati`);
      setResults(found.slice(0, 20));
      if (found.length === 1) show(true, found[0]);
    } catch (e) { if (my === seq.current) say((e as Error).message, true); }
  }

  // Scansione continua: il libro nuovo si aggiunge subito, uno già noto dà solo vibrazione e avviso.
  async function quickAdd(isbn: string) {
    if (handled.current.has(isbn)) return;
    handled.current.add(isbn);
    try {
      if (booksRef.current.some((b) => b.isbn === isbn)) { buzz(200); say(`${isbn}: ce l’hai già`); setErr(true); return; }
      const wished = await api<WishItem[]>('GET', '/api/wishlist').then((l) => l.some((w) => w.isbn === isbn), () => false);
      if (wished) { buzz(200); say(`${isbn}: è nei tuoi desideri`); setErr(true); return; }
      const r = await api<{ book: Book; status: string }>('POST', '/api/books', { isbn });
      upsert(r.book);
      if (r.status !== 'saved') { buzz(200); say(`${isbn}: ce l’hai già`); setErr(true); return; }
      setCount((n) => n + 1);
      setAdded((l) => [r.book, ...l].slice(0, 5));
      handled.current.add(isbn);
      say('');
      buzz(60);
      return;
    } catch (e) { say((e as Error).message, true); }
    handled.current.delete(isbn);
  }

  // Inventario: l'ISBN letto si segna come visto solo qui, senza scrivere sul server.
  function markSeen(raw: string) {
    const isbn = raw.replace(/[\s-]/g, '');
    setSeen((l) => (l.includes(isbn) ? l : [...l, isbn]));
    buzz(60);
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
      setVerdict({ yes: true, book: r.book, text: r.status === 'saved' ? 'Aggiunto alla libreria' : 'Ce l’hai già' });
      say('');
    } catch (e) { say((e as Error).message, true); }
    setSaving(false);
  }

  async function wishFor() {
    if (saving || !verdict?.book.isbn) return;
    setSaving(true);
    try {
      const r = await api<{ item: WishItem; status: string }>('POST', '/api/wishlist', { isbn: verdict.book.isbn });
      setVerdict({ yes: false, wish: true, book: r.item, text: r.status === 'saved' ? 'Messo nei desideri' : 'È nei tuoi desideri' });
      say('');
    } catch (e) { say((e as Error).message, true); }
    setSaving(false);
  }

  const book = verdict?.book;
  const Icon = verdict?.yes ? CircleCheck : CircleX;
  return (
    <section className="flex flex-col gap-3">
      <div className="overflow-hidden rounded-2xl bg-paper shadow-sm">
        <video ref={scanner.videoRef} playsInline muted hidden={!scanner.active} className="block aspect-[4/3] max-h-[32dvh] w-full bg-black object-cover" />
        {!scanner.active && <p className="flex items-center justify-center gap-2 bg-lilac-soft py-6 text-title"><Camera aria-hidden className="size-8" />Inquadra il codice a barre</p>}
        <div className="p-3">
          {scanner.active
            ? <Button key="close" variant="ghost" className="w-full" onClick={scanner.stop}>Chiudi la fotocamera</Button>
            : <Button key="open" className="w-full" onClick={() => void scanner.start()}>Apri la fotocamera</Button>}
        </div>
      </div>
      <label className="flex min-h-11 items-center gap-3">
        <input type="checkbox" role="switch" checked={continuous} className="size-6 accent-title"
          onChange={(e) => { setContinuous(e.target.checked); if (e.target.checked) setInventory(false); handled.current.clear(); setVerdict(null); setResults([]); say(''); }} />
        Scansione continua
      </label>
      <label className="flex min-h-11 items-center gap-3">
        <input type="checkbox" role="switch" checked={inventory} className="size-6 accent-title"
          onChange={(e) => { setInventory(e.target.checked); if (e.target.checked) { setContinuous(false); setSeen([]); } setVerdict(null); setResults([]); say(''); }} />
        Inventario
      </label>
      {inventory && <InventorySummary books={books} seen={seen} adding={addingInv} onAdd={(i) => void addInventory(i)} />}
      {continuous && count > 0 && <p aria-live="polite" className="m-0 font-semibold">{count} aggiunti</p>}
      {continuous && added.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {added.map((b) => (
            <li key={b.isbn} className="flex items-center gap-2">
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{b.title || b.isbn}</span>
              <Button variant="ghost" aria-label={`Annulla ${b.title || b.isbn}`} onClick={() => void undo(b)}><Undo2 aria-hidden className="size-5" />Annulla</Button>
            </li>
          ))}
        </ul>
      )}
      <Msg text={msg} error={err} />

      {!inventory && verdict && book && (
        <article aria-live="polite" className={cn('rounded-2xl p-4 text-white shadow', verdict.yes ? 'bg-ok' : 'bg-ko')}>
          <h2 className="m-0 flex items-center gap-2 text-2xl font-bold"><Icon aria-hidden className="size-7 shrink-0" />{verdict.text}</h2>
          {(book.title || (book.authors || []).length > 0 || ((verdict.yes || verdict.wish) && book.cover)) && (
            <div className="mt-3 flex items-center gap-3">
              {(verdict.yes || verdict.wish) && book.cover && <Cover book={book} className="w-16 shrink-0" />}
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <p className="m-0 font-semibold">{book.title}</p>
                <p className="m-0 text-white/90">{(book.authors || []).join(', ')}</p>
              </div>
            </div>
          )}
          {!verdict.yes && book.isbn && <Button variant="soft" className="mt-3 w-full" disabled={saving} onClick={() => void add()}>{verdict.wish ? 'L’ho comprato' : verdict.other ? 'Aggiungi comunque' : 'Aggiungi alla libreria'}</Button>}
          {verdict.other && <Button variant="soft" className="mt-2 w-full" onClick={() => nav(`/libro/${verdict.other!.isbn}`)}>Apri quello che hai</Button>}
          {!verdict.yes && !verdict.wish && book.isbn && <Button variant="ghost" className="mt-2 w-full" disabled={saving} onClick={() => void wishFor()}><Heart aria-hidden className="size-5" />Metti nei desideri</Button>}
          {verdict.yes && book.isbn && <Button variant="soft" className="mt-3 w-full" onClick={() => nav(`/libro/${book.isbn}`)}>Apri scheda</Button>}
        </article>
      )}

      <form onSubmit={submit} className="flex gap-2">
        <label className="relative flex-1">
          <span className="sr-only">ISBN, titolo o autore</span>
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-muted" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" placeholder="ISBN, titolo o autore" className="pl-10" />
        </label>
        <Button type="submit" className="h-12">Controlla</Button>
      </form>
      {results.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {results.map((b) => (
            <li key={b.isbn}><Button variant="ghost" className="w-full justify-start py-2 text-left" onClick={() => show(true, b)}>{[b.title || 'Senza titolo', (b.authors || []).join(', ')].filter(Boolean).join(' — ')}</Button></li>
          ))}
        </ul>
      )}
      <Link to="/scansiona/manuale" state={{ query }} className="flex min-h-11 items-center justify-center text-title underline underline-offset-4">Non lo trovo: aggiungilo a mano</Link>
    </section>
  );
}
