# Plateforme SAV multi-équipes (v0.5)

Chaque équipe partenaire crée son espace et obtient une adresse de réception : `nom@votre-domaine.com`.
Elle redirige son adresse de support (Omnimail) vers cette adresse : chaque message devient un ticket.
Les réponses partent au nom de l'équipe, depuis la plateforme. Un SMTP personnel reste possible en option.

## Fonctionnement

- **Classement automatique** par mots-clés (catégorie, onglet, procédure du livret, confiance, langue, démarchage).
- **Brouillons** : depuis la macro correspondante. Si le propriétaire enregistre une clé Anthropic dans son espace, Claude rédige et personnalise le brouillon. Sans clé, tout fonctionne avec les macros.
- **Notifications par e-mail** au propriétaire et à l'équipe : urgent, ticket sensible, retard, absence. WhatsApp n'est pas utilisé (payant).
- **Contrôles automatiques** toutes les 15 minutes (workflow GitHub) : alertes de retard, réaffectation après absence, conservation des tickets clôturés, suppression des comptes à l'échéance.
- **Suppression de compte** : le dernier propriétaire doit transférer son rôle, ou confirmer la dissolution de l'équipe.

## Ce qui n'est pas encore inclus

- Connecteur LearnyBox (les clés sont stockées, le connecteur reste à écrire).
- Telegram et webhook personnalisé (hors périmètre pour l'instant).
- Notifications WhatsApp (payant).

## Mise en service (une seule fois, par l'éditeur)

1. **Base** : créez une base Postgres sur Neon. Copiez `DATABASE_URL`.
2. **Secrets** : lancez `npm run keys` et copiez les valeurs.
3. **Vercel** : importez le dépôt GitHub, puis renseignez les variables de `.env.example` (Settings > Environment Variables).
4. **Base de données** : `DATABASE_URL=... npm run migrate`. La commande est relançable sans risque.
5. **Cloudflare** : activez Email Routing sur le domaine, créez une règle « catch-all » vers le Worker de `cloudflare/email-worker.js`. Définissez les variables `INBOUND_URL` (adresse de `/api/inbound`) et `INBOUND_SECRET` dans le Worker.
6. **Brevo** : ajoutez les enregistrements DNS (SPF, DKIM, DMARC) décrits dans `DNS.md`.
7. **GitHub** : dans Settings > Secrets and variables > Actions, ajoutez `CRON_SECRET` (même valeur que sur Vercel) et `APP_URL`.
8. **Test** : créez un espace, confirmez l'adresse, envoyez un message à l'adresse de réception, vérifiez le ticket.

## Mise en service par chaque équipe

1. Créer son espace sur la plateforme et confirmer son adresse.
2. Dans Connexions, copier l'adresse de réception.
3. Dans Omnimail, configurer la redirection de l'adresse de support vers cette adresse.
4. Facultatif : enregistrer sa clé Anthropic dans Connexions, puis cliquer sur « Tester ».

## Fichiers principaux

- `api/` : routes de l'application (comptes, tickets, équipe, macros, administration, réglages, réception, contrôles).
- `lib/` : connexion à la base, chiffrement, envoi, classement, IA, notifications, session.
- `public/index.html` : interface.
- `design/maquette-v7.html` : maquette de référence (non publiée).
- `db/schema.sql` : structure de la base.
- `.github/workflows/cron.yml` : contrôles automatiques.
