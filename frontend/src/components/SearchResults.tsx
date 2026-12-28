import { Plus } from 'lucide-react';
import { useRef, useState } from 'react';
import { api } from '../lib/api';
import type { Candidate } from '../lib/types';
import { Sheet } from './Sheet';
import { Msg } from './ui';

const SOURCES: Record<string, string> = { openlibrary: 'Open Library', sbn: 'SBN', googlebooks: 'Google Books' };

// State of one title/author search; `run` opens the sheet and ignores repeated taps.
export function useSearch() {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<Candidate[] | null>(null);
  const [failed, setFailed] = useState<string[]>([]);
  const [err, setErr] = useState('');
  const [query, setQuery] = useState({ title: '', author: '' });
  const running = useRef(false);

  async function run(title: string, author: string) {
    if (running.current || (!title.trim() && !author.trim())) return;
    running.current = true;
    setQuery({ title: title.trim(), author: author.trim() });
    setBusy(true);
    setErr('');
    setFound(null);
    setFailed([]);
    setOpen(true);
    try {
      const q = new URLSearchParams({ title: title.trim(), author: author.trim() });
      const r = await api<{ candidates: Candidate[]; failed?: string[] }>('GET', `/api/search?${q}`);
      setFailed(Array.isArray(r.failed) ? r.failed : []);
      setFound(r.candidates);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return { open, setOpen, busy, found, failed, err, query, run };
}

type Props = {
  search: ReturnType<typeof useSearch>;
  emptyText: string;
  onPick(c: Candidate): void;
  // Label of what a tap does, shown in each result.
  action?: string;
  // Why a result cannot be chosen; empty if it can.
  blocked?(c: Candidate): string;
  title?: string;
  // The sheet stays open after a choice, to make more than one.
  keepOpen?: boolean;
};

// Sheet with the candidates of a search; closes on the choice.
export function SearchResults({ search, emptyText, onPick, action, blocked, title = 'Online results', keepOpen }: Props) {
  const { open, setOpen, busy, found, failed, err } = search;
  const missing = failed.map((f) => SOURCES[f] || f).join(', ');

  function choose(c: Candidate) {
    if (!keepOpen) setOpen(false);
    onPick(c);
  }

  return (
    <Sheet open={open} onOpenChange={setOpen} title={title}>
      {busy && <Msg text="Searching…" />}
      {err && <Msg error text={err} />}
      {found && !found.length && (failed.length
        ? <Msg error text={`No answer from: ${missing}. Try again shortly.`} />
        : <Msg text={emptyText} />)}
      {found && found.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {found.map((c, i) => {
            const why = blocked?.(c);
            const info = (
              <>
                <span className="block font-semibold [overflow-wrap:anywhere]">{c.title}</span>
                <span className="block text-sm [overflow-wrap:anywhere]">{[c.authors.join(', '), c.publisher, c.year].filter(Boolean).join(' · ') || 'No data available'}</span>
                <span className="block text-xs text-muted">{SOURCES[c.source] || c.source}{c.isbn ? ` · ISBN ${c.isbn}` : ''}</span>
              </>
            );
            return (
              <li key={`${c.isbn}${i}`}>
                {why
                  ? <div className="rounded-xl border border-lilac px-3 py-2 text-title">{info}<span className="mt-1 block text-sm text-muted">{why}</span></div>
                  : (
                    <button type="button" onClick={() => choose(c)} className="block min-h-11 w-full rounded-xl bg-lilac-soft px-3 py-2 text-left text-title">
                      {info}
                      {action && <span className="mt-1 flex items-center gap-1 text-sm font-semibold"><Plus aria-hidden className="size-4" />{action}</span>}
                    </button>
                  )}
              </li>
            );
          })}
        </ul>
      )}
      {found && found.length > 0 && failed.length > 0 && <p className="mt-2 mb-0 text-xs text-muted">No answer from: {missing}.</p>}
    </Sheet>
  );
}
