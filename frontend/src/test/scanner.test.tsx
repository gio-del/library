import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../App';
import { AuthProvider } from '../state/auth';

const ISBN = '9780306406157';
const detect = vi.fn(async () => [{ rawValue: ISBN }]);
vi.mock('../lib/zxing', () => ({ createDetector: () => ({ detect }) }));

// Hand-drawn EAN-13 (L/G/R codes and first digit parity), to exercise the real zxing.
const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
const R = L.map((c) => [...c].map((b) => (b === '0' ? '1' : '0')).join(''));
const G = R.map((c) => [...c].reverse().join(''));
const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
function ean13(code: string, module = 3, height = 60) {
  const d = [...code].map(Number);
  const left = d.slice(1, 7).map((n, i) => (PARITY[d[0]][i] === 'L' ? L : G)[n]).join('');
  const bits = '0'.repeat(12) + '101' + left + '01010' + d.slice(7).map((n) => R[n]).join('') + '101' + '0'.repeat(12);
  const width = bits.length * module;
  const lum = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) lum[y * width + x] = bits[Math.floor(x / module)] === '1' ? 0 : 255;
  return { lum, width, height };
}

function server() {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method || 'GET'} ${url}`;
    calls.push(key);
    if (key === 'GET /api/auth/status') return new Response(JSON.stringify({ authenticated: true }));
    if (key === 'GET /api/books') return new Response('[]');
    if (key === `GET /api/books/${ISBN}`) return new Response(JSON.stringify({ isbn: ISBN, title: 'Mansfield Park', authors: ['Jane Austen'] }));
    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
  }));
  return calls;
}

function camera() {
  const t = { stop: vi.fn(), applyConstraints: vi.fn(async () => {}) };
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [t], getVideoTracks: () => [t] })) } });
  HTMLMediaElement.prototype.play = vi.fn(async () => {});
  return t;
}

afterEach(() => {
  vi.unstubAllGlobals();
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: undefined });
  delete (window as { BarcodeDetector?: unknown }).BarcodeDetector;
  detect.mockClear();
});

const open = () => render(<MemoryRouter initialEntries={['/scansiona']}><AuthProvider><App /></AuthProvider></MemoryRouter>);

describe('zxing reader', () => {
  it('reads a real EAN-13 from the grayscale image', async () => {
    const z = await vi.importActual<typeof import('../lib/zxing')>('../lib/zxing');
    const { lum, width, height } = ean13(ISBN);
    expect(z.decodeLuminance(lum, width, height)).toBe(ISBN);
    expect(z.decodeLuminance(new Uint8ClampedArray(width * height).fill(255), width, height)).toBeNull();
  });

  it('converts RGBA to luminance', async () => {
    const z = await vi.importActual<typeof import('../lib/zxing')>('../lib/zxing');
    expect([...z.luminance(new Uint8ClampedArray([255, 255, 255, 255, 0, 0, 0, 255]), 2, 1)]).toEqual([255, 0]);
  });
});

describe('Scan without BarcodeDetector (Safari iOS)', () => {
  it('the camera starts and the read code is checked only once, even with a double tap', async () => {
    const calls = server();
    const t = camera();
    open();
    await userEvent.dblClick(await screen.findByRole('button', { name: 'Open the camera' }));
    expect(await screen.findByRole('button', { name: 'Close the camera' })).toBeInTheDocument();
    await screen.findByText('Mansfield Park');
    await waitFor(() => expect(detect.mock.calls.length).toBeGreaterThan(2), { timeout: 2000 });
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalledTimes(1);
    expect(calls.filter((c) => c === `GET /api/books/${ISBN}`)).toHaveLength(1);
    expect(screen.queryByText(/cannot read barcodes/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Close the camera' }));
    expect(t.stop).toHaveBeenCalled();
  });

  it('with BarcodeDetector it uses the browser’s', async () => {
    server();
    camera();
    const native = vi.fn(async () => [{ rawValue: ISBN }]);
    (window as { BarcodeDetector?: unknown }).BarcodeDetector = class { detect = native; };
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Open the camera' }));
    await screen.findByText('Mansfield Park');
    expect(native).toHaveBeenCalled();
    expect(detect).not.toHaveBeenCalled();
  });

  it('without a camera: clear message', async () => {
    server();
    open();
    await userEvent.click(await screen.findByRole('button', { name: 'Open the camera' }));
    expect(await screen.findByText(/cannot use the camera: type the ISBN by hand/)).toBeInTheDocument();
  });
});

describe('Continuous scan', () => {
  it('adds without interaction, only once, and Undo removes the book', async () => {
    const calls: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method || 'GET'} ${url}`;
      calls.push(key);
      if (key === 'GET /api/auth/status') return new Response(JSON.stringify({ authenticated: true }));
      if (key === 'GET /api/books') return new Response('[]');
      if (key === 'GET /api/wishlist') return new Response('[]');
      if (key === 'POST /api/books') return new Response(JSON.stringify({ status: 'saved', book: { isbn: ISBN, title: 'Mansfield Park', authors: [] } }));
      if (key === `DELETE /api/books/${ISBN}`) return new Response('{}');
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }));
    camera();
    open();
    await userEvent.click(await screen.findByRole('switch', { name: 'Continuous scan' }));
    await userEvent.dblClick(screen.getByRole('button', { name: 'Open the camera' }));
    expect(await screen.findByText('1 added')).toBeInTheDocument();
    await waitFor(() => expect(detect.mock.calls.length).toBeGreaterThan(2), { timeout: 2000 });
    expect(calls.filter((c) => c === 'POST /api/books')).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Close the camera' })).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Undo Mansfield Park' }));
    await waitFor(() => expect(calls).toContain(`DELETE /api/books/${ISBN}`));
    expect(screen.queryByText('1 added')).not.toBeInTheDocument();
  });
});

describe('Inventory', () => {
  it('marks seen ones only once, reports the unknown ISBN and writes only with «Add»', async () => {
    const calls: string[] = [];
    const OTHER = '9780141439518';
    let books: unknown[] = [
      { isbn: ISBN, title: 'Mansfield Park', authors: ['Jane Austen'] },
      { isbn: OTHER, title: 'Orgoglio e pregiudizio', authors: ['Jane Austen'] },
    ];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method || 'GET'} ${url}`;
      calls.push(key);
      if (key === 'GET /api/auth/status') return new Response(JSON.stringify({ authenticated: true }));
      if (key === 'GET /api/books') return new Response(JSON.stringify(books));
      if (key === 'POST /api/books') { const b = { isbn: '9781234567897', title: 'Nuovo', authors: [] }; books = [...books, b]; return new Response(JSON.stringify({ status: 'saved', book: b })); }
      return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
    }));
    camera();
    open();
    const sw = await screen.findByRole('switch', { name: 'Inventory' });
    expect(sw.closest('label')!.className).toContain('min-h-11');
    await userEvent.click(sw);
    await userEvent.dblClick(screen.getByRole('button', { name: 'Open the camera' }));
    expect(await screen.findByText('Seen 1 of 2')).toBeInTheDocument();
    await waitFor(() => expect(detect.mock.calls.length).toBeGreaterThan(2), { timeout: 2000 });
    expect(screen.getAllByText('Mansfield Park — Jane Austen')).toHaveLength(1);
    expect(screen.getByRole('region', { name: 'Not seen' })).toHaveTextContent('Orgoglio e pregiudizio');
    expect(calls.some((c) => c.startsWith('POST') || c.startsWith('DELETE'))).toBe(false);
    expect(calls.filter((c) => c.startsWith(`GET /api/books/`))).toHaveLength(0);

    detect.mockImplementation(async () => [{ rawValue: '9781234567897' }]);
    await screen.findByRole('button', { name: 'Add 9781234567897' });
    expect(screen.getByText('Not in library')).toBeInTheDocument();
    expect(calls.filter((c) => c === 'POST /api/books')).toHaveLength(0);
    await userEvent.dblClick(screen.getByRole('button', { name: 'Add 9781234567897' }));
    await waitFor(() => expect(calls.filter((c) => c === 'POST /api/books')).toHaveLength(1));
    expect(await screen.findByText('Seen 2 of 3')).toBeInTheDocument();
    detect.mockImplementation(async () => [{ rawValue: ISBN }]);
  });
});

describe('Light', () => {
  function lightCamera(caps: object | undefined = { torch: true, focusMode: ['continuous'] }) {
    const tracks: { stop: ReturnType<typeof vi.fn>; applyConstraints: ReturnType<typeof vi.fn>; getCapabilities?: () => object }[] = [];
    const getUserMedia = vi.fn(async () => {
      const t = { stop: vi.fn(), applyConstraints: vi.fn(async () => {}), ...(caps && { getCapabilities: () => caps }) };
      tracks.push(t);
      return { getTracks: () => [t], getVideoTracks: () => [t] };
    });
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    HTMLMediaElement.prototype.play = vi.fn(async () => {});
    return tracks;
  }
  const lit = (on: boolean) => ({ advanced: [{ torch: on, focusMode: 'continuous' }] });
  const openCamera = async () => userEvent.click(await screen.findByRole('button', { name: 'Open the camera' }));
  const light = () => screen.queryByRole('button', { name: 'Light' });

  it('switches the light on and off; aria-pressed follows', async () => {
    server();
    const tracks = lightCamera();
    open();
    expect(light()).not.toBeInTheDocument();
    await openCamera();
    const button = await screen.findByRole('button', { name: 'Light' });
    expect(button).toHaveAttribute('aria-pressed', 'false');
    expect(button.className).toContain('min-h-11');
    await userEvent.click(button);
    expect(tracks[0].applyConstraints).toHaveBeenLastCalledWith(lit(true));
    expect(button).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(button);
    expect(tracks[0].applyConstraints).toHaveBeenLastCalledWith(lit(false));
    expect(button).toHaveAttribute('aria-pressed', 'false');
  });

  it('taps while the camera is switching are ignored: button and track agree', async () => {
    server();
    const tracks = lightCamera();
    open();
    await openCamera();
    const button = await screen.findByRole('button', { name: 'Light' });
    let done = () => {};
    tracks[0].applyConstraints.mockClear();
    tracks[0].applyConstraints.mockImplementationOnce(() => new Promise<void>((r) => { done = r; }));
    await userEvent.tripleClick(button);
    expect(tracks[0].applyConstraints).toHaveBeenCalledTimes(1);
    expect(button).toHaveAttribute('aria-pressed', 'false');
    done();
    await waitFor(() => expect(button).toHaveAttribute('aria-pressed', 'true'));
  });

  it('a refused change leaves the button as it was and says so', async () => {
    server();
    const tracks = lightCamera();
    open();
    await openCamera();
    const button = await screen.findByRole('button', { name: 'Light' });
    tracks[0].applyConstraints.mockRejectedValueOnce(new Error('no'));
    await userEvent.click(button);
    expect(await screen.findByRole('alert')).toHaveTextContent('The light did not respond');
    expect(button).toHaveAttribute('aria-pressed', 'false');
  });

  it('closing the camera or leaving the screen stops the track; reopening starts off', async () => {
    server();
    const tracks = lightCamera();
    const view = open();
    await openCamera();
    await userEvent.click(await screen.findByRole('button', { name: 'Light' }));
    await userEvent.click(screen.getByRole('button', { name: 'Close the camera' }));
    expect(tracks[0].stop).toHaveBeenCalled();
    expect(light()).not.toBeInTheDocument();
    await openCamera();
    expect(await screen.findByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(screen.getByRole('button', { name: 'Light' }));
    expect(tracks[1].applyConstraints).toHaveBeenLastCalledWith(lit(true));
    view.unmount();
    expect(tracks[1].stop).toHaveBeenCalled();
  });

  it.each([['no torch', { focusMode: ['continuous'] }], ['no getCapabilities', undefined]])('%s: no button, no error', async (_, caps) => {
    server();
    lightCamera(caps ?? null as never);
    open();
    await openCamera();
    expect(await screen.findByRole('button', { name: 'Close the camera' })).toBeInTheDocument();
    expect(light()).not.toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
