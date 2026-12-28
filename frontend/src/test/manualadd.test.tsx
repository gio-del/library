import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { App } from '../App';
import { AuthProvider } from '../state/auth';

const ISBN = '9780306406157';

// The save answers only when `release()` is called, like a slow lookup.
function server() {
  const posts: string[] = [];
  let release!: () => void;
  const gate = new Promise<void>((r) => { release = r; });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method || 'GET'} ${url}`;
    const ok = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    if (key === 'GET /api/auth/status') return ok({ authenticated: true });
    if (key === 'GET /api/books') return ok([]);
    if (key === 'POST /api/books') {
      posts.push(String(init?.body));
      await gate;
      return ok({ status: 'saved', book: { isbn: ISBN, title: 'Slow book', authors: [], genres: [], cover: null, manual: true } }, 201);
    }
    return ok({ error: 'Not found' }, 404);
  }));
  return { posts, release: () => release() };
}

afterEach(() => { vi.unstubAllGlobals(); sessionStorage.clear(); });

function Where() { return <output data-testid="where">{useLocation().pathname}</output>; }
const open = () => render(<MemoryRouter initialEntries={['/scansiona/manuale']}><AuthProvider><App /><Where /></AuthProvider></MemoryRouter>);
const where = () => screen.getByTestId('where').textContent;

describe.each([360, 390])('add by hand with an ISBN at %i px', (w) => {
  beforeEach(() => { window.innerWidth = w; });

  it('shows it is busy, sends once on repeated taps, then opens the book', async () => {
    const s = server();
    open();
    await userEvent.type(await screen.findByLabelText('Title (required)'), 'Slow book');
    await userEvent.type(screen.getByLabelText(/^ISBN/), ISBN);
    const save = screen.getByRole('button', { name: 'Save' });
    act(() => { save.click(); save.click(); });
    const busy = await screen.findByRole('button', { name: 'Saving and looking it up…' });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: 'Cancel' })).toBeDisabled();
    expect(s.posts).toHaveLength(1);
    await act(async () => s.release());
    await screen.findByText('Saved');
    expect(where()).toBe(`/libro/${ISBN}`);
  });
});
