import { Check, CheckSquare, Search, SlidersHorizontal, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { api, ApiError } from '../lib/api';
import type { Book } from '../lib/types';
import { authorCounts, bookGenres, languageCounts, languageOf, locationCounts, locationOf, publisherCounts, publisherOf, hasAuthor, isIncomplete, genreLabel, genreValue, bookTitle, genreCounts, matchesQuery, matchRead, norm, ratingOf, seriesCounts, seriesKey, seriesOf, groupStarts, sortBooks, type ReadFilter, type SortOrder } from '../lib/books';
import { cn } from '../lib/cn';
import { useBooks, type BulkAction } from '../state/books';
import { useToast } from '../components/Toast';
import { Confirm } from '../components/Confirm';
import { useLibraryView, type LibraryView } from '../state/libraryView';
import { Badge, Button, Cover, Input, Msg } from '../components/ui';
import { Sheet } from '../components/Sheet';
import { LetterRail, type RailGroup } from '../components/LetterRail';

const STATES: [ReadFilter, string][] = [['all', 'All'], ['toread', 'To read'], ['read', 'Read']];
const ORDERS: [SortOrder, string][] = [['recent', 'Recently added'], ['read', 'Recently read'], ['year', 'Publication year'], ['title', 'Title A→Z'], ['author', 'Author A→Z'], ['rating', 'Rating']];
const DEFAULT_ORDER: SortOrder = 'author';
const ORDER_KEY = 'library.order';

// The chosen order stays on the phone: after a reload it starts from that one, not from the default.
function savedOrder(): SortOrder {
  try {
    const v = localStorage.getItem(ORDER_KEY);
    return ORDERS.some(([o]) => o === v) ? (v as SortOrder) : DEFAULT_ORDER;
  } catch { return DEFAULT_ORDER; }
}
function saveOrder(o: SortOrder) { try { localStorage.setItem(ORDER_KEY, o); } catch { /* storage not available: it lasts for this session */ } }

const MIN_RAIL = 12;
const LONG_PRESS_MS = 500;
const UNDO_MS = 60_000; // as long as the server can restore a deletion

export function Library() {
  const { books, loaded, load, bulk, upsertMany } = useBooks();
  const { toast } = useToast();
  const store = useLibraryView();
  const { key, state: navState } = useLocation();
  // Coming back from a book page (same history entry) resumes where we were.
  const saved = useRef(store.current?.key === key ? store.current : null).current;
  const [state, setState] = useState<ReadFilter>(saved?.state ?? 'all');
  const [genre, setGenre] = useState(saved?.genre ?? '');
  const [series, setSeries] = useState(saved?.series ?? '');
  const [location, setLocation] = useState(saved?.location ?? '');
  const [language, setLanguage] = useState(saved?.language ?? '');
  const [publisher, setPublisher] = useState(saved?.publisher ?? '');
  const [author, setAuthor] = useState(saved?.author ?? '');
  const [incomplete, setIncomplete] = useState(saved?.incomplete ?? false);
  const [minRating, setMinRating] = useState(saved?.minRating ?? 0);
  const [order, setOrder] = useState<SortOrder>(saved?.order ?? savedOrder());
  const [query, setQuery] = useState(saved?.query ?? '');
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState('');
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [genreOpen, setGenreOpen] = useState(false);
  const [newGenre, setNewGenre] = useState('');
  const [locationOpen, setLocationOpen] = useState(false);
  const [newLocation, setNewLocation] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const press = useRef<{ timer: ReturnType<typeof setTimeout>; x: number; y: number } | null>(null);
  const longPressed = useRef(false);
  const first = useRef(true);
  const pendingScroll = useRef<number | null>(saved ? saved.scrollY : null);
  const view = useRef<Omit<LibraryView, 'scrollY'>>({ key, state, genre, series, location, language, publisher, author, incomplete, minRating, order, query });
  view.current = { key, state, genre, series, location, language, publisher, author, incomplete, minRating, order, query };

  // A tap on «Library» at the top navigates here again (new key): resets search, filters and position.
  // From the book page we arrive with the chosen author in the navigation state.
  useEffect(() => {
    if (first.current) { first.current = false; if (saved) return; }
    pendingScroll.current = null;
    if (navState?.series) window.scrollTo({ top: 0 });
    setState('all'); setGenre(''); setSeries(typeof navState?.series === 'string' ? navState.series : ''); setLocation(''); setLanguage(''); setPublisher(''); setAuthor(typeof navState?.author === 'string' ? navState.author : ''); setIncomplete(false); setMinRating(0); setQuery(''); setOrder(savedOrder()); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  // When leaving the Library, filters and scroll position are saved.
  useLayoutEffect(() => () => { store.current = { ...view.current, scrollY: window.scrollY }; }, [store]);

  useEffect(() => { load().catch((e: Error & { status?: number }) => { if (e.status !== 401) setErr(e.message); }); }, [load]);

  const q = norm(query.trim());
  // The state and genre counts take the search into account, so the numbers on the chips are what will be shown.
  const searched = useMemo(() => books.filter((b) => matchesQuery(b, q)), [books, q]);
  const shown = useMemo(() => sortBooks(searched.filter((b) => matchRead(b, state) && (!genre || bookGenres(b).includes(genre)) && (!series || seriesKey(seriesOf(b)) === seriesKey(series)) && (!location || norm(locationOf(b)) === norm(location)) && (!language || norm(languageOf(b)) === norm(language)) && (!publisher || norm(publisherOf(b)) === norm(publisher)) && (!author || hasAuthor(b, author)) && (!incomplete || isIncomplete(b)) && ratingOf(b) >= minRating), order, series !== ''), [searched, state, genre, series, location, language, publisher, author, incomplete, minRating, order]);
  useEffect(() => {
    if (pendingScroll.current === null || !loaded) return;
    window.scrollTo({ top: pendingScroll.current });
    pendingScroll.current = null;
  }, [loaded, shown]);
  // Actions apply only to the chosen books that the filters still show.
  const selected = useMemo(() => shown.filter((b) => picked.has(b.isbn)).map((b) => b.isbn), [shown, picked]);
  const toggle = (isbn: string) => setPicked((cur) => { const n = new Set(cur); if (!n.delete(isbn)) n.add(isbn); return n; });
  const stopSelecting = () => { setSelecting(false); setPicked(new Set()); };
  const startPress = (isbn: string, e: React.PointerEvent) => {
    if (selecting || e.pointerType === 'mouse') return;
    cancelPress();
    press.current = { x: e.clientX, y: e.clientY, timer: setTimeout(() => { longPressed.current = true; press.current = null; setSelecting(true); setPicked(new Set([isbn])); }, LONG_PRESS_MS) };
  };
  const cancelPress = () => { if (press.current) clearTimeout(press.current.timer); press.current = null; };
  const movePress = (e: React.PointerEvent) => { if (press.current && Math.hypot(e.clientX - press.current.x, e.clientY - press.current.y) > 10) cancelPress(); };
  useEffect(() => cancelPress, []);
  const run = async (action: BulkAction, value?: string) => {
    const isbns = selected;
    if (!isbns.length || busy) return;
    setBusy(true);
    try {
      const r = await bulk(isbns, action, value);
      const word = (n: number) => `${n} ${n === 1 ? 'book' : 'books'}`;
      const rest = r.failed + r.unchanged;
      if (action === 'delete' && r.done) {
        toast(`Deleted ${word(r.done)}.`, false, { label: 'Undo', ms: UNDO_MS, onClick: () => { void api<{ books: Book[] }>('POST', '/api/books/restore').then((x) => { upsertMany(x.books); toast(`Restored ${word(x.books.length)}.`); }, (e: Error) => toast(e.message, true)); } });
      } else
      toast(rest ? `Updated ${word(r.done)}, ${rest} not updated.` : `Updated ${word(r.done)}.`, rest > 0);
      stopSelecting();
    } catch (e) {
      if ((e as ApiError).status !== 401) toast(`No book updated: ${isbns.length} not updated. ${(e as Error).message}`, true);
    } finally { setBusy(false); }
  };
  const groups = useMemo(() => groupStarts(shown, order), [shown, order]);
  const jump = (g: RailGroup) => {
    const el = document.getElementById(`libro-${g.isbn}`);
    if (!el) return;
    const bar = document.querySelector('[data-sticky-bar]')?.getBoundingClientRect().bottom ?? 0;
    window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - bar - 8 });
  };
  const genres = genreCounts(searched, state, genre);
  const seriesList = seriesCounts(searched, state, series);
  const locationList = locationCounts(searched, state, location);
  const languageList = languageCounts(searched, state, language);
  const publisherList = publisherCounts(searched, state, publisher);
  const authorList = authorCounts(searched, state, author);
  const incompleteCount = searched.filter((b) => matchRead(b, state) && isIncomplete(b)).length;
  const count = (f: ReadFilter) => searched.filter((b) => matchRead(b, f)).length;
  const active = state !== 'all' || genre !== '' || series !== '' || location !== '' || language !== '' || publisher !== '' || author !== '' || incomplete || minRating > 0 || q !== '' || order !== DEFAULT_ORDER;

  let status = '';
  if (err) status = err;
  else if (loaded && !books.length) status = 'The library is empty. Scan a book to get started.';
  else if (loaded && !shown.length) status = 'No book matches the filters.';

  return (
    <section>
      <div data-sticky-bar className="sticky top-[calc(3.75rem+3px+env(safe-area-inset-top))] z-10 -mx-4 bg-cream px-4 pb-2 pt-1">
        <div className="flex gap-2">
          <div className="relative flex-1">
            <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 size-5 -translate-y-1/2 text-muted" />
            <Input type="search" aria-label="Search the library" placeholder="Search books" value={query} onChange={(e) => setQuery(e.target.value)} className="pl-10 pr-11 [&::-webkit-search-cancel-button]:hidden" />
            {query && <button type="button" aria-label="Clear the search" onClick={() => setQuery('')} className="absolute right-0 top-0 flex size-12 items-center justify-center text-muted"><X aria-hidden className="size-5" /></button>}
          </div>
          <button type="button" aria-label="Select" aria-pressed={selecting} onClick={() => (selecting ? stopSelecting() : setSelecting(true))} className={cn('flex size-12 shrink-0 items-center justify-center rounded-xl', selecting ? 'bg-gold text-title' : 'bg-plum-2 text-white')}>
            <CheckSquare aria-hidden />
          </button>
          <button type="button" aria-label="Filters" onClick={() => setOpen(true)} className="relative flex size-12 shrink-0 items-center justify-center rounded-xl bg-plum-2 text-white">
            <SlidersHorizontal aria-hidden />
            {(genre || series || location || language || publisher || author || incomplete || minRating > 0) && <span aria-hidden data-testid="filter-dot" className="absolute right-2 top-2 size-2.5 rounded-full bg-gold ring-2 ring-plum-2" />}
          </button>
        </div>
        <div role="group" aria-label="Status" className="mt-2 grid grid-cols-3 gap-1 rounded-xl bg-lilac-soft p-1">
          {STATES.map(([f, label]) => (
            <button key={f} type="button" aria-pressed={state === f} onClick={() => setState(f)} className={cn('min-h-11 min-w-0 rounded-lg px-1 text-center text-sm font-medium leading-tight', state === f ? 'bg-plum text-white' : 'text-title')}>{label} ({count(f)})</button>
          ))}
        </div>
        {(genre || series || location || language || publisher || author || incomplete || minRating > 0 || q) && (
          <div data-testid="active-filters" className="mt-2 flex flex-wrap gap-2">
            {q && <button type="button" onClick={() => setQuery('')} aria-label={`Remove filter Text ${query.trim()}`} className="flex min-h-11 max-w-full items-center gap-1.5 rounded-full bg-gold px-4 text-sm font-medium text-title"><span className="min-w-0 [overflow-wrap:anywhere]">Text {query.trim()}</span><X aria-hidden className="size-4 shrink-0" /></button>}
            {genre && <button type="button" onClick={() => setGenre('')} aria-label={`Remove filter ${genreLabel(genre)}`} className="flex min-h-11 max-w-full items-center gap-1.5 rounded-full bg-gold px-4 text-sm font-medium text-title"><span className="min-w-0 [overflow-wrap:anywhere]">{genreLabel(genre)}</span><X aria-hidden className="size-4 shrink-0" /></button>}
            {series && <button type="button" onClick={() => setSeries('')} aria-label={`Remove filter Series ${series}`} className="flex min-h-11 max-w-full items-center gap-1.5 rounded-full bg-gold px-4 text-sm font-medium text-title"><span className="min-w-0 [overflow-wrap:anywhere]">Series {series}</span><X aria-hidden className="size-4 shrink-0" /></button>}
            {location && <button type="button" onClick={() => setLocation('')} aria-label={`Remove filter Location ${location}`} className="flex min-h-11 max-w-full items-center gap-1.5 rounded-full bg-gold px-4 text-sm font-medium text-title"><span className="min-w-0 [overflow-wrap:anywhere]">Location {location}</span><X aria-hidden className="size-4 shrink-0" /></button>}
            {language && <button type="button" onClick={() => setLanguage('')} aria-label={`Remove filter Language ${language}`} className="flex min-h-11 max-w-full items-center gap-1.5 rounded-full bg-gold px-4 text-sm font-medium text-title"><span className="min-w-0 [overflow-wrap:anywhere]">Language {language}</span><X aria-hidden className="size-4 shrink-0" /></button>}
            {publisher && <button type="button" onClick={() => setPublisher('')} aria-label={`Remove filter Publisher ${publisher}`} className="flex min-h-11 max-w-full items-center gap-1.5 rounded-full bg-gold px-4 text-sm font-medium text-title"><span className="min-w-0 [overflow-wrap:anywhere]">Publisher {publisher}</span><X aria-hidden className="size-4 shrink-0" /></button>}
            {author && <button type="button" onClick={() => setAuthor('')} aria-label={`Remove filter Author ${author}`} className="flex min-h-11 max-w-full items-center gap-1.5 rounded-full bg-gold px-4 text-sm font-medium text-title"><span className="min-w-0 [overflow-wrap:anywhere]">Author {author}</span><X aria-hidden className="size-4 shrink-0" /></button>}
            {incomplete && <button type="button" onClick={() => setIncomplete(false)} aria-label="Remove filter Incomplete" className="flex min-h-11 max-w-full items-center gap-1.5 rounded-full bg-gold px-4 text-sm font-medium text-title"><span className="min-w-0">Incomplete</span><X aria-hidden className="size-4 shrink-0" /></button>}
            {minRating > 0 && <button type="button" onClick={() => setMinRating(0)} aria-label={`Remove filter Minimum rating ${minRating}`} className="flex min-h-11 max-w-full items-center gap-1.5 rounded-full bg-gold px-4 text-sm font-medium text-title"><span className="min-w-0">Minimum rating {minRating}</span><X aria-hidden className="size-4 shrink-0" /></button>}
          </div>
        )}
      </div>

      {status && <Msg text={status} error={!!err} />}
      <p aria-live="polite" className="sr-only">{loaded && shown.length ? `${shown.length} ${shown.length === 1 ? 'book' : 'books'}` : ''}</p>
      <ul className={cn('m-0 grid list-none grid-cols-2 gap-3 p-0 pt-2 sm:grid-cols-3', selecting && 'pb-60')}>
        {shown.map((b) => (
          <li key={b.isbn} id={`libro-${b.isbn}`}>
            {selecting ? (
              <button type="button" aria-pressed={picked.has(b.isbn)} aria-label={`Select ${bookTitle(b)}`} onClick={() => toggle(b.isbn)} className={cn('relative isolate flex h-full w-full min-w-0 flex-col gap-1.5 rounded-xl bg-paper p-2 text-left shadow-sm', picked.has(b.isbn) && 'ring-4 ring-plum')}>
                <span aria-hidden className={cn('absolute right-3.5 top-3.5 z-10 flex size-7 items-center justify-center rounded-full border-2 border-plum shadow', picked.has(b.isbn) ? 'bg-plum text-white' : 'bg-paper')}>{picked.has(b.isbn) && <Check className="size-4" />}</span>
                <Badge read={b.read} className="absolute left-3.5 top-3.5 z-10 shadow" />
                <Cover book={b}>{bookTitle(b)}</Cover>
                <span className="line-clamp-2 text-sm font-semibold leading-snug [overflow-wrap:anywhere]">{bookTitle(b)}</span>
                <span className="line-clamp-1 text-sm text-muted">{b.authors.join(', ')}</span>
              </button>
            ) : (
              <Link to={`/libro/${b.isbn}`} onPointerDown={(e) => startPress(b.isbn, e)} onPointerUp={cancelPress} onPointerCancel={cancelPress} onPointerMove={movePress} onContextMenu={(e) => e.preventDefault()} onClick={(e) => { if (longPressed.current) { longPressed.current = false; e.preventDefault(); } }} className="relative isolate flex h-full select-none flex-col gap-1.5 rounded-xl bg-paper p-2 shadow-sm [-webkit-touch-callout:none]">
                <Badge read={b.read} className="absolute left-3.5 top-3.5 z-10 shadow" />
                <Cover book={b}>{bookTitle(b)}</Cover>
                <span className="line-clamp-2 text-sm font-semibold leading-snug [overflow-wrap:anywhere]">{bookTitle(b)}</span>
                <span className="line-clamp-1 text-sm text-muted">{b.authors.join(', ')}</span>
              </Link>
            )}
          </li>
        ))}
      </ul>

      {selecting && (
        <div role="toolbar" aria-label="Actions on the selected books" className="fixed inset-x-0 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-30 mx-auto max-w-2xl rounded-t-2xl border-t border-lilac/60 bg-paper p-3 shadow-xl">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p aria-live="polite" className="min-w-0 font-semibold text-title">{selected.length} selected</p>
            <div className="flex gap-2">
              <button type="button" onClick={() => setPicked(new Set(shown.map((b) => b.isbn)))} className="min-h-11 rounded-xl bg-lilac-soft px-3 text-sm font-medium text-title">Select all shown</button>
              <button type="button" aria-label="End selection" onClick={stopSelecting} className="flex size-11 items-center justify-center rounded-xl bg-lilac-soft text-title"><X aria-hidden /></button>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Button disabled={!selected.length || busy} onClick={() => void run('read')}>Mark as read</Button>
            <Button disabled={!selected.length || busy} onClick={() => void run('unread')}>Mark as unread</Button>
            <Button variant="ghost" disabled={!selected.length || busy} onClick={() => setGenreOpen(true)}>Add genre</Button>
            <Button variant="ghost" disabled={!selected.length || busy} onClick={() => setLocationOpen(true)}>Set location</Button>
            <Button variant="danger" className="col-span-2" disabled={!selected.length || busy} onClick={() => setConfirmDelete(true)}>Delete</Button>
          </div>
        </div>
      )}
      <Confirm open={confirmDelete} onOpenChange={setConfirmDelete} title="Delete the books?" action="Delete" danger onConfirm={() => void run('delete')}>
        {selected.length === 1 ? '1 book will be deleted from the library.' : `${selected.length} books will be deleted from the library.`} You can undo this for 60 seconds.
      </Confirm>
      <Sheet open={genreOpen} onOpenChange={setGenreOpen} title="Add genre">
        <div role="group" aria-label="Genre to add" className="flex flex-col gap-2">
          {genreCounts(books, 'all', '').map(([g]) => (
            <button key={g} type="button" onClick={() => { setGenreOpen(false); void run('addGenre', g); }} className="flex min-h-12 items-center rounded-xl bg-lilac-soft px-4 text-left font-medium text-title [overflow-wrap:anywhere]">{genreLabel(g)}</button>
          ))}
        </div>
        <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); const g = genreValue(newGenre.trim()); if (!g) return; setNewGenre(''); setGenreOpen(false); void run('addGenre', g); }}>
          <Input aria-label="New genre" placeholder="New genre" maxLength={40} value={newGenre} onChange={(e) => setNewGenre(e.target.value)} />
          <Button type="submit" disabled={!newGenre.trim()}>Add</Button>
        </form>
      </Sheet>
      <Sheet open={locationOpen} onOpenChange={setLocationOpen} title="Set location">
        <div role="group" aria-label="Location to set" className="flex flex-col gap-2">
          {locationCounts(books, 'all', '').map(([l]) => (
            <button key={l} type="button" onClick={() => { setLocationOpen(false); void run('setLocation', l); }} className="flex min-h-12 items-center rounded-xl bg-lilac-soft px-4 text-left font-medium text-title [overflow-wrap:anywhere]">{l}</button>
          ))}
        </div>
        <form className="mt-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); const l = newLocation.trim(); if (!l) return; setNewLocation(''); setLocationOpen(false); void run('setLocation', l); }}>
          <Input aria-label="New location" placeholder="New location" maxLength={80} value={newLocation} onChange={(e) => setNewLocation(e.target.value)} />
          <Button type="submit" disabled={!newLocation.trim()}>Set</Button>
        </form>
        <Button variant="ghost" className="mt-2 w-full" onClick={() => { setLocationOpen(false); void run('setLocation', ''); }}>Remove location</Button>
      </Sheet>
      {groups.length > 1 && shown.length >= MIN_RAIL && <LetterRail groups={groups} letters={order !== 'recent'} onJump={jump} />}
      <Sheet open={open} onOpenChange={setOpen} title="Filters">
        <p className="mb-2 text-sm font-medium text-muted">Sort by</p>
        <div role="group" aria-label="Sort by" className="mb-4 flex flex-col gap-2">
          {ORDERS.map(([o, label]) => (
            <button key={o} type="button" aria-pressed={order === o} onClick={() => { setOrder(o); saveOrder(o); }} className={cn('flex min-h-12 items-center rounded-xl px-4 text-left font-medium', order === o ? 'bg-plum text-white' : 'bg-lilac-soft text-title')}>{label}</button>
          ))}
        </div>
        <p className="mb-2 text-sm font-medium text-muted">Minimum rating</p>
        <div role="group" aria-label="Minimum rating" className="mb-4 grid grid-cols-3 gap-2">
          {[0, 1, 2, 3, 4, 5].map((n) => (
            <button key={n} type="button" aria-pressed={minRating === n} onClick={() => setMinRating(n)} className={cn('min-h-12 rounded-xl px-2 text-center font-medium', minRating === n ? 'bg-plum text-white' : 'bg-lilac-soft text-title')}>{n ? `${n} ${n === 1 ? 'star' : 'stars'}` : 'All'}</button>
          ))}
        </div>
        <p className="mb-2 text-sm font-medium text-muted">Missing data</p>
        <div role="group" aria-label="Missing data" className="mb-4 flex flex-col gap-2">
          <GenreRow label="Incomplete" count={incompleteCount} on={incomplete} onPick={() => { setIncomplete(!incomplete); setOpen(false); }} />
        </div>
        <p className="mb-2 text-sm font-medium text-muted">Genre</p>
        <div role="group" aria-label="Genre" className="flex flex-col gap-2">
          <GenreRow label="All genres" count={count(state)} on={genre === ''} onPick={() => { setGenre(''); setOpen(false); }} />
          {genres.map(([g, c]) => <GenreRow key={g} label={genreLabel(g)} count={c} on={genre === g} onPick={() => { setGenre(g); setOpen(false); }} />)}
        </div>
        {seriesList.length > 0 && (
          <>
            <p className="mb-2 mt-4 text-sm font-medium text-muted">Series</p>
            <div role="group" aria-label="Series" className="flex flex-col gap-2">
              <GenreRow label="All series" count={count(state)} on={series === ''} onPick={() => { setSeries(''); setOpen(false); }} />
              {seriesList.map(([s, c]) => <GenreRow key={s} label={s} count={c} on={series === s} onPick={() => { setSeries(s); setOpen(false); }} />)}
            </div>
          </>
        )}
        {(locationList.length > 0 || location !== '') && (
          <>
            <p className="mb-2 mt-4 text-sm font-medium text-muted">Location</p>
            <div role="group" aria-label="Location" className="flex flex-col gap-2">
              <GenreRow label="All locations" count={count(state)} on={location === ''} onPick={() => { setLocation(''); setOpen(false); }} />
              {locationList.map(([s, c]) => <GenreRow key={s} label={s} count={c} on={norm(location) === norm(s)} onPick={() => { setLocation(s); setOpen(false); }} />)}
            </div>
          </>
        )}
        {(languageList.length >= 2 || language !== '') && (
          <>
            <p className="mb-2 mt-4 text-sm font-medium text-muted">Language</p>
            <div role="group" aria-label="Language" className="flex flex-col gap-2">
              <GenreRow label="All languages" count={count(state)} on={language === ''} onPick={() => { setLanguage(''); setOpen(false); }} />
              {languageList.map(([s, c]) => <GenreRow key={s} label={s} count={c} on={norm(language) === norm(s)} onPick={() => { setLanguage(s); setOpen(false); }} />)}
            </div>
          </>
        )}
        {(publisherList.length >= 2 || publisher !== '') && (
          <>
            <p className="mb-2 mt-4 text-sm font-medium text-muted">Publisher</p>
            <div role="group" aria-label="Publisher" className="flex flex-col gap-2">
              <GenreRow label="All publishers" count={count(state)} on={publisher === ''} onPick={() => { setPublisher(''); setOpen(false); }} />
              {publisherList.map(([s, c]) => <GenreRow key={s} label={s} count={c} on={norm(publisher) === norm(s)} onPick={() => { setPublisher(s); setOpen(false); }} />)}
            </div>
          </>
        )}
        {authorList.length > 0 && (
          <>
            <p className="mb-2 mt-4 text-sm font-medium text-muted">Author</p>
            <div role="group" aria-label="Author" className="flex flex-col gap-2">
              <GenreRow label="All authors" count={count(state)} on={author === ''} onPick={() => { setAuthor(''); setOpen(false); }} />
              {authorList.map(([a, c]) => <GenreRow key={a} label={a} count={c} on={norm(author) === norm(a)} onPick={() => { setAuthor(a); setOpen(false); }} />)}
            </div>
          </>
        )}
        <button type="button" disabled={!active} onClick={() => { setState('all'); setGenre(''); setSeries(''); setLocation(''); setLanguage(''); setPublisher(''); setAuthor(''); setIncomplete(false); setMinRating(0); setQuery(''); setOrder(DEFAULT_ORDER); saveOrder(DEFAULT_ORDER); setOpen(false); }} className="mt-4 min-h-11 w-full rounded-xl bg-lilac-soft font-medium text-title disabled:opacity-50">Reset all</button>
      </Sheet>
    </section>
  );
}

function GenreRow({ label, count, on, onPick }: { label: string; count: number; on: boolean; onPick(): void }) {
  return (
    <button type="button" aria-pressed={on} onClick={onPick} className={cn('flex min-h-12 items-center justify-between rounded-xl px-4 text-left', on ? 'bg-plum text-white' : 'bg-lilac-soft text-title')}>
      <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{label}</span><span className={cn('ml-3 shrink-0 text-sm', on ? 'text-white/80' : 'text-muted')}>{count}</span>
    </button>
  );
}
