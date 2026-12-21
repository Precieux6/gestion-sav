-- v0.16.7 : abonnements aux notifications push, un par appareil et par compte. Script relançable.

create table if not exists push_subscriptions(
 id bigserial primary key,
 user_id uuid not null references users on delete cascade,
 endpoint text not null unique,
 p256dh text not null,
 auth text not null,
 user_agent text,
 created_at timestamptz default now(),
 last_sent_at timestamptz);
create index if not exists push_subscriptions_user on push_subscriptions(user_id);
