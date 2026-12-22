import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../App';
import { AuthProvider } from '../state/auth';
import type { WishItem } from '../lib/types';
import manifest from '../../public/manifest.webmanifest?raw';

const DUNE: WishItem = { isbn: '9780306406157', title: 'Dune', authors: ['Frank Herbert'], cover: null };
const LINK = 'https://www.amazon.it/dp/0306406152';

function server({ authenticated = true, error = '' } = {}) {
  let list: WishItem[] = [];
  const sent: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method || 'GET'} ${url}`;
    const ok = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status });
    if (key === 'GET /api/auth/status') return ok({ authenticated });
    if (key === 'POST /api/login') return ok({ ok: true });
    if (key === 'GET /api/books') return ok([]);
    if (key === 'GET /api/wishlist') return ok(list);
    if (key === 'POST /api/wishlist/amazon') {
      sent.push((JSON.parse(String(init?.body)) as { text: string }).text);
      if (error) return ok({ error }, 400);
      list = [DUNE];
      return ok({ status: 'saved', item: DUNE }, 201);
    }
    return ok({}, 404);
  }));
  return sent;
}
const open = (path = '/desideri') => render(<MemoryRouter initialEntries={[path]}><AuthProvider><App /></AuthProvider></MemoryRouter>);
const shared = `/desideri?${new URLSearchParams({ title: 'Dune', text: `Guarda ${LINK}` })}`;
afterEach(() => vi.unstubAllGlobals());

it('il manifest offre «Condividi → Libreria» con i parametri letti dai Desideri', () => {
  expect((JSON.parse(manifest) as { share_target: unknown }).share_target).toEqual({ action: '/desideri', method: 'GET', params: { title: 'title', text: 'text', url: 'url' } });
});

describe.each([360, 390])('desideri da un link di Amazon a %i px', (w) => {
  beforeEach(() => { window.innerWidth = w; });

  it('incolla e tocca due volte: una sola richiesta, il libro compare', async () => {
    const sent = server();
    open();
    await userEvent.type(await screen.findByLabelText('Incolla il link di Amazon'), LINK);
    const add = screen.getByRole('button', { name: 'Aggiungi ai desideri' });
    expect(add.className).toContain('min-h-11');
    await userEvent.dblClick(add);
    await screen.findByRole('listitem');
    expect(sent).toEqual([LINK]);
    expect((screen.getByLabelText('Incolla il link di Amazon') as HTMLInputElement).value).toBe('');
  });

  it('link rifiutato: messaggio sotto il campo, nessun desiderio', async () => {
    server({ error: 'Non è un link di Amazon' });
    open();
    await userEvent.type(await screen.findByLabelText('Incolla il link di Amazon'), 'ciao');
    await userEvent.click(screen.getByRole('button', { name: 'Aggiungi ai desideri' }));
    await screen.findByText('Non è un link di Amazon');
    expect(screen.queryByRole('listitem')).toBeNull();
  });

  it('condivisione ricevuta: aggiunge subito, una volta sola', async () => {
    const sent = server();
    open(shared);
    await screen.findByText('Aggiunto ai desideri');
    await screen.findByRole('listitem');
    expect(sent).toEqual([`Dune Guarda ${LINK}`]);
  });

  it('condivisione senza sessione: prima il login, poi il libro entra', async () => {
    const sent = server({ authenticated: false });
    open(shared);
    await userEvent.type(await screen.findByLabelText('Password'), 'x');
    expect(sent).toEqual([]);
    await userEvent.click(screen.getByRole('button', { name: 'Accedi' }));
    await screen.findByText('Aggiunto ai desideri');
    expect(sent).toEqual([`Dune Guarda ${LINK}`]);
  });
});
