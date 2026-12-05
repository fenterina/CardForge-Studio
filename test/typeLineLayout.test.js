const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildCardData } = require('../src/main/cardBuilder');
const { alignFrameLayout } = require('../src/main/frameLayout');

for (const [style, staleY, expectedY] of [
  ['fullart', 0.5664, 0.65], ['borderless', 0.5664, 0.65], ['standard', 0.65, 0.5664],
]) {
  test(`aligns stock text, symbol, and artwork bounds to the visible ${style} frame`, () => {
    const card = buildCardData({ style, colors: ['G', 'W'], type: '{outline20}Legendary Creature — Human Couple' });
    const expected = structuredClone(card);
    card.text.type.y = staleY;
    const other = buildCardData({ style: style === 'standard' ? 'fullart' : 'standard' });
    card.text.rules.y = other.text.rules.y;
    card.text.rules.height = other.text.rules.height;
    card.artBounds = other.artBounds;
    card.setSymbolBounds = other.setSymbolBounds;
    card.setSymbolY = other.setSymbolY;
    alignFrameLayout(card);
    assert.equal(card.text.type.y, expectedY);
    assert.deepEqual(card, expected);
    card.text.type.y = 0.61;
    card.text.rules.y = 0.72;
    card.artBounds.x = 0.19;
    alignFrameLayout(card);
    assert.equal(card.text.type.y, 0.61);
    assert.equal(card.text.rules.y, 0.72);
    assert.equal(card.artBounds.x, 0.19);
  });
}

test('fits newly supplied artwork once and skips cards with explicit positioning', async (t) => {
  const { fitNewArt } = require('../src/main/fitNewArt');
  const artSource = 'local-art://landscape.jpg';
  const card = buildCardData({ artSource });
  assert.equal(card.cfFitNewArt, true);
  assert.equal(buildCardData({ artSource, artZoom: 1 }).cfFitNewArt, undefined);
  assert.equal(buildCardData({}).cfFitNewArt, undefined);
  const preserve = { checked: true };
  const fits = t.mock.fn(() => assert.equal(preserve.checked, false));
  global.window = { card, art: { complete: true, src: artSource, naturalWidth: 400, naturalHeight: 200 }, autoFitArt: fits };
  global.document = { getElementById: () => preserve };
  t.after(() => { delete global.window; delete global.document; });
  await fitNewArt();
  await fitNewArt();
  assert.equal(fits.mock.callCount(), 1);
  assert.equal(preserve.checked, true);
});
