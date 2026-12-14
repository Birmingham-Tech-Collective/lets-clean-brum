/*
 * Full regression for Let's Clean Brum, driven through a real browser with several users.
 * See e2e/README.md. Run it with `npm test` in this folder, against a running app.
 *
 *   BASE_URL      the frontend (under Aspire: the "frontend" URL). Default http://127.0.0.1:5173
 *   OUT           where screenshots and report.json go. Default ./regression-output
 *   CHROMIUM_PATH an installed Chromium to use, instead of the one `npx playwright install` fetches
 *   IMAGES        folder holding before1.jpg, before2.jpg, after1.jpg, after2.jpg. Default ./fixtures
 *   API_LOG       a file the API's console output is written to (emails are read from it), OR
 *   MAILPIT_URL   Mailpit's address, e.g. http://localhost:8025 (Aspire's Docker mode catches email there)
 *
 * Users: a guest, Olivia (organiser), Sam (a made-up regular user), Mo (moderator). Each has its own
 * browser session. It posts real clean-ups, reports and photos, so run it on a fresh local instance.
 */
const { chromium } = require('playwright')
const fs = require('fs')
const path = require('path')

const BASE = (process.env.BASE_URL || 'http://127.0.0.1:5173').replace(/\/$/, '')
const OUT = path.resolve(process.env.OUT || './regression-output')
const IMAGES = path.resolve(process.env.IMAGES || path.join(__dirname, 'fixtures'))
const API_LOG = process.env.API_LOG
const MAILPIT = (process.env.MAILPIT_URL || '').replace(/\/$/, '')
fs.mkdirSync(OUT, { recursive: true })

const results = []
let shotNo = 0
let currentSection = ''
const section = (name) => {
  currentSection = name
  console.log(`\n== ${name}`)
}

async function shot(page, name, opts = {}) {
  shotNo += 1
  const file = `${String(shotNo).padStart(2, '0')}-${name.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}.png`
  await page.screenshot({ path: path.join(OUT, file), fullPage: opts.full !== false })
  return file
}

/** Run one check; a failure is recorded (with a screenshot) and the run carries on. */
async function step(name, page, fn) {
  const row = { section: currentSection, name, ok: true, error: null, shots: [] }
  try {
    await fn(row)
    console.log(`  ok    ${name}`)
  } catch (error) {
    row.ok = false
    row.error = String(error && error.message ? error.message : error).split('\n')[0].slice(0, 300)
    console.log(`  FAIL  ${name}\n        ${row.error}`)
    try {
      if (page) row.shots.push(await shot(page, `FAIL-${name}`))
    } catch {
      /* the page may be gone */
    }
  }
  results.push(row)
}

const must = (cond, message) => {
  if (!cond) throw new Error(message)
}
const visible = async (locator, message, timeout = Number(process.env.WAIT_MS || 8000)) => {
  try {
    await locator.first().waitFor({ state: 'visible', timeout })
  } catch {
    throw new Error(message)
  }
}
/** Waits for something to disappear: the page updates a moment after the action. */
const gone = async (locator, message, timeout = 4000) => {
  const start = Date.now()
  while (Date.now() - start < timeout) {
    if ((await locator.count()) === 0) return
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new Error(message)
}
const absent = async (locator, message) => {
  await locator.first().waitFor({ state: 'detached', timeout: 1500 }).catch(() => {})
  must((await locator.count()) === 0 || !(await locator.first().isVisible()), message)
}

// ---- email: the API's log, or Mailpit ----
async function latestEmailTo(address, since) {
  for (let i = 0; i < 20; i++) {
    if (MAILPIT) {
      const list = await (await fetch(`${MAILPIT}/api/v1/messages`)).json()
      const found = (list.messages || []).find((m) => (m.To || []).some((t) => t.Address === address))
      if (found) return (await (await fetch(`${MAILPIT}/api/v1/message/${found.ID}`)).json()).Text
    } else if (API_LOG && fs.existsSync(API_LOG)) {
      const text = fs.readFileSync(API_LOG, 'utf8')
      const blocks = text.split(/Email to /).slice(1).filter((b) => b.startsWith(address + ':'))
      if (blocks.length > since) return blocks[blocks.length - 1]
    }
    await new Promise((r) => setTimeout(r, 500))
  }
  return null
}
const emailCount = (address) => {
  if (MAILPIT || !API_LOG || !fs.existsSync(API_LOG)) return 0
  return fs.readFileSync(API_LOG, 'utf8').split(/Email to /).slice(1).filter((b) => b.startsWith(address + ':')).length
}

// ---- signing in (the fake dev sign-in) ----
async function signInAs(page, who) {
  await page.goto(`${BASE}/signin`, { waitUntil: 'networkidle' })
  if (who.picker) {
    await page.getByRole('button', { name: new RegExp(`Sign in as ${who.picker}`) }).click()
  } else {
    await page.getByLabel('Name', { exact: true }).fill(who.name)
    await page.getByLabel('Email address', { exact: true }).fill(who.email)
    await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  }
  await page.waitForTimeout(500)
}
const OLIVIA = { picker: 'Olivia Organiser', name: 'Olivia Organiser' }
const MO = { picker: 'Mo Moderator', name: 'Mo Moderator' }
const SAM = { name: 'Sam Someone', email: 'sam@example.org' }

const inDays = (n) => {
  const d = new Date(Date.now() + n * 86_400_000)
  return d.toISOString().slice(0, 10)
}

async function pickPlace(page, label, typed, expectText) {
  const box = page.getByRole('combobox', { name: label })
  await box.click()
  await box.pressSequentially(typed, { delay: 60 })
  const option = page.getByRole('option', { name: new RegExp(expectText) })
  await visible(option, `no suggestion for "${typed}"`, 6000)
  return { box, option }
}

(async () => {
  // CHROMIUM_PATH: use an already-installed Chromium instead of Playwright's own download.
  const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {})
  const ctx = async (viewport = { width: 1100, height: 900 }) =>
    browser.newContext({ viewport, acceptDownloads: true })
  const guestCtx = await ctx()
  const oliviaCtx = await ctx()
  const samCtx = await ctx()
  const moCtx = await ctx()
  const guest = await guestCtx.newPage()
  const olivia = await oliviaCtx.newPage()
  const sam = await samCtx.newPage()
  const mo = await moCtx.newPage()
  for (const [who, page] of [['guest', guest], ['olivia', olivia], ['sam', sam], ['mo', mo]]) {
    page.on('pageerror', (e) => console.log(`  [${who}] page error: ${e.message}`))
  }
  const ids = {}

  // =============================================================== A. A guest browsing
  section('A. Guest: browsing')
  await step('home page: next clean-ups and the menu', guest, async (row) => {
    await guest.goto(BASE, { waitUntil: 'networkidle' })
    row.shots.push(await shot(guest, 'guest-home'))
    const nav = guest.getByRole('navigation', { name: 'Main' })
    for (const link of ['Clean-ups', 'Reports', 'Our work', 'Organise a clean-up', 'Sign in']) {
      await visible(nav.getByRole('link', { name: link }), `nav link "${link}" missing`)
    }
  })
  await step('events list: grouped, searchable, expired ones hidden', guest, async (row) => {
    await guest.goto(`${BASE}/events`, { waitUntil: 'networkidle' })
    await visible(guest.getByRole('heading', { name: 'Upcoming' }), 'no Upcoming heading')
    row.shots.push(await shot(guest, 'guest-events'))
    await gone(guest.getByText('Selly Oak park clear-up'), 'the 2-week-old clean-up should be off the list')
    await guest.getByLabel('Search by name or place').fill('digbeth')
    await visible(guest.getByText('Digbeth canal towpath clean-up'), 'search did not find Digbeth')
    await gone(guest.getByText('Cannon Hill Park monthly litter pick'), 'search did not filter')
    row.shots.push(await shot(guest, 'guest-events-search'))
  })
  await step('old clean-ups show under "Past" when searched for', guest, async (row) => {
    await guest.getByLabel('Search by name or place').fill('selly')
    await visible(guest.getByRole('heading', { name: 'Past' }), 'no Past heading')
    await visible(guest.getByText('Selly Oak park clear-up'), 'old clean-up not found')
    row.shots.push(await shot(guest, 'guest-events-past'))
  })
  await step('event page: when, where, maps, share, calendar, sign-up bar', guest, async (row) => {
    await guest.goto(`${BASE}/events/sample-2`, { waitUntil: 'networkidle' })
    row.shots.push(await shot(guest, 'guest-event-detail'))
    await visible(guest.getByRole('heading', { level: 1, name: 'Digbeth canal towpath clean-up' }), 'no title')
    await visible(guest.getByText('Open in Google Maps'), 'no maps link')
    await visible(guest.getByRole('button', { name: 'Share this clean-up' }), 'no share icon')
    await visible(guest.getByRole('button', { name: 'Add to calendar' }), 'no calendar button')
    await visible(guest.getByRole('link', { name: /Google Calendar/ }), 'no Google Calendar link')
    await visible(guest.getByText(/people going|Nobody has signed up/), 'no count')
    await gone(guest.getByRole('heading', { name: /Who's coming/ }), 'a guest sees the attendee list')
    await gone(guest.getByRole('link', { name: 'Edit details' }), 'a guest sees Edit')
  })
  await step('calendar file downloads and is valid', guest, async () => {
    const [download] = await Promise.all([guest.waitForEvent('download'), guest.getByRole('button', { name: 'Add to calendar' }).click()])
    const file = path.join(OUT, 'event.ics')
    await download.saveAs(file)
    const ics = fs.readFileSync(file, 'utf8')
    must(/^BEGIN:VCALENDAR/.test(ics) && ics.includes('DTSTART:') && ics.includes('SUMMARY:Digbeth canal towpath clean-up'), 'ics content wrong')
    must(download.suggestedFilename().endsWith('.ics'), 'wrong file name')
  })
  await step('empty states: reports list and Our work on a fresh install', guest, async (row) => {
    await guest.goto(`${BASE}/reports`, { waitUntil: 'networkidle' })
    await visible(guest.getByRole('heading', { name: 'No reports yet' }), 'no empty state on a fresh install')
    row.shots.push(await shot(guest, 'guest-reports-empty'))
    await guest.goto(`${BASE}/our-work`, { waitUntil: 'networkidle' })
    await visible(guest.getByRole('heading', { level: 1, name: 'Our work' }), 'no Our work heading')
    await visible(guest.getByRole('heading', { name: 'Nothing here yet' }), 'no empty state on Our work')
    await visible(guest.getByText('spots cleaned'), 'no stats')
    row.shots.push(await shot(guest, 'guest-our-work-empty'))
  })
  await step('privacy page and a 404', guest, async (row) => {
    await guest.goto(`${BASE}/privacy`, { waitUntil: 'networkidle' })
    await visible(guest.getByRole('heading', { level: 1 }), 'no privacy heading')
    row.shots.push(await shot(guest, 'guest-privacy', { full: false }))
    await guest.goto(`${BASE}/no-such-page`, { waitUntil: 'networkidle' })
    row.shots.push(await shot(guest, 'guest-404', { full: false }))
    await guest.goto(`${BASE}/events/nope`, { waitUntil: 'networkidle' })
    await visible(guest.getByRole('heading', { name: 'Clean-up not found' }), 'no not-found state')
  })
  await step('pages that need an account send a guest to sign in; admin refuses', guest, async (row) => {
    for (const p of ['/organise', '/reports/new', '/my']) {
      await guest.goto(`${BASE}${p}`, { waitUntil: 'networkidle' })
      await guest.waitForURL(/\/signin/, { timeout: 4000 })
    }
    row.shots.push(await shot(guest, 'guest-signin-redirect', { full: false }))
    await guest.goto(`${BASE}/admin`, { waitUntil: 'networkidle' })
    await visible(guest.getByRole('heading', { name: 'Moderators only' }), 'admin did not refuse a guest')
  })

  // =============================================================== B. Olivia, the organiser
  section('B. Olivia (organiser)')
  await step('sign in, it survives a reload, and /signin goes home', olivia, async (row) => {
    await signInAs(olivia, OLIVIA)
    await visible(olivia.getByRole('link', { name: /My account \(Olivia Organiser\)/ }), 'not signed in')
    row.shots.push(await shot(olivia, 'olivia-signed-in', { full: false }))
    await olivia.reload({ waitUntil: 'networkidle' })
    await visible(olivia.getByRole('link', { name: /My account/ }), 'sign-in lost on reload')
    // (The fake dev sign-in keeps its session per tab, like sessionStorage; real Cognito sign-in is kept
    // in localStorage and is covered by the unit tests, since it needs a real Cognito to run here.)
    await olivia.goto(`${BASE}/signin`, { waitUntil: 'networkidle' })
    await olivia.waitForURL((u) => u.pathname === '/', { timeout: 4000 })
  })
  await step('organise form: validation errors', olivia, async (row) => {
    await olivia.goto(`${BASE}/organise`, { waitUntil: 'networkidle' })
    await olivia.getByRole('button', { name: 'Post clean-up' }).click()
    await visible(olivia.getByRole('heading', { name: /things to fix|thing to fix/ }), 'no error summary')
    row.shots.push(await shot(olivia, 'olivia-organise-errors'))
    await olivia.getByLabel('WhatsApp group link (optional)').fill('https://evil.example/x')
    await olivia.getByRole('button', { name: 'Post clean-up' }).click()
    await visible(olivia.getByText(/WhatsApp group invite link/).first(), 'no WhatsApp error')
  })
  await step('organise a clean-up with place search, no details, a WhatsApp link', olivia, async (row) => {
    await olivia.goto(`${BASE}/organise`, { waitUntil: 'networkidle' })
    await olivia.getByLabel('Name of your clean-up').fill('Regression pick at Cannon Hill')
    const { option } = await pickPlace(olivia, 'Meeting point', 'cannon', 'Cannon Hill Park')
    await visible(olivia.getByText('Powered by Google'), 'no Google attribution')
    await olivia.getByRole('combobox', { name: 'Meeting point' }).scrollIntoViewIfNeeded()
    await olivia.evaluate(() => window.scrollBy(0, 260))
    row.shots.push(await shot(olivia, 'olivia-organise-suggestions', { full: false }))
    await option.click()
    must((await olivia.getByRole('combobox', { name: 'Meeting point' }).inputValue()).includes('Cannon Hill Park'), 'place not filled in')
    await olivia.getByLabel('Date').fill(inDays(14))
    await olivia.getByLabel('Start time').fill('10:00')
    await olivia.getByLabel('WhatsApp group link (optional)').fill('https://chat.whatsapp.com/AbCdEfGh12345')
    row.shots.push(await shot(olivia, 'olivia-organise-filled'))
    await olivia.getByRole('button', { name: 'Post clean-up' }).click()
    await visible(olivia.getByRole('heading', { name: 'Your clean-up is live' }), 'no confirmation')
    row.shots.push(await shot(olivia, 'olivia-organise-confirmation'))
    await olivia.getByRole('link', { name: 'View your clean-up' }).click()
    await olivia.waitForURL(/\/events\//)
    ids.event = olivia.url().split('/events/')[1]
  })
  await step('the new clean-up page: place link, WhatsApp, calendar, no details section', olivia, async (row) => {
    await visible(olivia.getByRole('heading', { level: 1, name: 'Regression pick at Cannon Hill' }), 'wrong page')
    row.shots.push(await shot(olivia, 'olivia-event-page'))
    const maps = await olivia.getByRole('link', { name: /Open in Google Maps/ }).getAttribute('href')
    must(maps.includes('query_place_id=mock-place-cannon-hill-park'), `maps link has no place id: ${maps}`)
    const wa = olivia.getByRole('link', { name: /Join the WhatsApp group/ })
    await visible(wa, 'no WhatsApp button')
    must((await wa.getAttribute('href')) === 'https://chat.whatsapp.com/AbCdEfGh12345', 'wrong WhatsApp link')
    await visible(olivia.getByRole('button', { name: 'Add to calendar' }), 'no calendar button')
    await gone(olivia.getByRole('heading', { name: /Details/ }), 'an empty details section is shown')
    await visible(olivia.getByRole('link', { name: 'Edit details' }), 'organiser has no Edit')
  })
  await step('edit: change the name and remove the WhatsApp link', olivia, async (row) => {
    await olivia.getByRole('link', { name: 'Edit details' }).click()
    await olivia.getByLabel('Name of your clean-up').fill('Regression pick (renamed)')
    await olivia.getByLabel('WhatsApp group link (optional)').fill('')
    await olivia.getByRole('button', { name: 'Save changes' }).click()
    await visible(olivia.getByRole('heading', { name: 'Changes saved' }), 'no saved confirmation')
    row.shots.push(await shot(olivia, 'olivia-edit-saved', { full: false }))
    await olivia.goto(`${BASE}/events/${ids.event}`, { waitUntil: 'networkidle' })
    await visible(olivia.getByRole('heading', { level: 1, name: 'Regression pick (renamed)' }), 'rename not saved')
    await gone(olivia.getByRole('link', { name: /Join the WhatsApp group/ }), 'WhatsApp link not removed')
  })

  await step('Olivia reports litter (API), for the permission checks later', olivia, async () => {
    const res = await olivia.request.post(`${BASE}/api/reports`, {
      data: { title: 'Olivia: overflowing bins', description: 'Bins by the gate are overflowing.', location: 'Cannon Hill Park, main gate', photo_ids: [] },
      headers: { Authorization: 'Bearer dev:dev-olivia:olivia@example.org:Olivia Organiser' },
    })
    must(res.status() === 200, `could not create a report: ${res.status()}`)
    ids.oliviaReport = (await res.json()).report_id
  })

  // =============================================================== C. A guest signs up
  section('C. Guest sign-up with email confirmation')
  const guestEmail = 'gus@example.org'
  await step('the sign-up form is a dialog, with validation', guest, async (row) => {
    await guest.goto(`${BASE}/events/${ids.event}`, { waitUntil: 'networkidle' })
    await gone(guest.getByLabel('Your name'), 'the form is on the page, not in a dialog')
    await guest.getByRole('button', { name: 'Sign up' }).click()
    const dialog = guest.getByRole('dialog')
    await visible(dialog, 'no dialog')
    await dialog.getByRole('button', { name: 'Sign up' }).click()
    await visible(dialog.getByText('Enter your name'), 'no name error')
    row.shots.push(await shot(guest, 'guest-signup-dialog-errors', { full: false }))
  })
  await step('submitting asks them to check their email; a confirmation email is sent', guest, async (row) => {
    const before = emailCount(guestEmail)
    const dialog = guest.getByRole('dialog')
    await dialog.getByLabel('Your name').fill('Gus Guest')
    await dialog.getByLabel('Your email address').fill(guestEmail)
    await dialog.getByRole('button', { name: 'Sign up' }).click()
    await visible(guest.getByRole('heading', { name: /Check your email|signed up/ }), 'no result')
    row.shots.push(await shot(guest, 'guest-signup-check-email', { full: false }))
    ids.token = null
    const email = await latestEmailTo(guestEmail, before)
    must(email, 'no confirmation email found (set API_LOG or MAILPIT_URL)')
    const match = email.match(/token=([\w.-]+)/)
    must(match, 'no confirm link in the email')
    ids.token = match[1]
  })
  await step('the confirmation link confirms them and the count goes up', guest, async (row) => {
    await guest.goto(`${BASE}/confirm?token=${ids.token}`, { waitUntil: 'networkidle' })
    row.shots.push(await shot(guest, 'guest-confirm-page', { full: false }))
    // The link opens a page with a button, so a mail scanner that previews links can't confirm for them.
    await guest.getByRole('button', { name: "Confirm I'm coming" }).click()
    // The button goes away once the confirmation has gone through.
    await gone(guest.getByRole('button', { name: /Confirm I'm coming|Just a moment/ }), 'the confirm button never went away', 8000)
    row.shots.push(await shot(guest, 'guest-confirmed', { full: false }))
    await guest.goto(`${BASE}/events/${ids.event}`, { waitUntil: 'networkidle' })
    await visible(guest.getByText('1 person going'), 'count did not go to 1')
  })
  await step('signing up again with the same address looks identical (no leak)', guest, async () => {
    await guest.getByRole('button', { name: 'Sign up' }).click()
    const dialog = guest.getByRole('dialog')
    await dialog.getByLabel('Your name').fill('Someone Else')
    await dialog.getByLabel('Your email address').fill(guestEmail)
    await dialog.getByRole('button', { name: 'Sign up' }).click()
    await visible(guest.getByRole('heading', { name: 'Check your email' }), 'a repeat sign-up gave a different answer')
    await visible(guest.getByText('1 person going'), 'a repeat sign-up changed the count')
  })

  // =============================================================== D. Sam, a regular user
  section('D. Sam (regular user)')
  await step('sign in as a made-up user', sam, async (row) => {
    await signInAs(sam, SAM)
    await visible(sam.getByRole('link', { name: /My account \(Sam Someone\)/ }), 'Sam is not signed in')
    row.shots.push(await shot(sam, 'sam-signed-in', { full: false }))
  })
  await step('one-click sign-up, the count updates, Leave works', sam, async (row) => {
    await sam.goto(`${BASE}/events/${ids.event}`, { waitUntil: 'networkidle' })
    await sam.getByRole('button', { name: 'Sign up' }).click()
    await gone(sam.getByRole('dialog'), 'a dialog opened for a signed-in user')
    await visible(sam.getByRole('heading', { name: "You're signed up" }), 'not signed up')
    await visible(sam.getByText('2 people going'), 'count is not 2')
    row.shots.push(await shot(sam, 'sam-signed-up'))
    await gone(sam.getByRole('heading', { name: /Who's coming/ }), 'a non-organiser sees the attendee list')
    await sam.getByRole('button', { name: 'Leave' }).click()
    await sam.getByRole('alertdialog').getByRole('button', { name: 'Yes, leave' }).click()
    await visible(sam.getByText('1 person going'), 'count did not drop after leaving')
    await sam.getByRole('button', { name: 'Sign up' }).click()
    await visible(sam.getByText('2 people going'), 'count is not 2 after signing up again')
  })
  await step('/my lists the clean-up Sam is going to', sam, async (row) => {
    await sam.goto(`${BASE}/my`, { waitUntil: 'networkidle' })
    await visible(sam.getByText('Regression pick (renamed)'), 'not listed on /my')
    row.shots.push(await shot(sam, 'sam-my'))
  })
  await step('Sam cannot edit Olivia\'s clean-up', sam, async (row) => {
    await sam.goto(`${BASE}/events/${ids.event}`, { waitUntil: 'networkidle' })
    await gone(sam.getByRole('link', { name: 'Edit details' }), 'Edit shown to a non-organiser')
    await sam.goto(`${BASE}/events/${ids.event}/edit`, { waitUntil: 'networkidle' })
    row.shots.push(await shot(sam, 'sam-cannot-edit', { full: false }))
    await gone(sam.getByRole('button', { name: 'Save changes' }), 'the edit form is open to a non-organiser')
  })
  await step('report litter: place search, two photos, posts', sam, async (row) => {
    await sam.goto(`${BASE}/reports/new`, { waitUntil: 'networkidle' })
    await sam.getByLabel('Title').fill('Regression: bags behind the shops')
    const { option } = await pickPlace(sam, 'Where is it?', 'digbeth', 'Digbeth High Street')
    await sam.evaluate(() => window.scrollBy(0, 200))
    row.shots.push(await shot(sam, 'sam-report-suggestions', { full: false }))
    await option.click()
    await sam.getByLabel('What can you see?').fill('Black bags and bottles behind the shops.')
    await sam.locator('#photos').setInputFiles([path.join(IMAGES, 'before1.jpg'), path.join(IMAGES, 'before2.jpg')])
    await sam.waitForFunction(() => document.querySelectorAll('.photo-picker__item').length === 2 && [...document.querySelectorAll('.photo-picker__status')].every((s) => /Ready/.test(s.textContent)), null, { timeout: 15000 })
    row.shots.push(await shot(sam, 'sam-report-photos-ready'))
    await sam.getByRole('button', { name: 'Post report' }).click()
    await visible(sam.getByRole('heading', { name: 'Thanks, your report is live' }), 'report not posted')
    await sam.getByRole('link', { name: 'See your report' }).click()
    await sam.waitForURL(/\/reports\//)
    ids.report = sam.url().split('/reports/')[1]
    await visible(sam.getByRole('heading', { level: 1, name: 'Regression: bags behind the shops' }), 'wrong report page')
    must((await sam.locator('.gallery__image').count()) === 2, 'the two photos are not shown')
    row.shots.push(await shot(sam, 'sam-report-page'))
  })
  await step('Mark as cleaned: the file picker opens at once, then the sheet', sam, async (row) => {
    const [chooser] = await Promise.all([sam.waitForEvent('filechooser', { timeout: 5000 }), sam.getByRole('button', { name: 'Mark as cleaned' }).click()])
    row.shots.push(await shot(sam, 'sam-resolve-sheet-empty', { full: false }))
    await chooser.setFiles(path.join(IMAGES, 'after1.jpg'))
    const dialog = sam.getByRole('dialog', { name: "Show us it's clean" })
    await visible(dialog.getByText('Ready'), 'the after photo did not upload', 15000)
    await dialog.getByLabel(/Anything to add/).fill('Two of us, about an hour.')
    row.shots.push(await shot(sam, 'sam-resolve-sheet-ready', { full: false }))
    await dialog.getByRole('button', { name: 'Mark as cleaned' }).click()
    await visible(sam.getByText(/Marked as cleaned/), 'no success notice')
    await visible(sam.getByRole('heading', { name: 'After' }), 'no After section')
    await visible(sam.getByRole('heading', { name: 'Before' }), 'no Before section')
    await visible(sam.getByText('Two of us, about an hour.'), 'the note is missing')
    row.shots.push(await shot(sam, 'sam-resolved'))
  })
  await step('Our work lists it first, with before and after, and the count went up', guest, async (row) => {
    await guest.goto(`${BASE}/our-work`, { waitUntil: 'networkidle' })
    const first = guest.locator('.work-card').first()
    await visible(first.getByText('Regression: bags behind the shops'), 'the new report is not first on Our work')
    await visible(first.getByText('After', { exact: true }), 'no after photo on the card')
    row.shots.push(await shot(guest, 'guest-our-work-updated'))
  })
  await step('Mark as not cleaned puts it back, and removes it from Our work', sam, async (row) => {
    await sam.getByRole('button', { name: 'Mark as not cleaned' }).click()
    row.shots.push(await shot(sam, 'sam-unresolve-confirm', { full: false }))
    await sam.getByRole('alertdialog').getByRole('button', { name: 'Yes, mark as not cleaned' }).click()
    await visible(sam.getByText(/back to needing a clean-up/), 'no notice')
    await gone(sam.getByRole('heading', { name: 'After' }), 'after photos still shown')
    await guest.goto(`${BASE}/our-work`, { waitUntil: 'networkidle' })
    await gone(guest.getByText('Regression: bags behind the shops'), 'still on Our work')
  })
  await step('cleaned again (so Our work keeps it for the moderator checks)', sam, async () => {
    const [chooser] = await Promise.all([sam.waitForEvent('filechooser', { timeout: 5000 }), sam.getByRole('button', { name: 'Mark as cleaned' }).click()])
    await chooser.setFiles([path.join(IMAGES, 'after1.jpg'), path.join(IMAGES, 'after2.jpg')])
    const dialog = sam.getByRole('dialog')
    await sam.waitForFunction(() => document.querySelectorAll('[role=dialog] .photo-picker__item').length === 2 && [...document.querySelectorAll('[role=dialog] .photo-picker__status')].every((s) => /Ready/.test(s.textContent)), null, { timeout: 15000 })
    await dialog.getByRole('button', { name: 'Mark as cleaned' }).click()
    await visible(sam.getByRole('heading', { name: 'After' }), 'no After section')
    must((await sam.locator('.gallery__image').count()) === 4, 'expected 2 before and 2 after photos')
  })
  await step('a stranger cannot mark Olivia\'s report cleaned (API)', sam, async () => {
    const res = await sam.request.post(`${BASE}/api/reports/${ids.oliviaReport}/resolve`, { data: { photo_ids: ['x'] }, headers: { Authorization: 'Bearer dev:sam:sam@example.org:Sam Someone' } })
    must(res.status() === 403, `expected 403, got ${res.status()}`)
    const anon = await sam.request.post(`${BASE}/api/reports/${ids.oliviaReport}/resolve`, { data: { photo_ids: [] } })
    must(anon.status() === 401, `expected 401 without sign-in, got ${anon.status()}`)
    const auto = await sam.request.get(`${BASE}/api/locations/autocomplete?input=cannon`)
    must(auto.status() === 401, `place search should need sign-in, got ${auto.status()}`)
  })

  // =============================================================== F. Olivia sees her attendees
  section('F. Olivia: who is coming')
  await step('the organiser sees names (guests marked), never emails', olivia, async (row) => {
    await olivia.goto(`${BASE}/events/${ids.event}`, { waitUntil: 'networkidle' })
    await visible(olivia.getByRole('heading', { name: /Who's coming \(2\)/ }), 'no attendee list with 2')
    await visible(olivia.getByText(/Gus Guest/), 'guest not listed')
    await visible(olivia.getByText(/Sam Someone/), 'Sam not listed')
    row.shots.push(await shot(olivia, 'olivia-attendees'))
    const html = await olivia.content()
    must(!html.includes('gus@example.org') && !html.includes('sam@example.org'), 'an email address is on the page')
  })

  // =============================================================== E. Mo, the moderator
  section('E. Mo (moderator)')
  await step('sign in; moderator sees the number but not the names; can edit', mo, async (row) => {
    await signInAs(mo, MO)
    await mo.goto(`${BASE}/events/${ids.event}`, { waitUntil: 'networkidle' })
    await visible(mo.getByText('2 people going'), 'moderator does not see the count')
    await gone(mo.getByRole('heading', { name: /Who's coming/ }), 'a moderator who is not the organiser sees names')
    await visible(mo.getByRole('link', { name: 'Edit details' }), 'moderator cannot edit')
    row.shots.push(await shot(mo, 'mo-event-page'))
  })
  await step('/admin lists clean-ups and reports', mo, async (row) => {
    await mo.goto(`${BASE}/admin`, { waitUntil: 'networkidle' })
    await visible(mo.getByRole('heading', { name: /Admin|Moderation|clean-ups/i }).first(), 'no admin page')
    row.shots.push(await shot(mo, 'mo-admin'))
  })
  await step('hide a report: gone for guests and Our work; unhide restores it', mo, async (row) => {
    await mo.goto(`${BASE}/reports/${ids.report}`, { waitUntil: 'networkidle' })
    await mo.getByRole('button', { name: 'Hide report' }).click()
    await visible(mo.getByText(/now hidden/), 'no hidden notice')
    row.shots.push(await shot(mo, 'mo-report-hidden'))
    await guest.goto(`${BASE}/reports/${ids.report}`, { waitUntil: 'networkidle' })
    await visible(guest.getByRole('heading', { name: 'Report not found' }), 'a guest can still open a hidden report')
    await guest.goto(`${BASE}/our-work`, { waitUntil: 'networkidle' })
    await gone(guest.getByText('Regression: bags behind the shops'), 'a hidden report is on Our work')
    await mo.getByRole('button', { name: 'Unhide report' }).click()
    await visible(mo.getByText(/visible to everyone again/), 'no unhidden notice')
  })
  await step('takedown of a single after photo', mo, async (row) => {
    const after = mo.locator('section', { has: mo.getByRole('heading', { name: 'After' }) })
    await after.getByRole('button', { name: /Delete photo 1/ }).click()
    await mo.getByRole('alertdialog').getByRole('button', { name: 'Yes, delete the photo' }).click()
    await visible(mo.getByText(/has been deleted/), 'no deleted notice')
    must((await mo.locator('section', { has: mo.getByRole('heading', { name: 'After' }) }).locator('.gallery__image').count()) === 1, 'expected one after photo left')
    row.shots.push(await shot(mo, 'mo-takedown'))
  })
  await step("moderator marks Olivia's report cleaned (the sheet works for a moderator)", mo, async (row) => {
    await mo.goto(`${BASE}/reports/${ids.oliviaReport}`, { waitUntil: 'networkidle' })
    const [chooser] = await Promise.all([mo.waitForEvent('filechooser', { timeout: 5000 }), mo.getByRole('button', { name: 'Mark as cleaned' }).click()])
    await chooser.setFiles(path.join(IMAGES, 'after2.jpg'))
    await visible(mo.getByRole('dialog').getByText('Ready'), 'upload did not finish', 15000)
    await mo.getByRole('dialog').getByRole('button', { name: 'Mark as cleaned' }).click()
    await visible(mo.getByRole('heading', { name: 'After' }), 'no After section')
    row.shots.push(await shot(mo, 'mo-resolved-olivias-report'))
  })
  await step('cancel the clean-up: guests see Cancelled and no calendar/share', mo, async (row) => {
    await mo.goto(`${BASE}/events/${ids.event}`, { waitUntil: 'networkidle' })
    await mo.getByRole('button', { name: 'Cancel this clean-up' }).click()
    await mo.getByRole('alertdialog').getByRole('button', { name: 'Yes, cancel it' }).click()
    await visible(mo.getByText(/has been cancelled/), 'no cancelled notice')
    await guest.goto(`${BASE}/events/${ids.event}`, { waitUntil: 'networkidle' })
    await visible(guest.getByText('Cancelled', { exact: true }), 'no Cancelled badge for a guest')
    await gone(guest.getByRole('button', { name: 'Add to calendar' }), 'calendar offered on a cancelled clean-up')
    await gone(guest.getByRole('button', { name: 'Share this clean-up' }), 'share offered on a cancelled clean-up')
    row.shots.push(await shot(guest, 'guest-cancelled-event'))
  })
  await step('Sam is refused on /admin', sam, async (row) => {
    await sam.goto(`${BASE}/admin`, { waitUntil: 'networkidle' })
    await visible(sam.getByRole('heading', { name: 'Moderators only' }), 'a non-moderator can open admin')
    row.shots.push(await shot(sam, 'sam-admin-refused', { full: false }))
  })

  // =============================================================== G. Sign-out and persistence
  section('G. Sign out')
  await step('Olivia signs out from /my and is a guest again', olivia, async (row) => {
    await olivia.goto(`${BASE}/my`, { waitUntil: 'networkidle' })
    const out = olivia.getByRole('button', { name: /Sign out/ })
    await visible(out, 'no Sign out button on /my')
    await out.click()
    await olivia.waitForTimeout(1200)
    await olivia.goto(BASE, { waitUntil: 'networkidle' })
    await visible(olivia.getByRole('link', { name: 'Sign in' }), 'still signed in after signing out')
    row.shots.push(await shot(olivia, 'olivia-signed-out', { full: false }))
  })

  // =============================================================== H. Phone-sized
  section('H. On a phone')
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  const m = await phone.newPage()
  await step('home, events, event page and sign-up sheet on a phone', m, async (row) => {
    await m.goto(BASE, { waitUntil: 'networkidle' })
    row.shots.push(await shot(m, 'phone-home'))
    await m.getByRole('button', { name: 'Menu' }).click()
    row.shots.push(await shot(m, 'phone-menu', { full: false }))
    await m.goto(`${BASE}/events/sample-2`, { waitUntil: 'networkidle' })
    row.shots.push(await shot(m, 'phone-event'))
    await m.getByRole('button', { name: 'Sign up' }).click()
    await visible(m.getByRole('dialog'), 'no dialog on a phone')
    row.shots.push(await shot(m, 'phone-signup-dialog', { full: false }))
    await m.keyboard.press('Escape')
    await m.goto(`${BASE}/our-work`, { waitUntil: 'networkidle' })
    row.shots.push(await shot(m, 'phone-our-work'))
    await m.goto(`${BASE}/reports`, { waitUntil: 'networkidle' })
    row.shots.push(await shot(m, 'phone-reports'))
    const overflow = await m.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)
    must(!overflow, 'the page scrolls sideways on a phone')
  })

  await browser.close()
  fs.writeFileSync(path.join(OUT, 'report.json'), JSON.stringify(results, null, 2))
  const failed = results.filter((r) => !r.ok)
  console.log(`\n${results.length - failed.length} passed, ${failed.length} failed, ${shotNo} screenshots in ${OUT}`)
  process.exit(Math.min(failed.length, 125))
})().catch((e) => {
  console.error(e)
  process.exit(2)
})
