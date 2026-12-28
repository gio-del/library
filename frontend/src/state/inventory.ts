import { useState } from 'react';

// Inventory session (mode on/off, the location being checked, the ISBNs seen and the books ticked by hand): it survives changing screen and reloading,
// until «Start over» or sign out. Only in this browser tab, never on the server.
// location '' means the whole library.
// seen: read by the camera; ticked: marked «It's here» by hand, kept apart so only those can be undone.
export interface Inventory { on: boolean; seen: string[]; ticked: string[]; location: string }

const KEY = 'library.inventory';
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((i): i is string => typeof i === 'string') : []);
const empty: Inventory = { on: false, seen: [], ticked: [], location: '' };
let memory: Inventory | null = null; // used only when sessionStorage refuses

function read(): Inventory {
  if (memory) return memory;
  try {
    const v = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') as Partial<Inventory> | null;
    if (v && Array.isArray(v.seen)) return { on: v.on === true, seen: strings(v.seen), ticked: strings(v.ticked), location: typeof v.location === 'string' ? v.location : '' };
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
