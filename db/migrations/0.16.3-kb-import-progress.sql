-- v0.16.3 : suivi de l’extraction (pourcentage, étape, journal), reprise après pause, texte extrait. Script relançable.

alter table kb_imports add column if not exists progress int not null default 0;
alter table kb_imports add column if not exists stage text;
alter table kb_imports add column if not exists log jsonb not null default '[]';
alter table kb_imports add column if not exists text_content text;
alter table kb_imports add column if not exists checkpoint jsonb;
