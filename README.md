# Q-flow - Queue & Ticket Management System

Q-flow is a full-stack queue and ticket management engine designed for service counters, clinics, and customer service desks.

The system consists of:
- **Backend API**: Node.js, Express 5, and PostgreSQL with transaction-safe concurrency controls and JWT role-based access control.
- **Frontend SPA**: React 18, Vite 6, and React Router 6, featuring live polling, public customer ticket issuance and tracking, and protected staff counter operations.

---

## Demo

| Customer queue selection | Staff counter view |
| --- | --- |
| ![Customer view with three available campus queues](docs/screenshots/customer.png) | ![Staff dashboard serving ticket SS-2](docs/screenshots/staff.png) |

## Architecture

The React customer and staff views call an Express REST API backed by PostgreSQL. Customers join queues and follow their tickets through status polling. Staff sign in to operate a counter. Administrators create queues and provision accounts through the API.

### Roles & Access Levels
1. **Public / Customer**: Unauthenticated visitors can discover active queues, issue tickets, check live position/people ahead, and cancel their own tickets using a cryptographically random cancellation token.
2. **STAFF**: Authenticated operators who call next waiting tickets, start serving, complete tickets, or mark absent customers as no-shows.
3. **ADMIN**: Administrators can operate queues, create queues, and provision staff or admin users via the API.

---

## 🎟️ Customer Flow & Cancellation Tokens

1. **Queue Discovery**: The customer views available service counters on the landing page (`/`).
2. **Ticket Issuance (`POST /api/v1/tickets`)**:
   - The backend locks the queue record (`SELECT ... FOR UPDATE`) to guarantee unique consecutive sequence numbering even under high concurrency.
   - Generates a 32-byte cryptographically secure random token (`crypto.randomBytes(32)`).
   - Computes the SHA-256 hash of the token and stores **only the hash** in `tickets.cancellation_token_hash`.
   - Returns the raw `cancellation_token` in the creation response only.
3. **Tracking (`GET /api/v1/tickets/:id`)**:
   - The customer status page displays the ticket state and people ahead in line. The queue homepage links back to the last ticket issued in that browser tab, including after a refresh.
   - Status responses never expose cancellation tokens or token hashes.
4. **Cancellation (`PATCH /api/v1/tickets/:id/cancel`)**:
   - The browser stores the issued cancellation token scoped to the ticket ID in `sessionStorage` and `localStorage`, preserving cancellation rights across page refreshes.
   - When requested, the client sends `{ cancellation_token: "..." }` in the JSON body.
   - The backend locks the ticket record `FOR UPDATE OF t` inside a transaction, performs a `crypto.timingSafeEqual` comparison against the stored SHA-256 hash, and verifies the ticket is still in `WAITING` status.
   - Any missing, malformed, or mismatched token returns a uniform `403 Forbidden` authorization error.

---

## 🔄 Ticket State Machine

```
      [ Issue Ticket ]
             │
             ▼
        ┌─────────┐     cancel (with token)   ┌───────────┐
        │ WAITING ├──────────────────────────►│ CANCELLED │
        └────┬────┘                           └───────────┘
             │ call next (staff)
             ▼
        ┌─────────┐            no-show        ┌───────────┐
        │ CALLED  ├──────────────────────────►│  NO_SHOW  │
        └────┬────┘                           └───────────┘
             │ start serving
             ▼
        ┌─────────┐
        │ SERVING │
        └────┬────┘
             │ complete
             ▼
        ┌───────────┐
        │ COMPLETED │
        └───────────┘
```

---

## 🛡️ Role & Permission Matrix

| Endpoint | Method | Access Level | Allowed Roles | Description |
|---|---|---|---|---|
| `/api/v1/auth/register` | `POST` | Restricted | `ADMIN` only | Provision a staff account |
| `/api/v1/auth/login` | `POST` | Public | Anyone | Login with email and password |
| `/api/v1/auth/me` | `GET` | Authenticated | `ADMIN`, `STAFF` | Retrieve current user profile |
| `/api/v1/auth/users` | `POST` | Restricted | `ADMIN` only | Provision Staff or Admin users |
| `/api/v1/queues` | `GET` | Public | Anyone | List queues with waiting counts |
| `/api/v1/queues/:id` | `GET` | Public | Anyone | Get single queue details |
| `/api/v1/queues` | `POST` | Restricted | `ADMIN` only | Create new service queue |
| `/api/v1/tickets` | `POST` | Public | Anyone | Join queue (returns cancellation token) |
| `/api/v1/tickets/:id` | `GET` | Public | Anyone | Check ticket status & people ahead |
| `/api/v1/tickets/:id/cancel` | `PATCH` | Public (Token-Gated) | Ticket Holder | Cancel waiting ticket using cancellation token |
| `/api/v1/tickets/active` | `GET` | Restricted | `STAFF`, `ADMIN` | Recover the signed-in operator’s active ticket |
| `/api/v1/tickets/next` | `POST` | Restricted | `STAFF`, `ADMIN` | Atomically call next waiting ticket |
| `/api/v1/tickets/:id/start-serving` | `PATCH` | Restricted | `STAFF`, `ADMIN` | Transition ticket to `SERVING` |
| `/api/v1/tickets/:id/complete` | `PATCH` | Restricted | `STAFF`, `ADMIN` | Transition ticket to `COMPLETED` |
| `/api/v1/tickets/:id/no-show` | `PATCH` | Restricted | `STAFF`, `ADMIN` | Transition ticket to `NO_SHOW` |

---

## Run locally

Install Node.js 24 LTS and PostgreSQL 14 or later. Start PostgreSQL before running database setup.

### 1. Install dependencies and configure the environment

From PowerShell:

```powershell
git clone https://github.com/Veditha08/Q-flow.git
Set-Location Q-flow
npm ci
npm --prefix client ci
Copy-Item .env.example .env
Copy-Item client/.env.example client/.env.local
```

On macOS or Linux, use `cd` and `cp` for the corresponding commands. Set your PostgreSQL connection details and choose an initial admin email and password in `.env`. Replace the JWT placeholder with a randomly generated secret. Run this locally and paste its output into `.env`:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

The default frontend API URL is `http://localhost:3000/api/v1`. Keep secrets in the backend environment. Vite embeds `VITE_*` values into the browser bundle.

### 2. Create an empty database and initialize it

Run this with PostgreSQL's command-line tools, or create `qflow_db` in pgAdmin:

```powershell
createdb -h localhost -p 5432 -U postgres qflow_db
npm run db:init
```

Use the host, port, user, and database name from your configuration. If `DATABASE_URL` is set, the application uses it in place of the individual database settings. Initialization creates the current schema and seeds an admin using `DEFAULT_ADMIN_EMAIL` and `DEFAULT_ADMIN_PASSWORD`. An existing admin is preserved on reruns.

### 3. Start the API and web app

Run these in separate terminals from the repository root:

```powershell
npm start
```

```powershell
npm --prefix client run dev -- --port 5173 --strictPort
```

Open [the web app](http://localhost:5173). The frontend origin must match `CLIENT_URL` in the backend environment. For a production bundle, run `npm --prefix client run build`. Configure your frontend host to serve `index.html` for client-side routes such as `/ticket/:id`.

### 4. Create your first queue and try both workflows

A new database starts with zero queues. Use the seeded admin to create one through the API:

```powershell
$api = 'http://localhost:3000/api/v1'
$credential = Get-Credential -Message 'Enter the Q-flow admin email and password'
$login = Invoke-RestMethod -Uri "$api/auth/login" -Method Post -ContentType 'application/json' -Body (@{
    email = $credential.UserName
    password = $credential.GetNetworkCredential().Password
} | ConvertTo-Json)
Invoke-RestMethod -Uri "$api/queues" -Method Post -ContentType 'application/json' -Headers @{
    Authorization = "Bearer $($login.token)"
} -Body (@{ name = 'Student Services'; prefix = 'SS'; description = 'Campus service counter' } | ConvertTo-Json)
```

Join the queue from the customer page and leave its ticket status open. In another tab, sign in at [Staff sign in](http://localhost:5173/login), select the queue, and call, serve, and complete the ticket. The customer page picks up those changes on its next poll. Join again and cancel while the second ticket is still waiting to try the customer cancellation flow.

### Upgrade an existing database

Fresh databases already contain the unique ticket sequence constraint and cancellation hash column. On an older installation, apply any missing migrations in order to the database used by the API. Substitute your database connection settings in the commands below:

```powershell
psql -h localhost -p 5432 -U postgres -d qflow_db -v ON_ERROR_STOP=1 -f database/migrations/001_add_unique_ticket_sequence.sql
psql -h localhost -p 5432 -U postgres -d qflow_db -v ON_ERROR_STOP=1 -f database/migrations/002_add_cancellation_token_hash.sql
psql -h localhost -p 5432 -U postgres -d qflow_db -v ON_ERROR_STOP=1 -f database/migrations/003_assign_ticket_operator.sql
```

Migration 001 builds an index concurrently, so run it in autocommit mode. Restart the API after upgrading. Tickets issued before the cancellation-token migration retain their status and have no cancellation capability.

## 🧪 Automated Testing

Run the suites against a separate initialized PostgreSQL database with test admin credentials and the default local `CLIENT_URL`. The suites write test users, queues, and tickets, so use a disposable test database.

- **Run all automated test suites**:
  ```bash
  npm test
  ```
- **Run validation and error handling suite**:
  ```bash
  npm run test:validation
  ```
- **Run concurrency and race-condition suite**:
  ```bash
  npm run test:concurrency
  ```
- **Run security hardening test suite**:
  ```bash
  npm run test:security
  ```

### Test Suite Highlights
- `test-validation.js`: Tests input validators, malformed JSON handling, CORS headers, route parameter validation, and role escalation prevention.
- `test-concurrency.js`: Fires simultaneous ticket issuance requests and concurrent `callNextTicket` operations to verify database row-level locking safeguards against duplicate sequences or double-called tickets.
- `test-security.js`: Verifies admin seeding safety (missing credential aborts, existing admin preservation, no password leaks) and cancellation token security (token generation, SHA-256 storage, 403 authorization rejections, cross-ticket cancellation rejection, non-WAITING cancellation rejection, and token concealment on status lookups).

---

## Deployment boundaries

Q-flow is a single-organization portfolio project verified locally. Queue creation and user provisioning use the API. Each staff account can hold one active ticket across queues. Refreshing the dashboard restores it from PostgreSQL. Existing active tickets issued before migration 003 have no recorded operator and can be finished through the staff API. Public status lookups omit customer names.

The API limits login to 20 requests per 15 minutes and ticket creation to 60 requests per minute per client IP. Counters are held in memory on a single API instance. A multi-instance deployment needs a shared limiter store and a proxy configuration matching the hosting topology.

The cancellation token authorizes cancellation of one waiting ticket. Clearing browser storage or switching devices removes that browser's access to the token. Same-origin JavaScript can read browser storage, so cross-site scripting could expose stored tokens.
