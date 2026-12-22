// A small in-memory stand-in for the chrome.* APIs the extension uses, plus a loader that
// runs the real extension scripts against it in an isolated VM context.
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = path.resolve(__dirname, '../../../src');

const makeEvent = () => {
  const listeners = [];
  return {
    listeners,
    addListener: (fn) => listeners.push(fn),
    fire: (...args) => Promise.all(listeners.map((fn) => fn(...args))),
  };
};

const clone = (value) => (value === undefined ? undefined : JSON.parse(JSON.stringify(value)));

/** Tabs are { id, url, discarded?, unscriptable? }. */
const createFakeChrome = ({ sync = {}, local = {}, tabs = [] } = {}) => {
  const calls = { setIcon: [], executeScript: [], register: [], update: [], unregister: [] };
  const registered = new Map();
  const onChanged = makeEvent();

  const makeArea = (name, data) => ({
    data,
    get: async (defaults) => {
      const keys = typeof defaults === 'string' ? { [defaults]: undefined } : defaults || {};
      return clone({ ...keys, ...data });
    },
    set: async (values) => {
      const changes = {};
      for (const [key, value] of Object.entries(values)) {
        if (JSON.stringify(data[key]) === JSON.stringify(value)) continue;
        changes[key] = { oldValue: clone(data[key]), newValue: clone(value) };
        data[key] = clone(value);
      }
      // Like the browser, set() does not wait for onChanged listeners
      if (Object.keys(changes).length) onChanged.fire(changes, name);
    },
  });

  const findTab = (tabId) => {
    const tab = tabs.find((t) => t.id === tabId);
    if (!tab) throw new Error(`No tab with id: ${tabId}`);
    return tab;
  };

  const chrome = {
    calls,
    registered,
    tabsData: tabs,
    runtime: {
      id: 'test-extension',
      getURL: (p) => `chrome-extension://test-extension/${p.replace(/^\//, '')}`,
      onInstalled: makeEvent(),
      onStartup: makeEvent(),
    },
    storage: { sync: makeArea('sync', sync), local: makeArea('local', local), onChanged },
    // `access`: origin patterns the user allows ('<all_urls>' = every site)
    access: new Set(['<all_urls>']),
    permissions: {
      onAdded: makeEvent(),
      onRemoved: makeEvent(),
      contains: async ({ origins }) => origins.every((o) => chrome.access.has('<all_urls>') || chrome.access.has(o)),
    },
    commands: { onCommand: makeEvent() },
    action: {
      setIcon: async (details) => {
        calls.setIcon.push(details);
        if (details.tabId !== undefined) findTab(details.tabId);
      },
    },
    tabs: {
      query: async () => tabs.map(({ id, url, discarded }) => ({ id, url, discarded })),
      get: async (tabId) => {
        const { id, url } = findTab(tabId);
        return { id, url };
      },
      onUpdated: makeEvent(),
      onActivated: makeEvent(),
      onRemoved: makeEvent(),
    },
    scripting: {
      getRegisteredContentScripts: async ({ ids = [...registered.keys()] } = {}) =>
        ids.filter((id) => registered.has(id)).map((id) => clone(registered.get(id))),
      registerContentScripts: async (scripts) => {
        for (const s of scripts) {
          if (registered.has(s.id)) throw new Error(`Duplicate script ID '${s.id}'`);
          registered.set(s.id, clone(s));
          calls.register.push(clone(s));
        }
      },
      updateContentScripts: async (scripts) => {
        for (const s of scripts) {
          if (!registered.has(s.id)) throw new Error(`No script with ID '${s.id}'`);
          registered.set(s.id, { ...registered.get(s.id), ...clone(s) });
          calls.update.push(clone(s));
        }
      },
      unregisterContentScripts: async ({ ids }) => {
        ids.forEach((id) => registered.delete(id));
        calls.unregister.push(ids);
      },
      executeScript: async (details) => {
        calls.executeScript.push(details);
        if (findTab(details.target.tabId).unscriptable) throw new Error('Cannot access contents of the page');
        return [];
      },
    },
  };
  return chrome;
};

/**
 * Run the given extension scripts (paths relative to src/) in a fresh context that has
 * `chrome` and optional extra globals. Returns the context.
 */
const loadExtension = (chrome, scripts, extraGlobals = {}) => {
  const context = vm.createContext({ chrome, console, URL, Blob, ...extraGlobals });
  for (const file of scripts) {
    vm.runInContext(fs.readFileSync(path.join(SRC, file), 'utf8'), context, { filename: file });
  }
  return context;
};

/** Let queued promise chains (the background's job queue) run to completion. */
const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise((resolve) => setImmediate(resolve));
};

module.exports = { createFakeChrome, loadExtension, settle };
