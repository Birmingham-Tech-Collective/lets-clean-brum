# Let's Clean Brum API

FastAPI backend, laid out in clean-architecture layers. Dependencies only point inwards:

```
app/
  domain/          Event, Signup, Report and Principal entities, domain errors. No framework imports.
  application/     Ports (repositories, PhotoStorage, ImageProcessor, TokenVerifier, Notifier, Clock,
                   IdGenerator), use cases, permission rules and the email composer.
  infrastructure/  Adapters: DynamoDB and in-memory repositories (the mock), S3/local/in-memory photo
                   storage, the Pillow image cleaner, Cognito and dev token verifiers,
                   SES/SMTP/log/in-memory notifiers, clock, ids.
  api/             FastAPI routers, pydantic schemas, dependency wiring, error mapping.
  config.py        Settings read from environment variables.
  main.py          create_app() factory and the module-level `app`.
```

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `REPOSITORY_BACKEND` | `dynamodb` | `dynamodb` or `memory` (no database needed) |
| `EVENTS_TABLE_NAME` | `Events` | DynamoDB table name |
| `DYNAMODB_ENDPOINT` | unset | e.g. `http://localhost:8001` for DynamoDB Local; unset means real AWS |
| `AWS_REGION` | `eu-west-2` | AWS region |
| `AUTO_CREATE_TABLE` | `false` | Create the table on start-up if it's missing (local only) |
| `SEED_SAMPLE_DATA` | `false` | Load sample clean-ups into the in-memory repository |
| `CORS_ALLOW_ORIGINS` | `http://localhost:5173` | Comma-separated list of allowed origins |
| `SIGNUPS_TABLE_NAME` | `Signups` | DynamoDB table for sign-ups |
| `REPORTS_TABLE_NAME` | `Reports` | DynamoDB table for littered-area reports (also holds the daily photo-upload counters) |
| `CONTRIBUTIONS_TABLE_NAME` | `Contributions` | DynamoDB table for badge credits (Docs/spec.md, Flow G); created locally with `AUTO_CREATE_TABLE` like the others |
| `PHOTO_STORAGE` | `memory` | Where report photos go: `s3` (AWS), `local` (files under `PHOTOS_DIR`) or `memory` (lost on restart) |
| `PHOTOS_BUCKET` | unset | The S3 bucket, required with `PHOTO_STORAGE=s3` |
| `PHOTOS_DIR` | `.local/photos` | The folder for `PHOTO_STORAGE=local` |
| `PHOTO_BASE_URL` | `/` | A photo's address is this plus its key (`photos/<report_id>/<photo_id>.jpg`). In AWS: the CloudFront address; locally the API serves `GET /photos/...` itself (`/api/` behind the Vite proxy) |
| `AUTH_MODE` | `cognito` | `cognito` checks real ID tokens; `dev` accepts fake ones (local only) |
| `COGNITO_USER_POOL_ID` | unset | The user pool whose tokens are accepted. With this or the client id unset, nobody can sign in (browsing still works) |
| `COGNITO_APP_CLIENT_ID` | unset | The app client id: tokens must be issued for it |
| `PLACE_SEARCH` | `none` | Suggestions for the meeting point box: `none` (off, a plain text box), `google` (needs `GOOGLE_PLACES_API_KEY`) or `mock` (a few fixed Birmingham places, for running without a key) |
| `GOOGLE_PLACES_API_KEY` | unset | A Google Cloud key for the Places API (New). A secret: set it as a secret, never in a file |
| `GOOGLE_PLACES_BASE_URL` | `https://places.googleapis.com` | Aspire points this at WireMock locally |
| `NOTIFIER` | `log` | `log` (write emails to the log), `smtp` (e.g. Mailpit) or `ses` |
| `SMTP_HOST` / `SMTP_PORT` | unset / `1025` | Where `NOTIFIER=smtp` sends |
| `NOTIFY_FROM_EMAIL` | `noreply@lets-clean-brum.local` | The From address (must be a verified SES identity with `NOTIFIER=ses`) |
| `SITE_URL` | `http://localhost:5173` | The frontend's address, for links in emails |

## Accounts, sign-ups and emails

- **Auth:** `Authorization: Bearer <ID token>`. `CognitoTokenVerifier` checks the RS256 signature against the pool's JWKS (cached), plus issuer, audience (the app client), `token_use=id` and expiry; membership of the `moderators` group makes a moderator. `AUTH_MODE=dev` accepts `dev:<user_id>:<email>:<name>[:moderator]` instead, and the app refuses to start with it when `REPOSITORY_BACKEND=dynamodb` and no `DYNAMODB_ENDPOINT` is set (i.e. in AWS).
- **Permissions** live in `app/application/permissions.py` and the use cases: 401 means "sign in", 403 means "not allowed".
- **Guest sign-ups** are double opt-in: `POST /events/{id}/signups` always answers `{"status": "check_your_email"}` for a guest and emails a `/confirm?token=` link; only confirmed sign-ups are counted and emailed. Unconfirmed ones carry an `expires_at` (7 days), which is the Signups table's DynamoDB TTL attribute.
- **Emails** are composed in `app/application/notifications.py` and sent through the `Notifier` port.
- **Reminders:** `lambda_handler.reminders_handler` runs `SendTodayReminders`. It is a second Lambda function with the same code, started each morning at 07:00 (Europe/London) by a schedule.

## Reports and photos

- **Uploading** is a separate step: `POST /photos` (multipart `file`, signed in) checks the picture by looking at its contents (JPEG, PNG or WebP only, whatever it's called), refuses anything over 16 megapixels (judged from the header, for every format) before decoding it, and re-encodes it with Pillow as a JPEG at most 1600 pixels across. Nothing from the original survives: no EXIF (so no GPS position), XMP, comments or colour profile (tests build a JPEG with GPS data and check it is gone). The result is **staged** at `staged/<photo_id>.jpg`, owned by the uploader and private.
- **Posting a report** (`POST /reports` with up to 4 `photo_ids`) checks the caller owns each staged photo, then moves it to `photos/<report_id>/<photo_id>.jpg`. That key is the only public address, and it's what the CDN's `photos/*` behaviour serves.
- **Limits:** 4 MB per upload (Lambda's request limit is 6 MB and a binary body arrives base64-encoded, a third bigger), 20 uploads and 10 reports per account per UTC day (atomic counter items in the Reports table; deleting a report doesn't free a slot). Oversize requests are refused by `BodyLimitMiddleware` from `Content-Length`, or as the bytes arrive when there isn't one. Photos are cached for an hour.
- **Linking:** `POST /events` can take a `report_id`; the report becomes `planned`, `cleaned` when a moderator completes the event, and `open` again if the event is cancelled or deleted (see `ReportLinks`).
- Packaging: Pillow ships compiled code, so `scripts/package_lambda.sh` installs `aarch64-manylinux_2_28` wheels (Amazon Linux 2023); the wheels are why the zip is a few tens of MB bigger than before.

## Running and testing

```bash
uv sync
REPOSITORY_BACKEND=memory SEED_SAMPLE_DATA=true AUTH_MODE=dev uv run uvicorn app.main:app --reload
uv run pytest
uv run ruff check .
```

Times: `date_time` is stored as Birmingham wall-clock time (`YYYY-MM-DDTHH:MM`, no offset), which is
what the form's date and time inputs produce and what people mean when they say "10am Saturday".
A time with an offset is converted to Europe/London before it's stored.
