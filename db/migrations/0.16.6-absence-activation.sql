-- v0.16.6 : activation et levée automatiques des absences acceptées (cron). Script relançable.

alter table absence_requests add column if not exists activated_at timestamptz;
alter table absence_requests add column if not exists released_at timestamptz;
