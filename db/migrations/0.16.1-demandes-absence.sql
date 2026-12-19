-- v0.16.1 : demandes d’indisponibilité (agent) traitées par le propriétaire, avec documents. Script relançable.

create table if not exists absence_requests(
 id bigserial primary key,
 service_id uuid not null references services on delete cascade,
 user_id uuid not null references users on delete cascade,
 mode text not null check (mode in ('single','range')),
 start_date date not null,
 end_date date not null,
 return_date date not null,
 return_time text not null,
 reason_html text not null,
 reason_text text not null,
 status text not null default 'pending' check (status in ('pending','accepted','refused')),
 decision_html text,
 decision_text text,
 decided_by uuid references users on delete set null,
 decided_at timestamptz,
 created_at timestamptz default now());
create index if not exists absence_requests_svc on absence_requests(service_id,created_at desc);
create index if not exists absence_requests_user on absence_requests(user_id,status);

create table if not exists absence_files(
 id bigserial primary key,
 request_id bigint not null references absence_requests on delete cascade,
 service_id uuid not null references services on delete cascade,
 uploader_kind text not null check (uploader_kind in ('agent','admin')),
 filename text not null,
 mime text not null default 'application/octet-stream',
 size int not null,
 data bytea not null,
 created_at timestamptz default now());
create index if not exists absence_files_req on absence_files(request_id);
