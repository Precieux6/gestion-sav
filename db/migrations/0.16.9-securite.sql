-- v0.16.9 : limite de connexion par adresse IP (en plus de celle par e-mail). Script relançable.

alter table login_fail add column if not exists ip text;
create index if not exists login_fail_ip on login_fail(ip,at);
