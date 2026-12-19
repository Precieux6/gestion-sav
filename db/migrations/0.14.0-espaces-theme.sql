-- v0.14.0 : thème par équipe (quatre couleurs) et logo. Script relançable.
-- Une valeur vide garde l’apparence par défaut de l’application : rien ne change tant que le propriétaire n’a rien choisi.

alter table services add column if not exists theme_primary text
 check (theme_primary is null or theme_primary ~ '^#[0-9A-Fa-f]{6}$');
alter table services add column if not exists theme_secondary text
 check (theme_secondary is null or theme_secondary ~ '^#[0-9A-Fa-f]{6}$');
alter table services add column if not exists theme_bg text
 check (theme_bg is null or theme_bg ~ '^#[0-9A-Fa-f]{6}$');
alter table services add column if not exists theme_text text
 check (theme_text is null or theme_text ~ '^#[0-9A-Fa-f]{6}$');

-- Logo dans une table dédiée : la session charge la ligne « services » à chaque requête, un logo de 120 Ko n’y figure donc pas.
create table if not exists team_logos(
 service_id uuid primary key references services on delete cascade,
 mime text not null check (mime in ('image/png','image/jpeg','image/webp')),
 data text not null,
 updated_at timestamptz default now());
