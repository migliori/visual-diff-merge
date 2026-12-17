# Change Log

All notable changes to the "visual-diff-merge" library will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.3] — 2026-12-17

### Changed
- **Lighter Composer package** (about 3.6 MB instead of 12.6 MB): source maps, documentation, icons, JavaScript/SCSS sources and build tools are no longer included in the archive. `api/`, `php/`, `diff-viewer/` and the compiled `dist/` JavaScript and CSS files are still shipped, and everything remains available in the Git repository.
- Development tools only: `basic-ftp` and `playwright-core` added to publish and test the demo site.

### Fixed
- **`php` requirement in `composer.json`**: now `^7.4 || ^8.0` instead of `>=7.2 || ^8.0`. The `league/mime-type-detection` dependency already required PHP 7.4, so the package could never be installed on PHP 7.2 or 7.3.
- **Client-side debug mode** is now off by default in `api/config.php` (`javascript.debug`). It had been shipped enabled since 1.0.0 and filled the browser console.
- SCSS source maps now use relative paths.

## [1.0.2] — 2026-09-30

### Fixed
- **Merge destination dropdown empty (detached node)**: `MergeUIController.populateMergeDestinations()` now re-resolves the live `#vdm-merge__destination-dropdown` node from the DOM before populating options. Previously the reference captured in `initialize()` could become detached when `BrowserUIManager.generateMergeControls()` (re)built the merge controls, so all destination options were written into a dead node and the dropdown rendered empty. Changing the merge destination was impossible; the default (`new`) still worked by accident.

## [1.0.1] — 2026-09-30

### Fixed
- Resilient autoloader for composer deployments (api).

## [1.0.0] — 2026-09-30

### Added
- `Config::loadArray()` and `Config::setConfigPath()` for composer integrations.
