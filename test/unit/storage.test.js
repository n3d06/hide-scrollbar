const { afterEach, describe, test } = require('node:test');
const assert = require('node:assert/strict');

require('../../src/shared/constants.js');
require('../../src/features/whitelist.js');
require('../../src/shared/storage.js');

const {
  applyTheme,
  getHideCount,
  getSyncState,
  migrateLegacySettings,
  normalizeSyncState,
  parseBackup,
  setHideCount,
  setSyncValue,
} = globalThis.ScrollHideStorage;
const { DEFAULT_SYNC_STATE } = globalThis.ScrollHideConstants;

// Minimal chrome.storage mock with the MV3 Promise API
const mockArea = (initial = {}) => {
  const data = { ...initial };
  return {
    data,
    get: async (defaults) => ({ ...defaults, ...data }),
    set: async (value) => Object.assign(data, value),
  };
};

const mockChrome = ({ sync = {}, local = {} } = {}) => {
  globalThis.chrome = {
    runtime: { id: 'test-extension' },
    storage: { sync: mockArea(sync), local: mockArea(local) },
  };
  return globalThis.chrome.storage;
};

afterEach(() => {
  delete globalThis.chrome;
});

describe('normalizeSyncState', () => {
  test('defaults for an empty or invalid object', () => {
    for (const raw of [undefined, null, 'x', {}]) {
      assert.deepEqual(normalizeSyncState(raw), DEFAULT_SYNC_STATE);
    }
  });

  test('hiding stays on unless explicitly false', () => {
    assert.equal(normalizeSyncState({ scrollbarHidden: undefined }).scrollbarHidden, true);
    assert.equal(normalizeSyncState({ scrollbarHidden: 0 }).scrollbarHidden, true);
    assert.equal(normalizeSyncState({ scrollbarHidden: false }).scrollbarHidden, false);
  });

  test('cleans rules and drops unknown themes', () => {
    const state = normalizeSyncState({ rules: { 'A.com': 'hide', 'b.com': 'nope' }, theme: 'purple' });
    assert.deepEqual(state.rules, { 'a.com': 'hide' });
    assert.equal(state.theme, 'system');
  });

  test('keeps valid values', () => {
    const raw = { scrollbarHidden: false, rules: { 'a.com': 'hide' }, theme: 'dark' };
    assert.deepEqual(normalizeSyncState(raw), raw);
  });
});

describe('parseBackup', () => {
  test('restores only valid keys', () => {
    assert.deepEqual(
      parseBackup({ scrollbarHidden: 'yes', rules: { 'B.com': 'hide', '# note': 'show' }, theme: 'dark', extra: 1 }),
      { rules: { 'b.com': 'hide' }, theme: 'dark' },
    );
  });

  test('a backup from before site rules: the whitelist becomes "show" rules', () => {
    assert.deepEqual(parseBackup({ scrollbarHidden: true, whitelist: ['B.com', '# note', 'a.com'] }), {
      scrollbarHidden: true,
      rules: { 'a.com': 'show', 'b.com': 'show' },
    });
  });

  test('a backup with listMode "include": "hide" rules, nothing hidden elsewhere', () => {
    assert.deepEqual(parseBackup({ scrollbarHidden: true, whitelist: ['youtube.com'], listMode: 'include' }), {
      scrollbarHidden: false,
      rules: { 'youtube.com': 'hide' },
    });
  });

  test('a partial backup leaves other settings out', () => {
    assert.deepEqual(parseBackup({ scrollbarHidden: false }), { scrollbarHidden: false });
  });

  test('rejects anything that is not an object', () => {
    for (const data of [null, 'x', 42, ['a.com']]) assert.equal(parseBackup(data), null);
  });
});

describe('migrateLegacySettings', () => {
  test('turns a stored whitelist into "show" rules and keeps the old key', async () => {
    const { sync } = mockChrome({ sync: { scrollbarHidden: true, whitelist: ['a.com'] } });
    await migrateLegacySettings();
    assert.deepEqual(sync.data.rules, { 'a.com': 'show' });
    assert.equal(sync.data.scrollbarHidden, true);
    assert.deepEqual(sync.data.whitelist, ['a.com']);
  });

  test('listMode "include" becomes "hide" rules with the default set to show', async () => {
    const { sync } = mockChrome({ sync: { scrollbarHidden: true, whitelist: ['youtube.com'], listMode: 'include' } });
    await migrateLegacySettings();
    assert.deepEqual(sync.data.rules, { 'youtube.com': 'hide' });
    assert.equal(sync.data.scrollbarHidden, false);
  });

  test('runs once: existing rules are left alone', async () => {
    const { sync } = mockChrome({ sync: { whitelist: ['a.com'], rules: { 'b.com': 'hide' } } });
    await migrateLegacySettings();
    assert.deepEqual(sync.data.rules, { 'b.com': 'hide' });
  });

  test('nothing to do for a fresh install or outside an extension', async () => {
    const { sync } = mockChrome();
    await migrateLegacySettings();
    assert.equal(sync.data.rules, undefined);
    delete globalThis.chrome;
    await assert.doesNotReject(migrateLegacySettings());
  });
});

describe('getSyncState', () => {
  test('fills in defaults for missing keys', async () => {
    mockChrome({ sync: { rules: { 'a.com': 'hide' } } });
    assert.deepEqual(await getSyncState(), { ...DEFAULT_SYNC_STATE, rules: { 'a.com': 'hide' } });
  });

  test('normalizes what is stored', async () => {
    mockChrome({ sync: { scrollbarHidden: null, theme: 42 } });
    assert.deepEqual(await getSyncState(), DEFAULT_SYNC_STATE);
  });

  test('returns defaults outside an extension', async () => {
    assert.deepEqual(await getSyncState(), DEFAULT_SYNC_STATE);
  });

  test('returns defaults when the extension context is gone', async () => {
    mockChrome({ sync: { scrollbarHidden: false } });
    delete globalThis.chrome.runtime.id;
    assert.deepEqual(await getSyncState(), DEFAULT_SYNC_STATE);
  });

  test('propagates storage errors', async () => {
    mockChrome().sync.get = async () => {
      throw new Error('QUOTA');
    };
    await assert.rejects(getSyncState(), /QUOTA/);
  });
});

describe('setSyncValue', () => {
  test('writes to chrome.storage.sync', async () => {
    const { sync } = mockChrome();
    await setSyncValue({ scrollbarHidden: false });
    assert.equal(sync.data.scrollbarHidden, false);
  });

  test('is a no-op outside an extension', async () => {
    await assert.doesNotReject(setSyncValue({ scrollbarHidden: false }));
  });
});

describe('hide counter', () => {
  test('reads and writes chrome.storage.local', async () => {
    const { local } = mockChrome({ local: { hideCount: 5 } });
    assert.equal(await getHideCount(), 5);
    await setHideCount(6);
    assert.equal(local.data.hideCount, 6);
  });

  test('0 when unset, corrupt or outside an extension', async () => {
    assert.equal(await getHideCount(), 0);
    mockChrome({ local: { hideCount: 'NaN' } });
    assert.equal(await getHideCount(), 0);
  });
});

describe('applyTheme', () => {
  const fakeElement = () => {
    const attrs = new Map();
    return {
      attrs,
      setAttribute: (k, v) => attrs.set(k, v),
      removeAttribute: (k) => attrs.delete(k),
    };
  };

  test('sets data-theme for light and dark', () => {
    const el = fakeElement();
    applyTheme('dark', el);
    assert.equal(el.attrs.get('data-theme'), 'dark');
    applyTheme('light', el);
    assert.equal(el.attrs.get('data-theme'), 'light');
  });

  test('removes data-theme for system or unknown values', () => {
    const el = fakeElement();
    applyTheme('dark', el);
    applyTheme('system', el);
    assert.equal(el.attrs.has('data-theme'), false);
    applyTheme('dark', el);
    applyTheme('purple', el);
    assert.equal(el.attrs.has('data-theme'), false);
  });

  test('does nothing without a target (service worker)', () => {
    assert.doesNotThrow(() => applyTheme('dark'));
  });
});
