const { describe, test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { createFakeChrome } = require('../helpers/fake-browser.js');
const { createFrame } = require('../helpers/fake-dom.js');

const ENGINE = fs.readFileSync(path.resolve(__dirname, '../../../src/engine.js'), 'utf8');

const settle = () => new Promise((resolve) => setTimeout(resolve, 40));

/** Starts the engine in a frame without waiting for anything. */
const load = ({ sync = {}, ...options } = {}) => {
  const chrome = createFakeChrome({ sync });
  chrome.dom = { openOrClosedShadowRoot: (el) => el.shadow };
  const frame = createFrame(options);
  const context = vm.createContext({ chrome, console, URL, ...frame.globals });
  context.self = context;
  context.window = context;
  context.top = context;
  const run = () => vm.runInContext(ENGINE, context);
  run();
  return { chrome, context, frame, run };
};

const start = async (options) => {
  const page = load(options);
  await settle();
  return page;
};

const isHiding = (node) => node.adoptedStyleSheets.some((s) => !s.disabled && s.text.includes('scrollbar-width'));
const setSync = async (chrome, values) => {
  await chrome.storage.sync.set(values);
  await settle();
};

describe('first paint', () => {
  test('a loading page hides at once, before storage answers', () => {
    const { frame } = load();
    assert.equal(isHiding(frame.document), true);
  });

  test('a page that has already loaded waits for the settings, so nothing flashes', async () => {
    const { frame } = load({ readyState: 'complete', sync: { scrollbarHidden: false } });
    assert.equal(isHiding(frame.document), false);
    await settle();
    assert.equal(isHiding(frame.document), false);
  });

  test('a page that has already loaded hides once the settings say so', async () => {
    const { frame } = await start({ readyState: 'complete' });
    assert.equal(isHiding(frame.document), true);
  });

  test('a wrong first guess is corrected by the stored settings', async () => {
    const { frame } = await start({ sync: { rules: { 'news.com': 'show' } } });
    assert.equal(isHiding(frame.document), false);
  });

  test('unreadable settings leave the page as it started', async () => {
    const page = load();
    page.chrome.storage.sync.get = async () => {
      throw new Error('gone');
    };
    page.chrome.storage.onChanged.fire({ scrollbarHidden: { newValue: false } }, 'sync');
    await settle();
    assert.equal(isHiding(page.frame.document), true);
  });
});

describe('which site a frame belongs to', () => {
  const RULES = { sync: { rules: { 'news.com': 'show' } } };

  test('its own host, whatever embeds it', async () => {
    const video = await start({ ...RULES, url: 'https://video.com/', ancestorOrigins: ['https://news.com'] });
    assert.equal(isHiding(video.frame.document), true);
    const news = await start({ ...RULES, url: 'https://www.news.com/', ancestorOrigins: ['https://video.com'] });
    assert.equal(isHiding(news.frame.document), false);
  });

  test('about:blank and srcdoc frames follow the origin they inherit', async () => {
    const { frame } = await start({ ...RULES, url: 'about:srcdoc', origin: 'https://news.com' });
    assert.equal(isHiding(frame.document), false);
  });

  test('a sandboxed frame without an origin follows the page around it', async () => {
    const { frame } = await start({
      ...RULES,
      url: 'about:srcdoc',
      origin: 'null',
      ancestorOrigins: ['https://news.com', 'https://video.com'],
    });
    assert.equal(isHiding(frame.document), false);
  });

  test('without any host it follows the default', async () => {
    const page = { url: 'about:blank', origin: 'null' };
    assert.equal(isHiding((await start({ ...page })).frame.document), true);
    assert.equal(isHiding((await start({ ...page, sync: { scrollbarHidden: false } })).frame.document), false);
  });
});

describe('settings changes', () => {
  test('toggling follows the default and the rules, without the background', async () => {
    const { chrome, frame } = await start();
    await setSync(chrome, { scrollbarHidden: false });
    assert.equal(isHiding(frame.document), false);
    await setSync(chrome, { rules: { 'news.com': 'hide' } });
    assert.equal(isHiding(frame.document), true);
    await setSync(chrome, { rules: {} });
    assert.equal(isHiding(frame.document), false);
    await setSync(chrome, { scrollbarHidden: true });
    assert.equal(isHiding(frame.document), true);
  });

  test('many quick changes end in the last one, even when reads answer out of order', async () => {
    const { chrome, frame } = await start();
    const get = chrome.storage.sync.get;
    let delay = 25;
    chrome.storage.sync.get = async (...args) => {
      const value = await get(...args);
      await new Promise((resolve) => setTimeout(resolve, (delay -= 5)));
      return value;
    };
    for (const hidden of [false, true, false]) {
      chrome.storage.sync.set({ scrollbarHidden: hidden });
      await new Promise((resolve) => setImmediate(resolve));
    }
    await settle();
    await settle();
    assert.equal(isHiding(frame.document), false);
  });

  test('unrelated changes do not even read the settings', async () => {
    const { chrome } = await start();
    let reads = 0;
    const get = chrome.storage.sync.get;
    chrome.storage.sync.get = (...args) => {
      reads++;
      return get(...args);
    };
    await setSync(chrome, { theme: 'dark' });
    await chrome.storage.local.set({ scrollbarHidden: false });
    await settle();
    assert.equal(reads, 0);
  });

  test('a page back from the back/forward cache catches up', async () => {
    const { chrome, frame } = await start();
    chrome.storage.sync.data.scrollbarHidden = false; // changed while the page was frozen: no event
    frame.fire('pageshow', { persisted: false });
    await settle();
    assert.equal(isHiding(frame.document), true, 'a normal pageshow needs no re-read');
    frame.fire('pageshow', { persisted: true });
    await settle();
    assert.equal(isHiding(frame.document), false);
  });
});

describe('shadow DOM', () => {
  const withShadow = (frame, mode) => {
    const host = frame.element('x-list');
    const shadow = host.attachShadow({ mode });
    return { host, shadow };
  };

  for (const mode of ['open', 'closed']) {
    test(`an ${mode} shadow root added later is hidden, and follows toggles`, async () => {
      const { chrome, frame } = await start();
      const { host, shadow } = withShadow(frame, mode);
      const wrapper = frame.element();
      wrapper.append(host);
      frame.root.append(wrapper);
      await settle();
      assert.equal(isHiding(shadow), true);
      await setSync(chrome, { scrollbarHidden: false });
      assert.equal(isHiding(shadow), false);
      await setSync(chrome, { scrollbarHidden: true });
      assert.equal(isHiding(shadow), true);
    });
  }

  test('a shadow root attached after the element was added is found', async () => {
    const { frame } = await start();
    const host = frame.element('x-list');
    frame.root.append(host);
    await settle();
    const shadow = host.attachShadow({ mode: 'closed' });
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal(isHiding(shadow), true);
  });

  test('nested shadow roots, and ones added inside a known shadow root', async () => {
    const { frame } = await start();
    const outer = withShadow(frame, 'open');
    const inner = withShadow(frame, 'closed');
    outer.shadow.append(inner.host);
    frame.root.append(outer.host);
    await settle();
    assert.equal(isHiding(inner.shadow), true);
    const late = withShadow(frame, 'open');
    inner.shadow.append(late.host);
    await settle();
    assert.equal(isHiding(late.shadow), true);
  });

  test('shadow roots that appeared while showing are found when hiding starts', async () => {
    const { chrome, frame } = await start({ sync: { scrollbarHidden: false } });
    const { host, shadow } = withShadow(frame, 'open');
    frame.root.append(host);
    await settle();
    assert.equal(isHiding(shadow), false);
    await setSync(chrome, { scrollbarHidden: true });
    assert.equal(isHiding(shadow), true);
  });

  test('every root shares one sheet', async () => {
    const { frame } = await start();
    const { host, shadow } = withShadow(frame, 'open');
    frame.root.append(host);
    await settle();
    assert.equal(shadow.adoptedStyleSheets.length, 1);
    assert.equal(shadow.adoptedStyleSheets[0], frame.document.adoptedStyleSheets[0]);
  });
});

describe('living with the page', () => {
  test('keeps the style sheets the page adopted', async () => {
    const { frame, chrome } = await start({ readyState: 'complete', sync: { scrollbarHidden: false } });
    const own = { text: 'page', disabled: false };
    frame.document.adoptedStyleSheets = [own];
    await setSync(chrome, { scrollbarHidden: true });
    assert.ok(frame.document.adoptedStyleSheets.includes(own));
    assert.equal(isHiding(frame.document), true);
  });

  test('puts the sheet back when the page drops it', async () => {
    const { frame } = await start();
    frame.document.adoptedStyleSheets = [];
    frame.root.append(frame.element());
    await settle();
    assert.equal(isHiding(frame.document), true);
  });

  test('puts the sheet back even on a page that changes nothing else', async () => {
    const { frame } = await start();
    frame.document.adoptedStyleSheets = [];
    await new Promise((resolve) => setTimeout(resolve, 1200));
    assert.equal(isHiding(frame.document), true);
  });

  test('running twice in one frame changes nothing', async () => {
    const { chrome, frame, run } = await start();
    const listeners = chrome.storage.onChanged.listeners.length + frame.listenerCount();
    run();
    await settle();
    assert.equal(chrome.storage.onChanged.listeners.length + frame.listenerCount(), listeners);
    assert.equal(frame.document.adoptedStyleSheets.length, 1);
  });

  test('never starts the background role', async () => {
    const { chrome } = await start();
    assert.equal(chrome.tabs.onUpdated.listeners.length + chrome.runtime.onInstalled.listeners.length, 0);
    assert.equal(chrome.registered.size, 0);
  });
});

describe('after the extension was updated or reloaded', () => {
  const invalidate = (chrome) => {
    const fail = () => {
      throw new Error('Extension context invalidated.');
    };
    delete chrome.runtime.id;
    chrome.dom.openOrClosedShadowRoot = fail;
    chrome.storage.onChanged.removeListener = fail;
  };

  for (const name of ['x-late', 'div']) {
    test(`the old copy goes quiet without an error when the page adds <${name}>`, async (t) => {
      const errors = [];
      const onError = (err) => errors.push(err);
      process.on('uncaughtException', onError);
      t.after(() => process.off('uncaughtException', onError));
      const { chrome, frame } = await start();
      invalidate(chrome);
      frame.root.append(frame.element(name), frame.element(name));
      await settle();
      frame.root.append(frame.element(name));
      await settle();
      assert.deepEqual(errors, []);
      assert.equal(frame.listenerCount(), 0);
      assert.equal(isHiding(frame.document), true, 'its sheet stays until the new copy takes over');
    });
  }
});
