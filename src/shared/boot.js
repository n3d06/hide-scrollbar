(() => {
  // Loaded in <head>, so it runs before the page first paints. The page stays hidden (see
  // tokens.css) until its script has shown the saved state and calls ScrollHideDom.revealPage(),
  // so a reload shows no untranslated text or switches sliding into place; after a second it
  // shows anyway.
  setTimeout(() => document.documentElement.classList.add('ready'), 1000);
})();
