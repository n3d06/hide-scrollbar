// Just enough of a page for the web-frame role of engine.js: an element tree with shadow roots,
// adoptedStyleSheets, constructed style sheets and mutation observers.
class FakeSheet {
  constructor() {
    this.disabled = false;
    this.text = '';
  }
  replaceSync(text) {
    this.text = text;
  }
}

const observers = new Set();
const notify = (parent, addedNodes, removedNodes = []) => {
  for (const observer of observers) observer.collect(parent, addedNodes, removedNodes);
};

class FakeMutationObserver {
  constructor(callback) {
    this.callback = callback;
    this.targets = new Set();
    this.records = [];
    observers.add(this);
  }
  observe(target) {
    this.targets.add(target);
  }
  disconnect() {
    this.targets.clear();
    this.records = [];
  }
  takeRecords() {
    return this.records.splice(0);
  }
  collect(parent, addedNodes, removedNodes) {
    let node = parent;
    while (node && !this.targets.has(node)) node = node.parentNode;
    if (!node) return;
    if (!this.records.length) {
      queueMicrotask(() => {
        const records = this.takeRecords();
        if (records.length) this.callback(records, this);
      });
    }
    this.records.push({ type: 'childList', target: parent, addedNodes, removedNodes });
  }
}

class FakeNode {
  constructor(nodeType) {
    this.nodeType = nodeType;
    this.parentNode = null;
    this.children = [];
  }
  get childNodes() {
    return this.children;
  }
  get firstElementChild() {
    return this.children[0] ?? null;
  }
  get childElementCount() {
    return this.children.length;
  }
  get nextElementSibling() {
    const siblings = this.parentNode?.children ?? [];
    return siblings[siblings.indexOf(this) + 1] ?? null;
  }
  get isConnected() {
    let node = this;
    while (node.parentNode || node.host) node = node.parentNode ?? node.host;
    return node.nodeType === 9;
  }
  getRootNode() {
    let node = this;
    while (node.parentNode) node = node.parentNode;
    return node;
  }
  append(...nodes) {
    for (const node of nodes) {
      node.parentNode = this;
      this.children.push(node);
    }
    notify(this, nodes);
  }
  querySelectorAll() {
    return this.children.flatMap((child) => [child, ...child.querySelectorAll('*')]);
  }
  getElementsByTagName() {
    return this.querySelectorAll('*');
  }
}

class FakeShadowRoot extends FakeNode {
  constructor(host, mode) {
    super(11);
    this.host = host;
    this.mode = mode;
    this.adoptedStyleSheets = [];
  }
}

class FakeElement extends FakeNode {
  constructor(name) {
    super(1);
    this.localName = name;
    this.tagName = name.toUpperCase();
    this.shadow = null;
  }
  get shadowRoot() {
    return this.shadow?.mode === 'open' ? this.shadow : null;
  }
  attachShadow({ mode }) {
    this.shadow = new FakeShadowRoot(this, mode);
    return this.shadow;
  }
}

/** Globals of one frame, plus helpers that act on it. */
const createFrame = ({ url = 'https://news.com/', origin, ancestorOrigins = [], readyState = 'loading' } = {}) => {
  const listeners = {};
  const addEventListener = (type, fn) => (listeners[type] ??= []).push(fn);
  const removeEventListener = (type, fn) => (listeners[type] = (listeners[type] ?? []).filter((f) => f !== fn));
  // The engine keeps a timer going while it hides; it must not keep the test process alive
  const timeout = (fn, ms) => setTimeout(fn, ms).unref();
  const document = new FakeNode(9);
  const root = new FakeElement('html');
  Object.assign(document, { documentElement: root, adoptedStyleSheets: [], readyState, addEventListener });
  document.append(root);
  const { hostname, href, protocol, origin: urlOrigin } = new URL(url);
  const location = { hostname, href, protocol, origin: urlOrigin, ancestorOrigins };

  const globals = {
    document,
    location,
    origin: origin ?? urlOrigin,
    addEventListener,
    removeEventListener,
    CSSStyleSheet: FakeSheet,
    MutationObserver: FakeMutationObserver,
    Node: FakeNode,
    Element: FakeElement,
    HTMLElement: FakeElement,
    ShadowRoot: FakeShadowRoot,
    queueMicrotask,
    setTimeout: timeout,
    clearTimeout,
    requestAnimationFrame: (fn) => timeout(fn, 0),
    requestIdleCallback: (fn) => timeout(() => fn({ timeRemaining: () => 50, didTimeout: false }), 0),
  };
  return {
    document,
    root,
    globals,
    element: (name = 'div') => new FakeElement(name),
    fire: (type, event = {}) => (listeners[type] ?? []).forEach((fn) => fn({ type, ...event })),
    listenerCount: () => Object.values(listeners).flat().length,
  };
};

module.exports = { createFrame };
