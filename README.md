# Koliath website + rewards platform (`koliath.in`)

Company site and global referral hub for Sapient, Adverts, Advert Cohort,
Adverts Rewards, and Diabetic Buddy.

## Stack

- **Frontend:** React + Vite + Tailwind (`frontend/`)
- **Backend:** Express + Postgres (`backend/`)
- **Auth:** Google Sign-In (ID token verified server-side)

## Routes

| Path | Purpose |
|------|---------|
| `/` | Company homepage and app hub |
| `/products` | App briefs, download CTAs, list-your-app |
| `/earn` | Referral points, Google login, gift catalog |
| `/contact` | Email-only note. The address is not published yet |
| `/quiz` | Short quiz that ends on one app, with a referrer code when the visit has one |
| `/lists` | Named shareable app lists |
| `/listings` | Business listings with the shared install count |
| `/service`, `/about`, `/careers`, `/blog` | Studio pages |

`/reward`, `/rewards`, and `/referrals` redirect to `/earn` and keep `?ref=` query strings.

Local commands and the production SPA fallback are in [LOCAL_TESTING.md](LOCAL_TESTING.md).

## Referral rules (server-enforced)

| App | Points confirm when |
|-----|---------------------|
| Sapient | Profile completed (`profile_completed`), and only if the referrer already has three referrals |
| Adverts | Successful purchase (`purchase`), and only if the referrer already has three referrals |
| Diabetic Buddy | First-day onboarding (`onboarding_completed`), and only if the referrer already has three referrals |
| Adverts Rewards | First verified watch session, and only if the referrer already has three referrals |
| Advert Cohort | Profile + rate card, and only if the referrer already has three referrals |

Points stay pending for 14 days after the use check. A referral counts toward the gate only after its use check is confirmed, so unfinished signups do not unlock points. Gift cards and merchandise unlock after six referrals have matured with points. One canonical email counts once. A device may be shared by two people. A referrer cannot collect on their own mailbox. A ban freezes that referral code.

Older app builds that omit the nonce, attestation, or idempotency key are recorded and paid nothing until they send the signed request. That keeps signup from failing while the unsafe path cannot earn.

Qualify and the legacy event route require a single-use nonce from `POST /api/referrals/nonce` plus an HMAC attestation when `APP_WEBHOOK_SECRET` is set:

```text
message = nonce|sourceApp|deviceId|canonicalEmail|event|idempotencyKey
attestation = hex(HMAC_SHA256(APP_WEBHOOK_SECRET, message))
```

Canonical email is lowercase, `googlemail.com` becomes `gmail.com`, Gmail dots are removed, and plus-tags are removed for Gmail, Outlook, Hotmail, Live, Yahoo, and iCloud. `POST /api/referrals/clawback` reverses a reward after a refund, cancellation, or ban. The response does not name which farming signal failed.

Rewards stay locked until three referrals have already completed their use checks. Points are not added for those three, or for a referral that is still only a signup. A banned code cannot earn further points.

Apps post qualification events to:

```http
POST /api/referrals/qualify
Header: X-Koliath-Webhook-Secret: <APP_WEBHOOK_SECRET>
Body: { referrerCode, referredEmail, deviceId, sourceApp, event, nonce, attestation, idempotencyKey }
```

## Local setup

Step-by-step commands and the URLs to click are in [LOCAL_TESTING.md](LOCAL_TESTING.md). From the repo root: `npm install`, then `npm run dev` (site) and `npm run dev:backend` (API).

### 1. Postgres

```bash
# DATABASE_URL default: postgres://postgres:postgres@localhost:5433/mydb
```

### 2. Backend

```bash
cd backend
cp .env.example .env
# set FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL, FIREBASE_PRIVATE_KEY, APP_WEBHOOK_SECRET, DATABASE_URL
npm install
npm run dev
```

### 3. Frontend

```bash
cd frontend
cp .env.example .env
# set VITE_FIREBASE_API_KEY, VITE_FIREBASE_AUTH_DOMAIN, VITE_FIREBASE_PROJECT_ID, VITE_FIREBASE_APP_ID
npm install
npm run dev
```

### Firebase console

Enable Google sign-in, add a web app, and create a service account as described in [SECURITY_AUDIT.md](SECURITY_AUDIT.md). Authorized domains include `localhost`, `koliath.in`, and `www.koliath.in`. Do not commit the service-account JSON.

## Production (koliath.in)

Deploy one Railway service. Steps, env vars, and the Cloudflare DNS note are in [RAILWAY.md](RAILWAY.md).

`npm run build` then `npm start`. Express serves `frontend/dist` and falls back to `index.html` for `/earn`, `/contact`, `/products`, and the other client routes. Leave `VITE_API_BASE` empty so the browser calls same-origin `/api`. Production exits if `DATABASE_URL` is missing.

## Security practices included

- Firebase ID tokens from Google sign-in verified with Firebase Admin `verifyIdToken`
- Browser session is an httpOnly, `SameSite=Lax` cookie (`Secure` in production); mobile apps keep `Authorization: Bearer`
- Helmet: CSP, `X-Content-Type-Options: nosniff`, framing denied. HSTS is sent unless `NODE_ENV=development` (Railway terminates TLS)
- CORS allowlist with credentials. In production, non-HTTPS and localhost origins are dropped. Unset `CORS_ORIGINS` then defaults to `https://koliath.in` and `https://www.koliath.in`
- New Google accounts are capped per IP (`ACCOUNT_CREATE_LIMIT`, `ACCOUNT_CREATE_WINDOW_MS`; default 5 per hour). The three-referral reward gate is unchanged
- `/admin` redirects to the separate admin host. This service does not mount `/api/admin` or debug routes. `GET /health` stays the healthcheck
- Redeem / stats require authenticated ownership of the global account
- Qualification and register endpoints require the webhook secret unless `NODE_ENV=development`
- Env-based DB URL (no hardcoded production credentials)
- Parameterized SQL only

See [SECURITY_AUDIT.md](SECURITY_AUDIT.md) for the review and what was changed.

## Linking mobile apps

After Google sign-in on `/login` or `/earn`, apps can call with the user’s **Firebase** ID token (the same Google account, verified by Firebase Admin):

```http
POST /api/me/link-app
Authorization: Bearer <firebase-id-token>
{ "sourceApp": "sapient", "appUid": "<app-uid>", "referralCode": "SP-XXXX" }
```

Using the **same Google email** across apps is what unifies the global ledger.
