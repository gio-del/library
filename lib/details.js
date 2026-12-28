'use strict';

// Language and page count as the sources give them, turned into the values the app saves.

// Open Library (MARC, ISO 639-2) and Google Books (ISO 639-1) codes; an unknown code gives ''.
const LANGS = {
  ita: 'Italiano', eng: 'Inglese', fre: 'Francese', fra: 'Francese', ger: 'Tedesco', deu: 'Tedesco', spa: 'Spagnolo', por: 'Portoghese', lat: 'Latino',
  it: 'Italiano', en: 'Inglese', fr: 'Francese', de: 'Tedesco', es: 'Spagnolo', pt: 'Portoghese', la: 'Latino',
};

const languageName = (code) => {
  const c = typeof code === 'string' ? code.slice(0, 10).toLowerCase() : '';
  return Object.hasOwn(LANGS, c) ? LANGS[c] : '';
};

const pageCount = (v) => (Number.isInteger(v) && v > 0 && v < 10000 ? String(v) : '');

module.exports = { languageName, pageCount };
