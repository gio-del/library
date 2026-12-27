import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../App';
import { AuthProvider } from '../state/auth';
import { seriesList, seriesSearchUrl, wishedNumbers } from '../lib/books';
import type { Book, WishItem } from '../lib/types';

const book = (i: number, series: string, seriesNo?: number, read = false): Book => ({ isbn: `97803064061${40 + i}`, title: `Book ${i}`, authors: ['C. S. Lewis'], series, seriesNo, read, cover: 'a.jpg' });
const BOOKS = [
  book(1, 'Narnia', 1, true), book(2, 'narnia ', 4), book(3, 'Narnia'),
  book(4, 'Alpha', 1), book(5, 'Alpha', 2),
  book(6, 'Zeta', 2), book(7, 'Zeta', 4),
  book(8, 'Solo', 5),
  book(9, ''),
];
const WISH: WishItem[] = [{ isbn: '9788893420938', title: 'Narnia, vol. 3', authors: [] }];

function server(books: Book[] = BOOKS, wishlist: WishItem[] | null = WISH) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method || 'GET'} ${url}`;
    calls.push(key);
    const ok = (b: unknown, code = 200) => new Response(JSON.stringify(b), { status: code });
    if (key === 'GET /api/auth/status') return ok({ authenticated: true });
    if (key === 'GET /api/books') return ok(books);
    if (key === 'GET /api/wishlist') return wishlist ? ok(wishlist) : ok({ error: 'Broken' }, 500);
    if (key.startsWith('GET /api/search?')) return ok({ candidates: [] });
    return ok({}, 404);
  }));
  return calls;
}
const open = (path = '/serie') => render(<StrictMode><MemoryRouter initialEntries={[path]}><AuthProvider><App /></AuthProvider></MemoryRouter></StrictMode>);
const card = async (name: string) => within((await screen.findByRole('button', { name: `Show the series ${name} in the Library` })).closest('li')!);
beforeEach(() => { window.scrollTo = vi.fn(); });
afterEach(() => vi.unstubAllGlobals());

it('lists every series once, gaps first, counting the books without a number', () => {
  expect(seriesList(BOOKS).map((s) => [s.name, s.total, s.read, s.unnumbered, s.missing])).toEqual([
    ['Narnia', 2 + 1, 1, 1, [2, 3]],
    ['Zeta', 2, 0, 0, [3]],
    ['Alpha', 2, 0, 0, []],
    ['Solo', 1, 0, 0, []],
  ]);
});

it('matches a wish only with the series name and the number in its title', () => {
  const w = (title: string) => wishedNumbers([{ title }], 'Narnia', [2, 3]);
  expect(w('The Chronicles of Nàrnia #3')).toEqual([3]);
  expect(w('Narnia 03')).toEqual([3]);
  expect(w('Narnia 30')).toEqual([]);
  expect(w('Narnians 3')).toEqual([]);
  expect(w('Book 3')).toEqual([]);
  expect(wishedNumbers([{ title: 'Area 51' }], 'Area 51', [51])).toEqual([]);
  expect(wishedNumbers([{}], '!!!', [1])).toEqual([]);
});

describe.each([360, 390])('Series page at %i px', (w) => {
  beforeEach(() => { window.innerWidth = w; });

  it('is opened from the menu', async () => {
    server();
    open('/libreria');
    await userEvent.click(await screen.findByRole('button', { name: 'More' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Series' }));
    expect(await screen.findByText('4 series, 2 with missing volumes')).toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Narnia', 'Zeta', 'Alpha', 'Solo']);
  });

  it('shows counts, missing numbers, actions and the wishlist mark', async () => {
    server();
    open();
    const narnia = await card('Narnia');
    expect(narnia.getByText('3 books, 1 read, 1 without a number')).toBeInTheDocument();
    expect(narnia.getByText('Missing: 2, 3')).toBeInTheDocument();
    expect(narnia.getByText('No. 3: maybe on your wishlist')).toBeInTheDocument();
    const marked = narnia.getByRole('link', { name: 'No. 3, maybe on your wishlist: search for Narnia on Amazon (opens in a new tab)' });
    expect(marked).toHaveAttribute('href', seriesSearchUrl('Narnia', 3, 'C. S. Lewis'));
    expect(marked.className).toContain('min-h-11');
    expect(narnia.getByRole('link', { name: /^No\. 2: / })).toBeInTheDocument();
    expect((await card('Zeta')).queryByText(/wishlist:|maybe/)).toBeNull();
    expect((await card('Alpha')).queryByRole('link')).toBeNull();
  });

  it('two taps on «Find for the wishlist» search once', async () => {
    const calls = server();
    open();
    const go = (await card('Zeta')).getByRole('button', { name: 'Find for the wishlist' });
    act(() => { go.click(); go.click(); });
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(calls.filter((c) => c.startsWith('GET /api/search?'))).toEqual([`GET /api/search?${new URLSearchParams({ title: 'Zeta', author: 'C. S. Lewis' })}`]);
  });

  it('two taps on the name open the Library filtered by the series, from the top', async () => {
    server();
    open();
    const name = await screen.findByRole('button', { name: 'Show the series Narnia in the Library' });
    expect(name.className).toContain('min-h-11');
    act(() => { name.click(); name.click(); });
    expect(await screen.findByRole('button', { name: 'Remove filter Series Narnia' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /Book \d/ })).toHaveLength(3);
    expect(window.scrollTo).toHaveBeenLastCalledWith({ top: 0 });
  });

  it('empty state without series', async () => {
    server([book(9, '')]);
    open();
    expect(await screen.findByText(/^No series yet/)).toBeInTheDocument();
  });

  it('a wishlist that cannot be read leaves the list, unmarked', async () => {
    server(BOOKS, null);
    open();
    expect(await screen.findByRole('alert')).toHaveTextContent('Cannot read your wishlist');
    expect((await card('Narnia')).queryByText(/maybe/)).toBeNull();
    expect((await card('Narnia')).getByRole('link', { name: /^No\. 3: / })).toBeInTheDocument();
  });
});
