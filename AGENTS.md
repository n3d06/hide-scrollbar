# AGENTS.md

Guidance for AI coding agents working with code in this repository.

Hide Scrollbar is a Manifest V3 browser extension (Chrome, Edge, Firefox) that hides scrollbars on web pages, with per-site Hide/Show rules. Plain JavaScript, no bundler, no runtime dependencies: `src/` loads in Chrome as-is (`chrome://extensions` → Load unpacked → `src/`).

## Commands

```bash
npm test             # dev/test/verify-integrity.js, then node --test "dev/test/unit/*.test.js"
npm run test:browser # builds, then checks the engine in installed browsers (about a minute)
npm run lint         # eslint + prettier --check + tsc (type-check only, checkJs)
npm run format       # prettier --write + eslint --fix
npm run build        # copies src/ to dist/chrome and dist/firefox (or: node dev/build.js firefox)

node --test dev/test/unit/rules.test.js                     # one test file
node --test --test-name-pattern="ruleKey" dev/test/unit/*.test.js  # tests matching a name
node dev/test/verify-integrity.js                                # static checks only
```

CI: `.github/workflows/test.yml` runs lint, test and build on every push to `main` and on pull requests. `.github/workflows/release.yml` is manual only (`workflow_dispatch`): it runs those same checks, then makes a GitHub release. The release computes its own version from `src/manifest.json` plus the run number and writes it into `dist/*/manifest.json` only.

## Architecture

### One engine file

`src/engine.js` is the whole engine: the hiding CSS (a string), settings, rules, the code that runs in web pages and the background. The same file is loaded everywhere and `role()` at its end picks what to start:

- **Web frame** (`startFrame`): hides scrollbars in that document and follows the settings on its own.
- **Background** (`startBackground`): Chrome service worker, or Firefox event page (`/_generated_background_page.html`).
- **Popup / options page**: only publishes the namespaces below.
- **No `chrome.runtime.id`** (Node tests): only publishes the namespaces.

### Scripts share one global scope

There are no modules. `engine.js` and every file in `src/shared/` and `src/features/` is a classic script wrapped in an IIFE that publishes on `globalThis`: `ScrollHideConstants`, `ScrollHideStorage`, `ScrollHideRules` (all from `engine.js`), `ScrollHideI18n`, `ScrollHideHostname`, `ScrollHideRulesFile`, `ScrollHideDom`. Consumers destructure from those globals. Consequences:

- `popup.html` / `options.html` must load `engine.js` before their page script.
- New files must start with `(() => {`. The integrity test enforces this, since a top-level `const` in two files is a SyntaxError.
- Types come from JSDoc plus `dev/globals.d.ts` (`SyncState`, `SiteRules`, the namespace globals), checked by `tsc` with `strictNullChecks`.

### How a page gets hidden

- **At `document_start`**, only where the rules say "hide": the background keeps one registered content script (`scrollhide-engine-N`) per scope from `rulesToScopes`. The engine hides synchronously there, so there is no flash.
- **At `document_idle`**, on every page: the static `content_scripts` entry in the manifest. Where the engine already runs it does nothing (`isCurrent`); elsewhere it reads the settings and then waits for changes, so turning hiding on or off never needs the background.
- **Already-open tabs** get the engine through `executeScript` on install, update and when site access is granted.
- Every frame reads `chrome.storage.sync` itself on start, on `storage.onChanged` and when it returns from the back/forward cache; only the latest read is applied.
- Hiding uses one constructed stylesheet per document, shared through `adoptedStyleSheets` by the document and all its shadow roots (closed ones too). Switching off is `sheet.disabled = true`. While hiding, a `MutationObserver` covers new shadow roots before the next paint and puts the sheet back if the page drops it; `check` (a timer) catches shadow roots attached late to custom elements.
- Firefox needs the sheet and `adoptedStyleSheets` through `wrappedJSObject` (`pageSide`).

### Background and pages

- The background applies changes serially to avoid register/unregister races, in two separate promise queues so slow icons never delay registrations: registrations (`syncRegistrations`, which also drops the ids of older versions) and the per-tab toolbar icon (colored = hiding active, grey = not or no site access).
- The service worker keeps itself awake (`STAY_AWAKE_MS`). Not for its own work: when it sleeps, Chrome closes the extension's process, and starting that again made the popup open about 100 ms later. It costs about 11–14 MB. The Firefox event page may sleep.
- **`popup.html` + `features/popup.js`** and **`options.html` + `features/options.js`** only read and write `chrome.storage.sync`; they never message the background.
- **`shared/boot.js`** runs in `<head>`: it keeps the page hidden until the page script calls `ScrollHideDom.revealPage()` (fallback after 1 s), so a reload has no flash.

### State and rules

- `chrome.storage.sync` holds `{ scrollbarHidden, rules }` (old `theme` and `thinScrollbar` keys may remain and are ignored; the pages follow the system theme). Rules past 7.5 KB continue in `rules1`, `rules2`… (`splitRules`, since one item holds 8 KB), so write rules only through `setSyncValue`, read them through `getSyncState`, and test change events with `changesSettings`. `ScrollHideStorage.normalizeSyncState` is the single reader, so every context agrees on defaults (hiding is on unless explicitly `false`). `migrateLegacySettings` converts the pre-rules `whitelist`/`listMode` format on install.
- The rules part of `engine.js` is pure logic: `sanitizeDomain`/`ruleKey` (a plain rule also covers `www.`; `*.example.com` is a wildcard), `matchingRule`/`resolveHide` (most specific rule wins, otherwise the default), match-pattern generation, `isRestrictedUrl` (lists in `ScrollHideConstants`), and rule import/export.

### i18n

`_locales/<lang>/messages.json` (30 locales, `en` is the reference). HTML uses `data-i18n` / `data-i18n-*` attributes applied by `ScrollHideI18n.applyI18n`; JS uses `getMessage('key')`; manifests use `__MSG_key__`. A string change means editing every locale: `verify-integrity.js` fails on missing or extra keys, empty messages, placeholder mismatches, and non-`en` values left identical to English.

## Tests

- `dev/test/verify-integrity.js` is static: manifest paths, locale completeness, every i18n key used in HTML/JS/manifests exists, every `$('id')`/`getElementById('id')` in `popup.js`/`options.js` exists in its page, the IIFE wrappers, the single-engine-file layout, the Firefox override, and **`package.json` version must equal `manifest.json` version** (`2.2` == `2.2.0`).
- `dev/test/unit/*.test.js` use `node:test`. `rules.test.js` and `storage.test.js` `require` `src/engine.js` and read the globals. `background.test.js` and `frame.test.js` run it in a `vm` context in the background and web-frame roles, against the in-memory fakes in `dev/test/helpers/fake-browser.js`.
- `dev/test/browser/` (`npm run test:browser`) loads `dist/` into real headless browsers with throwaway profiles and measures scrollbar widths: `chromium.js` over the DevTools pipe, `firefox.js` over WebDriver BiDi, against the local pages in `pages.js`. It finds common install paths; set `CHROMIUM_BIN` / `FIREFOX_BIN` for others.

## Shift left

Catch problems while writing the change: CI only runs after a push, and never runs the browser checks.

- While iterating, run the narrowest check that covers the edit (one test file, `--test-name-pattern`, or `verify-integrity.js` for HTML/i18n/manifest edits).
- After changing `engine.js` or a manifest, also run `npm run test:browser`: the fakes cannot show a flash, a slow page or a browser difference.
- Before calling a change done, run `npm run lint` and `npm test`, and fix every failure, including ones in files you did not touch.
- Write or update tests in the same change: pure logic in `rules.test.js` / `storage.test.js`, background behavior in `background.test.js` and in-page behavior in `frame.test.js` with `fake-browser.js` (extend the fake rather than skipping the test).
- When a mistake could be caught statically (a missing id, key, path or load-order entry), add the check to `verify-integrity.js` instead of relying on review.
- A user-facing string change edits all 30 locales in the same change.

## Notes

- `src/manifest.firefox.json` is a shallow override merged by `dev/build.js`: each top-level key replaces the base value entirely. `minimum_chrome_version` (119, for `matchOriginAsFallback`) is left out of the Firefox build.
- The popup and options pages use the bundled Inter variable font (`assets/fonts/Inter/`, SIL OFL, license alongside), declared in `tokens.css`, so text sits the same on every OS. Decoding the whole font took about a third of the popup's opening time, so `InterLatin.woff2` (preloaded) and `InterCyrillicGreek.woff2` are subsets of `InterVariable.woff2` made with the `subset-font` npm package (weight and optical-size axes kept; features `calt ccmp clig kern liga locl mark mkmk rlig rclt rvrn tnum`). `InterVariable.woff2` only loads for other characters. The `unicode-range` values must not overlap; after enabling another font feature in CSS, make the subsets again.
- Page icons are Font Awesome 4.7 symbols (as in uBlock Origin) in `assets/fontawesome/fontawesome-defs.svg`, used as `<svg class="fa-icon"><use href="…#id"></use></svg>`. Add a new icon by copying its `<symbol>` into that file; `verify-integrity.js` checks every `#id` exists.
- `src/vendor/` holds third-party code kept as published (lint, Prettier and `tsc` skip it), each with its license next to it. `punycode.js` (v2.3.1, MIT) is only wrapped to set `globalThis.punycode`; `shared/hostname.js` uses it to show internationalized domains in Unicode, and the popup loads it before `features/popup.js`.
- The project is GPL-3.0-or-later (`LICENSE`, copied into each build as `LICENSE.txt`), so code from uBlock Origin may be used: keep its copyright notice, name the source file and state what changed, as in `src/shared/hostname.js`. That file keeps the `xn--` form of names made only of Cyrillic letters that look Latin; `shared/rules-file.js`, also from uBlock, merges an imported file into the rules editor and dates the exported one.
- The rules editor on the Options page is CodeMirror 6 from uBlock Origin Lite's bundle (`vendor/codemirror/cm6.bundle.ubol.min.js` from `gorhill/codemirror-ubol`, MIT, both licenses alongside), which exposes the `cm6` global (typed in `dev/globals.d.ts`). `options.html` loads it before `features/options.js`; style it through `.code-editor .cm-*` in `options.css`, and replace the file as published rather than editing it.
- `dev/` holds everything that is not shipped: build script, ESLint config, global types, tests.
- `dist/` and `.claude/` are git-ignored. `CLAUDE.md` only imports this file, so edit `AGENTS.md`.
- Code style: Prettier with single quotes and `printWidth: 120` (the `prettier` key in `package.json`). Keep comments to a minimum. `catch (_) {}` is the convention for errors ignored on purpose.
