if (typeof importScripts === 'function') {
  importScripts('/shared/constants.js', '/shared/storage.js', '/features/rules.js');
}

const { getSyncState, migrateLegacySettings, normalizeSyncState } = globalThis.ScrollHideStorage;
const { applyInFrame, buildMatcher, isRestrictedUrl, rulesToScopes, shouldHideOn } = globalThis.ScrollHideRules;
const {
  CSS_FILE,
  CSS_MARKER,
  ICONS,
  OFF_ATTR,
  SCRIPT_ID,
  STYLE_ID,
  THIN_CSS_FILE,
  THIN_CSS_MARKER,
  THIN_OFF_ATTR,
  THIN_SCRIPT_ID,
} = globalThis.ScrollHideConstants;

const ignore = () => {};

/** @type {SyncState | null} */
let cachedState = null;

/** @type {Promise<void>} */
let migrated = Promise.resolve();

const getState = async () => {
  await migrated;
  return (cachedState ??= await getSyncState());
};

let queue = Promise.resolve();
const enqueue = (job) => {
  queue = queue.then(job).catch((err) => console.error('[Background]', err));
  return queue;
};

const ALL_SITES = { origins: ['<all_urls>'] };
/** @type {Promise<boolean> | null} */
let allSitesAccess = null;

/** @param {string} url */
const hasAccess = async (url) => {
  allSitesAccess ??= chrome.permissions.contains(ALL_SITES).catch(() => true);
  if (await allSitesAccess) return true;
  try {
    return await chrome.permissions.contains({ origins: [`${new URL(url).origin}/*`] });
  } catch (_) {
    return false;
  }
};

const decodeIconSet = async (paths) => {
  const entries = await Promise.all(
    Object.entries(paths).map(async ([size, path]) => {
      const blob = await (await fetch(chrome.runtime.getURL(path))).blob();
      const bitmap = await createImageBitmap(blob);
      const context = new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
      if (!context) throw new Error('No 2D canvas');
      context.drawImage(bitmap, 0, 0);
      return [size, context.getImageData(0, 0, bitmap.width, bitmap.height)];
    }),
  );
  return Object.fromEntries(entries);
};

/** @type {Promise<{ active: Record<string, ImageData>, inactive: Record<string, ImageData> } | null> | null} */
let decodedIcons = null;

const iconDetails = async (active) => {
  decodedIcons ??= Promise.all([decodeIconSet(ICONS.active), decodeIconSet(ICONS.inactive)])
    .then(([activeSet, inactiveSet]) => ({ active: activeSet, inactive: inactiveSet }))
    .catch(() => null);
  const icons = await decodedIcons;
  if (icons) return { imageData: active ? icons.active : icons.inactive };
  return { path: active ? ICONS.active : ICONS.inactive };
};

/** @type {Map<number, boolean>} */
const tabIcons = new Map();
/** @type {boolean | null} */
let defaultIcon = null;

const setTabIcon = async (tabId, active, { force = false } = {}) => {
  if (!force && tabIcons.get(tabId) === active) return;
  tabIcons.set(tabId, active);
  try {
    await chrome.action.setIcon({ tabId, ...(await iconDetails(active)) });
  } catch (_) {
    tabIcons.delete(tabId);
  }
};

const updateTabIcon = async (tab, state, options) => {
  if (tab?.id === undefined || tab.id < 0) return;
  const active = shouldHideOn(tab.url, state) && (await hasAccess(tab.url));
  await setTabIcon(tab.id, active, options);
};

const updateAllIcons = async (state, tabs) => {
  if (defaultIcon !== state.scrollbarHidden) {
    defaultIcon = state.scrollbarHidden;
    await chrome.action.setIcon(await iconDetails(state.scrollbarHidden)).catch(ignore);
  }
  tabs.forEach((tab) => updateTabIcon(tab, state));
};

const isOurScript = (id) => id === SCRIPT_ID || id === THIN_SCRIPT_ID || id.startsWith(`${SCRIPT_ID}-`);

const syncRegisteredCss = async ({ scrollbarHidden, thinScrollbar, rules }) => {
  const scopes = rulesToScopes(rules, scrollbarHidden);
  const ruleScopes = scrollbarHidden ? scopes.slice(1) : scopes;
  const wanted = [
    ...[
      ...(scrollbarHidden ? [{ id: SCRIPT_ID, ...scopes[0] }] : []),
      ...ruleScopes.map((scope, i) => ({ id: `${SCRIPT_ID}-${i + 1}`, ...scope })),
    ].map((script) => ({ ...script, css: [CSS_FILE] })),
    ...(thinScrollbar
      ? [{ id: THIN_SCRIPT_ID, matches: ['<all_urls>'], excludeMatches: [], css: [THIN_CSS_FILE] }]
      : []),
  ].map((script) => ({ ...script, matchOriginAsFallback: true }));

  const existing = new Set((await chrome.scripting.getRegisteredContentScripts()).map((s) => s.id).filter(isOurScript));
  const toUpdate = wanted.filter((s) => existing.has(s.id));
  const toRegister = wanted.filter((s) => !existing.has(s.id));
  const stale = [...existing].filter((id) => !wanted.some((s) => s.id === id));

  if (toUpdate.length) await chrome.scripting.updateContentScripts(toUpdate);
  if (toRegister.length) {
    await chrome.scripting.registerContentScripts(
      toRegister.map((s) => ({ ...s, allFrames: true, runAt: 'document_start', persistAcrossSessions: true })),
    );
  }
  if (stale.length) await chrome.scripting.unregisterContentScripts({ ids: stale });
};

const FRAME_NAMES = {
  offAttr: OFF_ATTR,
  thinOffAttr: THIN_OFF_ATTR,
  marker: CSS_MARKER,
  thinMarker: THIN_CSS_MARKER,
  legacyStyleId: STYLE_ID,
};

const syncOpenTabs = async ({ scrollbarHidden, thinScrollbar, rules }, tabs) => {
  const matcher = buildMatcher(rules);

  await Promise.all(
    tabs.map(async (tab) => {
      if (tab.id === undefined || tab.id < 0 || tab.discarded || !tab.url || isRestrictedUrl(tab.url)) return;
      try {
        const results = await chrome.scripting.executeScript({
          target: { tabId: tab.id, allFrames: true },
          func: applyInFrame,
          args: [scrollbarHidden, matcher, FRAME_NAMES, thinScrollbar],
        });
        const insert = async (key, file) => {
          const frameIds = results.filter((r) => r.result?.[key]).map((r) => r.frameId);
          if (frameIds.length) await chrome.scripting.insertCSS({ target: { tabId: tab.id, frameIds }, files: [file] });
        };
        await Promise.all([insert('needsCss', CSS_FILE), insert('needsThinCss', THIN_CSS_FILE)]);
      } catch (_) {}
    }),
  );
};

const applyState = (state) =>
  enqueue(async () => {
    const tabs = await chrome.tabs.query({});
    await Promise.all([updateAllIcons(state, tabs), syncRegisteredCss(state).then(() => syncOpenTabs(state, tabs))]);
  });

chrome.runtime.onInstalled.addListener(async () => {
  migrated = migrateLegacySettings().catch((err) => console.error('[Background] Migration failed', err));
  await migrated;
  cachedState = null;
  applyState(await getState());
});

chrome.runtime.onStartup.addListener(async () => {
  const state = await getState();
  enqueue(() => syncRegisteredCss(state));
  updateAllIcons(state, await chrome.tabs.query({})).catch(ignore);
});

chrome.permissions?.onAdded?.addListener(async () => {
  allSitesAccess = null;
  applyState(await getState());
});

chrome.permissions?.onRemoved?.addListener(() => {
  allSitesAccess = null;
  enqueue(async () => updateAllIcons(await getState(), await chrome.tabs.query({})));
});

chrome.tabs.onUpdated.addListener(async (_tabId, info, tab) => {
  if (!info.url && !info.status) return;
  const state = await getState();
  if (info.url || info.status === 'loading') {
    // Firefox resets a tab's icon when it navigates, so don't trust what was set before
    updateTabIcon(tab, state, { force: true });
  }
  if (info.status === 'complete') enqueue(async () => syncOpenTabs(await getState(), [tab]));
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabIcons.delete(tabId);
});

chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  try {
    const [tab, state] = await Promise.all([chrome.tabs.get(tabId), getState()]);
    updateTabIcon(tab, state);
  } catch (_) {}
});

chrome.storage.onChanged.addListener(async (changes, namespace) => {
  if (namespace !== 'sync' || (!changes.scrollbarHidden && !changes.thinScrollbar && !changes.rules)) return;
  const state = { ...(await getState()) };
  for (const [key, { newValue }] of Object.entries(changes)) state[key] = newValue;
  cachedState = normalizeSyncState(state);
  applyState(cachedState);
});

chrome.commands.onCommand.addListener(async (command) => {
  if (command !== 'toggle-scrollbar') return;
  const { scrollbarHidden } = await getState();
  await chrome.storage.sync.set({ scrollbarHidden: !scrollbarHidden });
});
