(() => {
  // Lists live in shared/constants.js, which every context loads first
  const getConstants = () => globalThis.ScrollHideConstants;

  const sanitizeDomain = (raw) => {
    let str = String(raw ?? '')
      .trim()
      .toLowerCase();
    if (!str || str.startsWith('!') || str.startsWith('#')) return '';

    str = str
      .replace(/^[a-z][a-z0-9+.-]*:\/\//, '') // scheme
      .replace(/[/?#].*$/, '') // path, query, fragment
      .replace(/^.*@/, '') // credentials
      .replace(/:\d+$/, ''); // port

    // Checked after the scheme is gone so "https://*.example.com" keeps its wildcard
    const hasWildcard = str.startsWith('*');
    str = str.replace(/^\*+\.?/, '');
    if (!str) return '';
    return hasWildcard ? `*.${str}` : str;
  };

  /**
   * The key a rule is stored under. A plain rule covers the bare domain and its www. alias,
   * so "www.example.com" and "example.com" are the same rule.
   */
  const ruleKey = (raw) => {
    const domain = sanitizeDomain(raw);
    return domain.startsWith('*.') ? domain : domain.replace(/^www\./, '');
  };

  /**
   * Clean a stored or imported rule set: values 'hide' or 'show', sorted, and only domains
   * the browser can match (anything else would never apply).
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

  /**
   * Normalize a host for use inside a Chrome match pattern.
   * Converts IDN to punycode and rejects anything Chrome would refuse
   * (one bad pattern makes registerContentScripts fail entirely).
   */
  const toPatternHost = (host) => {
    try {
      const h = new URL(`http://${host}`).hostname;
      return /^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(h) ? h : '';
    } catch (_) {
      return '';
    }
  };

  /**
   * Convert a single domain or wildcard rule into Chrome Extension match patterns
   */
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

  // Browsers report hostnames in ASCII (punycode), so compare in that form: "bücher.de" -> "xn--bcher-kva.de"
  const toAsciiHost = (host) => {
    try {
      return new URL(`http://${host}`).hostname;
    } catch (_) {
      return host;
    }
  };

  /**
   * Rules most specific first: the first one that matches a host decides. A longer host is
   * more specific, and a plain rule beats a wildcard on the same domain.
   * @param {SiteRules} rules
   */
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

  /**
   * Rules as [asciiHost, isWildcard, hide], most specific first.
   * Plain serializable data, so it can be passed to scripting.executeScript.
   * @param {SiteRules} rules
   * @returns {MatcherEntry[]}
   */
  const buildMatcher = (rules) => sortedRules(rules).map(({ host, wildcard, hide }) => [host, wildcard, hide]);

  // Keep in sync with the copy inside applyInFrame (tests check they agree)
  /** @type {(entry: MatcherEntry, host: string) => boolean} */
  const entryMatches = ([ruleHost, wildcard], host) =>
    wildcard ? host === ruleHost || host.endsWith(`.${ruleHost}`) : host === ruleHost || host === `www.${ruleHost}`;

  /** @type {SiteRules | null} */
  let cachedRules = null;
  /** @type {ReturnType<typeof sortedRules>} */
  let cachedSorted = [];

  /**
   * The rule that decides a hostname or URL (the most specific match), or null if none does.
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
    const rule = cachedSorted.find((r) => entryMatches([r.host, r.wildcard, r.hide], host));
    return rule ? { key: rule.key, hide: rule.hide } : null;
  };

  /**
   * Whether scrollbars are hidden on a hostname or URL: the matching rule, else the default.
   * @param {string} hostnameOrUrl
   * @param {SiteRules} rules
   * @param {boolean} defaultHide
   */
  const resolveHide = (hostnameOrUrl, rules, defaultHide) => matchingRule(hostnameOrUrl, rules)?.hide ?? defaultHide;

  /**
   * The rules after choosing hide/show for one site (from the popup). The site gets its own
   * rule only if it would otherwise end up with the other value, so the list stays short.
   * @param {SiteRules} rules
   * @param {string} host
   * @param {boolean} hide
   * @param {boolean} defaultHide
   * @returns {SiteRules}
   */
  const setSiteRule = (rules, host, hide, defaultHide) => {
    const key = ruleKey(host);
    if (!key) return rules;
    const next = { ...rules };
    delete next[key];
    if (resolveHide(host, next, defaultHide) !== hide) next[key] = hide ? 'hide' : 'show';
    return normalizeRules(next);
  };

  const uniqueSorted = (items) => [...new Set(items)].sort();

  /**
   * The content scripts (stylesheet registrations) that make new page loads follow the rules.
   * - Default: every site, minus sites with a "show" rule (only when hiding is the default).
   * - "Hide" rules: their sites, minus more specific "show" rules inside them. Rules that need
   *   the same exclusions share one registration, so there are usually one or two.
   * A site is never left out wrongly: a "hide" rule nested in an excluded "show" rule has its
   * own registration.
   * @param {SiteRules} rules
   * @param {boolean} defaultHide
   * @returns {{ matches: string[], excludeMatches: string[] }[]} default scope first, if any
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
      // "show" rules that come first (more specific) and can match one of this rule's sites
      const overlaps = (other) =>
        rule.wildcard
          ? other.host === rule.host || other.host.endsWith(`.${rule.host}`)
          : other.host === rule.host || other.host === `www.${rule.host}`;
      const excludeMatches = uniqueSorted(
        entries
          .slice(0, index)
          .filter((other) => !other.hide && overlaps(other))
          .flatMap((other) => other.patterns),
      );
      const groupKey = excludeMatches.join(' ');
      const group = groups.get(groupKey) ?? { matches: [], excludeMatches };
      group.matches = uniqueSorted([...group.matches, ...rule.patterns]);
      groups.set(groupKey, group);
    });
    return [...scopes, ...groups.values()];
  };

  const isRestrictedUrl = (url) => {
    if (!url) return true;
    try {
      const parsed = new URL(url);
      const { RESTRICTED_HOSTS = [], RESTRICTED_PROTOCOLS = [], RESTRICTED_PATHS = [] } = getConstants();
      if (RESTRICTED_PROTOCOLS.includes(parsed.protocol) || RESTRICTED_HOSTS.includes(parsed.hostname)) return true;
      // "chrome.google.com/webstore" matches /webstore and /webstore/..., not /webstoreX
      const hostPath = parsed.hostname + parsed.pathname;
      return RESTRICTED_PATHS.some((prefix) => hostPath === prefix || hostPath.startsWith(`${prefix}/`));
    } catch (_) {
      return true;
    }
  };

  /**
   * Runs inside every frame of an open tab (scripting.executeScript), so it must be
   * self-contained: no outside variables, only its arguments and the page's globals.
   * Turns hiding on or off for this frame by its own hostname (an embedded frame follows
   * its own site rule) and returns true if the frame should hide but lacks the
   * stylesheet: it was loaded while its site was showing scrollbars.
   * @param {boolean} defaultHide for sites without a rule
   * @param {MatcherEntry[]} matcher from buildMatcher
   * @param {{ offAttr: string, marker: string, legacyStyleId: string }} names
   */
  function applyInFrame(defaultHide, matcher, names) {
    const root = document.documentElement;
    if (!root) return false;
    const host = location.hostname;
    const entry = host
      ? matcher.find(([ruleHost, wildcard]) =>
          wildcard
            ? host === ruleHost || host.endsWith(`.${ruleHost}`)
            : host === ruleHost || host === `www.${ruleHost}`,
        )
      : undefined;
    const hide = entry ? entry[2] : defaultHide;
    root.toggleAttribute(names.offAttr, !hide);
    // Clean up the <style> injected by versions before 2.2
    document.getElementById(names.legacyStyleId)?.remove();
    return hide && !getComputedStyle(root).getPropertyValue(names.marker);
  }

  /** Whether the stylesheet should be active on `url` for the given sync state. */
  const shouldHideOn = (url, { scrollbarHidden, rules }) => {
    if (isRestrictedUrl(url)) return false;
    try {
      return resolveHide(new URL(url).hostname, rules, scrollbarHidden);
    } catch (_) {
      return false;
    }
  };

  /**
   * What the popup shows for a tab URL.
   * `host` is set only for pages that can get a site rule (http, https, ...).
   */
  const describeUrl = (url) => {
    const restricted = isRestrictedUrl(url);
    let parsed;
    try {
      parsed = new URL(url);
    } catch (_) {
      return { label: '', host: '', restricted };
    }

    const { RESTRICTED_PROTOCOLS = [] } = getConstants();
    if (parsed.protocol === 'about:') return { label: parsed.href, host: '', restricted };
    if (parsed.protocol === 'file:') {
      const fileName = parsed.pathname.split('/').filter(Boolean).pop();
      return { label: fileName ? `file://.../${fileName}` : 'file://local-file', host: '', restricted };
    }
    if (RESTRICTED_PROTOCOLS.includes(parsed.protocol)) {
      return { label: `${parsed.protocol}//${parsed.hostname}`, host: '', restricted };
    }
    return { label: parsed.hostname, host: parsed.hostname, restricted };
  };

  /**
   * Rules from an imported file:
   * - text, one rule per line: "example.com hide" or "example.com show";
   *   a bare domain is a "show" rule (whitelist files from older versions)
   * - a JSON array of domains ("show" rules), or a settings backup with "rules" or "whitelist".
   * Returns null for JSON that has none of these shapes.
   * @returns {SiteRules | null}
   */
  const parseRulesFile = (text) => {
    const trimmed = String(text ?? '').trim();
    /** @type {unknown[]} */
    let lines = trimmed.split('\n');
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (parsed?.rules && typeof parsed.rules === 'object') return normalizeRules(parsed.rules);
        if (Array.isArray(parsed)) lines = parsed;
        else if (Array.isArray(parsed?.whitelist)) lines = parsed.whitelist;
        else return null;
      } catch (_) {
        // Not JSON after all: treat as plain text
      }
    }
    /** @type {SiteRules} */
    const rules = {};
    for (const line of lines) {
      const [domain = '', value = 'show'] = String(line).trim().split(/\s+/);
      rules[domain] = value.toLowerCase() === 'hide' ? 'hide' : 'show';
    }
    return normalizeRules(rules);
  };

  /** Text form of the rules, one "domain hide|show" per line (what parseRulesFile reads). */
  const serializeRules = (rules) =>
    Object.entries(normalizeRules(rules))
      .map(([domain, value]) => `${domain} ${value}`)
      .join('\n');

  const ScrollHideWhitelist = {
    applyInFrame,
    buildMatcher,
    describeUrl,
    domainToMatchPatterns,
    isRestrictedUrl,
    matchingRule,
    normalizeRules,
    parseRulesFile,
    resolveHide,
    ruleKey,
    rulesToScopes,
    sanitizeDomain,
    serializeRules,
    setSiteRule,
    shouldHideOn,
  };

  // Global assignment for the service worker & HTML script tags
  globalThis.ScrollHideWhitelist = ScrollHideWhitelist;
})();
