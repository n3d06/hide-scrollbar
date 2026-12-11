(() => {
  // chrome.storage returns Promises in MV3 (Chrome and Firefox). Outside an extension
  // context, or after the extension was reloaded under an open page (runtime.id is gone),
  // fall back to the defaults instead of throwing.
  const hasStorage = () => typeof chrome !== 'undefined' && !!chrome.runtime?.id && !!chrome.storage?.sync;

  const getConstants = () => globalThis.ScrollHideConstants;

  /**
   * The one place that decides how stored values are read, so every context agrees.
   * Missing or invalid values fall back to the defaults (hiding is on unless explicitly off).
   * @param {unknown} raw
   * @returns {SyncState}
   */
  const normalizeSyncState = (raw) => {
    /** @type {Record<string, any>} */
    const state = raw && typeof raw === 'object' ? raw : {};
    return {
      scrollbarHidden: state.scrollbarHidden !== false,
      rules: globalThis.ScrollHideWhitelist.normalizeRules(state.rules),
    };
  };

  /**
   * Settings from before site rules (up to 2.17): a "whitelist" of sites that show scrollbars,
   * and briefly a listMode 'include' where the list meant "hide only here".
   * Null when there is nothing to convert.
   * @param {Record<string, any>} data
   * @returns {Partial<SyncState> | null}
   */
  const fromLegacy = ({ whitelist, listMode }) => {
    if (!Array.isArray(whitelist)) return null;
    const value = listMode === 'include' ? 'hide' : 'show';
    const rules = globalThis.ScrollHideWhitelist.normalizeRules(
      Object.fromEntries(whitelist.map((domain) => [domain, value])),
    );
    return listMode === 'include' ? { rules, scrollbarHidden: false } : { rules };
  };

  /** Convert stored settings from before site rules, once (no-op when "rules" exists). */
  const migrateLegacySettings = async () => {
    if (!hasStorage()) return;
    const stored = await chrome.storage.sync.get(null);
    if (stored.rules) return;
    const converted = fromLegacy(stored);
    // The old keys stay, so a device still on an older version keeps its list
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

  // Global assignment for the service worker & HTML script tags
  globalThis.ScrollHideStorage = ScrollHideStorage;
})();
