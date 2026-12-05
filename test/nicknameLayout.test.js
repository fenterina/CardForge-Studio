const { test } = require('node:test');
const assert = require('node:assert/strict');
const { syncNicknameLayout } = require('../src/main/nicknameLayout');

const subtitle = {
  name: 'Title', text: '{outline20}Luke, the Fading Light',
  x: 0.0856, width: 0.9294, align: 'center', font: 'mplantini', size: 0.0229,
};
const titleBar = {
  name: 'Nickname', text: '', x: 0.0854, width: 0.8292, font: 'belerenb', size: 0.0381,
};

test('an empty nickname returns the title to its original frame layout across saves', () => {
  const text = { title: { ...subtitle }, nickname: { ...titleBar }, mana: { text: '{5}{W}{W}' } };
  syncNicknameLayout(text);
  assert.deepEqual(text.title, { ...titleBar, name: 'Title', text: subtitle.text });
  const reopened = JSON.parse(JSON.stringify(text));
  syncNicknameLayout(reopened);
  assert.deepEqual(reopened, text);

  // Editing the primary title bounds must survive toggling the two-name layout.
  reopened.title.x = 0.09;
  reopened.nickname.text = 'New name';
  syncNicknameLayout(reopened);
  assert.deepEqual(reopened.title, subtitle);
  assert.deepEqual(reopened.nickname, { ...titleBar, x: 0.09, text: 'New name' });
  reopened.nickname.text = '  ';
  syncNicknameLayout(reopened);
  assert.equal(reopened.title.x, 0.09);
  assert.equal(reopened.title.text, subtitle.text);
  assert.deepEqual(reopened.mana, { text: '{5}{W}{W}' });
});

test('preserves populated nicknames, ordinary titles, and custom title layouts', () => {
  for (const text of [
    { title: subtitle, nickname: { ...titleBar, text: 'Alternate name' } },
    { title: { ...subtitle, font: 'custom' }, nickname: titleBar },
    { title: subtitle },
  ]) {
    const original = structuredClone(text);
    syncNicknameLayout(text);
    assert.deepEqual(text, original);
  }
});
