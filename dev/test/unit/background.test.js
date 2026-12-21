const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const { createFakeChrome, loadExtension, settle } = require('../helpers/fake-browser.js');

// Same order as manifest.firefox.json (Chrome loads them with importScripts)
const BACKGROUND = ['shared/constants.js', 'shared/storage.js', 'features/rules.js', 'entries/background.js'];
const SCRIPT_ID = 'scrollhide-css';
const OLD_THIN_ID = 'scrollhide-thin-css';

const frame = (frameId, hostname, extra = {}) => ({
  frameId,
  hostname,
  hasCss: true,
  off: false,
  ...extra,
});

// news.com embeds a video.com iframe; one tab is a browser page, one can't be scripted
const makeTabs = () => [
  { id: 1, url: 'https://news.com/a', frames: [frame(0, 'news.com'), frame(5, 'video.com')] },
  { id: 2, url: 'https://shop.com/', frames: [frame(0, 'shop.com')] },
  { id: 3, url: 'chrome://settings/', frames: [] },
  { id: 4, url: 'https://broken.com/', unscriptable: true, frames: [] },
];

const start = async ({ sync, local, tabs = makeTabs(), globals, event = 'onInstalled' } = {}) => {
  const chrome = createFakeChrome({ sync, local, tabs });
  loadExtension(chrome, BACKGROUND, globals);
  await chrome.runtime[event].fire({ reason: 'install' });
  await settle();
  return chrome;
};

const reset = (chrome) => Object.values(chrome.calls).forEach((list) => (list.length = 0));
const setSync = async (chrome, values) => {
  await chrome.storage.sync.set(values);
  await settle();
};
const tabIconCalls = (chrome) => chrome.calls.setIcon.filter((c) => c.tabId !== undefined);
const isActiveIcon = (details) => /icon16\.png$/.test(details.path[16]);
const frameOf = (chrome, tabId, frameId) =>
  chrome.tabsData.find((t) => t.id === tabId).frames.find((f) => f.frameId === frameId);

describe('install', () => {
  test('registers the stylesheet for new page loads', async () => {
    const chrome = await start({ sync: { rules: { 'shop.com': 'show' } } });
    assert.deepEqual(chrome.registered.get(SCRIPT_ID), {
      id: SCRIPT_ID,
      matches: ['<all_urls>'],
      excludeMatches: ['*://shop.com/*', '*://www.shop.com/*'],
      css: ['assets/styles/hide-scrollbar.css'],
      matchOriginAsFallback: true,
      allFrames: true,
      runAt: 'document_start',
      persistAcrossSessions: true,
    });
  });

  test('hides in already-open tabs, inserting the stylesheet only where it is missing', async () => {
    const tabs = makeTabs();
    tabs[0].frames[1].hasCss = false; // iframe loaded before install
    const chrome = await start({ tabs });
    assert.equal(frameOf(chrome, 1, 0).off, false);
    assert.equal(frameOf(chrome, 1, 5).off, false);
    assert.deepEqual(chrome.calls.insertCSS, [
      { target: { tabId: 1, frameIds: [5] }, files: ['assets/styles/hide-scrollbar.css'] },
    ]);
  });

  test('skips browser pages and survives tabs it cannot script', async () => {
    const chrome = await start();
    const scripted = chrome.calls.executeScript.map((c) => c.tabId).sort();
    assert.deepEqual(scripted, [1, 2, 4]); // not 3 (chrome://); 4 throws and is ignored
    assert.equal(frameOf(chrome, 2, 0).off, false);
  });

  test('skips discarded tabs', async () => {
    const tabs = [...makeTabs(), { id: 5, url: 'https://sleeping.com/', discarded: true, frames: [] }];
    const chrome = await start({ tabs });
    assert.ok(!chrome.calls.executeScript.some((c) => c.tabId === 5));
  });

  test('sets the default icon and one icon per tab', async () => {
    const chrome = await start({ sync: { rules: { 'shop.com': 'show' } } });
    const byTab = Object.fromEntries(tabIconCalls(chrome).map((c) => [c.tabId, isActiveIcon(c)]));
    assert.deepEqual(byTab, { 1: true, 2: false, 3: false, 4: true });
    assert.equal(chrome.calls.setIcon.filter((c) => c.tabId === undefined).length, 1);
  });
});

describe('turning hiding off and on', () => {
  test('off: unregisters the stylesheet and shows scrollbars in open tabs', async () => {
    const chrome = await start();
    reset(chrome);
    await setSync(chrome, { scrollbarHidden: false });
    assert.equal(chrome.registered.has(SCRIPT_ID), false);
    assert.equal(frameOf(chrome, 1, 0).off, true);
    assert.equal(frameOf(chrome, 1, 5).off, true);
    assert.equal(chrome.calls.insertCSS.length, 0);
  });

  test('on again: re-registers, and inserts only into frames loaded while off', async () => {
    const chrome = await start({ sync: { scrollbarHidden: false } });
    chrome.tabsData.push({ id: 9, url: 'https://new.com/', frames: [frame(0, 'new.com', { hasCss: false })] });
    reset(chrome);
    await setSync(chrome, { scrollbarHidden: true });
    assert.equal(chrome.registered.has(SCRIPT_ID), true);
    assert.deepEqual(
      chrome.calls.insertCSS.map((c) => c.target),
      [{ tabId: 9, frameIds: [0] }],
    );
    assert.equal(frameOf(chrome, 9, 0).off, false);
  });

  test('fast toggles are applied in order and end in the last state', async () => {
    const chrome = await start();
    for (const value of [false, true, false, true, false]) chrome.storage.sync.set({ scrollbarHidden: value });
    await settle();
    assert.equal(chrome.registered.has(SCRIPT_ID), false);
    assert.equal(frameOf(chrome, 2, 0).off, true);
  });

  test('keyboard shortcut flips the stored value', async () => {
    const chrome = await start();
    await chrome.commands.onCommand.fire('toggle-scrollbar');
    await settle();
    assert.equal(chrome.storage.sync.data.scrollbarHidden, false);
    await chrome.commands.onCommand.fire('something-else');
    assert.equal(chrome.storage.sync.data.scrollbarHidden, false);
  });
});

describe('site rule changes', () => {
  test('updates the registered exclusions in place', async () => {
    const chrome = await start();
    reset(chrome);
    await setSync(chrome, { rules: { 'video.com': 'show' } });
    assert.deepEqual(chrome.calls.update, [
      {
        id: SCRIPT_ID,
        css: ['assets/styles/hide-scrollbar.css'],
        matches: ['<all_urls>'],
        excludeMatches: ['*://video.com/*', '*://www.video.com/*'],
        matchOriginAsFallback: true,
      },
    ]);
    assert.equal(chrome.calls.register.length + chrome.calls.unregister.length, 0);
  });

  test('an embedded frame follows its own site rule, without restyling anything', async () => {
    const chrome = await start();
    reset(chrome);
    await setSync(chrome, { rules: { 'video.com': 'show' } });
    assert.equal(frameOf(chrome, 1, 5).off, true); // video.com iframe shows its scrollbar
    assert.equal(frameOf(chrome, 1, 0).off, false); // news.com page still hides
    assert.equal(chrome.calls.insertCSS.length, 0);
  });

  test('removing a "show" rule inserts the stylesheet only where it is missing', async () => {
    const tabs = makeTabs();
    tabs[1].frames[0].hasCss = false; // shop.com loaded while excluded
    const chrome = await start({ tabs, sync: { rules: { 'shop.com': 'show' } } });
    assert.equal(frameOf(chrome, 2, 0).off, true);
    reset(chrome);
    await setSync(chrome, { rules: {} });
    assert.deepEqual(
      chrome.calls.insertCSS.map((c) => c.target),
      [{ tabId: 2, frameIds: [0] }],
    );
    assert.equal(frameOf(chrome, 2, 0).off, false);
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

  test('unrelated sync changes (theme) do nothing', async () => {
    const chrome = await start();
    reset(chrome);
    await setSync(chrome, { theme: 'dark' });
    assert.equal(chrome.calls.executeScript.length + chrome.calls.setIcon.length + chrome.calls.update.length, 0);
  });
});

describe('settings and icons never go stale', () => {
  const lastIcon = (chrome, tabId) =>
    isActiveIcon(
      tabIconCalls(chrome)
        .filter((c) => c.tabId === tabId)
        .at(-1),
    );

  test('what storage holds wins over an outdated change event', async () => {
    const chrome = await start();
    chrome.storage.sync.data.scrollbarHidden = false;
    reset(chrome);
    await chrome.storage.onChanged.fire({ scrollbarHidden: { oldValue: false, newValue: true } }, 'sync');
    await settle();
    assert.equal(chrome.registered.has(SCRIPT_ID), false);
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
    assert.equal(chrome.registered.has(SCRIPT_ID), false);
  });

  test('many quick changes end in the last one', async () => {
    const chrome = await start();
    reset(chrome);
    for (const hidden of [false, true, false, true, false]) chrome.storage.sync.set({ scrollbarHidden: hidden });
    chrome.storage.sync.set({ rules: { 'news.com': 'hide' } });
    await settle();
    assert.equal(chrome.registered.has(SCRIPT_ID), false);
    assert.ok(chrome.registered.has(`${SCRIPT_ID}-1`));
    assert.equal(lastIcon(chrome, 2), false);
    assert.equal(frameOf(chrome, 1, 0).off, false);
    assert.equal(frameOf(chrome, 2, 0).off, true);
  });
});

describe('"hide" rules', () => {
  const HIDE_SHOP = { 'shop.com': 'hide' };

  test('default show: only the sites with a "hide" rule get the stylesheet', async () => {
    const chrome = await start({ sync: { scrollbarHidden: false, rules: HIDE_SHOP } });
    assert.equal(chrome.registered.has(SCRIPT_ID), false);
    const script = chrome.registered.get(`${SCRIPT_ID}-1`);
    assert.deepEqual(script.matches, ['*://shop.com/*', '*://www.shop.com/*']);
    assert.deepEqual(script.excludeMatches, []);
    assert.equal(script.persistAcrossSessions, true);
  });

  test('open tabs: hides on ruled sites, shows elsewhere (an iframe follows its own site)', async () => {
    const chrome = await start({ sync: { scrollbarHidden: false, rules: { ...HIDE_SHOP, 'video.com': 'hide' } } });
    assert.equal(frameOf(chrome, 2, 0).off, false); // shop.com hides
    assert.equal(frameOf(chrome, 1, 0).off, true); // news.com shows
    assert.equal(frameOf(chrome, 1, 5).off, false); // video.com iframe hides
  });

  test('a "show" rule nested in a "hide" rule gets its own exclusion', async () => {
    const rules = { '*.shop.com': 'hide', 'help.shop.com': 'show' };
    const chrome = await start({ sync: { scrollbarHidden: false, rules } });
    assert.deepEqual(chrome.registered.get(`${SCRIPT_ID}-1`).excludeMatches, [
      '*://help.shop.com/*',
      '*://www.help.shop.com/*',
    ]);
  });

  test('turning the default off keeps "hide" rules and drops the default registration', async () => {
    const chrome = await start({ sync: { rules: HIDE_SHOP } });
    assert.deepEqual([...chrome.registered.keys()].sort(), [SCRIPT_ID, `${SCRIPT_ID}-1`]);
    reset(chrome);
    await setSync(chrome, { scrollbarHidden: false });
    assert.deepEqual([...chrome.registered.keys()].sort(), [`${SCRIPT_ID}-1`]);
    assert.deepEqual(
      chrome.calls.unregister.map((ids) => [...ids]),
      [[SCRIPT_ID]],
    );
    assert.deepEqual(
      tabIconCalls(chrome).map((c) => [c.tabId, isActiveIcon(c)]),
      [
        [1, false],
        [4, false],
      ],
    );
  });

  test('removing the last "hide" rule unregisters its group', async () => {
    const chrome = await start({ sync: { scrollbarHidden: false, rules: HIDE_SHOP } });
    reset(chrome);
    await setSync(chrome, { rules: {} });
    assert.equal(chrome.registered.size, 0);
    assert.equal(frameOf(chrome, 2, 0).off, true);
  });
});

describe('only the hide stylesheet', () => {
  test('nothing else is registered, whatever the settings', async () => {
    for (const sync of [{}, { scrollbarHidden: false, rules: { 'shop.com': 'hide' } }, { thinScrollbar: true }]) {
      const chrome = await start({ sync });
      for (const script of chrome.registered.values()) {
        assert.deepEqual(script.css, ['assets/styles/hide-scrollbar.css']);
        assert.ok(script.id === SCRIPT_ID || script.id.startsWith(`${SCRIPT_ID}-`), script.id);
      }
    }
  });

  test('showing scrollbars inserts no stylesheet into open tabs', async () => {
    const tabs = makeTabs();
    tabs.forEach((t) => t.frames.forEach((f) => (f.hasCss = false)));
    const chrome = await start({ tabs, sync: { scrollbarHidden: false } });
    assert.equal(chrome.calls.insertCSS.length, 0);
    reset(chrome);
    await setSync(chrome, { rules: { 'video.com': 'show' } });
    assert.equal(chrome.calls.insertCSS.length, 0);
  });

  test('a stored thinScrollbar change does nothing', async () => {
    const chrome = await start({ sync: { scrollbarHidden: false } });
    reset(chrome);
    await setSync(chrome, { thinScrollbar: false });
    await setSync(chrome, { thinScrollbar: true });
    assert.equal(
      Object.values(chrome.calls).reduce((n, list) => n + list.length, 0),
      0,
    );
  });

  test('an update unregisters the thin scrollbar script left by an older version', async () => {
    const chrome = createFakeChrome({ sync: { thinScrollbar: true }, tabs: makeTabs() });
    chrome.registered.set(OLD_THIN_ID, {
      id: OLD_THIN_ID,
      matches: ['<all_urls>'],
      excludeMatches: [],
      css: ['assets/styles/thin-scrollbar.css'],
    });
    loadExtension(chrome, BACKGROUND);
    await chrome.runtime.onInstalled.fire({ reason: 'update' });
    await settle();
    assert.equal(chrome.registered.has(OLD_THIN_ID), false);
    assert.ok(chrome.calls.unregister.some((ids) => ids.includes(OLD_THIN_ID)));
    assert.deepEqual([...chrome.registered.keys()], [SCRIPT_ID]);
    assert.ok(!chrome.calls.insertCSS.some((c) => c.files.some((f) => f.includes('thin'))));
  });

  test('browser startup also drops the old thin scrollbar script', async () => {
    const chrome = createFakeChrome({ tabs: makeTabs() });
    chrome.registered.set(SCRIPT_ID, { id: SCRIPT_ID, excludeMatches: [] });
    chrome.registered.set(OLD_THIN_ID, { id: OLD_THIN_ID, css: ['assets/styles/thin-scrollbar.css'] });
    loadExtension(chrome, BACKGROUND);
    await chrome.runtime.onStartup.fire();
    await settle();
    assert.deepEqual([...chrome.registered.keys()], [SCRIPT_ID]);
  });
});

describe('settings from before site rules', () => {
  test('an update turns the whitelist into "show" rules before registering', async () => {
    const chrome = await start({ sync: { whitelist: ['shop.com'] } });
    assert.deepEqual(chrome.storage.sync.data.rules, { 'shop.com': 'show' });
    assert.deepEqual(chrome.registered.get(SCRIPT_ID).excludeMatches, ['*://shop.com/*', '*://www.shop.com/*']);
    assert.equal(frameOf(chrome, 2, 0).off, true);
  });

  test('listMode "include" becomes "hide" rules', async () => {
    const chrome = await start({ sync: { whitelist: ['shop.com'], listMode: 'include' } });
    assert.equal(chrome.storage.sync.data.scrollbarHidden, false);
    assert.equal(frameOf(chrome, 2, 0).off, false); // shop.com hides
    assert.equal(frameOf(chrome, 1, 0).off, true); // news.com shows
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

  test('a finished load re-applies the settings to that tab only (back/forward cache)', async () => {
    const chrome = await start();
    frameOf(chrome, 2, 0).off = true;
    reset(chrome);
    await chrome.tabs.onUpdated.fire(2, { status: 'complete' }, { id: 2, url: 'https://shop.com/' });
    await settle();
    assert.deepEqual(chrome.calls.executeScript, [{ tabId: 2 }]);
    assert.equal(frameOf(chrome, 2, 0).off, false);
  });

  test('a page left while the settings changed shows them when it comes back', async () => {
    const chrome = await start({ sync: { scrollbarHidden: false } });
    const shop = frameOf(chrome, 2, 0);
    shop.off = false;
    reset(chrome);
    await chrome.tabs.onUpdated.fire(2, { status: 'complete' }, { id: 2, url: 'https://shop.com/' });
    await settle();
    assert.equal(shop.off, true);
  });

  test('switching tabs only sets an icon that is out of date', async () => {
    const chrome = await start();
    reset(chrome);
    await chrome.tabs.onActivated.fire({ tabId: 1 });
    assert.equal(chrome.calls.setIcon.length, 0);
  });

  test('a closed tab is forgotten', async () => {
    const chrome = await start();
    chrome.tabsData.splice(1, 1);
    await chrome.tabs.onRemoved.fire(2);
    reset(chrome);
    chrome.tabsData.push({ id: 2, url: 'https://shop.com/', frames: [frame(0, 'shop.com')] });
    await chrome.tabs.onActivated.fire({ tabId: 2 });
    await settle();
    assert.equal(tabIconCalls(chrome).length, 1, 'tab id reused: icon set again');
  });
});

describe('browser restart and site access', () => {
  test('startup keeps the registration in line with stored settings', async () => {
    const chrome = createFakeChrome({ sync: { rules: { 'a.com': 'show' } }, tabs: makeTabs() });
    chrome.registered.set(SCRIPT_ID, { id: SCRIPT_ID, excludeMatches: [] }); // persisted from last session
    loadExtension(chrome, BACKGROUND);
    await chrome.runtime.onStartup.fire();
    await settle();
    assert.deepEqual(chrome.registered.get(SCRIPT_ID).excludeMatches, ['*://a.com/*', '*://www.a.com/*']);
    assert.equal(chrome.calls.executeScript.length, 0, 'tabs restored at startup load the registered CSS');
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

  test('events wait for old settings to be moved over', async () => {
    const chrome = createFakeChrome({ sync: { whitelist: ['shop.com'] }, tabs: makeTabs() });
    loadExtension(chrome, BACKGROUND);
    const installed = chrome.runtime.onInstalled.fire({ reason: 'update' });
    // A navigation while the migration is still running reads the migrated rules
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

  test('granting site access again re-applies to open tabs', async () => {
    const tabs = makeTabs();
    tabs[1].frames[0].hasCss = false;
    const chrome = createFakeChrome({ tabs });
    loadExtension(chrome, BACKGROUND);
    await chrome.permissions.onAdded.fire({ origins: ['<all_urls>'] });
    await settle();
    assert.deepEqual(
      chrome.calls.insertCSS.map((c) => c.target),
      [{ tabId: 2, frameIds: [0] }],
    );
  });
});

describe('toolbar icon decoding', () => {
  // Minimal fetch / createImageBitmap / OffscreenCanvas that count decodes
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
