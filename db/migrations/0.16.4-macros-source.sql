-- v0.16.4 : lien entre une macro et le document dont elle est issue. Script relançable.

alter table macros add column if not exists source_import_id bigint references kb_imports on delete set null;
create index if not exists macros_source on macros(source_import_id);
