-- v0.14.3 : base de connaissances liée aux macros. Script relançable.

create table if not exists kb_entries(
 id bigserial primary key,
 service_id uuid not null references services on delete cascade,
 title text not null,
 case_desc text not null default '',
 replies text not null default '',
 senders text not null default '',
 pitfalls text not null default '',
 positioning text not null default '',
 created_at timestamptz default now(),
 updated_at timestamptz default now());
create index if not exists kb_entries_svc on kb_entries(service_id);

-- Liaison plusieurs-à-plusieurs. La cohérence d’espace (macro et fiche du même service) est contrôlée par l’application.
create table if not exists macro_kb(
 macro_id bigint not null references macros on delete cascade,
 kb_id bigint not null references kb_entries on delete cascade,
 primary key(macro_id,kb_id));
create index if not exists macro_kb_kb on macro_kb(kb_id);
