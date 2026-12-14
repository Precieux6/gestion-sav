-- v0.10.0 : documents de référence attachés aux macros (PDF, Word, texte).
-- Le texte extrait sert de source à la clé Anthropic. Script relançable.

create table if not exists macro_documents(
 id bigserial primary key,
 service_id uuid not null references services on delete cascade,
 macro_id bigint not null references macros on delete cascade,
 filename text not null,
 mime text not null default 'application/octet-stream',
 size int not null,
 pages int,
 data bytea not null,
 text_content text not null default '',
 created_at timestamptz default now());
create index if not exists macro_documents_macro on macro_documents(macro_id);
create index if not exists macro_documents_svc on macro_documents(service_id);
