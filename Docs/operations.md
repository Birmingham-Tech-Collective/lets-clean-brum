# Running the live site

How to look after the deployed app at <https://letscleanbrum.birminghamtechcollective.org>: who has
an account, what they've done, what the logs say, and where to look when something breaks.
Setting the infrastructure up is in [infra/README.md](../infra/README.md); this guide is for after
that.

Moderators can already manage clean-ups and reports in the app at `/admin`. Everything about
**accounts** is done from the AWS CLI, as below.

- [Before you start](#before-you-start)
- [Accounts](#accounts)
- [What someone has done on the site](#what-someone-has-done-on-the-site)
- [Logs](#logs)
- [Email](#email)
- [Deploys](#deploys)
- [Backfill badge credits (once)](#backfill-badge-credits-once)
- [Costs](#costs)
- [Other tasks covered elsewhere](#other-tasks-covered-elsewhere)

## Before you start

You need the AWS CLI signed in to the project's AWS account (shared with deaf-social)
with a role that can read Cognito, DynamoDB and CloudWatch Logs. The GitHub Actions roles can't do
these things on purpose: they're denied `cognito-idp:Admin*`.

```bash
aws sso login --profile <your profile>      # if you sign in through SSO
export AWS_PROFILE=<your profile>
export AWS_REGION=eu-west-2
aws sts get-caller-identity                 # check it's the project's account
```

**Only touch resources named `lets-clean-brum-*`.** The account also holds deaf-social's.

Set these once per terminal. The values come from Terraform's outputs (run
`terraform -chdir=infra/envs/dev init -backend-config="bucket=lets-clean-brum-tfstate-<account id>"`
first if you haven't):

```bash
POOL=$(terraform -chdir=infra/envs/dev output -raw cognito_user_pool_id)   # eu-west-2_…
EVENTS=lets-clean-brum-dev-events
SIGNUPS=lets-clean-brum-dev-signups
REPORTS=lets-clean-brum-dev-reports
CONTRIBUTIONS=lets-clean-brum-dev-contributions
```

> **Git Bash on Windows** rewrites arguments that start with `/` (such as `/aws/lambda/...`) into
> Windows paths, and the log commands then fail with *failed to satisfy constraint*. Run
> `export MSYS_NO_PATHCONV=1` first, or use WSL.

## Accounts

Accounts live in the Cognito user pool. Each one has:

- a **username**: a generated ID for email-and-password accounts, `google_<number>` for "Continue with Google";
- a **`sub`**: the account's ID. The app stores it as `organiser_id` on clean-ups, `user_id` on sign-ups and `reporter_id` on reports;
- a **status**:

  | Status | Meaning |
  |---|---|
  | `CONFIRMED` | email-and-password account whose email address has been verified |
  | `UNCONFIRMED` | signed up but never clicked the verification code |
  | `EXTERNAL_PROVIDER` | signed in with Google |
  | `FORCE_CHANGE_PASSWORD` | created by an admin, never signed in |

**What Cognito doesn't keep:** sign-in history. On the Lite tier, AWS records when an account was
created and last changed, not when, how often or from where someone signed in.
(`admin-list-user-auth-events` answers *This is an add on feature*: it needs Cognito's Plus tier,
which is billed per active user.) "Last modified" moves when the account changes, for example
when a Google user's name is updated at sign-in, so it isn't a reliable "last seen".

### Everyone who has an account

```bash
aws cognito-idp list-users --user-pool-id "$POOL" \
  --query 'Users[].[Attributes[?Name==`email`]|[0].Value, UserStatus, Enabled, UserCreateDate, UserLastModifiedDate]' \
  --output table
```

The columns are email, status, enabled, created and last modified. To get just the number:

```bash
aws cognito-idp list-users --user-pool-id "$POOL" --query 'length(Users)'
```

`list-users` returns at most 60 accounts per call and the CLI fetches the rest for you, so this
works however many there are.

Newest first, as CSV (for a spreadsheet):

```bash
aws cognito-idp list-users --user-pool-id "$POOL" \
  --query 'reverse(sort_by(Users, &UserCreateDate))[].[UserCreateDate, Attributes[?Name==`email`]|[0].Value, UserStatus]' \
  --output text | tr '\t' ','
```

A spreadsheet of people's email addresses is personal data: don't keep it longer than you need,
and don't share it outside the people running the site (see the privacy notice at `/privacy`).

### One person, by email

```bash
EMAIL=someone@example.org
aws cognito-idp list-users --user-pool-id "$POOL" --filter "email = \"$EMAIL\"" \
  --query 'Users[].{username: Username, sub: Attributes[?Name==`sub`]|[0].Value, name: Attributes[?Name==`name`]|[0].Value, status: UserStatus, enabled: Enabled, created: UserCreateDate}' \
  --output table
```

Someone who has used both a password and "Continue with Google" with the same address has **two
separate accounts** (they aren't linked), so this can list two rows.

Keep the username and `sub` for the commands below:

```bash
USERNAME=<username from above>
SUB=<sub from above>
```

Their groups (`moderators`, if they are one). Google accounts are also in an automatic
`<pool id>_Google` group, which you can ignore:

```bash
aws cognito-idp admin-list-groups-for-user --user-pool-id "$POOL" --username "$USERNAME" \
  --query 'Groups[].GroupName' --output text
```

### Moderators

List them:

```bash
aws cognito-idp list-users-in-group --user-pool-id "$POOL" --group-name moderators \
  --query 'Users[].Attributes[?Name==`email`]|[].Value' --output text
```

Add or remove one. They sign out and in again to pick the change up:

```bash
aws cognito-idp admin-add-user-to-group      --user-pool-id "$POOL" --username "$USERNAME" --group-name moderators
aws cognito-idp admin-remove-user-from-group --user-pool-id "$POOL" --username "$USERNAME" --group-name moderators
```

Add each of a moderator's accounts if they have two (password and Google).

### Stop someone using the site

For abuse or a compromised account. Disabling blocks new sign-ins and signing them out of
everywhere stops their sessions from refreshing:

```bash
aws cognito-idp admin-disable-user        --user-pool-id "$POOL" --username "$USERNAME"
aws cognito-idp admin-user-global-sign-out --user-pool-id "$POOL" --username "$USERNAME"
```

A token they already hold keeps working for up to **30 minutes** (the token lifetime set in
`infra/envs/dev/cognito.tf`). Undo with `admin-enable-user`. Disabling doesn't remove what they've
posted: hide or delete their clean-ups and reports from `/admin`.

### Delete an account

People can delete their own account from `/my`. That removes their sign-ups, **cancels the
clean-ups they're organising that haven't happened yet** (their attendees get a cancellation
email), and takes their name off past clean-ups and their reports. **Prefer that.** If you have
to do it for them,
`admin-delete-user` only removes the Cognito account. **None of the rest happens:** their sign-ups
stay, their upcoming clean-ups aren't cancelled and nobody is emailed, and their account ID stays on
what they posted. There's no supported way to do those steps by hand. Ask the person to use `/my`
if at all possible. If you can't, use the commands in the next section to see what they had,
cancel or delete their upcoming clean-ups in `/admin`, and delete their sign-ups as in
[infra/README.md → Delete a guest's data on request](../infra/README.md#delete-a-guests-data-on-request).

```bash
aws cognito-idp admin-delete-user --user-pool-id "$POOL" --username "$USERNAME"
```

This can't be undone. Check the username first.

## What someone has done on the site

Using `$SUB` from [One person, by email](#one-person-by-email).

**Clean-ups they organised.** There's no index on the organiser, so this reads the whole table. That's fine at community scale:

```bash
aws dynamodb scan --table-name "$EVENTS" \
  --filter-expression "organiser_id = :u" \
  --expression-attribute-values "{\":u\":{\"S\":\"$SUB\"}}" \
  --projection-expression "event_id, title, date_time, #s" --expression-attribute-names '{"#s":"status"}' \
  --query 'Items' --output json
```

**Clean-ups they signed up to** while signed in. Guests sign up by email only, so look them up by
address too:

```bash
aws dynamodb scan --table-name "$SIGNUPS" \
  --filter-expression "user_id = :u" \
  --expression-attribute-values "{\":u\":{\"S\":\"$SUB\"}}" \
  --projection-expression "event_id, signup_id, created_at, confirmed" \
  --query 'Items' --output json

aws dynamodb query --table-name "$SIGNUPS" --index-name by_email \
  --key-condition-expression "email = :e" \
  --expression-attribute-values "{\":e\":{\"S\":\"$(echo "$EMAIL" | tr '[:upper:]' '[:lower:]')\"}}" \
  --projection-expression "event_id, signup_id, created_at, confirmed" \
  --query 'Items' --output json
```

**Litter reports they made**, newest first:

```bash
aws dynamodb query --table-name "$REPORTS" --index-name by_reporter \
  --key-condition-expression "reporter_id = :u" \
  --expression-attribute-values "{\":u\":{\"S\":\"$SUB\"}}" \
  --no-scan-index-forward \
  --projection-expression "report_id, title, created_at, #s" --expression-attribute-names '{"#s":"status"}' \
  --query 'Items' --output json
```

**Who has signed up to a clean-up** (the `event_id` is the last part of its address,
`/events/<event_id>`). `confirmed: false` means they haven't clicked the email link yet. Unconfirmed
sign-ups delete themselves:

```bash
EVENT_ID=<event id>
aws dynamodb query --table-name "$SIGNUPS" \
  --key-condition-expression "event_id = :e" \
  --expression-attribute-values "{\":e\":{\"S\":\"$EVENT_ID\"}}" \
  --projection-expression "signup_id, #n, email, created_at, confirmed" --expression-attribute-names '{"#n":"name"}' \
  --query 'Items' --output json
```

**Their badge credits** (what `GET /me/profile` counts): one item per completed clean-up they joined or
organised (`event#<id>`) and per spot they marked cleaned (`report#<id>`):

```bash
aws dynamodb query --table-name "$CONTRIBUTIONS" \
  --key-condition-expression "user_id = :u" \
  --expression-attribute-values "{\":u\":{\"S\":\"$SUB\"}}" \
  --query 'Items[].[item.S, kind.S, credited_at.S]' --output table
```

## Logs

Both functions log to CloudWatch, kept for **14 days**.

| Log group | What runs there |
|---|---|
| `/aws/lambda/lets-clean-brum-dev-api` | the API: every request the site makes |
| `/aws/lambda/lets-clean-brum-dev-reminders` | the 07:00 (UK time) reminder emails |

The API doesn't log each request, only Lambda's own start, end and duration lines, plus warnings
and errors: crashes (with a traceback), emails that couldn't be sent, photo uploads that failed to
decode, and Cognito's signing keys not loading. The functions use Python's default log level, so
`logger.info` messages (such as rejected sign-in tokens) don't appear. The logs answer "what
broke", not "who did what".

Watch live (Ctrl+C to stop), or look back:

```bash
aws logs tail /aws/lambda/lets-clean-brum-dev-api --follow --format short
aws logs tail /aws/lambda/lets-clean-brum-dev-api --since 6h --format short
```

Only the problems from the last 24 hours:

```bash
aws logs filter-log-events --log-group-name /aws/lambda/lets-clean-brum-dev-api \
  --start-time $(( ($(date +%s) - 86400) * 1000 )) \
  --filter-pattern '?ERROR ?Traceback ?WARNING' \
  --query 'events[].message' --output text
```

Did this morning's reminders go out? The log only shows that the function ran (its START, END and
REPORT lines) and any errors. Its "Sent N reminder emails" line is an info message, so it isn't
logged:

```bash
aws logs tail /aws/lambda/lets-clean-brum-dev-reminders --since 24h --format short
```

To see who was actually reminded, look for today's date in `reminded_on`, which is set on each
sign-up as its reminder is sent:

```bash
aws dynamodb scan --table-name "$SIGNUPS" \
  --filter-expression "reminded_on = :d" \
  --expression-attribute-values "{\":d\":{\"S\":\"$(TZ=Europe/London date +%F)\"}}" \
  --projection-expression "event_id, email" --query 'Items' --output json
```

Slow or failing requests also show in the console under **Lambda → lets-clean-brum-dev-api →
Monitor** (invocations, errors, duration) and **API Gateway → the HTTP API → Monitor** (4xx and 5xx).

## Email

The app sends sign-up confirmations and reminders through SES, from the `NOTIFY_FROM_EMAIL`
address. Cognito sends its own account verification and password-reset emails, and those are capped at 50 a day.

```bash
# Are we out of the sandbox, and how much have we sent?
aws sesv2 get-account --query '{production: ProductionAccessEnabled, sentLast24h: SendQuota.SentLast24Hours, max24h: SendQuota.Max24HourSend}'

# Addresses SES refuses to send to (they bounced or complained)
aws sesv2 list-suppressed-destinations --query 'SuppressedDestinationSummaries[].[EmailAddress, Reason, LastUpdateTime]' --output text
```

Both are **account-wide** for `eu-west-2`, so they include anything deaf-social sends from that
region. **While `production` is `false`, the app can't send any email at all**, not even to
addresses verified in SES. In the sandbox, SES also checks the sending role's permission against
each *recipient's* address, and the API's role may only send as `notify_from_email`. Each attempt
logs `Couldn't email …` with `AccessDeniedException … ses:SendEmail … identity/<recipient>`.
Production access fixes it with no code change (see issue #46).

**Guest sign-ups in the meantime.** Guests normally confirm by clicking an emailed link, which
can't work in the sandbox. The repository variable `REQUIRE_GUEST_CONFIRMATION=false` (then run
**Terraform apply** from the Actions tab) lets them count at once, with no email. Check the current
value with `aws lambda get-function-configuration --function-name lets-clean-brum-dev-api --query
'Environment.Variables.REQUIRE_GUEST_CONFIRMATION'`. It isn't verified that the address belongs to
them, so switch it back on (delete the variable and apply again) once `production` is `true`. The
sign-ups made while it was off stay confirmed, and those people will get event and reminder emails.

## Deploys

Everything deploys from GitHub Actions on `main` (the **Actions** tab):

| Workflow | Runs when | Re-run by hand when |
|---|---|---|
| **Terraform apply** | `infra/envs/dev/` changes | a repository variable changed (`USE_SITE_DOMAIN`, `GOOGLE_CLIENT_ID`, …) |
| **Backend deploy** | `backend/` changes | the API answers 503 "hasn't been deployed yet" |
| **Frontend deploy** | `frontend/` changes | `API_URL`, `COGNITO_*` or `CONTACT_EMAIL` changed (they're baked into the build) |

Use **Run workflow** on the workflow's page. Quick health checks:

```bash
curl -s "$(terraform -chdir=infra/envs/dev output -raw api_url)health"           # {"status":"ok"}
curl -sI https://letscleanbrum.birminghamtechcollective.org/ | head -1           # HTTP/2 200
```

**Terraform changes to `infra/envs/dev` go through the Terraform apply workflow on `main` only.**
Don't apply it from your machine unless the site is down and CI can't fix it, and then follow
[infra/README.md → Where Terraform runs](../infra/README.md#where-terraform-runs). `infra/bootstrap` is
the exception: CI never deploys it, so apply it by hand from a clean checkout of `main`
(infra/README.md, steps 1 and 2).

## Backfill badge credits (once)

Badges count credits in the Contributions table, which starts empty, so clean-ups and cleaned spots
from before badges existed don't count until this is run. Run it **once, after** the Backend deploy
that started writing credits (issue #58) has finished.
It credits every completed clean-up's organiser and everyone signed in whose confirmed sign-up still
exists (sign-ups go 30 days after a clean-up, so older attendees can't be recovered), and the
reporter of every report marked cleaned by hand. Running it again is harmless: a credit for the
same thing replaces itself.

Your role needs `dynamodb:Scan` on the events and reports tables, `dynamodb:Query` on the sign-ups
table, and `dynamodb:PutItem` on the contributions table. All five settings below must be set: it
refuses to guess table names. From `backend/`:

```bash
export REPOSITORY_BACKEND=dynamodb EVENTS_TABLE_NAME="$EVENTS" SIGNUPS_TABLE_NAME="$SIGNUPS" \
  REPORTS_TABLE_NAME="$REPORTS" CONTRIBUTIONS_TABLE_NAME="$CONTRIBUTIONS"
uv run python scripts/backfill_contributions.py --dry-run   # says what it would credit
uv run python scripts/backfill_contributions.py             # writes the credits
```

It first prints where it's going (`AWS eu-west-2`) and the four tables: check they're the
`lets-clean-brum-dev-*` ones. If it names a `localhost` address instead, your local `backend/.env`
sets `DYNAMODB_ENDPOINT`: move that file aside while you run this. It never creates tables.

## Costs

The budget `lets-clean-brum-monthly` emails the addresses in `budget_alert_emails` at 80% of `budget_limit_usd` (both set in the bootstrap's `terraform.tfvars`) and
when the forecast passes 100%. It counts the **whole account**, deaf-social included. To see what
this project costs on its own, open **Billing → Cost Explorer** and group by service. Grouping by
the `Project` tag needs the tag activated first under **Billing → Cost allocation tags**.

## Other tasks covered elsewhere

- Taking down a photo urgently: [infra/README.md → Moderation and urgent photo takedown](../infra/README.md#litter-reports-and-photos)
- Deleting a guest's data on request: [infra/README.md → Delete a guest's data on request](../infra/README.md#delete-a-guests-data-on-request)
- Making someone a moderator for the first time: [infra/README.md, step 6](../infra/README.md#accounts-sign-ups-and-emails)
- Google sign-in settings: Google Cloud project `lets-clean-brum` → **Google Auth Platform**. The OAuth client is "lets-clean-brum Cognito (dev)".
