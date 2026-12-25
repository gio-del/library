import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../App';
import { AuthProvider } from '../state/auth';

const A = '9780306406157';
const B = '9780141439518';
const C = '9788893420938';
let queue: string[] = [];
vi.mock('../lib/zxing', () => ({ createDetector: () => ({ detect: async () => (queue.length ? [{ rawValue: queue.shift() }] : []) }) }));

const BOOKS = [
  { isbn: A, title: 'Mansfield Park', authors: ['Jane Austen'] },
  { isbn: B, title: 'Emma', authors: ['Jane Austen'] },
  { isbn: C, title: 'Persuasion', authors: ['Jane Austen'] },
];

function server() {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method || 'GET'} ${url}`;
    calls.push(key);
    const ok = (b: unknown) => new Response(JSON.stringify(b));
    if (key === 'GET /api/auth/status') return ok({ authenticated: true });
    if (key === 'GET /api/books') return ok(BOOKS);
    if (key === 'POST /api/logout') return ok({});
    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
  }));
  return calls;
}

beforeEach(() => {
  const t = { stop: vi.fn(), applyConstraints: vi.fn(async () => {}) };
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [t], getVideoTracks: () => [t] })) } });
  HTMLMediaElement.prototype.play = vi.fn(async () => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined });
  sessionStorage.clear();
  queue = [];
});

const open = () => render(<MemoryRouter initialEntries={['/scansiona']}><AuthProvider><App /></AuthProvider></MemoryRouter>);
const inventorySwitch = () => screen.findByRole('switch', { name: 'Inventory' });

async function scanTwo() {
  await userEvent.click(await inventorySwitch());
  queue = [A, B, A];
  await userEvent.click(screen.getByRole('button', { name: 'Open the camera' }));
  expect(await screen.findByText('Seen 2 of 3', undefined, { timeout: 3000 })).toBeInTheDocument();
}

async function expectKept() {
  expect(await screen.findByText('Seen 2 of 3')).toBeInTheDocument();
  expect(await inventorySwitch()).toBeChecked();
}

describe.each([360, 390])('inventory session at %i px', (w) => {
  beforeEach(() => { window.innerWidth = w; });

  it('is kept after opening a book, changing tab, reloading and switching the mode off', async () => {
    const calls = server();
    const view = open();
    await scanTwo();

    await userEvent.dblClick(screen.getByRole('link', { name: 'Persuasion — Jane Austen' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Back' }));
    await expectKept();

    await userEvent.dblClick(screen.getByRole('link', { name: 'Library' }));
    await userEvent.click(screen.getByRole('link', { name: 'Scan' }));
    await expectKept();

    view.unmount();
    open();
    await expectKept();

    await userEvent.click(await inventorySwitch());
    expect(screen.queryByText('Seen 2 of 3')).toBeNull();
    await userEvent.click(await inventorySwitch());
    await expectKept();
    expect(calls.filter((c) => !c.startsWith('GET'))).toEqual([]);
  });

  it('«Start over» asks first, then empties the list', async () => {
    const calls = server();
    open();
    await scanTwo();
    const startOver = screen.getByRole('button', { name: 'Start over' });
    expect(startOver.className).toContain('min-h-11');
    await userEvent.dblClick(startOver);
    await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.getByText('Seen 2 of 3')).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Start over' }));
    const confirm = within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Start over' });
    act(() => { confirm.click(); confirm.click(); });
    expect(await screen.findByText('Seen 0 of 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start over' })).toBeDisabled();
    expect(calls.filter((c) => !c.startsWith('GET'))).toEqual([]);
  });
});

it('sign out clears the session', async () => {
  server();
  open();
  await scanTwo();
  await userEvent.click(screen.getByRole('button', { name: 'More' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Sign out' }));
  await waitFor(() => expect(sessionStorage.length).toBe(0));
});

it('works in memory when the storage is not available', async () => {
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('denied'); });
  server();
  open();
  await scanTwo();
  await userEvent.click(screen.getByRole('link', { name: 'Library' }));
  await userEvent.click(screen.getByRole('link', { name: 'Scan' }));
  await expectKept();
  // the memory fallback lives in the module: leave it empty for other tests
  await userEvent.click(screen.getByRole('button', { name: 'More' }));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Sign out' }));
  await screen.findByRole('button', { name: 'Sign in' });
});
