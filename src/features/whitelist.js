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
   * The rules after picking a rule for one site in the popup; null removes its own rule.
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

    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return { label: parsed.hostname, host: parsed.hostname, restricted };
    }
    // Other pages get a fake hostname, named the way uBlock Origin does:
    // chrome://extensions -> extensions.chrome-scheme, about:addons -> addons.about-scheme,
    // file:///a.html -> file-scheme
    const scheme = `${parsed.protocol.slice(0, -1)}-scheme`;
    let label = scheme;
    if (parsed.hostname) label = `${parsed.hostname}.${scheme}`;
    else if (parsed.protocol === 'about:' && parsed.pathname) label = `${parsed.pathname}.${scheme}`;
    return { label, host: '', restricted };
  };

  /* ── Rules as text: one rule per line, "example.com = 1" hides, "example.com = 0" shows ── */

  /** @param {SiteRules} rules */
  const rulesToText = (rules) =>
    Object.entries(normalizeRules(rules))
      .map(([domain, value]) => `${domain} = ${value === 'hide' ? 1 : 0}`)
      .join('\n');

  /**
   * Reads the rules editor. Blank lines are skipped; a line that is not "domain = 0|1", names
   * a domain the browser can't match, or repeats an earlier domain is reported by line number.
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

  const ScrollHideWhitelist = {
    applyInFrame,
    buildMatcher,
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

  // Global assignment for the service worker & HTML script tags
  globalThis.ScrollHideWhitelist = ScrollHideWhitelist;
})();
