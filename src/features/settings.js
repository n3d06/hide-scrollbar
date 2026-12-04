(() => {
  const { applyI18n, getMessage } = globalThis.ScrollHideI18n;
  const { BACKUP_FILENAME, DEFAULT_SYNC_STATE } = globalThis.ScrollHideConstants;
  const { applyTheme, getHideCount, getSyncState, parseBackup, setHideCount, setSyncValue } =
    globalThis.ScrollHideStorage;
  const { domainToMatchPatterns, normalizeRules, parseRulesFile, ruleKey, serializeRules } =
    globalThis.ScrollHideWhitelist;

  const isFirefox = chrome.runtime.getURL('').startsWith('moz-extension:');
  const version = chrome.runtime.getManifest().version;

  const { getElement: $ } = globalThis.ScrollHideDom;
  const ui = {
    hideScrollbar: $('settingHideScrollbar', HTMLInputElement),
    theme: $('settingTheme', HTMLSelectElement),
    configureShortcuts: $('btnConfigureShortcuts', HTMLButtonElement),
    // Site rules
    saveIndicator: $('saveIndicator'),
    rulesCount: $('rulesCount'),
    importRules: $('btnImportRules', HTMLButtonElement),
    exportRules: $('btnExportRules', HTMLButtonElement),
    rulesFile: $('rulesFileInput', HTMLInputElement),
    ruleForm: $('ruleForm', HTMLFormElement),
    ruleDomain: $('ruleDomain', HTMLInputElement),
    ruleValue: $('ruleValue', HTMLSelectElement),
    ruleList: $('ruleList', HTMLUListElement),
    rulesEmpty: $('rulesEmpty'),
    // Statistics & backup
    cleanedCount: $('statCleanedCount'),
    resetCleaned: $('btnResetCleaned', HTMLButtonElement),
    exportSettings: $('btnExportSettings', HTMLButtonElement),
    importSettings: $('btnImportSettings', HTMLButtonElement),
    settingsFile: $('settingsFileInput', HTMLInputElement),
    resetDefaults: $('btnResetDefaults', HTMLButtonElement),
    // About
    version: $('extVersion'),
    rate: $('btnRateExtension', HTMLButtonElement),
    copyReportInfo: $('btnCopyReportInfo', HTMLButtonElement),
    copyReportInfoText: $('copyReportInfoText'),
  };

  /* ── Helpers ──────────────────────────────────────────────── */

  let toastTimer;
  const showToast = (message) => {
    ui.saveIndicator.textContent = message;
    ui.saveIndicator.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ui.saveIndicator.classList.remove('visible'), 2000);
  };

  const downloadFile = (filename, content, type) => {
    const url = URL.createObjectURL(new Blob([content], { type }));
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  // Opens the hidden <input type="file"> and resolves with the chosen file's text
  const pickFile = (input, onText) => {
    input.addEventListener('change', async () => {
      const file = input.files?.[0];
      input.value = ''; // allow picking the same file again
      if (file) onText(await file.text());
    });
    return () => input.click();
  };

  /* ── Site rules ───────────────────────────────────────────── */

  /** @type {SiteRules} */
  let rules = {};

  const REMOVE_ICON =
    '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';

  const renderRules = (next) => {
    rules = next;
    const entries = Object.entries(rules);
    ui.ruleList.replaceChildren(
      ...entries.map(([domain, value]) => {
        const row = document.createElement('li');
        row.className = 'rule-row';

        const name = document.createElement('span');
        name.className = 'rule-domain';
        name.textContent = domain;
        name.title = domain;

        // Same options as the "add" form, already translated
        const select = /** @type {HTMLSelectElement} */ (ui.ruleValue.cloneNode(true));
        select.removeAttribute('id');
        select.value = value;
        select.dataset.domain = domain;
        select.setAttribute('aria-label', domain);

        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'btn btn-ghost btn-sm';
        remove.dataset.remove = domain;
        remove.title = getMessage('btnRemoveRule');
        remove.setAttribute('aria-label', `${getMessage('btnRemoveRule')}: ${domain}`);
        remove.innerHTML = REMOVE_ICON;

        row.append(name, select, remove);
        return row;
      }),
    );
    ui.rulesEmpty.hidden = entries.length > 0;
    ui.rulesCount.textContent = entries.length.toLocaleString();
  };

  const saveRules = async (next, savedMessage = getMessage('msgChangesSaved')) => {
    renderRules(normalizeRules(next));
    try {
      await setSyncValue({ rules });
      showToast(savedMessage);
    } catch (err) {
      // e.g. sync storage quota: show what is actually saved
      console.error('[Settings] Failed to save rules', err);
      alert(String(err?.message ?? err));
      renderRules((await getSyncState()).rules);
    }
  };

  /* ── State ────────────────────────────────────────────────── */

  const renderState = (state) => {
    ui.hideScrollbar.checked = state.scrollbarHidden;
    ui.theme.value = state.theme;
    applyTheme(state.theme);
  };

  const loadAllState = async () => {
    const [state, hideCount] = await Promise.all([getSyncState(), getHideCount()]);
    renderState(state);
    renderRules(state.rules);
    ui.cleanedCount.textContent = hideCount.toLocaleString();
  };

  /* ── General settings ─────────────────────────────────────── */

  ui.hideScrollbar.addEventListener('change', () => {
    setSyncValue({ scrollbarHidden: ui.hideScrollbar.checked });
  });

  ui.theme.addEventListener('change', () => {
    applyTheme(ui.theme.value);
    setSyncValue({ theme: /** @type {Theme} */ (ui.theme.value) }); // <select> only offers valid themes
  });

  ui.configureShortcuts.addEventListener('click', () => {
    // Firefox (min version 140) has a dedicated API; extensions can't open about:addons directly
    // @types/chrome doesn't know this Firefox-only API
    if (isFirefox) /** @type {any} */ (chrome.commands).openShortcutSettings();
    else chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
  });

  /* ── Site rules events ────────────────────────────────────── */

  ui.ruleForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const domain = ruleKey(ui.ruleDomain.value);
    // A rule the browser can't match would never apply
    if (!domainToMatchPatterns(domain).length) {
      showToast(getMessage('msgInvalidDomain'));
      ui.ruleDomain.focus();
      return;
    }
    saveRules({ ...rules, [domain]: ui.ruleValue.value });
    ui.ruleDomain.value = '';
  });

  ui.ruleList.addEventListener('change', (e) => {
    const select = e.target;
    if (!(select instanceof HTMLSelectElement) || !select.dataset.domain) return;
    saveRules({ ...rules, [select.dataset.domain]: select.value });
  });

  ui.ruleList.addEventListener('click', (e) => {
    const button = e.target instanceof Element ? e.target.closest('[data-remove]') : null;
    if (!(button instanceof HTMLElement) || !button.dataset.remove) return;
    const next = { ...rules };
    delete next[button.dataset.remove];
    saveRules(next);
  });

  ui.exportRules.addEventListener('click', () => {
    downloadFile('scrollhide-rules.txt', serializeRules(rules), 'text/plain;charset=utf-8');
  });

  ui.importRules.addEventListener(
    'click',
    pickFile(ui.rulesFile, (text) => {
      const imported = parseRulesFile(text);
      if (imported === null) {
        alert(getMessage('msgInvalidRulesFile'));
        return;
      }
      const count = Object.keys(imported).length;
      if (count === 0) {
        alert(getMessage('msgNoValidDomains'));
        return;
      }
      // Imported rules are added; for a domain already listed, the file wins
      saveRules({ ...rules, ...imported }, getMessage('msgImportedDomains', [String(count)]));
    }),
  );

  /* ── Statistics & backup ──────────────────────────────────── */

  ui.resetCleaned.addEventListener('click', async () => {
    await setHideCount(0);
    ui.cleanedCount.textContent = '0';
  });

  ui.exportSettings.addEventListener('click', async () => {
    const state = await getSyncState();
    downloadFile(BACKUP_FILENAME, JSON.stringify(state, null, 2), 'application/json');
  });

  ui.importSettings.addEventListener(
    'click',
    pickFile(ui.settingsFile, async (text) => {
      let data;
      try {
        data = JSON.parse(text);
      } catch (_) {
        alert(getMessage('msgBackupParseFailed'));
        return;
      }
      const next = parseBackup(data);
      if (!next) {
        alert(getMessage('msgInvalidConfig'));
        return;
      }
      await setSyncValue(next);
      await loadAllState();
      alert(getMessage('msgSettingsRestored'));
    }),
  );

  ui.resetDefaults.addEventListener('click', async () => {
    if (!confirm(getMessage('msgConfirmReset'))) return;
    await setSyncValue(DEFAULT_SYNC_STATE);
    await loadAllState();
  });

  /* ── About ────────────────────────────────────────────────── */

  ui.rate.addEventListener('click', () => {
    const url = isFirefox
      ? 'https://addons.mozilla.org/firefox/addon/ihatescrollbar/reviews/'
      : `https://chromewebstore.google.com/detail/${chrome.runtime.id}/reviews`;
    chrome.tabs.create({ url });
  });

  ui.copyReportInfo.addEventListener('click', async () => {
    const info = [
      '### Environment Details',
      `- **Extension:** ScrollHide v${version}`,
      `- **User Agent:** ${navigator.userAgent}`,
      `- **Platform:** ${navigator.platform || 'Unknown'}`,
      `- **Screen Resolution:** ${screen.width}x${screen.height}`,
    ].join('\n');
    try {
      await navigator.clipboard.writeText(info);
    } catch (err) {
      console.error('[Settings] Copy failed', err);
      return;
    }
    const original = ui.copyReportInfoText.textContent;
    ui.copyReportInfoText.textContent = getMessage('msgCopied');
    setTimeout(() => {
      ui.copyReportInfoText.textContent = original;
    }, 2000);
  });

  /* ── Changes from the popup, shortcut or another device ───── */

  chrome.storage.onChanged.addListener(async (changes, namespace) => {
    if (namespace === 'local' && changes.hideCount) {
      ui.cleanedCount.textContent = (changes.hideCount.newValue ?? 0).toLocaleString();
    }
    if (namespace !== 'sync') return;
    const state = await getSyncState();
    renderState(state);
    if (changes.rules) renderRules(state.rules);
  });

  /* ── Sidebar navigation: a scrollspy ────────────────────────
   * The nav is plain #fragment links to the sections; it only reflects where the
   * reader is: the link of the section at the top of the view gets aria-current. */

  const navLinks = /** @type {NodeListOf<HTMLAnchorElement>} */ (document.querySelectorAll('.nav-item'));
  const sections = [...navLinks].flatMap((link) => document.getElementById(link.hash.slice(1)) ?? []);

  /** @param {Element | undefined} section */
  const markCurrent = (section) => {
    navLinks.forEach((link) => {
      if (section && link.hash === `#${section.id}`) link.setAttribute('aria-current', 'location');
      else link.removeAttribute('aria-current');
    });
  };

  // Sections crossing the top quarter of the view (the content pane clips them in the split view);
  // the lowest of them is the one being read
  const inBand = new Set();
  // Visible when scrolled to the end, where a short last section never reaches the top
  const endMark = document.createElement('div');
  sections[sections.length - 1]?.after(endMark);
  let atEnd = false;
  // A clicked link stays marked until the reader scrolls on their own (its section may
  // never reach the top when the page ends first)
  /** @type {Element | undefined} */
  let jumpTarget;

  const update = () => {
    if (jumpTarget) return markCurrent(jumpTarget);
    if (atEnd) return markCurrent(sections[sections.length - 1]);
    const current = [...sections].reverse().find((section) => inBand.has(section));
    if (current) markCurrent(current);
  };

  const spy = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) inBand.add(entry.target);
        else inBand.delete(entry.target);
      }
      update();
    },
    { rootMargin: '0px 0px -75% 0px' },
  );
  sections.forEach((section) => spy.observe(section));
  new IntersectionObserver(
    ([entry]) => {
      atEnd = entry.isIntersecting;
      update();
    },
    { threshold: 1 },
  ).observe(endMark);

  navLinks.forEach((link) => {
    link.addEventListener('click', () => {
      jumpTarget = document.getElementById(link.hash.slice(1)) ?? undefined;
      update();
    });
  });
  for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown']) {
    window.addEventListener(type, () => (jumpTarget = undefined), { capture: true, passive: true });
  }

  /* ── Split view: resizable, collapsible sidebar ─────────────── */

  const pageBody = /** @type {HTMLElement} */ (document.querySelector('.page-body'));
  const splitter = $('splitter');
  const sidebarToggle = $('btnToggleSidebar', HTMLButtonElement);
  const SIDEBAR = { min: 160, max: 360, collapseBelow: 100, step: 16, storageKey: 'scrollhide.sidebarWidth' };
  let openWidth = 220; // width to restore after a collapse
  let dragFrom = openWidth;

  /** @param {number} width 0 collapses the sidebar */
  const setSidebarWidth = (width) => {
    const collapsed = width < SIDEBAR.collapseBelow;
    if (!collapsed) openWidth = Math.min(SIDEBAR.max, Math.max(SIDEBAR.min, Math.round(width)));
    pageBody.classList.toggle('collapsed', collapsed);
    pageBody.style.setProperty('--sidebar-w', `${openWidth}px`);
    splitter.setAttribute('aria-valuenow', String(collapsed ? 0 : openWidth));
    sidebarToggle.setAttribute('aria-expanded', String(!collapsed));
    localStorage.setItem(SIDEBAR.storageKey, String(collapsed ? 0 : openWidth));
  };

  const toggleSidebar = () => setSidebarWidth(pageBody.classList.contains('collapsed') ? openWidth : 0);
  const isRtl = () => getComputedStyle(pageBody).direction === 'rtl';

  splitter.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    splitter.setPointerCapture(e.pointerId);
    pageBody.classList.add('resizing');
    dragFrom = openWidth;
  });
  splitter.addEventListener('pointermove', (e) => {
    if (!splitter.hasPointerCapture(e.pointerId)) return;
    const box = pageBody.getBoundingClientRect();
    setSidebarWidth(isRtl() ? box.right - e.clientX : e.clientX - box.left);
  });
  splitter.addEventListener('lostpointercapture', () => {
    pageBody.classList.remove('resizing');
    // Dragged shut: reopen at the width from before the drag, not one passed on the way
    if (pageBody.classList.contains('collapsed')) openWidth = dragFrom;
  });
  splitter.addEventListener('dblclick', toggleSidebar);
  splitter.addEventListener('keydown', (e) => {
    const grow = isRtl() ? 'ArrowLeft' : 'ArrowRight';
    const shrink = isRtl() ? 'ArrowRight' : 'ArrowLeft';
    const current = pageBody.classList.contains('collapsed') ? 0 : openWidth;
    if (e.key === grow) setSidebarWidth(Math.max(current + SIDEBAR.step, SIDEBAR.min));
    else if (e.key === shrink) setSidebarWidth(current - SIDEBAR.step);
    else if (e.key === 'Enter') toggleSidebar();
    else return;
    e.preventDefault();
  });
  sidebarToggle.addEventListener('click', toggleSidebar);

  /* ── Init ─────────────────────────────────────────────────── */

  applyI18n();
  setSidebarWidth(Number(localStorage.getItem(SIDEBAR.storageKey) ?? openWidth));
  ui.version.textContent = `v${version}`;
  loadAllState().catch((err) => console.error('[Settings] Failed to load', err));
})();
