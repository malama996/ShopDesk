# ShopDesk deployment runbook

Goal: run the shop in production for **$0/month, with no expiry and no credit card**.

## The free-forever stack

| Piece | Service | Free allowance | Trade-off |
| --- | --- | --- | --- |
| App + API + PWA | [Render](https://render.com) Free web service (Docker) | 750 instance hours/month, 512 MB RAM, free TLS and custom domain | Sleeps after 15 minutes without traffic; first visit wakes it in about 1 minute |
| PostgreSQL | [Neon](https://neon.com) Free | 1 GB storage, 100 CU-hours/month, 10 branches, no card, no expiry | Compute scales to zero after 5 minutes idle; first query wakes it in under a second |
| Source code | GitHub Free | Private or public repository | None for this setup |

Do **not** use Render's free PostgreSQL for this app: it expires 30 days after creation. Neon's free database does not expire, and the shop's data lives outside the app service, so a redeploy or spin-down never touches it.

Why this pair is the best $0 option today: it needs no server administration, gives HTTPS automatically, keeps the database independent from the app, and stays free indefinitely. A single free Render service serves both the API and the built PWA, so there is no CORS setup and no second service to keep alive.

If one-minute cold starts become annoying during trading hours, the always-on free alternative is **Oracle Cloud Always Free** (Ampere A1 VM, up to 4 OCPU / 24 GB RAM, 200 GB storage, no time limit). It requires SSH and manual PostgreSQL/nginx setup, so it is documented as an upgrade path, not the starting point.

## 1. Create the free database (5 minutes)

1. Sign up at <https://neon.com> with GitHub or email. No card is required.
2. Create a project named `shopdesk` in the region closest to you (for Zambia, choose the EU/Frankfurt region).
3. Copy the **pooled** connection string. It looks like:
   `postgresql://neondb_owner:PASSWORD@ep-xxxx-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require`
4. Convert it for SQLAlchemy + psycopg:
   `postgresql+psycopg://neondb_owner:PASSWORD@ep-xxxx-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require`
   The only change is `postgresql://` becomes `postgresql+psycopg://`.

Keep this string private. It is the shop's database password.

## 2. Deploy the app (5 minutes)

1. Push this project to a GitHub repository.
2. In Render, choose **New → Blueprint**, select the repository, and apply it. Render reads `render.yaml` from the repository root.
3. Render creates one free Docker web service named `shopdesk`. When prompted, set:
   - `DATABASE_URL`: the Neon string from step 1.
   - `BOOTSTRAP_ADMIN_PASSWORD`: a strong first password (10+ characters, letters and numbers). This creates the `admin` account on first boot. Delete the variable after the first successful sign-in.
   - `CORS_ORIGINS`: your Render URL, for example `https://shopdesk.onrender.com` (optional for same-origin use, but correct to set).
   - `ALLOWED_HOSTS`: your Render host, for example `shopdesk.onrender.com` (optional, blocks foreign Host headers).
   - `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`: the push keys from step 2b.
4. `SECRET_KEY` and `VAPID_SUBJECT` come from the blueprint; `SECRET_KEY` is generated automatically. Never reuse the development value.
5. Deploy. Wait for the health check at `/health` to pass, then open the service URL.

## 2b. Generate the Web Push keys (2 minutes, once per deployment)

Push notifications need one VAPID key pair. Generate it locally with the backend environment; the public key is sent to browsers, the private key must stay secret.

```bash
cd backend
python - <<'PY'
import base64
from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives import serialization
b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b"=").decode()
key = ec.generate_private_key(ec.SECP256R1())
private = key.private_bytes(serialization.Encoding.DER, serialization.PrivateFormat.PKCS8, serialization.NoEncryption())
public = key.public_key().public_bytes(serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint)
print("VAPID_PUBLIC_KEY=", b64(public))
print("VAPID_PRIVATE_KEY=", b64(private))
PY
```

Copy both lines into Render's environment variables. Rotating the pair invalidates existing devices; each device enables notifications again from **Settings → Notifications**.

Render builds the frontend with Node, then packages the API and the built PWA into one Python image. The app is served at `/` and the API at `/api/v1` on the same origin.

## 2c. Database schema and migrations

The schema is defined by Alembic revisions in `backend/alembic/versions`, not by `Base.metadata.create_all()`. The container entrypoint (`backend/entrypoint.sh`) runs `alembic upgrade head` before `uvicorn` starts, retrying a few times while Neon wakes up, so **every Render deploy brings Neon up to date automatically**. If a migration cannot be applied the deploy fails instead of serving the shop against a half-migrated database. Set `RUN_MIGRATIONS=false` only if you deliberately want to migrate by hand.

Apply migrations to Neon by hand (after a deploy, or before starting the app anywhere else) — run this from `backend`, with the pooler URL from step 1:

```powershell
cd backend
$env:DATABASE_URL = "postgresql+psycopg://neondb_owner:PASSWORD@ep-xxxx-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require"
.\.venv\Scripts\python.exe -m alembic upgrade head
```

On the Linux container or any machine with `alembic` installed, the same command is:

```bash
cd backend && alembic upgrade head
```

Check the state of the database and draft later changes:

```powershell
.\.venv\Scripts\python.exe -m alembic current     # revision Neon is on
.\.venv\Scripts\python.exe -m alembic history     # all revisions, oldest first
.\.venv\Scripts\python.exe -m alembic check       # fails if models and migrations disagree
.\.venv\Scripts\python.exe -m alembic revision --autogenerate -m "add supplier table"
```

Rules that keep this safe:

- Review every autogenerated revision before applying it; Alembic drafts, it does not decide.
- Never edit a revision that has already run in production — add a new one after it.
- Take a `pg_dump` backup (section 5) before any migration that drops or rewrites data.
- A database that already contains the tables from an older create-all release is adopted once with `alembic stamp head`; `alembic upgrade head` would try to create existing tables and fail.

The v1 baseline is revision `20261126_baseline` (all ten tables and their indexes); `20261124_shift` follows it as a no-op so any database stamped at that older revision stays valid.

## 3. First-run checklist (10 minutes)

1. Sign in as `admin` with `BOOTSTRAP_ADMIN_PASSWORD`.
2. Open **Settings → Account security** and change the administrator password.
3. Remove `BOOTSTRAP_ADMIN_PASSWORD` from Render's environment variables and redeploy, or leave it: it is only read when the users table is empty.
4. Open **Team** and create one account per person, with the smallest role they need (cashier, manager, administrator). Each person must choose a strong password; the API rejects weak ones.
5. Add real products in **Inventory**. Production never seeds demo products or demo users.
6. Open a cash shift, record a test sale, then delete the test records from Neon if you want a clean start.
7. Install the PWA on the counter phone or tablet: **Settings → Install ShopDesk**, or the browser's Install app menu. On iPhone use Safari's Share → Add to Home Screen.
8. Set the shop timezone if you are not in Zambia: `SHOP_TIMEZONE` (default `Africa/Lusaka`).
9. On each counter device, open **Settings → Notifications** and choose **Enable notifications**, then send a test. Push requires HTTPS (Render provides it) and, on iPhone, the app added to the home screen first.

## 4. Operating rules for a free tier

- The first visit after a quiet period can take about a minute. Open ShopDesk when the shop opens rather than at the first customer.
- Free Neon compute wakes on the first query. Keep the database in the same region as the app to make wake-ups fast.
- The service filesystem is ephemeral. Never store uploads or SQLite files there; the app uses Neon for all persistent data.
- Free Render services share 750 instance hours per workspace per month. One shop service fits comfortably.
- Add a free uptime monitor (for example UptimeRobot, 5-minute checks) if you want the app kept warm during trading hours. Frequent checks also keep the Render service awake, which uses more of the 750 hours.

## 5. Backups

Neon Free keeps a 6-hour restore window. For a shop's books, take your own backup weekly:

```bash
pg_dump "postgresql://neondb_owner:PASSWORD@ep-xxxx-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require" \
  --no-owner --format=custom --file=shopdesk-$(date +%F).dump
```

Store the file off the laptop (for example in a private cloud folder). Test a restore at least once:

```bash
pg_restore --clean --no-owner --dbname "postgresql://..." shopdesk-2026-01-01.dump
```

## 6. Security posture in this release

The API implements the OWASP Top 10 baseline:

- **A01 Broken access control**: role dependencies on every write, cashiers see only their own sales and expenses, IDOR checks on cash shifts, no client-supplied user IDs.
- **A02 Cryptographic failures**: Argon2 password hashes, HS256 JWTs with issuer and expiry, HTTPS/HSTS, no secrets in the image, `SECRET_KEY` length enforced outside development.
- **A03 Injection**: SQLAlchemy parameterised queries, escaped `LIKE` wildcards, bounded and typed request fields, bounded query parameters.
- **A04 Insecure design**: login throttling, strong-password policy, no demo data in production, first-admin bootstrap instead of shipped default passwords.
- **A05 Security misconfiguration**: CSP, frame denial, nosniff, referrer and permissions policies, `no-store` on API responses, API docs disabled in production, explicit CORS origins, optional host allowlist.
- **A06 Vulnerable components**: pinned Python dependencies, `npm ci` from the lockfile, minimal production image.
- **A07 Identification and authentication failures**: generic login errors, lockout after repeated failures, password rotation in Settings, 8-hour sessions in the blueprint.
- **A08 Software and data integrity failures**: signed JWTs, pinned algorithm, single-origin deployment, no third-party script tags in the app shell.
- **A09 Security logging and monitoring failures**: failed logins, lockouts, password changes, user creation and bootstrap events are logged with the client IP.
- **A10 Server-side request forgery**: the only outbound request is a Web Push delivery to the endpoint a browser's own `PushManager` returned; it is stored per authenticated user, must be `https://`, is length-capped, and is never taken from a user-typed URL. No other outbound HTTP is performed.

This is a hardened small-business system, not a formally audited one. Keep the host, Neon account and GitHub account protected with strong unique passwords and two-factor authentication.

## 7. Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| Deploy fails with `SECRET_KEY must be ...` | `ENVIRONMENT=production` without a 32+ character secret | Let the blueprint generate it, or set a long random value |
| `No accounts exist` in logs | `BOOTSTRAP_ADMIN_PASSWORD` missing or weak on first boot | Set a 10+ character password with letters and numbers, redeploy |
| Login works, then 401 on every request | `SECRET_KEY` changed after the token was issued | Sign in again |
| Database connection error | Neon URL still starts with `postgresql://` | Use `postgresql+psycopg://` and keep `?sslmode=require` |
| First request takes about a minute | Render free service was asleep | Expected; open the app at shop opening |
