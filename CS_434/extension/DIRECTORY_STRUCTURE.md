# Directory Structure

This document describes the organization of the Chrome extension codebase.

## Root Structure

```
extension/
├── icons/                  # Extension icons
│   ├── icon-background.png
│   └── icon_128.png
├── _locales/               # Internationalization (i18n) files
│   └── en/
│       └── messages.json
├── content_scripts/        # Scripts injected into web pages
│   ├── autofill.js         # Detects login forms and offers credential autofill
│   └── README.md
├── options/                # Options/settings page
│   ├── options.html
│   ├── options.css
│   └── options.js
├── popup/                  # Extension popup UI
│   ├── popup.html
│   ├── popup.css
│   └── popup.js
├── src/                    # Core extension logic
│   ├── background.js       # Service worker (background script)
│   ├── generator.js        # Password generation logic
│   ├── strength.js         # Password strength assessment
│   ├── leakedCheck.js      # Leaked password checking
│   ├── masterAuth.js       # Vault session management (lock/unlock/auto-lock)
│   ├── vault.js            # Vault crypto operations (key derivation, storage)
│   ├── common_passwords.js # Common password blocklist
│   ├── dictionary.json     # Word bank for passphrase generation
│   ├── sql-wasm.js         # SQLite WebAssembly bindings
│   ├── sql-wasm.wasm       # SQLite WebAssembly binary
│   └── uiModel.js          # UI model and word bank utilities
├── vault/                  # Vault management page
│   ├── vault.html
│   ├── vault.css
│   ├── vault.js
│   └── vaultStorage.js     # Vault database operations
├── tests/                  # Test files
│   ├── passphrase_generation_test.js
│   ├── random_generation_test.js
│   ├── run_test.sh
│   ├── clear_script.sh
│   └── README.md
└── manifest.json           # Extension manifest

```

## Directory Descriptions

### `icons/`
Contains the extension icons in various sizes required by Chrome:
- `icon16.png` - Toolbar icon
- `icon48.png` - Extension management page
- `icon128.png` - Chrome Web Store

### `_locales/`
Internationalization support. Each language has its own subdirectory with a `messages.json` file containing translated strings.

### `content_scripts/`
Scripts that run in the context of web pages.
- **autofill.js**: Detects login forms on any page and injects a button to fill credentials from the vault.

### `options/`
The extension's options/settings page that users can access via right-click → Options or chrome://extensions.

### `popup/`
The main UI that appears when users click the extension icon. Contains:
- Password generation interface
- Password strength testing interface

### `src/`
Core business logic separated from UI:
- **background.js**: Service worker — handles all message routing between pages
- **generator.js**: Password generation algorithms (passphrase and random modes)
- **strength.js**: Password strength assessment and scoring
- **leakedCheck.js**: Integration with leaked password databases
- **masterAuth.js**: In-memory vault session (lock/unlock/auto-lock timer)
- **vault.js**: Crypto operations — key derivation, verify token, credential encryption
- **common_passwords.js**: Blocklist of extremely common passwords
- **dictionary.json**: Word bank used for passphrase generation
- **uiModel.js**: Word bank utilities and UI helpers

### `vault/`
The full-page vault management UI:
- **vault.html / vault.css / vault.js**: Vault UI (lock screen, setup screen, entries list)
- **vaultStorage.js**: SQLite-backed CRUD operations for stored credentials

### `tests/`
Test files for password generation logic.

## File Organization Principles

1. **Separation of Concerns**: UI code (popup/, options/) is separate from business logic (src/)
2. **Modularity**: Each feature has its own module in `src/`
3. **Scalability**: Directory structure supports future growth (content scripts, tests, i18n)
4. **Chrome Extension Standards**: Follows Chrome extension best practices and conventions
