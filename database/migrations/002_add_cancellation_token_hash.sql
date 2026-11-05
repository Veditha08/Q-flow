-- =============================================================================
-- Q-flow Migration: Add cancellation_token_hash column to tickets table
-- Migration File: database/migrations/002_add_cancellation_token_hash.sql
-- =============================================================================
-- PURPOSE
-- -------
-- Adds the nullable column `cancellation_token_hash` (VARCHAR(64)) to the
-- `tickets` table. This stores a SHA-256 hash of the cryptographically random
-- cancellation token issued to customers upon ticket creation.
--
-- SAFETY & IDEMPOTENCE
-- --------------------
-- 1. Uses `ADD COLUMN IF NOT EXISTS` so repeated execution is safe and idempotent.
-- 2. Fully additive and backward compatible:
--    - The column is nullable, requiring no default values or table rewrite.
--    - Existing ticket records retain NULL hash without modification.
-- 3. In PostgreSQL 11+, adding a nullable column without a volatile default is
--    an instantaneous metadata-only change with no exclusive lock duration.
-- =============================================================================

ALTER TABLE tickets
    ADD COLUMN IF NOT EXISTS cancellation_token_hash VARCHAR(64);

COMMENT ON COLUMN tickets.cancellation_token_hash IS
    'SHA-256 hash of customer cancellation token issued at ticket creation';

