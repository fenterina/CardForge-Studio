const test = require('node:test');
const assert = require('node:assert/strict');
const { titleManaSuffix, installTitleManaRepair } = require('../src/main/titleMana');

test('recognizes a pasted cost after the title and preserves title formatting', () => {
  assert.deepEqual(titleManaSuffix('{outline20}Spencer, Always at My Side {1}{G}{W}'), {
    title: '{outline20}Spencer, Always at My Side', mana: '{1}{G}{W}',
  });
  assert.deepEqual(titleManaSuffix('Festival {X} {2/W}{G/U}{B/P} '), {
    title: 'Festival', mana: '{X}{2/W}{G/U}{B/P}',
  });
});

test('leaves titles with embedded symbols or trailing style commands alone', () => {
  for (const title of ['A {W} Wedding', 'Wedding {outline20}', '{1}{G}', 'Wedding']) {
    assert.equal(titleManaSuffix(title), null);
  }
});

test('repair keeps an already edited cost and updates the active text field', (t) => {
  const button = {}, field = { after() {}, addEventListener() {} };
  const text = { title: { text: 'Spencer {1}{G}{W}' }, mana: { text: '{2}{U}' } };
  global.document = { getElementById: id => id === 'text-editor' ? field : null, createElement: () => button };
  global.window = { card: { text }, selectedTextIndex: 1, drawText() {} };
  t.after(() => { delete global.document; delete global.window; });
  installTitleManaRepair(titleManaSuffix);
  assert.equal(button.hidden, false);
  button.onclick();
  assert.equal(text.title.text, 'Spencer');
  assert.equal(text.mana.text, '{2}{U}');
  assert.equal(field.value, '{2}{U}');
  assert.equal(button.hidden, true);
});
