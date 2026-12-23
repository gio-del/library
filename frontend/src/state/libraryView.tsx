import { createContext, useContext, useRef, type ReactNode } from 'react';
import type { ReadFilter, SortOrder } from '../lib/books';

// Library filters, search, order and position: they live above the routes, in memory only
// (lost on closing or reloading the app) and apply to the history entry `key` they were saved in.
export type LibraryView = {
  key: string;
  state: ReadFilter; genre: string; series: string; location: string; language: string; publisher: string; author: string;
  incomplete: boolean; minRating: number; order: SortOrder; query: string;
  scrollY: number;
};

type Store = { current: LibraryView | null };
const Ctx = createContext<Store>({ current: null });

export function LibraryViewProvider({ children }: { children: ReactNode }) {
  const ref = useRef<LibraryView | null>(null);
  return <Ctx.Provider value={ref}>{children}</Ctx.Provider>;
}

export const useLibraryView = () => useContext(Ctx);
