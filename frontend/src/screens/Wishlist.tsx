import { ExternalLink, Plus, Search, Share2, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { amazonSearchUrl, sameTitleBy, wishlistText } from '../lib/books';
import { api, ApiError } from '../lib/api';
import { shareText } from '../lib/share';
import type { Book, Candidate, WishItem } from '../lib/types';
import { useBooks } from '../state/books';
import { updatePhoneList } from '../state/phoneList';
import { Button, Cover, Field, Input, Msg } from '../components/ui';
import { SubPage } from '../components/SubPage';
import { SearchResults, useSearch } from '../components/SearchResults';
import { useToast } from '../components/Toast';

export function Wishlist() {
  const { books, loaded, load, upsert } = useBooks();
  const { toast } = useToast();
  const [items, setItems] = useState<WishItem[] | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');
  // the library is needed to mark the books of an author that are already owned
  const [noBooks, setNoBooks] = useState(false);
  useEffect(() => { if (!loaded) load().catch(() => setNoBooks(true)); }, [loaded, load]);

  useEffect(() => {
    api<WishItem[]>('GET', '/api/wishlist').then(setItems).catch((e: Error) => setErr(e.message));
  }, []);

  useEffect(() => { if (items) updatePhoneList({ wishes: items }); }, [items]);

  // «Share → Library» (share_target in the manifest) opens /desideri?title=…&text=…&url=…
  const [params, setParams] = useSearchParams();
  const [link, setLink] = useState('');
  const [linkErr, setLinkErr] = useState('');
  const [adding, setAdding] = useState(false);
  const addingRef = useRef(false);
  const shared = useRef(false);

  // false only if the session expired: the share stays in the address and resumes after login.
  async function addLink(text: string) {
    if (addingRef.current) return true;
    addingRef.current = true;
    setAdding(true);
    setLinkErr('');
    let done = true;
    try {
      // the link is at the end of the shared text: if too long, keep the tail
      const r = await api<{ status: 'saved' | 'exists' }>('POST', '/api/wishlist/amazon', { text: text.slice(-1000) });
      setLink('');
      toast(r.status === 'exists' ? 'Already on your wishlist' : 'Added to your wishlist');
      setItems(await api<WishItem[]>('GET', '/api/wishlist'));
    } catch (e) {
      done = !(e instanceof ApiError && e.status === 401);
      setLinkErr((e as Error).message);
    }
    addingRef.current = false;
    setAdding(false);
    return done;
  }

  useEffect(() => {
    const text = ['title', 'text', 'url'].map((k) => params.get(k)).filter(Boolean).join(' ');
    if (!text || shared.current) return;
    shared.current = true;
    setLink(text);
    void addLink(text).then((done) => { if (done) setParams({}, { replace: true, state: { shared: true } }); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const search = useSearch();
  // «Find for the wishlist» on a book page passes the search in the router state, not in the address (that is the share).
  const loc = useLocation();
  const nav = useNavigate();
  const [find] = useState(() => (loc.state as { find?: { title: string; author: string } } | null)?.find);
  const found = useRef(false);
  const [searching, setSearching] = useState(!!find);
  const [title, setTitle] = useState(find?.title ?? '');
  const [author, setAuthor] = useState(find?.author ?? '');
  const [titleErr, setTitleErr] = useState('');

  useEffect(() => {
    if (!find || found.current) return;
    found.current = true;
    void search.run(find.title, find.author);
    // consumed: coming back to this page or reloading it does not search again
    nav(loc.pathname, { replace: true, state: null });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function submitSearch(e: FormEvent) {
    e.preventDefault();
    if (title.trim() || author.trim()) { setAdded([]); void search.run(title, author); }
    else setTitleErr('Write a title or an author');
  }

  // An author without a title: the list of their books, where several can be added one after the other.
  const byAuthor = !search.query.title && !!search.query.author;
  const [pendingIsbns, setPendingIsbns] = useState<string[]>([]);
  const pending = useRef(new Set<string>());
  const [added, setAdded] = useState<Candidate[]>([]);

  // Why a result of the author search cannot be added; the searched author counts even if the catalog omits it.
  function known(c: Candidate): string {
    const it = { ...c, authors: [...c.authors, search.query.author] };
    if (books.some((b) => sameTitleBy(it, b))) return 'In your library';
    if ([...(items || []), ...added].some((w) => sameTitleBy(it, w))) return 'On your wishlist';
    if (pendingIsbns.includes(c.isbn) && c.isbn) return 'Adding the book…';
    if ((!loaded && !noBooks) || (items === null && !err)) return 'Checking your library…';
    return '';
  }

  function blocked(c: Candidate): string {
    return (byAuthor && known(c)) || (c.isbn ? '' : 'Cannot be added: this result has no ISBN.');
  }

  async function addByAuthor(c: Candidate) {
    if (pending.current.has(c.isbn)) return;
    pending.current.add(c.isbn);
    setPendingIsbns([...pending.current]);
    try {
      const r = await api<{ status: 'saved' | 'exists'; item: WishItem }>('POST', '/api/wishlist', { isbn: c.isbn, title: c.title, authors: c.authors });
      setItems((cur) => [...(cur || []).filter((x) => x.isbn !== r.item.isbn), r.item]);
      setAdded((cur) => [...cur, c]);
      toast(r.status === 'exists' ? 'Already on your wishlist' : 'Added to your wishlist');
    } catch (e) { toast((e as Error).message, true); }
    pending.current.delete(c.isbn);
    setPendingIsbns([...pending.current]);
  }

  async function addResult(c: Candidate) {
    if (addingRef.current) return;
    addingRef.current = true;
    setAdding(true);
    try {
      const r = await api<{ status: 'saved' | 'exists' }>('POST', '/api/wishlist', { isbn: c.isbn, title: c.title, authors: c.authors });
      toast(r.status === 'exists' ? 'Already on your wishlist' : 'Added to your wishlist');
      setSearching(false);
      setTitle('');
      setAuthor('');
      setItems(await api<WishItem[]>('GET', '/api/wishlist'));
    } catch (e) { toast((e as Error).message, true); }
    addingRef.current = false;
    setAdding(false);
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    if (link.trim()) void addLink(link);
    else setLinkErr('Paste the link first');
  }

  const drop = (isbn: string) => setItems((cur) => (cur || []).filter((x) => x.isbn !== isbn));

  async function remove(w: WishItem) {
    if (busy) return;
    setBusy(w.isbn);
    try {
      await api('DELETE', `/api/wishlist/${w.isbn}`);
      drop(w.isbn);
      toast('Removed from your wishlist', false, { label: 'Undo', onClick: () => { void undo(); } });
    } catch (e) { toast((e as Error).message, true); }
    setBusy('');
  }

  async function undo() {
    try {
      const r = await api<{ item: WishItem; index: number }>('POST', '/api/wishlist/restore');
      setItems((cur) => {
        const list = (cur || []).filter((x) => x.isbn !== r.item.isbn);
        list.splice(Math.min(r.index, list.length), 0, r.item);
        return list;
      });
      toast('Wish restored');
    } catch (e) { toast((e as Error).message, true); }
  }

  async function bought(w: WishItem) {
    if (busy) return;
    setBusy(w.isbn);
    try {
      const r = await api<{ book: Book }>('POST', '/api/books', { isbn: w.isbn });
      upsert(r.book);
      drop(w.isbn);
      toast('Added to the library');
    } catch (e) { toast((e as Error).message, true); }
    setBusy('');
  }

  async function share() {
    if (!items || items.length === 0) return;
    const text = wishlistText(items);
    await shareText('Wishlist', text, toast, 'Cannot copy the list');
  }

  return (
    <SubPage title="Wishlist" fallback="/libreria">
      <form onSubmit={submit} noValidate className="mb-4 rounded-2xl bg-paper px-3 pb-3 pt-px shadow-sm">
        <Field label="Paste the Amazon link" error={linkErr}>
          <Input value={link} onChange={(e) => { setLink(e.target.value); setLinkErr(''); }} inputMode="url" enterKeyHint="send" autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="https://www.amazon.it/dp/…" />
        </Field>
        <Button type="submit" className="w-full" disabled={adding}><Plus aria-hidden className="size-5" />{adding ? 'Looking for the book…' : 'Add to wishlist'}</Button>
      </form>
      <Button variant="ghost" className="mb-3 w-full" aria-expanded={searching} onClick={() => setSearching((s) => !s)}><Search aria-hidden className="size-5" />Search for a book</Button>
      {searching && (
        <form onSubmit={submitSearch} noValidate className="mb-4 rounded-2xl bg-paper px-3 pb-3 pt-px shadow-sm">
          <Field label="Title" error={titleErr}>
            <Input autoFocus={!find} value={title} onChange={(e) => { setTitle(e.target.value); setTitleErr(''); }} enterKeyHint="search" autoComplete="off" />
          </Field>
          <Field label="Author">
            <Input value={author} onChange={(e) => { setAuthor(e.target.value); setTitleErr(''); }} enterKeyHint="search" autoComplete="off" />
          </Field>
          <Button type="submit" className="w-full" disabled={adding || search.busy}>{adding ? 'Adding the book…' : 'Search'}</Button>
        </form>
      )}
      <SearchResults search={search} title={byAuthor ? `Books by ${search.query.author}` : undefined} keepOpen={byAuthor} emptyText={byAuthor ? 'No books found for this author.' : 'No results. Check the title, or search without the author.'} action="Add to wishlist" blocked={blocked} onPick={(c) => void (byAuthor ? addByAuthor(c) : addResult(c))} />
      {!err && items !== null && <Button className="mb-3" disabled={items.length === 0} onClick={() => void share()}><Share2 aria-hidden className="size-5" />Share the list</Button>}
      {err ? <Msg text={err} error /> : items === null ? <Msg text="Loading…" /> : items.length === 0 ? <Msg text="Your wishlist is empty: paste an Amazon link above, search for a book or add books from the Scan screen." /> : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {items.map((w) => (
            <li key={w.isbn} className="flex gap-3 rounded-2xl bg-paper p-3 shadow-sm">
              <Cover book={{ cover: w.cover, title: w.title || w.isbn }} className="w-16 shrink-0 self-start" />
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="[overflow-wrap:anywhere]">
                  <p className="m-0 font-semibold">{w.title || 'Untitled'}</p>
                  <p className="m-0 text-sm text-muted">{(w.authors || []).join(', ') || w.isbn}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button disabled={!!busy} onClick={() => void bought(w)}>I bought it</Button>
                  <a href={amazonSearchUrl(w)} target="_blank" rel="noopener noreferrer" aria-label={`Search for ${w.title || w.isbn} on Amazon (opens in a new tab)`} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-lilac-soft px-4 font-medium text-title"><ExternalLink aria-hidden className="size-5" />Search on Amazon</a>
                  <Button variant="ghost" disabled={!!busy} aria-label={`Remove ${w.title || w.isbn} from your wishlist`} onClick={() => void remove(w)}><Trash2 aria-hidden className="size-5" />Remove</Button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </SubPage>
  );
}
