(() => {
  const CSS = `
:root { --scrollhide-engine: 1; }
*:not(#_#_) { scrollbar-width: none !important; }
*:not(#_#_)::-webkit-scrollbar {
  display: none !important;
  width: 0 !important;
  height: 0 !important;
  background: transparent !important;
}
:is(
  div[data-visualcompletion='ignore'][data-thumb='1'],
  .os-scrollbar,
  .simplebar-track,
  .ps__rail-x,
  .ps__rail-y,
  .nicescroll-rails,
  .mCSB_scrollTools,
  .nano-pane,
  .mac-scrollbar
):not(#_#_) {
  display: none !important;
  visibility: hidden !important;
  opacity: 0 !important;
  width: 0 !important;
  height: 0 !important;
}`;

  /** @type {SyncState} */
  const DEFAULT_SYNC_STATE = {
    scrollbarHidden: true,
    rules: {},
  };

  const ScrollHideConstants = {
    CSS,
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
    RESTRICTED_SITES: {
      chrome: ['chromewebstore.google.com', 'chrome.google.com/webstore'],
      edge: ['chromewebstore.google.com', 'chrome.google.com/webstore', 'microsoftedge.microsoft.com/addons'],
      firefox: [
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
    },
    ENGINE_FILE: 'engine.js',
    SCRIPT_ID: 'scrollhide-engine',
  };

  const sanitizeDomain = (raw) => {
    let str = String(raw ?? '')
      .trim()
      .toLowerCase();
    if (!str || str.startsWith('!') || str.startsWith('#')) return '';

    str = str
      .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
      .replace(/[/?#].*$/, '')
      .replace(/^.*@/, '')
      .replace(/:\d+$/, '');

    const hasWildcard = str.startsWith('*');
    str = str.replace(/^\*+\.?/, '');
    if (!str) return '';
    return hasWildcard ? `*.${str}` : str;
  };

  const ruleKey = (raw) => {
    const domain = sanitizeDomain(raw);
    return domain.startsWith('*.') ? domain : domain.replace(/^www\./, '');
  };

  /**
   * @param {unknown} raw
   * @returns {SiteRules}
   */
  const normalizeRules = (raw) => {
    /** @type {SiteRules} */
    const rules = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return rules;
    for (const [domain, value] of Object.entries(raw)) {
      const key = ruleKey(domain);
      if (domainToMatchPatterns(key).length && (value === 'hide' || value === 'show')) rules[key] = value;
    }
    return Object.fromEntries(Object.entries(rules).sort(([a], [b]) => a.localeCompare(b)));
  };

  const toPatternHost = (host) => {
    try {
      const h = new URL(`http://${host}`).hostname;
      return /^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(h) ? h : '';
    } catch (_) {
      return '';
    }
  };

  const domainToMatchPatterns = (domain) => {
    const clean = sanitizeDomain(domain);
    if (!clean) return [];
    if (clean.startsWith('*.')) {
      const apex = toPatternHost(clean.slice(2));
      return apex ? [`*://*.${apex}/*`, `*://${apex}/*`] : [];
    }
    const host = toPatternHost(clean.startsWith('www.') ? clean.slice(4) : clean);
    if (!host) return [];
    // Chrome rejects "www." in front of an IP address
    return /^\d+(\.\d+){3}$/.test(host) ? [`*://${host}/*`] : [`*://${host}/*`, `*://www.${host}/*`];
  };

  const toAsciiHost = (host) => {
    try {
      return new URL(`http://${host}`).hostname;
    } catch (_) {
      return host;
    }
  };

  /** @param {SiteRules} rules */
  const sortedRules = (rules) =>
    Object.entries(normalizeRules(rules))
      .map(([key, value]) => {
        const wildcard = key.startsWith('*.');
        return { key, host: toAsciiHost(wildcard ? key.slice(2) : key), wildcard, hide: value === 'hide' };
      })
      .sort(
        (a, b) =>
          b.host.length - a.host.length || Number(a.wildcard) - Number(b.wildcard) || a.host.localeCompare(b.host),
      );

  const ruleMatches = (rule, host) =>
    host === rule.host || (rule.wildcard ? host.endsWith(`.${rule.host}`) : host === `www.${rule.host}`);

  /** @type {SiteRules | null} */
  let cachedRules = null;
  /** @type {ReturnType<typeof sortedRules>} */
  let cachedSorted = [];

  /**
   * @param {string} hostnameOrUrl
   * @param {SiteRules} rules
   * @returns {{ key: string, hide: boolean } | null}
   */
  const matchingRule = (hostnameOrUrl, rules) => {
    let host = String(hostnameOrUrl ?? '')
      .toLowerCase()
      .trim();
    if (host.includes('://')) {
      try {
        host = new URL(host).hostname;
      } catch (_) {}
    }
    host = toAsciiHost(host.replace(/:\d+$/, ''));
    if (!host) return null;

    if (rules !== cachedRules) {
      cachedRules = rules;
      cachedSorted = sortedRules(rules);
    }
    const rule = cachedSorted.find((r) => ruleMatches(r, host));
    return rule ? { key: rule.key, hide: rule.hide } : null;
  };

  /**
   * @param {string} hostnameOrUrl
   * @param {SiteRules} rules
   * @param {boolean} defaultHide
   */
  const resolveHide = (hostnameOrUrl, rules, defaultHide) => matchingRule(hostnameOrUrl, rules)?.hide ?? defaultHide;

  /**
   * @param {SiteRules} rules
   * @param {string} host
   * @param {'hide' | 'show' | null} value
   * @returns {SiteRules}
   */
  const setSiteRule = (rules, host, value) => {
    const key = ruleKey(host);
    if (!key) return rules;
    const next = { ...rules };
    delete next[key];
    if (value) next[key] = value;
    return normalizeRules(next);
  };

  const uniqueSorted = (items) => [...new Set(items)].sort();

  /**
   * @param {SiteRules} rules
   * @param {boolean} defaultHide
   * @returns {{ matches: string[], excludeMatches: string[] }[]}
   */
  const rulesToScopes = (rules, defaultHide) => {
    const entries = sortedRules(rules).map((rule) => ({ ...rule, patterns: domainToMatchPatterns(rule.key) }));

    const scopes = [];
    const showPatterns = entries.filter((e) => !e.hide).flatMap((e) => e.patterns);
    if (defaultHide) scopes.push({ matches: ['<all_urls>'], excludeMatches: uniqueSorted(showPatterns) });

    /** @type {Map<string, { matches: string[], excludeMatches: string[] }>} */
    const groups = new Map();
    entries.forEach((rule, index) => {
      if (!rule.hide || !rule.patterns.length) return;
      const excludeMatches = uniqueSorted(
        entries
          .slice(0, index)
          .filter((other) => !other.hide && ruleMatches(rule, other.host))
          .flatMap((other) => other.patterns),
      );
      const groupKey = excludeMatches.join(' ');
      const group = groups.get(groupKey) ?? { matches: [], excludeMatches };
      group.matches = uniqueSorted([...group.matches, ...rule.patterns]);
      groups.set(groupKey, group);
    });
    return [...scopes, ...groups.values()];
  };

  const currentBrowser = () => {
    if (globalThis.location?.protocol === 'moz-extension:') return 'firefox';
    return / Edg\//.test(globalThis.navigator?.userAgent ?? '') ? 'edge' : 'chrome';
  };

  const isRestrictedUrl = (url, browser = currentBrowser()) => {
    if (!url) return true;
    try {
      const parsed = new URL(url);
      const { RESTRICTED_PROTOCOLS, RESTRICTED_SITES } = ScrollHideConstants;
      if (RESTRICTED_PROTOCOLS.includes(parsed.protocol)) return true;
      const hostPath = parsed.hostname + parsed.pathname;
      return RESTRICTED_SITES[browser].some((site) => hostPath === site || hostPath.startsWith(`${site}/`));
    } catch (_) {
      return true;
    }
  };

  const shouldHideOn = (url, { scrollbarHidden, rules }) => {
    if (isRestrictedUrl(url)) return false;
    try {
      return resolveHide(new URL(url).hostname, rules, scrollbarHidden);
    } catch (_) {
      return false;
    }
  };

  const describeUrl = (url) => {
    const restricted = isRestrictedUrl(url);
    let parsed;
    try {
      parsed = new URL(url);
    } catch (_) {
      return { label: '', host: '', restricted };
    }

    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return { label: parsed.hostname, host: parsed.hostname, restricted };
    }
    const scheme = `${parsed.protocol.slice(0, -1)}-scheme`;
    let label = scheme;
    if (parsed.hostname) label = `${parsed.hostname}.${scheme}`;
    else if (parsed.protocol === 'about:' && parsed.pathname) label = `${parsed.pathname}.${scheme}`;
    return { label, host: '', restricted };
  };

  /** @param {SiteRules} rules */
  const rulesToText = (rules) =>
    Object.entries(normalizeRules(rules))
      .map(([domain, value]) => `${domain} = ${value === 'hide' ? 1 : 0}`)
      .join('\n');

  /**
   * @param {string} text
   * @returns {{ rules: SiteRules, errors: { line: number, reason: 'format' | 'duplicate' }[] }}
   */
  const parseRulesText = (text) => {
    /** @type {SiteRules} */
    const rules = {};
    /** @type {{ line: number, reason: 'format' | 'duplicate' }[]} */
    const errors = [];
    String(text ?? '')
      .split(/\r?\n/)
      .forEach((raw, index) => {
        const line = index + 1;
        const trimmed = raw.trim();
        if (!trimmed) return;
        const match = /^(\S+)\s*=\s*([01])$/.exec(trimmed);
        const key = match ? ruleKey(match[1]) : '';
        if (!match || !domainToMatchPatterns(key).length) {
          errors.push({ line, reason: 'format' });
        } else if (key in rules) {
          errors.push({ line, reason: 'duplicate' });
        } else {
          rules[key] = match[2] === '1' ? 'hide' : 'show';
        }
      });
    return { rules: normalizeRules(rules), errors };
  };

  const ScrollHideRules = {
    describeUrl,
    domainToMatchPatterns,
    isRestrictedUrl,
    matchingRule,
    normalizeRules,
    parseRulesText,
    resolveHide,
    ruleKey,
    rulesToScopes,
    rulesToText,
    sanitizeDomain,
    setSiteRule,
    shouldHideOn,
  };

  const hasStorage = () => typeof chrome !== 'undefined' && !!chrome.runtime?.id && !!chrome.storage?.sync;

  const RULES_ITEM_BYTES = 7500;
  const isRulesKey = (key) => /^rules\d*$/.test(key);
  const byteLength = (value) => new Blob([JSON.stringify(value)]).size;

  /**
   * @param {SiteRules} rules
   * @returns {Record<string, SiteRules>}
   */
  const splitRules = (rules) => {
    /** @type {SiteRules[]} */
    const items = [{}];
    let size = 0;
    for (const [domain, value] of Object.entries(rules)) {
      const added = byteLength({ [domain]: value });
      if (size && size + added > RULES_ITEM_BYTES) {
        items.push({});
        size = 0;
      }
      items[items.length - 1][domain] = value;
      size += added;
    }
    return Object.fromEntries(items.map((item, i) => [i ? `rules${i}` : 'rules', item]));
  };

  /**
   * @param {unknown} raw
   * @returns {SyncState}
   */
  const normalizeSyncState = (raw) => {
    /** @type {Record<string, any>} */
    const state = raw && typeof raw === 'object' ? raw : {};
    return {
      scrollbarHidden: state.scrollbarHidden !== false,
      rules: normalizeRules(
        Object.assign(
          {},
          ...Object.keys(state)
            .filter(isRulesKey)
            .map((key) => state[key]),
        ),
      ),
    };
  };

  /**
   * @param {Record<string, any>} data
   * @returns {Partial<SyncState> | null}
   */
  const fromLegacy = ({ whitelist, listMode }) => {
    if (!Array.isArray(whitelist)) return null;
    const value = listMode === 'include' ? 'hide' : 'show';
    const rules = normalizeRules(Object.fromEntries(whitelist.map((domain) => [domain, value])));
    return listMode === 'include' ? { rules, scrollbarHidden: false } : { rules };
  };

  const migrateLegacySettings = async () => {
    if (!hasStorage()) return;
    const stored = await chrome.storage.sync.get(null);
    if (stored.rules) return;
    const converted = fromLegacy(stored);
    if (converted) await setSyncValue(converted);
  };

  const getSyncState = async () => {
    return normalizeSyncState(hasStorage() ? await chrome.storage.sync.get(null) : DEFAULT_SYNC_STATE);
  };

  const setSyncValue = async (value) => {
    if (!hasStorage()) return;
    if (!value.rules) return chrome.storage.sync.set(value);
    const stored = Object.keys(await chrome.storage.sync.get(null)).filter(isRulesKey);
    const emptied = Object.fromEntries(stored.map((key) => [key, {}]));
    await chrome.storage.sync.set({ ...value, ...emptied, ...splitRules(value.rules) });
  };

  const changesSettings = (changes, area) =>
    area === 'sync' && Object.keys(changes).some((key) => key === 'scrollbarHidden' || isRulesKey(key));

  const ScrollHideStorage = {
    changesSettings,
    getSyncState,
    migrateLegacySettings,
    normalizeSyncState,
    setSyncValue,
  };

  const isAlive = () => {
    try {
      return !!globalThis.chrome?.runtime?.id;
    } catch (_) {
      return false;
    }
  };

  const frameHost = () => {
    if (location.hostname) return location.hostname;
    for (const origin of [self.origin, location.ancestorOrigins?.[0]]) {
      try {
        const { hostname } = new URL(origin ?? '');
        if (hostname) return hostname;
      } catch (_) {}
    }
    return '';
  };

  const startFrame = () => {
    if (globalThis.ScrollHideFrame?.isCurrent()) return;
    globalThis.ScrollHideFrame?.stop();

    const PENDING_TRIES = 20;
    const HOST_TAGS = new Set(
      'article aside blockquote body div footer h1 h2 h3 h4 h5 h6 header main nav p section span'.split(' '),
    );
    const doc = document;
    const host = frameHost();
    let hidden = false;
    let retired = false;
    let latestRead = 0;
    /** @type {CSSStyleSheet | undefined} */
    let sheet;
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    /** @type {WeakSet<Node>} */
    let seen = new WeakSet();
    /** @type {Map<Element, number>} */
    const pending = new Map();
    /** @type {Element[]} */
    let closedQueue = [];
    let closedScheduled = false;

    // Firefox only accepts a page-side sheet in a page-side adoptedStyleSheets
    const pageSide = (object) => object.wrappedJSObject ?? object;

    const createSheet = () => {
      const created = new (pageSide(window).CSSStyleSheet)();
      created.replaceSync(CSS);
      return created;
    };

    const adopt = (root) => {
      const sheets = pageSide(root).adoptedStyleSheets;
      if (!sheets.includes(sheet)) sheets.push(sheet);
    };

    const isCustom = (element) => element.localName.includes('-');

    const closedShadowOf = (element) => {
      if ('openOrClosedShadowRoot' in element) return element.openOrClosedShadowRoot;
      if (!(element instanceof HTMLElement)) return null;
      try {
        return chrome.dom?.openOrClosedShadowRoot(element) ?? null;
      } catch (_) {
        if (!isAlive()) retire();
        return null;
      }
    };

    const checkClosedQueue = (deadline) => {
      while (closedQueue.length && deadline.timeRemaining() > 1) {
        for (const element of closedQueue.splice(-50)) {
          const root = element.isConnected && closedShadowOf(element);
          if (root) cover(root);
        }
      }
      closedScheduled = closedQueue.length > 0;
      if (closedScheduled) requestIdleCallback(checkClosedQueue);
    };

    const visit = (element) => {
      if (retired) return;
      const custom = isCustom(element);
      const root = element.shadowRoot ?? (custom ? closedShadowOf(element) : null);
      if (root) {
        pending.delete(element);
        cover(root);
      } else if (custom) {
        if (!pending.has(element)) pending.set(element, 0);
      } else if (HOST_TAGS.has(element.localName)) {
        closedQueue.push(element);
        if (closedScheduled) return;
        closedScheduled = true;
        requestIdleCallback(checkClosedQueue);
      }
    };

    const visitAll = (root) => root.querySelectorAll('*').forEach(visit);

    const cover = (root) => {
      if (retired || seen.has(root)) return;
      seen.add(root);
      adopt(root);
      observer.observe(root, { childList: true, subtree: true });
      visitAll(root);
    };

    const observer = new MutationObserver((records) => {
      /** @type {Set<Node>} */
      const roots = new Set([doc]);
      const waiting = pending.size;
      for (const { target, addedNodes } of records) {
        roots.add(target.getRootNode());
        for (const node of addedNodes) {
          if (!(node instanceof Element)) continue;
          visit(node);
          if (node.firstElementChild) visitAll(node);
        }
      }
      for (const root of roots) if (seen.has(root)) adopt(root);
      if (!waiting && pending.size) schedule();
    });

    const stopWatching = () => {
      observer.disconnect();
      clearTimeout(timer);
      pending.clear();
      closedQueue = [];
    };

    const schedule = () => {
      clearTimeout(timer);
      if (retired) return;
      timer = setTimeout(check, pending.size ? 100 : 1000);
    };

    const check = () => {
      if (!isAlive()) return retire();
      adopt(doc);
      for (const [element, tries] of pending) {
        if (!element.isConnected || tries >= PENDING_TRIES) {
          pending.delete(element);
        } else {
          pending.set(element, tries + 1);
          visit(element);
        }
      }
      schedule();
    };

    const setHidden = (hide) => {
      if (hide === hidden) return;
      hidden = hide;
      if (hide) {
        if (sheet) sheet.disabled = false;
        else sheet = createSheet();
        cover(doc);
        schedule();
      } else {
        if (sheet) sheet.disabled = true;
        stopWatching();
        seen = new WeakSet();
      }
    };

    const refresh = async () => {
      if (!isAlive()) return;
      const read = ++latestRead;
      try {
        const { scrollbarHidden, rules } = await getSyncState();
        if (read === latestRead) setHidden(resolveHide(host, rules, scrollbarHidden));
      } catch (_) {}
    };

    const onStorageChanged = (changes, area) => {
      if (changesSettings(changes, area)) refresh();
    };
    const onPageShow = (event) => {
      if (event.persisted) refresh();
    };
    const onLoad = () => {
      if (hidden) visitAll(doc);
    };
    const onPointerOver = ({ target }) => {
      if (hidden && target instanceof Element) visit(target);
    };

    const disableLeftoverSheets = () => {
      for (const leftover of pageSide(doc).adoptedStyleSheets) {
        try {
          if (leftover.cssRules[0]?.cssText.includes('--scrollhide-engine')) leftover.disabled = true;
        } catch (_) {}
      }
    };

    const retire = () => {
      retired = true;
      latestRead++;
      stopWatching();
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('load', onLoad);
      window.removeEventListener('pointerover', onPointerOver, true);
      try {
        chrome.storage.onChanged.removeListener(onStorageChanged);
      } catch (_) {}
    };

    globalThis.ScrollHideFrame = {
      isCurrent: () => doc === document && isAlive(),
      stop: () => {
        setHidden(false);
        retire();
      },
    };

    disableLeftoverSheets();
    if (doc.readyState === 'loading') setHidden(true);
    chrome.storage.onChanged.addListener(onStorageChanged);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('load', onLoad);
    window.addEventListener('pointerover', onPointerOver, { capture: true, passive: true });
    refresh();
  };

  const startBackground = () => {
    const { ENGINE_FILE, ICONS, SCRIPT_ID } = ScrollHideConstants;
    const ignore = () => {};
    const STAY_AWAKE_MS = 20_000;

    if (typeof document === 'undefined') setInterval(() => chrome.runtime.getPlatformInfo(ignore), STAY_AWAKE_MS);

    /** @type {Promise<void>} */
    let migrated = Promise.resolve();

    const getState = async () => {
      await migrated;
      return getSyncState();
    };

    const createQueue = () => {
      let last = Promise.resolve();
      return (job) => {
        last = last.then(job).catch((err) => console.error('[Background]', err));
        return last;
      };
    };
    const enqueueRegistrations = createQueue();
    const enqueueIcons = createQueue();

    const ALL_SITES = { origins: ['<all_urls>'] };
    /** @type {Promise<boolean> | null} */
    let allSitesAccess = null;

    /** @param {string} url */
    const hasAccess = async (url) => {
      allSitesAccess ??= chrome.permissions.contains(ALL_SITES).catch(() => true);
      if (await allSitesAccess) return true;
      try {
        return await chrome.permissions.contains({ origins: [`${new URL(url).origin}/*`] });
      } catch (_) {
        return false;
      }
    };

    const decodeIconSet = async (paths) => {
      const entries = await Promise.all(
        Object.entries(paths).map(async ([size, path]) => {
          const blob = await (await fetch(chrome.runtime.getURL(path))).blob();
          const bitmap = await createImageBitmap(blob);
          const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
          if (!context) throw new Error('No 2D canvas');
          context.drawImage(bitmap, 0, 0);
          return [size, context.getImageData(0, 0, bitmap.width, bitmap.height)];
        }),
      );
      return Object.fromEntries(entries);
    };

    /** @type {Promise<{ active: Record<string, ImageData>, inactive: Record<string, ImageData> } | null> | null} */
    let decodedIcons = null;

    const iconDetails = async (active) => {
      decodedIcons ??= Promise.all([decodeIconSet(ICONS.active), decodeIconSet(ICONS.inactive)])
        .then(([activeSet, inactiveSet]) => ({ active: activeSet, inactive: inactiveSet }))
        .catch(() => null);
      const icons = await decodedIcons;
      if (icons) return { imageData: active ? icons.active : icons.inactive };
      return { path: active ? ICONS.active : ICONS.inactive };
    };

    /** @param {chrome.action.TabIconDetails} details */
    const setIcon = (details) =>
      new Promise((resolve, reject) => {
        chrome.action.setIcon(details, () => {
          const error = chrome.runtime.lastError;
          if (error) reject(new Error(error.message));
          else resolve(undefined);
        });
      });

    /** @type {Map<number, boolean>} */
    const tabIcons = new Map();
    /** @type {boolean | null} */
    let defaultIcon = null;

    const setTabIcon = async (tabId, active, { force = false } = {}) => {
      if (!force && tabIcons.get(tabId) === active) return;
      tabIcons.set(tabId, active);
      try {
        await setIcon({ tabId, ...(await iconDetails(active)) });
      } catch (_) {
        tabIcons.delete(tabId);
      }
    };

    const updateTabIcon = async (tab, state, options) => {
      if (tab?.id === undefined || tab.id < 0) return;
      const active = shouldHideOn(tab.url, state) && (await hasAccess(tab.url));
      await setTabIcon(tab.id, active, options);
    };

    const updateAllIcons = async (state, tabs) => {
      if (defaultIcon !== state.scrollbarHidden) {
        defaultIcon = state.scrollbarHidden;
        await setIcon(await iconDetails(state.scrollbarHidden)).catch(ignore);
      }
      await Promise.all(tabs.map((tab) => updateTabIcon(tab, state)));
    };

    const isOurScript = (id) => id.startsWith('scrollhide-');

    const syncRegistrations = async ({ scrollbarHidden, rules }) => {
      const wanted = rulesToScopes(rules, scrollbarHidden).map((scope, i) => ({
        id: `${SCRIPT_ID}-${i + 1}`,
        ...scope,
        js: [ENGINE_FILE],
        matchOriginAsFallback: true,
      }));

      const existing = new Set(
        (await chrome.scripting.getRegisteredContentScripts()).map((s) => s.id).filter(isOurScript),
      );
      const toUpdate = wanted.filter((s) => existing.has(s.id));
      const toRegister = wanted.filter((s) => !existing.has(s.id));
      const stale = [...existing].filter((id) => !wanted.some((s) => s.id === id));

      if (stale.length) await chrome.scripting.unregisterContentScripts({ ids: stale });
      if (toUpdate.length) await chrome.scripting.updateContentScripts(toUpdate);
      if (toRegister.length) {
        await chrome.scripting.registerContentScripts(
          toRegister.map((s) => ({ ...s, allFrames: true, runAt: 'document_start', persistAcrossSessions: true })),
        );
      }
    };

    const applyState = () =>
      Promise.all([
        enqueueRegistrations(async () => syncRegistrations(await getState())),
        enqueueIcons(async () => updateAllIcons(await getState(), await chrome.tabs.query({}))),
      ]);

    const injectOpenTabs = async ({ replacesOldVersion = false } = {}) => {
      const tabs = await chrome.tabs.query({});
      await Promise.all(
        tabs.map(async (tab) => {
          if (tab.id === undefined || tab.id < 0 || tab.discarded || isRestrictedUrl(tab.url)) return;
          const target = { tabId: tab.id, allFrames: true };
          try {
            await chrome.scripting.executeScript({ target, files: [ENGINE_FILE], injectImmediately: true });
            if (!replacesOldVersion) return;
            await chrome.scripting.executeScript({
              target,
              func: () => document.documentElement?.setAttribute('data-scrollhide-off', ''),
            });
          } catch (_) {}
        }),
      );
    };

    chrome.runtime.onInstalled.addListener(async ({ reason }) => {
      migrated = migrateLegacySettings().catch((err) => console.error('[Background] Migration failed', err));
      await Promise.all([
        applyState(),
        migrated.then(() => injectOpenTabs({ replacesOldVersion: reason === 'update' })),
      ]);
    });

    chrome.runtime.onStartup.addListener(applyState);

    chrome.permissions?.onAdded?.addListener(() => {
      allSitesAccess = null;
      applyState();
      injectOpenTabs();
    });

    chrome.permissions?.onRemoved?.addListener(() => {
      allSitesAccess = null;
      enqueueIcons(async () => updateAllIcons(await getState(), await chrome.tabs.query({})));
    });

    chrome.tabs.onUpdated.addListener((_tabId, info, tab) => {
      if (!info.url && info.status !== 'loading') return;
      // Firefox resets a tab's icon when it navigates, so don't trust what was set before
      enqueueIcons(async () => updateTabIcon(tab, await getState(), { force: true }));
    });

    chrome.tabs.onRemoved.addListener((tabId) => {
      tabIcons.delete(tabId);
    });

    chrome.tabs.onActivated.addListener(({ tabId }) => {
      enqueueIcons(async () => {
        const [tab, state] = await Promise.all([chrome.tabs.get(tabId).catch(() => null), getState()]);
        if (tab) await updateTabIcon(tab, state);
      });
    });

    chrome.storage.onChanged.addListener((changes, area) => {
      if (changesSettings(changes, area)) applyState();
    });

    chrome.commands.onCommand.addListener(async (command) => {
      if (command !== 'toggle-scrollbar') return;
      const { scrollbarHidden } = await getState();
      await chrome.storage.sync.set({ scrollbarHidden: !scrollbarHidden });
    });
  };

  const role = () => {
    if (!isAlive()) return 'none';
    if (typeof document === 'undefined') return 'background';
    if (!location.href.startsWith(chrome.runtime.getURL(''))) return 'frame';
    return location.pathname === '/_generated_background_page.html' ? 'background' : 'page';
  };

  Object.assign(globalThis, { ScrollHideConstants, ScrollHideRules, ScrollHideStorage });

  const start = { background: startBackground, frame: startFrame }[role()];
  start?.();
})();
