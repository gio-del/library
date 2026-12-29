import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../App';
import { AuthProvider } from '../state/auth';

const LONG = 'Supercalifragilistichespiralidosopneumonoultramicroscopicsilicovolcanoconiosis';
const MISSING = [
  { isbn: '9780306406157', title: 'Emma', authors: ['Jane Austen'], sameTitle: false },
  { isbn: 'm0123456789ab', title: LONG, authors: [], sameTitle: true },
];

function server(dates = ['2026-12-29', '2026-12-20']) {
  const calls: string[] = [];
  const sent: unknown[] = [];
  let left = MISSING;
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method || 'GET'} ${url}`;
    calls.push(key);
    const ok = (b: unknown, code = 200) => new Response(JSON.stringify(b), { status: code });
    if (key === 'GET /api/auth/status') return ok({ authenticated: true });
    if (key === 'GET /api/books') return ok([]);
    if (key === 'GET /api/backups') return ok({ dates });
    if (key === 'GET /api/backups/2026-12-29') return ok({ books: left });
    if (key === 'GET /api/backups/2026-12-20') return ok({ books: [] });
    if (key === 'POST /api/backups/2026-12-29/restore') {
      const { isbns } = JSON.parse(String(init!.body)) as { isbns: string[] };
      sent.push(isbns);
      const books = left.filter((b) => isbns.includes(b.isbn));
      left = left.filter((b) => !isbns.includes(b.isbn));
      return ok({ books });
    }
    return ok({}, 404);
  }));
  return { calls, sent };
}
const open = (path = '/recupera') => render(<StrictMode><MemoryRouter initialEntries={[path]}><AuthProvider><App /></AuthProvider></MemoryRouter></StrictMode>);
const pick = async (d: string) => userEvent.selectOptions(await screen.findByRole('combobox', { name: 'Copy from' }), d);
beforeEach(() => { window.scrollTo = vi.fn(); });
afterEach(() => vi.unstubAllGlobals());

describe.each([360, 390])('Recover deleted books at %i px', (w) => {
  beforeEach(() => { window.innerWidth = w; });

  it('is opened from the menu and lists the copy dates, newest first', async () => {
    server();
    open('/libreria');
    await userEvent.click(await screen.findByRole('button', { name: 'More' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Recover deleted books' }));
    await screen.findByRole('combobox', { name: 'Copy from' });
    expect(screen.getAllByRole('option').map((o) => o.getAttribute('value'))).toEqual(['', '2026-12-29', '2026-12-20']);
  });

  it('says when there is no copy', async () => {
    server([]);
    open();
    expect(await screen.findByText(/^No daily copy yet/)).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).toBeNull();
  });

  it('lists the missing books with nothing ticked and flags a same title', async () => {
    server();
    open();
    await pick('2026-12-29');
    const boxes = await screen.findAllByRole('checkbox');
    expect(boxes).toHaveLength(2);
    for (const b of boxes) expect(b).not.toBeChecked();
    expect(screen.getByText('Jane Austen')).toBeInTheDocument();
    expect(screen.getByText(LONG).parentElement!.className).toContain('[overflow-wrap:anywhere]');
    expect(screen.getAllByText('You own a book with this title')).toHaveLength(1);
    expect(boxes[0].closest('label')!.className).toContain('min-h-14');
    expect(screen.getByRole('button', { name: 'Tick the books to add back' })).toBeDisabled();
    expect(screen.getByText(/Photos you added by hand may not come back/)).toBeInTheDocument();
  });

  it('two taps on «Add back» write once; the book leaves the list', async () => {
    const { sent } = server();
    open();
    await pick('2026-12-29');
    await userEvent.click(await screen.findByRole('checkbox', { name: /Emma/ }));
    const go = screen.getByRole('button', { name: 'Add back 1 book' });
    await act(async () => { go.click(); go.click(); });
    expect(await screen.findByText('Added back 1 book')).toBeInTheDocument();
    expect(sent).toEqual([['9780306406157']]);
    expect(screen.getAllByRole('checkbox')).toHaveLength(1);
    expect(screen.queryByText('Emma')).toBeNull();
  });

  it('selects and clears all; another date starts with nothing ticked', async () => {
    server();
    open();
    await pick('2026-12-29');
    await userEvent.click(await screen.findByRole('button', { name: 'Select all' }));
    expect(screen.getByRole('button', { name: 'Add back 2 books' })).toBeEnabled();
    await userEvent.click(screen.getByRole('button', { name: 'Clear all' }));
    await userEvent.click(screen.getAllByRole('checkbox')[0]);
    await pick('2026-12-20');
    expect(await screen.findByText(/^Nothing is missing/)).toBeInTheDocument();
    await pick('2026-12-29');
    for (const b of await screen.findAllByRole('checkbox')) expect(b).not.toBeChecked();
  });
});
