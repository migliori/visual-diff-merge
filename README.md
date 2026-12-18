# Visual Diff Merge

[![Version](https://img.shields.io/github/package-json/v/migliori/visual-diff-merge)](https://github.com/migliori/visual-diff-merge)
[![Packagist Version](https://img.shields.io/packagist/v/migliori/visual-diff-merge)](https://packagist.org/packages/migliori/visual-diff-merge)
[![Packagist Downloads](https://img.shields.io/packagist/dt/migliori/visual-diff-merge)](https://packagist.org/packages/migliori/visual-diff-merge)
[![License](https://img.shields.io/github/license/migliori/visual-diff-merge)](https://github.com/migliori/visual-diff-merge/blob/main/LICENSE)
[![Commits](https://img.shields.io/github/commit-activity/m/migliori/visual-diff-merge)](https://github.com/migliori/visual-diff-merge/commits/main)
[![Contributors](https://img.shields.io/github/contributors/migliori/visual-diff-merge)](https://github.com/migliori/visual-diff-merge/graphs/contributors)
[![Issues](https://img.shields.io/github/issues/migliori/visual-diff-merge)](https://github.com/migliori/visual-diff-merge/issues)

**Visual Diff Merge compares two files or texts side by side in the browser and lets you merge the changes you pick.** It is a free, open source (GPL-3.0) diff and merge tool written in PHP and JavaScript, with syntax highlighting for about 180 languages, and a Composer package you can embed in your own PHP application.

**🔥 [Try the live demo](https://visual-diff-merge.miglisoft.com)**: paste two texts, upload two files or compare two URLs. No sign-up, nothing to install.

![Visual Diff Merge: two versions of a JavaScript file side by side, clicking the changes to keep](https://raw.githubusercontent.com/migliori/visual-diff-merge/main/docs/images/screenshots/demo.gif)

**What it is for**

- **Embed a compare-and-merge screen in a PHP app**: admin panels, CMS back offices, code generators that regenerate files users have edited by hand.
- **Compare and merge without Git**: click each change to keep the left or the right version, preview the result, then save, copy or download it.
- **Quick online diff**: compare two snippets, two local files or two URLs with syntax highlighting (HTML, Twig, PHP, JavaScript, TypeScript, JSON, Python, Ruby, Java, C#, CSS, XML, YAML, Markdown, SQL and many more).

It is a two-way compare-and-merge tool: there is no three-way merge with a common ancestor.

## 🚀 Features

- **Side-by-side comparison** of files with syntax highlighting
- **Interactive merge** capability to select changes from either version
- **Multiple comparison modes**:
  - **File Browser**: Compare files from a server directory
  - **File Upload**: Upload and compare two local files
  - **Text Compare**: Paste code snippets directly for comparison
  - **URL Compare**: Compare content from two URLs
- **Syntax highlighting** powered by highlight.js with support for over 180 programming languages
- **Private by design** in the Text Compare and File Upload modes: the diff is computed in memory, nothing is written on the server
- **Composer package** (`migliori/visual-diff-merge`, PHP 7.4+), configurable from your own code with `Config::loadArray()`
- **Responsive design** that works on desktop and tablet devices
- **Customizable themes** with both dark and light modes
- **Language internationalization** support

## 🏁 Quick Start

### Option 1: Use Online Version

Visit **[visual-diff-merge.miglisoft.com](https://visual-diff-merge.miglisoft.com)** to use the tool immediately:
- Upload your files
- Paste code snippets
- Compare content from URLs
- (Note: File Browser mode has limited functionality in the online version)

### Option 2: Install with Composer (recommended)

The fastest way to use Visual Diff Merge in your own PHP project:

```bash
composer require migliori/visual-diff-merge
```

This installs the PHP classes (`VisualDiffMerge\` namespace, PSR-4) and the ready-to-use
frontend assets under `vendor/migliori/visual-diff-merge/dist/`.

Minimal integration example:

```php
require_once __DIR__ . '/vendor/autoload.php';

use VisualDiffMerge\Config;

// Inject host configuration BEFORE any Config::get() / init() call
Config::loadArray([
    'php' => [
        'security' => [
            'allowedDirectories' => ['/absolute/path/to/dir-a', '/absolute/path/to/dir-b'],
        ],
    ],
    'javascript' => [
        'apiBaseUrl' => '/vendor/migliori/visual-diff-merge/api/',
        'lang'       => 'en',
    ],
]);
```

Then load the assets from the vendor directory and initialize the JS component, e.g. in File
Browser mode (only `api/` and `dist/` need to be web-accessible):

```html
<script>
window.diffConfig = {
    apiBaseUrl: '/vendor/migliori/visual-diff-merge/api/',
    lang: 'en'
};
</script>
<script src="/vendor/migliori/visual-diff-merge/dist/diff-viewer.min.js"></script>
<script src="/vendor/migliori/visual-diff-merge/dist/file-browser.min.js"></script>
<script>
window.fileBrowserManager = new FileBrowserManager();
</script>
```

> **Note:** since `api/config.php` lives inside `vendor/` and is not editable, use
> `Config::loadArray()` (or `Config::setConfigPath()` pointing to a host-managed file) to supply
> your settings. Host values passed to `Config::loadArray()` always win over defaults.

### Option 3: Self-hosted from Source

Visual Diff Merge is a client-server application that requires both PHP backend and JavaScript frontend:

1. Download or clone the repository
2. Configure your PHP environment (see [Installation](#installation))
3. Copy `api/config.example.php` to `api/config.php` and adjust settings
4. Access one of the example files through a web server:
   - `diff-viewer/file-browser.php` - Browse and compare server files
   - `diff-viewer/file-upload.html` - Upload local files to compare
   - `diff-viewer/text-compare.html` - Compare text/code snippets
   - `diff-viewer/url-compare.html` - Compare content from URLs

## 📸 Screenshots

### File Browser Mode
![File Browser Mode](docs/images/screenshots/file-browser.png)

### File Upload Mode
![File Upload Mode](docs/images/screenshots/file-upload.png)

### Text Compare Mode
![Text Compare Mode](docs/images/screenshots/text-compare.png)

### URL Compare Mode
![URL Compare Mode](docs/images/screenshots/url-compare.png)

## 🔧 Installation

### Prerequisites

- PHP 7.4 or higher
- Web server (Apache, Nginx, etc.)
- Node.js 14.x or higher (for development only)
- npm 6.x or higher (for development only)

### Server Setup

1. Clone the repository:
   ```bash
   git clone https://github.com/migliori/visual-diff-merge.git
   cd visual-diff-merge
   ```

2. Install PHP dependencies:
   ```bash
   composer install
   ```

3. Configure the project:
   - Copy `api/config.example.php` to `api/config.php`
   - Modify configuration options as needed (see [Configuration](#configuration))

4. Set up your web server to serve the project directory
   - Ensure PHP is properly configured
   - Make sure the `api` directory is accessible

## 📋 Usage Modes

Visual Diff Merge offers four distinct usage modes, each requiring specific files and setup:

### 1. File Browser Mode
- **Required Files**:
  - `file-browser.php`
  - `file-browser.min.js`
- **Description**: Browse files on the server and select two for comparison
- **Example**: `diff-viewer/file-browser.php`

### 2. File Upload Mode
- **Required Files**:
  - `file-upload.html`
  - `file-upload.min.js`
- **Description**: Pick two files from your local machine and compare them
- **Example**: `diff-viewer/file-upload.html`
- **Privacy and limits**:
  - The files are read in the browser. Only their text content is sent to `api/diff-processor.php`, which computes the diff in memory and returns it. **Nothing is written to disk on the server.**
  - Saving to the server is not available in this mode: copy or download the merged result from the browser.
  - The content travels in a JSON request body, so the maximum size is set by PHP's `post_max_size` (not `upload_max_filesize`). Large files may also need a higher `memory_limit`.
  - Content that looks minified is beautified before the diff, for `js`, `css`, `html`, `php` and `json` files only. Other files are compared as they are.

### 3. Text Compare Mode
- **Required Files**:
  - `text-compare.html`
  - `text-compare.min.js`
- **Description**: Enter or paste code snippets to compare
- **Example**: `diff-viewer/text-compare.html`

### 4. URL Compare Mode
- **Required Files**:
  - `url-compare.html`
  - `url-compare.min.js`
- **Description**: Enter URLs to fetch and compare content
- **Example**: `diff-viewer/url-compare.html`
- **Allowed URLs**: the server only fetches `http` and `https` URLs that resolve to public addresses. Local files (`file://`), PHP streams (`php://`, `data:`...) and private or reserved addresses (`localhost`, `10.x`, `192.168.x`, cloud metadata endpoints...) are refused, and each redirect is checked the same way. To compare pages on your own network, set `php.security.allowPrivateUrls` to `true`, never on a public site.

Each mode uses a specific manager component to handle its unique workflow before initializing the core DiffViewer component.

## ⚙️ Configuration

Visual Diff Merge uses a PHP configuration file to control both server and client behavior:

### Main Configuration File
- Location: `api/config.php` (copy from `api/config.example.php`)
- Controls both PHP (server-side) and JavaScript (client-side) settings
- If no custom configuration file is created, the tool will use default settings as detailed in the documentation

### Key Configuration Options

#### PHP Settings
```php
'php' => [
    'debug' => [
        'enabled' => true,  // Enable server-side debugging
        'logLevel' => 3,    // Log verbosity level (1-3)
        'logFile' => 'debug-php-diff.log'  // Log filename
    ],
    'diff' => [
        'contextLines' => 3,  // Number of context lines around changes
        'ignoreWhitespace' => false,  // Ignore whitespace in comparisons
        'ignoreCase' => false  // Ignore case in comparisons
    ],
    'security' => [
        'csrfProtection' => true,
        // The only directories the API reads or writes. Any file path sent by the
        // browser outside these directories is refused. Empty = application root.
        'allowedDirectories' => [],
        // Let URL Compare reach private network addresses (default: false)
        'allowPrivateUrls' => false
    ],
    // Path configurations, etc.
]
```

#### JavaScript Settings
```php
'javascript' => [
    'lang' => 'en',  // Default UI language
    'debug' => false,  // Enable client-side debugging
    'logLevel' => 2,   // Client-side log verbosity level
    'theme' => [
        'defaultFamily' => 'atom-one',  // Syntax highlighting theme
        'defaultMode' => 'dark',  // Light or dark mode
        'showSelector' => true  // Show theme selector in UI
    ],
    // UI class customizations, translations, etc.
]
```

For complete configuration options, see the [Configuration Documentation](https://visual-diff-merge.miglisoft.com/docs/installation.html).

## 🏗️ Architecture

Visual Diff Merge follows a client-server architecture:

1. **Backend (PHP)**:
   - Processes diff calculations via the `DiffViewer` PHP class
   - Provides API endpoints for file access and diff processing
   - Manages security and file system access

2. **Frontend (JavaScript)**:
   - Mode-specific manager components handle UI interactions
   - Core `DiffViewer` component displays and manages diffs
   - Theme system provides syntax highlighting and UI theme options

See the [Architecture Documentation](https://visual-diff-merge.miglisoft.com/docs/architecture.html) for more details.

## 👨‍💻 Development

### Building from Source

If you want to modify the source code:

1. Install Node.js dependencies:
   ```bash
   npm install
   ```

2. Development mode with auto-rebuild:
   ```bash
   npm run dev
   ```

3. Build for production:
   ```bash
   npm run build
   ```

### Directory Structure

- `src/` — Source JavaScript files
  - `components/` — Core components including DiffViewer
  - `utils/` — Utility functions
- `php/` — PHP classes for backend processing
- `api/` — PHP API endpoints
- `dist/` — Compiled JavaScript files (generated)
- `diff-viewer/` — Visual Diff Merge implementations
- `docs/` — Documentation

## 🤝 Contributing

Contributions are welcome! Please feel free to submit a Pull Request.

1. Fork the repository
2. Create your feature branch (`git checkout -b feature/amazing-feature`)
3. Commit your changes (`git commit -m 'Add some amazing feature'`)
4. Push to the branch (`git push origin feature/amazing-feature`)
5. Open a Pull Request

## 📱 Browser Compatibility

- **Fully supported**: Chrome, Firefox, Safari, Edge (latest versions)
- **Partial support**: Internet Explorer 11
- **Mobile**: Works best on tablets; limited functionality on smartphones

## 📄 License

This project is licensed under the **GNU General Public License v3.0 or later** - see the [LICENSE](LICENSE) file for details.

## 👏 Acknowledgements

- [highlight.js](https://highlightjs.org/) for syntax highlighting
- [sebastian/diff](https://github.com/sebastianbergmann/diff) for the diff generation

---
📚 **Documentation**: [visual-diff-merge.miglisoft.com/docs/](https://visual-diff-merge.miglisoft.com/docs/) ([FAQ](https://visual-diff-merge.miglisoft.com/docs/#faq))
🌐 **Website**: [visual-diff-merge.miglisoft.com](https://visual-diff-merge.miglisoft.com)
💬 **Issues**: [GitHub Issues](https://github.com/migliori/visual-diff-merge/issues)
