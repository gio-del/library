export interface Book {
  isbn: string;
  title?: string;
  authors: string[];
  publisher?: string;
  year?: string | number;
  edition?: string;
  series?: string;
  seriesNo?: number;
  pages?: string | number;
  language?: string;
  detailsChecked?: boolean;
  notes?: string;
  location?: string;
  genres?: string[];
  cover?: string | null;
  read?: boolean;
  rating?: number;
  readAt?: string;
  lookup?: string;
  source?: string;
  added?: string;
}

/** An owned book with the same title as a looked-up one, under another ISBN. */
export interface SameTitle { isbn: string; title: string; publisher: string; year: string | number; edition: string }

export interface NotesVersion { text: string; updated?: string }

export interface Candidate {
  isbn: string;
  title: string;
  authors: string[];
  publisher: string;
  year: string;
  pages: string;
  language: string;
  source: string;
}

export interface WishItem {
  isbn: string;
  title?: string;
  authors: string[];
  cover?: string | null;
  added?: string;
}
