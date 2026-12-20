-- v0.16.2 : téléversement de documents de macros, traités ensuite en fiches de connaissances. Script relançable.

create table if not exists kb_imports(
 id bigserial primary key,
 service_id uuid not null references services on delete cascade,
 uploaded_by uuid references users on delete set null,
 filename text not null,
 size int not null,
 data bytea,
 status text not null default 'pending' check (status in ('pending','processing','done','failed')),
 method text,
 result_count int not null default 0,
 error text,
 claimed_at timestamptz,
 created_at timestamptz default now(),
 finished_at timestamptz);
create index if not exists kb_imports_svc on kb_imports(service_id,status,created_at);
