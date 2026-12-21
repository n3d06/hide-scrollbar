(() => {
  const { applyI18n, getMessage } = globalThis.ScrollHideI18n;
  const { getSyncState, setSyncValue } = globalThis.ScrollHideStorage;
  const { parseRulesText, rulesToText } = globalThis.ScrollHideRules;

  const { getElement: $, revealPage } = globalThis.ScrollHideDom;
  const ui = {
    saveIndicator: $('saveIndicator'),
    applyBtn: $('applyBtn', HTMLButtonElement),
    revertBtn: $('revertBtn', HTMLButtonElement),
    editor: $('rulesEditor'),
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

  let savedText = '';

  const darkScheme = matchMedia('(prefers-color-scheme: dark)');

  /** @param {string} text */
  const createView = (text) => {
    const created = cm6.createEditorView(
      {
        text,
        lineError: true,
        oneDark: darkScheme.matches,
        placeholder: 'example.com = 1\nexample.org = 0',
        saveListener: () => {
          if (!ui.applyBtn.disabled) apply();
        },
        updateListener: (update) => {
          if (update.docChanged) queueMicrotask(refresh);
        },
      },
      ui.editor,
    );
    created.contentDOM.setAttribute('aria-label', getMessage('tabRules'));
    created.contentDOM.setAttribute('aria-describedby', 'rulesError');
    return created;
  };

  let view = createView('');

  darkScheme.addEventListener('change', () => {
    const text = getText();
    const hadFocus = view.hasFocus;
    view.destroy();
    view = createView(text);
    refresh();
    if (hadFocus) view.focus();
  });

  const getText = () => view.state.doc.toString();

  /** @param {string} text */
  const setText = (text) => {
    if (getText() !== text) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } });
  };

  const refresh = () => {
    const text = getText();
    const { errors } = parseRulesText(text);
    const lines = view.state.doc.lines;
    cm6.lineErrorClear(view, 1, lines);
    const bad = [...new Set(errors.map((e) => e.line))].filter((line) => line <= lines);
    if (bad.length) cm6.lineErrorAdd(view, bad);

    const [first] = errors;
    ui.error.hidden = !first;
    ui.error.textContent = first
      ? getMessage(first.reason === 'duplicate' ? 'msgRuleLineDuplicate' : 'msgRuleLineFormat', String(first.line))
      : '';
    view.contentDOM.setAttribute('aria-invalid', String(Boolean(first)));

    const changed = text !== savedText;
    ui.applyBtn.disabled = !changed || errors.length > 0;
    ui.revertBtn.disabled = !changed;
  };

  /** @param {SiteRules} rules */
  const showSaved = (rules, resetHistory = false) => {
    savedText = rulesToText(rules);
    setText(savedText);
    if (resetHistory) cm6.resetUndoRedo(view);
    refresh();
  };

  const apply = async () => {
    const { rules, errors } = parseRulesText(getText());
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

  ui.applyBtn.addEventListener('click', apply);

  ui.revertBtn.addEventListener('click', () => {
    setText(savedText);
    refresh();
    view.focus();
  });

  window.addEventListener('beforeunload', (e) => {
    if (getText() !== savedText) e.preventDefault();
  });

  ui.importBtn.addEventListener('click', () => ui.importFile.click());

  ui.importFile.addEventListener('change', async () => {
    const [file] = ui.importFile.files ?? [];
    ui.importFile.value = '';
    if (!file) return;
    try {
      setText((await file.text()).replace(/\r\n?/g, '\n').trimEnd());
      refresh();
      view.focus();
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

  chrome.storage.onChanged.addListener(async (changes, namespace) => {
    if (namespace !== 'sync' || !changes.rules) return;
    const { rules } = await getSyncState();
    if (getText() === savedText) {
      showSaved(rules);
    } else {
      savedText = rulesToText(rules);
      refresh();
    }
  });

  applyI18n();
  getSyncState()
    .then((state) => showSaved(state.rules, true))
    .catch((err) => console.error('[Settings] Failed to load', err))
    .finally(revealPage);
})();
