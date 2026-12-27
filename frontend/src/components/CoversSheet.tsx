import { Check, Download, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Sheet } from './Sheet';

// covers in each part and titles of the books whose cover cannot be included
export type CoversInfo = { parts: number[]; unreadable: string[] };

export const coversUrl = (part: number) => `/api/books/export?format=covers&part=${part}`;

export function downloadFile(url: string) {
  const a = document.createElement('a');
  a.href = url;
  a.download = '';
  document.body.append(a);
  a.click();
  a.remove();
}

const plural = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;

function Parts({ info }: { info: CoversInfo }) {
  const [tapped, setTapped] = useState<number[]>([]);
  const { parts, unreadable } = info;
  const total = parts.reduce((a, n) => a + n, 0);
  return (
    <div className="flex flex-col gap-3 pt-2">
      <p className="font-semibold text-title">{total ? `${plural(total, 'cover')} in ${plural(parts.length, 'file')}` : 'No cover can be exported'}</p>
      {parts.length > 1 && <p className="text-muted">Download every file: each one holds different covers. To restore them, import all the files, in any order.</p>}
      {unreadable.length > 0 && (
        <div className="rounded-xl border border-danger p-3">
          <p className="flex gap-2 font-semibold text-danger"><TriangleAlert aria-hidden className="size-5 shrink-0" />{plural(unreadable.length, 'cover')} could not be read and {unreadable.length === 1 ? 'is' : 'are'} not in the backup</p>
          <ul className="m-0 mt-2 flex list-none flex-col gap-2 p-0 text-ink [overflow-wrap:anywhere]">{unreadable.map((t, i) => <li key={i}>{t}</li>)}</ul>
          <p className="mt-2 text-sm text-muted">Add the cover again from the book page, then export once more.</p>
        </div>
      )}
      <ul className="m-0 flex list-none flex-col gap-2 p-0">
        {parts.map((n, i) => {
          const done = tapped.includes(i);
          const Icon = done ? Check : Download;
          return (
            <li key={i}>
              <a href={coversUrl(i + 1)} download onClick={() => setTapped((t) => [...t, i])} className="flex min-h-12 items-center gap-3 rounded-xl border border-lilac px-3 text-ink">
                <Icon aria-hidden className="size-5 shrink-0 text-title" />
                <span className="font-semibold">{parts.length > 1 ? `File ${i + 1} of ${parts.length}` : 'Download the file'}</span>
                <span className="ml-auto text-right text-sm text-muted">{plural(n, 'cover')}{done && ', tapped'}</span>
              </a>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function CoversSheet({ info, onClose }: { info: CoversInfo | null; onClose(): void }) {
  return (
    <Sheet open={info !== null} onOpenChange={(o) => !o && onClose()} title="Export covers">
      {info && <Parts info={info} />}
    </Sheet>
  );
}
