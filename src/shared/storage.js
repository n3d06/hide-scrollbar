(() => {
  const hasStorage = () => typeof chrome !== 'undefined' && !!chrome.runtime?.id && !!chrome.storage?.sync;

  const getConstants = () => globalThis.ScrollHideConstants;

  /**
   * @param {unknown} raw
   * @returns {SyncState}
   */
  const normalizeSyncState = (raw) => {
    /** @type {Record<string, any>} */
    const state = raw && typeof raw === 'object' ? raw : {};
    return {
      scrollbarHidden: state.scrollbarHidden !== false,
      thinScrollbar: state.thinScrollbar !== false,
      rules: globalThis.ScrollHideRules.normalizeRules(state.rules),
    };
  };

  /**
   * @param {Record<string, any>} data
   * @returns {Partial<SyncState> | null}
   */
  const fromLegacy = ({ whitelist, listMode }) => {
    if (!Array.isArray(whitelist)) return null;
    const value = listMode === 'include' ? 'hide' : 'show';
    const rules = globalThis.ScrollHideRules.normalizeRules(
      Object.fromEntries(whitelist.map((domain) => [domain, value])),
    );
    return listMode === 'include' ? { rules, scrollbarHidden: false } : { rules };
  };

  const migrateLegacySettings = async () => {
    if (!hasStorage()) return;
    const stored = await chrome.storage.sync.get(null);
    if (stored.rules) return;
    const converted = fromLegacy(stored);
    if (converted) await chrome.storage.sync.set(converted);
  };

  const getSyncState = async () => {
    const defaults = getConstants().DEFAULT_SYNC_STATE;
    return normalizeSyncState(hasStorage() ? await chrome.storage.sync.get({ ...defaults }) : defaults);
  };

  const setSyncValue = async (value) => {
    if (hasStorage()) await chrome.storage.sync.set(value);
  };

  const ScrollHideStorage = {
    getSyncState,
    migrateLegacySettings,
    normalizeSyncState,
    setSyncValue,
  };

  globalThis.ScrollHideStorage = ScrollHideStorage;
})();
