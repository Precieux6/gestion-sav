-- Plateforme SAV multi-équipes. Chaque équipe = un « service », avec son adresse de réception (slug@domaine).
-- Ce fichier est relançable : il ne supprime aucune donnée.

create table if not exists services(
 id uuid primary key default gen_random_uuid(),
 name text not null,
 support_email text not null default '',
 slug text unique,
 status text not null default 'pending' check (status in ('pending','active','suspended')),
 smtp_enc text,
 first_inbound_at timestamptz,
 daily_limit int not null default 80,
 created_at timestamptz default now());

create table if not exists users(
 id uuid primary key default gen_random_uuid(),
 service_id uuid not null references services on delete cascade,
 email text not null unique,
 name text not null,
 role text not null check (role in ('owner','agent')),
 pass_hash text not null,
 verified boolean not null default false,
 absent boolean default false,
 created_at timestamptz default now());

create table if not exists email_tokens(
 token_hash text primary key,
 user_id uuid not null references users on delete cascade,
 kind text not null check (kind in ('verify','reset')),
 expires_at timestamptz not null);

create table if not exists invites(
 token_hash text primary key,
 service_id uuid not null references services on delete cascade,
 email text not null,
 name text,
 expires_at timestamptz not null);

create table if not exists login_fail(email text not null, at timestamptz default now());
create index if not exists login_fail_idx on login_fail(email,at);
create table if not exists signup_log(ip text not null, at timestamptz default now());

create table if not exists tickets(
 id bigserial primary key,
 service_id uuid not null references services on delete cascade,
 number int not null,
 subject text not null,
 customer_email text not null,
 customer_name text,
 category text default 'Non classée',
 status text not null default 'Nouveau',
 sensitive boolean default false,
 urgent boolean default false,
 owner_id uuid references users on delete set null,
 created_at timestamptz default now(),
 updated_at timestamptz default now(),
 unique(service_id,number));
create index if not exists tickets_svc on tickets(service_id,updated_at desc);

create table if not exists messages(
 id bigserial primary key,
 ticket_id bigint not null references tickets on delete cascade,
 direction text not null check (direction in ('in','out','note')),
 message_id text, in_reply_to text, refs text,
 body_text text, author_name text,
 created_at timestamptz default now());
create index if not exists messages_mid on messages(message_id);
create index if not exists messages_ticket on messages(ticket_id,created_at);

create table if not exists events(
 id bigserial primary key,
 service_id uuid not null,
 ticket_id bigint references tickets on delete cascade,
 actor text not null,
 label text not null,
 created_at timestamptz default now());

create table if not exists ignored_mail(
 id bigserial primary key,
 service_id uuid not null references services on delete cascade,
 from_email text, subject text, reason text,
 created_at timestamptz default now());

create table if not exists setup_messages(
 id bigserial primary key,
 service_id uuid not null references services on delete cascade,
 from_email text, subject text, body_text text,
 created_at timestamptz default now());

create table if not exists macros(
 id bigserial primary key,
 service_id uuid not null references services on delete cascade,
 name text not null,
 body text not null,
 active boolean default true,
 created_at timestamptz default now());

create table if not exists corrections(
 id bigserial primary key,
 service_id uuid not null references services on delete cascade,
 ticket_id bigint references tickets on delete cascade,
 macro_id bigint,
 draft_original text not null,
 final_text text not null,
 sensitive boolean not null default false,
 applied boolean not null default false,
 ignored boolean not null default false,
 created_at timestamptz default now());

create table if not exists admin_requests(
 id bigserial primary key,
 service_id uuid not null references services on delete cascade,
 ticket_id bigint not null references tickets on delete cascade,
 requested_by uuid references users on delete set null,
 situation text not null,
 answer text,
 answered_by uuid references users on delete set null,
 answered_at timestamptz,
 reminded_at timestamptz,
 created_at timestamptz default now());
create index if not exists admin_requests_svc on admin_requests(service_id,created_at desc);

-- v0.4 : fonctionnalités de la maquette
alter table services add column if not exists alert_hours int not null default 4;
alter table services add column if not exists reassign_hours int not null default 8;
alter table services add column if not exists retention_months int not null default 12;
alter table services add column if not exists csat_enabled boolean not null default false;
alter table services add column if not exists access_mode text not null default 'Proposer à l’agent';
alter table services add column if not exists lb_mode text not null default 'Lien direct';
alter table services add column if not exists labels text[] not null default array['À rappeler','Vérifier LearnyBox','Attente administrateur'];
alter table services add column if not exists notify jsonb not null default '{"urgent":true,"sensitive":true,"late":true,"absent":true,"channel":"E-mail"}';

alter table users add column if not exists surname text not null default '';
alter table users add column if not exists absent_msg text not null default '';
alter table users add column if not exists photo text;
alter table users add column if not exists removed_at timestamptz;
alter table users add column if not exists delete_at timestamptz;

alter table tickets add column if not exists tabs text[] not null default array['ordinaire'];
alter table tickets add column if not exists spam boolean not null default false;
alter table tickets add column if not exists labels text[] not null default '{}';
alter table tickets add column if not exists checks jsonb not null default '[]';
alter table tickets add column if not exists procedure text not null default 'Non déterminée';
alter table tickets add column if not exists confidence text not null default '—';
alter table tickets add column if not exists lang text not null default 'Français';
alter table tickets add column if not exists greeting text;
alter table tickets add column if not exists macro_id bigint;
alter table tickets add column if not exists draft text;
alter table tickets add column if not exists draft_base text;
alter table tickets add column if not exists lb jsonb;
alter table tickets add column if not exists first_reply_at timestamptz;

-- v0.5 : clé IA et LearnyBox par propriétaire (chiffrées), absence datée
alter table services add column if not exists ai_key_enc text;
alter table services add column if not exists lb_enc text;
alter table users add column if not exists absent_since timestamptz;
alter table users add column if not exists absent_alerted boolean not null default false;

-- v0.6 : identifiant stable des macros de départ (survit au renommage)
alter table macros add column if not exists kind text;
update macros set kind=name where kind is null and name in (
 'Accès : codes non reçus ou mot de passe perdu','Facture','Replay d’un webinaire','Désinscription des e-mails',
 'Question avant achat','Remboursement dans les 14 jours','Message personnel (sensible)','Promotion terminée','Relance sans réponse');
create index if not exists macros_kind on macros(service_id,kind);

-- v0.7 : archives par mois, éditeur riche, pièces jointes
alter table tickets add column if not exists resolved_at timestamptz;
update tickets set resolved_at=updated_at where status='Résolu' and resolved_at is null;
create index if not exists tickets_resolved on tickets(service_id,resolved_at);
alter table tickets add column if not exists draft_html text;
alter table messages add column if not exists body_html text;

create table if not exists attachments(
 id bigserial primary key,
 service_id uuid not null references services on delete cascade,
 ticket_id bigint not null references tickets on delete cascade,
 message_id bigint references messages on delete cascade,
 kind text not null default 'out' check (kind in ('in','out')),
 filename text not null,
 mime text not null default 'application/octet-stream',
 size int not null,
 data bytea,
 stored_in text not null default 'db',
 storage_key text,
 created_at timestamptz default now());
create index if not exists attachments_ticket on attachments(ticket_id);

-- v0.7.1 : limite d’envoi à 80 par 24 h ; pièces jointes stockables sur R2 (data devient facultatif).
-- Pour une base déjà créée avant cette version, ces lignes ajustent la table existante.
alter table services alter column daily_limit set default 80;
alter table attachments add column if not exists stored_in text not null default 'db';
alter table attachments add column if not exists storage_key text;
alter table attachments alter column data drop not null;

-- v0.17.0 : accusés de lecture (voir db/migrations/0.17.0-accuse-lecture.sql)
alter table messages add column if not exists track_hash text;
create unique index if not exists messages_track_hash on messages(track_hash) where track_hash is not null;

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

-- v0.17.1 : première consultation d’une note interne (voir db/migrations/0.17.1-notes-vues.sql)
alter table messages add column if not exists note_viewed_by text;
alter table messages add column if not exists note_viewed_at timestamptz;
