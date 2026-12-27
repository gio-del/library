import { ChevronRight } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { api } from '../lib/api';
import { seriesList, wishedNumbers } from '../lib/books';
import type { WishItem } from '../lib/types';
import { useBooks } from '../state/books';
import { MissingVolumes } from '../components/MissingVolumes';
import { SubPage } from '../components/SubPage';
import { Msg } from '../components/ui';

// scroll position of each visit (history entry), to find the same series again when coming back
const positions = new Map<string, number>();

export function Series() {
  const nav = useNavigate();
  const { key } = useLocation();
  const { books, loaded, load } = useBooks();
  const [wishes, setWishes] = useState<WishItem[] | null>(null);
  const [err, setErr] = useState('');
  const [wishErr, setWishErr] = useState(false);

  useEffect(() => { if (!loaded) load().catch((e: Error) => setErr(e.message)); }, [loaded, load]);
  useEffect(() => {
    api<WishItem[]>('GET', '/api/wishlist').then(setWishes).catch(() => { setWishes([]); setWishErr(true); });
  }, []);

  // waiting for the wishlist too: the marks must not push the buttons down after they appear
  const ready = loaded && wishes !== null;
  const list = useMemo(() => seriesList(books), [books]);
  const gaps = list.filter((s) => s.missing.length).length;

  const restored = useRef(false);
  useLayoutEffect(() => {
    if (!ready || restored.current) return;
    restored.current = true;
    window.scrollTo({ top: positions.get(key) ?? 0 });
  }, [ready, key]);
  useLayoutEffect(() => () => { if (restored.current) positions.set(key, window.scrollY); }, [key]);

  return (
    <SubPage title="Series" fallback="/libreria">
      {err ? <Msg text={err} error /> : !ready ? <Msg text="Loading…" /> : list.length === 0 ? (
        <Msg text="No series yet. Open a book, press «Edit» and fill in «Series» and «Number in series»." />
      ) : (
        <div className="flex flex-col gap-3">
          <p className="m-0 text-sm text-muted">{list.length} series, {gaps ? `${gaps} with missing volumes` : 'no missing volumes'}</p>
          {wishErr && <Msg text="Cannot read your wishlist: missing volumes are not marked." error />}
          <ul className="m-0 flex list-none flex-col gap-3 p-0">
            {list.map((s) => (
              <li key={s.name} className="rounded-xl bg-paper px-4 pb-4 shadow-sm">
                {/* stays under the header while the numbers of a long series scroll */}
                <h2 className="sticky top-[calc(3.75rem+3px+env(safe-area-inset-top))] z-10 m-0 -mx-4 rounded-t-xl bg-paper px-4 pt-1 text-lg font-bold text-title">
                  <button type="button" onClick={() => nav('/libreria', { state: { series: s.name } })} aria-label={`Show the series ${s.name} in the Library`} className="flex min-h-11 w-full items-center justify-between gap-3 text-left">
                    <span className="min-w-0 [overflow-wrap:anywhere]">{s.name}</span>
                    <ChevronRight aria-hidden className="size-5 shrink-0" />
                  </button>
                </h2>
                <p className="m-0 text-sm text-muted">{s.total} {s.total === 1 ? 'book' : 'books'}, {s.read} read{s.unnumbered ? `, ${s.unnumbered} without a number` : ''}</p>
                {s.missing.length > 0 && (
                  <div className="mt-2 flex flex-col gap-3">
                    <p className="m-0 font-medium [overflow-wrap:anywhere]">Missing: {s.missing.join(', ')}</p>
                    <MissingVolumes series={s.name} missing={s.missing} author={s.author} wished={wishedNumbers(wishes, s.name, s.missing)} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
    </SubPage>
  );
}
