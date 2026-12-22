const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { createFakeChrome, loadExtension, settle } = require('../helpers/fake-browser.js');

const BACKGROUND = ['engine.js'];
const SCRIPT_ID = 'scrollhide-engine';
const FIRST = `${SCRIPT_ID}-1`;
const SECOND = `${SCRIPT_ID}-2`;
const OLD_IDS = ['scrollhide-css', 'scrollhide-css-1', 'scrollhide-css-2', 'scrollhide-thin-css'];

const makeTabs = () => [
  { id: 1, url: 'https://news.com/a' },
  { id: 2, url: 'https://shop.com/' },
  { id: 3, url: 'chrome://settings/' },
  { id: 4, url: 'https://broken.com/', unscriptable: true },
];

const start = async ({
  sync,
  local,
  tabs = makeTabs(),
  globals,
  event = 'onInstalled',
  reason = 'install',
  registered = [],
} = {}) => {
  const chrome = createFakeChrome({ sync, local, tabs });
  registered.forEach((id) => chrome.registered.set(id, { id, matches: ['<all_urls>'] }));
  loadExtension(chrome, BACKGROUND, globals);
  await chrome.runtime[event].fire({ reason });
  await settle();
  return chrome;
};

const reset = (chrome) => Object.values(chrome.calls).forEach((list) => (list.length = 0));
const setSync = async (chrome, values) => {
  await chrome.storage.sync.set(values);
  await settle();
};
const registeredIds = (chrome) => [...chrome.registered.keys()].sort();
const tabIconCalls = (chrome) => chrome.calls.setIcon.filter((c) => c.tabId !== undefined);
const isActiveIcon = (details) => /icon16\.png$/.test(details.path[16]);
const lastIcon = (chrome, tabId) =>
  isActiveIcon(
    tabIconCalls(chrome)
      .filter((c) => c.tabId === tabId)
      .at(-1),
  );
const callCount = (chrome) => Object.values(chrome.calls).reduce((n, list) => n + list.length, 0);
const engineTabs = (chrome) =>
  chrome.calls.executeScript
    .filter((c) => c.files)
    .map((c) => c.target.tabId)
    .sort();

describe('install', () => {
  test('registers the engine for new page loads', async () => {
    const chrome = await start({ sync: { rules: { 'shop.com': 'show' } } });
    assert.deepEqual(registeredIds(chrome), [FIRST]);
    assert.deepEqual(chrome.registered.get(FIRST), {
      id: FIRST,
      matches: ['<all_urls>'],
      excludeMatches: ['*://shop.com/*', '*://www.shop.com/*'],
      js: ['engine.js'],
      matchOriginAsFallback: true,
      allFrames: true,
      runAt: 'document_start',
      persistAcrossSessions: true,
    });
  });

  test('runs the engine in every frame of the open tabs, skipping browser pages', async () => {
    const chrome = await start();
    assert.deepEqual(engineTabs(chrome), [1, 2, 4]); // not 3 (chrome://); 4 throws and is ignored
    for (const call of chrome.calls.executeScript) {
      assert.equal(call.target.allFrames, true);
      assert.equal(call.injectImmediately, true);
      assert.deepEqual([...call.files], ['engine.js']);
    }
  });

  test('skips discarded tabs', async () => {
    const chrome = await start({ tabs: [...makeTabs(), { id: 5, url: 'https://sleeping.com/', discarded: true }] });
    assert.ok(!engineTabs(chrome).includes(5));
  });

  test('sets the default icon and one icon per tab', async () => {
    const chrome = await start({ sync: { rules: { 'shop.com': 'show' } } });
    const byTab = Object.fromEntries(tabIconCalls(chrome).map((c) => [c.tabId, isActiveIcon(c)]));
    assert.deepEqual(byTab, { 1: true, 2: false, 3: false, 4: true });
    assert.equal(chrome.calls.setIcon.filter((c) => c.tabId === undefined).length, 1);
  });
});

describe('update from an older version', () => {
  test('unregisters every script of the older versions', async () => {
    const chrome = await start({ reason: 'update', registered: OLD_IDS });
    assert.deepEqual(registeredIds(chrome), [FIRST]);
  });

  test('browser startup also drops them', async () => {
    const chrome = await start({ event: 'onStartup', registered: OLD_IDS });
    assert.deepEqual(registeredIds(chrome), [FIRST]);
  });

  test('scripts that are not ours stay', async () => {
    const chrome = await start({ reason: 'update', registered: ['something-else'] });
    assert.deepEqual(registeredIds(chrome), [FIRST, 'something-else']);
  });

  test('turns off the old stylesheet left in open tabs, after the engine runs there', async () => {
    const chrome = await start({ reason: 'update' });
    const calls = chrome.calls.executeScript.filter((c) => c.target.tabId === 1);
    assert.equal(calls.length, 2);
    assert.ok(calls[0].files);
    const { func, args = [] } = calls[1];
    const attributes = {};
    const root = {
      setAttribute: (name, value) => (attributes[name] = value),
      toggleAttribute: (name) => (attributes[name] = ''),
    };
    // On its own in an empty context, as executeScript runs it
    const context = vm.createContext({ document: { documentElement: root } });
    vm.runInContext(`(${func})`, context)(...args);
    assert.deepEqual(Object.keys(attributes), ['data-scrollhide-off']);
  });

  test('turns the whitelist into "show" rules before registering', async () => {
    const chrome = await start({ reason: 'update', sync: { whitelist: ['shop.com'] } });
    assert.deepEqual(chrome.storage.sync.data.rules, { 'shop.com': 'show' });
    assert.deepEqual(chrome.registered.get(FIRST).excludeMatches, ['*://shop.com/*', '*://www.shop.com/*']);
  });

  test('listMode "include" becomes "hide" rules', async () => {
    const chrome = await start({ reason: 'update', sync: { whitelist: ['shop.com'], listMode: 'include' } });
    assert.equal(chrome.storage.sync.data.scrollbarHidden, false);
    assert.deepEqual(chrome.registered.get(FIRST).matches, ['*://shop.com/*', '*://www.shop.com/*']);
  });

  test('events wait for old settings to be moved over', async () => {
    const chrome = createFakeChrome({ sync: { whitelist: ['shop.com'] }, tabs: makeTabs() });
    loadExtension(chrome, BACKGROUND);
    const installed = chrome.runtime.onInstalled.fire({ reason: 'update' });
    await chrome.tabs.onUpdated.fire(2, { url: 'https://shop.com/' }, { id: 2, url: 'https://shop.com/' });
    await installed;
    await settle();
    const shopIcons = tabIconCalls(chrome).filter((c) => c.tabId === 2);
    assert.ok(shopIcons.length > 0);
    assert.ok(
      shopIcons.every((c) => !isActiveIcon(c)),
      'shop.com has a "show" rule',
    );
  });
});

describe('turning hiding off and on', () => {
  test('off: nothing is registered and the icons turn grey', async () => {
    const chrome = await start();
    reset(chrome);
    await setSync(chrome, { scrollbarHidden: false });
    assert.deepEqual(registeredIds(chrome), []);
    assert.equal(lastIcon(chrome, 1), false);
  });

  test('on again: registers again', async () => {
    const chrome = await start({ sync: { scrollbarHidden: false } });
    assert.deepEqual(registeredIds(chrome), []);
    await setSync(chrome, { scrollbarHidden: true });
    assert.deepEqual(registeredIds(chrome), [FIRST]);
  });

  test('open tabs are left to their own frames', async () => {
    const chrome = await start();
    reset(chrome);
    await setSync(chrome, { scrollbarHidden: false });
    await setSync(chrome, { rules: { 'shop.com': 'hide' } });
    await setSync(chrome, { scrollbarHidden: true });
    assert.equal(chrome.calls.executeScript.length, 0);
  });

  test('keyboard shortcut flips the stored value', async () => {
    const chrome = await start();
    await chrome.commands.onCommand.fire('toggle-scrollbar');
    await settle();
    assert.equal(chrome.storage.sync.data.scrollbarHidden, false);
    await chrome.commands.onCommand.fire('something-else');
    assert.equal(chrome.storage.sync.data.scrollbarHidden, false);
    await chrome.commands.onCommand.fire('toggle-scrollbar');
    assert.equal(chrome.storage.sync.data.scrollbarHidden, true);
  });
});

describe('site rule changes', () => {
  test('updates the registered exclusions in place', async () => {
    const chrome = await start();
    reset(chrome);
    await setSync(chrome, { rules: { 'video.com': 'show' } });
    assert.equal(chrome.calls.update.length, 1);
    assert.equal(chrome.calls.register.length + chrome.calls.unregister.length, 0);
    const script = chrome.registered.get(FIRST);
    assert.deepEqual(script.matches, ['<all_urls>']);
    assert.deepEqual(script.excludeMatches, ['*://video.com/*', '*://www.video.com/*']);
    assert.deepEqual(script.js, ['engine.js']);
    assert.equal(script.runAt, 'document_start');
  });

  test('only tabs whose icon changes get a new icon', async () => {
    const chrome = await start();
    reset(chrome);
    await setSync(chrome, { rules: { 'shop.com': 'show' } });
    assert.deepEqual(
      tabIconCalls(chrome).map((c) => [c.tabId, isActiveIcon(c)]),
      [[2, false]],
    );
    assert.equal(chrome.calls.setIcon.length, 1, 'default icon unchanged, not set again');
  });

  test('unrelated changes do nothing', async () => {
    const chrome = await start();
    reset(chrome);
    await setSync(chrome, { theme: 'dark' });
    await setSync(chrome, { thinScrollbar: true });
    await chrome.storage.local.set({ scrollbarHidden: false });
    await settle();
    assert.equal(callCount(chrome), 0);
  });
});

describe('"hide" rules', () => {
  const HIDE_SHOP = { 'shop.com': 'hide' };

  test('default show: only the sites with a "hide" rule are registered', async () => {
    const chrome = await start({ sync: { scrollbarHidden: false, rules: HIDE_SHOP } });
    assert.deepEqual(registeredIds(chrome), [FIRST]);
    const script = chrome.registered.get(FIRST);
    assert.deepEqual(script.matches, ['*://shop.com/*', '*://www.shop.com/*']);
    assert.deepEqual(script.excludeMatches, []);
    assert.equal(script.persistAcrossSessions, true);
  });

  test('a "show" rule nested in a "hide" rule gets its own exclusion', async () => {
    const rules = { '*.shop.com': 'hide', 'help.shop.com': 'show' };
    const chrome = await start({ sync: { scrollbarHidden: false, rules } });
    assert.deepEqual(chrome.registered.get(FIRST).excludeMatches, ['*://help.shop.com/*', '*://www.help.shop.com/*']);
  });

  test('turning the default off keeps the "hide" rules', async () => {
    const chrome = await start({ sync: { rules: HIDE_SHOP } });
    assert.deepEqual(registeredIds(chrome), [FIRST, SECOND]);
    reset(chrome);
    await setSync(chrome, { scrollbarHidden: false });
    assert.deepEqual(registeredIds(chrome), [FIRST]);
    assert.deepEqual(chrome.registered.get(FIRST).matches, ['*://shop.com/*', '*://www.shop.com/*']);
    assert.deepEqual(
      tabIconCalls(chrome).map((c) => [c.tabId, isActiveIcon(c)]),
      [
        [1, false],
        [4, false],
      ],
    );
  });

  test('removing the last "hide" rule leaves nothing registered', async () => {
    const chrome = await start({ sync: { scrollbarHidden: false, rules: HIDE_SHOP } });
    await setSync(chrome, { rules: {} });
    assert.deepEqual(registeredIds(chrome), []);
  });
});

describe('settings and icons never go stale', () => {
  test('what storage holds wins over an outdated change event', async () => {
    const chrome = await start();
    chrome.storage.sync.data.scrollbarHidden = false;
    reset(chrome);
    await chrome.storage.onChanged.fire({ scrollbarHidden: { oldValue: false, newValue: true } }, 'sync');
    await settle();
    assert.deepEqual(registeredIds(chrome), []);
    assert.equal(lastIcon(chrome, 1), false);
  });

  test('a tab switch or page load racing a settings change ends with the new icon', async () => {
    const chrome = await start();
    reset(chrome);
    chrome.tabs.onActivated.fire({ tabId: 1 });
    chrome.tabs.onUpdated.fire(4, { status: 'loading' }, { id: 4, url: 'https://news.com/' });
    chrome.storage.sync.set({ scrollbarHidden: false });
    chrome.tabs.onUpdated.fire(1, { url: 'https://example.com/next' }, { id: 1, url: 'https://example.com/next' });
    await settle();
    assert.equal(lastIcon(chrome, 1), false);
    assert.equal(lastIcon(chrome, 4), false);
    assert.deepEqual(registeredIds(chrome), []);
  });

  test('many quick changes end in the last one', async () => {
    const chrome = await start();
    reset(chrome);
    for (const hidden of [false, true, false, true, false]) chrome.storage.sync.set({ scrollbarHidden: hidden });
    chrome.storage.sync.set({ rules: { 'news.com': 'hide' } });
    await settle();
    assert.deepEqual(registeredIds(chrome), [FIRST]);
    assert.deepEqual(chrome.registered.get(FIRST).matches, ['*://news.com/*', '*://www.news.com/*']);
    assert.equal(lastIcon(chrome, 2), false);
  });

  test('one failed update does not block the next', async () => {
    const quiet = { ...console, error: () => {} };
    const chrome = await start({ globals: { console: quiet } });
    const update = chrome.scripting.updateContentScripts;
    chrome.scripting.updateContentScripts = async () => {
      throw new Error('busy');
    };
    await setSync(chrome, { rules: { 'a.com': 'show' } });
    chrome.scripting.updateContentScripts = update;
    await setSync(chrome, { rules: { 'b.com': 'show' } });
    assert.deepEqual(chrome.registered.get(FIRST).excludeMatches, ['*://b.com/*', '*://www.b.com/*']);
  });
});

describe('tab events', () => {
  test('navigation always re-sets the icon (Firefox resets it)', async () => {
    const chrome = await start();
    reset(chrome);
    await chrome.tabs.onUpdated.fire(2, { status: 'loading' }, { id: 2, url: 'https://shop.com/next' });
    await chrome.tabs.onUpdated.fire(2, { status: 'loading' }, { id: 2, url: 'https://shop.com/next' });
    await settle();
    assert.equal(tabIconCalls(chrome).length, 2);
  });

  test('switching tabs only sets an icon that is out of date', async () => {
    const chrome = await start();
    reset(chrome);
    await chrome.tabs.onActivated.fire({ tabId: 1 });
    await settle();
    assert.equal(chrome.calls.setIcon.length, 0);
  });

  test('a closed tab is forgotten', async () => {
    const chrome = await start();
    chrome.tabsData.splice(1, 1);
    await chrome.tabs.onRemoved.fire(2);
    reset(chrome);
    chrome.tabsData.push({ id: 2, url: 'https://shop.com/' });
    await chrome.tabs.onActivated.fire({ tabId: 2 });
    await settle();
    assert.equal(tabIconCalls(chrome).length, 1, 'tab id reused: icon set again');
  });

  test('a tab that closes before its icon is set leaves no error and is tried again', async () => {
    const chrome = await start();
    reset(chrome);
    const tab = { id: 9, url: 'https://news.com/' };
    await chrome.tabs.onUpdated.fire(9, { status: 'loading' }, tab);
    await settle();
    assert.equal(tabIconCalls(chrome).length, 1);
    assert.deepEqual(chrome.uncheckedErrors, []);

    chrome.tabsData.push(tab);
    await chrome.tabs.onActivated.fire({ tabId: 9 });
    await settle();
    assert.equal(tabIconCalls(chrome).length, 2);
  });
});

describe('browser restart and site access', () => {
  test('startup keeps the registration in line with stored settings', async () => {
    const chrome = await start({ event: 'onStartup', sync: { rules: { 'a.com': 'show' } }, registered: [FIRST] });
    assert.deepEqual(chrome.registered.get(FIRST).excludeMatches, ['*://a.com/*', '*://www.a.com/*']);
    assert.equal(chrome.calls.executeScript.length, 0, 'tabs restored at startup load the registered engine');
    assert.ok(tabIconCalls(chrome).length > 0);
  });

  test('withholding site access turns the icons of those tabs inactive', async () => {
    const chrome = await start();
    reset(chrome);
    chrome.access = new Set(['https://news.com/*']); // only news.com still allowed
    await chrome.permissions.onRemoved.fire({ origins: ['<all_urls>'] });
    await settle();
    const icons = Object.fromEntries(tabIconCalls(chrome).map((c) => [c.tabId, isActiveIcon(c)]));
    assert.deepEqual(icons, { 2: false, 4: false }); // lost access: now inactive; news.com unchanged
    chrome.access = new Set(['<all_urls>']);
    await chrome.permissions.onAdded.fire({ origins: ['<all_urls>'] });
    await settle();
    assert.equal(isActiveIcon(tabIconCalls(chrome).at(-1)), true);
  });

  test('granting site access again runs the engine in open tabs', async () => {
    const chrome = createFakeChrome({ tabs: makeTabs() });
    loadExtension(chrome, BACKGROUND);
    await chrome.permissions.onAdded.fire({ origins: ['<all_urls>'] });
    await settle();
    assert.deepEqual(engineTabs(chrome), [1, 2, 4]);
  });
});

describe('where the background runs', () => {
  const ORIGIN = 'chrome-extension://test-extension';
  const load = (pathname) => {
    const chrome = createFakeChrome();
    const location = { origin: ORIGIN, protocol: 'chrome-extension:', pathname, href: ORIGIN + pathname };
    const context = loadExtension(chrome, BACKGROUND, {
      document: { readyState: 'loading', documentElement: {} },
      location,
      origin: ORIGIN,
    });
    return { chrome, context };
  };

  test('in the event page Firefox generates', () => {
    assert.equal(load('/_generated_background_page.html').chrome.storage.onChanged.listeners.length, 1);
  });

  test('not in the popup or options page, which only get the shared functions', () => {
    for (const page of ['/popup.html', '/options.html']) {
      const { chrome, context } = load(page);
      for (const event of [chrome.storage.onChanged, chrome.tabs.onUpdated, chrome.runtime.onInstalled]) {
        assert.equal(event.listeners.length, 0, page);
      }
      assert.equal(typeof context.ScrollHideRules.matchingRule, 'function');
      assert.equal(typeof context.ScrollHideStorage.getSyncState, 'function');
    }
  });
});

describe('toolbar icon decoding', () => {
  const decodingGlobals = () => {
    const counts = { fetch: 0 };
    return {
      counts,
      globals: {
        fetch: async (url) => {
          counts.fetch++;
          return { blob: async () => ({ url }) };
        },
        createImageBitmap: async (blob) => ({ width: 16, height: 16, url: blob.url }),
        OffscreenCanvas: class {
          getContext() {
            let drawn;
            return {
              drawImage: (bitmap) => (drawn = bitmap.url),
              getImageData: () => ({ decodedFrom: drawn }),
            };
          }
        },
      },
    };
  };

  test('decodes each icon file once and passes pixels to setIcon', async () => {
    const { counts, globals } = decodingGlobals();
    const chrome = await start({ globals });
    await setSync(chrome, { rules: { 'shop.com': 'show' } });
    await setSync(chrome, { scrollbarHidden: false });
    await setSync(chrome, { scrollbarHidden: true });
    assert.equal(counts.fetch, 8, '4 sizes x 2 icon sets, however many updates');
    assert.ok(chrome.calls.setIcon.length > 4);
    for (const call of chrome.calls.setIcon) {
      assert.equal(call.path, undefined);
      assert.match(call.imageData[16].decodedFrom, /icon16(-off)?\.png$/);
    }
  });

  test('falls back to icon paths when decoding is unavailable', async () => {
    const chrome = await start(); // no fetch / OffscreenCanvas in this context
    assert.ok(chrome.calls.setIcon.length > 0);
    for (const call of chrome.calls.setIcon) assert.match(call.path[16], /\/assets\/icons\/icon16(-off)?\.png$/);
  });
});

describe('slow icons', () => {
  test('do not hold up the registrations', async () => {
    const chrome = await start();
    chrome.action.setIcon = () => new Promise(() => {});
    await setSync(chrome, { scrollbarHidden: false });
    assert.deepEqual(registeredIds(chrome), []);
    await setSync(chrome, { scrollbarHidden: true });
    await setSync(chrome, { scrollbarHidden: false });
    assert.deepEqual(registeredIds(chrome), []);
  });
});

describe('staying awake', () => {
  const run = async (extra = {}) => {
    const timers = [];
    const globals = { setInterval: (job, ms) => timers.push({ job, ms }), ...extra };
    const chrome = await start({ globals });
    let calls = 0;
    chrome.runtime.getPlatformInfo = () => calls++;
    timers.forEach(({ job }) => job());
    return { timers, calls };
  };

  test('a service worker calls the browser before its 30 s idle limit', async () => {
    const { timers, calls } = await run();
    assert.equal(timers.length, 1);
    assert.ok(timers[0].ms < 30_000);
    assert.equal(calls, 1);
  });

  test('the Firefox event page may go to sleep', async () => {
    const location = new URL('chrome-extension://test-extension/_generated_background_page.html');
    const { timers } = await run({ document: {}, location });
    assert.equal(timers.length, 0);
  });
});
