# Fitness & Coaching Platform — Phase 1

Monorepo implementing Phase 1 (Foundation) of `Fitness_Platform_Product_Requirements.docx`, with the data model for all later phases already in place.

| Path | What it is |
|---|---|
| `apps/api` | Node.js + Express 5 API, Prisma ORM, PostgreSQL (Supabase) |
| `apps/admin` | Next.js 16 internal operations console |
| `apps/member` | Expo (SDK 58) member app — iOS / Android / web |
| `apps/trainer` | Expo (SDK 58) trainer app — iOS / Android / web |
| `packages/shared` | Pricing, entitlement rules, trainer state machine, roles, design tokens (pure TS, unit-tested) |
| `packages/ui` | Shared React Native design system, API client, secure token storage, OTP sign-in |

## Run it locally

Requires Node 22+.

```powershell
npm install
Copy-Item apps/api/.env.example apps/api/.env
Copy-Item apps/admin/.env.example apps/admin/.env.local
# put your Supabase connection string in apps/api/.env first (see Database below)
npm run db:setup          # creates the tables in the `app` schema and seeds them
npm run api               # http://localhost:4000
npm run admin             # http://localhost:3000
npm run member            # Expo dev server (press w for web, or scan with Expo Go)
npm run trainer
```

On a phone or emulator, point the apps at your machine: set `EXPO_PUBLIC_API_URL=http://<your-LAN-IP>:4000` (Android emulator: `http://10.0.2.2:4000`).

**Sign-in** is OTP by mobile number or email. Outside production the code is shown on screen and in the API log.

Seeded console accounts: `admin@gym.test`, `content@gym.test`, `interviewer@gym.test`, `finance@gym.test`. A ready, approved trainer `trainer@gym.test` and one open 10-seat cohort are also seeded.

**Payments** use a mock provider in development (`/billing/mock/complete`). Real mobile-store billing and the service payment provider plug into `/billing/checkout` and the idempotent `/webhooks/payments` endpoint.

## Hosted API (Render)

The API runs at **https://fitlife-iolh.onrender.com** (Render free plan, Docker, from the `main` branch of the GitHub repo). Pushing to `main` redeploys it.

- **Image:** `Dockerfile` installs only `apps/api` and `packages/shared`.
- **Environment, set in the Render dashboard:**
  - `DATABASE_URL`;
  - `JWT_SECRET`, `OTP_SECRET`, `PAYMENT_WEBHOOK_SECRET`;
  - `NODE_ENV=production`, `TEST_LOGIN_ALLOWLIST`, `ALLOW_MOCK_PAYMENTS`.
- **Sign-in:** only identifiers on `TEST_LOGIN_ALLOWLIST` (e.g. `*@gym.test`) can sign in, and their code is shown on screen. Everyone else is told sign-in isn't available yet. Before a public launch:
  - connect an SMS/email sender;
  - empty the allowlist;
  - set `ALLOW_MOCK_PAYMENTS=false` and connect a real payment provider.
- **Free plan:** the service sleeps after 15 minutes idle, so the first request after a pause takes about a minute.
- **AI coach:** add `ANTHROPIC_API_KEY` to switch it on (model `claude-opus-5-5`, override with `AI_COACH_MODEL`). Without a key, members get reviewed library picks with a clear "not switched on" note. Optional limits:
  - `AI_DAILY_BUDGET_USD` (default 5): estimated spend per day before the coach falls back to library picks;
  - `AI_FREE_DAILY_MESSAGES` (default 5) and `AI_PREMIUM_DAILY_MESSAGES` (default 50): fair-use messages per member per 24 hours.
- **In-app video (LiveKit Cloud):** create a project at cloud.livekit.io, then add `LIVEKIT_URL` (the `wss://…livekit.cloud` address), `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`. Without them, rooms say video is not switched on; booking, calendar and everything else still work. The API issues 15-minute join tokens only to the right people inside the session window; nothing is recorded.
- **Photos (Supabase Storage):** add `SUPABASE_URL` (`https://ddzovaxraujebrwdcffl.supabase.co`) and `SUPABASE_SERVICE_ROLE_KEY` (Supabase → Project Settings → API keys → `service_role`; secret). The private bucket `fitlife-media` (5 MB, JPEG/PNG/WebP) already exists. Without these, photo buttons say uploads are not switched on; text chat and posts still work.
- **Push notifications (Firebase):** create a Firebase project, add Android apps `com.fitlife.member` and `com.fitlife.trainer`, download each `google-services.json` into `apps/member/` and `apps/trainer/` (kept out of git; `app.config.js` picks them up) and rebuild the APKs. On Render add `FIREBASE_SERVICE_ACCOUNT` (Project settings → Service accounts → Generate new private key; paste the JSON or base64 of it). Without them, the in-app inbox still works.
- **Trainer earnings:** `EARNINGS_POLICY=PER_SESSION` (provisional default: each completed session earns its share of the package minus commission) or `NONE`. The rule is an open business decision; ledger, holds, payouts and disputes work with either.

**Database connections:** set the hosted API's `DATABASE_URL` to Supabase's *transaction* pooler (port `6543`, plus `&pgbouncer=true`). The session pooler (`5432`) allows only 15 clients in total, which the hosted API, a local API and test runs can exhaust. Keep `5432` in your local `apps/api/.env`, because `prisma db push` and the import scripts need the session pooler.

### Admin console (Render Static Site)

The console is exported as plain static files (`output: 'export'` in `apps/admin/next.config.ts`) and served by a Render Static Site.

- **Build command:** `npm ci --include=dev --workspace @gym/admin --workspace @gym/shared --ignore-scripts && npm run build --workspace @gym/admin`
- **Publish directory:** `apps/admin/out`
- **Environment:** `NEXT_PUBLIC_API_URL=https://fitlife-iolh.onrender.com`, `NEXT_PUBLIC_REQUIRE_ACCESS_KEY=true`, `NODE_VERSION=22.14.0`
- **On the API service:**
  - `CORS_ORIGINS=<console URL>` so the browser may call the API;
  - `STAFF_ACCESS_KEY=<long secret>`: in production, console sign-in needs this key as well as the code, because test-list codes are shown on screen. Without it, console sign-in is disabled.

The APKs in `builds/` use the hosted API over HTTPS (`EXPO_PUBLIC_API_URL` in `apps/member/.env` and `apps/trainer/.env`), so they work on any phone with internet. To build against an API on your own PC instead, set that variable to `http://<your-LAN-IP>:4000` and turn `usesCleartextTraffic` back on in each `app.json`.

## Build Android APKs (local)

Test builds are in `builds/` (`FitLife-member.apk`, `FitLife-trainer.apk`): release mode, arm64 phones, signed with the Android debug key. They are for testing on your own devices, not for the Play Store.

Each app reads the API address from `apps/<app>/.env` (`EXPO_PUBLIC_API_URL`) at build time. It points at the hosted API (`https://fitlife-iolh.onrender.com`), so the APKs work on any phone with internet, without this PC. Plain `http://` is blocked (`usesCleartextTraffic: false`). After changing `.env`, delete `android/app/build/generated/assets/react`, `android/app/build/generated/res/react` and the Metro cache before rebuilding, or the old bundle is reused.

To rebuild on Windows:

1. Copy the repo (without `node_modules`) to a short path such as `C:\gc` and run `npm install` there. The native build fails on long paths otherwise.
2. In `apps/member` (or `apps/trainer`): `npx expo prebuild --platform android`
3. In its `android` folder, with `ANDROID_HOME` set to the Android SDK and `JAVA_HOME` set to a JDK 17 folder (not its `bin`):

```powershell
.\gradlew.bat assembleRelease -PreactNativeArchitectures=arm64-v8a "-Pandroid.cmakeVersion=3.31.6"
```

`android.cmakeVersion` selects a newer CMake from the SDK; the default 3.22.1 bundles a ninja that cannot handle long Windows paths. The APK lands in `android/app/build/outputs/apk/release/`.

For store builds (proper signing key, AAB, iOS) use EAS Build: `npx eas-cli@latest build`.

## Tests

```powershell
npm test
```

- `packages/shared`: 13 unit tests (entitlements, duplicate-billing rules, trainer state machine).
- `apps/api`: 19 acceptance tests from PRD §12, run over HTTP against PostgreSQL in a throwaway `test_<timestamp>` schema that each run creates and drops:
  - free users can't unlock premium by manipulating the client;
  - ₹199 unlocks all digital features;
  - an active PT or group package unlocks premium and blocks a separate ₹199 charge;
  - expiry and refunds update access;
  - an unapproved trainer can't be assigned members, and approval needs a completed interview plus verified documents;
  - 12 concurrent buyers for a 10-seat cohort produce exactly 10 enrolments and 2 waitlist entries;
  - retried checkouts and duplicate webhooks never duplicate orders or payments;
  - consent gating, account deletion and idempotent offline workout sync work.

Tests need the database connection in `apps/api/.env` (or a separate `TEST_DATABASE_URL`).

## PRD coverage

**Built in Phase 1**
- §01 Commercial model. Server-side entitlement engine covering Free, Premium ₹199/mo, PT ₹12,999 and Group ₹15,000/90 days. It prevents duplicate billing (a ₹199 subscription stops renewing while coaching is active), explains changes before purchase, supports cancel/restore/receipts/history, and runs a lifecycle job for renewals and expiries.
- §02 Member onboarding and home:
  - OTP sign-in and skippable onboarding; health fields are stored only with consent;
  - Today / Explore / Coach / Progress / Profile tabs;
  - premium badges and previews before the paywall;
  - consent management, data export and account deletion.
- §03 Workout catalogue:
  - categories and filters, free/premium availability enforced on the server;
  - workout player with timers, pause/skip, effort logging and idempotent offline sync;
  - editorial workflow (draft → review → publish → archive); only reviewers can publish.
- §04 Meal catalogue with regional Indian meals, dietary and allergen filters, and nutrition flagged as estimated.
- §05 Mood check-in with a rule-based intensity recommendation. Mood alone never sets intensity, and there is always a gentle or rest alternative. This also serves as the "AI unavailable" fallback.
- §06 PT checkout captures trainer-matching preferences. Admin-assisted matching checks trainer readiness and capacity; trainers accept or decline offers within a response window. Group cohorts use atomic seat reservation, a waitlist, and a private community created automatically.
- §07 Trainer application. Full state machine with an audit trail, private document records, interview scheduling with an in-app room id, and approval gates: interview completed and documents verified, then agreement, payout verification and availability before any assignment.
- §10 Admin console:
  - overview metrics and trainer pipeline conversion rates;
  - trainer review, content studio and coaching operations;
  - users (with suspend and premium override), finance (refunds and CSV export) and the audit log;
  - role-based access with separation of duties (only Finance can refund).
- §11 Every core data entity exists in `apps/api/prisma/schema.prisma`, including chat, communities, reports, ledger, payouts and commission. All timestamps are stored in UTC.

**Built in Phase 2 (fitness tools)**
- §03 Workout player: swap an exercise for its easier option, log reps and added weight per exercise, skip; details are saved with the session.
- §04 Nutrition and tracking:
  - food diary with calories and macros, 7,400+ foods with household measures, water and steps;
  - favourite foods, saved meals logged in one tap, copy previous meals;
  - correction history on edited entries;
  - activity shown as a separate estimate, never added to the food budget;
  - weekly and (Premium) monthly nutrition trends.
- §04 Body measurements: weight, height, waist, chest, hips, arms and body-fat estimates with unit, date and method; trend charts; BMI with context (Asia-Pacific cut-offs 23/25, neutral wording, not categorised for under-18s). Recorded only with health-data consent.
- §04 Progress: streaks, eight-week consistency against the weekly goal, and habit milestones (never weight-loss milestones).
- §05 AI coach (`apps/api/src/services/coach`):
  - server-side model access; replies are labelled as AI and suggest only reviewed catalogue items, with Open / Add to diary actions (diary adds are confirmed first);
  - profile context only with the member's AI personalisation consent, and never names, contact or payment details;
  - safety screens before and after the model: urgent symptoms, self-harm and disordered eating get a fixed referral (Tele-MANAS 14416, emergency 112) without calling the model; pain, pregnancy, conditions and extreme diets are answered cautiously with a professional referral; unsafe replies are replaced;
  - fair-use limits (Free 5/day, Premium 50/day), a daily spend budget, token and cost tracking;
  - catalogue fallback with a retry state when the AI is unavailable;
  - member feedback and reports go to a human review queue (admin console → AI coach). Policy events store a category only.
- Not yet built: progress photos (needs the media pipeline), meal plans with budget/cooking-time filters, grocery lists and reminders (needs push notifications).

**Built in Phase 3 (coaching)**
- §06 Personal training: 4 sessions a week (`packages/shared/src/coaching.ts`), booked from the trainer's weekly availability with 12 h notice; no double booking (per-trainer lock); free changes up to 12 h before; late member cancellations and no-shows count as used; trainer no-shows and late trainer cancellations give the member a credit. Member "My coaching" screen with trainer, allowance, sessions, plan, shared notes, weekly check-ins and support.
- §06 Group training: operations publish a cohort's live schedule; members see sessions, attendance progress, announcements and the group plan, never other members' profiles.
- §06/§10 Trainer substitution for personal and group coaching: future sessions move (or are cancelled without penalty), the previous trainer loses access immediately, and everyone is notified.
- §07/§09 Interviews and sessions run in in-app video (LiveKit): authorised short-lived tokens, time windows, host controls for trainers and reviewers, camera/mic/flip, participant list, adaptive video and reconnect/rejoin. Reviewers join interviews from the admin console in the browser.
- §08 Trainer workspace: calendar, session room with attendance, notes and completion; consented member details only (progress needs the member's "share with trainer" consent, health details need health-data consent too); versioned plans built only from published workouts and meals; check-in replies; cohort announcements; weekly availability editor.
- §08 Earnings and payouts: ledger per session with pending → eligible (after 7 days) → paid, plus held, failed and reversed; refunds reverse unpaid earnings; complaints and disputes hold earnings; payout runs prepared and approved by different finance users; simulated transfer with failure and retry that can never pay twice; masked payout accounts; trainer statements and disputes.
- §11 In-app inbox for reminders (about an hour before sessions), bookings, cancellations, plan updates and payouts. Session wrap-up runs every 10 minutes.
- Not yet built: push notifications (the inbox is ready for them), a real payout provider (RazorpayX), and in-app chat (Phase 4).

**Built in Phase 4 (engagement)**
- §09 Chat: one-to-one for the assigned member and trainer, and a chat per cohort (the trainer can switch it to announcements only). Text and photos, sent/delivered/read ticks, push for new messages. Access always follows the current coaching relationship: a substituted trainer loses access immediately and the new trainer starts a fresh thread. Phone numbers, emails, social handles, payment IDs and outside links are blocked; blocking and reporting from any message.
- §09 Communities: the main community (free members read, cheer and share earned achievement cards; Premium and coached members post and comment), private programme spaces (posting ends with membership) and a trainer community. Posts with up to 4 photos, comments, cheers, guidelines, reporting.
- §09/§10 Moderation: review queue grouped by item (three reports hide a post until reviewed), remove/warn/restrict (no posting, no messages, community suspension) with the reason sent to the author, appeals reviewed by another moderator, restrictions list, everything audited. Moderators see only the reported message, never whole private chats.
- §09 60-day challenges: published rules; an active day is a workout, the step goal or a check-in; opt-in consistency leaderboard; finishers get a badge and free Premium days automatically (via an entitlement override). Weight is never used.
- Photos in private Supabase Storage (one-time upload links, checked type and size, short-lived view links, deleted with the account).
- Push notifications via Firebase Cloud Messaging for every inbox notice and new messages.
- §10 Analytics: activation, free-to-paid, renewals/churn, workouts and top content, community activity, coach utilisation, attendance, refunds, payout failures, trainer funnel, support resolution and safety signals.
- Not yet built: progress photos screen (storage is ready), automated image moderation, the main community's 60-day "transformation" posts beyond achievement cards, and iOS push (APNs).
- Media: video upload/streaming, and real file upload for trainer documents (signed-URL flow is stubbed).
- Push notifications (FCM/APNs).

## Open decisions (PRD §13) and assumptions

These are coded as configurable values and need sign-off:
- PT duration of 60 days (`packages/shared/src/catalog.ts`).
- Group fee treated as per person.
- Trainer commission seeded at 20%.
- Cancellation, no-show and refund rules: placeholder text in the seeded package rules.
- App names "FitLife" / "FitLife Coach" and the bundle ids are placeholders.

## Daily tracking (member app)

Reached from the cards on the Today screen.

- **Food diary** (`/nutrition`):
  - log foods (7,448 USDA foods, by grams), catalogue meals (by servings) or custom entries into breakfast, lunch, dinner or snacks;
  - shows calories, protein, carbs, fat and fibre against daily targets, with edit, remove and "copy yesterday";
  - all nutrition is computed on the server from reference data, never trusted from the app.
- **Water** (`/water`): animated glass with waves and bubbles, quick add (150 ml to 1 L), undo, and a burst when the goal is reached.
- **Steps** (`/steps`): today's ring plus a 7-day chart. Steps come from:
  - Android: **Google Health Connect**, via `react-native-health-connect`, reading all-day totals (read-only, `android.permission.health.READ_STEPS`);
  - iPhone: the phone's motion data (`expo-sensors` Pedometer);
  - web or no sensor: manual entry.
- **Targets** (`/targets`):
  - starts from a conservative estimate (from weight if the member shared it), which the member edits;
  - calorie targets below 1,200 kcal are refused for safety.
- **Free vs Premium:** free members see the last 7 days of history; Premium and coached members see all of it.

Health Connect notes:
- It needs a development or release build; Expo Go can't load it.
- Members need the Health Connect app, which is built into Android 14+ and available from the Play Store on Android 9–13.
- Before a Play Store release, complete Google's health-permissions declaration in Play Console and link a privacy policy that explains the step data use.

### Food database for the diary

`npm run foods:import -w @gym/api -- --data <dir>` (or `npx tsx scripts/import-foods.ts --data <dir>` from `apps/api`) loads three things:

- **USDA household measures:** 9,773 units across 6,241 foods ("1 cup", "1 medium", "1 slice"), from USDA's own portion data.
- **Indian dishes:** 118 common dishes (`apps/api/scripts/indian-dishes.ts`), each with Indian units (roti, katori, plate, idli, cup).
  - Each is a standard home recipe; nutrition is the sum of its USDA ingredients divided by the cooked weight, so nothing is typed in by hand.
  - Values are flagged as estimates because recipes and oil vary by household.
  - Paneer, poha, jaggery and ragi dishes are left out: USDA has no reliable values for them.
- **Search text:** names plus aliases (chapati/phulka → roti, idly → idli, bhindi → okra).

Search ranks Indian dishes first, then names starting with the search word, then shorter names. Members log by measure ("2 × roti") or by grams; the server stores both the count and the grams.

To add more Indian dishes, append to `indian-dishes.ts` and re-run the import. It upserts, so recipe fixes update existing rows.

Larger Indian datasets were considered and not imported:
- The **Indian Nutrient Databank** (INDB, 1,014 recipes) has no stated licence.
- **IFCT 2017** (National Institute of Nutrition) must be requested from NIN.

With written permission from their owners, they could be loaded the same way.

## Content catalogue (bulk import)

`apps/api/scripts/import-content.ts` builds the catalogue from two public-domain sources and loads it into the database:

| Source | Used for | Licence |
|---|---|---|
| [free-exercise-db](https://github.com/yuhonas/free-exercise-db) `dist/exercises.json` | 876 exercises (name, instructions, muscles, equipment, level). Text only: its images have no stated licence and are not imported. | Unlicense (public domain) |
| [USDA FoodData Central](https://fdc.nal.usda.gov/download-datasets/) SR Legacy JSON (2018-04) | 7,448 foods for diary search (per 100 g), and the nutrition of every generated meal | US government data |

From those it generates about 3,080 workouts (focus × equipment × level × duration, sized to fit the stated time), 180 multi-week programmes and about 2,900 meals (Indian-style curries, bowls, breakfasts and snacks). Meal nutrition is the sum of the USDA values for each listed ingredient weight, so every number is traceable; meals are still marked as estimates because preparation varies. Paneer is not included because USDA has no reliable entry for it.

Everything is imported as **In review**. Reviewers check and publish it in the admin Content studio, which has paging, per-status counts and bulk actions. A workout only publishes once every exercise in it is published, so publish exercises first. Exercises have no "common mistakes" yet: reviewers should add them.

```powershell
# from apps/api; <dir> holds exercises.json and usda/<SR Legacy JSON>
npm run content:import -- --data <dir> --dry-run   # counts and samples only
npm run content:import -- --data <dir>             # insert; safe to re-run (existing rows are skipped)
npm run content:import -- --data <dir> --prune     # also remove unpublished imports the generator no longer produces
```

## Database (Supabase PostgreSQL)

The API uses PostgreSQL through Prisma. `apps/api/.env` holds `DATABASE_URL`:

- Use the **Session pooler** string from Supabase → Connect → Direct. It works over IPv4; the direct `db.<ref>.supabase.co` address is IPv6-only on the free plan.
- Replace the password placeholder with your database password, URL-encoding special characters (`@` → `%40`, `:` → `%3A`, `/` → `%2F`, `#` → `%23`).
- Keep `?schema=app` on the end. The tables then live in an `app` schema, which Supabase does not expose through its public Data API, so the anon key can't read them.

`npm run db:setup` creates the tables with `prisma db push` and seeds them; running it again is safe.

Optional later improvements: switch from `db push` to versioned `prisma migrate` migrations once the schema settles, and convert the JSON-string columns to native `Json` and the status strings to enums.
