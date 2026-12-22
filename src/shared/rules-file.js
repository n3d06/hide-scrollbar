(() => {
  /*
   * From uBlock Origin 1.78.0 (js/dashboard-common.js), https://github.com/gorhill/uBlock, modified 2026-12-22
   * Copyright (C) 2014-present Raymond Hill. GPL-3.0-or-later, WITHOUT ANY WARRANTY, see LICENSE.
   */
  const findLineEnd = (text, from) => {
    for (const end of ['\n', '\r']) {
      const at = text.indexOf(end, from);
      if (at !== -1) return at;
    }
    return text.length;
  };

  /**
   * @param {string} text
   * @param {string} newText
   */
  const mergeNewLines = (text, newText) => {
    /** @type {Map<string, string[]>} */
    const fromDict = new Map();
    let lineBeg = 0;
    while (lineBeg < text.length) {
      const lineEnd = findLineEnd(text, lineBeg);
      const line = text.slice(lineBeg, lineEnd).trim();
      lineBeg = lineEnd + 1;
      if (line.length === 0) continue;
      const hash = line.slice(0, 8);
      const bucket = fromDict.get(hash);
      if (bucket === undefined) fromDict.set(hash, [line]);
      else bucket.push(line);
    }

    const out = [''];
    lineBeg = 0;
    while (lineBeg < newText.length) {
      const lineEnd = findLineEnd(newText, lineBeg);
      const line = newText.slice(lineBeg, lineEnd).trim();
      lineBeg = lineEnd + 1;
      if (line.length === 0) {
        if (out[out.length - 1] !== '') out.push('');
        continue;
      }
      if (!fromDict.get(line.slice(0, 8))?.includes(line)) out.push(line);
    }

    const append = out.join('\n').trim();
    return text + (text !== '' && append !== '' ? '\n\n' : '') + append;
  };

  const dateNowToSensibleString = (date = new Date()) =>
    new Date(date.getTime() - date.getTimezoneOffset() * 60000)
      .toISOString()
      .replace(/\.\d+Z$/, '')
      .replace(/:/g, '.')
      .replace('T', '_');

  globalThis.ScrollHideRulesFile = { dateNowToSensibleString, mergeNewLines };
})();
