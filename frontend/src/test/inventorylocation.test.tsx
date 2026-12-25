import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../App';
import { AuthProvider } from '../state/auth';

const A = '9780306406157';
const B = '9780141439518';
const C = '9788893420938';
const D = '9780199535569';
let queue: string[] = [];
vi.mock('../lib/zxing', () => ({ createDetector: () => ({ detect: async () => (queue.length ? [{ rawValue: queue.shift() }] : []) }) }));

// A and D are on Shelf A, B on Shelf B, C nowhere.
const BOOKS = [
  { isbn: A, title: 'Mansfield Park', authors: [], location: 'Shelf A' },
  { isbn: B, title: 'Emma', authors: [], location: 'Shelf B' },
  { isbn: C, title: 'Persuasion', authors: [] },
  { isbn: D, title: 'Sanditon', authors: [], location: 'shelf a' },
];

function server({ fail = false } = {}) {
  const writes: { url: string; body: { isbns: string[]; action: string; value: string } }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const ok = (b: unknown) => new Response(JSON.stringify(b));
    if (url === '/api/auth/status') return ok({ authenticated: true });
    if (url === '/api/books') return ok(BOOKS);
    if (init?.method === 'POST' && url === '/api/books/bulk') {
      const body = JSON.parse(init.body as string);
      writes.push({ url, body });
      if (fail) return new Response(JSON.stringify({ error: 'Disk full' }), { status: 500 });
      const books = BOOKS.filter((b) => body.isbns.includes(b.isbn)).map((b) => ({ ...b, location: body.value }));
      return ok({ books, removed: [], done: books.length, failed: 0, unchanged: 0 });
    }
    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
  }));
  return writes;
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
  queue = [];
});

const open = () => render(<MemoryRouter initialEntries={['/scansiona']}><AuthProvider><App /></AuthProvider></MemoryRouter>);
const picker = () => screen.findByRole('combobox', { name: 'Check' });
const region = (name: string) => within(screen.getByRole('region', { name }));

async function start() {
  await userEvent.click(await screen.findByRole('switch', { name: 'Inventory' }));
  return picker();
}

async function scan(isbns: string[], expected: string) {
  queue = [...isbns];
  await userEvent.click(screen.getByRole('button', { name: 'Open the camera' }));
  expect(await screen.findByText(expected, undefined, { timeout: 5000 })).toBeInTheDocument();
}

describe.each([360, 390])('inventory by location at %i px', (w) => {
  beforeEach(() => { window.innerWidth = w; });

  it('counts only the chosen location and moves books only on tap', async () => {
    const writes = server();
    const view = open();
    await userEvent.selectOptions(await start(), 'Shelf A');
    await scan([A, B, C, A], 'Belongs elsewhere (2)');

    expect(screen.getByText('Seen 1 of 2')).toBeInTheDocument();
    expect(region('Not seen').getByRole('link', { name: 'Sanditon' })).toBeInTheDocument();
    expect(region('Not seen').queryByRole('link', { name: 'Emma' })).toBeNull();
    expect(region('Belongs elsewhere').getByText('Shelf B')).toBeInTheDocument();
    expect(region('Belongs elsewhere').getByText('No location')).toBeInTheDocument();
    expect(writes).toEqual([]);

    const move = screen.getByRole('button', { name: 'Move here: Emma' });
    expect(move.className).toContain('min-h-11');
    await userEvent.dblClick(move);
    expect(await screen.findByText('Seen 2 of 3')).toBeInTheDocument();
    expect(writes.map((x) => x.body)).toEqual([{ isbns: [B], action: 'setLocation', value: 'Shelf A' }]);
    expect(screen.queryByRole('button', { name: /Move all/ })).toBeNull();

    // the chosen location survives a reload and «Start over»
    view.unmount();
    open();
    expect(await picker()).toHaveValue('Shelf A');
    await userEvent.click(screen.getByRole('button', { name: 'Start over' }));
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Start over' }));
    expect(await picker()).toHaveValue('Shelf A');
  });

  it('fills a typed location with «Move all»', async () => {
    const writes = server();
    open();
    await userEvent.selectOptions(await start(), 'New location…');
    await userEvent.type(screen.getByRole('textbox', { name: 'New location' }), '  Attic  {Enter}');
    expect(await picker()).toHaveValue('Attic');
    expect(screen.getByText('No books here yet: scan them, then move them here.')).toBeInTheDocument();
    await scan([A, C], 'Belongs elsewhere (2)');
    expect(writes).toEqual([]);

    await userEvent.dblClick(screen.getByRole('button', { name: 'Move all 2 here' }));
    expect(await screen.findByText('Seen 2 of 2')).toBeInTheDocument();
    expect(writes.map((x) => x.body)).toEqual([{ isbns: [A, C], action: 'setLocation', value: 'Attic' }]);
    expect(screen.queryByRole('region', { name: 'Belongs elsewhere' })).toBeNull();
  });

  it('keeps the existing spelling of a typed location and «Whole library» counts everything', async () => {
    server();
    open();
    await userEvent.selectOptions(await start(), 'New location…');
    await userEvent.type(screen.getByRole('textbox', { name: 'New location' }), 'SHELF B{Enter}');
    expect(await picker()).toHaveValue('Shelf B');
    expect(screen.getByText('Seen 0 of 1')).toBeInTheDocument();
    await userEvent.selectOptions(await picker(), 'Whole library');
    await scan([A, C], 'Seen 2 of 4');
    expect(screen.queryByRole('region', { name: 'Belongs elsewhere' })).toBeNull();
  });
});

it('a failed move says so and can be tried again', async () => {
  const writes = server({ fail: true });
  open();
  await userEvent.selectOptions(await start(), 'Shelf A');
  await scan([B], 'Belongs elsewhere (1)');
  await userEvent.click(screen.getByRole('button', { name: 'Move here: Emma' }));
  expect(await screen.findByText('Not moved. Disk full')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Move here: Emma' })).toBeEnabled();
  expect(writes).toHaveLength(1);
});
