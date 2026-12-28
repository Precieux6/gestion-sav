-- v0.17.1 : première consultation d’une note interne, portée par la table messages. Script relançable.
alter table messages add column if not exists note_viewed_by text;
alter table messages add column if not exists note_viewed_at timestamptz;
