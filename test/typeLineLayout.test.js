const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildCardData } = require('../src/main/cardBuilder');
const { alignTypeLine } = require('../src/main/typeLineLayout');

for (const [style, staleY, expectedY] of [
  ['fullart', 0.5664, 0.65], ['borderless', 0.5664, 0.65], ['standard', 0.65, 0.5664],
]) {
  test(`aligns a stock type line to the visible ${style} frame`, () => {
    const card = buildCardData({ style, colors: ['G', 'W'], type: '{outline20}Legendary Creature — Human Couple' });
    const expected = structuredClone(card);
    card.text.type.y = staleY;
    alignTypeLine(card);
    assert.equal(card.text.type.y, expectedY);
    assert.deepEqual(card, expected);
    card.text.type.y = 0.61;
    alignTypeLine(card);
    assert.equal(card.text.type.y, 0.61);
  });
}
