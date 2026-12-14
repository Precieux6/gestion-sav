-- v0.8.0 : un même compte (même adresse, même mot de passe) peut appartenir à plusieurs espaces.
-- Chaque ligne de users reste un rattachement à une équipe ; l’unicité porte désormais sur (équipe, adresse).
-- Script relançable.

do $$
declare r record;
begin
 for r in select conname from pg_constraint
  where conrelid='users'::regclass and contype='u' and pg_get_constraintdef(oid) ilike '%(email)%'
 loop
  execute format('alter table users drop constraint %I', r.conname);
 end loop;
end $$;

create unique index if not exists users_service_email on users(service_id,email);

-- Notification « nouveau ticket » active par défaut : tous les membres de l’équipe reçoivent le mail.
update services set notify=jsonb_set(notify,'{created}','true') where not (notify ? 'created');
alter table services alter column notify set default '{"urgent":true,"sensitive":true,"created":true,"late":true,"absent":true,"channel":"E-mail"}';
