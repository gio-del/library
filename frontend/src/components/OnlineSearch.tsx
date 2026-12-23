import { Search } from 'lucide-react';
import type { Candidate } from '../lib/types';
import { SearchResults, useSearch } from './SearchResults';
import { Button } from './ui';

// Fills only the empty form fields with the candidate's; returns the new form and the filled keys.
export function fillEmpty(form: Record<string, string>, c: Candidate, keys: string[]): { form: Record<string, string>; filled: string[] } {
  const next = { ...form };
  const filled: string[] = [];
  const cand: Record<string, string> = { isbn: c.isbn, authors: c.authors.join(', '), publisher: c.publisher, year: c.year, pages: c.pages, language: c.language };
  for (const k of keys) {
    if (!(form[k] || '').trim() && cand[k]) { next[k] = cand[k]; filled.push(k); }
  }
  return { form: next, filled };
}

// «Search online for missing data» button and sheet with the candidates. Saves nothing: passes the choice to `onPick`.
export function OnlineSearch({ title, author, onPick, className }: { title: string; author: string; onPick(c: Candidate): void; className?: string }) {
  const search = useSearch();
  return (
    <>
      <Button variant="ghost" className={className} disabled={search.busy || !title.trim()} onClick={() => void search.run(title, author)}><Search aria-hidden className="size-5" />Search online for missing data</Button>
      <SearchResults search={search} emptyText="No results: the data stays empty." onPick={onPick} />
    </>
  );
}
