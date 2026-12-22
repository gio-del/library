# library

Scansiona il codice a barre (ISBN) dei tuoi libri col telefono e tieni una libreria virtuale. Node 22, backend senza dipendenze npm; frontend React + Vite in `frontend/` (`./ci` lo costruisce in `public/`). I dati dei libri vengono da tre fonti, interrogate dal server nell'ordine: [Open Library](https://openlibrary.org), [SBN](https://opac.sbn.it) e [Google Books](https://books.google.com) (vedi «Fonti dei dati»); le copertine sono scaricate dal server, così il telefono non contatta terzi.

## Avvio

```
AUTH_PASSWORD=una-password node server.js
```

Poi apri `http://127.0.0.1:8080`. Per la fotocamera il browser vuole HTTPS (metti il servizio dietro un proxy HTTPS); il cookie di sessione è `Secure`.

## Variabili d'ambiente

| Variabile | Default | Significato |
|---|---|---|
| `LISTEN_HOST` | `127.0.0.1` | indirizzo di ascolto (mai `0.0.0.0` di default) |
| `PORT` | `8080` | porta |
| `DATA_DIR` | `./data` | `books.json`, `sessions.json` (sessioni di accesso, solo l’hash SHA-256 dei token, permessi 0600: restano valide dopo un riavvio), `covers/` e, se vuoi, `logo.png` o `logo.jpg` (il tuo logo nella schermata di accesso; senza, l’emblema dell’app) |
| `AUTH_USER` | `library` | utente del login |
| `AUTH_PASSWORD` / `AUTH_PASSWORD_FILE` | obbligatoria | password, o file che la contiene; senza, il server non parte |
| `GOOGLE_BOOKS_API_KEY` | assente | chiave API di Google Books, facoltativa: senza, la quota giornaliera condivisa si esaurisce spesso e Google risponde 429 (esito `error`); con la chiave la quota sale |
| `CLAUDE_BIN` | spenta | percorso di Claude Code (`claude`): attiva «Leggi i dati dalla foto». Senza, `GET /api/books/export?format=covers` (allegato `{covers: {<isbn>: <JPEG in base64>}}` con le sole copertine che non si recuperano online: quelle dei libri inseriti a mano (ISBN `m…`) e quelle caricate o ritagliate dalla scheda, segnate nel libro con `coverSource: 'user'`; resta sotto il limite di import, le copertine che non ci stanno sono lasciate fuori), `POST /api/cover-read` risponde 404 e l’interfaccia non mostra il pulsante |
| `CLAUDE_TIMEOUT_MS` | `60000` | tempo massimo di una lettura |

A ogni salvataggio la versione precedente resta in `DATA_DIR/books.json.bak`; se `books.json` si rovina, il server riparte dal `.bak` (con un avviso nel log), e per ripristinare a mano basta copiare il `.bak` su `books.json`.

Al primo salvataggio di ogni giorno il server salva anche lo stato di prima in `DATA_DIR/backups/books-AAAA-MM-GG.json` (permessi 0600) e tiene le ultime 14 copie. Per tornare a un giorno preciso (per esempio dopo una cancellazione per errore scoperta il giorno dopo): ferma il server, scegli la copia con la data voluta e copiala su `DATA_DIR/books.json` (`cp backups/books-2026-11-01.json books.json`), poi riavvia. Un errore nella scrittura della copia viene solo registrato nel log e non blocca il salvataggio.

Le copie giornaliere riguardano solo `books.json`. `wishlist.json` ha la propria copia `wishlist.json.bak` (la versione precedente a ogni salvataggio; se il file si rovina il server riparte da quella, con un avviso nel log; per ripristinare a mano, a server fermo, copia `wishlist.json.bak` su `wishlist.json`). `notes.json` (le note) ha allo stesso modo `notes.json.bak`. `goal.json` (l'obiettivo di lettura) è un solo numero e non ha copia `.bak`. Note e obiettivo sono anche nell'esportazione JSON.

### Leggere i dati dalla foto della copertina

Funzione facoltativa, spenta di default. Per attivarla: installa Claude Code, fai il login (`claude`, una volta) **con l’utente che fa girare il server** e imposta `CLAUDE_BIN` con il percorso dell’eseguibile. Il server lancia, senza shell, `claude -p --model haiku --strict-mcp-config --tools Read --allowedTools Read --output-format json` in una cartella temporanea propria della richiesta (cancellata sempre), senza strumenti web, una lettura alla volta (le altre ricevono 429). Titolo, autori, editore e lingua letti dalla copertina compilano solo i campi vuoti, marcati «dalla foto»; non si salva nulla finché non premi «Salva».

### Fonti dei dati

Il server interroga, nell'ordine, Open Library, SBN e Google Books; la prima che trova il libro vince e le altre non sono più chiamate. Se il libro è trovato senza autore, il server lo chiede alle altre fonti e usa il primo che ne ha uno; se la fonte non dà né soggetti né Dewey, il genere viene chiesto a SBN. Le copertine vengono prima da Open Library, poi (per gli ISBN che hanno la forma a 10 cifre) da Amazon (immagini pubbliche, endpoint non ufficiale), sempre scaricate dal server.

«Cerca di nuovo i dati» mostra l'esito per ogni fonte interrogata:

- `found`: la fonte ha trovato il libro;
- `notfound`: la fonte ha risposto, ma non conosce l'ISBN;
- `error`: la fonte non ha risposto (rete, timeout, limite di richieste come il 429 di Google Books). Riprova più tardi, oppure imposta `GOOGLE_BOOKS_API_KEY`.

Le fonti non interrogate (perché una precedente ha già trovato il libro) non compaiono.

## Desideri da Amazon

In «Desideri» c'è il campo «Incolla il link di Amazon», che funziona su ogni telefono. Su Android, con l'app installata, «Libreria» compare anche tra le destinazioni di «Condividi» (`share_target` del manifest; se l'app era già installata può servire un po' prima che Android la aggiorni). Safari su iPhone non lo supporta: lì si usa il campo.

## API

`GET /api/auth/status` (libero), `POST /api/login`, `POST /api/logout`, `GET /api/books`, `POST /api/books {isbn}`, `DELETE /api/books/:isbn`, `PATCH /api/books/:isbn` (tra i campi modificabili: `read`, `rating` intero 1–5 e `readAt` data `AAAA-MM-GG`, `seriesNo` intero 1–999 (numero nella collana; `null` lo toglie, altri valori 400), `location` testo breve (posizione fisica, es. «Salotto, scaffale 2») fino a 80 caratteri, vuoto o `null` la toglie, oltre il limite 400; `null` toglie voto o data, valori fuori intervallo danno 400; JSON e CSV di export e import li includono), `POST /api/books/bulk {isbns, action, value}` (azione su più libri con una sola scrittura atomica, che passa dalla copia `.bak`: `action` è `read`, `unread`, `addGenre` (con `value` il genere; resta fuori chi ne ha già 5 o lo ha già) o `delete`; risponde `{done, failed, unchanged, updated, removed, books}`, dove `failed` sono i libri non più presenti e `unchanged` quelli già nello stato richiesto; input non valido dà 400), `POST /api/books/restore` (annulla l’ultima eliminazione, singola o multipla: il server tiene in memoria, per 60 secondi, l’ultimo gruppo eliminato con le copertine e lo rimette in libreria com’era, con una sola scrittura atomica; risponde `{books, skipped}`; 404 se non c’è nulla o è scaduto, 409 se lo stesso ISBN è stato riaggiunto nel frattempo, senza sovrascriverlo; nessun cestino su disco), `GET /api/books/export?format=json|csv` (allegato con tutti i libri; il JSON è `{books, wishlist, notes, goal}` e include anche desideri, testo delle note (senza le versioni precedenti) e obiettivo, con `notes` e `goal` assenti se vuoti o se il file sul server è illeggibile; il CSV solo i libri; il CSV ha ISBN, titolo, autori, editore, anno, letto, generi, note, voto, data di lettura, posizione, collana e numero nella collana e protegge le celle che iniziano con `=`, `+`, `-`, `@`), `POST /api/books/:isbn/lookup` («Cerca di nuovo i dati» per un libro con ISBN a 13 cifre: se mancano i dati li cerca nelle fonti e compila solo i campi vuoti, altrimenti cerca solo la copertina; risponde `{book, sources}` con l'esito per fonte, 404 se il libro non c'è), `POST /api/books/lookup-failed` (rifà la ricerca per tutti i libri con ISBN a 13 cifre senza dati o senza copertina; risponde `{retried, found, books}`), `POST /api/books/classify` (ricalcola i generi dei libri non modificati a mano; risponde `{changed, books}`), `GET /api/lookup/:isbn` (anteprima dalle fonti per un ISBN non in libreria, senza scrivere nulla: `{isbn, title, authors, genres}`, con titolo vuoto se non trovato), `GET /api/search?title=…&author=…` (cerca un libro per titolo e, se vuoi, autore, quando manca l'ISBN, in parallelo su Open Library, SBN e Google Books (con `GOOGLE_BOOKS_API_KEY` se presente), risultati alternati senza ISBN ripetuti e al massimo 8; una fonte in errore non blocca le altre: `title` obbligatorio, altrimenti 400; risponde `{candidates, failed}`: `failed` elenca le fonti che non hanno risposto (`openlibrary`, `sbn`, `googlebooks`), `[]` se tutte hanno risposto, anche senza risultati), `GET /api/notes` e `PUT /api/notes {text, rev}` (blocco note unico; `rev` è la revisione letta, per non sovrascrivere modifiche più recenti; testo troppo lungo o `rev` non intero danno 400), `POST /api/cover-read` (corpo: un JPEG, max 2 MB; risponde `{title, subtitle, authors, publisher, language, confidence}`; solo con `CLAUDE_BIN`), `POST /api/books/import` (corpo: il JSON esportato, max 5 MB; accetta anche la vecchia forma (una lista, o `{books}`); aggiunge i libri mancanti senza sovrascrivere quelli con lo stesso ISBN e risponde `{added, skipped, invalid, wishlistAdded}`; `notes` (testo fino a 100000 caratteri) e `goal` (1–999) sono facoltativi, i valori oltre i limiti contano tra i non validi, e vengono ripristinati solo se sul server sono vuoti: in quel caso la risposta ha anche `notes` o `goal` con `restored`, con `kept` se il server ne ha di diversi (non toccati), con `failed` se il file sul server è illeggibile; un desiderio già in libreria o già nei desideri non viene aggiunto; le copertine dei desideri, come quelle dei libri, non sono incluse: le recupera «Cerca di nuovo i dati»; il file delle copertine a mano si importa con lo stesso `POST /api/books/import`: ogni voce deve essere un JPEG di al massimo 2 MB, va a un libro già presente e senza copertina, il nome del file viene dall'ISBN del libro e mai dal file; risponde `{covers, skipped}`). `GET /api/goal` e `PUT /api/goal {goal}` (obiettivo di lettura annuale, salvato in `DATA_DIR/goal.json`: `goal` è un intero da 1 a 999, altri valori danno 400; senza obiettivo `GET` risponde `{goal: null}`). `GET /api/wishlist`, `POST /api/wishlist {isbn}` e `DELETE /api/wishlist/:isbn` (lista «Da comprare», separata dalla libreria, salvata in `DATA_DIR/wishlist.json` con scrittura atomica e copia `.bak`: `POST` cerca titolo, autori e copertina, risponde 201 `{status:'saved', item}`, 200 `{status:'exists', item}` se è già nei desideri e 409 se l’ISBN è già in libreria; `DELETE` risponde 404 se non c’è; `POST /api/wishlist/amazon {text}` aggiunge il libro da un link di Amazon, anche dentro un testo condiviso: stesse risposte di `POST`, 400 con un messaggio se non è un link di Amazon o non contiene un ISBN-10 (i codici Kindle `B0…` non lo hanno), 502 se un link corto non si apre; il server contatta solo `amzn.eu` e `amzn.to`, in https e con timeout, e legge solo l’indirizzo del reindirizzamento; `POST /api/wishlist/restore` annulla l’ultimo «Togli»: il server tiene in memoria per 60 secondi l’ultimo desiderio tolto con posizione e copertina e lo rimette com’era, risponde `{item, index}`, 404 se non c’è nulla o è scaduto, 409 se nel frattempo è tornato tra i desideri o è entrato in libreria; aggiungere il libro alla libreria con `POST /api/books` lo toglie dai desideri). Ogni desiderio ha il link «Cerca su Amazon» (apre `amazon.it/s?k=<ISBN>` in una nuova scheda; per i codici manuali cerca per titolo e autori; nessuna chiamata dal server, nessun codice affiliato). I desideri restano fuori da statistiche, filtri e obiettivo di lettura; il JSON di export e import li include. Tutto tranne lo stato e il login richiede la sessione. Le fonti esterne le contatta solo il server: il telefono parla soltanto con l'app.

## Test

```
node --test
```
