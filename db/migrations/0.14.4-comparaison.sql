-- v0.14.4 : index pour les comparaisons de périodes (création et première réponse). Script relançable.

create index if not exists tickets_created on tickets(service_id,created_at);
create index if not exists tickets_first_reply on tickets(service_id,first_reply_at);
