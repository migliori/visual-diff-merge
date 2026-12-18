#!/usr/bin/env node
/**
 * Essai du site de démonstration, avec un vrai navigateur (Edge ou Chrome installé).
 *
 *   node scripts/check-site.js --local   copie de travail, avec le serveur de PHP ; ne fusionne jamais
 *   node scripts/check-site.js --prepare site préparé par deploy-site.js, avant l'envoi
 *   node scripts/check-site.js           site en ligne
 *
 * Option :
 *   --ref=<commit ou tag>  version attendue en ligne (HEAD par défaut)
 *
 * Une fusion n'est essayée que si le serveur confirme le mode démonstration.
 */

'use strict';

const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const https = require('https');
const net = require('net');
const os = require('os');
const path = require('path');
const { chromium } = require('playwright-core');

const ROOT = path.resolve(__dirname, '..');
const HOST = 'visual-diff-merge.miglisoft.com';
const STAGE = path.join(os.tmpdir(), 'vdm-site', 'site');

const PAGES = ['/', '/diff-viewer/', '/diff-viewer/file-browser.php', '/diff-viewer/file-upload.html',
  '/diff-viewer/text-compare.html', '/diff-viewer/url-compare.html', '/docs/'];
const PRIVATE = ['/.git/HEAD', '/.git/config', '/.vscode/sftp.json', '/.claude/skills/release/SKILL.md', '/.serena/project.yml',
  '/.htaccess', '/private/', '/node_modules/.package-lock.json', '/package.json', '/composer.lock', '/api/debug-php-diff.log'];

const assert = (condition, message) => {
  if (!condition) {
    throw new Error(message);
  }
};

function git (args) {
  const result = spawnSync('git', args, { cwd: ROOT, maxBuffer: 1 << 28 });
  assert(result.status === 0, `git ${args[0]} a échoué : ${result.stderr}`);
  return result.stdout;
}

const isSimulated = (text) => {
  try {
    return JSON.parse(text).simulated === true;
  } catch {
    return false;
  }
};

// fetch() ne permet pas de choisir l'en-tête Host.
const postWithHost = (host) => new Promise((resolve, reject) => {
  const request = https.request({
    host: HOST,
    path: '/api/ajax-diff-merge.php',
    method: 'POST',
    headers: { Host: host, 'Content-Length': 0 },
    timeout: 20000
  }, (response) => {
    let body = '';
    response.on('data', (data) => { body += data; });
    response.on('end', () => resolve(body));
  });
  request.on('timeout', () => request.destroy(new Error('délai dépassé')));
  request.on('error', reject);
  request.end();
});

async function startServer (directory) {
  const port = await new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.on('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const found = probe.address().port;
      probe.close(() => resolve(found));
    });
  });
  const child = spawn('php', ['-S', `127.0.0.1:${port}`, '-t', directory], { stdio: 'ignore' });
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(`${url}/diff-viewer/index.html`);
      return { url, stop: () => child.kill() };
    } catch {
      await new Promise((resolve) => { setTimeout(resolve, 100); });
    }
  }
  child.kill();
  throw new Error('le serveur de PHP ne démarre pas');
}

// ---------------------------------------------------------------------------
// Site en ligne, sans navigateur
// ---------------------------------------------------------------------------

async function checkDemoMode () {
  for (const host of [HOST, `${HOST}:443`, `${HOST}:8443`, HOST.toUpperCase()]) {
    assert(isSimulated(await postWithHost(host)),
      `MODE DÉMONSTRATION INACTIF pour l'adresse « ${host} » : les visiteurs peuvent modifier des fichiers du serveur`);
  }
}

async function checkFiles (base, ref) {
  const files = git(['ls-tree', '-r', '--name-only', ref, 'dist', 'docs', 'diff-viewer']).toString().trim().split('\n')
    .filter((file) => /^(dist|docs|diff-viewer)\/.*\.(js|css)$/.test(file) && !file.includes('/samples/'));
  const different = [];
  for (const file of files) {
    const response = await fetch(`${base}/${file}?v=${Date.now()}`);
    const body = Buffer.from(await response.arrayBuffer());
    if (!response.ok || !body.equals(git(['show', `${ref}:${file}`]))) {
      different.push(`${file} (code ${response.status})`);
    }
  }
  assert(!different.length, `différents de ${ref} : ${different.join(', ')}`);
  return `${files.length} fichiers identiques à ${ref}`;
}

async function checkPages (base) {
  for (const page of PAGES) {
    const { status } = await fetch(base + page);
    assert(status === 200, `${page} répond ${status}`);
  }
}

async function checkPrivate (base) {
  for (const page of PRIVATE) {
    const { status } = await fetch(base + page);
    // Toute adresse inconnue répond 500 à cause de la réécriture du .htaccess : seul un code d'erreur compte ici.
    assert(status >= 400, `${page} est accessible (code ${status})`);
  }
}

// ---------------------------------------------------------------------------
// Navigateur
// ---------------------------------------------------------------------------

async function openBrowser () {
  for (const channel of ['msedge', 'chrome']) {
    try {
      return await chromium.launch({ channel, headless: true });
    } catch { /* navigateur suivant */ }
  }
  throw new Error('ni Edge ni Chrome ne démarre');
}

async function newPage (browser) {
  const page = await browser.newPage({ viewport: { width: 1500, height: 1000 } });
  const errors = [];
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => response.status() >= 400 && errors.push(`${response.status()} ${response.url()}`));
  page.verify = async () => {
    assert(!errors.length, `erreurs dans la console : ${errors.join(' | ')}`);
    await page.close();
  };
  return page;
}

const chunk = (id, side) => `.vdm-diff__chunk[data-chunk-id="${id}"][data-side="${side}"]`;

async function chooseEverySide (page) {
  await page.waitForSelector('.vdm-diff__chunk', { timeout: 30000 });
  await page.waitForTimeout(2000);
  const ids = await page.$$eval('.vdm-diff__chunk', (items) => [...new Set(items.map((item) => item.dataset.chunkId))]);
  for (const [side, other] of [['left', 'right'], ['right', 'left']]) {
    for (const id of ids) {
      await page.locator(chunk(id, side)).first().click({ timeout: 5000 });
      await page.waitForFunction(([chosen, rejected]) => {
        const every = (selector, name) => {
          const items = [...document.querySelectorAll(selector)];
          return items.length > 0 && items.every((item) => item.classList.contains(name));
        };
        return every(chosen, 'vdm-diff__chunk--selected') && every(rejected, 'vdm-diff__chunk--unselected');
      }, [chunk(id, side), chunk(id, other)], { timeout: 5000 }).catch(() => {
        throw new Error(`différence ${id} : le choix du côté ${side} ne fonctionne pas`);
      });
    }
  }
  return ids.length;
}

async function checkFileBrowser (browser, base, merge) {
  const page = await newPage(browser);
  await page.goto(`${base}/diff-viewer/file-browser.php`);
  await page.selectOption('#compare-file', 'example.css');
  await page.click('#vdm-file-comparison-form button[type=submit]');
  const count = await chooseEverySide(page);

  const dropdown = '#vdm-merge__destination-dropdown';
  const choices = await page.$$eval(`${dropdown} option`, (items) => items.map((item) => item.value));
  assert(choices.length > 1, 'le menu de destination de la fusion est vide');
  for (const choice of [...choices].reverse()) {
    await page.selectOption(dropdown, choice);
    assert(await page.$eval(dropdown, (item) => item.value) === choice, `destination « ${choice} » non sélectionnable`);
  }

  if (merge) {
    const answer = page.waitForResponse((response) => response.url().includes('ajax-diff-merge.php'), { timeout: 20000 });
    await page.click('#vdm-merge__button--apply');
    assert(isSimulated(await (await answer).text()), 'la fusion n\'est pas simulée');
    await page.waitForFunction(() => /simulated/i.test(document.querySelector('#vdm-merge__result').innerText), null, { timeout: 10000 });
  }
  await page.verify();
  return `${count} différences, ${choices.length} destinations${merge ? ', fusion simulée' : ', fusion non essayée (elle écrirait vraiment)'}`;
}

async function checkTextCompare (browser, base) {
  const page = await newPage(browser);
  await page.goto(`${base}/diff-viewer/text-compare.html`);
  await page.fill('#old-text', 'un\ndeux\ntrois');
  await page.fill('#new-text', 'un\nDEUX\ntrois');
  await page.click('#compare-btn');
  const count = await chooseEverySide(page);
  await page.verify();
  return `${count} différence`;
}

// ---------------------------------------------------------------------------

async function main () {
  let mode = 'live';
  let ref = 'HEAD';
  for (const argument of process.argv.slice(2)) {
    if (argument === '--local' || argument === '--prepare') {
      mode = argument.slice(2);
    } else if (argument.startsWith('--ref=')) {
      ref = argument.slice(6);
    } else {
      throw new Error(`argument non reconnu : ${argument}`);
    }
  }
  const step = async (title, check) => {
    try {
      const note = await check();
      console.log(`✔ ${title}${note ? `\n    ${note}` : ''}`);
    } catch (error) {
      throw new Error(`${title} : ${error.message}`);
    }
  };

  let server = null;
  let browser = null;
  let base = `https://${HOST}`;
  try {
    if (mode === 'live') {
      await step('Mode démonstration actif, même avec une adresse modifiée', checkDemoMode);
      await step('Version en ligne', () => checkFiles(base, ref));
      await step('Pages', () => checkPages(base));
      await step('Fichiers privés inaccessibles', () => checkPrivate(base));
    } else {
      const directory = mode === 'local' ? ROOT : STAGE;
      assert(fs.existsSync(directory), 'aucun site préparé : lance d\'abord scripts/deploy-site.js');
      server = await startServer(directory);
      base = server.url;
      if (mode === 'prepare') {
        await step('Mode démonstration actif', async () => {
          const response = await fetch(`${base}/api/ajax-diff-merge.php`, { method: 'POST' });
          assert(isSimulated(await response.text()), 'inactif');
        });
      }
    }
    browser = await openBrowser();
    await step('Comparaison de deux fichiers', () => checkFileBrowser(browser, base, mode !== 'local'));
    await step('Comparaison de deux textes', () => checkTextCompare(browser, base));
    console.log('\n✔ Tous les essais sont passés.');
  } finally {
    if (browser) {
      await browser.close();
    }
    if (server) {
      server.stop();
    }
  }
}

main().catch((error) => {
  console.error(`✘ ${error.message}`);
  process.exitCode = 1;
});
