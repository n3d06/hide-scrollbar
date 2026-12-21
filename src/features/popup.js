(() => {
  const { applyI18n, getMessage } = globalThis.ScrollHideI18n;
  const { getSyncState, normalizeSyncState, setSyncValue } = globalThis.ScrollHideStorage;
  const { describeUrl, matchingRule, setSiteRule } = globalThis.ScrollHideRules;

  const { getElement: $, revealPage } = globalThis.ScrollHideDom;
  const ui = {
    power: $('powerBtn', HTMLButtonElement),
    defaultToggle: $('defaultToggle', HTMLInputElement),
    domain: $('domainDisplay'),
    statusText: $('statusText'),
    permissionNotice: $('permissionNotice'),
    grantPermission: $('grantPermissionBtn', HTMLButtonElement),
    openSettings: $('openSettingsBtn', HTMLButtonElement),
  };

  const ALL_SITES = { origins: ['<all_urls>'] };

  let page = describeUrl('');
  let state = normalizeSyncState({});

  const canSetRule = () => !!page.host && !page.restricted;

  const isHiding = (rules = state.rules) => {
    const rule = canSetRule() ? matchingRule(page.host, rules) : null;
    return !page.restricted && !!page.label && (rule?.hide ?? state.scrollbarHidden);
  };

  const fitDomain = () => {
    const el = ui.domain;
    el.classList.remove('wrap');
    el.style.fontSize = '';
    for (let size = 13; size >= 11 && el.scrollWidth > el.clientWidth; size--) el.style.fontSize = `${size}px`;
    if (el.scrollWidth > el.clientWidth) {
      el.style.fontSize = '';
      el.classList.add('wrap');
    }
  };

  const render = () => {
    const usable = canSetRule();
    const hiding = isHiding();

    const label = page.label || getMessage('cantAddPage');
    if (ui.domain.textContent !== label) {
      ui.domain.textContent = label;
      fitDomain();
    }

    ui.power.disabled = !usable;
    ui.power.classList.toggle('off', !hiding);
    ui.power.setAttribute('aria-checked', String(hiding));

    ui.statusText.textContent = page.restricted
      ? getMessage('restrictedNotice')
      : getMessage(hiding ? 'statusHidden' : 'statusShown');
    ui.statusText.parentElement?.classList.toggle('restricted', page.restricted);

    ui.defaultToggle.checked = state.scrollbarHidden;
  };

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
      render();
    }
  });

  /** @type {Element | null} */
  let hoveredRow = null;
  const setHoveredRow = (row) => {
    if (row === hoveredRow) return;
    hoveredRow?.classList.remove('hover');
    hoveredRow = row;
    hoveredRow?.classList.add('hover');
  };
  document.addEventListener('pointerover', (e) => {
    setHoveredRow(e.target instanceof Element ? e.target.closest('label.row, .row-link') : null);
  });
  document.documentElement.addEventListener('pointerleave', () => setHoveredRow(null));
  window.addEventListener('blur', () => setHoveredRow(null));

  const init = async () => {
    applyI18n();
    const [[activeTab], syncState, hasAllSites] = await Promise.all([
      chrome.tabs.query({ active: true, currentWindow: true }),
      getSyncState(),
      chrome.permissions.contains(ALL_SITES).catch(() => true),
    ]);
    page = describeUrl(activeTab?.url ?? '');
    state = syncState;
    ui.permissionNotice.classList.toggle('visible', !hasAllSites);
    render();
  };

  init()
    .catch((err) => console.error('[Popup] Init failed', err))
    .finally(revealPage);
})();
