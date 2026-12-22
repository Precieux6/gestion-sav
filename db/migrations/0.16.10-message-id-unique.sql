-- v0.16.10 : unicité des identifiants de courriel par espace (partielle, les messages sans identifiant sont exclus).
-- Un second traitement simultané ne peut plus créer de doublon. Script relançable.

create unique index if not exists messages_message_id_unique
  on messages(message_id)
  where message_id is not null;
