-- v0.12.0 : signature personnelle de chaque membre. Script relançable.

alter table users add column if not exists signature text not null default '';
alter table pending_sends add column if not exists signature text;
