ALTER TABLE tickets ADD COLUMN IF NOT EXISTS operator_id INTEGER REFERENCES users(id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_tickets_active_operator ON tickets(operator_id)
    WHERE operator_id IS NOT NULL AND status IN ('CALLED', 'SERVING');
