-- Plateforme SAV multi-équipes. Chaque équipe = un "service" avec sa propre adresse de réception (slug@domaine).
create table if not exists services(
 id uuid primary key default gen_random_uuid(), name text not null, support_email text not null default '',
 slug text unique, status text not null default 'pending' check (status in ('pending','active','suspended')),
 smtp_enc text, first_inbound_at timestamptz, daily_limit int not null default 40, created_at timestamptz default now());
create table if not exists users(
 id uuid primary key default gen_random_uuid(), service_id uuid not null references services on delete cascade,
 email text not null unique, name text not null, role text not null check (role in ('owner','agent')),
 pass_hash text not null, verified boolean not null default false, absent boolean default false, created_at timestamptz default now());
create table if not exists email_tokens(
 token_hash text primary key, user_id uuid not null references users on delete cascade,
 kind text not null check (kind in ('verify','reset')), expires_at timestamptz not null);
create table if not exists invites(
 token_hash text primary key, service_id uuid not null references services on delete cascade,
 email text not null, name text, expires_at timestamptz not null);
create table if not exists login_fail(email text not null, at timestamptz default now());
create index if not exists login_fail_idx on login_fail(email,at);
create table if not exists signup_log(ip text not null, at timestamptz default now());
create table if not exists tickets(
 id bigserial primary key, service_id uuid not null references services on delete cascade, number int not null,
 subject text not null, customer_email text not null, customer_name text, category text default 'Non classée',
 status text not null default 'Nouveau', sensitive boolean default false, urgent boolean default false,
 owner_id uuid references users on delete set null, created_at timestamptz default now(), updated_at timestamptz default now(),
 unique(service_id,number));
create index if not exists tickets_svc on tickets(service_id,updated_at desc);
create table if not exists messages(
 id bigserial primary key, ticket_id bigint not null references tickets on delete cascade,
 direction text not null check (direction in ('in','out','note')), message_id text, in_reply_to text, refs text,
 body_text text, author_name text, created_at timestamptz default now());
create index if not exists messages_mid on messages(message_id);
create index if not exists messages_ticket on messages(ticket_id,created_at);
create table if not exists events(
 id bigserial primary key, service_id uuid not null, ticket_id bigint references tickets on delete cascade,
 actor text not null, label text not null, created_at timestamptz default now());
create table if not exists ignored_mail(
 id bigserial primary key, service_id uuid not null references services on delete cascade,
 from_email text, subject text, reason text, created_at timestamptz default now());
create table if not exists setup_messages(
 id bigserial primary key, service_id uuid not null references services on delete cascade,
 from_email text, subject text, body_text text, created_at timestamptz default now());
create table if not exists macros(
 id bigserial primary key, service_id uuid not null references services on delete cascade,
 name text not null, body text not null, active boolean default true);
