# AGENTS.md

Guidance for AI coding agents working with code in this repository.

Hide Scrollbar is a Manifest V3 browser extension (Chrome, Edge, Firefox) that hides scrollbars by injecting a stylesheet, with per-site Hide/Show rules. Plain JavaScript, no bundler, no runtime dependencies: `src/` loads in Chrome as-is (`chrome://extensions` → Load unpacked → `src/`).

## Commands

```bash
npm test             # dev/test/verify-integrity.js, then node --test "dev/test/unit/*.test.js"
npm run lint         # eslint + prettier --check + tsc (type-check only, checkJs)
npm run format       # prettier --write + eslint --fix
npm run build        # copies src/ to dist/chrome and dist/firefox (or: node dev/build.js firefox)

node --test dev/test/unit/rules.test.js                     # one test file
node --test --test-name-pattern="ruleKey" dev/test/unit/*.test.js  # tests matching a name
node dev/test/verify-integrity.js                                # static checks only
```

CI (`.github/workflows/release.yml`) is manual only (`workflow_dispatch`): lint, test, build, then a GitHub release. The release computes its own version from `src/manifest.json` plus the run number and writes it into `dist/*/manifest.json` only.

## Architecture

### Scripts share one global scope

There are no modules. Every file in `src/shared/` and `src/features/` is a classic script wrapped in an IIFE that publishes one namespace on `globalThis`: `ScrollHideConstants`, `ScrollHideStorage`, `ScrollHideRules`, `ScrollHideI18n`, `ScrollHideDom`. Consumers destructure from those globals. Consequences:

- Load order matters: `constants.js` → `storage.js` → `rules.js` before any consumer. It is repeated in three places that must stay in sync: the `<script>` tags at the end of `popup.html` / `options.html`, `importScripts(...)` at the top of `entries/background.js` (Chrome service worker), and `background.scripts` in `manifest.firefox.json` (Firefox event page, which must list `entries/background.js` last).
- New files in `shared/` or `features/` must start with `(() => {`. The integrity test enforces this, since a top-level `const` in two files is a SyntaxError.
- Types come from JSDoc plus `dev/globals.d.ts` (`SyncState`, `SiteRules`, the namespace globals), checked by `tsc` with `strictNullChecks`.

### Contexts

- **`entries/background.js`** (service worker / event page) owns all hiding. On any state change, `applyState` runs serially through an `enqueue` promise queue to avoid register/unregister races:
  1. `syncRegisteredCss`: keeps `chrome.scripting` registered content scripts (CSS only, `assets/styles/hide-scrollbar.css`, `document_start`, all frames) in line with the rules. `SCRIPT_ID` covers the default "hide everywhere"; `SCRIPT_ID-N` cover groups of "hide" rules from `rulesToScopes`; Existing registrations are updated in place, and any other id of ours (such as the removed thin scrollbar's `scrollhide-thin-css`) is unregistered.
  2. `syncOpenTabs`: for already-open tabs, runs `applyInFrame` (from `rules.js`) in every frame to toggle the `OFF_ATTR` attribute, and inserts the stylesheet only into frames that lack it. It also runs for one tab when that tab finishes loading, since a page restored from the back/forward cache keeps its old attributes. A frame is detected as already styled through the `CSS_MARKER` custom property that the stylesheet sets on `:root`.
  3. Per-tab toolbar icon (colored = hiding active, grey = not or no site access).
- **`popup.html` + `features/popup.js`** and **`options.html` + `features/options.js`** only read and write `chrome.storage.sync`. The background reacts through `storage.onChanged`, so pages never message the background.
- **`shared/boot.js`** runs in `<head>`: it keeps the page hidden until the page script calls `ScrollHideDom.revealPage()` (fallback after 1 s), so a reload has no flash.

### State and rules

- `chrome.storage.sync` holds `{ scrollbarHidden, rules }` (old `theme` and `thinScrollbar` keys may remain and are ignored; the pages follow the system theme). `ScrollHideStorage.normalizeSyncState` is the single reader, so every context agrees on defaults (hiding is on unless explicitly `false`). `migrateLegacySettings` converts the pre-rules `whitelist`/`listMode` format on install.
- `features/rules.js` is the pure rule logic: `sanitizeDomain`/`ruleKey` (a plain rule also covers `www.`; `*.example.com` is a wildcard), `matchingRule`/`resolveHide` (most specific rule wins, otherwise the default), match-pattern generation, `isRestrictedUrl` (lists in `constants.js`), and rule import/export.

### i18n

`_locales/<lang>/messages.json` (30 locales, `en` is the reference). HTML uses `data-i18n` / `data-i18n-*` attributes applied by `ScrollHideI18n.applyI18n`; JS uses `getMessage('key')`; manifests use `__MSG_key__`. A string change means editing every locale: `verify-integrity.js` fails on missing or extra keys, empty messages, placeholder mismatches, and non-`en` values left identical to English.

## Tests

- `dev/test/verify-integrity.js` is static: manifest paths, locale completeness, every i18n key used in HTML/JS/manifests exists, every `$('id')`/`getElementById('id')` in `popup.js`/`options.js` exists in its page, the IIFE wrappers, the `CSS_MARKER` in the stylesheet, the Firefox override, and **`package.json` version must equal `manifest.json` version** (`2.2` == `2.2.0`).
- `dev/test/unit/*.test.js` use `node:test`. `rules.test.js` and `storage.test.js` `require` the real `src/` scripts and read the globals. `background.test.js` runs `background.js` in a `vm` context against `dev/test/helpers/fake-browser.js`, an in-memory `chrome.*` fake that records `setIcon`/`insertCSS`/`executeScript`/registration calls and models tabs and frames.

## Shift left

Catch problems while writing the change, not at release: CI runs only on a manual release, so nothing else checks a commit.

- While iterating, run the narrowest check that covers the edit (one test file, `--test-name-pattern`, or `verify-integrity.js` for HTML/i18n/manifest edits).
- Before calling a change done, run `npm run lint` and `npm test`, and fix every failure, including ones in files you did not touch.
- Write or update tests in the same change: pure logic in `rules.test.js` / `storage.test.js`, background behavior in `background.test.js` with `fake-browser.js` (extend the fake rather than skipping the test).
- When a mistake could be caught statically (a missing id, key, path or load-order entry), add the check to `verify-integrity.js` instead of relying on review.
- A user-facing string change edits all 30 locales in the same change.

## Notes

- `src/manifest.firefox.json` is a shallow override merged by `dev/build.js`: each top-level key replaces the base value entirely.
- The popup and options pages use the bundled Inter variable font (`assets/fonts/Inter/`, SIL OFL, license alongside), declared in `tokens.css`, so text sits the same on every OS.
- Page icons are Font Awesome 4.7 symbols (as in uBlock Origin) in `assets/fontawesome/fontawesome-defs.svg`, used as `<svg class="fa-icon"><use href="…#id"></use></svg>`. Add a new icon by copying its `<symbol>` into that file; `verify-integrity.js` checks every `#id` exists.
- `src/vendor/` holds third-party code kept as published (lint, Prettier and `tsc` skip it), each with its license next to it. `punycode.js` (v2.3.1, MIT) is only wrapped to set `globalThis.punycode`; the popup uses it to show internationalized domains in Unicode and loads it before `features/popup.js`.
- The rules editor on the Options page is CodeMirror 6 from uBlock Origin Lite's bundle (`vendor/codemirror/cm6.bundle.ubol.min.js` from `gorhill/codemirror-ubol`, MIT, both licenses alongside), which exposes the `cm6` global (typed in `dev/globals.d.ts`). `options.html` loads it before `features/options.js`; style it through `.code-editor .cm-*` in `options.css`, and replace the file as published rather than editing it.
- `dev/` holds everything that is not shipped: build script, ESLint config, global types, tests.
- `dist/` and `.claude/` are git-ignored. `CLAUDE.md` only imports this file, so edit `AGENTS.md`.
- Code style: Prettier with single quotes and `printWidth: 120` (the `prettier` key in `package.json`). Keep comments to a minimum. `catch (_) {}` is the convention for errors ignored on purpose.
