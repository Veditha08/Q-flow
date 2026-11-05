const fs = require("fs");
const path = require("path");
const bcrypt = require("bcryptjs");
const db = require("./db");

/**
 * Seed initial admin user if no admin exists.
 *
 * Rules:
 * - Checks whether an admin user already exists before requiring credentials.
 * - If an admin exists, skips seeding without requiring env credentials and
 *   never modifies or overwrites existing credentials on reruns.
 * - If no admin exists, requires both DEFAULT_ADMIN_EMAIL and DEFAULT_ADMIN_PASSWORD.
 *   If either is missing, stops safely with a descriptive error without inserting anything.
 * - Never logs plaintext passwords or password hashes.
 *
 * @param {object} poolClient - Database query client (db or mock)
 * @returns {Promise<{ seeded: boolean, reason?: string, email?: string }>}
 */
async function seedAdmin(poolClient = db) {
    // 1. Check whether an admin user already exists before requiring credentials.
    const adminCheck = await poolClient.query(
        "SELECT id, email FROM users WHERE role = 'ADMIN' LIMIT 1"
    );

    if (adminCheck.rows.length > 0) {
        const existingEmail = adminCheck.rows[0].email;
        console.log(`Admin user already exists (${existingEmail}). Skipping admin seeding.`);
        return { seeded: false, reason: "already_exists", email: existingEmail };
    }

    // 2. If no admin exists, require both DEFAULT_ADMIN_EMAIL and DEFAULT_ADMIN_PASSWORD.
    const adminEmail = process.env.DEFAULT_ADMIN_EMAIL?.trim();
    const adminPassword = process.env.DEFAULT_ADMIN_PASSWORD?.trim();

    if (!adminEmail || !adminPassword) {
        console.error(
            "ERROR: Database initialization aborted. No admin account exists in the database, " +
            "and DEFAULT_ADMIN_EMAIL or DEFAULT_ADMIN_PASSWORD is not configured.\n" +
            "Please configure both DEFAULT_ADMIN_EMAIL and DEFAULT_ADMIN_PASSWORD in your environment before running db:init."
        );
        return { seeded: false, reason: "missing_credentials" };
    }

    // 3. Hash password and insert initial admin user.
    // Notice: plaintext password and hash are never printed to console or logs.
    const hashedPassword = await bcrypt.hash(adminPassword, 10);
    await poolClient.query(
        `INSERT INTO users (name, email, password, role)
         VALUES ($1, $2, $3, 'ADMIN')`,
        ["Default Admin", adminEmail, hashedPassword]
    );

    console.log(`Seeded initial admin user: ${adminEmail}`);
    return { seeded: true, email: adminEmail };
}

async function initializeDatabase() {
    console.log("Connecting to PostgreSQL and running migrations...");
    try {
        const schemaPath = path.join(__dirname, "schema.sql");
        const schemaSql = fs.readFileSync(schemaPath, "utf8");

        await db.query(schemaSql);
        console.log("Database schema initialized successfully! (queues, tickets, users tables created)");

        const seedResult = await seedAdmin(db);
        if (!seedResult.seeded && seedResult.reason === "missing_credentials") {
            process.exitCode = 1;
        }
    } catch (error) {
        console.error("Failed to initialize database schema:", error.message);
        process.exitCode = 1;
    } finally {
        await db.pool.end();
    }
}

if (require.main === module) {
    initializeDatabase();
}

module.exports = {
    initializeDatabase,
    seedAdmin,
};
