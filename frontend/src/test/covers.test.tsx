import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../App';
import { AuthProvider } from '../state/auth';

function server(info: { parts: number[]; unreadable: string[] }) {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    const ok = (b: unknown) => new Response(JSON.stringify(b));
    if (url === '/api/auth/status') return ok({ authenticated: true });
    if (url === '/api/books') return ok([]);
    if (url === '/api/books/export?format=covers&info') return ok(info);
    return new Response(JSON.stringify({ error: 'Not found' }), { status: 404 });
  }));
  const downloads: string[] = [];
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { downloads.push(this.getAttribute('href')!); });
  return downloads;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function exportCovers() {
  render(<MemoryRouter initialEntries={['/libreria']}><AuthProvider><App /></AuthProvider></MemoryRouter>);
  await userEvent.click(await screen.findByRole('button', { name: 'More' }));
  await userEvent.click(screen.getByRole('menuitem', { name: 'Export covers' }));
}

describe.each([360, 390])('covers export at %i px', (w) => {
  beforeEach(() => { window.innerWidth = w; });

  it('downloads a single file at once', async () => {
    const downloads = server({ parts: [4], unreadable: [] });
    await exportCovers();
    expect(await screen.findByText('Downloading 4 covers in 1 file')).toBeInTheDocument();
    expect(downloads).toEqual(['/api/books/export?format=covers&part=1']);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('lists every file to tap, with the totals and the covers left out', async () => {
    server({ parts: [3, 2], unreadable: ['Emma'] });
    await exportCovers();
    const sheet = await screen.findByRole('dialog', { name: 'Export covers' });
    expect(within(sheet).getByText('5 covers in 2 files')).toBeInTheDocument();
    expect(within(sheet).getByText('1 cover could not be read and is not in the backup')).toBeInTheDocument();
    expect(within(sheet).getByText('Emma')).toBeInTheDocument();
    const second = within(sheet).getByRole('link', { name: /File 2 of 2/ });
    expect(second).toHaveAttribute('href', '/api/books/export?format=covers&part=2');
    expect(second.className).toContain('min-h-12');
    await userEvent.dblClick(second);
    expect(second).toHaveTextContent('tapped');
    expect(within(sheet).getByRole('link', { name: /File 1 of 2/ })).not.toHaveTextContent('tapped');
  });

  it('says when there is nothing to export', async () => {
    const downloads = server({ parts: [], unreadable: [] });
    await exportCovers();
    expect(await screen.findByText(/No covers to export/)).toBeInTheDocument();
    expect(downloads).toEqual([]);
  });
});
