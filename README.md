# ShinedeBox

L’interface Vue 3, TypeScript strict et Vite sert la bibliothèque commune et les pages publiques de téléchargement.
Le client Auth 0.2.0 est fourni dans `packages/` avec son intégrité verrouillée par npm.
La session commune utilise le cookie `sid`. Seule l’API Box contrôle `box.files.manage`.

## Installation et publication

Travailler dans `P:\DEV\GitHub\App-ShinedeBox`. Installer les dépendances avec `npm ci`, puis lancer `npm run build`.
`npm run test:ui` teste les vues à 390 et 1280 pixels, la session, les blocs d’envoi, la corbeille et le téléchargement public.
Le test utilise Chromium de Playwright ou l’exécutable indiqué dans `CHROME_BIN` avec toutes les requêtes interceptées.

Publier uniquement le contenu de `dist/` vers `P:\PROD\ShinedeBox`, en commençant par les ressources de `assets/` puis `index.html`.
Conserver le repli de Nginx vers la page d’entrée pour les chemins `/s/<token>/<nom>`. L’ancien format `?share=<token>` fonctionne aussi.
Le dossier Nginx sert de référence. Garder les fichiers utilisateurs et les secrets hors du site.

## API et écrans

- `VITE_AUTH_API_URL` pointe par défaut sur `https://api.shinederu.ch/auth/` pour la connexion et la révocation centrale.
- `VITE_BOX_API_URL` pointe par défaut sur `https://api.shinederu.ch/box`. Ces deux réglages sont publics.
- `GET auth.php?action=status` contrôle la session et le droit. `GET list.php` et `?view=trash` actualisent les vues visibles, toutes les 15 secondes en session.
- `POST upload.php` reçoit une file de fichiers par blocs de 1 Mio. Chaque bloc porte une empreinte SHA-256 et une position. Deux nouvelles tentatives suivent une erreur temporaire. La pause et la reprise fonctionnent tant que l’onglet conserve le fichier. Fermer la page vide la file locale.
- `POST rename.php` renomme. `POST delete.php` déplace à la corbeille ou restaure avec `action=restore`. La restauration laisse les anciens liens désactivés.
- `GET share.php` accepte un identifiant de fichier ou un jeton public. `POST share.php` crée ou révoque un lien, avec une durée et un quota optionnels. `GET download.php` livre les octets après contrôle par le serveur.

La recherche et les tris sont locaux. Les fichiers et les droits restent sous la responsabilité de l’API. Aucun cache de session ou de liste hors ligne ni abonnement Mercure.
