# Q-flow - Queue & Ticket Management System

Q-flow is a full-stack queue and ticket management engine designed for service counters, clinics, and customer service desks.

The system consists of:
- **Backend API**: Node.js, Express 5, and PostgreSQL with transaction-safe concurrency controls and JWT role-based access control.
- **Frontend SPA**: React 18, Vite 6, and React Router 6, featuring live polling, public customer ticket issuance and tracking, and protected staff counter operations.

---

## 🏛️ System Architecture & Workflow

```
                        ┌────────────────────────────────────────┐
                        │          Frontend (React SPA)          │
                        │  - Customer Portal (Landing & Status)  │
                        │  - Staff Operator Dashboard            │
                        └───────────────────┬────────────────────┘
                                            │ HTTP / REST (CORS)
                                            ▼
                        ┌────────────────────────────────────────┐
                        │         Backend API (Express 5)        │
                        │  - Auth & RBAC (JWT Bearer)            │
                        │  - Input Validation & Error Handling   │
                        │  - Row Locking (SELECT ... FOR UPDATE) │
                        │  - Cryptographic Cancellation Tokens   │
                        └───────────────────┬────────────────────┘
                                            │ pg Connection Pool
                                            ▼
                        ┌────────────────────────────────────────┐
                        │         PostgreSQL Database            │
                        │  - queues (service definitions)        │
                        │  - tickets (unique queue sequence)     │
                        │  - users (ADMIN, STAFF)                │
                        └────────────────────────────────────────┘
```

### Roles & Access Levels
1. **Public / Customer**: Unauthenticated visitors can discover active queues, issue tickets, check live position/people ahead, and cancel their own tickets using a cryptographically random cancellation token.
2. **STAFF**: Authenticated operators who call next waiting tickets, start serving, complete tickets, or mark absent customers as no-shows.
3. **ADMIN**: Administrative personnel with full queue management rights and staff user provisioning.

---

## 🎟️ Customer Flow & Cancellation Tokens

1. **Queue Discovery**: The customer views available service counters on the landing page (`/`).
2. **Ticket Issuance (`POST /api/v1/tickets`)**:
   - The backend locks the queue record (`SELECT ... FOR UPDATE`) to guarantee unique consecutive sequence numbering even under high concurrency.
   - Generates a 32-byte cryptographically secure random token (`crypto.randomBytes(32)`).
   - Computes the SHA-256 hash of the token and stores **only the hash** in `tickets.cancellation_token_hash`.
   - Returns the raw `cancellation_token` in the creation response only.
3. **Tracking (`GET /api/v1/tickets/:id`)**:
   - Customer status page displays current ticket state and people ahead in line.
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
| `/api/v1/auth/register` | `POST` | Public | Anyone | Self-register as `STAFF` |
| `/api/v1/auth/login` | `POST` | Public | Anyone | Login with email and password |
| `/api/v1/auth/me` | `GET` | Authenticated | `ADMIN`, `STAFF` | Retrieve current user profile |
| `/api/v1/auth/users` | `POST` | Restricted | `ADMIN` only | Provision Staff or Admin users |
| `/api/v1/queues` | `GET` | Public | Anyone | List queues with waiting counts |
| `/api/v1/queues/:id` | `GET` | Public | Anyone | Get single queue details |
| `/api/v1/queues` | `POST` | Restricted | `ADMIN` only | Create new service queue |
| `/api/v1/tickets` | `POST` | Public | Anyone | Join queue (returns cancellation token) |
| `/api/v1/tickets/:id` | `GET` | Public | Anyone | Check ticket status & people ahead |
| `/api/v1/tickets/:id/cancel` | `PATCH` | Public (Token-Gated) | Ticket Holder | Cancel waiting ticket using cancellation token |
| `/api/v1/tickets/next` | `POST` | Restricted | `STAFF`, `ADMIN` | Atomically call next waiting ticket |
| `/api/v1/tickets/:id/start-serving` | `PATCH` | Restricted | `STAFF`, `ADMIN` | Transition ticket to `SERVING` |
| `/api/v1/tickets/:id/complete` | `PATCH` | Restricted | `STAFF`, `ADMIN` | Transition ticket to `COMPLETED` |
| `/api/v1/tickets/:id/no-show` | `PATCH` | Restricted | `STAFF`, `ADMIN` | Transition ticket to `NO_SHOW` |

---

## 🛠️ Setup & Local Development

### Prerequisites
- Node.js (v18+)
- PostgreSQL (v14+) running locally or accessible via network

### 1. Environment Configuration

#### Backend Configuration
Copy `.env.example` to `.env` in the root directory:
```bash
cp .env.example .env
```
Configure your database connection and initial admin credentials in `.env`:
```env
PORT=3000
NODE_ENV=development

DB_HOST=localhost
DB_PORT=5432
DB_NAME=qflow_db
DB_USER=postgres
DB_PASSWORD=your_postgres_password_here

JWT_SECRET=replace_with_a_long_random_jwt_secret
JWT_EXPIRES_IN=1d
CLIENT_URL=http://localhost:5173

DEFAULT_ADMIN_EMAIL=admin@example.com
DEFAULT_ADMIN_PASSWORD=your_secure_admin_password_here
```

#### Frontend Configuration
Copy `client/.env.example` to `client/.env.local`:
```bash
cp client/.env.example client/.env.local
```
```env
VITE_API_BASE_URL=http://localhost:3000/api/v1
```

### 2. Database Initialization & Admin Seeding

When setting up a new database:
```bash
npm run db:init
```
**Admin Seeding Security Rules**:
- If an admin user already exists in the database, seeding is safely skipped and existing admin credentials are never modified or overwritten.
- If no admin user exists, `db:init` requires both `DEFAULT_ADMIN_EMAIL` and `DEFAULT_ADMIN_PASSWORD` in your environment. If either is omitted, it aborts without inserting any records.
- Passwords and password hashes are never logged to stdout or files.

### 3. Database Migrations
Migrations are stored in `database/migrations/`:
- `001_add_unique_ticket_sequence.sql`: Adds unique constraint on `(queue_id, sequence_number)`.
- `002_add_cancellation_token_hash.sql`: Adds nullable column `cancellation_token_hash VARCHAR(64)` to `tickets`.

Apply migrations using `psql`:
```bash
psql -U <db_user> -d <db_name> -f database/migrations/002_add_cancellation_token_hash.sql
```

### 4. Running the Application

- **Backend (Port 3000)**:
  ```bash
  npm run dev      # Development with node --watch
  npm start        # Production start
  ```
- **Frontend (Port 5173)**:
  ```bash
  npm --prefix client run dev
  ```
- **Frontend Production Build**:
  ```bash
  npm --prefix client run build
  ```

---

## 🧪 Automated Testing

Automated test suites run natively with zero external test framework dependencies:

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
- `test-validation.js`: Tests input validators, malformed JSON handling, CORS headers, route parameter validation, and role escalation prevention (40 assertions).
- `test-concurrency.js`: Fires simultaneous ticket issuance requests and concurrent `callNextTicket` operations to verify database row-level locking safeguards against duplicate sequences or double-called tickets.
- `test-security.js`: Verifies admin seeding safety (missing credential aborts, existing admin preservation, no password leaks) and cancellation token security (token generation, SHA-256 storage, 403 authorization rejections, cross-ticket cancellation rejection, non-WAITING cancellation rejection, and token concealment on status lookups) (29 assertions).

---

## ⚠️ Current Limitations & Architecture Notes

1. **Customer Ownership**: Customers interact statelessly without accounts. Ticket cancellation authority relies on browser-side possession of the cryptographic cancellation token issued at creation. If a customer clears their browser data or switches devices, they can still track their ticket status publicly but cannot cancel it without the token.
2. **Pending Migration Application**: The additive migration `database/migrations/002_add_cancellation_token_hash.sql` must be applied to the active database before SHA-256 cancellation token storage is active in production. The application automatically detects column presence to maintain full backward compatibility.
3. **Single Tenant / Local Deployment**: Currently configured for single-organization operation; multi-branch tenancy and external notification providers (SMS/Email) are not yet integrated.
