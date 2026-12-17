---
name: release
description: Publie une version de Visual Diff Merge (contrôles, CHANGELOG, dist/, tag, Packagist), puis met à jour et vérifie le site de démonstration.
disable-model-invocation: true
argument-hint: "[version]"
---

# Publier une version de Visual Diff Merge

Version demandée : $ARGUMENTS. Si elle est vide, propose-en une d'après les changements depuis le dernier tag et fais-la confirmer.

Publier veut dire : tag `vX.Y.Z` sur `main`, visible sur GitHub et sur Packagist (`migliori/visual-diff-merge`), puis site de démonstration à jour.

## Règles

- Parle à Gilles en français simple. Une seule question à la fois.
- **Trois accords séparés** : avant l'envoi sur GitHub, avant le tag, avant la mise à jour du site. Un accord ne vaut jamais pour le suivant.
- Un tag publié n'est jamais déplacé, supprimé ni réutilisé. En cas d'erreur, on publie la version suivante.
- Si un contrôle échoue, arrête-toi et explique-le. Ne modifie pas le script pour qu'il passe.
- Ne lance rien dans les autres projets de Gilles, PHP CRUD Generator compris.
- N'ouvre aucun fichier contenant des identifiants (`.vscode/sftp.json`, réglages SyncBackPro). Ignore `.github/`.
- Le dépôt est public : aucun chemin personnel, client ou secret dans un fichier enregistré.

## Ne rien casser dans PHP CRUD Generator

Ce produit accepte toute version `^1.0` : il reçoit donc une version 1.x défectueuse dès son prochain `composer update`. Il utilise :

- sept fichiers : `dist/css/diff-viewer.min.css`, `dist/css/diff-viewer-theme.min.css`, `dist/diff-viewer.min.js`, `dist/file-browser.min.js`, `api/ajax-diff-merge.php`, `api/diff-processor.php`, `api/get-file-content.php` ;
- les fonctions PHP `Config::loadArray()`, `Config::getJsConfig()`, `PathManager::getInstance()`, `getPathFromRefId()` et `FileBrowser::compareDirectories()` ;
- dans la page : `FileBrowserManager`, `window.diffConfig` et les identifiants listés dans `CONTRACT`, au début de `scripts/check-release.js`.

Choix du numéro :

- correction seule : dernier chiffre (1.0.2 → 1.0.3) ;
- nouveauté sans casse : chiffre du milieu (1.0.2 → 1.1.0) ;
- élément ci-dessus retiré, renommé ou déplacé, ou version de PHP réellement utilisable aujourd'hui abandonnée : préviens Gilles, c'est une version 2.0.0, que PHP CRUD Generator ne prendra pas tout seul. Annoncer PHP 7.4 au lieu de 7.2 n'en fait pas partie : les dépendances empêchent déjà l'installation en dessous de 7.4.

## 1. Contrôler le point de départ

    node scripts/check-release.js X.Y.Z --etape=preparation

Le script ne modifie rien dans le projet et s'arrête au premier échec. Avec `--tout`, il liste tous les échecs. Compte environ deux minutes.

Des enregistrements pas encore envoyés sur GitHub sont seulement signalés : ils partiront à l'étape 3. Si des fichiers ne sont pas enregistrés, montre-les à Gilles et demande-lui quoi en faire.

Montre ensuite à Gilles les changements depuis le dernier tag (`git log` et `git diff --stat`). S'il n'y a que de la documentation, demande-lui si une publication est utile.

## 2. Préparer la version, sans rien envoyer

1. **Numéro** : `npm version X.Y.Z --no-git-tag-version` met à jour `package.json` et `package-lock.json`. N'ajoute pas de version dans `composer.json`.
2. **CHANGELOG.md**, en anglais, nouvelle entrée en haut : `## [X.Y.Z] — AAAA-MM-JJ`. Cite par son nom chaque dépendance modifiée dans `composer.json` ou `package.json`.
3. **Fins de ligne** : `git ls-files --eol src` ne doit montrer aucun `w/crlf`. Sinon, convertis ces fichiers en LF avant de compiler : `dist/` contient une copie des sources et en serait modifié.
4. **Compilation** : `npm ci` si les outils installés ne correspondent pas à `package-lock.json`, puis `npm run build`. N'utilise pas `npm run clean`.
5. **Diff** : montre à Gilles le diff de tout, sauf `dist/`, dont tu donnes seulement la liste des fichiers modifiés. Un changement dans `dist/` sans changement dans `src/` est anormal : explique-le.
6. Enregistre dans Git (`chore(release): X.Y.Z`), sans envoyer.

## 3. Contrôler, essayer, puis envoyer

1. Lance le contrôle complet :

       node scripts/check-release.js X.Y.Z --etape=envoi

2. Si `src/`, `dist/` ou `diff-viewer/` a changé, fais un **essai dans le navigateur** : le script ne teste pas l'affichage ni les clics. Si tu n'as pas d'outil pour piloter un navigateur, démarre quand même le serveur, donne l'adresse et la liste ci-dessous à Gilles, et attends son résultat. Ne déclare jamais cet essai réussi sans l'avoir fait ou sans sa réponse. Démarre `php -S 127.0.0.1:8123 -t .` à la racine, ouvre `http://127.0.0.1:8123/diff-viewer/file-browser.php`, puis vérifie :
   - la comparaison de deux fichiers s'affiche ;
   - on peut choisir un côté pour chaque différence ;
   - le menu de destination de la fusion est rempli et modifiable (il était vide avant la v1.0.2) ;
   - la console du navigateur ne montre aucune erreur.

   Ne valide pas la fusion : en local, elle écrit vraiment dans `diff-viewer/samples/`. Arrête ensuite le serveur et vérifie que `git status` est propre.
3. Résume les résultats, y compris les lignes « NON TESTÉ », et **demande l'accord de Gilles pour l'envoi sur GitHub**. Puis : `git push origin main`.

## 4. Taguer

1. Relance le contrôle, cette fois sans option. Il exige que GitHub soit à jour :

       node scripts/check-release.js X.Y.Z

2. **Demande l'accord de Gilles pour le tag**, en rappelant qu'il est définitif. Puis :

       git tag -a vX.Y.Z -m "vX.Y.Z"
       git push origin vX.Y.Z

## 5. Vérifier sur Packagist

1. La version doit apparaître dans https://repo.packagist.org/p2/migliori/visual-diff-merge.json, avec le bon commit dans `source.reference` (`git rev-parse vX.Y.Z^{commit}`). GitHub prévient Packagist tout seul ; attends quelques minutes. Sinon, demande à Gilles de cliquer sur « Update » sur https://packagist.org/packages/migliori/visual-diff-merge.
2. Installe la version publiée dans un **dossier temporaire vide**, hors de tout projet :

       echo '{}' > composer.json
       composer require migliori/visual-diff-merge:X.Y.Z --prefer-dist --no-interaction

3. Les sept fichiers doivent exister, ne pas être vides et être identiques au tag (compare avec `git show vX.Y.Z:<fichier>`). Au moindre écart, préviens Gilles de ne pas mettre à jour PHP CRUD Generator.

## 6. Mettre à jour le site de démonstration

Site : https://visual-diff-merge.miglisoft.com/

1. **Demande à Gilles de lancer** le profil SyncBackPro « Visual Diff Merge FTP », et de regarder la liste des fichiers avant de valider : elle ne doit contenir ni `.git`, ni `.vscode`, ni `.claude`, ni `.serena`, ni `private`, ni `node_modules`. Ne le lance pas toi-même. Attends sa confirmation.
2. **Mode démonstration, à vérifier en premier** : la réponse doit contenir `"simulated":true`. Sinon, les visiteurs peuvent modifier des fichiers du serveur : préviens Gilles tout de suite.

       curl -s -X POST -d '' https://visual-diff-merge.miglisoft.com/api/ajax-diff-merge.php

3. **Version en ligne** : les quatre fichiers `dist/` de la liste doivent être identiques à ceux du tag.
4. **Pages** : `/`, `/diff-viewer/`, `/diff-viewer/file-browser.php`, `/diff-viewer/file-upload.html`, `/diff-viewer/text-compare.html`, `/diff-viewer/url-compare.html` et `/docs/` répondent avec le code 200.
5. **Essai dans le navigateur**, par toi ou par Gilles : les mêmes vérifications qu'à l'étape 3, plus une fusion, qui doit annoncer qu'elle est simulée, et une comparaison de deux textes.

Un problème sur le site ne remet pas en cause le tag : corrige l'envoi, ou prépare une nouvelle version si le code est en cause.

## 7. Terminer

Donne à Gilles :

- le résultat de chaque étape (✔ ou ✘), et ce qui n'a pas été testé ;
- le rappel que PHP CRUD Generator recevra la version quand il lancera lui-même `composer update migliori/visual-diff-merge`, puis qu'il devra y essayer une comparaison et une fusion.
