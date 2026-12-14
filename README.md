# Let's Clean Brum

A community litter clean-up event organiser for Birmingham Tech Collective — and a guided, end-to-end learning project for a developer building their first full-stack app.

Local litter-pickers post clean-up events (where, when, what to bring) via a simple form; anyone can browse upcoming events and sign up to one; organisers can edit or cancel their events; moderators can update a status or remove an event.

The project is deliberately kept small — CRUD, accounts, a simple sign-up list and a few emails; litter reports with photos, a Google Maps link for each meeting point — so the focus stays on the fundamentals: building a working local app, then deploying it to AWS with infrastructure as code and CI/CD.

Full spec: [Docs/spec.md](Docs/spec.md)

Running the live site (accounts, logs, email, deploys): [Docs/operations.md](Docs/operations.md)

## Stack

- **Frontend:** Preact + TypeScript on Vite
- **Backend:** Python + FastAPI
- **Database:** DynamoDB
- **Accounts and email:** Amazon Cognito (Google or email + password) and Amazon SES
- **Hosting:** AWS Lambda (via [Mangum](https://mangum.io/)) + API Gateway for the backend, and S3 + CloudFront for the frontend
- **Infrastructure as code:** Terraform
- **CI/CD:** GitHub Actions

## How to use this repo

This repo is a guided build, not a starter template.

Work through the issues in order — each one is a small, shippable step, and later steps depend on earlier ones.

The project is built in three phases:

1. **Local App** — build the whole CRUD app running locally, with no AWS account needed
2. **Cloud Deployment** — deploy the application to AWS using Terraform and automate it with GitHub Actions
3. **Polish** — improve styling, mobile responsiveness and empty states

For each issue:

1. Create a branch
2. Complete the work
3. Open a pull request against `main`
4. Reference the issue using `Closes #N`
5. Merge before moving to the next issue

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Prerequisites

- [.NET 10 SDK](https://dotnet.microsoft.com/download) and the [Aspire CLI](https://aspire.dev/get-started/install-cli/), which runs the whole app locally
- [uv](https://docs.astral.sh/uv/) (installs Python 3.12+ for you)
- [Node.js](https://nodejs.org/) (LTS) and npm
- [Docker](https://www.docker.com/) for DynamoDB Local (optional: mock mode needs no Docker)
- An [AWS account](https://aws.amazon.com/) and the [AWS CLI](https://aws.amazon.com/cli/) for the Cloud Deployment phase
- [Terraform](https://developer.hashicorp.com/terraform/install) for the Cloud Deployment phase

Install the Aspire CLI:

```bash
curl -sSL https://aspire.dev/install.sh | bash
```

On Windows (PowerShell): `irm https://aspire.dev/install.ps1 | iex`.

## Running locally

[Aspire](https://aspire.dev/) starts everything from one command and gives you a dashboard with each part's logs, traces and URLs. The AppHost is the single file [apphost.cs](apphost.cs).

From the root of the repository:

```bash
aspire run
```

Aspire installs the backend's Python packages (`uv sync`) and the frontend's npm packages (`npm ci`) before starting them.

That starts:

| Resource | What it is |
|---|---|
| `dynamodb` | DynamoDB Local in Docker (in-memory, so data resets on restart) |
| `mailpit` | [Mailpit](https://mailpit.axllent.org/) in Docker: a fake mail server that catches every email the app sends. Its `http` link opens the inbox |
| `google-places-wiremock` | [WireMock](https://wiremock.org/) in Docker, standing in for Google's Places API (stubs in `wiremock/mappings`). It lets the meeting point box suggest places with no Google account or key |
| `api` | The FastAPI backend (`backend/`). Aspire runs `uv sync` for you and creates the `Events` and `Signups` tables on start-up |
| `frontend` | The Vite dev server (`frontend/`). It proxies `/api` to the backend, so there's no CORS setup |

Open the dashboard link printed in the terminal, then click the `frontend` URL. The `api` resource links to the Swagger docs at `/docs`.

The dashboard also shows the backend's traces. Over HTTPS (the default profile) that needs the .NET development certificate to be trusted: run `dotnet dev-certs https --trust` once. Or use the plain-HTTP profile with `aspire run --launch-profile http`.

### Mock mode (no Docker)

The database has a mock, so you can run the app without Docker or AWS:

```bash
LCB_USE_MOCKS=true aspire run
```

(PowerShell: `$env:LCB_USE_MOCKS="true"; aspire run`.)

This skips the DynamoDB and Mailpit containers and runs the backend against its in-memory repository with a few sample clean-ups. Emails are written to the `api` resource's console log instead of being sent. Nothing is saved between runs.

### Signing in locally

Local runs never talk to Cognito. The backend runs with `AUTH_MODE=dev`, which accepts fake tokens of the form `dev:<user_id>:<email>:<name>` (add `:moderator` for a moderator), for example `dev:olivia:olivia@example.org:Olivia Organiser:moderator`. They aren't signed, so the backend refuses `AUTH_MODE=dev` when it is pointed at real AWS DynamoDB.

To try the API with Swagger at `/docs`, click **Authorize** and paste one of those tokens. In Docker mode, sign-up and update emails show up in the Mailpit inbox; in mock mode they appear in the `api` log. The sample clean-ups belong to `dev:dev-organiser:organiser@example.org:Olivia Organiser`.

### Running the parts by hand

You can still run each part without Aspire. Backend, in memory mode (or copy `backend/.env.example` to `backend/.env` to use DynamoDB Local in Docker instead):

```bash
cd backend
uv sync
REPOSITORY_BACKEND=memory SEED_SAMPLE_DATA=true AUTH_MODE=dev uv run uvicorn app.main:app --reload
```

Frontend, in a second terminal (the dev server proxies `/api` to `http://127.0.0.1:8000`):

```bash
cd frontend
npm run dev
```

See [backend/README.md](backend/README.md) for the backend's layout and settings.

### Tests

Backend tests need no Docker or AWS, because DynamoDB is mocked with [moto](https://docs.getmoto.org/):

```bash
cd backend
uv run pytest
```

## Available pages

Paths are relative to the `frontend` URL shown in the Aspire dashboard.

| Path | Page |
|---|---|
| `/` | Home: what this is, and the next three clean-ups |
| `/events` | All clean-ups: search, upcoming grouped by weekend, then finished or cancelled |
| `/events/<id>` | One clean-up: when, where, what to bring, who's going, and a sign-up form. Organisers see Edit and Cancel |
| `/events/<id>/edit` | Organisers and moderators: change a clean-up's details (people signed up are emailed) |
| `/organise` | Post a clean-up (needs an account; asks you to sign in first and keeps what you typed), then a confirmation with a Share button |
| `/our-work` | Litter that was reported and cleaned up, with before and after photos. A report's owner marks it cleaned, with a new photo, from its page |
| `/signin` | Sign in with Google or email, or carry on as a guest. In mock and local mode, pick a demo user instead |
| `/auth/callback` | Where Cognito sends you back after signing in |
| `/my` | Your clean-ups: ones you organise and ones you're going to |
| `/confirm?token=…` | The link in a guest's confirmation email |
| `/unsubscribe?token=…` | The link at the bottom of every email |
| `/admin` | For moderators only: change a clean-up's status or delete it. In mock mode it also shows the demo outbox |

To work on the frontend without any backend, run `npm run dev:mock` in `frontend/`. It uses an in-memory API with sample clean-ups. See [frontend/README.md](frontend/README.md).

## Cost

This architecture is chosen to run at effectively **$0/month** under the AWS Free Tier at this project's scale.

Accounts add little: Cognito's Lite tier is free for the first 10,000 monthly active users, SES costs about $0.10 per 1,000 emails and the daily reminder schedule is within EventBridge Scheduler's free tier. See [infra/README.md](infra/README.md#accounts-sign-ups-and-emails) for setting them up.

An AWS Budgets alert will be configured during the cloud deployment phase.

Full reasoning is available in [Docs/spec.md § 6](Docs/spec.md#6-aws-architecture-cost-optimised).