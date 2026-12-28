import fs from 'node:fs';
import pg from 'pg';

// Exécute le schéma de base, puis les migrations versionnées dans l’ordre. Tout est relançable.
const FILES=[
 '../db/schema.sql',
 '../db/migrations/0.8.0-memberships.sql',
 '../db/migrations/0.9.0-library-reports.sql',
 '../db/migrations/0.10.0-macro-docs.sql',
 '../db/migrations/0.11.0-safety-queue.sql',
 '../db/migrations/0.12.0-member-signature.sql',
 '../db/migrations/0.13.0-mail-details.sql',
 '../db/migrations/0.14.0-espaces-theme.sql',
 '../db/migrations/0.14.1-brouillon-version.sql',
 '../db/migrations/0.14.2-doublons.sql',
 '../db/migrations/0.14.3-base-connaissances.sql',
 '../db/migrations/0.14.4-comparaison.sql',
 '../db/migrations/0.15.0-desabonnements.sql',
 '../db/migrations/0.16.1-demandes-absence.sql',
 '../db/migrations/0.16.2-kb-imports.sql',
 '../db/migrations/0.16.3-kb-import-progress.sql',
 '../db/migrations/0.16.4-macros-source.sql',
 '../db/migrations/0.16.5-journal-purge.sql',
 '../db/migrations/0.16.6-absence-activation.sql',
 '../db/migrations/0.16.7-push.sql',
 '../db/migrations/0.16.8-nettoyage-brouillons.sql',
 '../db/migrations/0.16.9-securite.sql',
 '../db/migrations/0.16.10-message-id-unique.sql',
 '../db/migrations/0.17.0-accuse-lecture.sql',
 '../db/migrations/0.17.1-notes-vues.sql'
];

const c=new pg.Client({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false}});
await c.connect();
for(const f of FILES)await c.query(fs.readFileSync(new URL(f,import.meta.url),'utf8'));
await c.end();
console.log('Base prête.');
