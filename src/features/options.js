(() => {
  const { applyI18n, getMessage } = globalThis.ScrollHideI18n;
  const { getSyncState, setSyncValue } = globalThis.ScrollHideStorage;
  const { parseRulesText, rulesToText } = globalThis.ScrollHideRules;

  const { getElement: $, revealPage } = globalThis.ScrollHideDom;
  const ui = {
    saveIndicator: $('saveIndicator'),
    applyBtn: $('applyBtn', HTMLButtonElement),
    revertBtn: $('revertBtn', HTMLButtonElement),
    gutter: $('gutter'),
    text: $('rulesText', HTMLTextAreaElement),
    error: $('rulesError'),
    importBtn: $('importBtn', HTMLButtonElement),
    importFile: $('importFile', HTMLInputElement),
    exportBtn: $('exportBtn', HTMLButtonElement),
    thinToggle: $('thinToggle', HTMLInputElement),
  };

  let toastTimer;
  const showToast = (message) => {
    ui.saveIndicator.textContent = message;
    ui.saveIndicator.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ui.saveIndicator.classList.remove('visible'), 2000);
  };

  let savedText = '';

  const refresh = () => {
    const text = ui.text.value;
    const { errors } = parseRulesText(text);
    const bad = new Set(errors.map((e) => e.line));

    const lineCount = text.split('\n').length;
    const numbers = [];
    for (let line = 1; line <= lineCount; line++) {
      const number = document.createElement('div');
      number.textContent = String(line);
      if (bad.has(line)) number.className = 'bad';
      numbers.push(number);
    }
    ui.gutter.replaceChildren(...numbers);

    const [first] = errors;
    ui.error.hidden = !first;
    ui.error.textContent = first
      ? getMessage(first.reason === 'duplicate' ? 'msgRuleLineDuplicate' : 'msgRuleLineFormat', String(first.line))
      : '';
    ui.text.setAttribute('aria-invalid', String(Boolean(first)));

    const changed = text !== savedText;
    ui.applyBtn.disabled = !changed || errors.length > 0;
    ui.revertBtn.disabled = !changed;

    syncGutter();
  };

  const syncGutter = () => {
    ui.gutter.style.setProperty('--scrollbar', `${ui.text.offsetHeight - ui.text.clientHeight}px`);
    ui.gutter.scrollTop = ui.text.scrollTop;
  };

  /** @param {SiteRules} rules */
  const showSaved = (rules) => {
    savedText = rulesToText(rules);
    if (ui.text.value !== savedText) ui.text.value = savedText;
    refresh();
  };

  const apply = async () => {
    const { rules, errors } = parseRulesText(ui.text.value);
    if (errors.length) return;
    try {
      await setSyncValue({ rules });
      showSaved(rules);
      showToast(getMessage('msgChangesSaved'));
    } catch (err) {
      console.error('[Settings] Failed to save rules', err);
      alert(String(err?.message ?? err));
    }
  };

  ui.text.addEventListener('input', refresh);
  ui.text.addEventListener('scroll', syncGutter, { passive: true });
  window.addEventListener('resize', syncGutter);

  ui.text.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 's') {
      e.preventDefault();
      if (!ui.applyBtn.disabled) apply();
    }
  });

  ui.applyBtn.addEventListener('click', apply);

  ui.revertBtn.addEventListener('click', () => {
    ui.text.value = savedText;
    refresh();
    ui.text.focus();
  });

  window.addEventListener('beforeunload', (e) => {
    if (ui.text.value !== savedText) e.preventDefault();
  });

  ui.importBtn.addEventListener('click', () => ui.importFile.click());

  ui.importFile.addEventListener('change', async () => {
    const [file] = ui.importFile.files ?? [];
    ui.importFile.value = '';
    if (!file) return;
    try {
      ui.text.value = (await file.text()).replace(/\r\n?/g, '\n').trimEnd();
      refresh();
      ui.text.focus();
    } catch (err) {
      console.error('[Settings] Failed to read file', err);
      alert(String(err?.message ?? err));
    }
  });

  ui.exportBtn.addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([`${savedText}\n`], { type: 'text/plain;charset=utf-8' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'hide-scrollbar-rules.txt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  ui.thinToggle.addEventListener('change', async () => {
    try {
      await setSyncValue({ thinScrollbar: ui.thinToggle.checked });
    } catch (err) {
      console.error('[Settings] Failed to save', err);
      ui.thinToggle.checked = !ui.thinToggle.checked;
    }
  });

  chrome.storage.onChanged.addListener(async (changes, namespace) => {
    if (namespace !== 'sync') return;
    if (changes.thinScrollbar) ui.thinToggle.checked = (await getSyncState()).thinScrollbar;
    if (!changes.rules) return;
    const { rules } = await getSyncState();
    if (ui.text.value === savedText) {
      showSaved(rules);
    } else {
      savedText = rulesToText(rules);
      refresh();
    }
  });

  applyI18n();
  getSyncState()
    .then((state) => {
      ui.thinToggle.checked = state.thinScrollbar;
      showSaved(state.rules);
    })
    .catch((err) => console.error('[Settings] Failed to load', err))
    .finally(revealPage);
})();
