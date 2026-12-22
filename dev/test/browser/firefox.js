// Drives Firefox (or a browser built on it) over WebDriver BiDi: node firefox.js
const { spawn } = require('child_process');
const fs = require('fs');
const net = require('net');
const path = require('path');
const { MEASURE, servePages } = require('./pages.js');
const { allHidden, allShown, cleanUp, createReport, findBrowser, makeProfile, sleep } = require('./helpers.js');

const EXTENSION = path.resolve(__dirname, '../../../dist/firefox');
const UUID = '3f1c2a7e-5b1d-4c5a-9e53-0a1b2c3d4e5f';

const freePort = () =>
  new Promise((resolve) => {
    const server = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });

const writePrefs = (profile) => {
  const { id } = JSON.parse(fs.readFileSync(path.join(EXTENSION, 'manifest.json'), 'utf8')).browser_specific_settings
    .gecko;
  const prefs = {
    'extensions.webextensions.uuids': JSON.stringify({ [id]: UUID }),
    'widget.windows.overlay-scrollbars.enabled': false,
    'ui.useOverlayScrollbars': 0,
    'browser.shell.checkDefaultBrowser': false,
    'datareporting.policy.dataSubmissionEnabled': false,
  };
  const lines = Object.entries(prefs).map(([key, value]) => `user_pref("${key}", ${JSON.stringify(value)});`);
  fs.writeFileSync(path.join(profile, 'user.js'), lines.join('\n'));
};

const connect = async (port) => {
  for (let i = 0; i < 75; i++) {
    const socket = await new Promise((resolve) => {
      const attempt = new WebSocket(`ws://127.0.0.1:${port}/session`);
      attempt.onopen = () => resolve(attempt);
      attempt.onerror = () => resolve(null);
    });
    if (socket) return socket;
    await sleep(400);
  }
  throw new Error('The browser does not answer');
};

const createClient = (socket) => {
  const waiting = new Map();
  let nextId = 0;
  socket.onmessage = ({ data }) => {
    const { id, type, result, error, message } = JSON.parse(data);
    if (!waiting.has(id)) return;
    const { resolve, reject, method } = waiting.get(id);
    waiting.delete(id);
    if (type === 'error') reject(new Error(`${method}: ${error} ${message}`));
    else resolve(result);
  };
  return (method, params = {}) =>
    new Promise((resolve, reject) => {
      waiting.set(++nextId, { resolve, reject, method });
      socket.send(JSON.stringify({ id: nextId, method, params }));
    });
};

const run = async (send, port, { check }) => {
  const site = `http://localhost:${port}`;
  const evaluate = async (context, expression) => {
    const { type, result, exceptionDetails } = await send('script.evaluate', {
      expression: `(async () => JSON.stringify(await (${expression})))()`,
      target: { context },
      awaitPromise: true,
    });
    if (type === 'exception') throw new Error(`${expression.slice(0, 80)}: ${exceptionDetails.text}`);
    return result.value === undefined ? undefined : JSON.parse(result.value);
  };
  const open = async (url, wait = 700) => {
    const { context } = await send('browsingContext.create', { type: 'tab' });
    await send('browsingContext.navigate', { context, url, wait: 'complete' });
    await sleep(wait);
    return context;
  };
  const width = (context) => evaluate(context, MEASURE.page);
  const flash = async () => [...new Set(await evaluate(await open(`${site}/flash`, 900), 'widths'))];

  await send('session.new', { capabilities: {} });
  const before = await open(`${site}/long`);
  check('scrollbars take up space without the extension', allShown(await width(before)));
  await send('webExtension.install', { extensionData: { type: 'path', path: EXTENSION } });
  await sleep(2000);
  check('a tab opened before the install', allHidden(await width(before)));

  for (const name of ['long', 'csp', 'fight']) check(`/${name}`, allHidden(await width(await open(`${site}/${name}`))));
  const frames = await open(`${site}/frames`, 1200);
  const crossSite = async () => {
    const { contexts } = await send('browsingContext.getTree', { root: frames });
    return width(contexts[0].children.find(({ url }) => url.includes('127.0.0.1')).context);
  };
  const shadow = await open(`${site}/shadow`, 1500);
  const everything = async () => [
    await width(before),
    await crossSite(),
    await evaluate(frames, MEASURE.localFrames),
    await evaluate(shadow, MEASURE.shadows),
  ];
  check('iframes and shadow roots', allHidden(...(await everything())), await everything());
  let seen = await flash();
  check('on: never shown while loading', seen.length > 0 && allHidden(seen), seen);
  await evaluate(before, '(document.adoptedStyleSheets = [], 1)');
  await sleep(1300);
  check('the page drops the sheet', allHidden(await width(before)));

  // BiDi may not navigate to extension pages, so the browser's own window opens the popup page
  const popupUrl = `moz-extension://${UUID}/popup.html`;
  const chromeTree = await send('browsingContext.getTree', { 'moz:scope': 'chrome' });
  await send('script.evaluate', {
    expression: `gBrowser.selectedTab = gBrowser.addTrustedTab('${popupUrl}'); 1`,
    target: { context: chromeTree.contexts[0].context },
    awaitPromise: false,
  });
  await sleep(1200);
  const popup = (await send('browsingContext.getTree')).contexts.find(({ url }) => url === popupUrl)?.context;
  if (!popup) throw new Error('The popup page did not open');
  const store = async (settings) => {
    await evaluate(popup, `browser.storage.sync.set(${JSON.stringify(settings)}).then(() => 1)`);
    await sleep(600);
  };

  await store({ scrollbarHidden: false });
  check('off: everything shows', allShown(...(await everything())), await everything());
  seen = await flash();
  check('off: never hidden while loading', seen.length > 0 && allShown(seen), seen);
  await store({ scrollbarHidden: true, rules: { '127.0.0.1': 'show' } });
  check('a "show" rule for the iframe only', allHidden(await width(before)) && allShown(await crossSite()));
};

const main = async () => {
  const report = createReport('firefox');
  const binary = findBrowser('FIREFOX_BIN');
  if (!binary) throw new Error('No Firefox browser found, set FIREFOX_BIN');
  const server = await servePages();
  const profile = makeProfile();
  writePrefs(profile);
  const port = await freePort();
  const flags = ['--headless', '--no-remote', '--profile', profile, '--remote-debugging-port', String(port)];
  const browser = spawn(binary, [...flags, '--remote-allow-system-access'], {
    stdio: 'ignore',
    env: { ...process.env, MOZ_REMOTE_ALLOW_SYSTEM_ACCESS: '1' },
  });
  try {
    const send = createClient(await connect(port));
    await run(send, server.address().port, report);
    send('browser.close').catch(() => {});
  } catch (err) {
    report.check('ran to the end', false, String(err));
    browser.kill();
  }
  await cleanUp(browser, profile);
  process.exit(report.failures() ? 1 : 0);
};

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
