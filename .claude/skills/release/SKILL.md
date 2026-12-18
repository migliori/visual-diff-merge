---
name: release
description: Publie une version de Visual Diff Merge (contrôles, CHANGELOG, dist/, tag, Packagist), puis met à jour et vérifie le site de démonstration.
disable-model-invocation: true
argument-hint: "[version]"
---

# Publier une version de Visual Diff Merge

Version demandée : $ARGUMENTS. Si elle est vide, propose-en une d'après les changements depuis le dernier tag et fais-la confirmer.

Publier veut dire, dans cet ordre : `main` sur GitHub, site de démonstration à jour et vérifié en ligne, puis tag `vX.Y.Z` visible sur GitHub et sur Packagist (`migliori/visual-diff-merge`). Le tag vient en dernier : il n'est posé que sur une version qui marche en ligne.

## Règles

- Parle à Gilles en français simple. Une seule question à la fois.
- **Trois accords séparés** : avant l'envoi sur GitHub, avant la mise à jour du site, avant le tag. Un accord ne vaut jamais pour le suivant. Supprimer des fichiers en trop sur le serveur demande un accord de plus.
- Un tag publié n'est jamais déplacé, supprimé ni réutilisé. En cas d'erreur, on publie la version suivante.
- Si un contrôle échoue, arrête-toi et explique-le. Ne modifie pas le script pour qu'il passe.
- Ne lance rien dans les autres projets de Gilles, PHP CRUD Generator compris.
- `.vscode/sftp.json` contient les identifiants du serveur : `scripts/deploy-site.js` le lit lui-même. N'affiche jamais son contenu. Ignore `.github/`.
- N'écris sur le serveur qu'avec `scripts/deploy-site.js`. L'extension SFTP de VS Code ne doit jamais envoyer seule (`uploadOnSave` reste à `false`).
- `.htaccess`, `robots.txt`, `demo-enabler.php`, `sitemap.xml`, `llms.txt` et `docs/images/og-image.png` sont nécessaires au site mais ne vont jamais dans Git. Le script les prend sur cet ordinateur (liste `SITE_FILES` de `scripts/deploy-site.js`).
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

2. Lance l'**essai dans le navigateur**. Il démarre et arrête lui-même le serveur de PHP, et ne fusionne jamais :

       node scripts/check-site.js --local

   Il compare deux fichiers puis deux textes, choisit chaque côté de chaque différence, vérifie le menu de destination (vide avant la v1.0.2) et la console. Vérifie ensuite que `git status` est propre.
3. Résume les résultats, y compris les lignes « NON TESTÉ », et **demande l'accord de Gilles pour l'envoi sur GitHub**. Puis : `git push origin main`.

## 4. Mettre à jour le site de démonstration

Site : https://visual-diff-merge.miglisoft.com/

Le site est le paquet que Composer installe réellement (`dev-main`, avant le tag), plus `docs/`, les icônes et les trois fichiers hors Git.

1. **Aperçu**, qui n'écrit rien sur le serveur. Il attend que Packagist propose le commit envoyé, vérifie que le paquet est identique à Git, puis compare avec le serveur :

       node scripts/deploy-site.js

2. **Essai du site préparé**, avant l'envoi, fusion simulée comprise :

       node scripts/check-site.js --prepare

3. Montre à Gilles les fichiers ajoutés et remplacés, le remplacement de `vendor`, et les fichiers en trop. **Demande son accord pour l'envoi**, puis lance la commande donnée par l'aperçu. Elle refuse de partir si quelque chose a changé depuis :

       node scripts/deploy-site.js --envoyer=<empreinte>

4. **Contrôle en ligne** : mode démonstration, fichiers identiques à Git, pages, fichiers privés inaccessibles, comparaison et fusion simulée dans le navigateur :

       node scripts/check-site.js

   « MODE DÉMONSTRATION INACTIF » est une urgence : les visiteurs peuvent modifier des fichiers du serveur. Préviens Gilles tout de suite.
5. S'il y a des fichiers en trop, demande un **accord séparé** pour les supprimer (`--supprimer=<empreinte>`), puis relance le contrôle en ligne.

Si le site ne marche pas : ne pose pas le tag. Propose à Gilles de remettre la version précédente avec `node scripts/deploy-site.js --ref=vX.Y.Z` (même aperçu, même accord), puis `node scripts/check-site.js --ref=vX.Y.Z`. Corrige ensuite le code et reprends à l'étape 2 ; le numéro reste libre tant que le tag n'existe pas.

## 5. Taguer

Seulement si le contrôle en ligne est réussi, sur le commit qui est en ligne. Si un commit a été ajouté depuis, reprends à l'étape 3.

1. Relance le contrôle, cette fois sans option. Il exige que GitHub soit à jour :

       node scripts/check-release.js X.Y.Z

2. **Demande l'accord de Gilles pour le tag**, en rappelant qu'il est définitif. Puis :

       git tag -a vX.Y.Z -m "vX.Y.Z"
       git push origin vX.Y.Z

## 6. Vérifier sur Packagist

1. La version doit apparaître dans https://repo.packagist.org/p2/migliori/visual-diff-merge.json, avec dans `source.reference` le commit mis en ligne (`git rev-parse vX.Y.Z^{commit}`). GitHub prévient Packagist tout seul ; attends quelques minutes. Sinon, demande à Gilles de cliquer sur « Update » sur https://packagist.org/packages/migliori/visual-diff-merge.
2. Installe la version publiée dans un **dossier temporaire vide**, hors de tout projet :

       echo '{}' > composer.json
       composer require migliori/visual-diff-merge:X.Y.Z --prefer-dist --no-interaction

3. Les sept fichiers doivent exister, ne pas être vides et être identiques au tag (compare avec `git show vX.Y.Z:<fichier>`). Au moindre écart, préviens Gilles de ne pas mettre à jour PHP CRUD Generator.

## 7. Terminer

Donne à Gilles :

- le résultat de chaque étape (✔ ou ✘), et ce qui n'a pas été testé ;
- le rappel que PHP CRUD Generator recevra la version quand il lancera lui-même `composer update migliori/visual-diff-merge`, puis qu'il devra y essayer une comparaison et une fusion.
