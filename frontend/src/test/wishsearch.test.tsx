import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../App';
import { AuthProvider } from '../state/auth';
import type { WishItem } from '../lib/types';

const CAND = { isbn: '9788893420938', title: 'Persuasione', authors: ['Jane Austen'], publisher: 'Newton', year: '2019', pages: '', language: '', source: 'sbn' };

function server(status: 'saved' | 'exists' | 'library' = 'saved') {
  let list: WishItem[] = [];
  const calls: string[] = [];
  const sent: unknown[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method || 'GET'} ${url}`;
    calls.push(key);
    const ok = (b: unknown, code = 200) => new Response(JSON.stringify(b), { status: code });
    if (key === 'GET /api/auth/status') return ok({ authenticated: true });
    if (key === 'GET /api/books') return ok([]);
    if (key === 'GET /api/wishlist') return ok(list);
    if (key.startsWith('GET /api/search?')) return ok({ candidates: [CAND, { ...CAND, isbn: '', title: 'No code' }] });
    if (key === 'POST /api/wishlist') {
      sent.push(JSON.parse(String(init?.body)));
      if (status === 'library') return ok({ error: 'It is already in your library' }, 409);
      list = [{ isbn: CAND.isbn, title: CAND.title, authors: CAND.authors, cover: null }];
      return ok({ status, item: list[0] }, status === 'saved' ? 201 : 200);
    }
    return ok({}, 404);
  }));
  return { calls, sent };
}
const open = () => render(<MemoryRouter initialEntries={['/desideri']}><AuthProvider><App /></AuthProvider></MemoryRouter>);
afterEach(() => vi.unstubAllGlobals());

async function search() {
  await userEvent.click(await screen.findByRole('button', { name: 'Search for a book' }));
  await userEvent.type(screen.getByLabelText('Title'), 'Persuasione');
  const go = screen.getByRole('button', { name: 'Search' });
  expect(go.className).toContain('min-h-11');
  act(() => { go.click(); go.click(); });
  return within(await screen.findByRole('dialog'));
}

describe.each([360, 390])('wishlist by title at %i px', (w) => {
  beforeEach(() => { window.innerWidth = w; });

  it('search, tap a result twice: one request with title and authors, the wish appears', async () => {
    const { calls, sent } = server();
    open();
    const sheet = await search();
    const add = await sheet.findByRole('button', { name: /Persuasione.*Add to wishlist/ });
    expect(add.className).toContain('min-h-11');
    act(() => { add.click(); add.click(); });
    expect(await screen.findByRole('listitem')).toHaveTextContent('Persuasione');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByLabelText('Title')).toBeNull();
    expect(sent).toEqual([{ isbn: CAND.isbn, title: CAND.title, authors: CAND.authors }]);
    expect(calls.filter((c) => c.startsWith('GET /api/search'))).toHaveLength(1);
  });

  it('a result without ISBN cannot be added and says why', async () => {
    server();
    open();
    const sheet = await search();
    expect(await sheet.findByText('Cannot be added: this result has no ISBN.')).toBeInTheDocument();
    expect(sheet.queryByRole('button', { name: /No code/ })).toBeNull();
  });
});

it.each([['exists', 'Already on your wishlist'], ['library', 'It is already in your library']] as const)('%s: clear message', async (status, message) => {
  server(status);
  open();
  const sheet = await search();
  await userEvent.click(await sheet.findByRole('button', { name: /Persuasione/ }));
  expect(await screen.findByText(message)).toBeInTheDocument();
});

it('without title and author no search starts', async () => {
  const { calls } = server();
  open();
  await userEvent.click(await screen.findByRole('button', { name: 'Search for a book' }));
  await userEvent.click(screen.getByRole('button', { name: 'Search' }));
  expect(screen.getByText('Write a title or an author')).toBeInTheDocument();
  expect(calls.some((c) => c.startsWith('GET /api/search'))).toBe(false);
});
