const { afterEach, describe, test } = require('node:test');
const assert = require('node:assert/strict');

require('../../../src/engine.js');

const { changesSettings, getSyncState, migrateLegacySettings, normalizeSyncState, setSyncValue } =
  globalThis.ScrollHideStorage;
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

  test('a thinScrollbar key stored by an older version is ignored', () => {
    assert.deepEqual(DEFAULT_SYNC_STATE, { scrollbarHidden: true, rules: {} });
    assert.deepEqual(normalizeSyncState({ thinScrollbar: false }), { scrollbarHidden: true, rules: {} });
  });

  test('cleans rules and drops unknown keys', () => {
    const state = normalizeSyncState({ rules: { 'A.com': 'hide', 'b.com': 'nope' }, theme: 'dark' });
    assert.deepEqual(state, { scrollbarHidden: true, rules: { 'a.com': 'hide' } });
  });

  test('keeps valid values', () => {
    const raw = { scrollbarHidden: false, rules: { 'a.com': 'hide' } };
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

describe('long rule lists', () => {
  const makeRules = (count) =>
    Object.fromEntries(Array.from({ length: count }, (_, i) => [`site-${i}.example.com`, i % 2 ? 'hide' : 'show']));
  const itemBytes = (key, value) => Buffer.byteLength(key + JSON.stringify(value));

  test('a short list stays in one item, as older versions stored it', async () => {
    const { sync } = mockChrome();
    await setSyncValue({ rules: { 'a.com': 'show' } });
    assert.deepEqual(sync.data, { rules: { 'a.com': 'show' } });
  });

  test('a long list is split into items under 8 KB and read back whole', async () => {
    const { sync } = mockChrome();
    const rules = makeRules(2000);
    await setSyncValue({ rules });
    const items = Object.entries(sync.data);
    assert.ok(items.length > 1);
    for (const [key, value] of items) assert.ok(itemBytes(key, value) <= 8192, key);
    assert.deepEqual((await getSyncState()).rules, normalizeSyncState({ rules }).rules);
  });

  test('Unicode domains count in bytes', async () => {
    const { sync } = mockChrome();
    await setSyncValue({
      rules: Object.fromEntries(Array.from({ length: 600 }, (_, i) => [`${'ü'.repeat(20)}${i}.de`, 'hide'])),
    });
    for (const [key, value] of Object.entries(sync.data)) assert.ok(itemBytes(key, value) <= 8192, key);
  });

  test('a list that gets shorter leaves no old rules behind', async () => {
    mockChrome();
    await setSyncValue({ rules: makeRules(2000) });
    await setSyncValue({ rules: { 'a.com': 'hide' } });
    assert.deepEqual((await getSyncState()).rules, { 'a.com': 'hide' });
  });

  test('a change in any of the items counts as a settings change', () => {
    assert.equal(changesSettings({ rules3: {} }, 'sync'), true);
    assert.equal(changesSettings({ rules: {} }, 'sync'), true);
    assert.equal(changesSettings({ scrollbarHidden: {} }, 'sync'), true);
    assert.equal(changesSettings({ theme: {}, rulesText: {} }, 'sync'), false);
    assert.equal(changesSettings({ rules: {} }, 'local'), false);
  });
});
