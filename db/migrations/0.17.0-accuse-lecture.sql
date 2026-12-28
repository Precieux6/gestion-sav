-- v0.17.0 : accusés de lecture des réponses envoyées et des notes internes. Script relançable.

-- Identifiant de suivi, un par message (réponse ou note). Haché en base, comme les jetons d'enquête.
alter table messages add column if not exists track_hash text;
create unique index if not exists messages_track_hash on messages(track_hash) where track_hash is not null;

-- Accusé : envoi, distribution, première ouverture. Une seule ligne par message.
create table if not exists read_receipts(
 message_id bigint primary key references messages on delete cascade,
 service_id uuid not null references services on delete cascade,
 sent_at timestamptz not null default now(),
 delivered_at timestamptz,
 opened_at timestamptz,
 open_count int not null default 0,
 bounced_at timestamptz,
 last_seen_at timestamptz,
 note_viewed_by text,
 note_viewed_at timestamptz);
create index if not exists read_receipts_svc on read_receipts(service_id,sent_at);
