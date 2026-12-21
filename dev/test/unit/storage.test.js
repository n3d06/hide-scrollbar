const { afterEach, describe, test } = require('node:test');
const assert = require('node:assert/strict');

require('../../../src/shared/constants.js');
require('../../../src/features/rules.js');
require('../../../src/shared/storage.js');

const { getSyncState, migrateLegacySettings, normalizeSyncState, setSyncValue } = globalThis.ScrollHideStorage;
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

  test('thin scrollbar stays on unless explicitly false', () => {
    assert.equal(normalizeSyncState({}).thinScrollbar, true);
    assert.equal(normalizeSyncState({ thinScrollbar: null }).thinScrollbar, true);
    assert.equal(normalizeSyncState({ thinScrollbar: false }).thinScrollbar, false);
  });

  test('cleans rules and drops unknown keys', () => {
    const state = normalizeSyncState({ rules: { 'A.com': 'hide', 'b.com': 'nope' }, theme: 'dark' });
    assert.deepEqual(state, { scrollbarHidden: true, thinScrollbar: true, rules: { 'a.com': 'hide' } });
  });

  test('keeps valid values', () => {
    const raw = { scrollbarHidden: false, thinScrollbar: false, rules: { 'a.com': 'hide' } };
    assert.deepEqual(normalizeSyncState(raw), raw);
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
