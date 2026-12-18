#!/usr/bin/env node
/**
 * Envoi du site de démonstration par FTP chiffré.
 *
 * Le site est le paquet que Composer installe réellement, téléchargé dans un
 * dossier temporaire, plus la documentation, les icônes et trois fichiers propres
 * au site, pris sur cet ordinateur et jamais enregistrés dans Git.
 *
 *   node scripts/deploy-site.js                          aperçu : prépare et compare, n'écrit rien sur le serveur
 *   node scripts/deploy-site.js --envoyer=<empreinte>    envoie exactement ce que l'aperçu a montré
 *   node scripts/deploy-site.js --supprimer=<empreinte>  supprime exactement les fichiers en trop montrés
 *
 * Option de l'aperçu :
 *   --ref=<commit ou tag>  prépare ce commit au lieu de HEAD (--ref=v1.0.3 remet cette version en ligne)
 *
 * La connexion est lue dans .vscode/sftp.json ; les identifiants ne sont jamais affichés.
 */

'use strict';

const { spawnSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Client } = require('basic-ftp');

const ROOT = path.resolve(__dirname, '..');
const PACKAGE = 'migliori/visual-diff-merge';
const WORK = path.join(os.tmpdir(), 'vdm-site');
const STAGE = path.join(WORK, 'site');
const PLAN = path.join(WORK, 'plan.json');

// Seul ce qui est listé ici part sur le serveur.
const PACKAGE_DIRS = ['php', 'dist', 'api', 'diff-viewer'];
const EXTRA_FILES = /^(docs\/(?!scss\/)(?!.*\.map$).+|favicon[^/]*|apple-touch-icon\.png|web-app-manifest-[^/]+\.png|site\.webmanifest)$/;
// Fichiers propres au site de démonstration : hors de Git, pris sur cet ordinateur.
const SITE_FILES = ['demo-enabler.php', '.htaccess', 'robots.txt', 'sitemap.xml', 'llms.txt', 'docs/images/og-image.png'];

// Jamais supprimé, ni proposé à la suppression.
const KEEP = /^(\.well-known|cgi-bin)(\/|$)/;
const SWAP = ['vendor.new', 'vendor.old'];

const PACKAGIST_WAIT = 10 * 60 * 1000;

class DeployError extends Error {}

const fail = (message) => {
  throw new DeployError(message);
};

const sha1 = (data) => crypto.createHash('sha1').update(data).digest('hex');
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const top = (file) => file.split('/')[0];

function git (args, encoding = 'utf8') {
  const result = spawnSync('git', args, { cwd: ROOT, encoding, maxBuffer: 1 << 28 });
  if (result.status !== 0) {
    fail(`git ${args[0]} a échoué : ${String(result.stderr || result.error).trim()}`);
  }
  return result.stdout;
}

function walk (directory, base = directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    return entry.isDirectory() ? walk(full, base) : [path.relative(base, full).replace(/\\/g, '/')];
  });
}

// ---------------------------------------------------------------------------
// Préparation du site, sur cet ordinateur
// ---------------------------------------------------------------------------

async function waitForPackagist (commit) {
  const limit = Date.now() + PACKAGIST_WAIT;
  for (;;) {
    const response = await fetch(`https://repo.packagist.org/p2/${PACKAGE}~dev.json`, { cache: 'no-store' });
    const versions = response.ok ? (await response.json()).packages[PACKAGE] : [];
    const main = versions.find((item) => item.version === 'dev-main');
    if (main && main.source.reference === commit) {
      return;
    }
    if (Date.now() > limit) {
      fail(`Packagist ne propose pas encore ${commit.slice(0, 7)} (dev-main = ${main ? main.source.reference.slice(0, 7) : 'absent'}).\n` +
        `Vérifie que main est envoyé sur GitHub, sinon clique sur « Update » : https://packagist.org/packages/${PACKAGE}`);
    }
    console.log('  Packagist pas encore à jour, nouvel essai dans 20 secondes');
    await sleep(20000);
  }
}

async function prepare (ref) {
  const commit = git(['rev-parse', '--verify', `${ref}^{commit}`]).trim();
  const isVersion = /^v\d+\.\d+\.\d+$/.test(ref);
  if (!isVersion) {
    await waitForPackagist(commit);
  }

  fs.rmSync(WORK, { recursive: true, force: true });
  fs.mkdirSync(WORK, { recursive: true });
  const target = path.join(WORK, 'paquet');
  const composer = spawnSync(
    `composer create-project ${PACKAGE} paquet ${isVersion ? ref.slice(1) : 'dev-main'} ` +
    '--no-dev --prefer-dist --no-scripts --no-plugins --no-interaction --no-progress',
    { cwd: WORK, shell: true, encoding: 'utf8', maxBuffer: 1 << 28 }
  );
  if (composer.status !== 0) {
    fail(`Composer a échoué :\n${(composer.stderr || '').trim().split('\n').slice(-12).join('\n')}`);
  }

  // Le paquet téléchargé doit être exactement celui du commit demandé.
  const tracked = git(['ls-tree', '-r', '--name-only', '-z', commit]).split('\0').filter(Boolean);
  const installed = walk(target).filter((file) => PACKAGE_DIRS.includes(top(file)));
  const blob = (file) => git(['show', `${commit}:${file}`], 'buffer');
  for (const file of installed) {
    if (!tracked.includes(file)) {
      fail(`fichier inattendu dans le paquet Composer : ${file}`);
    }
    if (!fs.readFileSync(path.join(target, file)).equals(blob(file))) {
      fail(`le paquet Composer diffère du commit ${commit.slice(0, 7)} : ${file}`);
    }
  }
  const missing = tracked.filter((file) => PACKAGE_DIRS.includes(top(file)) && !file.endsWith('.map') && !installed.includes(file));
  if (missing.length) {
    fail(`absents du paquet Composer : ${missing.join(', ')}`);
  }

  const add = (file, data) => {
    const destination = path.join(STAGE, file);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.writeFileSync(destination, data);
  };
  for (const directory of [...PACKAGE_DIRS, 'vendor']) {
    fs.cpSync(path.join(target, directory), path.join(STAGE, directory), { recursive: true });
  }
  tracked.filter((file) => EXTRA_FILES.test(file)).forEach((file) => add(file, blob(file)));
  for (const file of SITE_FILES) {
    const local = path.join(ROOT, file);
    if (!fs.existsSync(local)) {
      fail(`${file} est absent de cet ordinateur. Il est indispensable au site et n'est pas dans Git : récupère-le depuis une sauvegarde.`);
    }
    add(file, fs.readFileSync(local));
  }

  // Le mode démonstration doit rester actif quelle que soit l'adresse envoyée par le visiteur.
  for (const host of ['visual-diff-merge.miglisoft.com', 'visual-diff-merge.miglisoft.com:443', 'localhost', '']) {
    const result = spawnSync('php', ['-r', '$_SERVER["HTTP_HOST"] = $argv[1]; require "demo-enabler.php"; echo DEMO_ENABLED === true ? "actif" : "inactif";', '--', host], { cwd: STAGE, encoding: 'utf8' });
    if (result.stdout !== 'actif') {
      fail(`demo-enabler.php n'active pas le mode démonstration pour l'adresse « ${host} »`);
    }
  }
  return commit;
}

// ---------------------------------------------------------------------------
// Serveur
// ---------------------------------------------------------------------------

async function connect () {
  const file = path.join(ROOT, '.vscode', 'sftp.json');
  if (!fs.existsSync(file)) {
    fail('.vscode/sftp.json est absent : impossible de se connecter au serveur');
  }
  const config = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (config.protocol !== 'ftp' || config.secure !== true) {
    fail('.vscode/sftp.json doit décrire une connexion FTP chiffrée ("protocol": "ftp", "secure": true)');
  }
  const base = (config.remotePath || '/').replace(/\/$/, '');
  const server = { ftp: new Client(60000), at: (name) => `${base}/${name}` };
  const open = () => server.ftp.access({
    host: config.host, port: config.port, user: config.username, password: config.password, secure: true
  });
  // L'hébergeur coupe parfois la connexion : on se reconnecte et on recommence l'opération.
  // Chaque opération confiée à run() doit donc pouvoir être rejouée sans risque.
  server.run = async (action) => {
    for (let attempt = 1; ; attempt++) {
      try {
        if (server.ftp.closed) {
          await open();
        }
        return await action(server.ftp);
      } catch (error) {
        if (attempt === 5 || !server.ftp.closed) {
          throw error;
        }
        await sleep(attempt * 2000);
      }
    }
  };
  await open();
  return server;
}

async function listRemote ({ run, at }) {
  const files = new Map();
  const visit = async (directory) => {
    for (const entry of await run((ftp) => ftp.list(at(directory)))) {
      const name = directory ? `${directory}/${entry.name}` : entry.name;
      if (entry.name === '.' || entry.name === '..' || KEEP.test(name) || SWAP.includes(name)) {
        continue;
      }
      if (entry.isDirectory) {
        await visit(name);
      } else {
        files.set(name, entry.size);
      }
    }
  };
  await visit('');
  if (!files.has('demo-enabler.php') || !files.has('api/ajax-diff-merge.php')) {
    fail('le dossier distant ne ressemble pas au site de démonstration : rien n\'est modifié');
  }
  return files;
}

async function compare (server) {
  const remote = await listRemote(server);
  const local = walk(STAGE);
  const copy = path.join(WORK, 'distant.tmp');
  const added = [];
  const changed = [];
  for (const file of local) {
    const data = fs.readFileSync(path.join(STAGE, file));
    if (!remote.has(file)) {
      added.push(file);
    } else if (remote.get(file) !== data.length) {
      changed.push(file);
    } else {
      await server.run((ftp) => ftp.downloadTo(copy, server.at(file)));
      if (!fs.readFileSync(copy).equals(data)) {
        changed.push(file);
      }
    }
  }
  const extra = [...remote.keys()].filter((file) => !local.includes(file));
  const inVendor = (file) => top(file) === 'vendor';
  const vendor = [...added, ...changed, ...extra].some(inVendor);
  const root = await server.run((ftp) => ftp.list(server.at('')));
  const leftovers = SWAP.filter((name) => root.some((entry) => entry.name === name));
  const plan = {
    leftovers,
    added: added.filter((file) => !inVendor(file)).sort(),
    changed: changed.filter((file) => !inVendor(file)).sort(),
    extra: extra.filter((file) => !inVendor(file)).sort(),
    vendor,
    vendorBefore: [...remote.keys()].filter(inVendor).length,
    vendorAfter: local.filter(inVendor).length
  };
  const content = local.sort().map((file) => `${file} ${sha1(fs.readFileSync(path.join(STAGE, file)))}`);
  plan.send = plan.added.length || plan.changed.length || vendor || leftovers.length
    ? sha1(JSON.stringify([plan.added, plan.changed, vendor, leftovers, content])).slice(0, 10)
    : null;
  plan.remove = plan.extra.length ? sha1(JSON.stringify(plan.extra)).slice(0, 10) : null;
  return plan;
}

function show (plan) {
  const section = (title, files) => {
    console.log(`\n${title} : ${files.length}`);
    files.forEach((file) => console.log(`  ${file}`));
  };
  section('Fichiers ajoutés', plan.added);
  section('Fichiers remplacés', plan.changed);
  console.log(`\nDossier vendor : ${plan.vendor
    ? `remplacé en entier (${plan.vendorBefore} fichiers en ligne, ${plan.vendorAfter} dans le nouveau)`
    : 'identique, inchangé'}`);
  if (plan.leftovers.length) {
    console.log(`Restes d'un envoi interrompu, effacés à l'envoi : ${plan.leftovers.join(', ')}`);
  }
  section('Fichiers en trop sur le serveur, conservés sauf accord de suppression', plan.extra);
  console.log(`\nEnvoi       : ${plan.send ? `--envoyer=${plan.send}` : 'rien à envoyer'}`);
  console.log(`Suppression : ${plan.remove ? `--supprimer=${plan.remove}` : 'rien à supprimer'}`);
}

// Un fichier n'est jamais visible à moitié écrit : envoi sous un autre nom, puis renommage.
async function replaceFile ({ run, at }, file) {
  const slash = file.lastIndexOf('/');
  const temporary = at(`${file}.vdm-new`);
  await run(async (ftp) => {
    if (slash > 0) {
      await ftp.ensureDir(at(file.slice(0, slash)));
    }
    await ftp.uploadFrom(path.join(STAGE, file), temporary);
    await ftp.rename(temporary, at(file));
  });
}

// Envoi à côté, puis échange : le site n'utilise jamais un dossier vendor à moitié copié.
// Chaque étape regarde d'abord l'état du serveur, pour pouvoir être reprise après une coupure.
const hasEntry = async (ftp, at, name) => (await ftp.list(at(''))).some((entry) => entry.name === name);

// ftp.removeDir() échoue chez cet hébergeur : on liste tout, puis on supprime fichier par fichier.
async function removeTree ({ run, at }, name) {
  if (!(await run((ftp) => hasEntry(ftp, at, name)))) {
    return;
  }
  const files = [];
  const folders = [];
  const visit = async (directory) => {
    folders.push(directory);
    for (const entry of await run((ftp) => ftp.list(at(directory)))) {
      if (entry.name === '.' || entry.name === '..') {
        continue;
      }
      const child = `${directory}/${entry.name}`;
      if (entry.isDirectory) {
        await visit(child);
      } else {
        files.push(child);
      }
    }
  };
  await visit(name);
  for (const file of files) {
    await run((ftp) => ftp.remove(at(file), true));
  }
  for (const folder of folders.reverse()) {
    await run(async (ftp) => {
      const parent = await ftp.list(at(path.posix.dirname(folder) === '.' ? '' : path.posix.dirname(folder)));
      if (parent.some((entry) => entry.name === path.posix.basename(folder))) {
        await ftp.removeEmptyDir(at(folder));
      }
    });
  }
}

async function replaceVendor (server) {
  const { run, at } = server;
  const has = (ftp, name) => hasEntry(ftp, at, name);
  const removeIfPresent = (name) => removeTree(server, name);

  await run(async (ftp) => {
    if (!(await has(ftp, 'vendor')) && await has(ftp, 'vendor.old')) {
      await ftp.rename(at('vendor.old'), at('vendor'));
    }
  });
  await removeIfPresent('vendor.old');
  await removeIfPresent('vendor.new');

  for (const file of walk(path.join(STAGE, 'vendor'))) {
    await run(async (ftp) => {
      await ftp.ensureDir(at(path.posix.dirname(`vendor.new/${file}`)));
      await ftp.uploadFrom(path.join(STAGE, 'vendor', file), at(`vendor.new/${file}`));
    });
  }
  await run(async (ftp) => {
    if (await has(ftp, 'vendor.new')) {
      if (await has(ftp, 'vendor')) {
        await ftp.rename(at('vendor'), at('vendor.old'));
      }
      await ftp.rename(at('vendor.new'), at('vendor'));
    }
  });
  await removeIfPresent('vendor.old');
}

async function send (server, plan) {
  // Protection d'abord, puis les dépendances, et les pages en dernier.
  const order = ['demo-enabler.php', '.htaccess', 'php', 'dist', 'api', 'diff-viewer'];
  const rank = (file) => (order.indexOf(top(file)) + 1 || order.length + 1) + (/\.min\.js$/.test(file) ? 0.5 : 0);
  const files = [...plan.added, ...plan.changed].sort((a, b) => rank(a) - rank(b));
  for (const file of files.filter((name) => SITE_FILES.includes(name))) {
    await replaceFile(server, file);
  }
  if (plan.vendor) {
    console.log('  remplacement de vendor');
    await replaceVendor(server);
  }
  for (const file of files.filter((name) => !SITE_FILES.includes(name))) {
    await replaceFile(server, file);
  }
  for (const name of SWAP) {
    await removeTree(server, name);
  }
  console.log(`  ${files.length} fichiers envoyés`);
}

async function remove ({ run, at }, plan) {
  for (const file of plan.extra) {
    await run((ftp) => ftp.remove(at(file), true));
  }
  // Dossiers devenus vides, du plus profond au plus haut.
  const folders = new Set();
  for (const file of plan.extra) {
    const parts = file.split('/').slice(0, -1);
    while (parts.length) {
      folders.add(parts.join('/'));
      parts.pop();
    }
  }
  for (const folder of [...folders].sort((a, b) => b.split('/').length - a.split('/').length)) {
    await run(async (ftp) => {
      // Absent si une coupure a eu lieu juste après sa suppression.
      const parent = await ftp.list(at(path.posix.dirname(folder)));
      if (parent.some((entry) => entry.name === path.posix.basename(folder)) &&
        !(await ftp.list(at(folder))).some((entry) => !['.', '..'].includes(entry.name))) {
        await ftp.removeEmptyDir(at(folder));
      }
    });
  }
  console.log(`  ${plan.extra.length} fichiers supprimés`);
}

// ---------------------------------------------------------------------------

function parseArguments (argv) {
  const options = { ref: 'HEAD', envoyer: null, supprimer: null };
  for (const argument of argv) {
    const match = /^--(ref|envoyer|supprimer)=(.+)$/.exec(argument);
    if (!match) {
      fail(`argument non reconnu : ${argument}`);
    }
    options[match[1]] = match[2];
  }
  if (options.envoyer && options.supprimer) {
    fail('envoi et suppression se font en deux commandes séparées');
  }
  return options;
}

async function main () {
  const options = parseArguments(process.argv.slice(2));
  const acting = options.envoyer || options.supprimer;
  let commit;
  if (acting) {
    if (!fs.existsSync(PLAN)) {
      fail('aucun aperçu préparé : lance d\'abord le script sans option');
    }
    commit = JSON.parse(fs.readFileSync(PLAN, 'utf8')).commit;
  } else {
    console.log('Préparation du site avec Composer');
    commit = await prepare(options.ref);
    fs.writeFileSync(PLAN, JSON.stringify({ commit }));
  }
  console.log(`Site préparé depuis ${commit.slice(0, 7)} : ${STAGE}`);

  const server = await connect();
  try {
    console.log('Comparaison avec le serveur');
    let plan = await compare(server);
    if (!acting) {
      show(plan);
      return;
    }
    if (acting !== (options.envoyer ? plan.send : plan.remove)) {
      fail('le site ou le serveur a changé depuis l\'aperçu : rien n\'est modifié, relance l\'aperçu');
    }
    await (options.envoyer ? send : remove)(server, plan);
    plan = await compare(server);
    if (options.envoyer ? plan.send : plan.remove) {
      show(plan);
      fail('le serveur ne correspond pas encore à ce qui était prévu, voir ci-dessus');
    }
    console.log(`✔ Serveur vérifié après ${options.envoyer ? 'envoi' : 'suppression'}`);
  } finally {
    server.ftp.close();
  }
}

main().catch((error) => {
  console.error(`✘ ${error instanceof DeployError ? error.message : error.stack}`);
  process.exitCode = 1;
});
