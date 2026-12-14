# Browser regression

A full run through the app with a real browser (Playwright), as four people at once: a **guest**,
**Olivia** (an organiser), **Sam** (a regular signed-in user) and **Mo** (a moderator). Each has their
own browser session, and a screenshot is taken at each step. It covers browsing and search, organising
and editing a clean-up with place search, a guest signing up through the confirmation email, signed-in
sign-up and leaving, reporting litter with photos, marking it cleaned (the photo picker opens at once)
and undoing it, Our work, hiding a report, taking a photo down, cancelling a clean-up, who can see
attendee names, what each user is refused, calendar downloads, and a phone-sized pass.

It makes real data (clean-ups, reports, photos), so run it against a **fresh local instance**, never a
deployed site. It uses the fake local sign-in.

## In GitHub Actions

`.github/workflows/e2e.yml` runs it on every pull request and on `main`: it starts the API (in the same
in-memory mock mode as `LCB_USE_MOCKS=true aspire run`) and the frontend on the runner, then runs this.
No Docker or AWS is needed. Open the run's **Artifacts** for `e2e-screenshots` (the screenshots and
`report.json`), which are kept whether it passed or failed.

## Locally, under Aspire

```bash
aspire run                       # from the repo root; note the "frontend" URL in the dashboard
cd e2e
npm ci
npx playwright install chromium
BASE_URL=http://localhost:5173 MAILPIT_URL=http://localhost:8025 npm test
```

PowerShell: `$env:BASE_URL="http://localhost:5173"; $env:MAILPIT_URL="http://localhost:8025"; npm test`

Aspire's Docker mode catches email in Mailpit, so give its address as `MAILPIT_URL`. In mock mode
(`LCB_USE_MOCKS=true`) there is no Mailpit: write the API's console output to a file and give it as
`API_LOG`, which is how the Actions run does it.

## Without Aspire

Start the API and the frontend yourself (see the root README), then:

```bash
cd backend
REPOSITORY_BACKEND=memory PHOTO_STORAGE=memory PHOTO_BASE_URL=/api/ SEED_SAMPLE_DATA=true AUTH_MODE=dev \
  NOTIFIER=log PLACE_SEARCH=mock SITE_URL=http://127.0.0.1:5173 \
  uv run uvicorn app.main:app --port 8000 > ../api.log 2>&1 &
cd ../frontend
API_HTTP=http://127.0.0.1:8000 VITE_API_BASE_URL=/api npm run dev -- --port 5173 --host 127.0.0.1 &
cd ../e2e
API_LOG=../api.log npm test
```

## Settings

| Variable | Default | |
|---|---|---|
| `BASE_URL` | `http://127.0.0.1:5173` | The frontend |
| `OUT` | `./regression-output` | Where the screenshots and `report.json` go (git-ignored) |
| `IMAGES` | `./fixtures` | The four test photos (`before1/2.jpg`, `after1/2.jpg`) |
| `API_LOG` or `MAILPIT_URL` | | Where to read a guest's confirmation email from |
| `WAIT_MS` | `8000` | How long a check waits for something to appear |
| `CHROMIUM_PATH` | | An installed Chromium to use, instead of the one `npx playwright install` downloads |

The exit code is the number of failed checks (0 = all passed). Each failure also saves a screenshot
named `FAIL-…`.

## What it can't cover

Real Cognito sign-in (the local sign-in is a stand-in that lives in the tab), real Google, SES, DynamoDB
and S3. Those are covered by the unit tests and by checking a deployed site by hand.

## Changing it

`regression.js` is plain Node with one `step(...)` per check. Steps run in order and share state (the
clean-up created early on is the one signed up to later), so add new ones at the end of the section they
belong to.
