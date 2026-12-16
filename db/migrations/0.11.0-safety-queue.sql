-- v0.11.0 : envoi différé côté serveur, tickets sensibles traités sans IA, onglet « sensible » alimenté.
-- Script relançable.

create table if not exists pending_sends(
 id bigserial primary key,
 service_id uuid not null references services on delete cascade,
 ticket_id bigint not null references tickets on delete cascade,
 actor_id uuid references users on delete set null,
 actor_name text not null,
 html text not null,
 body text not null,
 read_confirmed boolean not null default false,
 attachment_ids bigint[] not null default '{}',
 send_at timestamptz not null,
 attempts int not null default 0,
 last_error text,
 created_at timestamptz default now());
create index if not exists pending_sends_due on pending_sends(send_at);
create index if not exists pending_sends_ticket on pending_sends(ticket_id);

-- Tickets sensibles déjà reçus : ils doivent apparaître dans l’onglet « Ticket sensible ».
update tickets set tabs=array_append(tabs,'sensible')
 where sensitive and not ('sensible'=any(tabs));

-- Brouillons générés automatiquement sur des tickets sensibles déjà reçus, jamais modifiés par un agent : on les retire.
update tickets set draft=null,draft_base=null,status='Nouveau'
 where sensitive and status='Brouillon prêt' and draft_html is null;
