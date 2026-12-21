const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { frameGlobals } = require('../helpers/fake-browser.js');

require('../../../src/shared/constants.js');
require('../../../src/features/rules.js');

const {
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
} = globalThis.ScrollHideRules;

describe('sanitizeDomain', () => {
  const cases = [
    ['https://example.com/path?query=1', 'example.com', 'strips scheme, path and query'],
    ['   sub.domain.co.uk/   ', 'sub.domain.co.uk', 'trims whitespace and trailing slash'],
    ['http://localhost:3000/test', 'localhost', 'strips port from localhost'],
    ['127.0.0.1:8080', '127.0.0.1', 'strips port from IP'],
    ['https://admin:pass@example.com/test', 'example.com', 'strips credentials'],
    ['EXAMPLE.COM', 'example.com', 'lowercases'],
    ['example.com#frag', 'example.com', 'strips fragment'],
    ['*.google.com', '*.google.com', 'keeps a *. wildcard'],
    ['*google.com', '*.google.com', 'normalizes a bare * wildcard'],
    ['https://*.google.com/x', '*.google.com', 'keeps a wildcard after a scheme'],
    ['example.com/login@other', 'example.com', 'an @ in the path is not a credential'],
    ['git+ssh://example.com', 'example.com', 'scheme with + and digits'],
    ['! This is a comment', '', 'ignores ! comments'],
    ['# This is a comment', '', 'ignores # comments'],
    ['', '', 'empty string'],
    ['*', '', 'lone wildcard'],
  ];
  for (const [input, expected, name] of cases) {
    test(name, () => assert.equal(sanitizeDomain(input), expected));
  }

  test('tolerates null and undefined', () => {
    assert.equal(sanitizeDomain(null), '');
    assert.equal(sanitizeDomain(undefined), '');
  });
});

describe('ruleKey and normalizeRules', () => {
  test('a plain rule drops www. (it covers both forms); a wildcard keeps its host', () => {
    assert.equal(ruleKey('https://www.Example.com/x'), 'example.com');
    assert.equal(ruleKey('*.www.example.com'), '*.www.example.com');
    assert.equal(ruleKey('# note'), '');
  });

  test('cleans keys, drops bad values, sorts', () => {
    assert.deepEqual(
      normalizeRules({
        'YouTube.com': 'hide',
        'www.b.com:8080': 'show',
        '! note': 'hide',
        'c.com': 'maybe',
        'd.com': 1,
      }),
      { 'b.com': 'show', 'youtube.com': 'hide' },
    );
  });

  test('anything that is not an object gives no rules', () => {
    for (const raw of [undefined, null, 'a.com', ['a.com']]) assert.deepEqual(normalizeRules(raw), {});
  });
});

describe('resolveHide', () => {
  const rules = { 'example.com': 'show', '*.github.com': 'show', localhost: 'show', 'youtube.com': 'hide' };

  const shows = [
    ['example.com', 'exact domain'],
    ['www.example.com', 'www alias'],
    ['EXAMPLE.COM', 'case-insensitive'],
    ['github.com', 'wildcard matches apex'],
    ['gist.github.com', 'wildcard matches subdomain'],
    ['a.b.github.com', 'wildcard matches nested subdomain'],
    ['localhost:3000', 'host with port'],
    ['https://example.com/some/path', 'full URL'],
  ];
  for (const [host, name] of shows) {
    test(`"show" rule: ${name}`, () => assert.equal(resolveHide(host, rules, true), false));
  }

  const defaults = [
    ['sub.example.com', 'subdomain without a wildcard rule'],
    ['notgithub.com', 'lookalike of a wildcard domain'],
    ['example.com.evil.org', 'listed domain used as a prefix'],
    ['other.com', 'site without a rule'],
    ['', 'empty host'],
  ];
  for (const [host, name] of defaults) {
    test(`default: ${name}`, () => {
      assert.equal(resolveHide(host, rules, true), true);
      assert.equal(resolveHide(host, rules, false), false);
    });
  }

  test('"hide" rule applies even when the default is show', () => {
    assert.equal(resolveHide('www.youtube.com', rules, false), true);
  });

  test('the most specific rule wins, in both directions', () => {
    const nested = { '*.google.com': 'show', 'mail.google.com': 'hide', '*.docs.google.com': 'hide' };
    assert.equal(resolveHide('google.com', nested, true), false);
    assert.equal(resolveHide('maps.google.com', nested, true), false);
    assert.equal(resolveHide('mail.google.com', nested, false), true);
    assert.equal(resolveHide('a.docs.google.com', nested, false), true);
  });

  test('a plain rule beats a wildcard on the same domain', () => {
    const same = { '*.x.com': 'hide', 'x.com': 'show' };
    assert.equal(resolveHide('x.com', same, true), false);
    assert.equal(resolveHide('www.x.com', same, true), false);
    assert.equal(resolveHide('a.x.com', same, false), true);
  });

  test('picks up new rules (matcher cache is per rules object)', () => {
    assert.equal(resolveHide('a.com', { 'a.com': 'show' }, true), false);
    assert.equal(resolveHide('a.com', { 'b.com': 'show' }, true), true);
  });
});

describe('matchingRule', () => {
  const rules = { '*.google.com': 'show', 'mail.google.com': 'hide' };

  test('names the rule that decides the site (for the popup)', () => {
    assert.deepEqual(matchingRule('www.mail.google.com', rules), { key: 'mail.google.com', hide: true });
    assert.deepEqual(matchingRule('https://maps.google.com/x', rules), { key: '*.google.com', hide: false });
  });

  test('null when no rule applies', () => {
    assert.equal(matchingRule('example.com', rules), null);
    assert.equal(matchingRule('', rules), null);
  });
});

describe('setSiteRule', () => {
  test('sets the rule for the site (www is the same site)', () => {
    assert.deepEqual(setSiteRule({}, 'www.youtube.com', 'hide'), { 'youtube.com': 'hide' });
    assert.deepEqual(setSiteRule({ 'youtube.com': 'hide' }, 'youtube.com', 'show'), { 'youtube.com': 'show' });
  });

  test('null removes only the site’s own rule', () => {
    const rules = { '*.google.com': 'show', 'mail.google.com': 'hide' };
    assert.deepEqual(setSiteRule(rules, 'mail.google.com', null), { '*.google.com': 'show' });
    assert.deepEqual(setSiteRule(rules, 'maps.google.com', null), rules);
  });

  test('a host that cannot be a rule changes nothing', () => {
    const rules = { 'a.com': 'hide' };
    assert.equal(setSiteRule(rules, '', 'hide'), rules);
  });
});

describe('domainToMatchPatterns', () => {
  test('plain domain gets bare and www patterns', () => {
    assert.deepEqual(domainToMatchPatterns('example.com'), ['*://example.com/*', '*://www.example.com/*']);
  });

  test('www. domain is treated like the bare domain', () => {
    assert.deepEqual(domainToMatchPatterns('www.example.com'), ['*://example.com/*', '*://www.example.com/*']);
  });

  test('wildcard gets subdomain and apex patterns', () => {
    assert.deepEqual(domainToMatchPatterns('*.google.com'), ['*://*.google.com/*', '*://google.com/*']);
  });

  test('IP address gets no www. pattern', () => {
    assert.deepEqual(domainToMatchPatterns('127.0.0.1'), ['*://127.0.0.1/*']);
  });

  test('IDN host is converted to punycode', () => {
    assert.ok(domainToMatchPatterns('bücher.de').includes('*://xn--bcher-kva.de/*'));
  });

  test('invalid hosts produce no pattern (one bad pattern breaks registerContentScripts)', () => {
    assert.deepEqual(domainToMatchPatterns('bad host!.com'), []);
    assert.deepEqual(domainToMatchPatterns('# comment'), []);
  });
});

describe('rulesToScopes', () => {
  test('default hide: every site minus "show" rules', () => {
    assert.deepEqual(rulesToScopes({ 'a.com': 'show', '*.b.org': 'show' }, true), [
      {
        matches: ['<all_urls>'],
        excludeMatches: ['*://*.b.org/*', '*://a.com/*', '*://b.org/*', '*://www.a.com/*'],
      },
    ]);
  });

  test('default show, no "hide" rules: nothing to register', () => {
    assert.deepEqual(rulesToScopes({ 'a.com': 'show' }, false), []);
  });

  test('"hide" rules without nested exceptions share one registration', () => {
    assert.deepEqual(rulesToScopes({ 'youtube.com': 'hide', 'x.com': 'hide' }, false), [
      {
        matches: ['*://www.x.com/*', '*://www.youtube.com/*', '*://x.com/*', '*://youtube.com/*'],
        excludeMatches: [],
      },
    ]);
  });

  test('a "hide" rule leaves out the more specific "show" rules inside it', () => {
    const scopes = rulesToScopes({ '*.google.com': 'hide', 'maps.google.com': 'show', 'a.com': 'show' }, false);
    assert.deepEqual(scopes, [
      {
        matches: ['*://*.google.com/*', '*://google.com/*'],
        excludeMatches: ['*://maps.google.com/*', '*://www.maps.google.com/*'],
      },
    ]);
  });

  test('every pattern is a valid Chrome match pattern', () => {
    const scopes = rulesToScopes({ 'a.com': 'hide', '*.b.org': 'show', '10.0.0.1': 'hide', 'bücher.de': 'show' }, true);
    for (const p of scopes.flatMap((s) => [...s.matches, ...s.excludeMatches])) {
      assert.match(p, /^(<all_urls>|\*:\/\/(\*\.)?[a-z0-9.-]+\/\*)$/);
    }
  });

  // What the browser does with the registrations: a frame gets the stylesheet when any
  // registration matches it and none of that registration's excludes do
  const patternMatches = (pattern, host) => {
    if (pattern === '<all_urls>') return true;
    const p = pattern.slice('*://'.length, -'/*'.length);
    return p.startsWith('*.') ? host === p.slice(2) || host.endsWith(p.slice(1)) : host === p;
  };
  const injected = (scopes, host) =>
    scopes.some(
      (s) => s.matches.some((p) => patternMatches(p, host)) && !s.excludeMatches.some((p) => patternMatches(p, host)),
    );

  test('new page loads always agree with resolveHide (nested rules included)', () => {
    const ruleSets = [
      {},
      { 'youtube.com': 'hide' },
      { 'example.com': 'show', '*.github.com': 'show' },
      { '*.google.com': 'show', 'mail.google.com': 'hide', '*.docs.google.com': 'hide', 'a.docs.google.com': 'show' },
      { '*.google.com': 'hide', 'maps.google.com': 'show', '*.x.maps.google.com': 'hide' },
      { '*.x.com': 'hide', 'x.com': 'show', '*.www.y.com': 'show', 'y.com': 'hide' },
      { 'a.com': 'hide', 'www.a.com': 'show', '10.0.0.1': 'show' },
    ];
    const hosts = [
      'google.com',
      'www.google.com',
      'mail.google.com',
      'www.mail.google.com',
      'maps.google.com',
      'x.maps.google.com',
      'a.x.maps.google.com',
      'docs.google.com',
      'a.docs.google.com',
      'b.docs.google.com',
      'youtube.com',
      'www.youtube.com',
      'm.youtube.com',
      'example.com',
      'www.example.com',
      'github.com',
      'gist.github.com',
      'x.com',
      'www.x.com',
      'a.x.com',
      'y.com',
      'www.y.com',
      'a.www.y.com',
      'a.com',
      'www.a.com',
      '10.0.0.1',
      'other.org',
    ];
    for (const rules of ruleSets) {
      for (const defaultHide of [true, false]) {
        const scopes = rulesToScopes(rules, defaultHide);
        for (const host of hosts) {
          assert.equal(
            injected(scopes, host),
            resolveHide(host, rules, defaultHide),
            `${host} with ${JSON.stringify(rules)}, default ${defaultHide ? 'hide' : 'show'}`,
          );
        }
      }
    }
  });
});

describe('buildMatcher', () => {
  test('most specific first: longer host, then plain before wildcard', () => {
    assert.deepEqual(buildMatcher({ '*.github.com': 'show', 'github.com': 'hide', 'gist.github.com': 'hide' }), [
      ['gist.github.com', false, true],
      ['github.com', false, true],
      ['github.com', true, false],
    ]);
  });

  test('output is plain JSON (it is passed to scripting.executeScript)', () => {
    const m = buildMatcher({ 'a.com': 'hide', '*.b.com': 'show' });
    assert.deepEqual(JSON.parse(JSON.stringify(m)), m);
  });
});

describe('isRestrictedUrl', () => {
  const restricted = [
    'chrome://settings',
    'edge://extensions',
    'about:blank',
    'chrome-search://local-ntp/',
    'moz-extension://abc/popup.html',
    'view-source:https://example.com',
    'https://chromewebstore.google.com/detail/x',
    'https://chrome.google.com/webstore',
    'https://chrome.google.com/webstore/devconsole/',
    'https://microsoftedge.microsoft.com/addons/detail/x',
    'https://addons.mozilla.org/firefox/',
    'https://sync.services.mozilla.com/',
  ];
  for (const url of restricted) {
    test(`restricted: ${url}`, () => assert.equal(isRestrictedUrl(url), true));
  }

  const allowed = [
    'https://google.com',
    'https://chrome.google.com/intl/en/chrome/',
    'https://chrome.google.com/webstorefront',
    'http://localhost:3000/',
    'file:///home/user/page.html',
  ];
  for (const url of allowed) {
    test(`allowed: ${url}`, () => assert.equal(isRestrictedUrl(url), false));
  }

  test('empty or unparsable URLs count as restricted', () => {
    assert.equal(isRestrictedUrl(''), true);
    assert.equal(isRestrictedUrl(undefined), true);
    assert.equal(isRestrictedUrl('not a url'), true);
  });
});

describe('shouldHideOn', () => {
  const state = { scrollbarHidden: true, rules: { 'example.com': 'show', 'youtube.com': 'hide' } };

  test('hides on a site without a rule when that is the default', () =>
    assert.equal(shouldHideOn('https://other.com/', state), true));
  test('follows the default when it is show', () =>
    assert.equal(shouldHideOn('https://other.com/', { ...state, scrollbarHidden: false }), false));
  test('a "show" rule wins over the default', () =>
    assert.equal(shouldHideOn('https://www.example.com/a', state), false));
  test('a "hide" rule wins over the default', () =>
    assert.equal(shouldHideOn('https://youtube.com/', { ...state, scrollbarHidden: false }), true));
  test('not on a restricted page', () => assert.equal(shouldHideOn('chrome://settings', state), false));
  test('not without a URL', () => assert.equal(shouldHideOn(undefined, state), false));
});

describe('describeUrl', () => {
  test('web page: hostname, can get a rule', () => {
    assert.deepEqual(describeUrl('https://www.example.com/a?b'), {
      label: 'www.example.com',
      host: 'www.example.com',
      restricted: false,
    });
  });

  test('browser page: host.scheme-scheme (as uBlock Origin shows it), restricted', () => {
    assert.deepEqual(describeUrl('chrome://settings/privacy'), {
      label: 'settings.chrome-scheme',
      host: '',
      restricted: true,
    });
  });

  test('about: page uses its path, as uBlock Origin does', () => {
    assert.equal(describeUrl('about:addons').label, 'addons.about-scheme');
    assert.equal(describeUrl('about:blank').label, 'blank.about-scheme');
  });

  test('extension page uses its host', () => {
    assert.equal(describeUrl('moz-extension://abc-123/options.html').label, 'abc-123.moz-extension-scheme');
  });

  test('local file shows only the scheme, cannot get a rule', () => {
    assert.deepEqual(describeUrl('file:///home/me/secret/report.html'), {
      label: 'file-scheme',
      host: '',
      restricted: false,
    });
  });

  test('store page has a host but is restricted', () => {
    const page = describeUrl('https://chromewebstore.google.com/detail/x');
    assert.equal(page.restricted, true);
  });

  test('no URL (tab without permission or new tab)', () => {
    assert.deepEqual(describeUrl(''), { label: '', host: '', restricted: true });
    assert.deepEqual(describeUrl(undefined), { label: '', host: '', restricted: true });
  });
});

describe('internationalized domains (IDN)', () => {
  // Browsers report hostnames in punycode; users type the Unicode form
  test('a Unicode rule matches the punycode hostname', () => {
    assert.equal(resolveHide('xn--bcher-kva.de', { 'bücher.de': 'show' }, true), false);
    assert.equal(resolveHide('www.xn--bcher-kva.de', { 'bücher.de': 'show' }, true), false);
    assert.equal(resolveHide('shop.xn--bcher-kva.de', { '*.bücher.de': 'show' }, true), false);
  });

  test('a Unicode host matches too', () => {
    assert.equal(resolveHide('bücher.de', { 'bücher.de': 'show' }, true), false);
    assert.equal(resolveHide('https://bücher.de/x', { 'xn--bcher-kva.de': 'show' }, true), false);
  });

  test('buildMatcher stores ASCII hosts (what executeScript frames compare against)', () => {
    assert.deepEqual(buildMatcher({ '*.bücher.de': 'show' }), [['xn--bcher-kva.de', true, false]]);
  });

  test('popup, open tabs and new page loads agree', () => {
    const state = { scrollbarHidden: true, rules: { 'bücher.de': 'show' } };
    assert.equal(shouldHideOn('https://xn--bcher-kva.de/', state), false);
    assert.ok(rulesToScopes(state.rules, true)[0].excludeMatches.includes('*://xn--bcher-kva.de/*'));
  });
});

describe('applyInFrame', () => {
  const NAMES = {
    offAttr: 'data-scrollhide-off',
    thinOffAttr: 'data-scrollhide-thin-off',
    marker: '--scrollhide-css',
    thinMarker: '--scrollhide-thin-css',
    legacyStyleId: 'hide-scrollbar-style',
  };

  // Compile the function on its own in an empty context, as executeScript does:
  // any reference to an outside variable fails with a ReferenceError.
  const runInFrame = (frame, defaultHide, rules, thin = true) => {
    const context = vm.createContext(frameGlobals(frame, NAMES));
    const isolated = vm.runInContext(`(${applyInFrame})`, context);
    return isolated(defaultHide, buildMatcher(rules), NAMES, thin);
  };
  const newFrame = (hostname, hasCss = true, hasThinCss = true) => ({ hostname, hasCss, hasThinCss, off: false });

  test('is self-contained', () => {
    assert.doesNotThrow(() => runInFrame(newFrame('a.com'), true, { '*.b.com': 'show' }));
  });

  test('turns hiding on or off by the frame host', () => {
    const shown = newFrame('a.com');
    runInFrame(shown, true, { 'a.com': 'show' });
    assert.equal(shown.off, true);
    const hidden = newFrame('b.com');
    runInFrame(hidden, true, { 'a.com': 'show' });
    assert.equal(hidden.off, false);
    const ruleHides = newFrame('b.com');
    runInFrame(ruleHides, false, { 'b.com': 'hide' });
    assert.equal(ruleHides.off, false);
    const defaultShows = newFrame('c.com');
    runInFrame(defaultShows, false, { 'b.com': 'hide' });
    assert.equal(defaultShows.off, true);
  });

  test('asks for the stylesheet only when it should hide and the marker is missing', () => {
    const needsCss = (frame, defaultHide, rules) => runInFrame(frame, defaultHide, rules)?.needsCss;
    assert.equal(needsCss(newFrame('a.com', false), true, {}), true);
    assert.equal(needsCss(newFrame('a.com', true), true, {}), false);
    assert.equal(needsCss(newFrame('a.com', false), false, {}), false);
    assert.equal(needsCss(newFrame('a.com', false), true, { 'a.com': 'show' }), false);
    assert.equal(needsCss(newFrame('a.com', false), false, { 'a.com': 'hide' }), true);
  });

  test('asks for the thin stylesheet only when it should show and the thin marker is missing', () => {
    const needsThin = (frame, defaultHide, rules) => runInFrame(frame, defaultHide, rules)?.needsThinCss;
    assert.equal(needsThin(newFrame('a.com', true, false), false, {}), true);
    assert.equal(needsThin(newFrame('a.com', true, true), false, {}), false);
    assert.equal(needsThin(newFrame('a.com', true, false), true, {}), false);
    assert.equal(needsThin(newFrame('a.com', true, false), true, { 'a.com': 'show' }), true);
    assert.equal(needsThin(newFrame('a.com', true, false), false, { 'a.com': 'hide' }), false);
  });

  test('turning the thin scrollbar off marks the frame and asks for nothing', () => {
    const frame = newFrame('a.com', true, false);
    assert.equal(runInFrame(frame, false, {}, false)?.needsThinCss, false);
    assert.equal(frame.thinOff, true);
    runInFrame(frame, false, {}, true);
    assert.equal(frame.thinOff, false);
  });

  test('frames without a document element are left alone', () => {
    const context = vm.createContext({ document: { documentElement: null } });
    assert.equal(vm.runInContext(`(${applyInFrame})`, context)(true, buildMatcher({}), NAMES), null);
  });

  // The frame code carries its own copy of the matching rule; it must never drift from resolveHide
  test('agrees with resolveHide on every host', () => {
    const rules = {
      'example.com': 'show',
      'www.site.org': 'show',
      '*.github.com': 'show',
      'gist.github.com': 'hide',
      localhost: 'show',
      '10.0.0.1': 'hide',
      'bücher.de': 'show',
      '*.co.uk': 'hide',
    };
    const hosts = [
      'example.com',
      'www.example.com',
      'sub.example.com',
      'example.com.evil.org',
      'notexample.com',
      'site.org',
      'www.site.org',
      'github.com',
      'gist.github.com',
      'a.b.github.com',
      'notgithub.com',
      'localhost',
      '10.0.0.1',
      '10.0.0.10',
      'xn--bcher-kva.de',
      'www.xn--bcher-kva.de',
      'bbc.co.uk',
      'co.uk',
      '',
    ];
    for (const defaultHide of [true, false]) {
      for (const host of hosts) {
        const frame = newFrame(host);
        runInFrame(frame, defaultHide, rules);
        assert.equal(frame.off, !resolveHide(host, rules, defaultHide), `host "${host}"`);
      }
    }
  });
});

describe('rules as text', () => {
  test('rulesToText writes one sorted line per rule, 1 = hide, 0 = show', () => {
    assert.equal(rulesToText({ 'b.com': 'show', 'a.com': 'hide' }), 'a.com = 1\nb.com = 0');
    assert.equal(rulesToText({}), '');
  });

  test('parseRulesText reads what rulesToText writes', () => {
    const rules = { '*.google.com': 'hide', 'github.com': 'show', 'youtube.com': 'hide' };
    assert.deepEqual(parseRulesText(rulesToText(rules)), { rules, errors: [] });
  });

  test('parseRulesText accepts loose spacing, blank lines, CRLF and URLs', () => {
    const text = '  WWW.Example.com=1 \r\n\n\thttps://github.com/foo =   0\n';
    assert.deepEqual(parseRulesText(text), { rules: { 'example.com': 'hide', 'github.com': 'show' }, errors: [] });
  });

  test('parseRulesText reports bad lines and repeated domains by line number', () => {
    const text = ['a.com = 1', 'b.com = 2', 'just text', '= 1', 'www.a.com = 0', 'c.com 1', 'd.com = 0'].join('\n');
    assert.deepEqual(parseRulesText(text), {
      rules: { 'a.com': 'hide', 'd.com': 'show' },
      errors: [
        { line: 2, reason: 'format' },
        { line: 3, reason: 'format' },
        { line: 4, reason: 'format' },
        { line: 5, reason: 'duplicate' },
        { line: 6, reason: 'format' },
      ],
    });
  });
});
