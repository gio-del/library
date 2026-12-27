import { ExternalLink, Heart, Search } from 'lucide-react';
import { useId } from 'react';
import { useNavigate } from 'react-router-dom';
import { seriesSearchUrl } from '../lib/books';
import { Button } from './ui';

// What can be done about the missing numbers of a series, on the book page and on the Series page.
// `wished`: the numbers that may already be on the wishlist (marked, the actions stay the same).
export function MissingVolumes({ series, missing, author, wished = [] }: { series: string; missing: number[]; author: string; wished?: number[] }) {
  const nav = useNavigate();
  const id = useId();
  return (
    <div className="flex w-full min-w-0 flex-col gap-3">
      <Button onClick={() => nav('/desideri', { state: { find: { title: series, author } } })}><Search aria-hidden className="size-5" />Find for the wishlist</Button>
      <div>
        <p id={id} className="m-0 mb-2 text-sm text-muted">Search on Amazon, by number</p>
        <ul aria-labelledby={id} className="m-0 flex list-none flex-wrap gap-2 p-0">
          {missing.map((n) => (
            <li key={n}>
              <a href={seriesSearchUrl(series, n, author)} target="_blank" rel="noopener noreferrer" aria-label={`No. ${n}${wished.includes(n) ? ', maybe on your wishlist' : ''}: search for ${series} on Amazon (opens in a new tab)`} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-lilac-soft px-4 font-medium text-title">
                <ExternalLink aria-hidden className="size-4" />No. {n}{wished.includes(n) && <Heart aria-hidden className="size-4 fill-current" />}
              </a>
            </li>
          ))}
        </ul>
      </div>
      {wished.length > 0 && (
        <p className="m-0 flex items-start gap-2 text-sm text-title [overflow-wrap:anywhere]"><Heart aria-hidden className="mt-0.5 size-4 shrink-0 fill-current" />No. {wished.join(', ')}: maybe on your wishlist</p>
      )}
    </div>
  );
}
