(() => {
  const { applyI18n, getMessage } = globalThis.ScrollHideI18n;
  const { applyTheme, getHideCount, getSyncState, normalizeSyncState, setSyncValue } = globalThis.ScrollHideStorage;
  const { describeUrl, matchingRule, setSiteRule } = globalThis.ScrollHideWhitelist;

  const { getElement: $ } = globalThis.ScrollHideDom;
  const ui = {
    toggle: $('toggleScroll', HTMLButtonElement),
    domain: $('domainDisplay'),
    status: $('statusValue'),
    rules: $('rulesCount'),
    cleaned: $('cleanedCount'),
    permissionNotice: $('permissionNotice'),
    grantPermission: $('grantPermissionBtn', HTMLButtonElement),
    restrictedNotice: $('restrictedNotice'),
    ruleNotice: $('ruleNotice'),
    reloadTab: $('reloadTabBtn', HTMLButtonElement),
    openSettings: $('openSettingsBtn', HTMLButtonElement),
  };

  const ALL_SITES = { origins: ['<all_urls>'] };

  // Status dot class -> tooltip
  const STATUS_TEXT = {
    restricted: getMessage('statusRestricted'),
    active: getMessage('statusActive'),
    disabled: getMessage('statusDisabled'),
  };

  /** @type {chrome.tabs.Tab | null} */
  let tab = null;
  let page = describeUrl('');
  let state = normalizeSyncState({});

  /* ── Rendering ────────────────────────────────────────────── */

  const render = () => {
    // The Hide/Show control is for this site: it sets a rule, so it needs a host
    const canSetRule = !!page.host && !page.restricted;
    const rule = canSetRule ? matchingRule(page.host, state.rules) : null;
    const hiding = !page.restricted && (rule?.hide ?? state.scrollbarHidden);

    ui.domain.textContent = page.label || getMessage('cantAddPage');

    ui.toggle.classList.toggle('active', hiding);
    ui.toggle.setAttribute('aria-checked', String(hiding));
    ui.toggle.disabled = !canSetRule;

    let status = 'disabled';
    if (page.restricted) status = 'restricted';
    else if (hiding && page.label) status = 'active';
    ui.status.className = `status-dot ${status}`;
    ui.status.title = STATUS_TEXT[status];

    ui.rules.textContent = String(Object.keys(state.rules).length);

    ui.restrictedNotice.classList.toggle('visible', page.restricted);
    // Which rule decides this site (it may be a wildcard such as *.google.com)
    ui.ruleNotice.textContent = rule ? getMessage('ruleNotice', [rule.key]) : '';
    ui.ruleNotice.classList.toggle('visible', !!rule);

    ui.reloadTab.disabled = page.restricted;
  };

  const renderHideCount = (count) => {
    ui.cleaned.textContent = count.toLocaleString();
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

  /* ── Actions ──────────────────────────────────────────────── */

  ui.toggle.addEventListener('click', (e) => {
    // Segmented control: clicking the side that is already selected does nothing
    const segment = e.target instanceof Element ? e.target.closest('[data-value]') : null;
    const isHideSegment = segment?.getAttribute('data-value') === 'hide';
    const hiding = ui.toggle.classList.contains('active');
    if (!page.host || page.restricted || (segment && isHideSegment === hiding)) return;
    save({ rules: setSiteRule(state.rules, page.host, !hiding, state.scrollbarHidden) });
  });

  ui.reloadTab.addEventListener('click', async () => {
    if (page.restricted || tab?.id === undefined) return;
    await chrome.tabs.reload(tab.id).catch(() => {});
    window.close();
  });

  ui.openSettings.addEventListener('click', async () => {
    // Focuses the options tab if it is already open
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
    if (namespace === 'local' && changes.hideCount) {
      renderHideCount(changes.hideCount.newValue ?? 0);
    }
    if (namespace === 'sync') {
      const raw = { ...state };
      for (const [key, { newValue }] of Object.entries(changes)) raw[key] = newValue;
      state = normalizeSyncState(raw);
      applyTheme(state.theme);
      render();
    }
  });

  /* ── Init ─────────────────────────────────────────────────── */

  const init = async () => {
    applyI18n();
    const [[activeTab], syncState, hideCount, hasAllSites] = await Promise.all([
      chrome.tabs.query({ active: true, currentWindow: true }),
      getSyncState(),
      getHideCount(),
      chrome.permissions.contains(ALL_SITES).catch(() => true),
    ]);
    tab = activeTab ?? null;
    page = describeUrl(tab?.url ?? '');
    state = syncState;
    applyTheme(state.theme);
    renderHideCount(hideCount);
    ui.permissionNotice.classList.toggle('visible', !hasAllSites);
    render();
  };

  init().catch((err) => console.error('[Popup] Init failed', err));
})();
