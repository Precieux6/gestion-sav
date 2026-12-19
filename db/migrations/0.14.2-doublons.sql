-- v0.14.2 : index pour la recherche des doublons (même client, plusieurs tickets). Script relançable.

create index if not exists tickets_customer on tickets(service_id,customer_email);
