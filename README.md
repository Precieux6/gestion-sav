# Plateforme SAV multi-équipes (v0.7.1)

Chaque équipe partenaire crée son espace et obtient une adresse de réception : `nom@votre-domaine.com`.
Elle redirige son adresse de support vers cette adresse : chaque message devient un ticket.
Les réponses partent au nom de l’équipe, depuis la plateforme. Un SMTP personnel reste possible en option.

## Fonctionnement

- **Classement automatique** par mots-clés : catégorie, onglet, procédure, niveau de confiance, langue, démarchage.
- **Brouillons** : depuis la macro correspondante. Si le propriétaire enregistre une clé Anthropic dans son espace, Claude rédige le brouillon. Sans clé, tout fonctionne avec les macros.
- **Pièces jointes** : reçues et envoyées (2,5 Mo par fichier, 8 Mo par message), stockées en base ou sur Cloudflare R2.
- **Envoi différé** de 60 secondes, avec possibilité d’annulation.
- **Retour immédiat sur les actions** : bouton occupé pendant la requête, notification de confirmation ou d’erreur.
- **Limite d’envoi** : 80 réponses par équipe sur 24 h, plafond global réglable.
- **Notifications par e-mail** : urgent, ticket sensible, nouveau ticket, retard, absence. WhatsApp n’est pas utilisé (payant).
- **Contrôles automatiques** toutes les 15 minutes (workflow GitHub) : alertes de retard, réaffectation après absence, conservation des tickets clôturés, suppression des comptes à l’échéance, migration des pièces jointes vers R2.
- **Suppression de compte** : le dernier propriétaire doit transférer son rôle, ou confirmer la dissolution de l’équipe.

## Ce qui n’est pas inclus

- Connecteur LearnyBox : les clés sont stockées, le connecteur n’est pas nécessaire pour l’instant (la redirection passe par la plateforme).
- Enquête de satisfaction client (désactivée et signalée dans l’interface).
- Telegram, webhook personnalisé, notifications WhatsApp.

## Mise en service (une seule fois, par l’éditeur)

1. **Base** : créez une base Postgres sur Neon. Copiez `DATABASE_URL`.
2. **Secrets** : lancez `npm run keys` et copiez les valeurs.
3. **Vercel** : importez le dépôt, puis renseignez les variables de `.env.example` (Settings > Environment Variables).
4. **Base de données** : `DATABASE_URL=... npm run migrate`. La commande est relançable sans risque.
5. **Cloudflare** : activez Email Routing sur le domaine, créez une règle catch-all vers le Worker de `cloudflare/email-worker.js`. Définissez `INBOUND_URL` (adresse de `/api/inbound`) et `INBOUND_SECRET` dans le Worker.
6. **Brevo** : ajoutez les enregistrements SPF, DKIM et DMARC décrits dans `DNS.md`. Vérifiez-les dans Connexions : SPF, DKIM et DMARC doivent afficher « oui ».
7. **GitHub** : dans Settings > Secrets and variables > Actions, ajoutez `CRON_SECRET` (même valeur que sur Vercel) et `APP_URL`.
8. **Pages légales** : complétez les `[CROCHETS]` de `public/politique-confidentialite.html` et `public/cgu.html`, puis faites-les relire.
9. **Test** : créez un espace, confirmez l’adresse, envoyez un message à l’adresse de réception, vérifiez le ticket, la réponse et le fil.

## Mise en service par chaque équipe

1. Créer son espace et confirmer son adresse.
2. Dans Connexions, copier l’adresse de réception.
3. Configurer la redirection de l’adresse de support vers cette adresse.
4. Facultatif : enregistrer sa clé Anthropic dans Connexions, puis cliquer sur « Tester ».

## Mise à jour depuis v0.7.0

1. Remplacer `db/schema.sql` et exécuter `npm run migrate`. Les lignes `alter` de la section v0.7.1 ajustent la base existante.
2. Passer les équipes existantes à 80 par 24 h, une seule fois : `update services set daily_limit=80 where daily_limit=40;`
3. Remplacer `public/js/core.js`, `public/js/auth.js` et `public/css/app.css`, puis ajouter `public/img/logo.svg`.

## Fichiers principaux

- `api/` : routes (comptes, tickets, équipe, macros, administration, réglages, réception, contrôles, DNS).
- `lib/` : base, chiffrement, envoi, classement, IA, notifications, session, stockage R2.
- `public/` : interface, pages légales, logo.
- `design/` : maquette de référence (non publiée).
- `db/schema.sql` : structure de la base.
- `.github/workflows/cron.yml` : contrôles automatiques.
