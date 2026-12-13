# Plateforme SAV multi-équipes (v0.3)

Chaque équipe partenaire crée son espace seule et obtient une adresse de réception courte : `nom@votre-domaine.com`.
Elle redirige son adresse de support existante vers celle-ci : les messages deviennent des tickets. Les réponses partent au nom de l'équipe via la plateforme (aucun réglage), avec option avancée pour un SMTP personnel.

- Inscription : un code d'accès commun à tous les partenaires (ou mode ouvert avec plafonds automatiques) + confirmation de l'e-mail.
- Réception centrale : Cloudflare Email Routing (catch-all) + Worker (`cloudflare/email-worker.js`) vers `/api/inbound`.
- Envoi : SMTP de la plateforme (ex. Brevo), avec plafonds par équipe et global.
- Anti-boucle, fil de conversation (objet [#numéro], In-Reply-To, References), secrets chiffrés, équipes isolées.
- `public/console.html` : console de test fonctionnelle. `public/index.html` : maquette de démonstration (pas encore branchée au serveur).

Pas encore inclus : brouillons IA, macros (table prête), classification, LearnyBox, notifications, import de l'historique Zendesk.

Guides : `Guide_Proprietaire.pdf` (installation unique) et `Guide_Equipe.pdf` (à transmettre aux partenaires).
