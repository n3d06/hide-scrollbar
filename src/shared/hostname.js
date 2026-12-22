(() => {
  /*
   * From uBlock Origin 1.78.0 (js/popup-fenix.js), https://github.com/gorhill/uBlock, modified 2026-12-22
   * Copyright (C) 2014-present Raymond Hill. GPL-3.0-or-later, WITHOUT ANY WARRANTY, see LICENSE.
   */
  const reCyrillicNonAmbiguous =
    /[\u0400-\u042b\u042d-\u042f\u0431\u0432\u0434\u0436-\u043d\u0442\u0444\u0446-\u0449\u044b-\u0454\u0457\u0459-\u0460\u0462-\u0474\u0476-\u04ba\u04bc\u04be-\u04ce\u04d0-\u0500\u0502-\u051a\u051c\u051e-\u052f]/;
  const reCyrillicAmbiguous =
    /[\u042c\u0430\u0433\u0435\u043e\u043f\u0440\u0441\u0443\u0445\u044a\u0455\u0456\u0458\u0461\u0475\u04bb\u04bd\u04cf\u0501\u051b\u051d]/;

  const safePunycodeToUnicode = (hn) => {
    const pretty = punycode.toUnicode(hn);
    return pretty === hn || !reCyrillicAmbiguous.test(pretty) || reCyrillicNonAmbiguous.test(pretty) ? pretty : hn;
  };

  globalThis.ScrollHideHostname = { safePunycodeToUnicode };
})();
