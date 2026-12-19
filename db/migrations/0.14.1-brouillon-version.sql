-- v0.14.1 : version du brouillon (contrôle de conflit entre appareils) et trigger qui l’incrémente.
-- Le trigger couvre toutes les écritures serveur (agent, macro, IA, régénération, réponse de l’administrateur). Script relançable.

alter table tickets add column if not exists draft_rev int not null default 0;

create or replace function bump_draft_rev() returns trigger language plpgsql as $$
begin
 -- Une modification réelle du texte fait avancer la version ; une écriture identique la laisse inchangée.
 if new.draft is distinct from old.draft or new.draft_html is distinct from old.draft_html then
  new.draft_rev := old.draft_rev + 1;
 end if;
 return new;
end $$;

drop trigger if exists tickets_draft_rev on tickets;
create trigger tickets_draft_rev before update on tickets
 for each row execute function bump_draft_rev();
