import { useState } from 'react';

// Inventory session (mode on/off, the location being checked and the ISBNs seen): it survives changing screen and reloading,
// until «Start over» or sign out. Only in this browser tab, never on the server.
// location '' means the whole library.
export interface Inventory { on: boolean; seen: string[]; location: string }

const KEY = 'library.inventory';
const empty: Inventory = { on: false, seen: [], location: '' };
let memory: Inventory | null = null; // used only when sessionStorage refuses

function read(): Inventory {
  if (memory) return memory;
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Partial<Inventory> | null;
    if (v && Array.isArray(v.seen)) return { on: v.on === true, seen: v.seen.filter((i) => typeof i === 'string'), location: typeof v.location === 'string' ? v.location : '' };
  } catch { /* unreadable: start empty */ }
  return empty;
}

function write(v: Inventory) {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(v));
    memory = null;
  } catch { memory = v; }
}

export function clearInventory() {
  memory = null;
  try { sessionStorage.removeItem(KEY); } catch { /* nothing was saved there */ }
}

export function useInventory() {
  const [inventory, setInventory] = useState(read);
  // Saved at once, not on render: a read right before leaving the screen is not lost.
  const update = (change: (v: Inventory) => Inventory) => {
    const next = change(read());
    write(next);
    setInventory(next);
  };
  return [inventory, update] as const;
}
