-- v0.13.0 : détails d’un message reçu (expéditeur, destinataires, transmission, appareil) et citation d’origine.
-- Script relançable.

alter table messages add column if not exists meta jsonb not null default '{}';
