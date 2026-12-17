(() => {
  const getMessage = (key, substitutions) => chrome.i18n.getMessage(key, substitutions) || key;

  const ATTRIBUTE_BINDINGS = [
    ['data-i18n-title', 'title'],
    ['data-i18n-aria-label', 'aria-label'],
  ];

  const applyI18n = (root = document) => {
    const html = document.documentElement;
    html.lang = chrome.i18n.getMessage('@@ui_locale').replace(/_/g, '-') || html.lang;
    html.dir = chrome.i18n.getMessage('@@bidi_dir') === 'rtl' ? 'rtl' : 'ltr';

    root.querySelectorAll('[data-i18n]').forEach((element) => {
      const message = getMessage(element.getAttribute('data-i18n'));
      if (element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement) {
        element.placeholder = message;
      } else {
        element.textContent = message;
      }
    });

    for (const [dataAttr, targetAttr] of ATTRIBUTE_BINDINGS) {
      root.querySelectorAll(`[${dataAttr}]`).forEach((element) => {
        element.setAttribute(targetAttr, getMessage(element.getAttribute(dataAttr)));
      });
    }
  };

  const ScrollHideI18n = { applyI18n, getMessage };

  globalThis.ScrollHideI18n = ScrollHideI18n;
})();
