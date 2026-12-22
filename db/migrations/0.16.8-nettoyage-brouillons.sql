-- v0.16.8 : retrait des balises <code> et <pre> dans les brouillons déjà enregistrés.
-- Ces balises donnaient un fond beige et une police à chasse fixe dans l’éditeur.
-- Le texte est conservé ; seules les balises disparaissent. Script relançable.

update tickets
   set draft_html = regexp_replace(draft_html, '</?(code|pre)(\s[^>]*)?>', '', 'gi')
 where draft_html ~* '</?(code|pre)(\s[^>]*)?>';
