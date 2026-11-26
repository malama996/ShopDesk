# ShopDesk — Family Shop Management PWA

A production-ready release for a small family-run shop. It includes a React/TypeScript PWA, FastAPI API, SQLAlchemy data layer, PostgreSQL deployment, and SQLite local-development fallback. Developed and maintained by [zntech.tech](https://zntech.tech).

## Included in this release

- Branded ShopDesk sign-in and responsive manager/cashier workspace.
- Dashboard: today's sales, estimated profit, stock valuation and low-stock count.
- Point of Sale: product search, cart, payment method and server-side stock deduction.
- Inventory: product catalogue, SKU uniqueness, price and stock thresholds.
- Purchases: receive stock and update weighted/current unit cost.
- Expenses: record shop operating expenses.
- Reports: daily sales chart and transaction history.
- Team: the Administrator is the one top-level role (combining all super-admin authority) and creates accounts with one of three roles: administrator, shop manager, or cashier.
- PWA manifest, service worker and install prompt. Static app shell can be cached; transactional offline sales are intentionally not enabled in this release.
- PostgreSQL via Docker Compose, SQLite for quick local evaluation.

## Quick start on Windows

Requirements: Python 3.11-3.13 and Node.js 20+ (Node 22 LTS recommended).

### 1. Start the backend

Open PowerShell in `shopdesk\backend`:

```powershell
py -3 -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python -m alembic upgrade head   # creates the schema from the migrations
$env:SECRET_KEY = "replace-this-with-a-long-random-secret"
$env:SEED_ADMIN_PASSWORD = "ChooseYourOwnStrongPassword123!"
uvicorn app.main:app --reload --host 127.0.0.1 --port 8020
```

API docs: http://127.0.0.1:8020/docs
Health: http://127.0.0.1:8020/health

The development first run creates demo data. The Administrator username is `admin` (password from `SEED_ADMIN_PASSWORD`), the Shop Manager username is `manager` (password from `SEED_MANAGER_PASSWORD`), and a cashier account uses `cashier` / `SEED_CASHIER_PASSWORD`. Change these immediately and do not expose demo credentials on a public deployment.

### 2. Start the frontend

Open another PowerShell window in `shopdesk\frontend`:

```powershell
npm install
npm run dev
```

Open http://localhost:5173. The frontend calls `http://localhost:8020/api/v1` by default.

### 3. Local PostgreSQL without Docker (pgAdmin 4)

The PostgreSQL server installed with pgAdmin 4 is enough — Docker is not required.

1. Start the server: open **Services** (`services.msc`) and start `postgresql-x64-18`, or let the script start it.
2. In the `shopdesk` folder run PowerShell:

   ```powershell
   .\setup-postgres.ps1
   ```

   It asks for the `postgres` superuser password you chose during installation, then creates or updates:
   - role `shopdesk` with password `shopdesk_local_dev`
   - database `shopdesk` owned by that role
   - `backend\.env` with `DATABASE_URL`, development secrets and demo passwords
   - the schema, through Alembic

3. Start the API; it loads `backend\.env` automatically:

   ```powershell
   cd backend
   .\.venv\Scripts\python.exe -m uvicorn app.main:app --reload --port 8020
   ```

4. In pgAdmin 4 register the server at `127.0.0.1:5432` and open the `shopdesk` database to inspect data.

Change the passwords in `backend\.env` before deploying, and never commit that file (it is git-ignored).

### 4. PostgreSQL deployment with Docker

From the project root:

```powershell
Copy-Item .env.example .env
# Edit .env: use strong unique POSTGRES_PASSWORD, SECRET_KEY and SEED_ADMIN_PASSWORD and SEED_CASHIER_PASSWORD values.
docker compose up --build -d
```

Open http://localhost:8080. The API is available at http://localhost:8000/docs. The Docker frontend proxies `/api/` to the API container. For public deployment, configure HTTPS at your reverse proxy/hosting platform, set `CORS_ORIGINS` to the actual frontend origin, and never leave the sample secrets in place.

## Roles

- Administrator: the combined Administrator/Super Admin role; has unrestricted access, including user accounts and all shop operations.
- Shop Manager: manages products, stock, purchases, expenses, reports, and sales.
- Cashier: uses POS, views inventory, records expenses, and views reports.

## Security

The API ships with the OWASP Top 10 baseline described in [DEPLOYMENT.md](DEPLOYMENT.md#6-security-posture-in-this-release): role-based access control, Argon2 password hashing, signed short-lived JWTs, login throttling, strong-password enforcement, security headers and CSP, same-origin production builds, disabled API docs in production, explicit CORS origins and structured security logging. Production refuses to start with a weak `SECRET_KEY` and never seeds demo users or demo stock.

This is a hardened small-business system, not a formally audited one. Use two-factor authentication on the hosting, database and GitHub accounts, and keep `backend/.env` out of version control.

## Free-forever public deployment

The recommended $0 production stack is a Render free Docker web service plus a Neon free PostgreSQL database. It needs no credit card and does not expire. The full runbook, first-run checklist, backup commands and troubleshooting table are in [DEPLOYMENT.md](DEPLOYMENT.md).

```text
Render free web service  ->  one Docker image serving the PWA and API
Neon free PostgreSQL    ->  persistent shop data, 1 GB, no expiry
```

The blueprint is [render.yaml](render.yaml) and the production image is [Dockerfile](Dockerfile).

## Database schema and migrations

The schema is owned by Alembic; the API no longer creates tables at startup. Every revision lives in `backend/alembic/versions`, and the production container runs `alembic upgrade head` before it starts the API (`backend/entrypoint.sh`). The command to apply migrations to Neon by hand is:

```powershell
cd backend
$env:DATABASE_URL = "postgresql+psycopg://USER:PASSWORD@ep-xxxx-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require"
.\.venv\Scripts\python.exe -m alembic upgrade head
```

Useful companions: `alembic current` (what is applied), `alembic history` (all revisions), `alembic check` (fails when the models and the migrations disagree) and `alembic revision --autogenerate -m "what changed"` (draft the next revision). A database that already has the tables from an older copy of the app is adopted with `alembic stamp head` instead of `alembic upgrade head`.

## Important production notes

1. Set `ENVIRONMENT=production`, a 32+ character `SECRET_KEY`, a Neon `DATABASE_URL` and a strong `BOOTSTRAP_ADMIN_PASSWORD` for the first boot. Change the administrator password after signing in and then remove the bootstrap variable.
2. Create one account per person with the smallest role they need. Never share the administrator login.
3. Take weekly `pg_dump` backups and test a restore. Neon Free keeps only a 6-hour restore window.
4. Sale creation uses a database transaction and row locking; use PostgreSQL for multi-user deployment. SQLite is for local evaluation only.
5. Offline sales are intentionally not supported. The PWA shell is cached, but checkout requires an online API connection to avoid unsynchronised stock and duplicate transactions.
6. The dashboard profit is an estimate using recorded item cost and same-day recorded expenses. It is not a full accounting ledger.
7. Add sale void/refund workflows, receipt printing, barcode hardware validation and tax/VAT configuration if your shop needs them before relying on this for formal accounting.

## Main API endpoints

- `POST /api/v1/auth/login`, `GET /api/v1/auth/me`
- `GET/POST /api/v1/products`, `PATCH /api/v1/products/{id}`, `POST /api/v1/products/{id}/adjust`
- `GET/POST /api/v1/sales`
- `GET/POST /api/v1/purchases`
- `GET/POST /api/v1/expenses`
- `GET /api/v1/reports/summary`, `GET /api/v1/reports/daily`
- `GET/POST /api/v1/users`

## Project structure

```text
shopdesk/
  backend/app/main.py
  frontend/src/App.tsx
  frontend/src/style.css
  docker-compose.yml
  README.md
```

## Easiest Windows setup

1. Extract the ZIP.
2. Open the extracted `shopdesk` folder in PowerShell.
3. If Windows blocks local scripts, run `Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass` in that PowerShell window.
4. Run `./setup-window.sps1` once (requires internet to download Python and Node packages).
5. Run `./start-windows.ps1` to launch the API and frontend in separate PowerShell windows and open the app.
6. Sign in using the local demo credentials shown on the login screen. Change the demo passwords before real use.
