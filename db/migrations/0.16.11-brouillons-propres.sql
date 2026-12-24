-- v0.16.11 : retrait du code, du soulignement, des liens et des styles dans les brouillons non envoyés. Script relançable.
update tickets
   set draft_html = regexp_replace(draft_html, '</?(code|pre|u|a)(\s[^>]*)?>', '', 'gi')
 where status<>'Résolu' and draft_html ~* '</?(code|pre|u|a)(\s[^>]*)?>';

update tickets
   set draft_html = regexp_replace(draft_html, '\s+style="[^"]*"', '', 'gi')
 where status<>'Résolu' and draft_html ~* 'style="[^"]*"';
