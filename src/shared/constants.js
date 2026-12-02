(() => {
  /** @type {Theme[]} */
  const THEMES = ['system', 'light', 'dark'];

  // exclude: hide everywhere except listed sites; include: hide only on listed sites
  /** @type {ListMode[]} */
  const LIST_MODES = ['exclude', 'include'];

  /** @type {SyncState} */
  const DEFAULT_SYNC_STATE = {
    scrollbarHidden: true,
    whitelist: [],
    listMode: 'exclude',
    theme: 'system',
  };

  const ScrollHideConstants = {
    BACKUP_FILENAME: 'scrollhide-backup.json',
    CSS_FILE: 'assets/styles/hide-scrollbar.css',
    // Custom property set by CSS_FILE; present in a frame once the stylesheet is applied
    CSS_MARKER: '--scrollhide-css',
    DEFAULT_SYNC_STATE,
    LIST_MODES,
    // Toolbar icons: colored while hiding is active, grey otherwise
    ICONS: {
      active: {
        16: '/assets/icons/icon16.png',
        32: '/assets/icons/icon32.png',
        48: '/assets/icons/icon48.png',
        128: '/assets/icons/icon128.png',
      },
      inactive: {
        16: '/assets/icons/icon16-off.png',
        32: '/assets/icons/icon32-off.png',
        48: '/assets/icons/icon48-off.png',
        128: '/assets/icons/icon128-off.png',
      },
    },
    // Pages where the browser blocks all extensions (CSS can't be injected).
    // Chrome has no official list; this follows Chromium source + Firefox's
    // extensions.webextensions.restrictedDomains pref.
    RESTRICTED_PROTOCOLS: [
      'about:',
      'chrome:',
      'chrome-extension:',
      'chrome-search:',
      'chrome-untrusted:',
      'devtools:',
      'edge:',
      'moz-extension:',
      'resource:',
      'view-source:',
    ],
    RESTRICTED_HOSTS: [
      // Chrome Web Store
      'chromewebstore.google.com',
      // Mozilla (Firefox restrictedDomains)
      'accounts-static.cdn.mozilla.net',
      'accounts.firefox.com',
      'addons.cdn.mozilla.net',
      'addons.mozilla.org',
      'api.accounts.firefox.com',
      'content.cdn.mozilla.net',
      'discovery.addons.mozilla.org',
      'install.mozilla.org',
      'oauth.accounts.firefox.com',
      'profile.accounts.firefox.com',
      'support.mozilla.org',
      'sync.services.mozilla.com',
    ],
    // host + path prefix, for stores that live under a shared domain
    RESTRICTED_PATHS: ['chrome.google.com/webstore', 'microsoftedge.microsoft.com/addons'],
    THEMES,
    OFF_ATTR: 'data-scrollhide-off',
    SCRIPT_ID: 'scrollhide-css',
    STYLE_ID: 'hide-scrollbar-style', // legacy <style> id (before 2.2), removed on update
  };

  // Global assignment for the service worker & HTML script tags
  globalThis.ScrollHideConstants = ScrollHideConstants;
})();
