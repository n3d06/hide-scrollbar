(() => {
  // Loaded in <head>, so it runs before the page first paints. Without it a reload shows the
  // default theme, untranslated text and switches sliding into place for a moment.
  // - The saved theme: cached by applyTheme, since the saved settings only arrive later.
  // - The page stays hidden (see tokens.css) until its script has shown the saved state
  //   and calls ScrollHideDom.revealPage(); after a second it shows anyway.
  const root = document.documentElement;
  try {
    const theme = localStorage.getItem('scrollhide.theme');
    if (theme === 'light' || theme === 'dark') root.setAttribute('data-theme', theme);
  } catch {
    // No storage: the system theme until the settings load
  }
  setTimeout(() => root.classList.add('ready'), 1000);
})();
