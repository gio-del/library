import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../App';
import { AuthProvider } from '../state/auth';

const OWNED = '9780306406157';
const B = '9780141439518';
const C = '9788893420938';
const D = '9780199535569';
let current = '';
vi.mock('../lib/zxing', () => ({ createDetector: () => ({ detect: async () => (current ? [{ rawValue: current }] : []) }) }));

function server() {
  const posts: { isbn: string; location?: string }[] = [];
  const deleted: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const ok = (b: unknown) => new Response(JSON.stringify(b));
    if (url === '/api/auth/status') return ok({ authenticated: true });
    if (url === '/api/books' && init?.method === 'POST') {
      const body = JSON.parse(init.body as string);
      posts.push(body);
      return ok({ status: 'saved', book: { title: `Book ${body.isbn.slice(-4)}`, authors: [], ...body } });
    }
    if (url === '/api/books') return ok([{ isbn: OWNED, title: 'Mansfield Park', authors: [], location: 'Shelf A' }]);
    if (url === '/api/wishlist') return ok([]);
    if (init?.method === 'DELETE') { deleted.push(url); return ok({}); }
    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
  }));
  return { posts, deleted };
}

beforeEach(() => {
  const t = { stop: vi.fn(), applyConstraints: vi.fn(async () => {}) };
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [t], getVideoTracks: () => [t] })) } });
  HTMLMediaElement.prototype.play = vi.fn(async () => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined });
  sessionStorage.clear();
  current = '';
});

const picker = () => screen.findByRole('combobox', { name: 'Location for new books' });
const toggle = () => userEvent.click(screen.getByRole('switch', { name: 'Continuous scan' }));
const scan = async (isbn: string, expected: string) => {
  current = isbn;
  expect(await screen.findByText(expected, undefined, { timeout: 5000 })).toBeInTheDocument();
};
async function start() {
  render(<MemoryRouter initialEntries={['/scansiona']}><AuthProvider><App /></AuthProvider></MemoryRouter>);
  await screen.findByRole('switch', { name: 'Continuous scan' });
  await toggle();
  await picker();
  await userEvent.click(screen.getByRole('button', { name: 'Open the camera' }));
}

describe.each([360, 390])('continuous scan with a location at %i px', (w) => {
  beforeEach(() => { window.innerWidth = w; });

  it('saves each new book with the chosen location until it changes; owned books are not moved', async () => {
    const { posts, deleted } = server();
    await start();
    expect((await picker()).className).toContain('min-h-12');
    await userEvent.selectOptions(await picker(), 'New location…');
    await userEvent.type(screen.getByRole('textbox', { name: 'New location' }), '  SHELF   a {Enter}');
    expect(await picker()).toHaveValue('Shelf A');

    await scan(OWNED, `${OWNED}: you already have it, in Shelf A`);
    await scan(B, '1 added');
    await scan(C, '2 added');
    await userEvent.selectOptions(await picker(), 'New location…');
    await userEvent.type(screen.getByRole('textbox', { name: 'New location' }), 'Attic{Enter}');
    await scan(D, '3 added');
    expect(posts).toEqual([{ isbn: B, location: 'Shelf A' }, { isbn: C, location: 'Shelf A' }, { isbn: D, location: 'Attic' }]);

    const rows = screen.getAllByRole('listitem').filter((li) => within(li).queryByRole('button', { name: /^Undo/ }));
    expect(rows.map((li) => li.textContent)).toEqual(['Book 5569AtticUndo', 'Book 0938Shelf AUndo', 'Book 9518Shelf AUndo']);
    await userEvent.dblClick(screen.getByRole('button', { name: 'Undo Book 0938' }));
    expect(await screen.findByText('2 added')).toBeInTheDocument();
    expect(deleted).toEqual([`/api/books/${C}`]);
  });

  it('sends no location when none is chosen, and forgets it when the mode is switched off', async () => {
    const { posts } = server();
    await start();
    await scan(B, '1 added');

    await userEvent.selectOptions(await picker(), 'Shelf A');
    await toggle();
    expect(screen.queryByRole('combobox', { name: 'Location for new books' })).toBeNull();
    await toggle();
    expect(await picker()).toHaveValue('');
    await scan(C, '2 added');

    await userEvent.selectOptions(await picker(), 'Shelf A');
    await userEvent.click(screen.getByRole('switch', { name: 'Inventory' }));
    await toggle();
    expect(await picker()).toHaveValue('');
    await scan(D, '3 added');
    expect(posts).toEqual([{ isbn: B }, { isbn: C }, { isbn: D }]);
  });
});
