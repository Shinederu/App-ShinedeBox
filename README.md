# ShinedeBox

L’interface Vue 3, TypeScript strict et Vite sert la bibliothèque commune et les pages publiques de téléchargement.
Les paquets Auth Core et Auth Vue 0.4.0 sont fournis dans `packages/` avec leur intégrité verrouillée par npm. Auth Vue fournit le formulaire, la notification de déconnexion et la resynchronisation passive de l’identité au retour sur la page. Les liens publics conservent un parcours indépendant. En cas d’erreur du service, réessayer la vérification ou la déconnexion depuis le bouton proposé.
La session commune utilise le cookie `sid`. Seule l’API Box contrôle `box.files.manage`.

La session commune expire après sept jours d’inactivité. Auth Core signale à l’API Auth l’ouverture visible et les interactions de l’utilisateur via `sessionActivity`, y compris sur les pages de partage public. L’actualisation automatique des listes et le transfert des blocs ne prolongent pas la session.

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
- `POST upload.php` reçoit une file de fichiers par blocs de 1 Mio. Chaque bloc porte une empreinte SHA-256 et une position. Deux nouvelles tentatives suivent une erreur temporaire. La pause et la reprise restent disponibles dans l’onglet. Pour reprendre un gros envoi après fermeture, sélectionner à nouveau le fichier sous le même compte et dans le même navigateur, dans les sept jours. Pour les fichiers de plus de 1 Mio, le client calcule l’empreinte du compte, du nom, de la taille et des empreintes ordonnées de tous les blocs. Il garde localement cette clé opaque, la date et un identifiant aléatoire. Le serveur détermine la position en contrôlant le premier bloc rejoué. La file et les fichiers ne sont jamais persistés dans le navigateur. Une annulation ou un envoi terminé efface le repère. Les repères périmés sont écartés au prochain gros envoi. Si le stockage local est bloqué, seule la reprise dans l’onglet est disponible.
- `POST rename.php` renomme. `POST delete.php` déplace à la corbeille ou restaure avec `action=restore`. Après 30 jours dans la corbeille, les fichiers sont supprimés définitivement. La restauration laisse les anciens liens désactivés.
- `GET share.php` accepte un identifiant de fichier ou un jeton public. `POST share.php` crée ou révoque un lien, avec une durée et un quota optionnels. `GET download.php` livre les octets après contrôle par le serveur.

Les imports sont limités à 100 Go par fichier (107 374 182 400 octets). Le client écarte les fichiers trop volumineux avant de calculer les empreintes ou d’envoyer les blocs. Les autres fichiers de la sélection restent dans la file d’envoi.

Les nouveaux imports, y compris par glisser-déposer, sont réservés à la vue « Fichiers ». Passer dans la corbeille laisse les transferts en cours et leur file intacts. Une recherche ou une actualisation qui masque le fichier sélectionné ferme son panneau dans les deux vues. Effacer la recherche ne le rouvre pas.

La recherche et les tris sont locaux. La liste de fichiers est remplacée en bloc à chaque réponse. Les lignes inchangées sont réutilisées pendant un envoi. Les actualisations automatiques attendent la fin du cycle précédent et se limitent aux comptes autorisés dans les onglets visibles. Les lectures de liste et de liens ont un délai maximal de 30 secondes chacune. Seule la réponse la plus récente pour la vue ou la sélection courante est appliquée.

Le client Auth conserve son état en mémoire. La connexion et la liste restent utilisables si le stockage local est indisponible. Les fichiers et les droits restent sous la responsabilité de l’API. Aucun cache de session ou de liste hors ligne ni abonnement Mercure.
