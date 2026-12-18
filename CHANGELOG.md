# Change Log

All notable changes to the "visual-diff-merge" library will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.5] — 2026-12-18

### Security
- **Server paths sent to the browser**: `api/get-file-content.php` returned the absolute path of the file in `path`, and `api/ajax-diff-merge.php` returned the absolute path of a new `-merged` file in `newFilePath` (and in each entry of `results`). Both now contain the file name only. The bundled JavaScript does not read these fields. The "Unable to read old/new file" messages of `DiffViewer::compareFiles()`, which `api/diff-processor.php` can return, and the "File not found" message of `FileBrowser::getFileContent()` also give the file name only.

### Fixed
- **The merged file lost its final line break**: both files ended with a line break, the merged file did not. `DiffViewer::compareContent()` now adds `oldEndsWithNewline` and `newEndsWithNewline` to the diff data, and the merge (`src/components/chunks/MergeContentGenerator.js`) ends the file like the file its last line comes from. Windows line endings (CRLF) are kept.
- **`DiffViewer::generateMergedContent()`** (PHP) left out the lines common to both files and raised "Undefined array key chunkId" warnings. It now builds the merged content like the JavaScript merge, final line break included. The bundled pages do not call it.

### Documentation
- Installation page: `javascript.apiEndpoint` is no longer described as legacy. The merge step still uses it: an application that serves the API through its own relay files must set it to the same value as `apiBaseUrl`.

## [1.0.4] — 2026-12-18

### Security
- **Arbitrary file read through `api/diff-processor.php`**: the endpoint read any file path sent by the browser (`old`/`new` → `server_path` and `path`) without checking `php.security.allowedDirectories`. Anyone able to reach the API, including on the public demo site, could read files readable by the web server. Every `server_path` and `path` of a `file` comparison is now checked with `Security::isPathAllowed()`, before any filesystem call; a path outside the allowed directories, or that uses a stream wrapper (`php://`, `phar://`, `file://`...), is refused with `{"success": false, "error": "Access denied: Path is outside allowed directories"}`. Host applications that turn reference IDs into real paths inside their allowed directories (such as PHP CRUD Generator) are not affected.
- **Local file read and server-side request forgery (SSRF) through URL comparisons**: `api/get-url-content.php` accepted `file://` URLs, and the URL modes of `api/diff-processor.php` (`DiffViewer::compareUrls()`) accepted any stream. Both now go through the new `Security::fetchRemoteUrl()`: `http` and `https` only, no credentials in the URL, every address of the host must be public (private, loopback, link-local, carrier-grade NAT, multicast and reserved ranges are refused, IPv4 and IPv6), the request is sent to the address that was checked, redirects are followed by hand and each one is checked again (5 at most), and responses are limited to 10 MB. Set the new `php.security.allowPrivateUrls` option to `true` to compare pages on a private network. The URL + text mode no longer builds `data:` URLs internally.
- **`Security::isPathAllowed()` accepted sibling directories**: with `/var/www/files` allowed, `/var/www/files-private` passed the prefix test. The path must now be the allowed directory itself or lie inside it (case-insensitive on Windows).

### Changed
- **`composer.json`**: clearer `description`, plus `keywords`, `homepage` and `support` links, used by the Packagist search. No change to the requirements.
- **Example pages in `diff-viewer/`**: descriptive titles, headings and short introductions; Open Graph and Twitter Card images; `og:url` now points to the clean demo URLs; richer JSON-LD (`SoftwareApplication` on the home page, `WebApplication` on each mode page). The "Visual Diff Merge" link of the top bar is now "Home" and points to `./` (the URL Compare page pointed to a missing `/app/`). Element IDs and scripts are unchanged.
- **`favicon.svg`** is 12 KB instead of 1.4 MB: it embedded a 1024 × 1024 PNG and was downloaded by every page.

### Fixed
- **Raw translation keys in the Text Compare, URL Compare and File Upload modes**: after a comparison, buttons and dialogs showed `checkAll`, `unresolvedConflicts`, `continueResolving`, `mergeAnyway`... instead of their labels. `DiffConfigManager.setDiffConfigSafe()` (`src/utils/DiffConfigManager.js`) replaced `window.diffConfig` with the API response, which carries `lang` and `translations` only inside `config`, so the viewer (a separate bundle, with its own `TranslationManager`) found no translations. `lang` and `translations` are now kept at root level, taken from the response or else from the values already loaded. The File Browser mode was not affected.

### Documentation
- Installation page: the configuration table lists the new `php.security.allowPrivateUrls` option and explains `allowedDirectories`.
- Documentation pages: unique titles and descriptions, canonical URLs, Open Graph images, a "Live demo" link in the navigation, and a **FAQ** on the overview page (with `FAQPage` and `SoftwareSourceCode` JSON-LD).
- README: clearer first sentence and use cases, animated demo, corrected acknowledgement (the diff is computed by sebastian/diff, not PHP-Diff).
- Demo site: `sitemap.xml`, `llms.txt` and an Open Graph image. Like `robots.txt`, they are specific to the demo site and stay out of the repository; `scripts/deploy-site.js` sends them from the local machine.

## [1.0.3] — 2026-12-18

### Changed
- **Lighter Composer package** (about 3.6 MB instead of 12.6 MB): source maps, documentation, icons, JavaScript/SCSS sources and build tools are no longer included in the archive. `api/`, `php/`, `diff-viewer/` and the compiled `dist/` JavaScript and CSS files are still shipped, and everything remains available in the Git repository.
- Development tools only: `basic-ftp` and `playwright-core` added to publish and test the demo site.

### Fixed
- **`php` requirement in `composer.json`**: now `^7.4 || ^8.0` instead of `>=7.2 || ^8.0`. The `league/mime-type-detection` dependency already required PHP 7.4, so the package could never be installed on PHP 7.2 or 7.3.
- **Client-side debug mode** is now off by default in `api/config.php` (`javascript.debug`). It had been shipped enabled since 1.0.0 and filled the browser console.
- SCSS source maps now use relative paths.
- **"Unexpected token '<'" error when comparing files the beautifier does not support** (for example `.txt` files with very long lines): `DiffViewer::compareContent()` printed an HTML warning in front of the API's JSON response, so the browser could not parse it. Beautification is now only attempted for supported extensions (`js`, `css`, `html`, `php`, `json`), nothing is printed, and failures go to `DebugLogger` when debug mode is on. `wasBeautified` is now only `true` when beautification actually succeeded.
- **Auto-detected `apiBaseUrl` broken on Windows** for sites served from the domain root: `dirname()` returned `\`, which gave `http://host\/api/`. Backslashes are now converted to `/`.

### Removed
- Twelve obsolete `dist/diff-viewer-src_*.js` files (and their source maps), left over from development builds. The production build no longer produces them and nothing loads them; the pages only use the minified `dist/*.min.js` and `dist/css/*.min.css` files.

### Documentation
- The File Upload mode documentation (README, usage and architecture pages) now states that no file is stored on the server, that server-side saving is not available in this mode, that the size limit comes from `post_max_size`, and which file types are beautified.

## [1.0.2] — 2026-09-30

### Fixed
- **Merge destination dropdown empty (detached node)**: `MergeUIController.populateMergeDestinations()` now re-resolves the live `#vdm-merge__destination-dropdown` node from the DOM before populating options. Previously the reference captured in `initialize()` could become detached when `BrowserUIManager.generateMergeControls()` (re)built the merge controls, so all destination options were written into a dead node and the dropdown rendered empty. Changing the merge destination was impossible; the default (`new`) still worked by accident.

## [1.0.1] — 2026-09-30

### Fixed
- Resilient autoloader for composer deployments (api).

## [1.0.0] — 2026-09-30

### Added
- `Config::loadArray()` and `Config::setConfigPath()` for composer integrations.
