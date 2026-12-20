-- v0.16.5 : index pour la purge du journal (suppression 7 jours après création). Script relançable.

create index if not exists events_created on events(created_at);
