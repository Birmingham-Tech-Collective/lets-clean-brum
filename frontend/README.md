# Let's Clean Brum frontend

[Preact](https://preactjs.com/) + TypeScript on [Vite](https://vite.dev/), with
[preact-iso](https://github.com/preactjs/preact-iso) for routing. Deliberately small: no state
library, no CSS framework, one stylesheet.

```
src/
  domain/      Types, status labels, en-GB date formatting, weekend grouping, form rules. No UI.
  api/         EventsApi interface, HttpEventsApi (the real backend), InMemoryEventsApi (the mock).
  auth/        AuthClient interface, CognitoAuthClient (Hosted UI + PKCE), DevAuthClient (fake users).
  components/  Layout (header with a Menu button on phones), event form, sign-up panel, event rows, status pills, states.
  pages/       Home, Clean-ups list, Detail, Organise, Edit, Sign in, Callback, My, Confirm,
               Unsubscribe, Admin, Not found.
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
| `VITE_AUTH_MODE` | `dev` (or `cognito` if `VITE_COGNITO_CLIENT_ID` is set) | `dev` is a fake sign-in page; `cognito` uses the Cognito Hosted UI. Mock mode always uses `dev`. |
| `VITE_COGNITO_DOMAIN` | | Hosted UI domain, e.g. `my-app.auth.eu-west-2.amazoncognito.com`. |
| `VITE_COGNITO_CLIENT_ID` | | The user pool's public app client id. |
| `VITE_COGNITO_REDIRECT_URI` | `<site>/auth/callback` | Must be a callback URL on the app client. The site's origin (`/`) is used as the sign-out URL. |

Under Aspire, the dev server proxies `/api` to the `api` resource using the `API_HTTP` variable
that Aspire injects. On its own it proxies to `http://127.0.0.1:8000`.

## Accounts

Guests can browse and sign up to a clean-up with a name and email (they confirm from a link we
email them). Posting a clean-up needs an account.

- **Cognito mode** (`VITE_AUTH_MODE=cognito`): "Continue with Google" and "Sign in or create an
  account with email" send you to the Hosted UI (authorization code flow with PKCE, so no secret
  in the browser). Tokens live in `sessionStorage` and the ID token is sent as
  `Authorization: Bearer`; it's refreshed a minute before it expires, and if the API still refuses
  it, the app signs out and carries on as a guest.
  Tokens are checked in the browser only to show names; the API verifies the signature and
  enforces every permission. The refresh token is readable by script on the page, so set the app
  client's refresh-token validity short (for example 1 day) and enable rotation if available.
  Without Cognito settings, a deployed build shows "Sign-in isn't set up on this site yet"
  (guests can still browse and sign up); the dev sign-in only exists under `vite` and in mock mode.
- **Dev mode**: `/signin` lets you pick a demo organiser or moderator, or make someone up. It sends
  `dev:<id>:<email>:<name>[:moderator]` tokens, which the backend accepts only with `AUTH_MODE=dev`.
- **Mock mode** (`npm run dev:mock`): fully offline. Sign in as Mo Moderator and open `/admin` to see
  the "Emails sent (demo)" panel: confirmation links, change and cancellation emails all land there
  and their links work. Olivia Organiser organised the first sample clean-up.
