-- v0.9.0 : bibliothèque de liens et de données, raccourcis de macros.
-- Script relançable.

create table if not exists library_items(
 id bigserial primary key,
 service_id uuid not null references services on delete cascade,
 key_norm text not null,
 label text not null,
 value text not null,
 source text,
 created_at timestamptz default now(),
 unique(service_id,key_norm));

alter table macros add column if not exists shortcut text;
create unique index if not exists macros_shortcut on macros(service_id,shortcut) where shortcut is not null;
