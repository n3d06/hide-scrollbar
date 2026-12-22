(() => {
  /**
   * @template {Element} T
   * @param {string} id
   * @param {new () => T} [type]
   * @returns {T}
   */
  const getElement = (id, type = /** @type {any} */ (HTMLElement)) => {
    const element = document.getElementById(id);
    if (!(element instanceof type)) {
      throw new Error(`#${id} ${element ? `is not a ${type.name}` : 'is missing'}`);
    }
    return element;
  };

  const revealPage = () => document.documentElement.classList.add('ready');

  globalThis.ScrollHideDom = { getElement, revealPage };
})();
