#!/usr/bin/env node
/**
 * Contrôles avant publication de Visual Diff Merge.
 *
 * Lecture seule : tout ce qui écrit (compilation, installation Composer, fusion
 * de test) se passe dans un dossier temporaire, supprimé à la fin.
 * Arrêt au premier échec, avec un code de sortie non nul.
 *
 *   node scripts/check-release.js 1.0.3                      contrôle complet, juste avant le tag
 *   node scripts/check-release.js 1.0.3 --etape=preparation  avant de modifier quoi que ce soit
 *   node scripts/check-release.js 1.0.3 --etape=envoi        version enregistrée, pas encore envoyée
 *
 * Options :
 *   --ref=<commit ou tag>  contrôle ce commit au lieu de HEAD (répétition à blanc)
 *   --tout                 continue après un échec, pour tous les lister
 *
 * Variable d'environnement : VDM_PHP_DIR, dossier contenant une version de PHP par sous-dossier.
 */

'use strict';

const { spawn, spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const PACKAGE = 'migliori/visual-diff-merge';
const PHP_DIR = process.env.VDM_PHP_DIR || 'C:\\laragon\\bin\\php';

/**
 * Ce que les applications hôtes (PHP CRUD Generator) utilisent réellement.
 * Retirer ou renommer un de ces éléments casse leur comparateur de fichiers :
 * cela impose une version majeure, jamais une simple correction.
 */
const CONTRACT = {
  files: [
    'dist/css/diff-viewer.min.css',
    'dist/css/diff-viewer-theme.min.css',
    'dist/diff-viewer.min.js',
    'dist/file-browser.min.js',
    'api/ajax-diff-merge.php',
    'api/diff-processor.php',
    'api/get-file-content.php'
  ],
  // L'hôte fournit un relais par fichier d'API : un nouveau nom serait introuvable chez lui.
  endpoints: [
    'ajax-diff-merge.php',
    'diff-processor.php',
    'endpoint-config.php',
    'endpoints-config.php',
    'get-file-content.php'
  ],
  bundles: ['dist/diff-viewer.min.js', 'dist/file-browser.min.js'],
  // Noms présents dans la page de l'hôte et attendus par file-browser.min.js.
  pageNames: [
    'window.FileBrowserManager',
    'diffConfig',
    'apiBaseUrl',
    'vdm-file-comparison-form',
    'compare-file',
    'vdm-container__wrapper',
    'vdm-merge__result',
    'oldRefId',
    'newRefId',
    'oldPath',
    'newPath'
  ]
};

const FORBIDDEN_FILES = [
  /(^|\/)\.env(\.|$)/i,
  /(^|\/)(\.vscode|\.idea|\.serena|private)\//i,
  /(^|\/)(\.npmrc|auth\.json|settings\.local\.json|demo-enabler\.php|\.htpasswd)$/i,
  /(^|\/)id_(rsa|dsa|ecdsa|ed25519)/i,
  /sftp.*\.json$/i,
  /\.(pem|key|p12|pfx|ppk|kdbx|sql|log|bak|sps)$/i
];

const FORBIDDEN_CONTENT = [
  ['clé privée', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['jeton GitHub', /\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/],
  ['clé AWS', /\bAKIA[0-9A-Z]{16}\b/],
  ['clé Google', /\bAIza[0-9A-Za-z_-]{35}\b/],
  ['clé Stripe, OpenAI ou Anthropic', /\b(sk|rk)[-_](live|test|proj|ant)[-_][A-Za-z0-9_-]{16,}/],
  ['mot de passe en clair', /\b(password|passwd|secret|api_?key)["']?\s*(=>|[:=])\s*["'][^"'\s$<{]{8,}["']/i],
  ['chemin personnel', /([A-Za-z]:[\\/]+Users[\\/]+|\/Users\/|\/home\/)(?!(user|username|you|runner)\b)[\w.-]+[\\/]/]
];

// ---------------------------------------------------------------------------
// Outils
// ---------------------------------------------------------------------------

class CheckError extends Error {}

const fail = (message) => {
  throw new CheckError(message);
};

const list = (items, max = 15) =>
  items.slice(0, max).map((item) => `\n  - ${item}`).join('') +
  (items.length > max ? `\n  - ... et ${items.length - max} autres` : '');

const tail = (text, lines = 15) => text.trim().split(/\r?\n/).slice(-lines).join('\n');

function git (args, { allowFail = false, env } = {}) {
  const result = spawnSync('git', ['-c', 'core.autocrlf=false', ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
    env: { ...process.env, ...env }
  });
  if (result.status !== 0) {
    if (allowFail) {
      return null;
    }
    fail(`git ${args[0]} a échoué : ${(result.stderr || String(result.error)).trim()}`);
  }
  return result.stdout.trim();
}

// État de la copie de travail : avec les réglages de fins de ligne de l'utilisateur.
function gitStatus () {
  const result = spawnSync('git', ['--no-optional-locks', 'status', '--porcelain'], { cwd: ROOT, encoding: 'utf8' });
  if (result.status !== 0) {
    fail(`git status a échoué : ${result.stderr}`);
  }
  return result.stdout.split('\n').filter(Boolean);
}

// npm et composer sont des fichiers .cmd ou .bat sous Windows : ils exigent un shell.
function shell (command, cwd, env) {
  const result = spawnSync(command, {
    cwd,
    shell: true,
    encoding: 'utf8',
    maxBuffer: 1 << 28,
    env: { ...process.env, ...env }
  });
  return { code: result.status, output: `${result.stdout || ''}${result.stderr || ''}` };
}

function run (file, args) {
  return new Promise((resolve) => {
    const child = spawn(file, args);
    let output = '';
    child.stdout.on('data', (data) => { output += data; });
    child.stderr.on('data', (data) => { output += data; });
    child.on('error', (error) => resolve({ code: -1, output: String(error) }));
    child.on('close', (code) => resolve({ code, output }));
  });
}

async function pool (tasks, size) {
  const queue = [...tasks];
  await Promise.all(Array.from({ length: size }, async () => {
    while (queue.length) {
      await queue.shift()();
    }
  }));
}

function walk (directory, base = directory) {
  if (!fs.existsSync(directory)) {
    return [];
  }
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(full, base) : [path.relative(base, full).replace(/\\/g, '/')];
  });
}

const hash = (file) => crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');

const parseVersion = (text) => {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(text);
  return match && match.slice(1).map(Number);
};

const compareVersions = (a, b) => {
  const [left, right] = [parseVersion(a), parseVersion(b)];
  return left[0] - right[0] || left[1] - right[1] || left[2] - right[2];
};

const latest = (versions) => versions.filter(parseVersion).sort(compareVersions).pop();

const freePort = () => new Promise((resolve, reject) => {
  const server = net.createServer();
  server.on('error', reject);
  server.listen(0, '127.0.0.1', () => {
    const { port } = server.address();
    server.close(() => resolve(port));
  });
});

function phpVersions () {
  if (!fs.existsSync(PHP_DIR)) {
    fail(`dossier des versions de PHP introuvable : ${PHP_DIR} (variable VDM_PHP_DIR)`);
  }
  const found = fs.readdirSync(PHP_DIR)
    .map((name) => ['php.exe', 'bin/php', 'php'].map((exe) => path.join(PHP_DIR, name, exe))
      .find((file) => fs.existsSync(file) && fs.statSync(file).isFile()))
    .filter(Boolean)
    .map((exe) => {
      const result = spawnSync(exe, ['-n', '-r', 'echo PHP_VERSION;'], { encoding: 'utf8' });
      if (result.status !== 0 || !parseVersion(result.stdout.trim())) {
        fail(`ce PHP ne démarre pas : ${exe}`);
      }
      return { exe, version: result.stdout.trim() };
    })
    .sort((a, b) => compareVersions(a.version, b.version));
  if (!found.length) {
    fail(`aucun PHP trouvé dans ${PHP_DIR}`);
  }
  return found;
}

// ---------------------------------------------------------------------------
// Contrôles
// ---------------------------------------------------------------------------

function parseArguments (argv) {
  const options = { etape: 'tag', ref: 'HEAD', tout: false, version: null };
  for (const argument of argv) {
    const match = /^--(etape|ref)=(.+)$/.exec(argument);
    if (match) {
      options[match[1]] = match[2];
    } else if (argument === '--tout') {
      options.tout = true;
    } else if (!options.version && parseVersion(argument)) {
      options.version = argument.replace(/^v/, '');
    } else {
      throw new Error(`argument non reconnu : ${argument}`);
    }
  }
  if (!options.version) {
    throw new Error('indique la version à publier, par exemple : node scripts/check-release.js 1.0.3');
  }
  if (!['preparation', 'envoi', 'tag'].includes(options.etape)) {
    throw new Error('--etape doit valoir preparation, envoi ou tag');
  }
  return options;
}

function buildChecks (options, tmp, note) {
  const { version, etape, ref } = options;
  const tag = `v${version}`;
  const commit = git(['rev-parse', '--verify', `${ref}^{commit}`]);
  const source = path.join(tmp, 'source');
  const prepared = etape !== 'preparation';
  const show = (file, at = commit) => git(['show', `${at}:${file}`], { allowFail: true });
  const trackedFiles = git(['ls-tree', '-r', '--name-only', commit]).split('\n');
  const state = {};

  // Copie exacte du commit, fins de ligne comprises, sans toucher à l'index du projet.
  const index = { GIT_INDEX_FILE: path.join(tmp, 'index') };
  git(['read-tree', commit], { env: index });
  git(['checkout-index', '-a', `--prefix=${source.replace(/\\/g, '/')}/`], { env: index });

  const remoteRefs = () => {
    state.remote = state.remote || git(['ls-remote', 'origin']).split('\n').map((line) => line.split('\t'));
    return state.remote;
  };

  const knownTags = async () => {
    if (!state.tags) {
      const response = await fetch(`https://repo.packagist.org/p2/${PACKAGE}.json`, { cache: 'no-store' });
      if (!response.ok) {
        fail(`Packagist ne répond pas correctement (code ${response.status})`);
      }
      const packages = (await response.json()).packages[PACKAGE];
      state.tags = {
        'ce dépôt': git(['tag', '--list']).split('\n').filter(Boolean),
        GitHub: remoteRefs().map(([, name]) => name).filter((name) => /^refs\/tags\/[^^]+$/.test(name))
          .map((name) => name.slice('refs/tags/'.length)),
        Packagist: packages.map((item) => item.version)
      };
    }
    return state.tags;
  };

  const changelogEntry = () => {
    const text = show('CHANGELOG.md') || fail('CHANGELOG.md est absent de ce commit');
    const [, entry] = text.split(/^## /m);
    if (!entry) {
      fail('CHANGELOG.md ne contient aucune entrée « ## [X.Y.Z] »');
    }
    return entry;
  };

  const checks = [
    ['Branche main, rien en attente', () => {
      const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']);
      if (branch !== 'main') {
        fail(`la branche actuelle est « ${branch} », pas « main »`);
      }
      const pending = gitStatus();
      if (pending.length) {
        fail(`des fichiers ne sont pas enregistrés dans Git :${list(pending)}`);
      }
    }],

    ['À jour avec GitHub', () => {
      const remote = (remoteRefs().find(([, name]) => name === 'refs/heads/main') || [])[0];
      if (!remote) {
        fail('branche main introuvable sur GitHub');
      }
      if (remote === commit) {
        return;
      }
      if (git(['merge-base', '--is-ancestor', remote, commit], { allowFail: true }) === null) {
        fail('GitHub contient des changements absents de ce commit (ou ce commit est plus ancien que main)');
      }
      const count = git(['rev-list', '--count', `${remote}..${commit}`]);
      if (etape === 'tag') {
        fail(`${count} enregistrement(s) pas encore envoyé(s) sur GitHub`);
      }
      note(`${count} enregistrement(s) à envoyer sur GitHub, normal à cette étape`);
    }],

    ['Numéro de version libre et supérieur au dernier', async () => {
      const tags = await knownTags();
      const taken = Object.entries(tags).filter(([, names]) => names.some((name) => name.replace(/^v/, '') === version));
      if (taken.length) {
        fail(`${tag} existe déjà (${taken.map(([place]) => place).join(', ')}). Un tag publié ne se réutilise jamais.`);
      }
      const last = latest(Object.values(tags).flat());
      if (last && compareVersions(version, last) <= 0) {
        fail(`${version} n'est pas supérieure à la dernière version, ${last}`);
      }
      note(`dernière version publiée : ${last}`);
    }],

    prepared && ['Même version dans package.json et le CHANGELOG', () => {
      const problems = [];
      const inPackage = JSON.parse(show('package.json')).version;
      if (inPackage !== version) {
        problems.push(`package.json indique ${inPackage}`);
      }
      const heading = changelogEntry().split('\n')[0].trim();
      const match = /^\[(\d+\.\d+\.\d+)\] — (\d{4}-\d{2}-\d{2})$/.exec(heading);
      if (!match) {
        problems.push(`première entrée du CHANGELOG mal écrite : « ${heading} » (attendu : [${version}] — AAAA-MM-JJ)`);
      } else if (match[1] !== version) {
        problems.push(`la première entrée du CHANGELOG est ${match[1]}`);
      }
      const inComposer = JSON.parse(show('composer.json')).version;
      if (inComposer && inComposer !== version) {
        problems.push(`composer.json indique ${inComposer} : Packagist ignorerait le tag`);
      }
      const lock = show('package-lock.json');
      if (lock && JSON.parse(lock).version !== version) {
        problems.push(`package-lock.json indique ${JSON.parse(lock).version}`);
      }
      if (problems.length) {
        fail(`version demandée : ${version}, mais :${list(problems)}`);
      }
    }],

    prepared && ['Dépendances modifiées signalées dans le CHANGELOG', async () => {
      const previous = latest(Object.values(await knownTags()).flat()
        .filter((name) => parseVersion(name) && compareVersions(name, version) < 0));
      const previousTag = previous && `v${previous.replace(/^v/, '')}`;
      if (!previousTag || git(['rev-parse', '--verify', previousTag], { allowFail: true }) === null) {
        fail(`le tag précédent (${previousTag || 'aucun'}) est absent de ce dépôt : lance « git fetch --tags »`);
      }
      const entry = changelogEntry();
      const missing = [];
      let changed = 0;
      for (const [file, sections] of [['composer.json', ['require', 'require-dev']], ['package.json', ['dependencies', 'devDependencies']]]) {
        const before = JSON.parse(show(file, previousTag));
        const after = JSON.parse(show(file));
        for (const section of sections) {
          const [old, now] = [before[section] || {}, after[section] || {}];
          for (const name of new Set([...Object.keys(old), ...Object.keys(now)])) {
            if (old[name] !== now[name]) {
              changed++;
              if (!entry.toLowerCase().includes(name.toLowerCase())) {
                missing.push(`${name} (${file}) : ${old[name] || 'absent'} → ${now[name] || 'retiré'}`);
              }
            }
          }
        }
      }
      if (missing.length) {
        fail(`changé depuis ${previousTag} sans être cité dans le CHANGELOG :${list(missing)}`);
      }
      note(`${changed} dépendance(s) modifiée(s) depuis ${previousTag}`);
    }],

    ['Aucun fichier privé ou secret suivi par Git', () => {
      const problems = trackedFiles.filter((file) => FORBIDDEN_FILES.some((pattern) => pattern.test(file)))
        .map((file) => `${file} : type de fichier interdit`);
      for (const file of trackedFiles) {
        const content = fs.readFileSync(path.join(source, file));
        if (content.includes(0)) {
          continue; // Image ou autre fichier binaire
        }
        const text = content.toString('utf8');
        for (const [label, pattern] of FORBIDDEN_CONTENT) {
          const match = pattern.exec(text);
          if (match) {
            // La valeur trouvée n'est jamais affichée.
            problems.push(`${file}, ligne ${text.slice(0, match.index).split('\n').length} : ${label}`);
          }
        }
      }
      if (problems.length) {
        fail(`à retirer avant de publier :${list(problems)}`);
      }
    }],

    ['composer.json valide', () => {
      const target = path.join(tmp, 'validate');
      fs.mkdirSync(target);
      fs.copyFileSync(path.join(source, 'composer.json'), path.join(target, 'composer.json'));
      const result = shell('composer validate --strict --no-interaction --no-ansi', target);
      if (result.code !== 0) {
        fail(tail(result.output));
      }
    }],

    ['Syntaxe PHP avec chaque version installée', async () => {
      const versions = phpVersions();
      const files = trackedFiles.filter((file) => file.endsWith('.php'));
      const errors = [];
      const deprecations = new Set();
      await pool(versions.flatMap((php) => files.map((file) => async () => {
        const { code, output } = await run(php.exe, ['-n', '-d', 'display_errors=1', '-l', path.join(source, file)]);
        if (code !== 0) {
          errors.push(`${file} (PHP ${php.version}) : ${tail(output, 3).split('\n')[0]}`);
        } else if (/Deprecated:/.test(output)) {
          deprecations.add(`${file} (PHP ${php.version})`);
        }
      })), 8);
      if (errors.length) {
        fail(`erreurs de syntaxe :${list(errors)}`);
      }
      note(`${files.length} fichiers × PHP ${versions.map((php) => php.version).join(', ')}`);
      if (deprecations.size) {
        note(`écriture vieillissante, encore acceptée :${list([...deprecations])}`);
      }
      const announced = JSON.parse(show('composer.json')).require.php;
      const lowest = (announced.match(/\d+\.\d+/g) || []).sort((a, b) => compareVersions(`${a}.0`, `${b}.0`))[0];
      if (lowest && compareVersions(`${lowest}.0`, versions[0].version) < 0) {
        note(`NON TESTÉ : composer.json annonce PHP ${announced}, mais le plus ancien PHP installé ici est ${versions[0].version}`);
      }
    }],

    ['Outils de compilation figés (package-lock.json)', () => {
      const tracked = trackedFiles.includes('package-lock.json');
      if (!tracked) {
        // Permet de continuer avec --tout, sur un ancien tag par exemple.
        fs.copyFileSync(path.join(ROOT, 'package-lock.json'), path.join(source, 'package-lock.json'));
      }
      const result = shell('npm ci --ignore-scripts --prefer-offline --no-audit --no-fund', source);
      state.tools = result.code === 0;
      if (!state.tools) {
        fail(`installation des outils impossible :\n${tail(result.output)}`);
      }
      if (!tracked) {
        fail('package-lock.json n\'est pas enregistré dans ce commit : la compilation n\'est pas garantie reproductible');
      }
    }],

    ['Règles d\'écriture du JavaScript (npm run lint)', () => {
      if (!state.tools) {
        fail('non lancé : les outils ne sont pas installés');
      }
      const result = shell('npm run lint', source);
      if (result.code !== 0) {
        fail(tail(result.output, 30));
      }
      const summary = /✖ .*/.exec(result.output);
      if (summary) {
        note(`avertissements sans gravité : ${summary[0]}`);
      }
    }],

    prepared && ['dist/ correspond aux sources', () => {
      if (!state.tools) {
        fail('non lancé : les outils ne sont pas installés');
      }
      const dist = path.join(source, 'dist');
      const before = new Map(walk(dist).map((file) => [file, hash(path.join(dist, file))]));
      const hasCrlf = [...before.keys()].some((file) => file.endsWith('.map') &&
        fs.readFileSync(path.join(dist, file), 'utf8').includes('\\r\\n'));
      fs.rmSync(dist, { recursive: true });
      const result = shell('npm run build', source);
      if (result.code !== 0) {
        fail(`la compilation échoue :\n${tail(result.output)}`);
      }
      const after = walk(dist).filter((file) => !file.startsWith('css/.tmp/'));
      const different = after.filter((file) => before.get(file) !== hash(path.join(dist, file)))
        .map((file) => `dist/${file} : ${before.has(file) ? 'différent' : 'absent de Git'}`);
      const leftovers = [...before.keys()].filter((file) => !after.includes(file));
      const lost = leftovers.filter((file) => CONTRACT.files.includes(`dist/${file}`));
      if (lost.length) {
        fail(`la compilation ne produit plus ces fichiers indispensables :${list(lost)}`);
      }
      if (different.length) {
        fail(`dist/ n'est pas à jour, relance « npm run build » :${list(different)}` +
          (hasCrlf ? '\nCause probable : des sources avec des fins de ligne Windows (voir « git ls-files --eol src »).' : ''));
      }
      note(`${after.length} fichiers recompilés, tous identiques`);
      if (leftovers.length) {
        note(`${leftovers.length} anciens fichiers de dist/ ne sont plus produits par la compilation (sans danger)`);
      }
    }],

    ['Paquet installé par Composer, fichiers indispensables', () => {
      const zip = path.join(tmp, 'package.zip');
      git(['archive', '--format=zip', '--prefix=package/', `--output=${zip}`, commit]);
      const host = path.join(tmp, 'host');
      const versions = phpVersions();
      fs.mkdirSync(host);
      fs.writeFileSync(path.join(host, 'composer.json'), JSON.stringify({
        repositories: [{
          type: 'package',
          package: {
            ...JSON.parse(show('composer.json')),
            version,
            dist: { type: 'zip', url: zip.replace(/\\/g, '/'), shasum: hash(zip) }
          }
        }],
        require: { [PACKAGE]: version },
        config: { platform: { php: versions[0].version } }
      }, null, 2));
      const result = shell('composer install --no-dev --prefer-dist --no-interaction --no-progress --no-ansi', host);
      const installed = path.join(host, 'vendor', ...PACKAGE.split('/'));
      if (result.code !== 0 || !fs.existsSync(installed)) {
        fail(`Composer n'arrive pas à installer le paquet :\n${tail(result.output)}`);
      }
      state.host = host;
      const missing = CONTRACT.files.filter((file) => {
        const full = path.join(installed, file);
        return !fs.existsSync(full) || fs.statSync(full).size === 0;
      });
      if (missing.length) {
        fail(`absents ou vides dans le paquet :${list(missing)}`);
      }
      const size = walk(installed).reduce((sum, file) => sum + fs.statSync(path.join(installed, file)).size, 0);
      note(`${CONTRACT.files.length} fichiers présents, paquet de ${(size / 1e6).toFixed(1)} Mo`);
      const { packages } = JSON.parse(fs.readFileSync(path.join(host, 'vendor/composer/installed.json'), 'utf8'));
      note(`PHP exigé par les dépendances : ${packages.filter((item) => item.name !== PACKAGE && item.require && item.require.php)
        .map((item) => `${item.name} ${item.version} (${item.require.php})`).join(', ')}`);
    }],

    ['Noms attendus par PHP CRUD Generator dans le JavaScript', () => {
      const problems = [];
      for (const bundle of CONTRACT.bundles) {
        const text = fs.readFileSync(path.join(source, bundle), 'utf8');
        const unknown = new Set((text.match(/[a-z][a-z-]*\.php\b/gi) || []).filter((name) => !CONTRACT.endpoints.includes(name)));
        unknown.forEach((name) => problems.push(`${bundle} appelle ${name}, que PHP CRUD Generator ne fournit pas`));
      }
      const browser = fs.readFileSync(path.join(source, 'dist/file-browser.min.js'), 'utf8');
      CONTRACT.pageNames.filter((name) => !browser.includes(name))
        .forEach((name) => problems.push(`dist/file-browser.min.js ne contient plus « ${name} »`));
      if (problems.length) {
        fail(`risque de casse chez PHP CRUD Generator :${list(problems)}`);
      }
    }],

    ['Essai complet : comparer, lire et fusionner, avec chaque PHP', async () => {
      if (!state.host) {
        fail('non lancé : le paquet n\'est pas installé');
      }
      writeHostApplication(state.host);
      for (const php of phpVersions()) {
        try {
          await endToEnd(php, state.host, tmp);
        } catch (error) {
          error.message = `PHP ${php.version} : ${error.message}`;
          throw error;
        }
      }
      note('appel direct de l\'API, puis parcours imité de PHP CRUD Generator');
    }]
  ];

  return checks.filter(Boolean);
}

// ---------------------------------------------------------------------------
// Essai complet : petite application hôte, câblée comme PHP CRUD Generator
// ---------------------------------------------------------------------------

function writeHostApplication (host) {
  const api = path.join(host, 'vdm-api');
  fs.mkdirSync(api, { recursive: true });
  const relay = (file) => `<?php
require_once __DIR__ . '/_bootstrap.php';
require __DIR__ . '/../vendor/${PACKAGE}/api/${file}';
`;

  fs.writeFileSync(path.join(api, '_bootstrap.php'), `<?php
session_start();
require_once __DIR__ . '/../vendor/autoload.php';
VisualDiffMerge\\Config::loadArray([
    'php' => ['security' => [
        'salt' => 'check-release',
        'allowedDirectories' => [__DIR__ . '/../files/old', __DIR__ . '/../files/new'],
        'csrfProtection' => false,
    ]],
    'javascript' => ['lang' => 'en', 'debug' => false, 'apiBaseUrl' => '/vdm-api/', 'apiEndpoint' => '/vdm-api/'],
]);
`);
  fs.writeFileSync(path.join(api, 'list.php'), `<?php
require_once __DIR__ . '/_bootstrap.php';
$files = __DIR__ . '/../files/';
echo json_encode((new VisualDiffMerge\\FileBrowser())->compareDirectories($files . 'old', $files . 'new', '/files/old/', '/files/new/'));
`);
  fs.writeFileSync(path.join(api, 'endpoint-config.php'), `<?php
require_once __DIR__ . '/_bootstrap.php';
echo json_encode(VisualDiffMerge\\Config::getJsConfig());
`);
  // PHP CRUD Generator remplace les identifiants reçus par les vrais chemins avant l'appel.
  fs.writeFileSync(path.join(api, 'diff-processor.php'), `<?php
require_once __DIR__ . '/_bootstrap.php';
$payload = json_decode(file_get_contents('php://input'), true);
$pathManager = VisualDiffMerge\\PathManager::getInstance();
foreach (['old', 'new'] as $side) {
    $real = $pathManager->getPathFromRefId($payload[$side]['ref_id']);
    if ($real !== null) {
        $payload[$side]['server_path'] = $payload[$side]['path'] = $real;
    }
}
$_POST = $payload;
$_SERVER['CONTENT_TYPE'] = 'application/x-www-form-urlencoded';
require __DIR__ . '/../vendor/${PACKAGE}/api/diff-processor.php';
`);
  fs.writeFileSync(path.join(api, 'get-file-content.php'), relay('get-file-content.php'));
  fs.writeFileSync(path.join(api, 'ajax-diff-merge.php'), relay('ajax-diff-merge.php'));
}

async function endToEnd (php, host, tmp) {
  const OLD = 'un\ndeux\ntrois\n';
  const NEW = 'un\nDEUX\ntrois\nquatre\n';
  for (const [side, text] of [['old', OLD], ['new', NEW]]) {
    fs.mkdirSync(path.join(host, 'files', side), { recursive: true });
    fs.writeFileSync(path.join(host, 'files', side, 'example.txt'), text);
  }

  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const log = path.join(tmp, `php-${php.version}.log`);
  const server = spawn(php.exe, [
    '-d', 'display_errors=0', '-d', 'log_errors=1', '-d', `error_log=${log}`, '-d', 'error_reporting=-1',
    '-d', `session.save_path=${tmp}`, '-S', `127.0.0.1:${port}`, '-t', host
  ], { stdio: 'ignore' });
  const stopped = new Promise((resolve) => server.on('close', resolve));
  server.on('error', () => {});

  let cookie = '';
  const call = async (url, request = {}) => {
    const response = await fetch(base + url, {
      ...request,
      headers: { ...request.headers, cookie },
      signal: AbortSignal.timeout(20000)
    });
    const received = response.headers.getSetCookie().map((value) => value.split(';')[0]);
    cookie = received.length ? received.join('; ') : cookie;
    return { status: response.status, text: await response.text() };
  };
  const json = async (url, request) => {
    const { status, text } = await call(url, request);
    try {
      if (status === 200) {
        return JSON.parse(text);
      }
    } catch { /* message commun ci-dessous */ }
    const errors = fs.existsSync(log) ? `\n${tail(fs.readFileSync(log, 'utf8'), 5)}` : '';
    return fail(`${url} ne renvoie pas une réponse valide (code ${status}) : ${text.slice(0, 300)}${errors}`);
  };
  const post = (data) => ({ method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) });
  const expect = (condition, message) => condition || fail(message);
  // Les deux changements du texte d'essai doivent ressortir, avec leur contenu.
  const expectDiff = (reply, label) => {
    expect(reply.success === true, `${label} refusée : ${reply.error || 'sans message'}`);
    const chunks = JSON.stringify((reply.diffData && reply.diffData.chunks) || []);
    expect(['deux', 'DEUX', 'quatre'].every((word) => chunks.includes(word)), `${label} : différences absentes de la réponse`);
  };

  try {
    const start = Date.now();
    for (;;) {
      try {
        await call('/composer.json');
        break;
      } catch (error) {
        if (Date.now() - start > 15000 || server.exitCode !== null) {
          fail(`le serveur PHP local ne démarre pas (${error.message})`);
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    }

    // 1. Appel direct de l'API, sur deux petits textes
    const direct = `/vendor/${PACKAGE}/api/diff-processor.php`;
    const texts = (left, right) => post({ old: { type: 'text', content: left }, new: { type: 'text', content: right } });
    expectDiff(await json(direct, texts(OLD, NEW)), 'comparaison de deux textes');
    const same = await json(direct, texts(OLD, OLD));
    expect(same.success === true && same.identical === true, 'deux textes identiques ne sont pas reconnus comme tels');

    // Rien hors des dossiers autorisés, aucune URL locale : refus net, jamais de contenu
    const outside = path.join(host, 'composer.json');
    const refusedPath = await json(direct, post({ old: { type: 'file', server_path: outside }, new: { type: 'text', content: 'x' } }));
    expect(refusedPath.success === false, 'un fichier hors des dossiers autorisés est lu (server_path)');
    const refusedPair = await json(direct, post({
      old: { type: 'file', path: outside, content: 'a' },
      new: { type: 'file', path: outside, content: 'b' }
    }));
    expect(refusedPair.success === false, 'un fichier hors des dossiers autorisés est lu (path)');
    const refusedFileUrl = await json(direct, post({ old: { type: 'url', url: 'file:///' + outside.replace(/\\/g, '/') }, new: { type: 'text', content: 'x' } }));
    expect(refusedFileUrl.success === false, 'une URL file:// est lue par diff-processor.php');
    const refusedLocalUrl = await json(`/vendor/${PACKAGE}/api/get-url-content.php?url=${encodeURIComponent(`${base}/composer.json`)}`);
    expect(refusedLocalUrl.success === false, 'get-url-content.php lit une adresse locale');

    // 2. Parcours de PHP CRUD Generator : lister, comparer, lire, fusionner
    const config = await json('/vdm-api/endpoint-config.php');
    expect(config.apiBaseUrl === '/vdm-api/' && config.lang === 'en', 'les réglages de l\'application hôte ne sont pas transmis');
    const groups = await json('/vdm-api/list.php');
    const [file] = Object.values(groups).flat();
    const keys = ['path', 'name', 'language', 'old_ref_id', 'new_ref_id', 'old_path', 'new_path'];
    expect(file && keys.every((key) => key in file), `la liste des fichiers n'a plus les champs attendus : ${keys.join(', ')}`);
    const diff = await json('/vdm-api/diff-processor.php', post({
      old: { type: 'file', path: file.old_path, ref_id: file.old_ref_id },
      new: { type: 'file', path: file.new_path, ref_id: file.new_ref_id }
    }));
    expectDiff(diff, 'comparaison de deux fichiers');
    const relayedOutside = await json('/vdm-api/diff-processor.php', post({
      old: { type: 'file', path: outside, ref_id: 'identifiant-inconnu', content: 'a' },
      new: { type: 'file', path: file.new_path, ref_id: file.new_ref_id, content: 'b' }
    }));
    expect(relayedOutside.success === false, 'via l\'hôte, un fichier hors des dossiers autorisés est lu');
    expect(diff.serverSaveEnabled === true && diff.fileRefId && diff.oldFileRefId, 'l\'enregistrement de la fusion n\'est plus proposé');
    const content = await json(`/vdm-api/get-file-content.php?refId=${encodeURIComponent(diff.fileRefId)}`);
    expect(content.success === true && content.content === NEW, 'la lecture d\'un fichier ne renvoie pas son contenu');
    const merge = (refId) => json('/vdm-api/ajax-diff-merge.php', {
      method: 'POST',
      body: new URLSearchParams({
        action: 'registerMergedContent', content: 'fusion\n', fileRefId: refId, oldFileRefId: diff.oldFileRefId, mergeType: 'new'
      })
    });
    const refused = await merge('identifiant-inconnu');
    expect(refused.success === false, 'une fusion avec un identifiant inconnu est acceptée');
    const merged = await merge(diff.fileRefId);
    expect(merged.success === true, `fusion refusée : ${merged.message}`);
    const written = (side) => fs.readFileSync(path.join(host, 'files', side, 'example.txt'), 'utf8');
    expect(written('new') === 'fusion\n' && written('old') === OLD, 'la fusion n\'a pas écrit le bon fichier');

    // 3. Fichiers chargés par la page
    for (const asset of CONTRACT.files.filter((name) => name.startsWith('dist/'))) {
      const { status, text } = await call(`/vendor/${PACKAGE}/${asset}`);
      expect(status === 200 && text.length > 0, `${asset} n'est pas servi (code ${status})`);
    }

    const errors = fs.existsSync(log)
      ? fs.readFileSync(log, 'utf8').split(/\r?\n/).filter((line) => /PHP (Fatal|Parse|Warning|Recoverable)/.test(line))
      : [];
    expect(!errors.length, `erreurs PHP pendant l'essai :${list([...new Set(errors)], 5)}`);
  } finally {
    server.kill();
    await stopped;
  }
}

// ---------------------------------------------------------------------------

async function main () {
  let options;
  try {
    options = parseArguments(process.argv.slice(2));
  } catch (error) {
    console.error(`✘ ${error.message}`);
    return 2;
  }

  const tmp = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'vdm-release-'));
  const failures = [];
  let notes = [];
  try {
    console.log(`Version ${options.version}, étape « ${options.etape} », contrôle de ${options.ref}\n`);
    for (const [title, check] of buildChecks(options, tmp, (text) => notes.push(text))) {
      notes = [];
      try {
        await check();
        console.log(`✔ ${title}`);
      } catch (error) {
        failures.push(title);
        // Une erreur imprévue compte aussi comme un échec, jamais comme un succès.
        const message = error instanceof CheckError ? error.message : `erreur imprévue : ${error.stack}`;
        console.log(`✘ ${title}\n    ${message.replace(/\n/g, '\n    ')}`);
      }
      notes.forEach((text) => console.log(`    ${text.replace(/\n/g, '\n    ')}`));
      if (failures.length && !options.tout) {
        break;
      }
    }
  } catch (error) {
    failures.push('démarrage');
    console.log(`✘ ${error.message}`);
  } finally {
    try {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 });
    } catch (error) {
      console.log(`Dossier temporaire à supprimer à la main : ${tmp} (${error.code})`);
    }
  }

  if (failures.length) {
    console.log(`\n✘ NE PAS PUBLIER. ${failures.length} échec(s) : ${failures.join(' ; ')}`);
    return 1;
  }
  console.log('\n✔ Tous les contrôles de cette étape sont passés.');
  return 0;
}

main().then((code) => { process.exitCode = code; });
