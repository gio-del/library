import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../App';
import { AuthProvider } from '../state/auth';

vi.mock('../lib/api', async (orig) => ({ ...(await orig<typeof import('../lib/api')>()), toJpeg: async (b: Blob) => b }));

const BOOK = { isbn: '9780306406157', title: '', authors: [], publisher: 'Mio editore', genres: ['Narrativa'], cover: 'a.jpg' };
const READ = { title: 'Il nome della rosa', subtitle: '', authors: ['Umberto Eco'], publisher: 'Bompiani', language: 'it', confidence: {} };

function server(opts: { coverRead?: boolean; read?: () => Promise<Response> } = {}) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method || 'GET'} ${url}`;
    calls.push(key);
    if (key === 'GET /api/auth/status') return new Response(JSON.stringify({ authenticated: true, coverRead: opts.coverRead ?? true }));
    if (key === 'GET /api/books') return new Response(JSON.stringify([BOOK]));
    if (key === 'GET /covers/a.jpg') return new Response('jpeg');
    if (key === 'POST /api/cover-read') return opts.read ? opts.read() : new Response(JSON.stringify(READ));
    return new Response(JSON.stringify({ error: 'Non trovato' }), { status: 404 });
  }));
  return calls;
}

const open = (path: string) => render(<MemoryRouter initialEntries={[path]}><AuthProvider><App /></AuthProvider></MemoryRouter>);
const pick = async (container: HTMLElement) => {
  await userEvent.upload(container.querySelector('input[type=file]') as HTMLInputElement, new File([new Uint8Array([0xff, 0xd8, 0xff])], 'c.jpg', { type: 'image/jpeg' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Use the photo' }));
};

beforeEach(() => {
  globalThis.createImageBitmap = vi.fn(async () => ({ width: 400, height: 600 })) as never;
  URL.createObjectURL = vi.fn(() => 'blob:x'); URL.revokeObjectURL = vi.fn();
  HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ drawImage: vi.fn(), translate: vi.fn(), rotate: vi.fn() })) as never;
  HTMLCanvasElement.prototype.toBlob = vi.fn((cb: BlobCallback) => cb(new Blob(['x'], { type: 'image/jpeg' }))) as never;
  Element.prototype.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, width: 200, height: 300, right: 200, bottom: 300, toJSON() {} });
});

afterEach(() => vi.unstubAllGlobals());

describe('lettura dalla foto', () => {
  it('nel modulo a mano il pulsante compare solo con una copertina e riempie solo i campi vuoti', async () => {
    const calls = server();
    const { container } = open('/scansiona/manuale');
    await screen.findByLabelText('Title (required)');
    expect(screen.queryByRole('button', { name: 'Read data from photo' })).not.toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Publisher'), 'Il mio');
    await pick(container);
    await userEvent.click(await screen.findByRole('button', { name: 'Read data from photo' }));
    expect(await screen.findByLabelText('Title (required) (from photo)')).toHaveValue('Il nome della rosa');
    expect(screen.getByLabelText('Authors (comma separated) (from photo)')).toHaveValue('Umberto Eco');
    expect(screen.getByLabelText('Publisher')).toHaveValue('Il mio'); // già compilato: intatto
    expect(screen.getByText(/Check and press «Save»/)).toBeInTheDocument();
    expect(calls.some((c) => c.startsWith('POST /api/books'))).toBe(false); // non salva da solo
  });

  it('tocchi ripetuti sul pulsante fanno una sola richiesta', async () => {
    let release: (r: Response) => void = () => {};
    const calls = server({ read: () => new Promise<Response>((r) => { release = r; }) });
    const { container } = open('/scansiona/manuale');
    await screen.findByLabelText('Title (required)');
    await pick(container);
    const btn = await screen.findByRole('button', { name: 'Read data from photo' });
    await userEvent.dblClick(btn);
    await userEvent.click(btn);
    expect(await screen.findByRole('button', { name: 'Reading the cover…' })).toBeDisabled();
    release(new Response(JSON.stringify(READ)));
    await screen.findByLabelText('Title (required) (from photo)');
    expect(calls.filter((c) => c === 'POST /api/cover-read')).toHaveLength(1);
  });

  it('mostra gli errori in italiano', async () => {
    server({ read: async () => new Response(JSON.stringify({ error: 'La lettura ha impiegato troppo tempo' }), { status: 504 }) });
    const { container } = open('/scansiona/manuale');
    await screen.findByLabelText('Title (required)');
    await pick(container);
    await userEvent.click(await screen.findByRole('button', { name: 'Read data from photo' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The reading took too long');
    expect(screen.getByLabelText('Title (required)')).toHaveValue('');
  });

  it('senza la funzione attiva il pulsante non c’è', async () => {
    server({ coverRead: false });
    const { container } = open('/scansiona/manuale');
    await screen.findByLabelText('Title (required)');
    await pick(container);
    await screen.findByText(/Cover: c\.jpg/);
    expect(screen.queryByRole('button', { name: 'Read data from photo' })).not.toBeInTheDocument();
  });

  it('nella scheda, in modifica, riempie solo i campi vuoti', async () => {
    const calls = server();
    open('/book/9780306406157');
    expect(screen.queryByRole('button', { name: 'Read data from photo' })).not.toBeInTheDocument();
    await userEvent.click(await screen.findByRole('button', { name: /Edit/ }));
    await userEvent.click(await screen.findByRole('button', { name: 'Read data from photo' }));
    await waitFor(() => expect(screen.getByLabelText('Title (from photo)')).toHaveValue('Il nome della rosa'));
    expect(screen.getByLabelText('Publisher')).toHaveValue('Mio editore');
    expect(screen.getByText(/title, authors, language/)).toBeInTheDocument();
    expect(calls.some((c) => c.startsWith('PATCH'))).toBe(false);
  });
});
