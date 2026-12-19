-- db/migrations/0.16.0-availability-window.sql
ALTER TABLE IF EXISTS memberships
  ADD COLUMN IF NOT EXISTS absence_mode TEXT DEFAULT 'single',
  ADD COLUMN IF NOT EXISTS absence_start_date DATE,
  ADD COLUMN IF NOT EXISTS absence_end_date DATE,
  ADD COLUMN IF NOT EXISTS return_date DATE,
  ADD COLUMN IF NOT EXISTS return_time TEXT;
