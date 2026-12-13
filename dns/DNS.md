# Réglages DNS du domaine de la plateforme (à faire une seule fois, par le propriétaire)
Le domaine de la plateforme est géré par Cloudflare (gratuit). Deux usages sur le même domaine :
- RÉCEPTION : Cloudflare Email Routing ajoute lui-même les enregistrements MX (et un SPF). Ne les supprimez pas.
- ENVOI : le fournisseur d'envoi (Brevo) demande des enregistrements TXT/CNAME (code de vérification, DKIM, DMARC) à ajouter dans Cloudflare > DNS.
Un seul SPF par domaine : fusionnez, par exemple `v=spf1 include:_spf.mx.cloudflare.net include:<valeur donnée par Brevo> ~all`.
Contrôle : https://mxtoolbox.com/SuperTool.aspx (SPF, DKIM, DMARC).
