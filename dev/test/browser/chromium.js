// Drives a Chromium browser over the DevTools pipe: node chromium.js <pages|settings|lifecycle|idle|speed>
const { spawn } = require('child_process');
const path = require('path');
const { MEASURE, servePages } = require('./pages.js');
const {
  allHidden,
  allShown,
  cleanUp,
  createReport,
  findBrowser,
  makeProfile,
  sleep,
  waitFor,
} = require('./helpers.js');

const EXTENSION = path.resolve(__dirname, '../../../dist/chrome');

const launch = async (binary, profile) => {
  const flags = [
    '--headless=new',
    '--remote-debugging-pipe',
    '--enable-unsafe-extension-debugging',
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1000,800',
    `--user-data-dir=${profile}`,
    'about:blank',
  ];
  const browser = spawn(binary, flags, { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const waiting = new Map();
  const exceptions = [];
  let nextId = 0;
  let buffer = '';
  browser.stdio[4].on('data', (data) => {
    const messages = (buffer + data).split('\0');
    buffer = messages.pop();
    for (const text of messages) {
      const { id, result, error, method: event, params: details } = JSON.parse(text);
      if (event === 'Runtime.exceptionThrown') exceptions.push(details.exceptionDetails.exception?.description);
      if (!waiting.has(id)) continue;
      const { resolve, reject, method } = waiting.get(id);
      waiting.delete(id);
      if (error) reject(new Error(`${method}: ${error.message}`));
      else resolve(result);
    }
  });
  const send = (method, params = {}, sessionId = undefined) =>
    new Promise((resolve, reject) => {
      waiting.set(++nextId, { resolve, reject, method });
      browser.stdio[3].write(`${JSON.stringify({ id: nextId, method, params, sessionId })}\0`);
    });

  const targets = async () => (await send('Target.getTargets')).targetInfos;
  const attach = async (targetId) => (await send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  const evaluate = async (session, expression) => {
    const params = { expression, awaitPromise: true, returnByValue: true };
    const { result, exceptionDetails } = await send('Runtime.evaluate', params, session);
    if (exceptionDetails) throw new Error(`${expression.slice(0, 80)}: ${exceptionDetails.exception?.description}`);
    return result.value;
  };
  const open = async (url, wait = 700) => {
    const { targetId } = await send('Target.createTarget', { url });
    const session = await attach(targetId);
    await waitFor(url, () =>
      evaluate(session, 'location.href !== "about:blank" && document.readyState === "complete"').catch(() => false),
    );
    await sleep(wait);
    return { session, targetId, evaluate: (expression) => evaluate(session, expression) };
  };
  return { browser, send, targets, attach, evaluate, open, exceptions };
};

const run = async (section, { send, targets, attach, evaluate, open, exceptions }, port, { check, note }) => {
  const site = `http://localhost:${port}`;
  const before = await open(`${site}/long?before`);

  let worker;
  const workerTarget = async (id) => (await targets()).find((t) => t.type === 'service_worker' && t.url.includes(id));
  // The browser itself takes a moment (seconds when overloaded) to drop or add registered scripts
  const registrationsApplied = () =>
    waitFor('the registrations', () =>
      evaluate(
        worker,
        `(async () => {
          const { scrollbarHidden, rules } = await ScrollHideStorage.getSyncState();
          const pick = ({ matches, excludeMatches = [] }) => [matches, excludeMatches].map((l) => [...l].sort().join());
          const registered = (await chrome.scripting.getRegisteredContentScripts()).map(pick).sort();
          const wanted = ScrollHideRules.rulesToScopes(rules, scrollbarHidden).map(pick).sort();
          return JSON.stringify(registered) === JSON.stringify(wanted);
        })()`,
      ),
    );
  const load = async () => {
    const { id } = await send('Extensions.loadUnpacked', { path: EXTENSION });
    await sleep(1500);
    const target = await workerTarget(id);
    if (!target) throw new Error('The service worker is not running');
    worker = await attach(target.targetId);
    await registrationsApplied();
    return id;
  };
  const extensionId = await load();
  const store = async (settings, wait = 500) => {
    await evaluate(worker, `chrome.storage.sync.set(${JSON.stringify(settings)}).then(() => 1)`);
    await registrationsApplied();
    await sleep(wait);
  };
  const width = (page) => page.evaluate(MEASURE.page);
  const flash = async () => [...new Set(await (await open(`${site}/flash`, 900)).evaluate('widths'))];
  const crossSite = async () => {
    const frame = (await targets()).find((t) => t.type === 'iframe' && t.url.includes('127.0.0.1'));
    if (!frame) throw new Error('No cross-site iframe');
    return evaluate(await attach(frame.targetId), MEASURE.page);
  };

  if (section === 'pages') {
    check('a tab opened before the install', allHidden(await width(before)));
    for (const name of ['long', 'fight']) {
      const page = await open(`${site}/${name}`);
      const widths = [await width(page), await page.evaluate(MEASURE.box)];
      check(`/${name}`, allHidden(widths), widths);
    }
    check('/csp', allHidden(await width(await open(`${site}/csp`))));

    const frames = await open(`${site}/frames`, 1000);
    check('srcdoc and about:blank iframes', allHidden(await frames.evaluate(MEASURE.localFrames)));
    check('a cross-site iframe', allHidden(await crossSite()));

    const shadow = await open(`${site}/shadow`, 1500);
    const widths = await shadow.evaluate(MEASURE.shadows);
    check('shadow roots', Object.keys(widths).length === 5 && allHidden(widths), widths);
    check('an added shadow root is hidden on its first frame', (await shadow.evaluate('addedFirstFrame')) === 0);

    await before.evaluate('document.adoptedStyleSheets = []; document.body.append("x"); 1');
    check('the page drops the sheet and changes: back at once', allHidden(await width(before)));
    await before.evaluate('document.adoptedStyleSheets = []; 1');
    const dropped = Date.now();
    await waitFor('the sheet to come back', async () => allHidden(await width(before)));
    const seconds = (Date.now() - dropped) / 1000;
    check('the page only drops the sheet: back within 3 s (background tabs have slow timers)', seconds < 3, seconds);

    const rewritten = await open(`${site}/long`);
    await rewritten.evaluate(
      `document.open(); document.write('<body><div style="height:5000px">'); document.close(); 1`,
    );
    await sleep(1300);
    check('document.write', allHidden(await width(rewritten)));
  }

  if (section === 'settings') {
    const frames = await open(`${site}/frames`, 1000);
    const shadow = await open(`${site}/shadow`, 1500);
    const everything = async () => [
      await width(before),
      await crossSite(),
      await frames.evaluate(MEASURE.localFrames),
      await shadow.evaluate(MEASURE.shadows),
    ];
    let seen = await flash();
    check('on: never shown while loading', seen.length > 0 && allHidden(seen), seen);

    await store({ scrollbarHidden: false });
    check('off: everything shows', allShown(...(await everything())), await everything());
    const openedOff = await open(`${site}/long`);
    check('off: a new page shows', allShown(await width(openedOff)));
    seen = await flash();
    check('off: never hidden while loading', seen.length > 0 && allShown(seen), seen);

    await store({ scrollbarHidden: true });
    check('on again: everything hides', allHidden(await width(openedOff), ...(await everything())));

    await evaluate(
      worker,
      'for (let i = 0; i < 20; i++) chrome.storage.sync.set({ scrollbarHidden: i % 2 === 0 }); undefined',
    );
    await sleep(1200);
    await registrationsApplied();
    check('20 fast toggles end in the last one', allShown(await width(before)));

    await store({ scrollbarHidden: true, rules: { '127.0.0.1': 'show' } });
    check('a "show" rule for the iframe only', allHidden(await width(before)) && allShown(await crossSite()));
    await store({ scrollbarHidden: false, rules: { localhost: 'hide' } });
    check('a "hide" rule for the page only', allHidden(await width(before)) && allShown(await crossSite()));
    const longList = `Object.fromEntries([...Array(2000).keys()].map((i) => ['site-' + i + '.example.com', 'show']))`;
    await evaluate(
      worker,
      `ScrollHideStorage.setSyncValue({ scrollbarHidden: false, rules: { ...${longList}, localhost: 'hide' } })`,
    );
    await registrationsApplied();
    await sleep(500);
    const count = await evaluate(
      worker,
      'ScrollHideStorage.getSyncState().then(({ rules }) => Object.keys(rules).length)',
    );
    check('2,001 rules are stored and applied', count === 2001 && allHidden(await width(before)), count);
    seen = await flash();
    check('"hide" rule: never shown while loading', seen.length > 0 && allHidden(seen), seen);
  }

  if (section === 'lifecycle') {
    const page = await open(`${site}/long`);
    const arrivedAt = (hostname) =>
      waitFor(hostname, () =>
        page.evaluate(`location.hostname === '${hostname}' && document.readyState === 'complete'`).catch(() => false),
      );
    await page.evaluate('addEventListener("pageshow", (e) => { window.persisted = e.persisted; }); 1');
    await send('Page.navigate', { url: `http://127.0.0.1:${port}/long` }, page.session);
    await arrivedAt('127.0.0.1');
    await sleep(300);
    await store({ scrollbarHidden: false });
    await page.evaluate('history.back(); 1');
    await arrivedAt('localhost');
    await sleep(500);
    check('the page came from the back/forward cache', (await page.evaluate('window.persisted')) === true, {
      notRestoredReasons: await page.evaluate('performance.getEntriesByType("navigation")[0].notRestoredReasons'),
    });
    check('it follows a change made while it was away', allShown(await width(page)));
    await store({ scrollbarHidden: true });

    for (const name of ['popup', 'options']) {
      const own = await open(`chrome-extension://${extensionId}/${name}.html`, 900);
      check(`${name}.html loads`, await own.evaluate('document.documentElement.classList.contains("ready")'));
    }

    const shadow = await open(`${site}/shadow`, 1500);
    const widths = async () => [await width(before), await shadow.evaluate(MEASURE.shadows)];
    await send('Runtime.enable', {}, before.session);
    await before.evaluate(
      `setInterval(() => document.body.append(document.createElement('x-busy'), document.createElement('div')), 20); 1`,
    );
    await load();
    const invalidated = exceptions.filter((text) => text?.includes('invalidated'));
    check('extension reloaded: no errors on a busy page', invalidated.length === 0, invalidated.slice(0, 2));
    check('extension reloaded: open tabs stay hidden', allHidden(...(await widths())));
    await store({ scrollbarHidden: false });
    check('extension reloaded: off shows', allShown(...(await widths())));
    await store({ scrollbarHidden: true });
    check('extension reloaded: on hides', allHidden(...(await widths())));
  }

  if (section === 'idle') {
    // An attached debugger would keep the worker alive by itself
    await send('Target.detachFromTarget', { sessionId: worker });
    await sleep(40_000);
    check('the worker still runs after 40 s without events', !!(await workerTarget(extensionId)));
  }

  if (section === 'speed') {
    // Background tabs have slow timers, so measure in the front one
    await send('Target.activateTarget', { targetId: before.targetId });
    const latency = async (hidden) => {
      const changed = before.evaluate(`new Promise((resolve) => {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          if ((${MEASURE.page} === 0) === ${hidden}) resolve(performance.timeOrigin + performance.now());
          else channel.port2.postMessage(0);
        };
        channel.port2.postMessage(0);
      })`);
      const started = await evaluate(
        worker,
        `(async () => {
          const started = performance.timeOrigin + performance.now();
          await chrome.storage.sync.set({ scrollbarHidden: ${hidden} });
          return started;
        })()`,
      );
      return Number(((await changed) - started).toFixed(1));
    };
    const latencies = [];
    for (let i = 0; i < 10; i++) {
      latencies.push(await latency(i % 2 === 1));
      await sleep(300);
    }
    const median = latencies.toSorted((a, b) => a - b)[5];
    check('a toggle usually takes less than 50 ms', median < 50, latencies);

    const addNodes = `(async () => {
      const times = [];
      for (let run = 0; run < 5; run++) {
        const parent = document.createElement('main');
        const started = performance.now();
        for (let i = 0; i < 20000; i++) parent.append(document.createElement(i % 2 ? 'div' : 'span'));
        document.body.append(parent);
        await new Promise((resolve) => {
          const channel = new MessageChannel();
          channel.port1.onmessage = resolve;
          channel.port2.postMessage(0);
        });
        times.push(performance.now() - started);
        parent.remove();
        await new Promise((resolve) => setTimeout(resolve, 250));
      }
      return Math.round(times.sort((a, b) => a - b)[2]);
    })()`;
    const cost = { hiding: [], showing: [] };
    for (let i = 0; i < 6; i++) {
      await store({ scrollbarHidden: i % 2 === 0 }, 300);
      cost[i % 2 === 0 ? 'hiding' : 'showing'].push(await before.evaluate(addNodes));
    }
    note('ms to add 20,000 elements (compare the two)', cost);
  }
};

const main = async () => {
  const section = process.argv[2] ?? 'pages';
  const report = createReport(`chromium ${section}`);
  const binary = findBrowser('CHROMIUM_BIN');
  if (!binary) throw new Error('No Chromium browser found, set CHROMIUM_BIN');
  const server = await servePages();
  const profile = makeProfile();
  const session = await launch(binary, profile);
  try {
    await run(section, session, server.address().port, report);
  } catch (err) {
    report.check('ran to the end', false, String(err));
  }
  session.send('Browser.close').catch(() => {});
  await cleanUp(session.browser, profile);
  process.exit(report.failures() ? 1 : 0);
};

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
