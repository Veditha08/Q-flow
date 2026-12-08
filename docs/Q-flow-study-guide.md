# Q-flow from first click to database commit

**Start here.** Imagine a university with a student services desk and an IT help desk. A student wants a place in line and a way to see when to return. Two staff members may serve the same line. If both click “Call next” together, each must get a different student. Q-flow models that problem with a React app, an Express API and a PostgreSQL database.

Read sections 1–4 for the happy path. Work through sections 5–8 with the source open. Then run section 9 and answer section 12 out loud. The examples use fictional ticket numbers. The links point to the implementation.

## 1. The three people using the system

| Person | What they do | What the system needs to know |
|---|---|---|
| Customer | Choose a queue, enter a name, join, track or cancel a waiting ticket | Joining and tracking are public. Cancellation requires a secret issued for that particular ticket. |
| Staff member | Sign in, select a queue, call the next customer, start and complete service or mark a no-show | A signed bearer token identifies the operator. PostgreSQL records their active assignment. |
| Administrator | Initialize the first admin, provision other accounts and create queues via the API. An admin can also operate a counter. | The API checks the ADMIN role for provisioning and queue creation. There is no dedicated admin dashboard. |

**What counts as a queue?** Student Services is one queue. Two operators can serve it. A queue is a service line, while an operator is a signed-in person. The current model gives each operator one active ticket across all queues. A physical counter or a daily shift has no separate database record.

## 2. Follow one browser request

1. The browser loads the React application. React Router maps the URL to a component. At the homepage, the customer page fetches the queues.
2. The student selects Student Services, types a name and submits the modal. React calls the API wrapper with the queue ID and name.
3. The wrapper sends JSON over HTTP. Express checks the browser origin, parses the JSON, matches a route, applies the route’s limiter and validators, then calls the controller.
4. The ticket controller borrows a PostgreSQL connection, runs the issuance transaction in section 5 and sends a JSON response. PostgreSQL owns the durable record. React state holds the current screen.
5. React saves the cancellation secret under the new ticket ID, remembers the latest ticket ID in the tab and navigates to the tracking page. That page fetches its own public view. Refreshing the URL therefore works.

**Where to look in the editor**

| Layer | Entry point | Question it answers |
|---|---|---|
| Server startup | [src/server.js](../src/server.js), [src/app.js](../src/app.js) | Which port listens? Which middleware runs before the routes? Keeping the Express app separate also lets the tests start it on their own port. |
| Routing | [auth](../src/routes/auth.routes.js), [queues](../src/routes/queue.routes.js), [tickets](../src/routes/ticket.routes.js) | Which method and path select this action? Who may call it? |
| Validation and errors | [validators](../src/validators), [middleware](../src/middlewares) | Is the input well formed? How are invalid fields, missing credentials and unexpected failures reported? |
| Application logic | [auth controller](../src/controllers/auth.controller.js), [queue controller](../src/controllers/queue.controller.js), [ticket controller](../src/controllers/ticket.controller.js) | Which database reads and writes implement this operation? |
| Persistence | [connection pool](../database/db.js), [schema](../database/schema.sql), [initialization](../database/init-db.js) | Which connection is used, what persists, and which rules does PostgreSQL enforce? |
| Browser | [routes](../client/src/App.jsx), [API wrapper](../client/src/api/api.js), [pages](../client/src/pages), [components](../client/src/components) | Which screen appears, what triggers the request, and how does its response reach the user? |

A **route** maps an HTTP request to a handler. **Middleware** can reject the request or pass it to the next handler. A **controller** coordinates the operation. A **connection pool** reuses database connections across requests. All statements inside one transaction must use the same borrowed connection.

## 3. Read the database like a story

| Table | Important fields | Why they exist |
|---|---|---|
| queues | id, name, prefix, description, is_active, created_at | Defines each service line. The prefix makes a ticket readable. The active flag lets the backend reject joins or calls for an inactive queue. |
| tickets | id, queue_id, customer_name, ticket_number, sequence_number, status, operator_id, cancellation_token_hash, created_at, updated_at | Connects a customer visit to its queue, lifecycle, cancellation capability and operator. |
| users | id, name, email, password, role, timestamps | Stores staff and admins. Email is unique. The password column contains a bcrypt hash. Customers do not have user records. |

Suppose ticket row **457** has queue ID **80**, sequence **13** and label **SS-13**. The browser tracks row 457. Staff call out SS-13. The sequence orders customers within queue 80. A different queue can also have sequence 13. Numbering continues across days.

A foreign key ties each ticket to an existing queue. The database has a unique constraint on **(queue_id, sequence_number)**. A partial unique index on **operator_id** covers assigned tickets whose status is CALLED or SERVING. Once a ticket is completed or marked no-show it falls outside that index and the operator can claim another. The queue/status index helps PostgreSQL find tickets for a queue in a particular state. The schema also indexes creation time. Actual query performance depends on data and the PostgreSQL query plan.

## 4. The ticket lifecycle

| Starting state | Action | New state | Who can do it |
|---|---|---|---|
| No ticket | Join an active queue | WAITING | Customer |
| WAITING | Cancel with the matching secret | CANCELLED | Ticket holder |
| WAITING | Call next | CALLED | Staff or admin |
| CALLED | Start serving | SERVING | Assigned operator for newly claimed tickets |
| CALLED | Mark absent | NO_SHOW | Assigned operator for newly claimed tickets |
| SERVING | Complete service | COMPLETED | Assigned operator for newly claimed tickets |

CALLED means the operator has summoned the student. SERVING means service has started. Keeping them distinct makes a no-show meaningful. A completed appointment and an absent customer both leave the active workflow, but represent different outcomes.

**Position and people ahead are different numbers.** If two earlier tickets are waiting when yours is issued, your initial position is 3. The status view reports 2 people ahead. When the first person is called, their status leaves WAITING and the count falls to 1. This describes the waiting line. It does not estimate minutes or count people already at a counter.

## 5. How a join stays correct under concurrency

Open the ticket controller and find **createTicket**. Follow the transaction in this order.

1. Validate the queue ID and customer name. Borrow a client from the pool and begin a transaction.
2. Read the queue row with `FOR UPDATE`. Check that it exists and is active. Every issuance for this queue must obtain this lock. Different queues have different rows.
3. Read the maximum sequence in this queue, default to zero when the queue is empty, then add one. Build the displayed label from the prefix and sequence.
4. Generate a random cancellation secret. With the current schema, store its SHA-256 hash alongside the new WAITING ticket. The response to the creating customer contains the raw secret.
5. Count the waiting tickets up to and including the new ticket using that same client. Commit, return HTTP 201, and release the client. A failure during the transaction triggers rollback.

**Dry run with two students.** Existing maximum is 12. A locks the queue. B reaches the lock and waits. A reads 12, inserts 13 and commits. B obtains the lock, reads the new maximum of 13, inserts 14 and commits. Without the lock, both could read 12. The unique constraint would reject one insert, leaving one customer with a failed join. The lock gives normal callers orderly success. The constraint protects the stored data even if another writer makes a mistake.

**Why lock a queue row?** The next ticket does not exist yet. Even an empty queue has a queue row that all issuers can lock. A JavaScript variable would belong to one Node process and disappear on restart.

**Why calculate position before commit?** An earlier implementation committed the ticket and then borrowed a second connection to calculate position. If that lookup failed, the customer could receive an error after their ticket had been stored. Now a failed lookup rolls back the insert as well. A lost network response *after* a successful commit is still possible. The API currently has no idempotency key for a client to retry that join safely.

## 6. How two counters share a line

Open **callNextTicket**, **getActiveTicket**, and the three staff transition handlers in the ticket controller.

1. After authentication, the API gets the operator ID from the verified JWT. It checks the queue and locks the operator’s user row inside the transaction. This serializes two call requests from the same operator, even across tabs or queues.
2. It checks for a ticket already assigned to that operator in CALLED or SERVING. If there is one, it returns a conflict. The partial unique index is the final database safeguard.
3. It searches that queue’s WAITING tickets in ascending sequence order and locks the first eligible row with `FOR UPDATE`. It assigns the operator, changes the status to CALLED and commits. Another operator cannot successfully claim the same waiting ticket. An empty queue yields 404. The implementation uses ordinary row locking and can wait for a competing transaction.
4. To start service, the update checks both the expected status and operator in its SQL condition. The same pattern guards completion and no-show. A stale browser cannot overwrite a transition simply because its earlier read saw the old state.
5. Refreshing the staff dashboard calls the authenticated active-ticket endpoint. The server returns that operator’s current assignment, allowing the page to restore the queue and action buttons. Completing or marking no-show frees the operator.

**Three locks worth remembering.** The queue row coordinates allocation of a new sequence. The operator row coordinates claims made by one person. The existing ticket row coordinates competing claims or cancellation of that ticket. They protect different decisions.

**Example race.** A customer cancels just as staff call next. Both operations need the ticket row. If cancellation commits first, the ticket is no longer eligible for a claim. If the staff claim commits first, cancellation sees CALLED and fails the WAITING check. Both actions cannot win.

## 7. Accounts, privacy and errors

**Passwords and login.** The initial admin is seeded from explicit local environment values. Subsequent runs preserve an existing admin. Provisioning routes require an authenticated ADMIN. Login finds the normalized email, compares the submitted password against its bcrypt hash, and signs a JWT containing user information and role. Protected requests carry that JWT in the Authorization header. Authentication verifies the signature and expiry. Authorization checks whether the role may perform the operation. Ticket ownership adds a third question: may this particular operator change this particular ticket?

**Customer cancellation.** The server generates 32 random bytes and encodes them as hex. Knowing the public ticket ID lets somebody look up its status. Cancellation additionally requires the secret. The server hashes the supplied secret, compares it with the stored hash using a timing-safe comparison, and checks the ticket is still waiting while holding its row lock. Public tracking excludes both customer name and cancellation credentials. The browser keeps cancellation tokens by ticket ID in session and local storage and clears the token after successful cancellation. Same-origin scripts can access that storage. A shared browser profile matters.

**Why two hash mechanisms?** People choose passwords, often predictably. Bcrypt salts the password hash and makes guessing expensive. A cancellation secret already has high randomness. SHA-256 provides a compact verifier for that secret. The JWT has a separate purpose: it carries signed claims about a logged-in operator. Signing provides integrity. Its payload is readable.

**What a request encounters.** The API compares browser origins with the configured frontend origin. CORS controls browser access and the server separately checks authorization. Login is limited to 20 requests per IP per 15 minutes and ticket creation to 60 per IP per minute. The limiter is per API process. Validators enforce field rules before SQL. Queries pass values as parameters such as `$1`. The error handler returns a generic message for unexpected server failures and keeps diagnostic detail in server logs.

| HTTP result | A Q-flow example |
|---|---|
| 200 / 201 | Successful lookup or transition / new ticket or account |
| 400 | Invalid input or an invalid ticket state such as cancelling a called ticket |
| 401 | Missing or expired staff JWT, or unsuccessful login |
| 403 | Staff attempting admin provisioning, or a missing or incorrect cancellation secret |
| 404 | Unknown queue or ticket, unmatched route, or no waiting ticket to call |
| 409 | Existing account email in the controller’s duplicate check, or an operator already has an active assignment |
| 429 | Login or ticket issuance rate limit reached. The response includes a retry interval. |
| 500 | Unexpected internal failure. The client receives a generic error. |

## 8. API and React screens

Paths below are relative to `/api/v1`. GET reads data, POST creates a resource or performs a claim, and PATCH applies a lifecycle change.

| Method and path | Input and result | Access |
|---|---|---|
| POST /auth/login | Email and password → signed token and user | Public, limited |
| GET /auth/me | Bearer token → current profile | Signed in |
| POST /auth/register | Name, email, password → staff account and token | Admin |
| POST /auth/users | Name, email, password, optional role → created account | Admin |
| GET /queues | Queues with waiting counts | Public |
| GET /queues/:id | One queue with waiting count | Public |
| POST /queues | Name, prefix, optional description → new active queue | Admin |
| POST /tickets | Queue ID and customer name → ticket, initial position and cancellation secret | Public, limited |
| GET /tickets/:id | Public ticket details and people ahead | Public |
| PATCH /tickets/:id/cancel | Cancellation secret in JSON → cancelled ticket | Holder of secret |
| GET /tickets/active | Current operator’s active ticket or null | Staff or admin |
| POST /tickets/next | Queue ID → next claimed ticket | Staff or admin |
| PATCH /tickets/:id/start-serving | Start service on a called ticket | Operator |
| PATCH /tickets/:id/complete | Finish a serving ticket | Operator |
| PATCH /tickets/:id/no-show | Mark a called customer absent | Operator |

The unversioned `GET /health` reports process health. Its handler does not query PostgreSQL. A successful health response alone cannot demonstrate that ticket issuance works.

**React in this project.** A component renders from its current state. An event handler makes a request when someone clicks. An effect fetches data on mount or starts a timer. Cleaning up a timer when a page unmounts prevents the old screen from continuing to poll.

| Browser URL | What happens on the page |
|---|---|
| / | CustomerPage loads queues and refreshes counts every 15 seconds. QueueCard opens JoinQueueModal. Submitting uses the API wrapper. A tab-scoped last-ticket ID supplies the return link. |
| /ticket/:id | TicketStatusPage reads the URL ID, fetches public status, and polls approximately every 5 seconds while active. It stops regular polling in terminal states. Its in-flight guard avoids overlapping polls. |
| /login | LoginPage sends credentials, then AuthContext stores the returned token and user in session storage and updates React state. |
| /staff | The route guard checks client auth state. The dashboard loads queues, restores the operator’s active assignment, and sends authenticated actions. Queue counts refresh every 15 seconds. |

The route guard improves navigation. The server checks every protected API call because client-side state is under the browser user’s control. Polling gives the app simple recovery on refresh at the cost of repeated reads and a short delay before external changes appear. The app uses neither WebSockets nor a message broker.

## 9. Run it and prove you understand it

**Fresh clone on Windows.** Install Node.js and PostgreSQL and start the database service. The commands below assume PostgreSQL’s command-line utilities are on PATH. Run them from PowerShell. If you already have a configured checkout, preserve your existing environment files and database.

```powershell
git clone https://github.com/Veditha08/Q-flow.git
Set-Location Q-flow
npm ci
npm --prefix client ci
Copy-Item .env.example .env
Copy-Item client/.env.example client/.env.local
```

Edit the backend environment locally. Set the PostgreSQL host, port, database, user and password, or provide DATABASE_URL, which takes precedence. Choose a random JWT_SECRET and set DEFAULT_ADMIN_EMAIL and DEFAULT_ADMIN_PASSWORD for the initial admin. CLIENT_URL is the browser origin allowed by the backend. VITE_API_BASE_URL is the address the browser calls, usually http://localhost:3000/api/v1. Vite embeds its public configuration at build time. Keep credentials in the backend environment.

```powershell
createdb -h localhost -p 5432 -U postgres qflow_db
npm run db:init
npm start
```

Open a second terminal in the repository root and run:

```powershell
npm --prefix client run dev -- --port 5173 --strictPort
```

Open http://localhost:5173. A fresh database initially has zero queues. In a third PowerShell terminal, create the first one using the seeded admin:

```powershell
$api = 'http://localhost:3000/api/v1'
$admin = Get-Credential -Message 'Enter your local Q-flow admin email and password'
$login = Invoke-RestMethod "$api/auth/login" -Method Post -ContentType 'application/json' -Body (@{
  email = $admin.UserName
  password = $admin.GetNetworkCredential().Password
} | ConvertTo-Json)
Invoke-RestMethod "$api/queues" -Method Post -ContentType 'application/json' -Headers @{
  Authorization = "Bearer $($login.token)"
} -Body (@{name='Student Services'; prefix='SS'} | ConvertTo-Json)
```

**Existing databases.** The schema file describes a fresh database. Migrations modify older databases deliberately. Apply only the missing migrations to the intended database in numerical order. The [README](../README.md#upgrade-an-existing-database) gives the exact commands. Migration 001 enforces unique per-queue sequences and builds its index concurrently, so use autocommit. Migration 002 adds a nullable cancellation-token hash. Older tickets without a hash have no cancellation secret. Migration 003 adds operator assignment and the partial unique index. Already-active legacy tickets without an owner can still be finished through the staff API. New assignments are attributable to the operator. Restart the API after upgrading because the cancellation-column availability check is cached.

**Five-minute learning demo**

1. Join Student Services as a fictional student. Write down the displayed label and notice the different numeric ID in the URL. Return to the homepage, refresh, and follow “View my last ticket.”
2. Join again as a second fictional student. Predict the number of people ahead. Open both ticket URLs in separate tabs.
3. Sign in as an operator. Call next and predict which ticket leaves WAITING. Check both customer tabs after the next poll. Start service, refresh the dashboard and complete it.
4. Cancel the second waiting ticket from its issuing browser. Explain why sharing just the tracking URL with another browser would allow viewing but would not give that browser the cancellation secret.
5. Inspect the records in your **demo** database with the query below. Match each status to the click that caused it.

```sql
SELECT id, queue_id, ticket_number, sequence_number, status, operator_id
FROM tickets
ORDER BY id DESC
LIMIT 10;
```

**Common setup questions**

| Symptom | First check |
|---|---|
| Queue list loads but is empty | Was a queue created in the same database that the API uses? Initialization creates the admin and tables. |
| Browser reports a connection or origin error | Check the running API port, the frontend API URL and the exact browser origin in CLIENT_URL. |
| Login fails after changing seed credentials | Initialization preserves an existing admin. Changing the seed environment values does not reset that account’s password. |
| Operator sees a conflict on “Call next” | Check their existing assignment. A different tab may already have claimed a ticket. |
| Legacy ticket cannot be cancelled or recovered by an operator | Check when it was issued and which migrations were in place. Upgrades do not invent missing ownership or cancellation secrets. |

## 10. What the tests actually establish

Run tests against an initialized **disposable database** with its own admin credentials. The tests create records. The scripts start their own HTTP servers. The production build command separately checks that Vite can bundle the client.

```powershell
npm test
npm --prefix client run build
```

| Evidence | What it covers | How to explain it |
|---|---|---|
| [Validation suite](../test-validation.js) | HTTP responses, account permissions, invalid input, field sizes, CORS, privacy, error formatting and rate limits | Send real requests and assert both the response code and the relevant body or headers. |
| [Concurrency suite](../test-concurrency.js) | Parallel issuance, distinct operator claims, one active ticket per operator, workflow and queue exhaustion | Run requests concurrently and inspect returned ticket numbers, IDs and database rows. Sequential testing alone cannot exercise the same interleavings. |
| [Security and transaction checks](../test-security.js) | Admin seeding paths, cancellation capabilities, response fields, failure during position lookup | Several checks use controlled database doubles to force specific returns or failures and inspect the SQL used. These are different evidence from live PostgreSQL tests. |
| Local browser walkthrough | Join, revisit, refresh, cancel, staff login, call, start, refresh during service, complete, observe status | Checks the built React client against a real API and an isolated database. The walkthrough script was external to the repository. |

During this completion pass a clean dependency installation succeeded, the frontend production bundle built, **50 validation assertions and 31 security assertions passed**, and the separate concurrency suite passed. The local browser walkthrough also passed. These numbers describe this version and test run. They are neither throughput figures nor evidence of live deployment.

## 11. What changed during development, and why

| Stage | Problem that motivated the work | Result |
|---|---|---|
| Backend foundation | A queue needs durable state and an API shared by customers and staff. | Express routes, PostgreSQL tables, account handling and ticket operations. |
| Transaction-safe issuance | Two requests can read the same maximum sequence. | One transaction per issuance, queue-row locking and a unique per-queue sequence. |
| Validation and error handling | Clients need predictable responses to bad requests. | Route validators and central error processing. Later, name and normalized email length checks were aligned with database column sizes so oversized inputs produce a field-specific 400. |
| Concurrency and API hardening | Multiple counters can claim work simultaneously. | Locked ticket selection, role checks and concurrent request tests. |
| Full-stack customer and operator flows | A functioning API still needs usable entry points and a safe cancellation mechanism. | React views, polling, token-gated cancellation, upgrade scripts and admin initialization. |
| Counter recovery and privacy | A refresh lost the selected ticket. Public registration granted staff access and public tracking exposed customer names. | Database-backed operator assignment, admin-controlled provisioning, public response filtering and route limits. |
| Reliable issuance and return navigation | A position lookup could fail after commit. Customers also needed a way back to their ticket. | Lookup moved inside the transaction. The queue homepage gained a tab-scoped return link. |

**Current boundaries.** This is a locally verified, single-organization project. Hosting, backups, data retention, production monitoring and capacity testing remain deployment work. In-memory rate limits need a shared store across multiple API instances. Proxy settings must match the actual hosting network. Polling creates repeated reads. A very busy individual queue also serializes joins on its queue row. Measure traffic, latency and database query plans before claiming a capacity or redesigning that path. The project has no SMS delivery, wait-time prediction or daily sequence reset.

## 12. Interview practice

**Thirty-second explanation.** “Q-flow is a queue management app for service counters. Customers join from a browser and follow their ticket. Staff sign in to call and serve people. The interesting backend problem is concurrency: two customers can join together and multiple operators can call next. PostgreSQL transactions and row locks coordinate those actions. We verified the behavior using concurrent HTTP requests and a browser walkthrough.”

**Make the explanation your own.** Run the demo, then point to a transaction you traced, a test you ran, and a design choice you can defend. Describe your own contributions and verification accurately.

| Interviewer asks | A short answer you can expand |
|---|---|
| Why PostgreSQL? | Transactions, row locks, foreign keys and unique constraints directly support the invariants in the queue. The choice fits the data model. |
| Is Node single-threaded? How could two calls race? | Requests overlap while awaiting database I/O. Multiple database sessions can read the same value before either writes. |
| Why use both a lock and a unique constraint? | The lock coordinates cooperating requests so both can succeed sequentially. The constraint rejects duplicates at the storage layer. |
| How is fairness defined? | Call-next chooses the lowest waiting sequence in the selected queue. Customers can finish in a different order when multiple staff serve them. |
| What if the app crashes during issuance? | Before commit, an abandoned transaction rolls back when its connection closes. After commit the ticket persists even if the response is lost. |
| Can someone cancel my ticket if they know its number? | The public ID alone gives tracking access. Cancellation requires the matching per-ticket secret and a waiting ticket. |
| What distinguishes a token number from a token secret? | SS-13 is a human-readable label. The cancellation token authorizes one action. The staff JWT authenticates an account. Each serves a different purpose. |
| How does the page update without a reload? | React periodically fetches current data, updates state and re-renders. A customer status page polls active tickets about every five seconds. |
| How would you demonstrate the counter fix? | Start serving, refresh, and show the same ticket. Then use a second operator and show that each has a distinct active assignment. |
| What would you improve for unreliable networks? | I would consider a client-generated idempotency key for join requests, backed by a database uniqueness rule and a deliberate strategy for replaying the first result securely. |
| What evidence do you have that it scales? | The tests demonstrate correctness under the tested concurrency scenarios. A throughput claim would require measured load tests with a stated deployment and workload. |

**Final self-check.** Close the guide and draw three tables from memory. Trace one customer join and one staff call. Predict the winner of a cancel-versus-call race. Explain what the browser remembers after refresh and what only PostgreSQL can restore. Finally, open the relevant controller and point to the exact statement that makes each answer true.
