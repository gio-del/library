# library

Scan the barcode (ISBN) of your books with your phone and keep a virtual library. Node 22, backend without npm dependencies; React + Vite frontend in `frontend/` (`./ci` builds it into `public/`). Book data comes from three sources, queried by the server in this order: [Open Library](https://openlibrary.org), [SBN](https://opac.sbn.it) and [Google Books](https://books.google.com) (see «Data sources»); covers are downloaded by the server, so the phone contacts no third party.

## Running

```
AUTH_PASSWORD=a-password node server.js
```

Then open `http://127.0.0.1:8080`. The browser requires HTTPS for the camera (put the service behind an HTTPS proxy); the session cookie is `Secure`.

## Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `LISTEN_HOST` | `127.0.0.1` | listening address (never `0.0.0.0` by default) |
| `PORT` | `8080` | port |
| `DATA_DIR` | `./data` | `books.json`, `sessions.json` (sign-in sessions, only the SHA-256 hash of the tokens and a salted scrypt fingerprint of user and password, mode 0600: they survive a restart, but changing `AUTH_USER` or the password signs out every device; sessions saved by earlier versions are dropped once, so sign in again after the update), `covers/` and, if you like, `logo.png` or `logo.jpg` (your logo on the sign-in screen; without it, the app's emblem) |
| `AUTH_USER` | `library` | login user |
| `AUTH_PASSWORD` / `AUTH_PASSWORD_FILE` | required | password, or file containing it; without it the server does not start |
| `GOOGLE_BOOKS_API_KEY` | unset | Google Books API key, optional: without it the shared daily quota often runs out and Google answers 429 (outcome `error`); with a key the quota is higher |
| `CLAUDE_BIN` | off | path of Claude Code (`claude`): enables «Read data from photo». Without it `POST /api/cover-read` answers 404 and the interface does not show the button |
| `CLAUDE_TIMEOUT_MS` | `60000` | maximum time for a reading |

## Data and backups

On every save the previous version is kept in `DATA_DIR/books.json.bak`; if `books.json` gets damaged the server starts again from the `.bak` (with a warning in the log), and to restore by hand just copy the `.bak` over `books.json`.

On the first save of each day the server also saves the previous state of `books.json`, `wishlist.json` and `notes.json` to `DATA_DIR/backups/` as `books-YYYY-MM-DD.json`, `wishlist-YYYY-MM-DD.json` and `notes-YYYY-MM-DD.json` (mode 0600), and keeps the last 14 copies of each. An error while writing a copy is only logged and does not block the save.

To bring back books deleted by mistake, use «Recover deleted books» (menu at the top right): pick the date of a copy, tick the books that are in it but not in the library now and add them back. It only adds, with a single write: the books you have are never changed, and one with the same title as a book you own is flagged. A recovered book keeps its fields; its cover file was removed with it, so use «Complete missing data» to fetch it again (photos added by hand may not come back).

To go back entirely to a given day, losing every later change: stop the server, pick the copy with the date you want, copy it over the matching file and restart. From `DATA_DIR`:

- books: `cp backups/books-2026-11-01.json books.json`
- wishlist: `cp backups/wishlist-2026-11-01.json wishlist.json`
- notes: `cp backups/notes-2026-11-01.json notes.json`

`wishlist.json` and `notes.json` also have their own `.bak` (the previous version at every save; if the file gets damaged the server starts again from it, with a warning in the log; to restore by hand, with the server stopped, copy `wishlist.json.bak` over `wishlist.json`, or `notes.json.bak` over `notes.json`). `goal.json` (the reading goal) is a single number and has no `.bak` or daily copy. Notes and goal are also in the JSON export.

## Searching without the server

«Keep a list on this phone» (menu at the top right, off by default) saves in the browser a copy of the library and the wishlist: only ISBN, title, authors and which of the two lists. When the server cannot be reached, the offline page searches it by title, author or ISBN, ignoring case and accents, and shows the date of the copy. The copy is downloaded at each opening of the app; it is read only.

It is erased by switching the option off, by signing out and when the app finds that the session has expired. A phone that never reaches the server again keeps it: to erase it there, clear the site data in the browser. The copy is not encrypted: anyone who can use the unlocked phone can read it.

## Reading data from a cover photo

Optional, off by default. To enable it: install Claude Code, sign in (`claude`, once) **as the user that runs the server** and set `CLAUDE_BIN` to the path of the executable. The server runs, without a shell, `claude -p --model haiku --strict-mcp-config --tools Read --allowedTools Read --output-format json` in a temporary folder of the request (always deleted), without web tools, one reading at a time (others get 429). Title, authors, publisher and language read from the cover fill only the empty fields, marked «from photo»; nothing is saved until you press «Save».

## Data sources

The server queries Open Library, SBN and Google Books in this order; the first that finds the book wins and the others are not called. If the book is found without an author, the server asks the other sources and uses the first that has one; if the source gives neither subjects nor Dewey, the genre is asked to SBN. Covers come first from Open Library, then (for ISBNs that have a 10-digit form) from Amazon (public images, unofficial endpoint), always downloaded by the server.

«Look up the data again» shows the outcome for each source queried:

- `found`: the source found the book;
- `notfound`: the source answered but does not know the ISBN;
- `error`: the source did not answer (network, timeout, rate limit such as Google Books' 429). Try again later, or set `GOOGLE_BOOKS_API_KEY`.

From each source the server reads title, authors, publisher, year, subjects (and Dewey from SBN); from Open Library also `languages` and `number_of_pages`, from Google Books `language` and `pageCount` (SBN gives neither). If the source that finds the book lacks language or page count, Open Library and Google Books are asked for them. Unknown language codes and page counts outside 1-9999 are ignored. «Look up the data again» and «Complete missing data» fill them only where empty; once the sources have answered, a book they know nothing more about is not asked again.

Sources not queried (because an earlier one already found the book) do not appear.

## Series

The «Series» page (menu at the top right) lists every series with the books you own, how many you have read and the missing numbers, series with gaps first. Each missing number can be searched for the wishlist or on Amazon; «maybe on your wishlist» means that a wish has the series name and that number in its title. A tap on the name opens the Library filtered by that series.

## Wishlist from Amazon

The «Wishlist» screen has the «Paste the Amazon link» field, which works on every phone. A book you do not have in your hands can also be added with «Search for a book»: write the title (and the author, if you like) and tap a result; results without an ISBN cannot be added. On Android, with the app installed, «Library» also appears among the «Share» targets (`share_target` in the manifest; if the app was already installed Android may take a while to update it). Safari on iPhone does not support this: use the field there.

## API

Everything except the status and the login requires a session. Only the server contacts external sources: the phone talks to the app only.

Covers (`GET /covers/<key>.jpg`) stay in the phone's private cache (`private, no-cache` with an `ETag`): it asks each time and gets an empty `304` while the image is unchanged.

Session:

- `GET /api/auth/status` (public), `POST /api/login`, `POST /api/logout`.

Books:

- `GET /api/books`, `POST /api/books {isbn, location?}`, `DELETE /api/books/:isbn`. `location` (up to 80 characters, longer or not text gives 400) is saved with the new book in the same write; a book already in the library is not moved.
- `POST /api/books {manual: true, title, …}` («Add by hand»): saves a book typed by hand; with an ISBN it then queries the sources and fills only what is empty (cover, genres, authors, publisher, year, language, pages). Typed values win, and so does a photo chosen in the form. If no source answers the book is saved anyway and offers «Look up the data again».
- `POST /api/books/:key/isbn {isbn}` («Add its barcode» on the page of a book added by hand without an ISBN): only for `m…` keys; moves the book to that ISBN (ISBN-10 or 13) keeping every field and the cover, with a single atomic write through the `.bak` copy, and removes a wish with the same ISBN. The cover is marked `coverSource: 'user'`; if authors, publisher or year are empty the book is marked so that «Look up the data again» fills only the empty fields. Then the sources are asked for the genres (unless edited by hand). Answers `{book}`; 400 for an invalid ISBN, 404 if there is no such book, 409 `{error, book}` if the ISBN is already in the library (nothing changes).
- `PATCH /api/books/:isbn`: editable fields include `read`, `rating` (integer 1–5) and `readAt` (date `YYYY-MM-DD`), `seriesNo` (integer 1–999, number in the series; `null` removes it, other values give 400), `location` (short text, physical location such as «Living room, shelf 2», up to 80 characters; empty or `null` removes it, longer gives 400). `null` removes rating or date, out of range values give 400. JSON and CSV export and import include them.
- `POST /api/books/bulk {isbns, action, value}`: action on several books with a single atomic write that goes through the `.bak` copy. `action` is `read`, `unread`, `addGenre` (with `value` the genre; books that already have 5 or already have it are left out), `setLocation` (with `value` the location, at most 80 characters; an empty string or `null` removes it; books already there are left out) or `delete`. Answers `{done, failed, unchanged, updated, removed, books}`, where `failed` are books no longer present and `unchanged` those already in the requested state; invalid input gives 400.
- `POST /api/books/restore`: undoes the last deletion, single or multiple. The server keeps in memory, for 60 seconds, the last deleted group with its covers and puts it back as it was, with a single atomic write; answers `{books, skipped}`; 404 if there is nothing or it expired, 409 if the same ISBN was added again meanwhile (not overwritten). No trash on disk.
- `GET /api/backups`: dates of the daily copies of `books.json`, newest first (`{dates}`).
- `GET /api/backups/:date` (`YYYY-MM-DD`): the books of that copy whose ISBN is not in the library now, `{books: [{isbn, title, authors, sameTitle}]}`; `sameTitle` is true if you own a book with that title (same rule as in `GET /api/lookup/:isbn`); 404 if there is no copy of that date.
- `POST /api/backups/:date/restore {isbns}`: adds back those of them that are still missing, with a single atomic write, and removes their wishes; answers `{books}` with the ones added. A cover whose file is gone is emptied.
- `POST /api/books/:isbn/lookup` («Look up the data again», 13-digit ISBN): if data is missing it queries the sources and fills only the empty fields, otherwise looks only for the cover; answers `{book, sources}` with the outcome per source, 404 if the book is not there.
- `POST /api/books/lookup-failed`: repeats the lookup for all books with a 13-digit ISBN without data or cover; answers `{retried, found, books}`.
- `POST /api/books/classify`: recomputes the genres of books not edited by hand; answers `{changed, books}`.
- `GET /api/lookup/:isbn`: preview from the sources for an ISBN not in the library, without writing anything: `{isbn, title, authors, genres, sameTitle}`, with an empty title if not found. `sameTitle` lists the books you own with that title under another ISBN (`{isbn, title, publisher, year, edition}`): same whole title ignoring case, accents and punctuation, and at least one surname in common when both have authors.
- `GET /api/search?title=…&author=…`: finds a book by title, author or both, when the ISBN is missing, in parallel on Open Library, SBN and Google Books (with `GOOGLE_BOOKS_API_KEY` if set); results interleaved, without repeated ISBNs, at most 8; a failing source does not block the others. `title` or `author` is required, otherwise 400; without a title (books by an author) each title is listed once. Answers `{candidates, failed}`: `failed` lists the sources that did not answer (`openlibrary`, `sbn`, `googlebooks`), `[]` if all answered, even without results.
- `POST /api/cover-read` (body: a JPEG, max 2 MB; answers `{title, subtitle, authors, publisher, language, confidence}`; only with `CLAUDE_BIN`).

Export and import:

- `GET /api/books/export?format=json|csv`: attachment with all books. The JSON is `{books, wishlist, notes, goal}` and also includes the wishlist, the notes text (without previous versions) and the goal, with `notes` and `goal` absent if empty or if the file on the server is unreadable. The CSV has only the books: ISBN, title, authors, publisher, year, read, genres, notes, rating, date read, location, series and number in series (English column names, `yes`/`no` in the read column; genres keep their saved values), and protects cells starting with `=`, `+`, `-`, `@`.
- `GET /api/books/export?format=covers`: attachment `{covers: {<isbn>: <JPEG in base64>}}` with only the covers that cannot be fetched online: those of books added by hand (ISBN `m…`) and those uploaded or cropped from the book page, marked in the book with `coverSource: 'user'`; every file stays under the import limit, so the covers are split into as many parts as needed (`&part=N`, from 1; file names `covers-DATE-1of3.json`; without `part` it answers 400 when there is more than one). `&info` answers `{parts, unreadable}`: the number of covers in each part and the titles of the books whose cover cannot be included (file missing, not a JPEG or over 2 MB). The app downloads a single file at once and otherwise lists the parts to tap. To restore, import every part, in any order.
- `POST /api/books/import` (body: the exported JSON, max 5 MB; the old form, a list or `{books}`, is accepted too): adds the missing books, with a single write (`books.json.bak` then holds the state before the import), without overwriting those with the same ISBN and answers `{added, skipped, invalid, wishlistAdded}`. `notes` (text up to 100000 characters) and `goal` (1–999) are optional, values over the limits count as invalid, and they are restored only if empty on the server: then the answer also has `notes` or `goal` with `restored`, with `kept` if the server has different ones (untouched), with `failed` if the file on the server is unreadable. A wish already in the library or wishlist is not added. Wishlist and book covers are not included: «Look up the data again» fetches them. The hand-added covers file is imported with the same endpoint: each entry must be a JPEG of at most 2 MB, goes to a book already there and without a cover, the file name comes from the book's ISBN and never from the file; answers `{covers, skipped}`.

Notes, goal and wishlist:

- `GET /api/notes` and `PUT /api/notes {text, rev}`: a single notepad; `rev` is the revision read, so newer changes are not lost; too long a text or a non-integer `rev` give 400.
- `GET /api/goal` and `PUT /api/goal {goal}`: yearly reading goal, saved in `DATA_DIR/goal.json`; `goal` is an integer from 1 to 999, other values give 400; without a goal `GET` answers `{goal: null}`.
- `GET /api/wishlist`, `POST /api/wishlist {isbn, title?, authors?}`, `DELETE /api/wishlist/:isbn`: the list of books to buy, separate from the library, saved in `DATA_DIR/wishlist.json` with atomic write and `.bak` copy. `POST` looks up title, authors and cover (the optional `title` and `authors` are used where the sources give nothing), answers 201 `{status:'saved', item}`, 200 `{status:'exists', item}` if already on the wishlist and 409 if the ISBN is already in the library; `DELETE` answers 404 if not there.
- `POST /api/wishlist/amazon {text}`: adds the book from an Amazon link, also inside a shared text: same answers as `POST`, 400 with a message if it is not an Amazon link or has no ISBN-10 (Kindle `B0…` codes have none), 502 if a short link does not open. The server contacts only `amzn.eu` and `amzn.to`, over https with a timeout, and reads only the redirect address.
- `POST /api/wishlist/restore`: undoes the last removal. The server keeps in memory for 60 seconds the last removed wish with position and cover and puts it back as it was; answers `{item, index}`, 404 if there is nothing or it expired, 409 if meanwhile it is back on the wishlist or in the library. Adding the book with `POST /api/books` removes it from the wishlist.

«More by this author» on a book page searches the same catalogues for that author (a book with several authors asks which one): the books you own or already wish for are marked, also in another edition, and the others are added with one tap. Nothing is looked up until you tap.

Each wish has a «Search on Amazon» link (opens `amazon.it/s?k=<ISBN>` in a new tab; for manual codes it searches by title and authors; no call from the server, no affiliate code). Wishes stay out of statistics, filters and reading goal; JSON export and import include them.

## Tests

```
./ci
```

## Screenshots

`./ui-shots OUTDIR` builds the frontend and saves PNG screenshots of the main screens (phone and desktop, light and dark) with invented data; it needs `chromium`. It is used to review the usability of a UI change.
