import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../App';
import { AuthProvider } from '../state/auth';
import { seriesSearchUrl } from '../lib/books';

const CAND = { isbn: '9788893420938', title: 'Narnia 3', authors: ['C. S. Lewis'], publisher: '', year: '', pages: '', language: '', source: 'sbn' };
const book = (isbn: string, seriesNo: number) => ({ isbn, title: `Volume ${seriesNo}`, authors: ['C. S. Lewis'], series: 'Narnia & co', seriesNo, cover: 'a.jpg' });

function server(numbers: number[]) {
  const calls: string[] = [];
  const books = numbers.map((n, i) => book(`97803064061${57 + i}`, n));
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method || 'GET'} ${url}`;
    calls.push(key);
    const ok = (b: unknown, code = 200) => new Response(JSON.stringify(b), { status: code });
    if (key === 'GET /api/auth/status') return ok({ authenticated: true });
    if (key === 'GET /api/books') return ok(books);
    if (key === 'GET /api/wishlist') return ok([]);
    if (key.startsWith('GET /api/search?')) return ok({ candidates: [CAND] });
    return ok({}, 404);
  }));
  return { calls, searches: () => calls.filter((c) => c.startsWith('GET /api/search?')) };
}
const open = () => render(<StrictMode><MemoryRouter initialEntries={['/libro/9780306406157']}><AuthProvider><App /></AuthProvider></MemoryRouter></StrictMode>);
afterEach(() => vi.unstubAllGlobals());

it('builds the Amazon search from series, number and author', () => {
  expect(seriesSearchUrl('Narnia & co', 3, 'C. S. Lewis')).toBe('https://www.amazon.it/s?k=Narnia%20%26%20co%203%20C.%20S.%20Lewis');
  expect(seriesSearchUrl('Narnia', 3, '')).toBe('https://www.amazon.it/s?k=Narnia%203');
});

describe.each([360, 390])('missing volumes of a series at %i px', (w) => {
  beforeEach(() => { window.innerWidth = w; });

  it('one Amazon link for each missing number, in a new tab', async () => {
    server([1, 3, 5]);
    open();
    for (const n of [2, 4]) {
      const link = await screen.findByRole('link', { name: `No. ${n}: search for Narnia & co on Amazon (opens in a new tab)` });
      expect(link).toHaveAttribute('href', seriesSearchUrl('Narnia & co', n, 'C. S. Lewis'));
      expect(link).toHaveAttribute('target', '_blank');
      expect(link).toHaveAttribute('rel', 'noopener noreferrer');
      expect(link.className).toContain('min-h-11');
    }
  });

  it('two taps on «Find for the wishlist»: the search opens filled and runs once', async () => {
    const { calls, searches } = server([1, 3]);
    open();
    const go = await screen.findByRole('button', { name: 'Find for the wishlist' });
    expect(go.className).toContain('min-h-11');
    act(() => { go.click(); go.click(); });
    const sheet = within(await screen.findByRole('dialog'));
    expect(await sheet.findByRole('button', { name: /Narnia 3.*Add to wishlist/ })).toBeInTheDocument();
    expect(searches()).toEqual([`GET /api/search?${new URLSearchParams({ title: 'Narnia & co', author: 'C. S. Lewis' })}`]);
    await userEvent.keyboard('{Escape}');
    expect(screen.getByLabelText('Title')).toHaveValue('Narnia & co');
    expect(screen.getByLabelText('Author (optional)')).toHaveValue('C. S. Lewis');
    expect(screen.getByLabelText('Paste the Amazon link')).toHaveValue('');
    expect(calls.some((c) => c.startsWith('POST'))).toBe(false);
  });

  it('nothing missing: neither control', async () => {
    server([1, 2]);
    open();
    await screen.findByText('Series: 2 books, 0 read');
    expect(screen.queryByRole('button', { name: 'Find for the wishlist' })).toBeNull();
    expect(screen.queryByRole('link', { name: /Amazon/ })).toBeNull();
  });
});
