const crypto = require("crypto");
const db = require("../../database/db");

let tokenHashColumnSupported = null;

/**
 * Checks whether the tickets table has the cancellation_token_hash column.
 * Caches the result to avoid repeated catalog queries.
 * Ensures graceful operation both before and after database migration.
 */
async function isTokenHashColumnSupported(clientOrPool) {
    if (tokenHashColumnSupported !== null) return tokenHashColumnSupported;
    try {
        const check = await clientOrPool.query(
            "SELECT 1 FROM information_schema.columns WHERE table_name = 'tickets' AND column_name = 'cancellation_token_hash' LIMIT 1"
        );
        tokenHashColumnSupported = check.rows.length > 0;
    } catch (_) {
        tokenHashColumnSupported = false;
    }
    return tokenHashColumnSupported;
}

// POST /api/v1/tickets - Join a queue and get a ticket (Public Customer)
// Concurrency-safe: uses SELECT ... FOR UPDATE on the queue row so that two simultaneous
// requests cannot read the same MAX(sequence_number) and produce a duplicate ticket number.
async function createTicket(req, res, next) {
    const { queue_id, customer_name } = req.body;
    const queueId = parseInt(queue_id, 10);
    const cleanCustomerName = customer_name.trim();

    // Acquire a dedicated client from the pool so we can run a full transaction.
    let client;
    try {
        client = await db.pool.connect();
    } catch (poolErr) {
        return next(poolErr);
    }

    try {
        await client.query("BEGIN");

        // 1. Lock the queue row for the duration of this transaction.
        const queueResult = await client.query(
            "SELECT id, name, prefix, is_active FROM queues WHERE id = $1 FOR UPDATE",
            [queueId]
        );

        if (queueResult.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                error: `Queue with ID ${queueId} does not exist.`,
            });
        }

        const queue = queueResult.rows[0];
        if (!queue.is_active) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                error: `Queue '${queue.name}' is currently inactive.`,
            });
        }

        // 2. Calculate the next sequence number while holding the lock.
        const seqResult = await client.query(
            "SELECT COALESCE(MAX(sequence_number), 0) + 1 AS next_seq FROM tickets WHERE queue_id = $1",
            [queueId]
        );
        const sequenceNumber = parseInt(seqResult.rows[0].next_seq, 10);
        const ticketNumber = `${queue.prefix}-${sequenceNumber}`;

        // 3. Generate cryptographically random cancellation token and its SHA-256 hash.
        // The raw token is returned only in this creation response to the customer.
        // The database stores ONLY the SHA-256 hash.
        const rawCancellationToken = crypto.randomBytes(32).toString("hex");
        const tokenHash = crypto.createHash("sha256").update(rawCancellationToken).digest("hex");

        const hasTokenCol = await isTokenHashColumnSupported(client);

        let insertQuery;
        let insertParams;

        if (hasTokenCol) {
            insertQuery = `
                INSERT INTO tickets (queue_id, customer_name, ticket_number, sequence_number, status, cancellation_token_hash)
                VALUES ($1, $2, $3, $4, 'WAITING', $5)
                RETURNING id, queue_id, customer_name, ticket_number, sequence_number, status, created_at, updated_at;
            `;
            insertParams = [queueId, cleanCustomerName, ticketNumber, sequenceNumber, tokenHash];
        } else {
            insertQuery = `
                INSERT INTO tickets (queue_id, customer_name, ticket_number, sequence_number, status)
                VALUES ($1, $2, $3, $4, 'WAITING')
                RETURNING id, queue_id, customer_name, ticket_number, sequence_number, status, created_at, updated_at;
            `;
            insertParams = [queueId, cleanCustomerName, ticketNumber, sequenceNumber];
        }

        const ticketResult = await client.query(insertQuery, insertParams);
        const createdTicket = ticketResult.rows[0];

        // 4. Commit — releases the queue lock.
        await client.query("COMMIT");

        // 5. Calculate position (read-only, can use shared pool helper).
        const posResult = await db.query(
            "SELECT COUNT(*)::int AS position FROM tickets WHERE queue_id = $1 AND status = 'WAITING' AND id <= $2",
            [queueId, createdTicket.id]
        );
        const positionInQueue = posResult.rows[0].position;

        return res.status(201).json({
            success: true,
            message: "Ticket issued successfully.",
            data: {
                ...createdTicket,
                queue_name: queue.name,
                position_in_queue: positionInQueue,
                cancellation_token: rawCancellationToken,
            },
        });
    } catch (error) {
        try {
            await client.query("ROLLBACK");
        } catch (rollbackErr) {
            console.error("Error during createTicket transaction rollback:", rollbackErr);
        }
        next(error);
    } finally {
        client.release();
    }
}

// GET /api/v1/tickets/:id - Get ticket details and people ahead (Public Customer)
// Explicitly excludes cancellation_token_hash to protect sensitive secrets.
async function getTicketById(req, res, next) {
    try {
        const ticketId = parseInt(req.params.id, 10);

        const queryText = `
            SELECT 
                t.id,
                t.queue_id,
                t.ticket_number,
                t.sequence_number,
                t.status,
                t.created_at,
                t.updated_at,
                q.name AS queue_name,
                q.prefix AS queue_prefix
            FROM tickets t
            JOIN queues q ON t.queue_id = q.id
            WHERE t.id = $1;
        `;
        const result = await db.query(queryText, [ticketId]);

        if (result.rows.length === 0) {
            return res.status(404).json({
                success: false,
                error: `Ticket with ID ${ticketId} not found.`,
            });
        }

        const ticket = result.rows[0];
        let peopleAhead = 0;

        if (ticket.status === "WAITING") {
            const aheadResult = await db.query(
                "SELECT COUNT(*)::int AS count FROM tickets WHERE queue_id = $1 AND status = 'WAITING' AND id < $2",
                [ticket.queue_id, ticket.id]
            );
            peopleAhead = aheadResult.rows[0].count;
        }

        return res.status(200).json({
            success: true,
            data: {
                ...ticket,
                people_ahead: peopleAhead,
            },
        });
    } catch (error) {
        next(error);
    }
}

async function getActiveTicket(req, res, next) {
    try {
        const result = await db.query(
            `SELECT id, queue_id, customer_name, ticket_number, status FROM tickets
             WHERE operator_id = $1 AND status IN ('CALLED', 'SERVING')`,
            [req.user.id]
        );
        return res.json({ success: true, data: result.rows[0] || null });
    } catch (error) {
        next(error);
    }
}

// POST /api/v1/tickets/next - Select and call the next WAITING ticket for a queue (Staff/Admin)
async function callNextTicket(req, res, next) {
    const { queue_id } = req.body;
    const queueId = parseInt(queue_id, 10);

    let client;
    try {
        client = await db.pool.connect();
    } catch (poolErr) {
        return next(poolErr);
    }

    try {
        await client.query("BEGIN");

        // 1. Check if queue exists and is active within the transaction
        const queueResult = await client.query(
            "SELECT id, name, prefix, is_active FROM queues WHERE id = $1",
            [queueId]
        );

        if (queueResult.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                error: `Queue with ID ${queueId} does not exist.`,
            });
        }

        const queue = queueResult.rows[0];
        if (!queue.is_active) {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                error: `Queue '${queue.name}' is currently inactive.`,
            });
        }

        // Serialize simultaneous claims by the same signed-in operator.
        await client.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [req.user.id]);
        const active = await client.query(
            "SELECT id FROM tickets WHERE operator_id = $1 AND status IN ('CALLED', 'SERVING')",
            [req.user.id]
        );
        if (active.rowCount) {
            await client.query("ROLLBACK");
            return res.status(409).json({ success: false, error: "Finish your active ticket first." });
        }

        // 2. Concurrency-safe: Lock and select earliest WAITING ticket for this queue
        const selectQuery = `
            SELECT * FROM tickets 
            WHERE queue_id = $1 AND status = 'WAITING' 
            ORDER BY sequence_number ASC 
            LIMIT 1
            FOR UPDATE;
        `;
        const nextTicketResult = await client.query(selectQuery, [queueId]);

        if (nextTicketResult.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                error: `No waiting tickets found for queue '${queue.name}'.`,
            });
        }

        const nextTicket = nextTicketResult.rows[0];

        // 3. Update ticket status to CALLED on the same connection
        const updateQuery = `
            UPDATE tickets 
            SET status = 'CALLED', operator_id = $2, updated_at = CURRENT_TIMESTAMP
            WHERE id = $1 
            RETURNING id, queue_id, customer_name, ticket_number, sequence_number, status, created_at, updated_at;
        `;
        const updateResult = await client.query(updateQuery, [nextTicket.id, req.user.id]);

        // 4. Commit the transaction
        await client.query("COMMIT");

        return res.status(200).json({
            success: true,
            message: `Ticket ${nextTicket.ticket_number} called successfully.`,
            data: {
                ...updateResult.rows[0],
                queue_name: queue.name,
            },
        });
    } catch (error) {
        if (client) {
            try {
                await client.query("ROLLBACK");
            } catch (rollbackError) {
                console.error("Error during transaction rollback:", rollbackError);
            }
        }
        next(error);
    } finally {
        if (client) {
            client.release();
        }
    }
}

// PATCH /api/v1/tickets/:id/start-serving - Start serving a called ticket (Staff/Admin: CALLED -> SERVING)
async function startServingTicket(req, res, next) {
    try {
        const ticketId = parseInt(req.params.id, 10);

        // 1. Fetch ticket
        const checkResult = await db.query(
            `SELECT t.*, q.name AS queue_name 
             FROM tickets t 
             JOIN queues q ON t.queue_id = q.id 
             WHERE t.id = $1`,
            [ticketId]
        );

        if (checkResult.rows.length === 0) {
            return res.status(404).json({
                success: false,
                error: `Ticket with ID ${ticketId} not found.`,
            });
        }

        const ticket = checkResult.rows[0];

        // 2. Enforce transition from CALLED -> SERVING
        if (ticket.status !== "CALLED") {
            return res.status(400).json({
                success: false,
                error: `Cannot start serving. Ticket must be in 'CALLED' status, but current status is '${ticket.status}'.`,
            });
        }

        // 3. Update status to SERVING
        const updateResult = await db.query(
            `UPDATE tickets 
             SET status = 'SERVING', updated_at = CURRENT_TIMESTAMP 
             WHERE id = $1 AND (operator_id = $2 OR operator_id IS NULL) AND status = 'CALLED'
             RETURNING id, queue_id, customer_name, ticket_number, sequence_number, status, created_at, updated_at;`,
            [ticketId, req.user.id]
        );

        if (!updateResult.rowCount) {
            return res.status(409).json({ success: false, error: "Ticket changed or belongs to another operator." });
        }

        return res.status(200).json({
            success: true,
            message: `Now serving ticket ${ticket.ticket_number}.`,
            data: {
                ...updateResult.rows[0],
                queue_name: ticket.queue_name,
            },
        });
    } catch (error) {
        next(error);
    }
}

// PATCH /api/v1/tickets/:id/complete - Complete serving a ticket (Staff/Admin: SERVING -> COMPLETED)
async function completeTicket(req, res, next) {
    try {
        const ticketId = parseInt(req.params.id, 10);

        // 1. Fetch ticket
        const checkResult = await db.query(
            `SELECT t.*, q.name AS queue_name 
             FROM tickets t 
             JOIN queues q ON t.queue_id = q.id 
             WHERE t.id = $1`,
            [ticketId]
        );

        if (checkResult.rows.length === 0) {
            return res.status(404).json({
                success: false,
                error: `Ticket with ID ${ticketId} not found.`,
            });
        }

        const ticket = checkResult.rows[0];

        // 2. Enforce transition from SERVING -> COMPLETED
        if (ticket.status !== "SERVING") {
            return res.status(400).json({
                success: false,
                error: `Cannot complete ticket. Ticket must be in 'SERVING' status, but current status is '${ticket.status}'.`,
            });
        }

        // 3. Update status to COMPLETED
        const updateResult = await db.query(
            `UPDATE tickets 
             SET status = 'COMPLETED', updated_at = CURRENT_TIMESTAMP 
             WHERE id = $1 AND (operator_id = $2 OR operator_id IS NULL) AND status = 'SERVING'
             RETURNING id, queue_id, customer_name, ticket_number, sequence_number, status, created_at, updated_at;`,
            [ticketId, req.user.id]
        );

        if (!updateResult.rowCount) {
            return res.status(409).json({ success: false, error: "Ticket changed or belongs to another operator." });
        }

        return res.status(200).json({
            success: true,
            message: `Ticket ${ticket.ticket_number} marked as completed.`,
            data: {
                ...updateResult.rows[0],
                queue_name: ticket.queue_name,
            },
        });
    } catch (error) {
        next(error);
    }
}

// PATCH /api/v1/tickets/:id/no-show - Mark a called ticket as no-show (Staff/Admin: CALLED -> NO_SHOW)
async function markNoShowTicket(req, res, next) {
    try {
        const ticketId = parseInt(req.params.id, 10);

        // 1. Fetch ticket
        const checkResult = await db.query(
            `SELECT t.*, q.name AS queue_name 
             FROM tickets t 
             JOIN queues q ON t.queue_id = q.id 
             WHERE t.id = $1`,
            [ticketId]
        );

        if (checkResult.rows.length === 0) {
            return res.status(404).json({
                success: false,
                error: `Ticket with ID ${ticketId} not found.`,
            });
        }

        const ticket = checkResult.rows[0];

        // 2. Enforce transition from CALLED -> NO_SHOW
        if (ticket.status !== "CALLED") {
            return res.status(400).json({
                success: false,
                error: `Cannot mark as no-show. Ticket must be in 'CALLED' status, but current status is '${ticket.status}'.`,
            });
        }

        // 3. Update status to NO_SHOW
        const updateResult = await db.query(
            `UPDATE tickets 
             SET status = 'NO_SHOW', updated_at = CURRENT_TIMESTAMP 
             WHERE id = $1 AND (operator_id = $2 OR operator_id IS NULL) AND status = 'CALLED'
             RETURNING id, queue_id, customer_name, ticket_number, sequence_number, status, created_at, updated_at;`,
            [ticketId, req.user.id]
        );

        if (!updateResult.rowCount) {
            return res.status(409).json({ success: false, error: "Ticket changed or belongs to another operator." });
        }

        return res.status(200).json({
            success: true,
            message: `Ticket ${ticket.ticket_number} marked as no-show.`,
            data: {
                ...updateResult.rows[0],
                queue_name: ticket.queue_name,
            },
        });
    } catch (error) {
        next(error);
    }
}

// PATCH /api/v1/tickets/:id/cancel - Secure customer ticket cancellation (WAITING -> CANCELLED)
// Concurrency-safe: uses SELECT ... FOR UPDATE OF t inside a transaction.
// Requires cryptographic cancellation_token matching the stored SHA-256 hash.
async function cancelTicket(req, res, next) {
    const ticketId = parseInt(req.params.id, 10);
    const cancellationToken = req.body?.cancellation_token || req.headers["x-cancellation-token"];

    let client;
    try {
        client = await db.pool.connect();
    } catch (poolErr) {
        return next(poolErr);
    }

    try {
        await client.query("BEGIN");

        // 1. Concurrency-safe row lock on the ticket
        // Prevents race conditions with staff calling or serving this ticket simultaneously
        const selectQuery = `
            SELECT t.*, q.name AS queue_name
            FROM tickets t
            JOIN queues q ON t.queue_id = q.id
            WHERE t.id = $1
            FOR UPDATE OF t;
        `;
        const checkResult = await client.query(selectQuery, [ticketId]);

        if (checkResult.rows.length === 0) {
            await client.query("ROLLBACK");
            return res.status(404).json({
                success: false,
                error: `Ticket with ID ${ticketId} not found.`,
            });
        }

        const currentTicket = checkResult.rows[0];

        // 2. Validate cancellation token
        // Return 403 authorization error for missing or invalid token without leaking whether token was close/correct
        if (!cancellationToken || typeof cancellationToken !== "string" || !currentTicket.cancellation_token_hash) {
            await client.query("ROLLBACK");
            return res.status(403).json({
                success: false,
                error: "Invalid or missing cancellation token.",
            });
        }

        const incomingHash = crypto.createHash("sha256").update(cancellationToken.trim()).digest("hex");
        const storedHash = currentTicket.cancellation_token_hash;

        const incomingBuf = Buffer.from(incomingHash, "utf8");
        const storedBuf = Buffer.from(storedHash, "utf8");

        const isValid = incomingBuf.length === storedBuf.length && crypto.timingSafeEqual(incomingBuf, storedBuf);

        if (!isValid) {
            await client.query("ROLLBACK");
            return res.status(403).json({
                success: false,
                error: "Invalid or missing cancellation token.",
            });
        }

        // 3. Enforce WAITING-only status transition
        if (currentTicket.status !== "WAITING") {
            await client.query("ROLLBACK");
            return res.status(400).json({
                success: false,
                error: `Cannot cancel ticket. Ticket must be in 'WAITING' status, but current status is '${currentTicket.status}'.`,
            });
        }

        // 4. Update status to CANCELLED within the transaction
        const updateQuery = `
            UPDATE tickets 
            SET status = 'CANCELLED', updated_at = CURRENT_TIMESTAMP
            WHERE id = $1
            RETURNING id, queue_id, customer_name, ticket_number, sequence_number, status, created_at, updated_at;
        `;
        const updatedResult = await client.query(updateQuery, [ticketId]);
        await client.query("COMMIT");

        return res.status(200).json({
            success: true,
            message: "Ticket cancelled successfully.",
            data: {
                ...updatedResult.rows[0],
                queue_name: currentTicket.queue_name,
            },
        });
    } catch (error) {
        try {
            await client.query("ROLLBACK");
        } catch (rollbackErr) {
            console.error("Error during cancelTicket transaction rollback:", rollbackErr);
        }
        next(error);
    } finally {
        client.release();
    }
}

module.exports = {
    createTicket,
    getTicketById,
    getActiveTicket,
    callNextTicket,
    startServingTicket,
    completeTicket,
    markNoShowTicket,
    cancelTicket,
    isTokenHashColumnSupported,
};
