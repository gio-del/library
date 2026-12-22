import { ExternalLink, Plus, Share2, Trash2 } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { amazonSearchUrl, wishlistText } from '../lib/books';
import { api, ApiError } from '../lib/api';
import { shareText } from '../lib/share';
import type { Book, WishItem } from '../lib/types';
import { useBooks } from '../state/books';
import { Button, Cover, Field, Input, Msg } from '../components/ui';
import { SubPage } from '../components/SubPage';
import { useToast } from '../components/Toast';

export function Wishlist() {
  const { upsert } = useBooks();
  const { toast } = useToast();
  const [items, setItems] = useState<WishItem[] | null>(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState('');

  useEffect(() => {
    api<WishItem[]>('GET', '/api/wishlist').then(setItems).catch((e: Error) => setErr(e.message));
  }, []);

  // «Condividi → Libreria» (share_target del manifest) apre /desideri?title=…&text=…&url=…
  const [params, setParams] = useSearchParams();
  const [link, setLink] = useState('');
  const [linkErr, setLinkErr] = useState('');
  const [adding, setAdding] = useState(false);
  const addingRef = useRef(false);
  const shared = useRef(false);

  // false solo se è scaduta la sessione: la condivisione resta nell'indirizzo e riparte dopo il login.
  async function addLink(text: string) {
    if (addingRef.current) return true;
    addingRef.current = true;
    setAdding(true);
    setLinkErr('');
    let done = true;
    try {
      // il link è in fondo al testo condiviso: se è troppo lungo si tiene la coda
      const r = await api<{ status: 'saved' | 'exists' }>('POST', '/api/wishlist/amazon', { text: text.slice(-1000) });
      setLink('');
      toast(r.status === 'exists' ? 'È già tra i desideri' : 'Aggiunto ai desideri');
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

  function submit(e: FormEvent) {
    e.preventDefault();
    if (link.trim()) void addLink(link);
    else setLinkErr('Incolla prima il link');
  }

  const drop = (isbn: string) => setItems((cur) => (cur || []).filter((x) => x.isbn !== isbn));

  async function remove(w: WishItem) {
    if (busy) return;
    setBusy(w.isbn);
    try {
      await api('DELETE', `/api/wishlist/${w.isbn}`);
      drop(w.isbn);
      toast('Tolto dai desideri', false, { label: 'Annulla', onClick: () => { void undo(); } });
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
      toast('Desiderio rimesso');
    } catch (e) { toast((e as Error).message, true); }
  }

  async function bought(w: WishItem) {
    if (busy) return;
    setBusy(w.isbn);
    try {
      const r = await api<{ book: Book }>('POST', '/api/books', { isbn: w.isbn });
      upsert(r.book);
      drop(w.isbn);
      toast('Aggiunto alla libreria');
    } catch (e) { toast((e as Error).message, true); }
    setBusy('');
  }

  async function share() {
    if (!items || items.length === 0) return;
    const text = wishlistText(items);
    await shareText('Lista dei desideri', text, toast, 'Non riesco a copiare la lista');
  }

  return (
    <SubPage title="Desideri" fallback="/libreria">
      <form onSubmit={submit} noValidate className="mb-4 rounded-2xl bg-paper px-3 pb-3 pt-px shadow-sm">
        <Field label="Incolla il link di Amazon" error={linkErr}>
          <Input value={link} onChange={(e) => { setLink(e.target.value); setLinkErr(''); }} inputMode="url" enterKeyHint="send" autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder="https://www.amazon.it/dp/…" />
        </Field>
        <Button type="submit" className="w-full" disabled={adding}><Plus aria-hidden className="size-5" />{adding ? 'Cerco il libro…' : 'Aggiungi ai desideri'}</Button>
      </form>
      {!err && items !== null && <Button className="mb-3" disabled={items.length === 0} onClick={() => void share()}><Share2 aria-hidden className="size-5" />Condividi la lista</Button>}
      {err ? <Msg text={err} error /> : items === null ? <Msg text="Carico…" /> : items.length === 0 ? <Msg text="Nessun desiderio: incolla qui sopra un link di Amazon o segna i libri dalla schermata Scansiona." /> : (
        <ul className="m-0 flex list-none flex-col gap-3 p-0">
          {items.map((w) => (
            <li key={w.isbn} className="flex gap-3 rounded-2xl bg-paper p-3 shadow-sm">
              <Cover book={{ cover: w.cover, title: w.title || w.isbn }} className="w-16 shrink-0 self-start" />
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="[overflow-wrap:anywhere]">
                  <p className="m-0 font-semibold">{w.title || 'Senza titolo'}</p>
                  <p className="m-0 text-sm text-muted">{(w.authors || []).join(', ') || w.isbn}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button disabled={!!busy} onClick={() => void bought(w)}>L’ho comprato</Button>
                  <a href={amazonSearchUrl(w)} target="_blank" rel="noopener noreferrer" aria-label={`Cerca ${w.title || w.isbn} su Amazon (si apre in una nuova scheda)`} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-lilac-soft px-4 font-medium text-title"><ExternalLink aria-hidden className="size-5" />Cerca su Amazon</a>
                  <Button variant="ghost" disabled={!!busy} aria-label={`Togli ${w.title || w.isbn} dai desideri`} onClick={() => void remove(w)}><Trash2 aria-hidden className="size-5" />Togli</Button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </SubPage>
  );
}
