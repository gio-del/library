import { Dialog, DropdownMenu } from 'radix-ui';
import { ArchiveRestore, ChartNoAxesColumn, Check, Download, EllipsisVertical, Heart, X, Library, LibraryBig, LogOut, NotebookPen, RefreshCw, ScanBarcode, Smartphone, Tags, Upload, type LucideIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { api } from '../lib/api';
import { cn } from '../lib/cn';
import type { Book } from '../lib/types';
import { useAuth } from '../state/auth';
import { useBooks } from '../state/books';
import { phoneListOn, setPhoneList, syncPhoneList } from '../state/phoneList';
import { useLock } from '../hooks/useLock';
import { useCompleteMissing } from '../hooks/useCompleteMissing';
import { CompleteSheet } from './CompleteSheet';
import { CoversSheet, downloadFile, coversUrl, type CoversInfo } from './CoversSheet';
import { Ornament } from './Ornament';
import { Confirm } from './Confirm';
import { useToast } from './Toast';

const TABS: [string, string, LucideIcon][] = [['/libreria', 'Library', Library], ['/scansiona', 'Scan', ScanBarcode], ['/note', 'Notes', NotebookPen]];

export function BottomNav() {
  return (
    <nav aria-label="Sections" className="fixed inset-x-0 bottom-0 z-30 border-t border-lilac/60 bg-paper pb-[env(safe-area-inset-bottom)]">
      <ul className="m-0 mx-auto flex max-w-2xl list-none p-0">
        {TABS.map(([to, label, Icon]) => (
          <li key={to} className="flex-1">
            <NavLink to={to} className={({ isActive }) => cn('flex min-h-16 flex-col items-center justify-center gap-0.5 text-xs font-medium', isActive ? 'text-title' : 'text-muted')}>
              {({ isActive }) => (
                <>
                  <span className={cn('flex h-8 w-16 items-center justify-center rounded-full', isActive && 'bg-lilac-soft')}><Icon aria-hidden className={cn('size-6', isActive && 'stroke-[2.4]')} /></span>
                  {label}
                </>
              )}
            </NavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}


// outcome of notes and goal on import; absent = the file has none or they are already identical
type Restore = 'restored' | 'kept' | 'failed';
const NOTES_MSG: Record<Restore, string> = { restored: 'notes restored', kept: 'notes already present, not touched', failed: 'notes not restored' };
const GOAL_MSG: Record<Restore, string> = { restored: 'goal restored', kept: 'goal already set, not touched', failed: 'goal not restored' };

export function TopBar({ onNotesRestored }: { onNotesRestored(): void }) {
  const { logout } = useAuth();
  const { load, setAll } = useBooks();
  const { toast } = useToast();
  const lock = useLock();
  const { pathname } = useLocation();
  const title = TABS.find(([to]) => to === pathname)?.[1] ?? 'Library';
  const [ask, setAsk] = useState<'classify' | null>(null);
  const complete = useCompleteMissing();
  const [completeOpen, setCompleteOpen] = useState(false);
  const missing = complete.pending;
  const fileInput = useRef<HTMLInputElement>(null);
  const [covers, setCovers] = useState<CoversInfo | null>(null);

  // one file and nothing to report: download it at once; otherwise the sheet lists files and problems
  async function exportCovers() {
    await lock('manage', async () => {
      toast('Preparing the covers…');
      try {
        const r = await api<CoversInfo>('GET', '/api/books/export?format=covers&info');
        const total = r.parts.reduce((a, n) => a + n, 0);
        if (r.parts.length > 1 || r.unreadable.length) { setCovers(r); return; }
        if (!total) { toast('No covers to export: only covers you added yourself are saved'); return; }
        downloadFile(coversUrl(1));
        toast(`Downloading ${total} ${total === 1 ? 'cover' : 'covers'} in 1 file`);
      } catch (e) { toast((e as Error).message, true); }
    });
  }

  async function importFile(file: File | undefined) {
    if (!file) return;
    await lock('manage', async () => {
      toast('Importing books…');
      try {
        let data: unknown;
        try { data = JSON.parse(await file.text()); } catch { throw new Error('The file is not valid JSON'); }
        const r = await api<{ added: number; skipped: number; invalid: number; wishlistAdded?: number; covers?: number; notes?: Restore; goal?: Restore }>('POST', '/api/books/import', data);
        await load();
        if (r.notes === 'restored') onNotesRestored();
        if (r.covers !== undefined) { toast(`Restored ${r.covers} ${r.covers === 1 ? 'cover' : 'covers'}, skipped ${r.skipped}`); return; }
        toast(`Added ${r.added} books, skipped ${r.skipped}${r.wishlistAdded ? `, ${r.wishlistAdded} ${r.wishlistAdded === 1 ? 'wish' : 'wishes'}` : ''}${r.invalid ? `, invalid ${r.invalid}` : ''}${r.notes ? `, ${NOTES_MSG[r.notes]}` : ''}${r.goal ? `, ${GOAL_MSG[r.goal]}` : ''}`);
      } catch (e) { toast((e as Error).message, true); }
    });
  }

  const [keep, setKeep] = useState(phoneListOn);
  async function keepList(on: boolean) {
    if (!setPhoneList(on)) { toast('This phone does not allow saving the list', true); return; }
    setKeep(on);
    if (!on) { toast('List removed from this phone'); return; }
    try {
      await syncPhoneList();
      toast('List saved on this phone');
    } catch { toast('List not saved yet: it will be the next time you open the app', true); }
  }

  async function run() {
    await lock('manage', async () => {
      toast('Re-reading genres…');
      try {
        const r = await api<{ books: Book[]; changed: number }>('POST', '/api/books/classify');
        setAll(r.books);
        toast(`Genres updated on ${r.changed} books`);
      } catch (e) { toast((e as Error).message, true); }
    });
  }

  const item = 'flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-3 text-ink outline-none data-[highlighted]:bg-lilac-soft';
  return (
    <header className="sticky top-0 z-20 flex items-center gap-2 border-b-[3px] border-gold bg-plum px-4 pb-2 pt-[calc(.5rem+env(safe-area-inset-top))] text-white">
      <Dialog.Root>
        <Dialog.Trigger aria-label="Show the logo enlarged" className="flex size-11 shrink-0 items-center justify-center rounded-full">
          <img src="/emblem.png" alt="" className="size-11 rounded-full bg-cream p-[3px]" />
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-40 bg-scrim/70 motion-safe:animate-[fade-in_.2s_ease-out]" />
          <Dialog.Content aria-describedby={undefined} className="fixed left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2 rounded-3xl bg-cream p-4 shadow-[0_0_60px_20px_rgb(0_0_0/.55)] motion-safe:animate-[fade-in_.2s_ease-out]">
            <Dialog.Title className="sr-only">Library logo</Dialog.Title>
            <img src="/emblem.png" alt="Library logo" className="size-[min(80vw,24rem)] object-contain" />
            <Dialog.Close aria-label="Close" className="absolute -right-2 -top-2 flex size-11 items-center justify-center rounded-full border-2 border-gold bg-plum text-white shadow-lg"><X aria-hidden /></Dialog.Close>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      <Link to="/libreria" aria-label="Back to the Library" onClick={() => window.scrollTo({ top: 0 })} className="mr-auto flex min-h-11 items-center">
        <h1 className="font-script text-[1.7rem] font-semibold tracking-wide text-gold">{title}</h1>
      </Link>
      <DropdownMenu.Root>
        <DropdownMenu.Trigger aria-label="More" className="flex size-11 items-center justify-center rounded-full text-white data-[state=open]:bg-plum-2"><EllipsisVertical aria-hidden /></DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <DropdownMenu.Content align="end" sideOffset={6} className="z-50 max-h-(--radix-dropdown-menu-content-available-height) min-w-60 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-xl bg-paper p-1.5 shadow-xl">
            <DropdownMenu.Label className="px-3 pb-1 pt-2 text-xs font-semibold uppercase tracking-wide text-muted">Manage</DropdownMenu.Label>
            <DropdownMenu.Item className={item} asChild><Link to="/statistiche"><ChartNoAxesColumn aria-hidden className="size-5 text-title" />Statistics</Link></DropdownMenu.Item>
            <DropdownMenu.Item className={item} asChild><Link to="/serie"><LibraryBig aria-hidden className="size-5 text-title" />Series</Link></DropdownMenu.Item>
            <DropdownMenu.Item className={item} asChild><Link to="/desideri"><Heart aria-hidden className="size-5 text-title" />Wishlist</Link></DropdownMenu.Item>
            <DropdownMenu.Item className={item} asChild><Link to="/recupera"><ArchiveRestore aria-hidden className="size-5 text-title" />Recover deleted books</Link></DropdownMenu.Item>
            <DropdownMenu.Item className={item} onSelect={() => setAsk('classify')}><Tags aria-hidden className="size-5 text-title" />Re-read genres</DropdownMenu.Item>
            <DropdownMenu.Item className={item} disabled={missing === 0} onSelect={() => setCompleteOpen(true)}><RefreshCw aria-hidden className="size-5 text-title" />Complete missing data<span className={missing > 0 ? 'ml-auto rounded-full bg-gold px-2 text-xs font-semibold text-title' : 'ml-auto text-xs text-muted'}>{missing > 0 ? missing : 'no incomplete books'}</span></DropdownMenu.Item>
            <DropdownMenu.Item className={item} asChild><a href="/api/books/export?format=json" download><Download aria-hidden className="size-5 text-title" />Export (JSON)</a></DropdownMenu.Item>
            <DropdownMenu.Item className={item} asChild><a href="/api/books/export?format=csv" download><Download aria-hidden className="size-5 text-title" />Export (CSV)</a></DropdownMenu.Item>
            <DropdownMenu.Item className={item} onSelect={() => void exportCovers()}><Download aria-hidden className="size-5 text-title" />Export covers</DropdownMenu.Item>
            <DropdownMenu.Item className={item} onSelect={() => fileInput.current?.click()}><Upload aria-hidden className="size-5 text-title" />Import</DropdownMenu.Item>
            <DropdownMenu.Separator className="my-1.5 h-px bg-lilac/60" />
            <DropdownMenu.CheckboxItem className={cn(item, 'py-1.5')} checked={keep} onCheckedChange={(on) => void keepList(on)}>
              <Smartphone aria-hidden className="size-5 shrink-0 text-title" />
              <span className="flex-1">Keep a list on this phone<span className="block text-xs text-muted">To search it when the server is unreachable</span></span>
              <span aria-hidden className={cn('flex size-6 shrink-0 items-center justify-center rounded-md border-2', keep ? 'border-blue bg-blue text-white' : 'border-muted')}>{keep && <Check className="size-4" />}</span>
            </DropdownMenu.CheckboxItem>
            <DropdownMenu.Item className={item} onSelect={() => void logout()}><LogOut aria-hidden className="size-5 text-title" />Sign out</DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      <input ref={fileInput} type="file" accept="application/json,.json" aria-label="File to import" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; void importFile(f); }} />
      <Confirm open={ask === 'classify'} onOpenChange={(o) => !o && setAsk(null)} title="Re-read genres?" action="Re-read genres" onConfirm={() => void run()}>
        I look up the genre of every book again. The ones you corrected by hand are not touched.
      </Confirm>
      <CoversSheet info={covers} onClose={() => setCovers(null)} />
      <CompleteSheet open={completeOpen} onOpenChange={setCompleteOpen} c={complete} />
    </header>
  );
}

export function Layout() {
  // changes after an import that restores the notes: the Notes page, if open, reloads them
  const [version, setVersion] = useState(0);
  return (
    <div className="min-h-dvh pb-[calc(5.25rem+env(safe-area-inset-bottom))]">
      <TopBar onNotesRestored={() => setVersion((v) => v + 1)} />
      <Ornament />
      <main key={version} className="mx-auto max-w-2xl px-4 py-4"><Outlet /></main>
      <BottomNav />
    </div>
  );
}
