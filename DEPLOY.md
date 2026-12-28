# Deploying TierUp to Google Cloud

**Setup:** Cloud Run (app, `us-east4`) + Supabase (Postgres) + Resend (email) +
Cloud Scheduler (background jobs) + Cloud Build (deploys on every push to `main`).

Work through the steps in order; each command is copy-paste. You need the
[gcloud CLI](https://cloud.google.com/sdk/docs/install) (`gcloud init`, then `gcloud auth login`).
You don't need Docker on your machine: Cloud Build builds the image.

The app refuses to start in production if a required setting is missing, and lists what to fix in the
Cloud Run logs.

```bash
# Used throughout. Pick a project ID (lowercase, globally unique).
export PROJECT_ID=tierup-prod
export REGION=us-east4
```

---

## 1. Supabase (database)

1. Create a project on a paid plan (daily backups, no pausing), region **East US (North Virginia)**,
   close to `us-east4`. Sign Supabase's DPA in the dashboard; schools will ask, since we store minors' data.
2. **Connect → Connection string**, copy two URLs (both use the pooler host):
   - **Transaction pooler** (port **6543**) → `DATABASE_URL`, ending in `?pgbouncer=true&connection_limit=1`
   - **Session pooler** (port **5432**) → `DIRECT_URL`
   Don't use the "Direct connection" string: it's IPv6-only unless you buy Supabase's IPv4 add-on, and
   Cloud Build/Cloud Run connect over IPv4.
3. TierUp doesn't use Supabase Auth, Storage or Realtime; leave them off. Access rules are enforced in
   the app's server code.
4. Create the schema and load the catalog from your machine:

```bash
DATABASE_URL="<transaction pooler>" DIRECT_URL="<session pooler>" npm run db:deploy          # migrations
DATABASE_URL="<transaction pooler>" DIRECT_URL="<session pooler>" npm run db:seed:catalog    # 64 schools, 80 courses, slots, staff domains
```

`db:seed:catalog` is safe to re-run (it only adds what's missing). Never run `npm run db:seed` here: it
wipes the database, and it refuses non-local hosts.

## 2. Google Cloud project

```bash
gcloud projects create $PROJECT_ID          # or use an existing project
gcloud config set project $PROJECT_ID
# Link a billing account in the console (Billing). New accounts get $300 credit.

gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  secretmanager.googleapis.com cloudscheduler.googleapis.com iamcredentials.googleapis.com \
  calendar-json.googleapis.com meet.googleapis.com

gcloud artifacts repositories create tierup --repository-format=docker --location=$REGION

export PROJECT_NUMBER=$(gcloud projects describe $PROJECT_ID --format='value(projectNumber)')
export APP_URL="https://tierup-$PROJECT_NUMBER.$REGION.run.app"   # the Cloud Run URL (deterministic)
echo $APP_URL
```

## 3. Secrets

```bash
secret() { printf '%s' "$2" | gcloud secrets create "$1" --data-file=- --replication-policy=automatic; }

secret DATABASE_URL       "<Supabase transaction pooler URL>"
secret DIRECT_URL         "<Supabase session pooler URL>"
secret AUTH_SECRET        "$(openssl rand -base64 33)"
secret AUTH_GOOGLE_SECRET "<Google OAuth client secret>"
secret RESEND_API_KEY     "<Resend API key>"          # §6
secret CRON_SECRET        "$(openssl rand -hex 24)"
```

To change one later: `printf '%s' "new value" | gcloud secrets versions add NAME --data-file=-`, then redeploy.

## 4. Service accounts

```bash
# The app runs as tierup-run; Cloud Build deploys as tierup-build.
gcloud iam service-accounts create tierup-run --display-name="TierUp app"
gcloud iam service-accounts create tierup-build --display-name="TierUp deploys"
RUN_SA=tierup-run@$PROJECT_ID.iam.gserviceaccount.com
BUILD_SA=tierup-build@$PROJECT_ID.iam.gserviceaccount.com

for s in DATABASE_URL AUTH_SECRET AUTH_GOOGLE_SECRET RESEND_API_KEY CRON_SECRET; do
  gcloud secrets add-iam-policy-binding $s --member=serviceAccount:$RUN_SA --role=roles/secretmanager.secretAccessor
done
for s in DATABASE_URL DIRECT_URL; do
  gcloud secrets add-iam-policy-binding $s --member=serviceAccount:$BUILD_SA --role=roles/secretmanager.secretAccessor
done
for r in roles/run.admin roles/artifactregistry.writer roles/logging.logWriter; do
  gcloud projects add-iam-policy-binding $PROJECT_ID --member=serviceAccount:$BUILD_SA --role=$r
done
gcloud iam service-accounts add-iam-policy-binding $RUN_SA --member=serviceAccount:$BUILD_SA --role=roles/iam.serviceAccountUser
```

## 5. Google sign-in

In the Google Cloud console project that holds your OAuth client → **APIs & Services → Credentials →
your OAuth client → Authorized redirect URIs**, add `$APP_URL/api/auth/callback/google`.
Before launch, **publish** the OAuth consent screen (in "Testing" only listed test users can sign in).

## 6. Resend (email)

Verify your sending domain (SPF/DKIM DNS records) and create an API key (the `RESEND_API_KEY` secret).
`EMAIL_FROM` must use that domain, e.g. `TierUp <noreply@yourdomain.org>`.

## 7. First deploy

```bash
# Build the image once by hand…
gcloud builds submit --region=$REGION --tag $REGION-docker.pkg.dev/$PROJECT_ID/tierup/app:first .

# …then create the service with its full configuration.
gcloud run deploy tierup --region=$REGION \
  --image=$REGION-docker.pkg.dev/$PROJECT_ID/tierup/app:first \
  --service-account=tierup-run@$PROJECT_ID.iam.gserviceaccount.com \
  --allow-unauthenticated --min-instances=0 --max-instances=3 --memory=512Mi \
  --set-secrets=DATABASE_URL=DATABASE_URL:latest,AUTH_SECRET=AUTH_SECRET:latest,AUTH_GOOGLE_SECRET=AUTH_GOOGLE_SECRET:latest,RESEND_API_KEY=RESEND_API_KEY:latest,CRON_SECRET=CRON_SECRET:latest \
  --set-env-vars="APP_URL=$APP_URL,AUTH_GOOGLE_ID=<client id>,EMAIL_FROM=TierUp <noreply@yourdomain.org>,MEET_PROVIDER=fake,ALLOW_FAKE_MEET=true,ADMIN_EMAILS=you@yourdomain.org"
```

`PARENT_CONSENT` is off by default: only teacher approval gates tutoring, and no parent emails are sent.
Set `PARENT_CONSENT=true` to bring back the consent step, banners, parent emails and consent checks.

`CROSS_SCHOOL_SESSIONS` is off by default: learners only see, request and book tutors at their own
school. Set `CROSS_SCHOOL_SESSIONS=true` to let them meet tutors from other schools (online only).
Sessions already booked across schools are kept.

`TUTOR_APPROVAL_REMINDER_DAYS` (default 3; `0` turns it off) sets how long a tutor-approval request waits,
after it becomes approvable, before the endorsing teacher gets one reminder email.

`ADMIN_EMAILS` lists who can open `/admin` (schools, staff email domains, the waitlist). For several
admins, gcloud needs a different list separator because it splits on commas:
`gcloud run services update tierup --region=$REGION --update-env-vars="^;^ADMIN_EMAILS=a@x.org,b@x.org"`.

Until Google Meet is set up (§10), `ALLOW_FAKE_MEET=true` lets the app run with placeholder Meet links.
**Treat it as a preview**: don't let real students book online sessions until §10 is done.

If the service doesn't start, read why: `gcloud run services logs read tierup --region=$REGION --limit=50`.

## 8. Deploy on every push to `main`

1. Console → **Cloud Build → Repositories (2nd gen) → Create host connection** → GitHub, then **Link repository**
   `mojdehgraznahan-sys/tierup`.
2. Create the trigger:

```bash
gcloud builds triggers create github --name=tierup-main --region=$REGION \
  --repository=projects/$PROJECT_ID/locations/$REGION/connections/<connection>/repositories/<repo> \
  --branch-pattern='^main$' --build-config=cloudbuild.yaml \
  --service-account=projects/$PROJECT_ID/serviceAccounts/tierup-build@$PROJECT_ID.iam.gserviceaccount.com
```

Each push to `main` then: applies migrations → builds the image → deploys it (`cloudbuild.yaml`).
Settings and secrets stay on the service; change them with
`gcloud run services update tierup --region=$REGION --update-env-vars=…` or `--update-secrets=…`.

## 9. Background jobs (Cloud Scheduler)

```bash
CRON_SECRET=$(gcloud secrets versions access latest --secret=CRON_SECRET)

gcloud scheduler jobs create http tierup-frequent --location=$REGION \
  --schedule="*/5 * * * *" --uri="$APP_URL/api/cron/all" --http-method=GET \
  --headers="Authorization=Bearer $CRON_SECRET" --attempt-deadline=120s

gcloud scheduler jobs create http tierup-hours-digest --location=$REGION \
  --schedule="0 7 * * 1-5" --time-zone="America/New_York" \
  --uri="$APP_URL/api/cron/hours-digest" --http-method=GET \
  --headers="Authorization=Bearer $CRON_SECRET"

gcloud scheduler jobs create http tierup-teacher-digest --location=$REGION \
  --schedule="0 7 * * 1" --time-zone="America/New_York" \
  --uri="$APP_URL/api/cron/teacher-digest" --http-method=GET \
  --headers="Authorization=Bearer $CRON_SECRET"

gcloud scheduler jobs create http tierup-tutor-approval-digest --location=$REGION \
  --schedule="0 8 * * *" --time-zone="America/New_York" \
  --uri="$APP_URL/api/cron/tutor-approval-digest" --http-method=GET \
  --headers="Authorization=Bearer $CRON_SECRET"

gcloud scheduler jobs run tierup-frequent --location=$REGION   # try it now
```

The teacher digest emails each class teacher (named by learners in Settings) the week's AI session
summaries on Monday mornings; teachers can turn it off from the email. The frequent job covers session reminders, request expiry, ending Meets, report alerts and unread-message
emails. Every job is idempotent. Note the secret is stored in the job's config, which project admins can see.

## 10. Google Meet (one-time links, keyless)

Needs a **Google Workspace** account that owns the meeting events (open question #3).

```bash
gcloud iam service-accounts create tierup-meet --display-name="TierUp Meet organizer"
MEET_SA=tierup-meet@$PROJECT_ID.iam.gserviceaccount.com
# Let the app sign as tierup-meet (no key file anywhere):
gcloud iam service-accounts add-iam-policy-binding $MEET_SA \
  --member=serviceAccount:tierup-run@$PROJECT_ID.iam.gserviceaccount.com --role=roles/iam.serviceAccountTokenCreator
gcloud iam service-accounts describe $MEET_SA --format='value(oauth2ClientId)'   # numeric client ID
```

1. Workspace Admin console → **Security → API controls → Domain-wide delegation → Add new**: the numeric
   client ID above, scopes
   `https://www.googleapis.com/auth/calendar.events,https://www.googleapis.com/auth/meetings.space.created`.
2. Switch the app over:

```bash
gcloud run services update tierup --region=$REGION \
  --update-env-vars="MEET_PROVIDER=google,GOOGLE_MEET_SERVICE_ACCOUNT=$MEET_SA,GOOGLE_MEET_ORGANIZER=sessions@yourdomain.org" \
  --remove-env-vars=ALLOW_FAKE_MEET
```

3. Book a test online session and check: both students get a calendar invite, the link opens, and an
   uninvited account has to knock. (This path is built but hasn't been run against live Google yet.)

### AI session summaries (optional)

After a session, the `session-summaries` job (part of `/api/cron/all`) asks Claude for the topics
covered and next steps for practice, emails them to the learner and tutor, and shows them on the
session page (staff see them too, linked from the Session log). Input is the tutor's notes and the
chat; the tutor's staff-only feedback and flagged messages are never sent. Off until you turn it on:

```bash
secret ANTHROPIC_API_KEY "<Anthropic API key>"
gcloud secrets add-iam-policy-binding ANTHROPIC_API_KEY --member=serviceAccount:tierup-run@$PROJECT_ID.iam.gserviceaccount.com --role=roles/secretmanager.secretAccessor
gcloud run services update tierup --region=$REGION \
  --update-secrets=ANTHROPIC_API_KEY=ANTHROPIC_API_KEY:latest --update-env-vars=AI_SUMMARIES=claude
```

This sends minors' session notes and chats to Anthropic, so check it's covered by your agreements
with schools first. Each session is summarized at most once (one Claude Opus 5.5 call).

### Session transcripts (optional)

Transcripts make the AI summaries much better than notes alone. A session is transcribed only when
both students ticked "Transcribe my sessions" in the privacy pop-up and they're at the same school;
either can turn it off for one session before it starts. Students and teachers only ever see the
summary. Audio is never stored.

**Default path (any school): mic capture + Google Cloud Speech-to-Text.** During the session, each
student's TierUp session page records their own mic in 30-second clips (in person: the tutor's
device records both); each clip is transcribed and discarded.

```bash
gcloud services enable speech.googleapis.com
gcloud projects add-iam-policy-binding $PROJECT_ID --member=serviceAccount:tierup-run@$PROJECT_ID.iam.gserviceaccount.com --role=roles/speech.client
gcloud run services update tierup --region=$REGION --update-env-vars=TRANSCRIPTS=on,TRANSCRIPT_STT=google,GOOGLE_CLOUD_PROJECT=$PROJECT_ID
```

**Google Education schools.** A school with Education Plus or the Teaching and Learning Upgrade can
host its sessions in its own Workspace, where Meet writes the transcript:

1. The school's admin creates a user to own the meetings (e.g. `tierup@school.org`), allows Meet
   transcripts for students in the Admin console, and adds a domain-wide delegation entry for
   TierUp's Meet service account (§10) with the scopes `calendar.events`, `meetings.space.created`
   and `meetings.space.readonly`.
2. Add the school: `--update-env-vars="^;^GOOGLE_EDUCATION_SCHOOLS=school.org=tierup@school.org"`
   (comma-separate several schools).

Google starts the transcript automatically only when the meeting's host or a co-host joins; the
host account usually won't, so the tutor starts it (Meet → Activities → Transcripts). The transcript
also stays in the school's Drive under its own retention rules. **Not yet tried against a real
school Workspace** — run one session end to end before relying on it.

**Archive.** Transcripts are deleted from the database after 30 days. To keep a de-identified copy
for research, create a bucket and set `TRANSCRIPT_ARCHIVE=gs://tierup-transcripts-archive` plus an
`ARCHIVE_SALT` secret (32+ random characters, never changed). Grant `tierup-run`
`roles/storage.objectCreator` on that bucket only.

## 11. Later: move to Cloud SQL (optional)

If you want everything inside GCP: create a Cloud SQL for PostgreSQL 17 instance in `us-east4` with
automated backups, restore a `pg_dump` from Supabase, point the `DATABASE_URL`/`DIRECT_URL` secrets at it
(Cloud SQL connector, `--add-cloudsql-instances` on the service) and redeploy. Migrations in Cloud Build
then need the Cloud SQL Auth Proxy step. It's a short, planned cutover.

## 12. Custom domain

The `run.app` URL works for a pilot. For your own domain, use Cloud Run domain mappings if they're
available in `us-east4`, otherwise Firebase Hosting (rewrite to the Cloud Run service) or a global
external load balancer. Then update `APP_URL`, the OAuth redirect URI and the Scheduler job URLs.

## 13. The independent path (two switches)

The independent path is off until you turn it on. It has two switches (decided 2026-12-02):

1. **`INDEPENDENT_PATH=on`**: tutors can volunteer, and can be paid directly between families. It needs:
   - TierUp's own Stripe account for the ID checks (Stripe Identity): `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`
     (the "Your account" webhook destination: `identity.verification_session.*`, and `payment_intent.*` once card
     payments are on).
   - **No booking fee for now** (decided 2026-12-02): direct bookings charge nothing. To turn the $1 fee on later, set
     `BOOKING_FEE_CENTS=100` and `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, then redeploy. Charging the fee is commercial
     use, so it needs Vercel Pro.
   - `DATA_ENCRYPTION_KEY`: 32 random bytes as 64 hex characters (`openssl rand -hex 32`). It encrypts
     direct-payment instructions. Keep it secret and never change it (a new key can't read old instructions).
2. **`STRIPE_CONNECT=on`**: adds "Through TierUp, with Stripe" (Connect payouts to tutors). It needs
   `STRIPE_CONNECT_WEBHOOK_SECRET` (the "Connected accounts" destination: `account.updated` and
   `account.external_account.*`), `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, and Vercel Pro (Hobby forbids commercial use).

The app refuses to start in production if a switch is on without its settings. Production builds run the
database migrations automatically (`vercel.json`).

**Libraries near an address** (`PLAN-nearby-libraries.md`): tutors and learners on the independent path type an
address or ZIP code, or use their location, and pick from the public libraries within 10 miles, found with Google.
1. In the Google Cloud project: **APIs & Services → Library**. Enable **Geocoding API** and **Places API (New)**.
   Billing must be on; the monthly free allowance should cover sign-up volume.
2. **APIs & Services → Credentials → Create credentials → API key.** Under API restrictions, allow only those two
   APIs. It's used from the server only, so no website restriction is needed. Keep it secret.
3. Set `PLACES_PROVIDER=google` and `GOOGLE_MAPS_API_KEY=<the key>`, then redeploy.

Without them, the search still works but only knows Fairfax ZIP codes and towns (a warning is logged). Every
library a search finds is saved (`PublicPlace.source = "google"`). To take one off the list, set `active = false`
on its row.

## Launch check

- [ ] Sign in with Google and with an email link on the live URL
- [ ] A test student completes onboarding; the parent consent email arrives and the link works
- [ ] A teacher with the school's domain signs up as staff
- [ ] Book an in-person session (and an online one once §10 is done); check the emails
- [ ] `gcloud scheduler jobs run tierup-frequent` → Cloud Run logs show `/api/cron/all` 200
- [ ] A push to `main` triggers a green Cloud Build run

## Cost at pilot scale (rough)

Cloud Run, Cloud Build, Scheduler (3 jobs free), Artifact Registry and Secret Manager: about **$0–2/month**.
Supabase: your plan's price. Resend free tier: 3,000 emails/month.
