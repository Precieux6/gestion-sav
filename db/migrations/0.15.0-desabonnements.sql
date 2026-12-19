-- v0.15.0 : enquête de satisfaction (jeton haché, note, commentaire), liste de suppression, date d’activation. Script relançable.

create table if not exists surveys(
 id bigserial primary key,
 service_id uuid not null references services on delete cascade,
 ticket_id bigint not null references tickets on delete cascade,
 token_hash text not null unique,
 rating smallint check (rating between 1 and 5),
 comment text not null default '',
 sent_at timestamptz not null default now(),
 expires_at timestamptz not null,
 answered_at timestamptz);
create index if not exists surveys_svc on surveys(service_id,sent_at);
-- Une seule enquête par ticket.
create unique index if not exists surveys_ticket on surveys(ticket_id);

-- Adresses qui ne reçoivent plus d’enquête. Renseignée par l’équipe, jamais automatiquement.
create table if not exists unsubscribes(
 service_id uuid not null references services on delete cascade,
 email text not null,
 added_by text not null default '',
 created_at timestamptz default now(),
 primary key(service_id,email));

-- Date d’activation de l’enquête : seuls les tickets résolus après cette date sont concernés.
alter table services add column if not exists csat_since timestamptz;
