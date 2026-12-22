const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

require('../../../src/vendor/punycode.js');
require('../../../src/shared/hostname.js');

const { safePunycodeToUnicode } = globalThis.ScrollHideHostname;
const ascii = (host) => new URL(`http://${host}`).hostname;

describe('safePunycodeToUnicode', () => {
  test('keeps the xn-- form of names that only use Latin look-alikes', () => {
    const fake = ascii('\u0430\u0440\u0440\u04cf\u0435.com');
    assert.match(fake, /^xn--/);
    assert.equal(safePunycodeToUnicode(fake), fake);
  });

  test('shows real internationalized names in Unicode', () => {
    for (const host of ['яндекс.рф', 'münchen.de', '例え.jp', 'tiếngviệt.vn']) {
      assert.equal(safePunycodeToUnicode(ascii(host)), host);
    }
  });

  test('leaves plain names alone', () => {
    assert.equal(safePunycodeToUnicode('www.apple.com'), 'www.apple.com');
  });
});
