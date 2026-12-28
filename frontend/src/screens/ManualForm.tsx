import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api, putCover, toJpeg } from '../lib/api';
import { looksLikeIsbn } from '../lib/isbn';
import { languageLabel } from '../lib/books';
import type { CoverRead } from '../lib/coverRead';
import type { Book } from '../lib/types';
import { useBooks } from '../state/books';
import { useAuth } from '../state/auth';
import { useLock } from '../hooks/useLock';
import { fillFromRead, READ_LABELS } from '../lib/coverRead';
import { ReadPhotoButton } from '../components/ReadPhotoButton';
import { CoverPicker } from '../components/CoverPicker';
import { Confirm } from '../components/Confirm';
import { SubPage } from '../components/SubPage';
import { OnlineSearch, fillEmpty } from '../components/OnlineSearch';
import { Button, Field, Input, Textarea } from '../components/ui';

const FIELDS: [string, string, boolean?][] = [['publisher', 'Publisher'], ['year', 'Year', true], ['edition', 'Edition'], ['language', 'Language'], ['pages', 'Pages', true]];

export function ManualForm() {
  const nav = useNavigate();
  const { state } = useLocation() as { state: { query?: string } | null };
  const { upsert } = useBooks();
  const { coverRead } = useAuth();
  const [fromPhoto, setFromPhoto] = useState<string[]>([]);
  const t = (state?.query || '').trim();
  const [f, setF] = useState<Record<string, string>>({ title: looksLikeIsbn(t) ? '' : t, isbn: looksLikeIsbn(t) ? t : '', authors: '', publisher: '', year: '', edition: '', language: '', pages: '', notes: '' });
  const [file, setFile] = useState<Blob | null>(null);
  const [fileName, setFileName] = useState('');
  const [err, setErr] = useState('');
  const [titleErr, setTitleErr] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useLock();
  // The lookup takes seconds: whoever left the form meanwhile must not be pulled to the book.
  const shown = useRef(true);
  useEffect(() => { shown.current = true; return () => { shown.current = false; }; }, []);
  const [dup, setDup] = useState('');
  const [cat, setCat] = useState<string[]>([]);
  const lab = (k: string, label: string) => (cat.includes(k) ? `${label} · from catalogue` : label) + (fromPhoto.includes(k) ? ' (from photo)' : '');
  const set = (k: string) => (e: { target: { value: string } }) => { setF({ ...f, [k]: e.target.value }); setCat((c) => c.filter((x) => x !== k)); setFromPhoto((p) => p.filter((x) => x !== k)); };

  function applyRead(r: CoverRead): string {
    const { form, filled } = fillFromRead(f, r);
    setF(form);
    setFromPhoto([...new Set([...fromPhoto, ...filled])]);
    return filled.length ? `Filled from the photo: ${filled.map((k) => READ_LABELS[k].toLowerCase()).join(', ')}. Check and press «Save».` : 'Nothing to fill: the fields are already full or the photo says nothing more.';
  }

  const send = (force: boolean) => lock('save', () => save(force));

  async function save(force: boolean) {
    setBusy(true);
    setErr('');
    const body = { manual: true, ...f, authors: f.authors.split(',').map((x) => x.trim()).filter(Boolean), ...(force ? { force: true } : {}) };
    try {
      const r = await api<{ book: Book; status: string }>('POST', '/api/books', body);
      let book = r.book;
      let note = r.status === 'saved' ? 'Saved' : 'Already in library';
      if (file && r.status === 'saved') {
        try { book = (await putCover<{ book: Book }>(book.isbn, await toJpeg(file))).book; } catch (e) { note = `Saved, but not the cover: ${(e as Error).message}`; }
      }
      upsert(book);
      if (shown.current) nav(`/libro/${book.isbn}`, { replace: true, state: { note } });
    } catch (e) {
      if ((e as { status?: number }).status === 409) setDup((e as Error).message); else setErr((e as Error).message);
      setBusy(false);
    }
  }

  function submit(ev: FormEvent) {
    ev.preventDefault();
    if (!f.title.trim()) { setTitleErr('The title is required'); return; }
    setTitleErr('');
    void send(false);
  }

  return (
    <SubPage title="Add by hand" fallback="/scansiona">
      <form onSubmit={submit} noValidate>
        <Field label={lab('title', 'Title (required)')} error={titleErr}><Input value={f.title} onChange={set('title')} maxLength={300} /></Field>
        <Field label={lab('authors', 'Authors (comma separated)')}><Input value={f.authors} onChange={set('authors')} /></Field>
        <OnlineSearch className="my-2 w-full" title={f.title} author={f.authors} onPick={(c) => { const r = fillEmpty(f, { ...c, language: languageLabel(c.language) }, ['isbn', 'authors', 'publisher', 'year', 'pages', 'language']); setF(r.form); setCat((x) => [...new Set([...x, ...r.filled])]); }} />
        {FIELDS.map(([k, label, num]) => <Field key={k} label={lab(k, label)}><Input value={f[k]} onChange={set(k)} inputMode={num ? 'numeric' : undefined} /></Field>)}
        <Field label={lab('isbn', 'ISBN (if any)')}><Input value={f.isbn} onChange={set('isbn')} inputMode="numeric" autoComplete="off" /></Field>
        <Field label="Notes"><Textarea rows={3} maxLength={1000} value={f.notes} onChange={set('notes')} /></Field>
        {file && <p className="mb-0 mt-3 text-center text-sm text-muted">Cover: {fileName}</p>}
        <CoverPicker className="my-3" onPick={(f, n) => { setFile(f); setFileName(n || ''); }} />
        {coverRead && file && <div className="mb-3"><ReadPhotoButton getPhoto={() => toJpeg(file)} onRead={applyRead} disabled={busy} /></div>}
        {err && <p role="alert" className="text-danger">{err}</p>}
        <div className="mt-4 flex flex-col gap-2">
          <Button type="submit" disabled={busy} aria-busy={busy}>{!busy ? 'Save' : f.isbn.trim() ? 'Saving and looking it up…' : 'Saving…'}</Button>
          <Button variant="ghost" disabled={busy} onClick={() => nav('/scansiona')}>Cancel</Button>
        </div>
      </form>
      <Confirm open={dup !== ''} onOpenChange={(o) => !o && setDup('')} title="Add it anyway?" action="Add anyway" onConfirm={() => void send(true)}>{dup}</Confirm>
    </SubPage>
  );
}
