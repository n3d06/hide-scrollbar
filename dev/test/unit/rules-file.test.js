const { describe, test } = require('node:test');
const assert = require('node:assert/strict');

require('../../../src/engine.js');
require('../../../src/shared/rules-file.js');

const { dateNowToSensibleString, mergeNewLines } = globalThis.ScrollHideRulesFile;
const { parseRulesText } = globalThis.ScrollHideRules;

describe('mergeNewLines', () => {
  test('keeps the current rules and adds only new lines', () => {
    const merged = mergeNewLines('a.com = 1\nb.com = 0', 'b.com = 0\nc.com = 1');
    assert.equal(merged, 'a.com = 1\nb.com = 0\n\nc.com = 1');
    assert.deepEqual(parseRulesText(merged).errors, []);
  });

  test('tells apart rules that start the same', () => {
    const current = 'example.com = 1\nexample.org = 1';
    assert.equal(mergeNewLines(current, 'example.org = 1\nexample.net = 1'), `${current}\n\nexample.net = 1`);
  });

  test('fills an empty editor and ignores an empty or known file', () => {
    assert.equal(mergeNewLines('', 'a.com = 1\r\nb.com = 0'), 'a.com = 1\nb.com = 0');
    assert.equal(mergeNewLines('a.com = 1', ''), 'a.com = 1');
    assert.equal(mergeNewLines('a.com = 1', 'a.com = 1\n'), 'a.com = 1');
  });

  test('leaves an opposite rule for the same site to be reported as a duplicate', () => {
    const { errors } = parseRulesText(mergeNewLines('a.com = 1', 'a.com = 0'));
    assert.equal(errors[0]?.reason, 'duplicate');
  });
});

test('dateNowToSensibleString gives local time that is safe in a file name', () => {
  assert.equal(dateNowToSensibleString(new Date(2026, 11, 5, 9, 4, 3)), '2026-12-05_09.04.03');
});
