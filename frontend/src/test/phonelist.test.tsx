import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { App } from '../App';
import { AuthProvider } from '../state/auth';
import offlineHtml from '../../public/offline.html?raw';
import offlineJs from '../../public/offline.js?raw';

const FLAG = 'library.phoneList';
const COPY = 'library.phoneList.copy';
const BOOKS = [
  { isbn: '9780306406157', title: 'Città invisibili', authors: ['Italo Calvino'], notes: 'secret', rating: 5, cover: 'x.jpg' },
  { isbn: 'm0123456789ab', title: '<img src=x onerror=alert(1)>', authors: [] },
];
const WISHES = [{ isbn: '9780141439518', title: 'Emma', authors: ['Jane Austen'], cover: null }];
let session = true;
let expired = false;

function server() {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const key = `${init?.method || 'GET'} ${url}`;
    calls.push(key);
    const ok = (b: unknown) => new Response(JSON.stringify(b));
    if (key === 'GET /api/auth/status') return ok({ authenticated: session });
    if (key === 'POST /api/logout') return ok({});
    if (expired) return new Response('{}', { status: 401 });
    if (key === 'GET /api/books') return ok(BOOKS);
    if (key === 'GET /api/wishlist') return ok(WISHES);
    return new Response('{}', { status: 404 });
  }));
  return calls;
}

beforeEach(() => { session = true; expired = false; });
afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); });

const open = () => render(<MemoryRouter initialEntries={['/libreria']}><AuthProvider><App /></AuthProvider></MemoryRouter>);
async function menu() {
  await userEvent.click(await screen.findByRole('button', { name: 'More' }));
  return screen.findByRole('menuitemcheckbox', { name: /Keep a list on this phone/ });
}
const saved = () => JSON.parse(localStorage.getItem(COPY)!);

describe.each([360, 390])('list kept on the phone at %i px', (w) => {
  beforeEach(() => { window.innerWidth = w; });

  it('is off by default and stores nothing about the books', async () => {
    const calls = server();
    open();
    expect(await menu()).not.toBeChecked();
    expect(localStorage.getItem(COPY)).toBeNull();
    expect(localStorage.getItem(FLAG)).toBeNull();
    expect(calls).not.toContain('GET /api/wishlist');
  });

  it('switching on saves only the minimal fields, switching off erases them', async () => {
    server();
    open();
    await userEvent.click(await menu());
    await screen.findByText('List saved on this phone');
    expect(saved().books[0]).toEqual({ isbn: '9780306406157', title: 'Città invisibili', authors: ['Italo Calvino'] });
    expect(saved().books[1].isbn).toBe('');
    expect(saved().wishes).toEqual([{ isbn: '9780141439518', title: 'Emma', authors: ['Jane Austen'] }]);
    const item = await menu();
    expect(item).toBeChecked();
    await userEvent.click(item);
    await screen.findByText('List removed from this phone');
    expect(localStorage.getItem(COPY)).toBeNull();
    expect(localStorage.getItem(FLAG)).toBeNull();
  });
});

it('is downloaded again when the app opens', async () => {
  localStorage.setItem(FLAG, '1');
  server();
  open();
  await waitFor(() => expect(saved().books).toHaveLength(2));
});

it('sign out erases the copy', async () => {
  localStorage.setItem(FLAG, '1');
  server();
  open();
  await waitFor(() => expect(localStorage.getItem(COPY)).not.toBeNull());
  await menu();
  await userEvent.click(screen.getByRole('menuitem', { name: 'Sign out' }));
  await screen.findByRole('button', { name: 'Sign in' });
  expect(localStorage.getItem(COPY)).toBeNull();
});

it.each([['a 401', () => { expired = true; }], ['an expired session', () => { session = false; }]])('%s erases the copy', async (_, end) => {
  localStorage.setItem(FLAG, '1');
  localStorage.setItem(COPY, '{"updated":0,"books":[],"wishes":[]}');
  end();
  server();
  open();
  await screen.findByRole('button', { name: 'Sign in' });
  expect(localStorage.getItem(COPY)).toBeNull();
});

it('a server that does not answer leaves the copy', async () => {
  localStorage.setItem(COPY, '{"updated":0,"books":[],"wishes":[]}');
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('offline'); }));
  open();
  await screen.findByRole('button', { name: 'Sign in' });
  expect(localStorage.getItem(COPY)).not.toBeNull();
});

describe.each([360, 390])('offline page at %i px', (w) => {
  function page() {
    window.innerWidth = w;
    document.body.innerHTML = new DOMParser().parseFromString(offlineHtml, 'text/html').body.innerHTML;
    new Function(offlineJs)();
  }
  const copy = () => localStorage.setItem(COPY, JSON.stringify({
    updated: new Date(2026, 11, 3, 12).getTime(),
    books: BOOKS.map(({ isbn, title, authors }) => ({ isbn, title, authors })),
    wishes: [...WISHES, { isbn: '9780306406157', title: 'Città invisibili', authors: [] }],
  }));
  const type = (value: string) => fireEvent.input(document.getElementById('q')!, { target: { value } });
  const results = () => [...document.querySelectorAll('li')].map((li) => li.textContent);
  afterEach(() => { document.body.innerHTML = ''; });

  it('offers no search without a copy', () => {
    page();
    expect(document.getElementById('search')).not.toBeVisible();
  });

  it('finds by title, author and ISBN, ignoring case and accents', () => {
    copy();
    page();
    expect(screen.getByText('List updated on 3 December 2026')).toBeVisible();
    for (const q of ['citta', 'CITTÀ invis', 'calvino', '978-0-306-40615-7', '0306406152', '406157']) {
      type(q);
      expect(results(), q).toHaveLength(1);
      expect(results()[0]).toContain('In your library');
    }
    type('austen');
    expect(results()).toEqual(['EmmaJane AustenISBN 9780141439518On your wishlist']);
    type('tolstoy');
    expect(results()).toEqual([]);
    expect(screen.getByRole('status')).toHaveTextContent('Not in this list');
  });

  it('writes titles as text', () => {
    copy();
    page();
    type('onerror');
    expect(document.querySelector('li img')).toBeNull();
    expect(results()[0]).toContain('<img src=x onerror=alert(1)>');
  });
});
