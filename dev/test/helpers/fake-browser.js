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

  const uncheckedErrors = [];

  const chrome = {
    calls,
    uncheckedErrors,
    registered,
    tabsData: tabs,
    runtime: {
      id: 'test-extension',
      getPlatformInfo: async () => ({}),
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
      // Like Chrome: a failure never rejects the promise, it is only visible as lastError in a callback
      setIcon: async (details, callback) => {
        calls.setIcon.push(details);
        let lastError;
        if (details.tabId !== undefined && !tabs.some((t) => t.id === details.tabId)) {
          lastError = { message: `No tab with id: ${details.tabId}.` };
        }
        let checked = !lastError;
        Object.defineProperty(chrome.runtime, 'lastError', {
          configurable: true,
          get: () => {
            checked = true;
            return lastError;
          },
        });
        callback?.();
        delete chrome.runtime.lastError;
        if (!checked) uncheckedErrors.push(lastError.message);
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

const loadExtension = (chrome, scripts, extraGlobals = {}) => {
  const context = vm.createContext({ chrome, console, URL, Blob, setInterval: () => 0, ...extraGlobals });
  for (const file of scripts) {
    vm.runInContext(fs.readFileSync(path.join(SRC, file), 'utf8'), context, { filename: file });
  }
  return context;
};

const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise((resolve) => setImmediate(resolve));
};

module.exports = { createFakeChrome, loadExtension, settle };
