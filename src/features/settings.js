(() => {
  const { applyI18n, getMessage } = globalThis.ScrollHideI18n;
  const { getSyncState, setSyncValue } = globalThis.ScrollHideStorage;
  const { parseRulesText, rulesToText } = globalThis.ScrollHideWhitelist;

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
  };

  let toastTimer;
  const showToast = (message) => {
    ui.saveIndicator.textContent = message;
    ui.saveIndicator.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ui.saveIndicator.classList.remove('visible'), 2000);
  };

  /* ── The editor: one rule per line, "example.com = 1" hides, "= 0" shows ── */

  /** The saved rules as text: the editor has changes when its text differs */
  let savedText = '';

  /** Line numbers (bad lines marked), the first problem, the buttons, the height */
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

  /** The line numbers scroll with the text, with room for its horizontal scrollbar */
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
      // Written back cleaned up: sorted, lower case, no "www."
      showSaved(rules);
      showToast(getMessage('msgChangesSaved'));
    } catch (err) {
      // e.g. sync storage quota
      console.error('[Settings] Failed to save rules', err);
      alert(String(err?.message ?? err));
    }
  };

  ui.text.addEventListener('input', refresh);
  ui.text.addEventListener('scroll', syncGutter, { passive: true });
  window.addEventListener('resize', syncGutter);

  ui.text.addEventListener('keydown', (e) => {
    // Ctrl+S / Cmd+S applies, as in a code editor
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

  // Leaving with changes not applied asks first
  window.addEventListener('beforeunload', (e) => {
    if (ui.text.value !== savedText) e.preventDefault();
  });

  /* ── Import and export: the same text, as a .txt file ──────── */

  // The file goes into the editor, checked like typed text; Apply saves it, Revert drops it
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

  /* ── Changes from the popup, shortcut or another device ───── */

  chrome.storage.onChanged.addListener(async (changes, namespace) => {
    if (namespace !== 'sync' || !changes.rules) return;
    const { rules } = await getSyncState();
    if (ui.text.value === savedText) {
      showSaved(rules);
    } else {
      // Keep what is being typed; Revert now brings back the new rules
      savedText = rulesToText(rules);
      refresh();
    }
  });

  /* ── Init ─────────────────────────────────────────────────── */

  applyI18n();
  getSyncState()
    .then((state) => showSaved(state.rules))
    .catch((err) => console.error('[Settings] Failed to load', err))
    .finally(revealPage);
})();
