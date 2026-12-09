# Let's Clean Brum frontend

[Preact](https://preactjs.com/) + TypeScript on [Vite](https://vite.dev/), with
[preact-iso](https://github.com/preactjs/preact-iso) for routing. Deliberately small: no state
library, no CSS framework, one stylesheet.

```
src/
  domain/      Types, status labels, en-GB date formatting, weekend grouping, form rules. No UI.
  api/         EventsApi interface, HttpEventsApi (the real backend), InMemoryEventsApi (the mock).
  components/  Layout, event rows, status pills, error summary, loading/error/empty states.
  pages/       Home, Clean-ups list, Detail, Organise (+ Confirmation), Not found.
  hooks/       Small helpers: data loading, document title, the clock.
  styles.css   Design tokens as CSS variables, then the components.
test/          Vitest + Testing Library, run against the in-memory API.
```

## Scripts

```bash
npm run dev        # dev server; /api is proxied to the backend
npm run dev:mock   # no backend needed: uses the in-memory API with sample clean-ups
npm run typecheck
npm run lint
npm test
npm run build
```

## Settings (build time)

| Variable | Default | Purpose |
|---|---|---|
| `VITE_API_BASE_URL` | `/api` | Where API calls go. In production, the API Gateway URL. |
| `VITE_API_MODE` | `http` | `mock` swaps in the in-memory API (see `.env.mock`). |

Under Aspire, the dev server proxies `/api` to the `api` resource using the `API_HTTP` variable
that Aspire injects. On its own it proxies to `http://127.0.0.1:8000`.
