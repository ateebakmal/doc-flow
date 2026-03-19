-- This is an empty migration.
-- 1) Case-insensitive unique tags per user
-- Prevents duplicates like "Work" and "work" for the same user
CREATE UNIQUE INDEX IF NOT EXISTS tags_user_name_lower_unique
ON tags (user_id, lower(name));

-- 2) Case-insensitive file name index (for search/filter)
CREATE INDEX IF NOT EXISTS files_user_name_lower_idx
ON files (user_id, lower(name));

-- 3) Partial index for pending sync jobs retry worker
-- Optimizes queries that fetch pending jobs due for retry
CREATE INDEX IF NOT EXISTS sync_jobs_pending_retry_idx
ON sync_jobs (next_retry_at)
WHERE status = 'pending';