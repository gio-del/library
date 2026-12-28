'use strict';

// Lowercase without accents: the folding of the text search.
const fold = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

// Comparison key: folded, punctuation and extra spaces ignored.
const key = (s) => fold(s).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

// «Jane Austen» and «Austen, Jane» -> «austen».
const surname = (name) => key(String(name || '').split(',')[0]).split(' ').pop();

// Owned books (other ISBN) with the same whole title; if both have authors, at least one surname in common.
function findSameTitle(books, { isbn, title, authors }) {
  const wanted = key(title);
  if (!wanted) return [];
  const surnames = new Set((authors || []).map(surname).filter(Boolean));
  return books.filter((b) => {
    if (b.isbn === isbn || key(b.title) !== wanted) return false;
    const theirs = (b.authors || []).map(surname).filter(Boolean);
    return !surnames.size || !theirs.length || theirs.some((s) => surnames.has(s));
  });
}

module.exports = { fold, findSameTitle };
