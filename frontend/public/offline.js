'use strict';
// Search in the copy of the list saved by the app (frontend/src/state/phoneList.ts, same key). Read only; texts only with textContent.
document.getElementById('retry').addEventListener('click', () => location.reload());

(() => {
  const MAX = 50;
  let copy = null;
  try { copy = JSON.parse(localStorage.getItem('library.phoneList.copy')); } catch { /* unreadable: no search */ }
  if (!copy || !Array.isArray(copy.books) || !Array.isArray(copy.wishes)) return;

  // ignores case, accents and the phone's curly apostrophes
  const fold = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').replace(/[‘’]/g, "'").toLowerCase();

  // An ISBN typed with hyphens or spaces, or as ISBN-10, becomes the digits of the ISBN-13.
  function isbnQuery(q) {
    if (!/^[\d\s-]+x?$/i.test(q)) return '';
    const d = q.replace(/[\s-]/g, '').toLowerCase();
    if (d.length !== 10) return d;
    const body = `978${d.slice(0, 9)}`;
    const sum = [...body].reduce((n, c, i) => n + Number(c) * (i % 2 ? 3 : 1), 0);
    return body + ((10 - (sum % 10)) % 10);
  }

  const owned = new Set(copy.books.map((b) => b.isbn).filter(Boolean));
  // a wish bought since the last download appears once, as owned
  const items = [
    ...copy.books.map((b) => ({ ...b, where: 'In your library' })),
    ...copy.wishes.filter((w) => !owned.has(w.isbn)).map((w) => ({ ...w, where: 'On your wishlist', wish: true })),
  ].map((i) => ({ ...i, text: fold(`${i.title} ${i.authors.join(' ')}`) }))
    .sort((a, b) => a.title.localeCompare(b.title, 'en', { numeric: true }));

  const date = new Date(copy.updated).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const input = document.getElementById('q');
  const status = document.getElementById('status');
  const list = document.getElementById('results');

  function line(tag, className, text) {
    const el = document.createElement(tag);
    el.className = className;
    el.textContent = text;
    return el;
  }

  function search() {
    const q = input.value.trim();
    const words = fold(q).split(/\s+/).filter(Boolean);
    const isbn = isbnQuery(q);
    const found = q ? items.filter((i) => (isbn && i.isbn.includes(isbn)) || words.every((w) => i.text.includes(w))) : [];
    list.replaceChildren(...found.slice(0, MAX).map((i) => {
      const li = document.createElement('li');
      li.append(line('strong', 'title', i.title || i.isbn || 'Untitled'));
      if (i.authors.length) li.append(line('span', 'detail', i.authors.join(', ')));
      if (i.isbn) li.append(line('span', 'detail', `ISBN ${i.isbn}`));
      li.append(line('span', i.wish ? 'where wish' : 'where', i.where));
      return li;
    }));
    if (!q) status.textContent = `${copy.books.length} in your library, ${copy.wishes.length} on your wishlist.`;
    else if (!found.length) status.textContent = 'Not in this list. A book added after that date is not here.';
    else if (found.length > MAX) status.textContent = `${found.length} results, the first ${MAX} shown: type more to narrow them.`;
    else status.textContent = `${found.length} ${found.length === 1 ? 'result' : 'results'}`;
  }

  document.getElementById('updated').textContent = `List updated on ${date}`;
  document.getElementById('search').hidden = false;
  input.addEventListener('input', search);
  search();
})();
