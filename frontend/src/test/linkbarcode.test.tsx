import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, useLocation, useNavigate } from 'react-router-dom';
import { App } from '../App';
import { AuthProvider } from '../state/auth';

const M = 'm0123456789ab';
const ISBN = '9780306406157';
const TAKEN = '9780141439518';
let queue: string[] = [];
vi.mock('../lib/zxing', () => ({ createDetector: () => ({ detect: async () => (queue.length ? [{ rawValue: queue.shift() }] : []) }) }));
const stopTrack = vi.fn();

function server() {
  const sent: string[] = [];
  let books = [
    { isbn: M, title: 'Hand added', authors: ['Ada'], notes: 'gift', cover: null },
    { isbn: TAKEN, title: 'Emma', authors: ['Jane Austen'], cover: null },
  ];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method || 'GET'} ${url}`;
    const ok = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    if (key === 'GET /api/auth/status') return ok({ authenticated: true });
    if (key === 'GET /api/books') return ok(books);
    if (key === `POST /api/books/${M}/isbn`) {
      const { isbn } = JSON.parse(String(init?.body)) as { isbn: string };
      sent.push(isbn);
      if (isbn === TAKEN) return ok({ error: 'This ISBN is already in your library', book: books[1] }, 409);
      if (isbn !== ISBN) return ok({ error: 'Invalid ISBN' }, 400);
      books = [{ ...books[0], isbn }, books[1]];
      return ok({ book: books[0] });
    }
    return ok({ error: 'Not found' }, 404);
  }));
  return sent;
}

beforeEach(() => {
  const t = { stop: stopTrack, applyConstraints: vi.fn(async () => {}) };
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [t], getVideoTracks: () => [t] })) } });
  HTMLMediaElement.prototype.play = vi.fn(async () => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined });
  sessionStorage.clear();
  stopTrack.mockClear();
  queue = [];
});

function Where() {
  const nav = useNavigate();
  return <><output data-testid="where">{useLocation().pathname}</output><button type="button" onClick={() => nav(-1)}>history back</button></>;
}
const open = (key = M) => render(<MemoryRouter initialEntries={['/libreria', `/libro/${key}`]} initialIndex={1}><AuthProvider><App /><Where /></AuthProvider></MemoryRouter>);
const where = () => screen.getByTestId('where').textContent;
const sheet = async () => {
  await userEvent.click(await screen.findByRole('button', { name: 'Add its barcode' }));
  return within(await screen.findByRole('dialog'));
};

it('a book with an ISBN has no «Add its barcode»', async () => {
  server();
  open(TAKEN);
  await screen.findByRole('button', { name: 'Edit' });
  expect(screen.queryByRole('button', { name: 'Add its barcode' })).toBeNull();
});

describe.each([360, 390])('add its barcode at %i px', (w) => {
  beforeEach(() => { window.innerWidth = w; });

  it('typed ISBN and double tap: a single request, the address moves and Back leaves the book', async () => {
    const sent = server();
    open();
    const d = await sheet();
    await userEvent.type(d.getByLabelText('ISBN'), ISBN);
    const add = d.getByRole('button', { name: 'Add this ISBN' });
    expect(add.className).toContain('min-h-11');
    await userEvent.dblClick(add);
    await screen.findByText('Barcode added');
    expect(sent).toEqual([ISBN]);
    await waitFor(() => expect(where()).toBe(`/libro/${ISBN}`));
    expect(screen.queryByText('Book not found')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add its barcode' })).toBeNull();
    expect(screen.getByText('gift')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'history back' }));
    expect(where()).toBe('/libreria');
  });

  it('ISBN already in the library: says so, links to that book, nothing moves', async () => {
    server();
    open();
    const d = await sheet();
    await userEvent.type(d.getByLabelText('ISBN'), TAKEN);
    await userEvent.click(d.getByRole('button', { name: 'Add this ISBN' }));
    expect(await d.findByRole('alert')).toHaveTextContent('This ISBN is already in your library');
    expect(where()).toBe(`/libro/${M}`);
    const link = d.getByRole('link', { name: 'Open «Emma»' });
    expect(link.className).toContain('min-h-11');
    await userEvent.click(link);
    expect(where()).toBe(`/libro/${TAKEN}`);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('invalid ISBN: the error stays under the field and goes away on typing', async () => {
    server();
    open();
    const d = await sheet();
    await userEvent.type(d.getByLabelText('ISBN'), '123');
    await userEvent.click(d.getByRole('button', { name: 'Add this ISBN' }));
    expect(await d.findByRole('alert')).toHaveTextContent('Invalid ISBN');
    await userEvent.type(d.getByLabelText('ISBN'), '4');
    expect(d.queryByRole('alert')).toBeNull();
  });

  it('camera: the read code fills the field and waits for a tap', async () => {
    const sent = server();
    open();
    const d = await sheet();
    queue = [ISBN];
    await userEvent.dblClick(d.getByRole('button', { name: 'Open the camera' }));
    await waitFor(() => expect(d.getByLabelText('ISBN')).toHaveValue(ISBN), { timeout: 3000 });
    expect(stopTrack).toHaveBeenCalled();
    expect(sent).toEqual([]);
    await userEvent.click(d.getByRole('button', { name: 'Add this ISBN' }));
    await screen.findByText('Barcode added');
    expect(sent).toEqual([ISBN]);
  });
});

it('closing the sheet while the camera is starting switches the camera off', async () => {
  server();
  let give!: (s: unknown) => void;
  const getUserMedia = vi.fn(() => new Promise((r) => { give = r; }));
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
  open();
  const d = await sheet();
  await userEvent.click(d.getByRole('button', { name: 'Open the camera' }));
  await waitFor(() => expect(getUserMedia).toHaveBeenCalled());
  await userEvent.click(d.getByRole('button', { name: 'Close' }));
  give({ getTracks: () => [{ stop: stopTrack }], getVideoTracks: () => [] });
  await waitFor(() => expect(stopTrack).toHaveBeenCalled());
});
