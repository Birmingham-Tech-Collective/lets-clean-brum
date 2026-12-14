import { useDocumentTitle } from '../hooks/useDocumentTitle'

/*
 * OWNER REVIEW NEEDED. This notice was written to describe what the app actually does (see
 * Docs/spec.md and backend/app/application/use_cases.py for the retention rules), in plain
 * English. It is not legal advice. Someone responsible for the Birmingham Tech Collective should
 * read the wording, change anything that isn't right, and update LAST_UPDATED when it changes.
 * If the app starts collecting something new (e.g. a new kind of upload), this page must change in the same pull
 * request.
 */
const LAST_UPDATED = '2026-12-14'
const LAST_UPDATED_TEXT = '14 December 2026'

const GITHUB_URL = 'https://github.com/Birmingham-Tech-Collective'
const ICO_COMPLAINT_URL = 'https://ico.org.uk/make-a-complaint/'

/** Where to write about personal data: the configured address, else the collective's GitHub. */
function Contact() {
  const email = import.meta.env.VITE_CONTACT_EMAIL?.trim()
  if (email) return <a href={`mailto:${email}`}>{email}</a>
  return (
    <>
      contact the organisers through <a href={GITHUB_URL}>the Birmingham Tech Collective on GitHub</a>
    </>
  )
}

/** /privacy: how Let's Clean Brum uses people's details. */
export function PrivacyPage() {
  useDocumentTitle('Privacy notice')
  return (
    <div class="container container--detail">
      <article class="card prose">
        <h1 class="page-title">Privacy notice</h1>
        <p class="muted">
          Last updated: <time dateTime={LAST_UPDATED}>{LAST_UPDATED_TEXT}</time>
        </p>
        <p class="lead">
          Let's Clean Brum helps people organise and join litter clean-ups in Birmingham. This page explains what we
          do with your details, in plain English.
        </p>

        <section aria-labelledby="privacy-who">
          <h2 id="privacy-who">Who is responsible</h2>
          <p>
            The Birmingham Tech Collective is responsible for this service and for the details it holds. To ask
            about your details, <Contact />.
          </p>
        </section>

        <section aria-labelledby="privacy-collect">
          <h2 id="privacy-collect">What we collect</h2>
          <ul>
            <li>
              <strong>If you sign up as a guest:</strong> your name and email address.
            </li>
            <li>
              <strong>If you create an account:</strong> your name, email address and an account ID. If you use
              "Continue with Google", Google gives us your name and email address. We never see your password.
            </li>
            <li>
              <strong>Clean-ups you organise:</strong> the details you post (title, description, place, date) and your
              name as the organiser.
            </li>
            <li>
              <strong>Your sign-ups:</strong> which clean-ups you've said you're coming to, and when.
            </li>
            <li>
              <strong>Reports of littered areas:</strong> what you write (title, description, place), your name as
              the reporter, and any photos you add. <strong>Photos are public:</strong> anyone with the address can
              see them, so please don't photograph people or anything private. We remove the information hidden
              inside a photo, including where it was taken, before storing it, so only the picture itself is kept.
            </li>
            <li>
              <strong>Your badges (with an account):</strong> which clean-ups you took part in or organised, once
              they're marked as done, and which littered spots you marked as cleaned. We keep this to count your
              badges, because sign-ups themselves are deleted after a clean-up. Only you can see it.
            </li>
          </ul>
          <p>We don't use advertising or tracking cookies, and we don't sell or share your details for marketing.</p>
        </section>

        <section aria-labelledby="privacy-why">
          <h2 id="privacy-why">Why we use it</h2>
          <p>
            To run clean-ups and to send the emails you asked for: a confirmation link, a message if a clean-up you're
            going to changes or is cancelled, and a reminder on the morning. Our legal basis is legitimate interests:
            we can't run a clean-up without knowing who is coming and being able to tell them if plans change, and
            that's what you'd expect when you sign up. You can object at any time: every email has an unsubscribe link
            that removes your sign-up. Guests only get these emails once they've confirmed their address.
          </p>
        </section>

        <section aria-labelledby="privacy-see">
          <h2 id="privacy-see">Who can see what</h2>
          <ul>
            <li>Everyone can see clean-ups, including the organiser's name.</li>
            <li>Only you can see your badges and the count behind them. There are no public profiles or leaderboards.</li>
            <li>
              Everyone can see reports of littered areas, including the reporter's name and the photos. Moderators can
              hide or delete a report or a photo.
            </li>
            <li>
              Only the organiser of a clean-up can see the <strong>names</strong> of the people
              signed up to it (everyone can see how many are going) (guests are marked as guests), and when they signed up. They can't see email addresses.
            </li>
            <li>
              We use Amazon Web Services to run the site and Amazon SES to send email. They handle your details for
              us and only on our behalf.
            </li>
          </ul>
        </section>

        <section aria-labelledby="privacy-where">
          <h2 id="privacy-where">Where it's kept</h2>
          <p>
            In Amazon Web Services' London region: the database for clean-ups and sign-ups, Amazon Cognito for
            accounts, and Amazon SES for email. Short-lived technical logs of how the service ran are kept for 14 days.
          </p>
        </section>

        <section aria-labelledby="privacy-long">
          <h2 id="privacy-long">How long we keep it</h2>
          <ul>
            <li>
              <strong>Sign-ups:</strong> deleted automatically 30 days after the clean-up takes place. The deletion
              runs in the background, so it can take up to about 2 days after that to happen.
            </li>
            <li>
              <strong>Guest sign-ups you haven't confirmed:</strong> deleted after 7 days (again, allow up to about 2
              days for it to happen).
            </li>
            <li>
              <strong>Accounts:</strong> kept until you delete yours.
            </li>
            <li>
              <strong>Your badge record:</strong> kept until you delete your account, when it is deleted with it. An
              entry also goes if what it counts is undone (a clean-up is no longer marked as done, or is deleted; a
              spot is marked as not cleaned, or its report is deleted).
            </li>
            <li>
              <strong>Clean-ups you organised:</strong> kept after the date so there's a record, until you delete your
              account. Then ones that haven't happened yet are cancelled, and the rest stay without your name (they
              show "a former organiser").
            </li>
            <li>
              <strong>Reports and photos you posted:</strong> kept until you or a moderator delete them. If you delete
              your account they stay, because they're about places, but without your name (they show "a former
              member"). To remove a report or a photo of yours, delete it from its page.
            </li>
          </ul>
          <p>
            <strong>Backups:</strong> the database keeps backups so we can recover from mistakes. When something is
            deleted, a copy can stay in those backups for up to 35 days before it is gone for good. We don't use the
            backups for anything else.
          </p>
        </section>

        <section aria-labelledby="privacy-rights">
          <h2 id="privacy-rights">Your rights</h2>
          <p>
            Under UK data protection law you can ask to see the details we hold about you, ask us to correct them, ask
            us to delete them, ask us to restrict how we use them, ask for a copy in a form you can reuse (data
            portability), and object to how we use them. To ask, <Contact />. If you're unhappy with how we've
            handled things you can complain to the Information Commissioner's Office (ICO):{' '}
            <a href={ICO_COMPLAINT_URL}>ico.org.uk/make-a-complaint</a>.
          </p>
        </section>

        <section aria-labelledby="privacy-delete">
          <h2 id="privacy-delete">How to delete your details</h2>
          <ul>
            <li>
              <strong>With an account:</strong> sign in, go to <a href="/my">My clean-ups</a> and choose "Delete my
              account". It removes your sign-ups, your badge record and your sign-in straight away, and takes your name off the clean-ups you
              organised and the reports you posted (copies in database backups go within 35 days, as above).
            </li>
            <li>
              <strong>As a guest:</strong> use the unsubscribe link in any email we sent you to remove that sign-up, or{' '}
              <Contact /> and we'll delete anything we hold for your email address.
            </li>
          </ul>
        </section>
      </article>
    </div>
  )
}
