import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../App';
import { AuthProvider } from '../state/auth';
import type { Book } from '../lib/types';

const A: Book = { isbn: '9780306406157', title: 'Mansfield Park', authors: ['Jane Austen'], genres: ['Narrativa'], cover: 'a.jpg', rating: 4 };
const B: Book = { isbn: '9780306406164', title: 'Narnia', authors: ['C. S. Lewis'], genres: ['Narrativa'], cover: 'b.jpg' };

function server(restore: { status: number; body: unknown } = { status: 200, body: { books: [A], skipped: [] } }) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method || 'GET'} ${url}`;
    calls.push(key);
    if (key === 'POST /api/books/restore') return new Response(JSON.stringify(restore.body), { status: restore.status });
    if (key === `DELETE /api/books/${A.isbn}`) return new Response('{"ok":true}');
    if (key === 'POST /api/books/bulk') return new Response(JSON.stringify({ done: 2, failed: 0, unchanged: 0, books: [], removed: [A.isbn, B.isbn] }));
    const routes: Record<string, unknown> = { 'GET /api/auth/status': { authenticated: true }, 'GET /api/books': [A, B] };
    return routes[key] === undefined ? new Response('{}', { status: 404 }) : new Response(JSON.stringify(routes[key]));
  }));
  return calls;
}
const open = (path: string) => render(<MemoryRouter initialEntries={[path]}><AuthProvider><App /></AuthProvider></MemoryRouter>);
afterEach(() => vi.unstubAllGlobals());

describe('Undo delete', () => {
  it('book page: the toast has «Undo» and the book returns to the list', async () => {
    const calls = server();
    open(`/libro/${A.isbn}`);
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    await screen.findByText('Book deleted');
    expect(screen.queryByRole('link', { name: /Mansfield/ })).toBeNull();
    const undo = await screen.findByRole('button', { name: 'Undo' });
    await userEvent.click(undo);
    await screen.findByText('Book restored');
    expect(calls.filter((c) => c === 'POST /api/books/restore')).toHaveLength(1);
    expect(await screen.findByRole('link', { name: /Mansfield/ })).toBeInTheDocument();
  });

  it('multiple selection: a single «Undo» puts them all back', async () => {
    const calls = server({ status: 200, body: { books: [A, B], skipped: [] } });
    open('/libreria');
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }));
    await userEvent.click(screen.getByRole('button', { name: 'Select all shown' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    await screen.findByText('Deleted 2 books.');
    expect(screen.queryByRole('link', { name: /Narnia/ })).toBeNull();
    const undo = screen.getByRole('button', { name: 'Undo' });
    await userEvent.click(undo);
    await screen.findByText('Restored 2 books.');
    expect(calls.filter((c) => c === 'POST /api/books/restore')).toHaveLength(1);
    expect(await screen.findByRole('link', { name: /Narnia/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
  });

  it('multiple selection: «Undo» stays for the 60 seconds the server allows', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      server();
      open('/libreria');
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
      await user.click(await screen.findByRole('button', { name: 'Select' }));
      await user.click(screen.getByRole('button', { name: 'Select all shown' }));
      await user.click(screen.getByRole('button', { name: 'Delete' }));
      await user.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
      await screen.findByRole('button', { name: 'Undo' });
      await act(() => vi.advanceTimersByTimeAsync(50_000));
      expect(screen.getByRole('button', { name: 'Undo' })).toBeInTheDocument();
      await act(() => vi.advanceTimersByTimeAsync(11_000));
      expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull();
    } finally { vi.useRealTimers(); }
  });

  it('late restore: shows the server error', async () => {
    server({ status: 404, body: { error: 'Nothing to restore' } });
    open('/libreria');
    await userEvent.click(await screen.findByRole('button', { name: 'Select' }));
    await userEvent.click(screen.getByRole('button', { name: 'Select all shown' }));
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Delete' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }));
    await waitFor(() => expect(screen.getByRole('alert').textContent).toBe('Nothing to restore'));
  });
});
