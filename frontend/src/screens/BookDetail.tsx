import { Pencil, ScanBarcode, Search, Share2, Trash2 } from 'lucide-react';
import { startTransition, useEffect, useState, type FormEvent } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { api, putCover, toJpeg } from '../lib/api';
import { GENRES, authorsOf, genreLabel, languageLabel, MAX_GENRES, UNCLASSIFIED, bookGenres, bookShareText, bookTitle, hasIsbn, needsRetry, ratingOf, seriesNoOf, seriesSummary, missingInSeries, todayIso } from '../lib/books';
import { shareText } from '../lib/share';
import { isbn10Of } from '../lib/isbn';
import type { Book, Candidate } from '../lib/types';
import { useBooks } from '../state/books';
import { useInventory } from '../state/inventory';
import { LinkBarcodeSheet } from '../components/LinkBarcodeSheet';
import { useLock } from '../hooks/useLock';
import { useAuth } from '../state/auth';
import { fillFromRead, READ_LABELS, type CoverRead } from '../lib/coverRead';
import { ReadPhotoButton } from '../components/ReadPhotoButton';
import { CoverPicker } from '../components/CoverPicker';
import { Stars } from '../components/Stars';
import { CoverViewer } from '../components/CoverViewer';
import { Confirm } from '../components/Confirm';
import { Sheet } from '../components/Sheet';
import { MissingVolumes } from '../components/MissingVolumes';
import { SubPage } from '../components/SubPage';
import { useToast } from '../components/Toast';
import { retryLookup } from '../hooks/useCompleteMissing';
import { OnlineSearch, fillEmpty } from '../components/OnlineSearch';
import { Badge, Button, Field, Input, Msg, Textarea } from '../components/ui';

const SOURCES: Record<string, string> = { openlibrary: 'Open Library', sbn: 'SBN', googlebooks: 'Google Books', amazon: 'Amazon' };
const EDIT = ['title', 'edition', 'publisher', 'year', 'series', 'pages', 'language', 'location', 'notes'] as const;
const LABELS: Record<(typeof EDIT)[number], string> = { title: 'Title', edition: 'Edition', publisher: 'Publisher', year: 'Year', series: 'Series', pages: 'Pages', language: 'Language', location: 'Location', notes: 'Notes' };
const lab = (cat: string[], k: string, label: string) => (cat.includes(k) ? `${label} · from catalogue` : label);
const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

function rows(b: Book): [string, string][] {
  const added = b.added && !Number.isNaN(Date.parse(b.added)) ? new Date(b.added).toLocaleDateString('en-GB') : '';
  const all: [string, unknown][] = [
    ['Authors', (b.authors || []).join(', ')], ['Edition', b.edition], ['Publisher', b.publisher], ['Year', b.year],
    ['Genres', bookGenres(b).map(genreLabel).join(', ')], ['Series', b.series], ['Number in series', seriesNoOf(b) || ''], ['Pages', b.pages], ['Language', languageLabel(b.language || '')], ['Location', b.location],
    ['Notes', b.notes], ['ISBN-13', hasIsbn(b) ? b.isbn : ''], ['ISBN-10', isbn10Of(b.isbn)],
    ['Data source', b.source && (SOURCES[b.source] || b.source)], ['Added on', added],
  ];
  return all.filter(([, v]) => v).map(([k, v]) => [k, String(v)]);
}

const SOURCE_NAMES: Record<string, string> = { openlibrary: 'Open Library', sbn: 'the SBN catalogue', googlebooks: 'Google Books' };

// Tells «the source does not have the ISBN» apart from «the source did not answer» (error or timeout).
function failedText(sources?: Record<string, string>): string {
  const all = Object.keys(sources || {});
  const down = all.filter((k) => sources![k] === 'error');
  const next = 'Use Edit to enter title and author, or search for them online by title.';
  if (!down.length) return `No source has this ISBN. ${next}`;
  if (down.length === all.length) return `No source answered: try again later. ${next}`;
  const who = down.map((k) => SOURCE_NAMES[k] || k).join(' and ');
  return `${who.charAt(0).toUpperCase()}${who.slice(1)} did not answer: try again later. The other sources do not have this ISBN. ${next}`;
}

export function BookDetail() {
  const { isbn = '' } = useParams();
  const nav = useNavigate();
  const loc = useLocation() as { state: { note?: string } | null };
  const { toast } = useToast();
  const { books, loaded, load, upsert, replace, upsertMany, remove } = useBooks();
  const [, setInventory] = useInventory();
  const [linking, setLinking] = useState(false);
  const book = books.find((b) => b.isbn === isbn);
  const serie = book ? seriesSummary(books, book) : null;
  const missing = serie ? missingInSeries(books, serie.name) : [];
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [picked, setPicked] = useState<string[]>([]);
  const [formErr, setFormErr] = useState('');
  const [busy, setBusy] = useState(false);
  const [cat, setCat] = useState<string[]>([]);
  const [coverV, setCoverV] = useState(0);
  const [askDelete, setAskDelete] = useState(false);
  const [pickAuthor, setPickAuthor] = useState(false);
  const [searching, setSearching] = useState(false);
  const [lookupMsg, setLookupMsg] = useState<{ text: string; error?: boolean } | null>(null);
  const lock = useLock();
  const { coverRead } = useAuth();
  const [fromPhoto, setFromPhoto] = useState<string[]>([]);

  useEffect(() => { if (!loaded) load().catch(() => {}); }, [loaded, load]);
  useEffect(() => { if (loc.state?.note) toast(loc.state.note); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  if (!book) return <SubPage title="Book" fallback="/libreria"><Msg text={loaded ? 'Book not found' : 'Loading…'} /></SubPage>;

  async function patch(body: unknown, done: string): Promise<boolean | undefined> {
    return lock('patch', async () => {
      setBusy(true);
      try {
        upsert((await api<{ book: Book }>('PATCH', `/api/books/${isbn}`, body)).book);
        if (done) toast(done);
        return true;
      } catch (e) { toast((e as Error).message, true); return false; } finally { setBusy(false); }
    });
  }

  function startEdit() {
    const f: Record<string, string> = { authors: (book!.authors || []).join(', ') };
    setPicked(bookGenres(book!).filter((g) => g !== UNCLASSIFIED));
    for (const k of EDIT) f[k] = String(book![k] ?? '');
    f.language = languageLabel(f.language);
    f.seriesNo = String(seriesNoOf(book!) || '');
    setForm(f);
    setFormErr('');
    setFromPhoto([]);
    setCat([]);
    setEditing(true);
  }

  async function save(ev: FormEvent) {
    ev.preventDefault();
    if (!form.title.trim()) { setFormErr('The title cannot be empty'); return; }
    const body: Record<string, unknown> = { authors: list(form.authors) };
    if (picked.join('|') !== bookGenres(book!).filter((g) => g !== UNCLASSIFIED).join('|')) body.genres = picked;
    for (const k of EDIT) body[k] = form[k];
    // an untouched language keeps its saved value, even if shown translated
    if (form.language === languageLabel(String(book!.language ?? ''))) body.language = String(book!.language ?? '');
    const no = form.seriesNo.trim();
    if (no && !/^\d{1,3}$/.test(no)) { setFormErr('The number in the series is a whole number from 1 to 999'); return; }
    if (no && (Number(no) < 1 || Number(no) > 999)) { setFormErr('The number in the series is a whole number from 1 to 999'); return; }
    body.seriesNo = form.series.trim() && no ? Number(no) : null;
    if (await patch(body, 'Saved')) setEditing(false);
  }

  async function fromCatalog(c: Candidate) {
    const r = fillEmpty(form, { ...c, language: languageLabel(c.language) }, ['authors', 'publisher', 'year', 'pages', 'language']);
    setForm(r.form);
    const filled = [...r.filled];
    if (c.isbn && !picked.length) {
      try {
        const g = (await api<{ genres?: string[] }>('GET', `/api/lookup/${c.isbn}`)).genres;
        const ok = (g || []).filter((x) => x !== UNCLASSIFIED).slice(0, MAX_GENRES);
        if (ok.length) { setPicked(ok); filled.push('genres'); }
      } catch { /* genres stay empty */ }
    }
    setCat((x) => [...new Set([...x, ...filled])]);
  }

  async function changeCover(file: Blob) {
    await lock('cover', async () => {
      toast('Uploading the cover…');
      try {
        upsert((await putCover<{ book: Book }>(isbn, await toJpeg(file))).book);
        setCoverV(Date.now());
        toast('Cover changed');
      } catch (e) { toast((e as Error).message, true); }
    });
  }

  async function again() {
    await lock('again', async () => {
      setSearching(true);
      setLookupMsg(null);
      try {
        const r = await retryLookup(isbn);
        upsert(r.book);
        // the outcome stays on the page until the next search: the toast alone disappeared too soon
        setLookupMsg(r.book.lookup === 'failed'
          ? { text: failedText(r.sources), error: true }
          : { text: r.book.cover ? 'Data found' : 'Data found, but there is no cover yet' });
      } catch (e) { setLookupMsg({ text: (e as Error).message, error: true }); } finally { setSearching(false); }
    });
  }

  // The book moved to its ISBN: same page at the new address, so Back does not reach the old one.
  function linked(next: Book) {
    setInventory((v) => ({ ...v, ticked: v.ticked.map((k) => (k === isbn ? next.isbn : k)) }));
    setLinking(false);
    setLookupMsg(null);
    // together: the page is never drawn with the old address and the book already moved
    startTransition(() => {
      replace(isbn, next);
      nav(`/libro/${next.isbn}`, { replace: true });
    });
    toast('Barcode added');
  }

  async function undo() {
    try { upsertMany((await api<{ books: Book[] }>('POST', '/api/books/restore')).books); toast('Book restored'); } catch (e) { toast((e as Error).message, true); }
  }

  async function del() {
    await lock('delete', async () => {
      try { await api('DELETE', `/api/books/${isbn}`); remove(isbn); nav('/libreria', { replace: true }); toast('Book deleted', false, { label: 'Undo', onClick: () => void undo() }); } catch (e) { toast((e as Error).message, true); }
    });
  }

  function applyRead(r: CoverRead): string {
    const { form: next, filled } = fillFromRead(form, r);
    setForm(next);
    setFromPhoto([...new Set([...fromPhoto, ...filled])]);
    return filled.length ? `Filled from the photo: ${filled.map((k) => READ_LABELS[k].toLowerCase()).join(', ')}. Check and press «Save».` : 'Nothing to fill: the fields are already full or the photo says nothing more.';
  }
  const mark = (k: string) => (fromPhoto.includes(k) ? ' (from photo)' : '');
  const photo = async () => {
    const res = await fetch(`/covers/${book!.cover}`);
    if (!res.ok) throw new Error('Cannot read the cover');
    return res.blob();
  };

  if (editing) {
    return (
      <SubPage title="Edit" fallback="/libreria">
        <form onSubmit={(e) => void save(e)}>
          <Field label={`Title${mark('title')}`} error={formErr}><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></Field>
          <Field label={`${lab(cat, 'authors', 'Authors (comma separated)')}${mark('authors')}`}><Input value={form.authors} onChange={(e) => { setForm({ ...form, authors: e.target.value }); setCat(cat.filter((x) => x !== 'authors')); setFromPhoto(fromPhoto.filter((x) => x !== 'authors')); }} /></Field>
          <OnlineSearch className="my-2 w-full" title={form.title} author={form.authors} onPick={(c) => void fromCatalog(c)} />
          <fieldset className="mt-4 min-w-0 border-0 p-0">
            <legend className="mb-1 text-sm font-medium text-muted">{lab(cat, 'genres', `Genres (up to ${MAX_GENRES})`)}</legend>
            <div className="flex flex-wrap gap-2">
              {[...GENRES, ...picked.filter((g) => !GENRES.includes(g))].map((g) => {
                const on = picked.includes(g);
                return (
                  <label key={g} className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-full px-4 text-sm font-medium ${on ? 'bg-gold text-on-gold' : 'bg-lilac-soft text-title'}`}>
                    <input type="checkbox" className="size-4" checked={on} disabled={!on && picked.length >= MAX_GENRES} onChange={() => setPicked(on ? picked.filter((x) => x !== g) : [...picked, g])} />
                    {genreLabel(g)}
                  </label>
                );
              })}
            </div>
          </fieldset>
          {EDIT.filter((k) => k !== 'title' && k !== 'notes').map((k) => (
            <Field key={k} label={`${lab(cat, k, LABELS[k])}${mark(k)}`}><Input value={form[k]} maxLength={k === 'location' ? 80 : undefined} placeholder={k === 'location' ? 'E.g. Living room, shelf 2' : undefined} inputMode={k === 'year' || k === 'pages' ? 'numeric' : undefined} onChange={(e) => { setForm({ ...form, [k]: e.target.value }); setCat(cat.filter((x) => x !== k)); setFromPhoto(fromPhoto.filter((x) => x !== k)); }} /></Field>
          ))}
          {form.series.trim() && <Field label="Number in series"><Input value={form.seriesNo} maxLength={3} inputMode="numeric" placeholder="E.g. 3" onChange={(e) => setForm({ ...form, seriesNo: e.target.value })} /></Field>}
          <Field label="Notes"><Textarea rows={3} maxLength={1000} value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></Field>
          {coverRead && book.cover && <div className="mt-4"><ReadPhotoButton getPhoto={photo} onRead={applyRead} disabled={busy} /></div>}
          <div className="mt-4 flex flex-col gap-2">
            <Button type="submit" disabled={busy}>Save</Button>
            <Button variant="ghost" onClick={() => setEditing(false)}>Cancel</Button>
          </div>
        </form>
      </SubPage>
    );
  }

  const authors = authorsOf(book);
  const moreBy = (author: string) => nav('/desideri', { state: { find: { title: '', author } } });
  const tool = 'flex min-h-14 flex-1 flex-col items-center justify-center gap-0.5 rounded-xl bg-lilac-soft px-2 text-sm font-medium text-title';
  return (
    <SubPage title={bookTitle(book)} fallback="/libreria">
      <div className="flex flex-col gap-3">
        {book.cover && <CoverViewer src={`/covers/${book.cover}${coverV ? `?v=${coverV}` : ''}`} title={bookTitle(book)} className="mx-auto max-h-96 max-w-full rounded-lg shadow" />}
        <h2 className="m-0 text-xl font-bold text-title [overflow-wrap:anywhere]">{book.title || 'Unknown title'}</h2>
        <span className="self-start"><Badge read={book.read} /></span>
        <Button disabled={busy} onClick={() => void patch(book.read ? { read: false } : { read: true, ...(book.readAt ? {} : { readAt: todayIso() }) }, '')} aria-pressed={!!book.read}>{book.read ? 'Mark as unread' : 'Mark as read'}</Button>
        {book.read && (
          <div className="flex flex-col gap-2 rounded-xl bg-paper p-4 shadow-sm">
            <Stars value={ratingOf(book)} disabled={busy} onChange={(v) => void patch({ rating: v || null }, '')} />
            <label className="text-sm font-medium text-title" htmlFor="read-at">Finished reading on</label>
            <Input id="read-at" type="date" max={todayIso()} disabled={busy} value={book.readAt || ''} onChange={(e) => void patch({ readAt: e.target.value || null }, '')} />
          </div>
        )}
        {needsRetry(book) && <Button variant="ghost" disabled={searching} aria-busy={searching} onClick={() => void again()}>{searching ? 'Searching…' : 'Look up the data again'}</Button>}
        {lookupMsg && <Msg text={lookupMsg.text} error={lookupMsg.error} />}
        {isbn.startsWith('m') && <Button variant="ghost" onClick={() => setLinking(true)}><ScanBarcode aria-hidden className="size-5" />Add its barcode</Button>}
        <CoverPicker onPick={(f) => void changeCover(f)} />
        {authors.length > 0 && <Button variant="ghost" onClick={() => (authors.length > 1 ? setPickAuthor(true) : moreBy(authors[0]))}><Search aria-hidden className="size-5" />More by this author</Button>}
        <Button variant="ghost" onClick={() => void shareText(bookTitle(book), bookShareText(book), toast, 'Cannot copy the text')}><Share2 aria-hidden className="size-5" />Share</Button>
        <div className="flex gap-2">
          <button type="button" className={tool} onClick={startEdit}><Pencil aria-hidden className="size-5" />Edit</button>
          <button type="button" className={`${tool} !bg-ko/10 text-danger`} onClick={() => setAskDelete(true)}><Trash2 aria-hidden className="size-5" />Delete</button>
        </div>
        {serie && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-paper p-4 shadow-sm">
            <div className="min-w-0">
              <p className="m-0 [overflow-wrap:anywhere]">Series: {serie.total} books, {serie.read} read</p>
              {missing.length > 0 && <p className="m-0 mt-1 [overflow-wrap:anywhere]">Missing: {missing.join(', ')}</p>}
            </div>
            <button type="button" onClick={() => nav('/libreria', { state: { series: serie.name } })} className="min-h-11 rounded-full bg-lilac-soft px-4 font-medium text-title">View the series</button>
            {missing.length > 0 && <MissingVolumes series={serie.name} missing={missing} author={authorsOf(book)[0] ?? ''} />}
          </div>
        )}
        <dl className="m-0 rounded-xl bg-paper p-4 shadow-sm">
          {rows(book).map(([k, v]) => (
            <div key={k} className="py-1.5">
              <dt className="text-sm text-muted">{k}</dt>
              {k === 'Authors' ? (
                <dd className="m-0 flex flex-wrap gap-2 pt-1">
                  {authorsOf(book).map((a) => <button key={a} type="button" onClick={() => nav('/libreria', { state: { author: a } })} aria-label={`Show books by ${a}`} className="min-h-11 max-w-full rounded-full bg-lilac-soft px-4 text-left font-medium text-title [overflow-wrap:anywhere]">{a}</button>)}
                </dd>
              ) : <dd className="m-0 [overflow-wrap:anywhere]">{v}</dd>}
            </div>
          ))}
        </dl>
      </div>
      <LinkBarcodeSheet open={linking} onOpenChange={setLinking} bookKey={isbn} books={books} onLinked={linked} onLeave={() => { setLinking(false); setLookupMsg(null); }} />
      <Sheet open={pickAuthor} onOpenChange={setPickAuthor} title="Which author?">
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {authors.map((a) => <li key={a}><Button variant="ghost" className="w-full py-2 [overflow-wrap:anywhere]" onClick={() => moreBy(a)}>{a}</Button></li>)}
        </ul>
      </Sheet>
      <Confirm open={askDelete} onOpenChange={setAskDelete} title="Delete the book?" action="Delete" danger onConfirm={() => void del()}>«{bookTitle(book)}» will be removed from the library.</Confirm>
    </SubPage>
  );
}
