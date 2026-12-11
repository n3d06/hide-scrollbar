(() => {
  const { applyI18n, getMessage } = globalThis.ScrollHideI18n;
  const { applyTheme, getSyncState, normalizeSyncState, setSyncValue } = globalThis.ScrollHideStorage;
  const { describeUrl, matchingRule, setSiteRule } = globalThis.ScrollHideWhitelist;

  const { getElement: $, revealPage } = globalThis.ScrollHideDom;
  const ui = {
    power: $('powerBtn', HTMLButtonElement),
    defaultToggle: $('defaultToggle', HTMLInputElement),
    domain: $('domainDisplay'),
    statusText: $('statusText'),
    statusHint: $('statusHint'),
    permissionNotice: $('permissionNotice'),
    grantPermission: $('grantPermissionBtn', HTMLButtonElement),
    openSettings: $('openSettingsBtn', HTMLButtonElement),
  };

  const ALL_SITES = { origins: ['<all_urls>'] };

  let page = describeUrl('');
  let state = normalizeSyncState({});

  const canSetRule = () => !!page.host && !page.restricted;

  // Pages without a host (file://, ...) can't get a rule but still follow the default
  const isHiding = (rules = state.rules) => {
    const rule = canSetRule() ? matchingRule(page.host, rules) : null;
    return !page.restricted && !!page.label && (rule?.hide ?? state.scrollbarHidden);
  };

  const render = () => {
    const usable = canSetRule();
    const rule = usable ? matchingRule(page.host, state.rules) : null;
    const hiding = isHiding();

    ui.domain.textContent = page.label || getMessage('cantAddPage');

    ui.power.disabled = !usable;
    ui.power.classList.toggle('off', !hiding);
    ui.power.setAttribute('aria-checked', String(hiding));

    ui.statusText.textContent = page.restricted
      ? getMessage('restrictedNotice')
      : getMessage(hiding ? 'statusHidden' : 'statusShown');
    ui.statusText.parentElement?.classList.toggle('restricted', page.restricted);

    // A site rule (its own, or a broader one such as *.google.com) decides this site, not "All sites"
    let hint = '';
    if (rule) hint = getMessage('ruleNotice', [rule.key]);
    else if (usable) hint = getMessage(hiding ? 'powerHintHidden' : 'powerHintShown');
    ui.statusHint.textContent = hint;

    ui.defaultToggle.checked = state.scrollbarHidden;
  };

  // Update the UI right away, then save; storage.onChanged re-renders with what was saved
  const save = async (patch) => {
    state = { ...state, ...patch };
    render();
    try {
      await setSyncValue(patch);
    } catch (err) {
      console.error('[Popup] Failed to save', patch, err);
      state = await getSyncState();
      render();
    }
  };

  // Flip this site; keep a rule only when it differs from what would apply without one
  ui.power.addEventListener('click', () => {
    if (!canSetRule()) return;
    const hide = !isHiding();
    const withoutOwn = setSiteRule(state.rules, page.host, null);
    const value = hide === isHiding(withoutOwn) ? null : hide ? 'hide' : 'show';
    save({ rules: setSiteRule(state.rules, page.host, value) });
  });

  ui.defaultToggle.addEventListener('change', () => {
    save({ scrollbarHidden: ui.defaultToggle.checked });
  });

  ui.openSettings.addEventListener('click', async () => {
    await chrome.runtime.openOptionsPage();
    window.close();
  });

  // Site access: Firefox lets users revoke it, Chrome can be set to "on click"
  ui.grantPermission.addEventListener('click', async () => {
    try {
      // Must be the first await in the click handler (needs the user gesture)
      const granted = await chrome.permissions.request(ALL_SITES);
      if (granted) ui.permissionNotice.classList.remove('visible');
    } catch (err) {
      console.error('[Popup] Permission request failed', err);
    }
  });

  chrome.storage.onChanged.addListener((changes, namespace) => {
    if (namespace === 'sync') {
      const raw = { ...state };
      for (const [key, { newValue }] of Object.entries(changes)) raw[key] = newValue;
      state = normalizeSyncState(raw);
      applyTheme(state.theme);
      render();
    }
  });

  const init = async () => {
    applyI18n();
    const [[activeTab], syncState, hasAllSites] = await Promise.all([
      chrome.tabs.query({ active: true, currentWindow: true }),
      getSyncState(),
      chrome.permissions.contains(ALL_SITES).catch(() => true),
    ]);
    page = describeUrl(activeTab?.url ?? '');
    state = syncState;
    applyTheme(state.theme);
    ui.permissionNotice.classList.toggle('visible', !hasAllSites);
    render();
  };

  init()
    .catch((err) => console.error('[Popup] Init failed', err))
    .finally(revealPage);
})();
