const path = require("path");
const crypto = require("crypto");
const db = require(path.resolve("database/db"));
const { seedAdmin } = require(path.resolve("database/init-db"));
const ticketController = require(path.resolve("src/controllers/ticket.controller"));

async function runSecurityTestSuite() {
    console.log("\n========================================================");
    console.log("   Q-FLOW SECURITY HARDENING TEST SUITE");
    console.log("========================================================\n");

    let passedTests = 0;
    let failedTests = 0;

    function assert(condition, message) {
        if (condition) {
            console.log(`  ✓ ${message}`);
            passedTests++;
        } else {
            console.error(`  ✗ FAILED: ${message}`);
            failedTests++;
        }
    }

    try {
        // =====================================================================
        // SECTION 1: Admin Seeding Security Verification
        // =====================================================================
        console.log("--- 1. Admin Seeding Security Checks ---");

        // Test 1.1: Missing credentials prevent creation of new admin
        {
            const savedEmail = process.env.DEFAULT_ADMIN_EMAIL;
            const savedPass = process.env.DEFAULT_ADMIN_PASSWORD;
            delete process.env.DEFAULT_ADMIN_EMAIL;
            delete process.env.DEFAULT_ADMIN_PASSWORD;

            let insertAttempted = false;
            const mockClient = {
                query: async (sql) => {
                    if (sql.includes("SELECT") && sql.includes("role = 'ADMIN'")) {
                        return { rows: [] }; // No admin in database
                    }
                    if (sql.includes("INSERT INTO users")) {
                        insertAttempted = true;
                    }
                    return { rows: [] };
                },
            };

            const result = await seedAdmin(mockClient);
            assert(
                result.seeded === false && result.reason === "missing_credentials",
                "Missing credentials abort seeding with 'missing_credentials' reason"
            );
            assert(!insertAttempted, "No user record is inserted when credentials are missing");

            process.env.DEFAULT_ADMIN_EMAIL = savedEmail;
            process.env.DEFAULT_ADMIN_PASSWORD = savedPass;
        }

        // Test 1.2: Existing admin is never overwritten or modified
        {
            let updateOrInsertAttempted = false;
            const existingAdminEmail = "existing.admin@qflow.com";
            const mockClient = {
                query: async (sql) => {
                    if (sql.includes("SELECT") && sql.includes("role = 'ADMIN'")) {
                        return { rows: [{ id: 42, email: existingAdminEmail }] };
                    }
                    if (sql.includes("INSERT") || sql.includes("UPDATE")) {
                        updateOrInsertAttempted = true;
                    }
                    return { rows: [] };
                },
            };

            const result = await seedAdmin(mockClient);
            assert(
                result.seeded === false && result.reason === "already_exists",
                "Existing admin presence skips seeding without error"
            );
            assert(!updateOrInsertAttempted, "Existing admin is not overwritten or modified");
        }

        // Test 1.3: Passwords and hashes are never printed in logs
        {
            const secretPassword = "SuperSecretPassword2026!";
            const adminEmail = "seed.check@qflow.com";
            process.env.DEFAULT_ADMIN_EMAIL = adminEmail;
            process.env.DEFAULT_ADMIN_PASSWORD = secretPassword;

            const capturedLogs = [];
            const originalLog = console.log;
            const originalError = console.error;
            console.log = (...args) => capturedLogs.push(args.join(" "));
            console.error = (...args) => capturedLogs.push(args.join(" "));

            let insertedPasswordHash = null;
            const mockClient = {
                query: async (sql, params) => {
                    if (sql.includes("SELECT") && sql.includes("role = 'ADMIN'")) {
                        return { rows: [] };
                    }
                    if (sql.includes("INSERT INTO users")) {
                        insertedPasswordHash = params[2];
                        return { rows: [{ id: 100, email: adminEmail }] };
                    }
                    return { rows: [] };
                },
            };

            await seedAdmin(mockClient);

            console.log = originalLog;
            console.error = originalError;

            const loggedText = capturedLogs.join("\n");
            const leakedPlaintext = loggedText.includes(secretPassword);
            const leakedHash = insertedPasswordHash && loggedText.includes(insertedPasswordHash);

            assert(!leakedPlaintext, "Plaintext password is never printed in console output or logs");
            assert(!leakedHash, "Password hash is never printed in console output or logs");
            assert(loggedText.includes(adminEmail), "Admin email is safely confirmed in logs");
        }

        // =====================================================================
        // SECTION 2: Ticket Cancellation Security Verification
        // =====================================================================
        console.log("\n--- 2. Ticket Cancellation Security Checks ---");

        // Helper mock response
        function createMockRes() {
            const res = {
                statusCode: null,
                body: null,
                status(code) {
                    this.statusCode = code;
                    return this;
                },
                json(payload) {
                    this.body = payload;
                    return this;
                },
            };
            return res;
        }

        const originalPool = db.pool;
        const originalQuery = db.query;

        // Test 2.1: Ticket creation returns a cancellation token & DB stores only its SHA-256 hash
        let testTicketId = 999;
        let createdRawToken = null;
        let storedTokenHash = null;
        {
            const fakeQueue = { id: 1, name: "Consultation Queue", prefix: "CON", is_active: true };
            let capturedInsertParams = null;
            let failPositionLookup = false;
            const statements = [];

            db.pool = {
                connect: async () => ({
                    query: async (sql, params) => {
                        statements.push(sql.trim());
                        if (sql.includes("AS position")) {
                            if (failPositionLookup) throw new Error("Position unavailable");
                            return { rows: [{ position: 1 }] };
                        }
                        if (sql.includes("BEGIN") || sql.includes("COMMIT")) return { rows: [] };
                        if (sql.includes("FOR UPDATE")) return { rows: [fakeQueue] };
                        if (sql.includes("MAX(sequence_number)")) return { rows: [{ next_seq: 1 }] };
                        if (sql.includes("information_schema.columns")) return { rows: [{ column_name: "cancellation_token_hash" }] };
                        if (sql.includes("INSERT INTO tickets")) {
                            capturedInsertParams = params;
                            return {
                                rows: [{
                                    id: testTicketId,
                                    queue_id: 1,
                                    customer_name: "Test Customer",
                                    ticket_number: "CON-1",
                                    sequence_number: 1,
                                    status: "WAITING",
                                    created_at: new Date().toISOString(),
                                    updated_at: new Date().toISOString(),
                                }],
                            };
                        }
                        return { rows: [] };
                    },
                    release: () => {},
                }),
            };
            db.query = async () => { throw new Error("Issuance requested a second database connection"); };

            const req = { body: { queue_id: 1, customer_name: "Test Customer" } };
            const res = createMockRes();
            await ticketController.createTicket(req, res, (err) => { if (err) throw err; });

            assert(res.statusCode === 201, "Ticket issuance returns HTTP 201");
            assert(
                typeof res.body?.data?.cancellation_token === "string" && res.body.data.cancellation_token.length === 64,
                "Ticket creation response contains 64-character hex cancellation token"
            );
            assert(
                res.body?.data?.cancellation_token_hash === undefined,
                "cancellation_token_hash is NOT exposed in ticket creation response"
            );

            createdRawToken = res.body.data.cancellation_token;
            // capturedInsertParams: [queueId, cleanCustomerName, ticketNumber, sequenceNumber, tokenHash]
            storedTokenHash = capturedInsertParams ? capturedInsertParams[4] : null;
            const expectedHash = crypto.createHash("sha256").update(createdRawToken).digest("hex");

            assert(
                storedTokenHash === expectedHash,
                "Database INSERT stores exactly the SHA-256 hash of the issued token"
            );
            assert(
                !capturedInsertParams.includes(createdRawToken),
                "Database never receives or stores the raw cancellation token"
            );

            assert(res.body.data.position_in_queue === 1 && statements.at(-1) === "COMMIT",
                "Ticket and initial position are ready before the transaction commits");

            failPositionLookup = true;
            statements.length = 0;
            let failure;
            const failedResponse = createMockRes();
            await ticketController.createTicket(req, failedResponse, err => { failure = err; });
            assert(failure?.message === "Position unavailable" && failedResponse.body === null &&
                statements.at(-1) === "ROLLBACK" && !statements.includes("COMMIT"),
                "A failed position lookup rolls back issuance and sends no success response");
        }

        // Test 2.2: Cancellation without a token fails with HTTP 403
        {
            db.pool = {
                connect: async () => ({
                    query: async (sql) => {
                        if (sql.includes("BEGIN") || sql.includes("ROLLBACK")) return { rows: [] };
                        if (sql.includes("FOR UPDATE OF t")) {
                            return {
                                rows: [{
                                    id: testTicketId,
                                    queue_id: 1,
                                    status: "WAITING",
                                    cancellation_token_hash: storedTokenHash,
                                    queue_name: "Test Queue",
                                }],
                            };
                        }
                        return { rows: [] };
                    },
                    release: () => {},
                }),
            };

            const req = { params: { id: String(testTicketId) }, body: {}, headers: {} };
            const res = createMockRes();
            await ticketController.cancelTicket(req, res, (err) => { if (err) throw err; });

            assert(res.statusCode === 403, "Cancellation without token returns HTTP 403 Forbidden");
            assert(
                res.body.error === "Invalid or missing cancellation token.",
                "Error message returns generic authorization error without leaking details"
            );
        }

        // Test 2.3: Cancellation with an invalid token fails with HTTP 403
        {
            db.pool = {
                connect: async () => ({
                    query: async (sql) => {
                        if (sql.includes("BEGIN") || sql.includes("ROLLBACK")) return { rows: [] };
                        if (sql.includes("FOR UPDATE OF t")) {
                            return {
                                rows: [{
                                    id: testTicketId,
                                    queue_id: 1,
                                    status: "WAITING",
                                    cancellation_token_hash: storedTokenHash,
                                    queue_name: "Test Queue",
                                }],
                            };
                        }
                        return { rows: [] };
                    },
                    release: () => {},
                }),
            };

            const req = {
                params: { id: String(testTicketId) },
                body: { cancellation_token: "wrong_token_value_1234567890abcdef1234567890abcdef1234567890abcdef" },
                headers: {},
            };
            const res = createMockRes();
            await ticketController.cancelTicket(req, res, (err) => { if (err) throw err; });

            assert(res.statusCode === 403, "Cancellation with invalid token returns HTTP 403 Forbidden");
            assert(
                res.body.error === "Invalid or missing cancellation token.",
                "Invalid token returns uniform error message"
            );
        }

        // Test 2.4: Cancellation with the correct token succeeds for a WAITING ticket
        {
            let statusUpdatedTo = null;
            db.pool = {
                connect: async () => ({
                    query: async (sql) => {
                        if (sql.includes("BEGIN") || sql.includes("COMMIT")) return { rows: [] };
                        if (sql.includes("FOR UPDATE OF t")) {
                            return {
                                rows: [{
                                    id: testTicketId,
                                    queue_id: 1,
                                    status: "WAITING",
                                    ticket_number: "CON-1",
                                    cancellation_token_hash: storedTokenHash,
                                    queue_name: "Test Queue",
                                }],
                            };
                        }
                        if (sql.includes("UPDATE tickets")) {
                            statusUpdatedTo = "CANCELLED";
                            return {
                                rows: [{
                                    id: testTicketId,
                                    queue_id: 1,
                                    status: "CANCELLED",
                                    ticket_number: "CON-1",
                                }],
                            };
                        }
                        return { rows: [] };
                    },
                    release: () => {},
                }),
            };

            const req = {
                params: { id: String(testTicketId) },
                body: { cancellation_token: createdRawToken },
                headers: {},
            };
            const res = createMockRes();
            await ticketController.cancelTicket(req, res, (err) => { if (err) throw err; });

            assert(res.statusCode === 200, "Cancellation with valid token returns HTTP 200");
            assert(res.body.data.status === "CANCELLED", "Ticket status successfully transitioned to CANCELLED");
            assert(statusUpdatedTo === "CANCELLED", "Database update query set status to CANCELLED");
        }

        // Test 2.5: A token cannot cancel another ticket
        {
            const otherTicketId = 1001;
            const otherRawToken = crypto.randomBytes(32).toString("hex");
            const otherStoredHash = crypto.createHash("sha256").update(otherRawToken).digest("hex");

            db.pool = {
                connect: async () => ({
                    query: async (sql) => {
                        if (sql.includes("BEGIN") || sql.includes("ROLLBACK")) return { rows: [] };
                        if (sql.includes("FOR UPDATE OF t")) {
                            return {
                                rows: [{
                                    id: otherTicketId,
                                    queue_id: 1,
                                    status: "WAITING",
                                    ticket_number: "CON-2",
                                    cancellation_token_hash: otherStoredHash, // Different hash!
                                    queue_name: "Test Queue",
                                }],
                            };
                        }
                        return { rows: [] };
                    },
                    release: () => {},
                }),
            };

            // Attempt to cancel Ticket B using Ticket A's token
            const req = {
                params: { id: String(otherTicketId) },
                body: { cancellation_token: createdRawToken },
                headers: {},
            };
            const res = createMockRes();
            await ticketController.cancelTicket(req, res, (err) => { if (err) throw err; });

            assert(
                res.statusCode === 403,
                "Using Ticket A's cancellation token on Ticket B fails with HTTP 403 Forbidden"
            );
        }

        // Test 2.6: An ineligible ticket (CALLED, SERVING, COMPLETED) cannot be cancelled
        for (const ineligibleStatus of ["CALLED", "SERVING", "COMPLETED", "CANCELLED", "NO_SHOW"]) {
            db.pool = {
                connect: async () => ({
                    query: async (sql) => {
                        if (sql.includes("BEGIN") || sql.includes("ROLLBACK")) return { rows: [] };
                        if (sql.includes("FOR UPDATE OF t")) {
                            return {
                                rows: [{
                                    id: testTicketId,
                                    queue_id: 1,
                                    status: ineligibleStatus,
                                    cancellation_token_hash: storedTokenHash,
                                    queue_name: "Test Queue",
                                }],
                            };
                        }
                        return { rows: [] };
                    },
                    release: () => {},
                }),
            };

            const req = {
                params: { id: String(testTicketId) },
                body: { cancellation_token: createdRawToken },
                headers: {},
            };
            const res = createMockRes();
            await ticketController.cancelTicket(req, res, (err) => { if (err) throw err; });

            assert(
                res.statusCode === 400 && res.body.error.includes("Ticket must be in 'WAITING' status"),
                `Ineligible ticket with status '${ineligibleStatus}' cannot be cancelled (HTTP 400)`
            );
        }

        // Test 2.7: Ordinary ticket lookup does not expose cancellation tokens or hashes
        {
            let queriedColumns = null;
            db.query = async (sql) => {
                queriedColumns = sql;
                return {
                    rows: [{
                        id: testTicketId,
                        queue_id: 1,
                        customer_name: "Test Customer",
                        ticket_number: "CON-1",
                        sequence_number: 1,
                        status: "WAITING",
                        created_at: new Date().toISOString(),
                        updated_at: new Date().toISOString(),
                        queue_name: "Consultation Queue",
                        queue_prefix: "CON",
                    }],
                };
            };

            const req = { params: { id: String(testTicketId) } };
            const res = createMockRes();
            await ticketController.getTicketById(req, res, (err) => { if (err) throw err; });

            assert(res.statusCode === 200, "GET /tickets/:id returns HTTP 200");
            assert(
                res.body.data.cancellation_token === undefined,
                "Ordinary ticket lookup response does NOT expose raw cancellation_token"
            );
            assert(
                res.body.data.cancellation_token_hash === undefined,
                "Ordinary ticket lookup response does NOT expose cancellation_token_hash"
            );
            assert(
                !queriedColumns.includes("cancellation_token_hash"),
                "Ordinary ticket lookup SQL query does not select cancellation_token_hash"
            );
        }

        // Restore original DB methods
        db.pool = originalPool;
        db.query = originalQuery;

    } catch (suiteError) {
        console.error("Test suite runtime error:", suiteError);
        failedTests++;
    }

    console.log("\n========================================================");
    console.log(`   SECURITY TEST RESULTS: ${passedTests} Passed, ${failedTests} Failed`);
    if (failedTests === 0) {
        console.log("   🎉 ALL SECURITY HARDENING TESTS PASSED! 🎉");
    } else {
        console.log("   ❌ SOME SECURITY TESTS FAILED.");
        process.exitCode = 1;
    }
    console.log("========================================================\n");
}

if (require.main === module) {
    runSecurityTestSuite();
}

module.exports = { runSecurityTestSuite };
