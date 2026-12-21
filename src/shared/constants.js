(() => {
  /** @type {SyncState} */
  const DEFAULT_SYNC_STATE = {
    scrollbarHidden: true,
    thinScrollbar: true,
    rules: {},
  };

  const ScrollHideConstants = {
    CSS_FILE: 'assets/styles/hide-scrollbar.css',
    CSS_MARKER: '--scrollhide-css',
    DEFAULT_SYNC_STATE,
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
      'chromewebstore.google.com',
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
    RESTRICTED_PATHS: ['chrome.google.com/webstore', 'microsoftedge.microsoft.com/addons'],
    OFF_ATTR: 'data-scrollhide-off',
    SCRIPT_ID: 'scrollhide-css',
    STYLE_ID: 'hide-scrollbar-style',
    THIN_CSS_FILE: 'assets/styles/thin-scrollbar.css',
    THIN_CSS_MARKER: '--scrollhide-thin-css',
    THIN_OFF_ATTR: 'data-scrollhide-thin-off',
    THIN_SCRIPT_ID: 'scrollhide-thin-css',
  };

  globalThis.ScrollHideConstants = ScrollHideConstants;
})();
