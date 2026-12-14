# Project Spec: "Let's Clean Brum" Litter Pick-Up Organiser (CRUD Edition)

**Client:** Birmingham Tech Collective
**Audience:** Local residents organising and joining neighbourhood litter clean-up events
**Suitable for:** A complete beginner, working solo, over roughly 3–5 weeks part-time
**Stack:** Python (FastAPI) · React · DynamoDB (NoSQL) · AWS, optimised for near-zero cost

---

## 1. Problem statement

Birmingham has plenty of people willing to spend an hour picking litter, but no easy way to find out where and when a clean-up is happening. This project gives people a simple form to post a clean-up event, and a simple page to browse/manage those events. Kept deliberately small: CRUD (Create, Read, Update, Delete) plus accounts, a simple sign-up list, a few emails, and reports of littered areas with a few photos. No maps, no chat.

## 2. Goals

- Create: anyone with an account can post a litter clean-up event via a form
- Read: anyone, signed in or not, can see a list of upcoming events, and view one in detail
- Update: the organiser can edit their event's details and cancel it; a moderator can change any event's status (Upcoming / Cancelled / Completed)
- Delete: a moderator can remove an event (e.g. duplicate or spam)
- Sign up: anyone, with or without an account, can say they're coming, and gets emails if the event changes
- Accounts: sign in with Google, or with an email address and password

**Non-goals:** maps/location pins, photo galleries beyond a few pictures per report, comments or chat, and a full admin back-office. These are natural "v2" additions — see section 10.

## 3. Core user flows

### Flow A: Post a clean-up event (Create)
1. Visitor lands on the homepage, clicks "Organise a clean-up"
2. If they aren't signed in, they're asked to sign in or create an account first (accounts keep spam out), and what they'd typed isn't lost. Browsing and signing up never need an account.
3. Fills in a form:
   - Title (free text, e.g. "Cannon Hill Park litter pick")
   - Description (optional free text: what to bring, how long it lasts; left out of the page if empty)
   - Location (e.g. "Cannon Hill Park, main gate"): a text box that suggests places as you type (Google Places autocomplete, through the API; from three characters, signed in only, 300 searches a person a day). Picking a suggestion fills the box and remembers Google's place id; typing over it forgets the id. It stays a plain text box when search isn't set up. The clean-up page links the location to Google Maps (the exact place when there's a place id, otherwise a search for the text)
   - Date & time (date/time picker)
   - WhatsApp group link (optional): a `https://chat.whatsapp.com/…` invite, shown as a "Join the WhatsApp group" button on the clean-up's public page, so anyone who sees the clean-up can join. Nothing but a WhatsApp group invite is accepted. Organisers can add, change or remove it later (`whatsapp_url: ""` removes it), and changing it emails the people who are coming like any other change.
4. Submits → sees a confirmation screen with a reference number
5. Event is saved to the database with them as its organiser

### Flow B: Browse events (Read)
1. Anyone can visit an `/events` page
2. Sees a list of clean-ups grouped by week: title, location, date & time, with a badge only for a cancelled one. **A clean-up drops off the list a day after it started** (cancelled ones too). If nothing is left to show, the page shows the most recent 10 under a "Past" heading instead, so it is never bare; searching also finds old ones. Past clean-ups aren't deleted: their pages and links keep working
3. Can click into an event to see the full detail on its own page
4. **The event page is kept simple:** a back link and a share icon on one row, then the title, **When** and **Where** (with an "Open in Google Maps" link), the optional details, the sign-up panel, an optional WhatsApp group button and, for the organiser only, the "Who's coming" list and Edit and Cancel buttons. Organiser and posted date sit in one quiet line at the bottom. A status badge only appears when a clean-up is cancelled, completed or its date has passed. The share icon opens the share sheet where there is one, and otherwise copies the link and says "Link copied": there is no box showing the link. Under **When**, an upcoming clean-up has **Add to calendar** (downloads an `.ics` file, built in the browser, with the time in UTC and a two-hour length, because clean-ups have no end time) and a **Google Calendar** link with the same times. Neither is shown for a cancelled or finished clean-up. There is no organiser messaging: that happens in the WhatsApp group the organiser links. See `Docs/screenshots/` for before and after.

### Flow C: Manage events (Update / Delete)
1. The organiser of an event sees "Edit details" and "Cancel this clean-up" on its page. Editing reuses the organise form, pre-filled, and covers the title, description, location and date & time.
1a. **Marking it done:** once the clean-up's start time (Birmingham time) has passed, its organiser also sees **Mark as done**. A dialog asks "Mark this clean-up as done?" ("Not yet" / "Yes, it's done"), saying that sign-ups close, that a linked litter report will show as cleaned, and (to an organiser) that only a moderator can undo it. Moderators, who can edit any clean-up, see the button too. It then shows as Completed. Nobody is emailed. An organiser can't mark it done before it starts, or reopen it afterwards; sending the status it already has is accepted and changes nothing, so a change that stopped half-way can be retried.
2. A simple `/admin` page, for moderators only, lists all events with a status dropdown (Upcoming / Cancelled / Completed) and a "Delete" button next to each
3. Delete removes the event (with a confirmation prompt — "are you sure?")
4. Anyone else who opens `/admin` sees a friendly "Moderators only" message with a link to sign in.

### Flow D: Sign up to a clean-up
1. On an event page, a "Sign up" bar shows how many people are going, with a **Sign up** button
2. A guest presses it and a dialog opens (the form isn't on the page all the time) where they enter their name and email, with Cancel, a close button and Escape to back out; someone signed in just presses the button, with no dialog (their name and email come from their account, whose email Cognito has verified)
3. A signed-in user sees "You're signed up". A guest sees "Check your email": they're sent **one** email asking them to confirm, and are only signed up, counted and emailed once they click the link (`/confirm?token=...`). Then it's "you're going: we'll email you if anything changes and on the morning of the clean-up". This stops anyone using the form to make the app email a stranger.
4. The answer to a guest never depends on whether that email had already signed up (so nobody can discover who is going). Signing up again with the same email never makes a second sign-up; while unconfirmed it re-sends the confirmation at most once every 10 minutes, and unconfirmed sign-ups expire after 7 days.
5. Every email has an unsubscribe link, which cancels that sign-up without needing an account
6. `/my` lists the clean-ups you've organised and signed up to
7. **Leaving:** a signed-in person can take themselves off an upcoming clean-up, from a "Leave" button on `/my` or in the "You're signed up" panel on the event page. A dialog asks "Leave this clean-up?" ("Keep my place" / "Yes, leave"); afterwards the clean-up disappears from `/my` (announced to screen readers) and the count drops. Guests leave with the unsubscribe link in any email. Leaving is only possible while the clean-up is upcoming.
8. **Who's coming:** only the organiser of a clean-up sees a "Who's coming (N)" section on its page: the names of everyone confirmed, in the order they signed up, with guests marked "(guest)", or "No one has signed up yet". It shows names only, never email addresses, and nobody else sees it (moderators included). Everyone else sees just the number going, in the sign-up panel.

### Flow E: Privacy and deleting your account
1. **Privacy notice:** `/privacy` explains in plain English who is responsible (the Birmingham Tech Collective), what is collected, why, who can see what (only the organiser sees attendee **names**, never emails; everyone sees how many are going), where it's kept (AWS London), how long (confirmed sign-ups are deleted 30 days after the clean-up, unconfirmed guest sign-ups after 7 days, with automatic deletion taking up to about two days to happen, accounts until deleted; backups kept up to 35 days), the person's rights (including complaining to the ICO) and how to delete their details. It shows a "Last updated" date and is linked from the footer, the sign-up panel and the sign-in page. The contact address comes from the optional build setting `VITE_CONTACT_EMAIL` (repository variable `CONTACT_EMAIL`); without it the page points to the collective's GitHub. The wording needs the owner's review: it describes what the app does and isn't legal advice, and it must change whenever the app collects something new.
2. **Delete my account:** a section at the bottom of `/my`. Its dialog says what will happen (sign-ups removed; upcoming clean-ups you organise are cancelled and everyone signed up is emailed; past ones stay without your name, shown as "a former organiser"; your sign-in is deleted) and only goes ahead once the person types `DELETE`. The field is labelled, a wrong entry gives an error message and returns focus to the field, and cancelling returns focus to the button that opened it.
3. **What happens on the server** (`DELETE /me`, in this order so a failed attempt can simply be repeated): every sign-up the account made is deleted (found by email and by account id); their badge credits are deleted (Flow G); each clean-up they organise is cancelled if upcoming, using the normal cancellation email with the reason "the organiser closed their account", and then loses its organiser id and name (a report that clean-up was organised for goes back to "needs a clean-up"); each report they posted loses its reporter id and name (the report and its photos stay: they are about places, and show "a former member"); finally the Cognito user is deleted. Deleting a user that's already gone counts as success.
4. **Afterwards** the browser forgets the session. With Cognito it is sent through Cognito's logout page back to the home page (which only accepts the plain `/` address, so a one-time flag carries the message); elsewhere it goes to `/?account=deleted`. Either way the home page shows a notice in a status region: "Your account and the details we held about you have been deleted." (and removes `?account=deleted` from the address so a reload doesn't show it again). Clean-ups whose organiser has gone show "Organised by a former organiser". The cancellation emails go out before each event is marked cancelled, so a crash and retry can email twice but can't skip anyone.

### Flow F: Report a littered area
1. Anyone can browse `/reports`: newest first, each with a photo, title, location and a status of "Needs a clean-up", "Clean-up planned" or "Cleaned". Reporting and uploading photos need an account (it keeps spam out).
2. A signed-in person fills in a title (up to 100 characters), a description, a location (free text, like clean-ups) and adds up to 4 photos. Each photo is uploaded on its own (`POST /photos`) as soon as it's chosen, and the report is then posted with the returned photo ids (`POST /reports`).
3. **Photos are public** to anyone who has the address, as soon as the report is posted. The server checks each upload by looking at its contents (JPEG, PNG or WebP; a file can't pass as one by being named `.jpg`), refuses large pictures (over 16 megapixels, judged from the header before decoding, whatever the format) and re-encodes it as a JPEG at most 1600 pixels across. **All metadata is removed**: the GPS position, camera, time and any embedded profile or comment never reach storage. The pictures people see show only what the photo itself shows. Up to 4 MB per upload (the web app shrinks pictures first, so real ones are a few hundred KB; Lambda's request limit is 6 MB and a binary upload arrives about a third bigger). A request over the limit is refused with `413` from its `Content-Length` before the body is read, and a body with no declared length is cut off as soon as it passes the limit. Decoding a 16 megapixel picture peaks at about 40 to 55 MB (JPEG, decoded at reduced scale), 80 to 175 MB (PNG) and 250 to 285 MB (WebP) above the app's idle memory, which is why the API Lambda is sized at 1024 MB.
4. An upload is **staged** (private, tagged with who uploaded it) until a report is posted with it. Nothing in the app removes uploads nobody uses: that relies on the photos bucket's lifecycle rule expiring `staged/` after a day (in practice 24 to 48 hours, as S3 runs lifecycle rules once a day; infrastructure, PR E). Only the uploader can attach a staged photo, and each can be used once (a second use is a `409`; the check-and-move isn't atomic in S3, so the same person submitting the same photo twice at the same instant could in theory put it on two of their own reports); it is then moved to its permanent public address.
5. **Limits per account:** 20 photo uploads and 10 reports per UTC day. Past them the API answers `429`. Both are atomic counters (one conditional write each), so a burst of simultaneous requests can't get past them, and deleting a report doesn't give a slot back. A refused or unusable upload still counts, because it costs the same to process; a report that fails validation doesn't. The counters live in the Reports table with an `expires_at`, and rely on **DynamoDB TTL being enabled on `expires_at`** for that table to tidy up (infrastructure, PR E); they are correct without it, as the date is part of the key. These are cheap, simple brakes on a mistake or a spammer, not a defence against a determined one.
6. The reporter can edit the title, description and location while the report is open, delete the report, or delete any of its photos. A **moderator** can also edit, delete, **hide** a report (it disappears from the list and from other people's view, and only moderators and the reporter can open it) and set its status to open or cleaned (planned happens only by organising a clean-up; forcing a report open also unlinks its clean-up). Hiding does not make the photos private: they stay reachable by their (unguessable) addresses until a moderator deletes the report or the photo. Edits only write the fields sent and only if the report hasn't changed since it was read: a clash with someone else's change is retried, and if it keeps clashing the answer is `409`.
   **Photo caching and urgent takedown:** photos are served with `Cache-Control: public, max-age=3600`, so once a photo or report is deleted, browsers and CloudFront stop serving it within about an hour. For something that can't wait (abuse, a face, a house number), the runbook is: delete the photo (or the report) first, then invalidate `/photos/<report_id>/*` on the CloudFront distribution (`aws cloudfront create-invalidation --distribution-id <id> --paths "/photos/<report_id>/*"`, by someone with that permission; the API doesn't hold it). It is also in `infra/README.md`.
7. **From report to clean-up:** a signed-in person can organise a clean-up from an open report (`POST /events` with `report_id`), with its details pre-filled. The report becomes "planned" and shows a link to the clean-up; when the clean-up is marked completed (by its organiser or a moderator) the report becomes "cleaned"; if the clean-up is cancelled or deleted the report goes back to "needs a clean-up" and can be picked up again. Only one clean-up can have a report at a time, and a hidden, planned or cleaned report can't be taken.
8. `/my` lists your own reports (including any a moderator has hidden).
9. **Account deletion** keeps the reports and their photos (they are about places, not people) but removes the reporter's id and name: they show as "a former member".
9a. **Marking a report cleaned, with a new photo:** on your own report (while it isn't cleaned) a **Mark as cleaned** button opens the photo picker straight away, then a sheet where the photos upload (at least one, up to 4, the same checks, shrinking and daily limit as a report's photos) with an optional note (up to 500 characters). It goes live at once, as "Cleaned", with the report's own photos as "Before" and the new ones as "After"; a moderator can hide it or delete a single photo. The reporter or a moderator can **Mark as not cleaned**, which deletes the after photos and puts the report back to open. Moderators can also mark any report cleaned. Marking cleaned lets any clean-up planned for the report go (it carries on as its own clean-up), so cancelling that clean-up later can't reopen a cleaned report.
9b. **Our work (`/our-work`, in the header):** a count of spots cleaned (cleaned reports that aren't hidden) and clean-ups held (completed clean-ups, which have no photos), then a feed of cleaned reports, newest first, each with the before and after photo side by side (just the before photo for one a moderator set to cleaned without an after photo), 12 at a time. It leaves out a "people who took part" count on purpose: sign-up records are deleted 30 days after a clean-up.
10. **In the web app:** the header has "Clean-ups", "Reports" (`/reports`, the public list), one "Organise a clean-up" button and an account link (the signed-in name, linking to `/my`, or "Sign in"); on phones it is a single slim row with a "Menu" button that opens these as a list. "Report litter" (`/reports/new`) is a button on the home page and the reports page, not in the header. `/reports/new` needs an account (a guest is sent to sign in and back; the typed text is kept, the photos are picked again). Each photo is **shrunk in the browser** (drawn to a canvas at most 1600 pixels across, exported as a JPEG at about 85% quality, which also drops its metadata and turns formats such as HEIC into JPEG where the browser can read them) and **uploaded as soon as it is chosen**, with its own status (preparing, uploading, ready, failed with Retry) and a Remove button; previews are the local picture, because a staged photo has no public address yet. Pressing "Post report" while photos are still uploading queues the post (announced as "Waiting for photos to upload…") and sends it when they have landed, unless one fails. A failed photo offers Retry only when trying again could help (network or server errors); refusals (too big, not a picture, daily limit, sign-in run out) show the reason and Remove. Originals are not size-limited in practice (48 to 50 megapixel phone photos are fine, since only the 1600 pixel version is uploaded; absurd ones over 200 megapixels are refused before they are drawn), and uploads still in flight are cancelled when a photo is removed or the form is left. Files that aren't pictures, or that the browser can't decode, are refused with a message, and the daily limits (`429`) are explained in plain words. Displayed photos have the alt text "Photo N of <title>". `/reports/:id` shows the gallery, details, reporter ("a former member" if gone), status and the linked clean-up; the reporter can edit (while open), delete the report or a photo; a moderator can also hide or unhide it. Anyone can press "Organise a clean-up here" on an open report: it opens `/organise?report=<id>` with the title ("Clean-up: …"), place and description filled in and a "From report" note, and the clean-up is posted with that `report_id`. A clean-up started from a report links back to it ("Started from a litter report"). `/my` has a "My reports" section, and `/admin` lists every report (hidden ones included) with Hide/Unhide, a status choice (Needs a clean-up or Cleaned) and Delete for the report and each photo, each delete behind a confirmation.

### Flow G: Badges for your clean-ups
1. **What counts**, one each: a clean-up you **joined** (signed in, confirmed sign-up) once it is marked completed; a clean-up you **organised** once completed (once only, even if you also signed up: organising wins); a report you **marked cleaned yourself** with an after photo (`POST /reports/{id}/resolve`; a moderator who does this gets the credit). Not counted: guests, a moderator setting a report to cleaned without photos, and a report cleaned because its clean-up was completed (the clean-up counts instead).
2. **A credit lasts only while the thing is done:** setting a completed clean-up back to upcoming or cancelled, or deleting it, takes back everyone's credit for it; marking a report not cleaned, a moderator setting it open, or deleting it takes back the credit for cleaning it. Completing again credits again. Every step can be repeated without counting twice, and re-sending the status a clean-up already has finishes a change that stopped half-way.
3. **Why a table of its own:** sign-ups are deleted 30 days after a clean-up, so a count can't be worked out later from them. A credit is written to `Contributions` when the thing is done (see § 4). Completing a clean-up writes its credits after the status (a repeat of the status finishes the job); marking a report cleaned writes the credit first and takes it back if saving fails (a repeat of a cleaned report is refused); undoing and deleting take credits back before their own write. So a failure part-way is put right by repeating the request.
4. `GET /me/profile` gives your own counts: `{cleanups, joined, organised, spots_cleaned}`, where `cleanups` is the other three added up. Only you can see yours: there are no public profiles or leaderboards.
5. **Deleting your account** deletes your credits (Flow E).
6. **Before badges existed:** `backend/scripts/backfill_contributions.py` (run once after the deploy; see `Docs/operations.md`) credits completed clean-ups (organiser and any sign-ups still kept) and reports marked cleaned by hand (the reporter).

### Roles and permissions

| Who | Can do |
|---|---|
| **Guest** (not signed in) | Browse events and reports, see attendee counts, sign up with a name and email, unsubscribe from an email link |
| **Signed-in user** | Everything a guest can, plus post clean-ups, sign up in one click, see their own sign-ups, leave a clean-up, report a littered area with photos, edit or delete their own reports (and organise a clean-up from an open one), and delete their own account and data |
| **Organiser** (the account that posted an event) | Edit that event's details and cancel it while it is still upcoming, mark it completed once it has started (not reopen it), and see the names of who's coming |
| **Moderator** (member of the `moderators` group in Cognito) | Edit any event's details, set any status, delete any event, see who's coming to any event, edit, hide, delete and set the status of any report (and delete any photo), and use `/admin` |

Events created before accounts existed have no organiser, so only moderators can edit them.

The API answers **401** when you need to sign in (no token, or an invalid or expired one) and **403** when you're signed in but not allowed to do that.

### Notifications

People who've signed up (and confirmed) get emails (plain text plus simple HTML, with the event title, when, meeting point, a link to the event and an unsubscribe link):

0. **Confirm you're coming** — sent once to a guest when they sign up (see Flow D). Unconfirmed sign-ups get nothing else.
1. **Event updated** — when an upcoming event's title, description, location or date & time change, or when it's reopened. One email per attendee listing what changed, old → new.
2. **Event cancelled** — when an upcoming event is cancelled, or deleted by a moderator (their sign-ups are then removed).
3. **Happening today** — every morning at 07:00 (Europe/London), to everyone confirmed on an upcoming event that is on that day and hasn't started yet. Each reminder is claimed with a conditional write before it is sent, so a retry or overlapping run never sends it twice; if the send fails the claim is released so the next run can try again.

Marking an event completed doesn't send anything. A failure to deliver one email never blocks the change that triggered it, and emails to a crowd go out a few at a time (at most 8 in parallel). Deleting an event removes it and its sign-ups first, then emails the attendees. In mock and local development the emails are logged or caught by Mailpit instead of being sent.

## 4. Data model (DynamoDB)

DynamoDB is NoSQL, so there's no schema to enforce — but the app should always write/read this shape consistently:

**Table: `Events`**
| Attribute | Type | Notes |
|---|---|---|
| `event_id` | String (UUID) | **Partition key** |
| `title` | String | e.g. "Cannon Hill Park litter pick" |
| `description` | String | what to bring, meeting point details |
| `location` | String | free text, e.g. "Cannon Hill Park, main gate" |
| `place_id` | String, optional | Google's id for the place `location` was picked from; left out when it was typed |
| `date_time` | String (ISO 8601) | when the clean-up happens |
| `whatsapp_url` | String, optional | invite link to the organiser's WhatsApp group; left out when there isn't one |
| `status` | String | upcoming / cancelled / completed — default "upcoming" |
| `created_at` | String (ISO 8601) | set automatically on create |
| `organiser_id` | String | the Cognito user id of whoever posted it. Missing on events from before accounts, which only moderators can edit |
| `organiser_name` | String | their display name, shown on the event page |

**Table: `Signups`**
| Attribute | Type | Notes |
|---|---|---|
| `event_id` | String (UUID) | **Partition key** — one query lists an event's sign-ups |
| `signup_id` | String | **Sort key**: a hash of `event_id` + the lower-cased email, so there is exactly one possible sign-up per person per event and a conditional write stops duplicates |
| `name` | String | |
| `email` | String | lower-cased; one sign-up per (`event_id`, `email`) |
| `user_id` | String | the Cognito user id, if they were signed in; missing for guests |
| `created_at` | String (ISO 8601) | |
| `unsubscribe_token` | String | random and secret; the key to the unsubscribe link in each email. Never returned by the API |
| `reminded_on` | String (date) | the day the "happening today" email was claimed, so it isn't sent twice |
| `confirmed` | Boolean | guests start `false` and become `true` when they click the link in the confirmation email; signed-in users are `true` straight away |
| `expires_at` | Number (Unix time) | when the sign-up is dropped. Unconfirmed sign-ups get 7 days; on confirmation (and for signed-in users, straight away) it becomes **30 days after the clean-up starts**, and it follows the event if an organiser changes its date. It is the table's **TTL** attribute, so DynamoDB deletes lapsed ones (lazily, so the API also ignores them). Sign-ups made before this rule have no expiry and stay until the event is deleted |
| `confirmation_sent_at` | String (ISO 8601) | when the confirmation email last went out, to limit re-sends |

**Table: `Reports`**
| Attribute | Type | Notes |
|---|---|---|
| `report_id` | String (UUID) | **Partition key** |
| `title` | String | up to 100 characters |
| `description` | String | up to 2000 |
| `location` | String | free text, up to 200 |
| `place_id` | String, optional | Google's id for the place `location` was picked from in the search; left out when it was typed |
| `status` | String | `open` (needs a clean-up) / `planned` / `cleaned` |
| `hidden` | Boolean | set by a moderator: hidden from the list and from everyone but moderators and the reporter |
| `after_photos` | List of `{photo_id, key}` | 1 to 4 pictures of the spot after it was cleaned, from "Mark as cleaned"; same key layout as `photos`. Left out if there are none |
| `resolved_at` | String (ISO 8601) | when it was marked cleaned by hand; left out otherwise |
| `resolution_note` | String | the optional note, up to 500 characters |
| `photos` | List of `{photo_id, key}` | 0 to 4. `key` is where the picture is stored: `photos/<report_id>/<photo_id>.jpg` |
| `created_at` | String (ISO 8601, UTC, to the second) | sort key of the `by_reporter` index, so strings sort in time order |
| `reporter_id`, `reporter_name` | String | who posted it. Removed (not blanked) when that account is deleted, which also drops the report from `by_reporter` |
| `event_id` | String | the clean-up organised for it, while there is one |

The same table holds one small counter item per account per day, `quota#<user_id>#<yyyy-mm-dd>` (`uses` and an `expires_at` TTL), bumped with a conditional write to enforce the 20 uploads a day. They are skipped when listing reports and aren't in `by_reporter`. `Events` gains an optional `report_id`.

`by_reporter` (partition key `reporter_id`, sort key `created_at`) answers "my reports" and "how many has this person posted in 24 hours". Listing all reports is a scan, like events: fine at this scale.

**Table: `Contributions`** (badge credits, Flow G)
| Attribute | Type | Notes |
|---|---|---|
| `user_id` | String | **Partition key**: the Cognito user id. One query lists someone's credits |
| `item` | String | **Sort key**: what it was for, `event#<event_id>` or `report#<report_id>`. One credit per person per item, so crediting again replaces it |
| `kind` | String | `joined` / `organised` / `cleaned` |
| `credited_at` | String (ISO 8601, UTC) | when it was credited |

`by_item` (partition key `item`, `KEYS_ONLY`) finds everyone credited for one clean-up or report, to take the credits back. No TTL: credits last until the thing is undone or the account is deleted.

**Photos** are not in DynamoDB: a private S3 bucket holds `staged/<photo_id>.jpg` (an upload nobody has used yet; the uploader's id is in the object metadata) and `photos/<report_id>/<photo_id>.jpg` (attached to a report). CloudFront serves `photos/*` from the bucket (nothing else is public), so a photo's address is the site's address plus its key, e.g. `https://<site>/photos/<report_id>/<photo_id>.jpg`. Locally the files live in a folder or in memory and the API serves `GET /photos/...` itself. Photos are cached for an hour (`max-age=3600`), not longer, so deletions take effect promptly (see Flow F). Report ids are checked for shape (letters, digits and hyphens, at most 64) before the database is touched, so ids that can't be reports, such as the counter items, are plain `404`s.

Two global secondary indexes (GSIs), both on-demand: `by_email` (partition key `email`) finds one person's sign-ups and spots duplicates, and `by_token` (partition key `unsubscribe_token`) looks up an unsubscribe link. Both are good small lessons in modelling for the questions you ask, not just the data you store.

**Why a UUID instead of an auto-increment ID:** DynamoDB doesn't do auto-increment natively — generating a UUID in the FastAPI backend on create is the standard, simplest approach, and it's a good early lesson in why NoSQL primary keys work differently from SQL ones.

### API

All bodies are JSON. Send `Authorization: Bearer <Cognito ID token>` where an account is needed.

| Method and path | Who | What |
|---|---|---|
| `GET /events`, `GET /events/{id}` | anyone | Read. Each event has `organiser_name`, `can_edit` (whether *you* may edit it) and `can_view_attendees` (whether you may see who's coming: only the organiser, at any status) |
| `POST /events` | signed in | Post a clean-up; you become the organiser. Optionally send a `report_id` to organise it for an open, visible report (`422` if it isn't): the report becomes planned. Events have a `report_id` in responses |
| `PATCH /events/{id}` | organiser or moderator | Send **either** `{status}` **or** any of `title`, `description`, `location`, `date_time`, `whatsapp_url` (not both). Organisers can set status to `cancelled` while it is upcoming, or to `completed` once it has started (Birmingham time); anything else is `403` |
| `DELETE /events/{id}` | moderator | Delete |
| `POST /events/{id}/signups` | anyone | Sign up. Guests send `{name, email}` and always get `{"status": "check_your_email"}`; signed-in users can send nothing and get their own sign-up back |
| `POST /signups/confirm` | anyone with the token | `{token}` from the confirmation email confirms a guest sign-up |
| `GET /locations/autocomplete?input=` | signed in | Place suggestions `[{place_id, text, main_text, secondary_text}]` for the location box. Empty under three characters; `429` after 300 searches a day; `503` if place search isn't set up (the box is then plain text) |
| `GET /events/{id}/signups/count` | anyone | `{count}` of confirmed sign-ups |
| `GET /events/{id}/signups` | the organiser only | Who's coming: `[{name, signed_up_at, guest}]` for confirmed sign-ups, in sign-up order. Names only, never emails. `403` for anyone else |
| `DELETE /events/{id}/signups/me` | signed in | Leave: removes your own sign-up. `204`; `404` if you weren't signed up; `409` if the clean-up isn't upcoming |
| `POST /unsubscribe` | anyone with the token | `{token}` cancels that sign-up |
| `GET /me` | signed in | Who you are, and whether you're a moderator |
| `GET /me/profile` | signed in | Your badge counts (Flow G): `{cleanups, joined, organised, spots_cleaned}`. Only your own; `401` when signed out |
| `GET /me/events` | signed in | The clean-ups you organised, soonest first |
| `DELETE /me` | signed in | Delete your account and data (Flow E): your sign-ups and badge credits go, upcoming clean-ups you organise are cancelled (attendees emailed) and every clean-up you organised loses your name, the reports you posted lose your name (the reports and photos stay), then your Cognito user is deleted. `204`; safe to repeat |
| `POST /photos` | signed in | Upload one picture (multipart form field `file`; JPEG, PNG or WebP, up to 4 MB) for a report. Returns `{photo_id}`; the picture is private until a report is posted with it. `413` too big, `422` not an acceptable picture, `429` over 20 a day |
| `POST /reports` | signed in | `{title, description, location, photo_ids: [up to 4]}`. The photos must be your own staged uploads (otherwise `422`); they become public. `429` over 10 reports in a UTC day. A photo that was used a moment ago by another request is a `409` |
| `GET /reports`, `GET /reports/{id}` | anyone | Reports, newest first, with `photos` (`{photo_id, url}`), `reporter_name` (null for a deleted account), `status`, `event` (the linked clean-up, if any) and `can_edit` / `can_delete` / `can_moderate`. Hidden reports are left out and `GET`ting one is a `404`, except for moderators and its reporter. `?include_hidden=true` lists them too: `401` if you're not signed in, `403` if you're not a moderator. There is no pagination and the list is a table scan (a known limit, fine at community scale; add pagination and a status index before it grows) |
| `PATCH /reports/{id}` | reporter or moderator | Any of `title`, `description`, `location` (the reporter only while the report is open; moderators any time), and `hidden` and `status` (moderators only; `open` or `cleaned`, and `open` also unlinks any clean-up; `planned` is `422`). `409` if the report keeps changing underneath the request |
| `POST /reports/{id}/resolve` | reporter or moderator | Mark it cleaned: `{photo_ids: [1 to 4 of your own staged uploads], note?}`. Returns the report. `422` without a photo, with someone else's photo, a note over 500 characters, or if it is already cleaned; `403` for anyone else; the report is `cleaned`, `after_photos`, `resolved_at` and `resolution_note` are set and any clean-up link is dropped |
| `POST /reports/{id}/unresolve` | reporter or moderator | Take "cleaned" back: deletes the after photos and sets it to open. `422` if it isn't cleaned |
| `DELETE /reports/{id}` | reporter or moderator | Delete a report and all of its photos, after photos included. `204` |
| `DELETE /reports/{id}/photos/{photo_id}` | reporter or moderator | Remove one photo (a report's own or an after photo). `204`; `404` if it isn't on the report |
| `GET /me/reports` | signed in | Your reports, newest first, including any a moderator has hidden |
| `GET /photos/{report_id}/{photo_id}.jpg` | anyone | Local development only: the API serves stored pictures itself. In AWS this is a `404` and CloudFront serves them |
| `GET /me/signups` | signed in | The clean-ups you've confirmed you're going to (each has `event_id` and its `event`, including `status`, so the UI knows whether you can still leave) |

Errors keep one shape: `404 {"detail": "Event not found"}`, `422` with a list of field errors, `401` (with `WWW-Authenticate: Bearer`), `403`, `409` (the action doesn't fit the event's state, e.g. leaving a clean-up that has finished), `413` (a picture over 4 MB, or any request body that is far too big) and `429` (a daily limit reached).

### Accounts

Accounts are [Amazon Cognito](https://aws.amazon.com/cognito/): a user pool with email + password sign-up and Google as a federated identity provider, using Cognito's managed login page and the OAuth2 authorization code flow with PKCE. The backend verifies the ID token (signature against the pool's public keys, issuer, audience, expiry, and that the email is verified) on each request; there are no sessions to store. Deleting an account calls Cognito's `AdminDeleteUser` through an `AccountDirectory` port (the Cognito adapter uses the token's `cognito:username`; local development just records the deletion), and the API's IAM role is allowed that one call on the user pool. **Accepted risk:** deleting the Cognito user doesn't revoke ID tokens already issued, and the API only checks a token's signature and claims, so a deleted person's token (or another open tab, or a request already in flight) can still act until it expires, for example posting a clean-up under the deleted id. To keep that window short the app client's ID and access tokens last 30 minutes; refresh tokens (30 days) keep people signed in, and the frontend refreshes the ID token shortly before it expires. A "deleted accounts" check on every request, or global sign-out (which revokes refresh tokens, not ID tokens), would cost more than the risk is worth for now. A backend test documents the behaviour. Local development swaps in fake `dev:` tokens (see the backend README), which the backend refuses to accept when running against real AWS.

**Access pattern to keep in mind:** since this is NoSQL, "list all events" means scanning the whole table — fine at this scale (a few hundred/thousand rows), but worth explicitly noting as a NoSQL modelling lesson: in a bigger system you'd add a secondary index (e.g. on `status` or `date_time`) rather than scanning. Not needed for v1.

## 5. Suggested tech stack

- **Frontend:** React (Vite for the build tooling — faster and simpler to configure than Create React App)
- **Backend:** Python + FastAPI (great for beginners: automatic interactive API docs at `/docs`, clear typing, minimal boilerplate)
- **Accounts:** Amazon Cognito (free for the first 10,000 monthly users)
- **Email:** Amazon SES, with a scheduled Lambda (EventBridge Scheduler) for the morning reminders
- **Database:** Amazon DynamoDB (NoSQL, serverless, generous always-free tier — see cost notes below)
- **Backend hosting:** AWS Lambda (via [Mangum](https://mangum.io/) to wrap the FastAPI app) + API Gateway
- **Frontend hosting:** Amazon S3 (static site) + CloudFront (CDN + HTTPS), at letscleanbrum.birminghamtechcollective.org with a free ACM certificate (the DNS stays with the domain's current provider, so no Route 53 cost)
- **Infrastructure as code:** AWS SAM or the CDK (Python) — optional for v1, but a good habit to build; makes teardown/rebuild trivial

## 6. AWS architecture (cost-optimised)

```
 Browser
    │
    ▼
 CloudFront (HTTPS, caching)
    │
    ▼
 S3 bucket (static React build — index.html, JS, CSS)
    │
    │  (API calls from the React app go here instead)
    ▼
 API Gateway (HTTP API — cheaper than REST API)
    │
    ▼
 Lambda (FastAPI app via Mangum)
    │
    ├──▶ DynamoDB (Events, Signups + Reports tables, on-demand billing)
    └──▶ S3 photos bucket (private; report photos, which CloudFront serves
         at /photos/* so the browser fetches them straight from the CDN)

 Beside it: Cognito (sign-in), SES (email), and a second small Lambda that
 EventBridge Scheduler runs at 07:00 each morning to send "happening today" emails
```

**Why this shape is the cheapest realistic option:**
- **Lambda + API Gateway (HTTP API, not REST API)** — you only pay per request; at community-project traffic levels (a few hundred submissions a month) this stays well within the AWS Free Tier (1M free Lambda requests/month, 1M free HTTP API calls/month for the first 12 months, and Lambda's free tier is actually permanent, not just 12 months)
- **DynamoDB on-demand billing** — no idle server cost; you pay per read/write, and DynamoDB's free tier gives 25 GB of storage in both modes, but its 25 RCU/WCU apply only to *provisioned* capacity. On-demand is billed per request, which comes to pennies at this project's scale
- **S3 + CloudFront for the frontend** — static hosting is pennies per month; S3 storage for a small React build is fractions of a cent, and CloudFront's free tier covers 1TB of data transfer/month for the first year
- **No EC2, no RDS, no NAT Gateway** — these are the classic AWS cost traps for small projects (an always-on EC2 instance or RDS database can run $15–50+/month even when idle; NAT Gateways alone can cost $30+/month). This architecture avoids all three by staying fully serverless.

**Realistic monthly cost estimate for this project:** low single-digit dollars, and likely **close to $0** for the first 12 months under the AWS Free Tier (DynamoDB on-demand requests cost pennies). Set up **AWS Budgets** with a $5 or $10 alert as a safety net from day one — this is good practice regardless of scale and costs nothing itself.

## 7. Suggested build order (milestones)

Each step maps directly onto one CRUD operation, so progress is easy to see. Local development happens without AWS at all until step 7 — this keeps the early learning curve focused on the app, not the cloud.

1. **Static form, no backend** — React form component, no saving yet
2. **Local FastAPI backend + Create** — run FastAPI locally, use a local DynamoDB instance ([DynamoDB Local](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/DynamoDBLocal.html) runs in Docker, no AWS account needed yet), wire the form to POST a new event
3. **Read (list view)** — build `/events` in React to fetch and display all saved events (FastAPI scans the table)
4. **Read (detail view)** — click an event to see its own page with full detail (FastAPI gets one item by `event_id`)
5. **Update** — build the admin edit screen to change an event's status
6. **Delete** — add the delete button with a confirmation step
7. **Deploy to AWS** — create the real DynamoDB table, package the FastAPI app for Lambda with Mangum, set up API Gateway, build and upload the React app to S3, put CloudFront in front of it
8. **Polish** — tidy up styling, make sure it works on a phone screen, add basic empty-states ("No clean-ups scheduled yet")

## 8. What "done" looks like for v1

- A resident can sign in and post a clean-up event in under a minute, from any device
- Anyone can sign up to a clean-up and gets an email if it changes
- Anyone can browse the list of upcoming events and open one for detail
- The organiser can edit or cancel their event; a moderator can update a status or delete any event
- Live on a real HTTPS URL via CloudFront, backend fully serverless on AWS
- Running at effectively $0/month cost under the Free Tier, with a budget alert in place

## 9. Good learning opportunities baked in

- Forms and basic client-side validation in React
- Building a REST API with FastAPI: POST (create), GET (read), PUT/PATCH (update), DELETE
- FastAPI's automatic `/docs` page — a great way to test the API before the frontend is even built
- NoSQL data modelling fundamentals: partition keys, UUIDs instead of auto-increment, why "list everything" works differently than in SQL
- The full "request → API Gateway → Lambda → DynamoDB → response" loop, seen end to end
- Real (if small) cloud deployment experience: Lambda, API Gateway, S3, CloudFront, IAM permissions
- Cost-awareness as a design constraint, not an afterthought — a genuinely valuable habit for a junior developer

## 10. Natural next steps, once CRUD feels solid

Keep these off the table for v1, but they're the obvious next lessons:

- Before/after photos on clean-ups themselves (report photos already exist; see Flow F), and direct-to-S3 presigned uploads if photos ever outgrow going through the API
- A map pin instead of free-text location
- Sign-up limits and a waiting list, or organisers messaging their attendees
- Calendar (.ics) invites in the emails
- Infrastructure as code with AWS SAM/CDK if not already used, so the whole stack can be rebuilt with one command
- A secondary index on `status` or `date_time` if the events list grows large enough that scanning becomes noticeably slow

## 11. Open questions to settle before starting

- Who organises/monitors clean-up events in practice — will Birmingham Tech Collective or local litter-picking groups staff it, or is this a demo/portfolio piece?
- Any specific area or ward of Birmingham to focus on for a soft launch, to get real test users?
- Who holds the AWS account/billing for this — the org, or the developer's own account to start? Worth deciding before deployment (step 7) so the Free Tier and budget alerts are on the right account.
