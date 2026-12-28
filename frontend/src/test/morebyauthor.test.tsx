import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../App';
import { AuthProvider } from '../state/auth';

const cand = (isbn: string, title: string, authors = ['Jane Austen']) => ({ isbn, title, authors, publisher: '', year: '', pages: '', language: '', source: 'sbn' });
const FOUND = [
  cand('9788806222000', 'PERSUASIONE', []), // another edition of an owned book, author omitted by the catalog
  cand('9780306406157', 'Emma'), // another edition of a wished book
  cand('9788893420938', 'Mansfield Park'),
  cand('9781234567897', '<b>Sanditon</b>'),
];

function server(authors = ['Jane Austen'], candidates = FOUND, failed: string[] = []) {
  const calls: string[] = [];
  const sent: unknown[] = [];
  const books = [{ isbn: '9788804668237', title: 'Persuasione', authors, cover: 'a.jpg' }];
  const wishes = [{ isbn: '9788817000000', title: 'Emma', authors: ['Jane Austen'], cover: null }];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method || 'GET'} ${url}`;
    calls.push(key);
    const ok = (b: unknown, code = 200) => new Response(JSON.stringify(b), { status: code });
    if (key === 'GET /api/auth/status') return ok({ authenticated: true });
    if (key === 'GET /api/books') return ok(books);
    if (key === 'GET /api/wishlist') return ok(wishes);
    if (key.startsWith('GET /api/search?')) return ok({ candidates, failed });
    if (key === 'POST /api/wishlist') {
      const b = JSON.parse(String(init?.body));
      sent.push(b);
      return ok({ status: 'saved', item: { ...b, cover: null } }, 201);
    }
    return ok({}, 404);
  }));
  return { calls, sent, searches: () => calls.filter((c) => c.startsWith('GET /api/search?')) };
}
const open = () => render(<StrictMode><MemoryRouter initialEntries={['/libro/9788804668237']}><AuthProvider><App /></AuthProvider></MemoryRouter></StrictMode>);
const more = () => screen.findByRole('button', { name: 'More by this author' });
afterEach(() => vi.unstubAllGlobals());

describe.each([360, 390])('more by this author at %i px', (w) => {
  beforeEach(() => { window.innerWidth = w; });

  it('nothing is looked up before the tap; two taps run one search for the author only', async () => {
    const { searches } = server();
    open();
    const go = await more();
    expect(go.className).toContain('min-h-11');
    expect(searches()).toHaveLength(0);
    act(() => { go.click(); go.click(); });
    const sheet = within(await screen.findByRole('dialog', { name: 'Books by Jane Austen' }));
    expect(await sheet.findByText('Mansfield Park')).toBeInTheDocument();
    expect(searches()).toEqual([`GET /api/search?${new URLSearchParams({ title: '', author: 'Jane Austen' })}`]);
  });

  it('owned and wished books are marked; the others are added one after the other, once', async () => {
    const { sent } = server();
    open();
    await userEvent.click(await more());
    const sheet = within(await screen.findByRole('dialog'));
    expect(await sheet.findByText('In your library')).toBeInTheDocument();
    expect(sheet.getByText('On your wishlist')).toBeInTheDocument();
    expect(sheet.queryByRole('button', { name: /PERSUASIONE|Emma/ })).toBeNull();
    // catalog text is only text
    expect(sheet.getByText('<b>Sanditon</b>')).toBeInTheDocument();
    const add = sheet.getByRole('button', { name: /Mansfield Park.*Add to wishlist/ });
    expect(add.className).toContain('min-h-11');
    act(() => { add.click(); add.click(); });
    await userEvent.click(await sheet.findByRole('button', { name: /Sanditon.*Add to wishlist/ }));
    expect(await sheet.findAllByText('On your wishlist')).toHaveLength(3);
    expect(sheet.queryByRole('button', { name: /Add to wishlist/ })).toBeNull();
    expect(sent).toEqual([FOUND[2], FOUND[3]].map((c) => ({ isbn: c.isbn, title: c.title, authors: c.authors })));
  });

  it('several authors: pick one', async () => {
    const { searches } = server(['Jane Austen', 'Seth Grahame-Smith']);
    open();
    await userEvent.click(await more());
    const pick = within(await screen.findByRole('dialog', { name: 'Which author?' }));
    expect(searches()).toHaveLength(0);
    await userEvent.click(pick.getByRole('button', { name: 'Seth Grahame-Smith' }));
    expect(await screen.findByRole('dialog', { name: 'Books by Seth Grahame-Smith' })).toBeInTheDocument();
    expect(searches()).toEqual([`GET /api/search?${new URLSearchParams({ title: '', author: 'Seth Grahame-Smith' })}`]);
  });
});

it('no result: a clear message', async () => {
  server(['Jane Austen'], []);
  open();
  await userEvent.click(await more());
  expect(await screen.findByText('No books found for this author.')).toBeInTheDocument();
});

it('a book without authors has no button', async () => {
  server([]);
  open();
  await screen.findByRole('button', { name: 'Share' });
  expect(screen.queryByRole('button', { name: 'More by this author' })).toBeNull();
});
