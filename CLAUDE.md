# library — Project rules

ISBN scanner and virtual library (Node webapp). The code lives only on this remote.

- **Backend**: `node:*` modules only, no npm dependencies (`server.js`, `lib/`). **Frontend** in `frontend/` (owner's decision, 2026-10-28, #30): Vite, React, TypeScript, Tailwind 4, Radix, lucide-react, vitest; the build goes to `public/` (ignored by git) and the backend serves it. New frontend dependencies: only with a lockfile and `npm ci`.
- **Secure by default**: listens on a local `LISTEN_HOST` (`127.0.0.1`), never `0.0.0.0` by default; the server does not start without a password; strict CSP; third-party data (Open Library) is shown only with `textContent`, never `innerHTML`.
- **Tests for every change**: `./ci` (frontend: lint, vitest, build; backend: `node --test`) must stay green. Every screen has interaction tests (repeated taps, phone width).
- **UI in English**, designed for the phone: touch targets >= 44px with 8px spacing, 4.5:1 contrast, SVG icons (no emoji), `prefers-reduced-motion`, no horizontal scroll.
- **Language**: code comments, texts, logs and docs are in English. Some saved values are Italian (genre names, language names, CSV columns) and so are URL paths (`/libreria`, `/libro/:isbn`…): data and addresses stay as they are, only what is shown is translated (`genreLabel`, `languageLabel` in `frontend/src/lib/books.ts`).
- **Theme**: the palette comes from the ex libris logo (dragon, lilies, moon) and is in CSS variables (`@theme` in `frontend/src/index.css`); every new UI uses them, no hand-written colors.
- No personal data or deploy environment values in the repo; `data/` is ignored by git.
- Reports and work: GitHub issues.
