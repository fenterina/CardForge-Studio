const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildCardData } = require('../src/main/cardBuilder');
const { alignFrameLayout } = require('../src/main/frameLayout');

const greenShort = { src: '/img/frames/token/short/tokenFrameGShort.png', masks: [] };

test('a visible Short token overrides the standard base card under it, including after saving', () => {
  const card = buildCardData({ style: 'standard', title: 'Karaya, Bear Rider of the Grove',
    type: 'Token Creature — Bear Rider', rules: 'Bear rider', pt: '2/2' });
  const original = structuredClone(card);
  // The editor can add a frame without loading its version.
  card.frames.unshift(greenShort);
  assert.equal(alignFrameLayout(card), true);
  assert.equal(card.text.type.y.toFixed(5), '0.67810');
  assert.equal(card.text.rules.y.toFixed(5), '0.74240');
  assert.equal(card.text.rules.height.toFixed(5), '0.17670');
  assert.equal(card.setSymbolY.toFixed(5), '0.70240');
  assert.equal(card.setSymbolBounds.y, card.setSymbolY);
  assert.equal(card.text.title.align, 'center');
  assert.deepEqual(card.text.pt, original.text.pt);
  assert.deepEqual(card.artBounds, original.artBounds);
  assert.equal(card.text.type.text, original.text.type.text);
  const reopened = JSON.parse(JSON.stringify(card));
  assert.equal(alignFrameLayout(reopened), false);
  reopened.frames.shift();
  alignFrameLayout(reopened);
  assert.deepEqual(reopened, original);
});

test('the visible token variant controls the type bar, even with a stale version or hidden frame', () => {
  const card = buildCardData({ style: 'standard' });
  card.version = 'tokenShort';
  for (const [source, typeY] of [
    ['short/frameC.png', 0.65 + 59 / 2100],
    ['regular/tokenFrameGRegular.png', 0.65],
    ['tall/tokenFrameGTall.png', 0.5664],
    ['textless/tokenFrameGTextless.png', 0.8196],
    ['m15/regular/nyx/g.png', 0.65],
    ['m15/textless/g.png', 0.8196],
    ['textless-borderless/snow.png', 0.8196],
  ]) {
    card.frames = [{ ...greenShort, opacity: 0 }, { src: 'https://cardconjurer.app/img/frames/token/' + source + '?v=1' }];
    alignFrameLayout(card);
    assert.equal(card.text.type.y, typeY);
  }
});

test('token section masks align only their own boxes and preserve manual bounds', () => {
  const card = buildCardData({ style: 'standard' });
  const original = structuredClone(card);
  card.frames.unshift({ ...greenShort, masks: [{ name: 'Type' }] });
  alignFrameLayout(card);
  assert.equal(card.text.type.y.toFixed(5), '0.67810');
  assert.deepEqual(card.text.rules, original.text.rules);
  assert.deepEqual(card.text.title, original.text.title);

  card.frames = [greenShort];
  card.text.type.y = 0.701;
  card.text.rules.y = 0.81;
  card.text.title.align = 'right';
  card.setSymbolY = 0.69;
  const text = structuredClone(card.text);
  alignFrameLayout(card);
  assert.deepEqual(card.text, text);
  assert.equal(card.setSymbolY, 0.69);
  card.frames = [{ ...greenShort, bounds: { y: 0.1, height: 0.8 } }, ...original.frames];
  card.text = original.text;
  alignFrameLayout(card);
  assert.deepEqual(card.text, buildCardData({ style: 'standard' }).text);
});

for (const [style, staleY, expectedY] of [
  ['fullart', 0.5664, 0.65], ['borderless', 0.5664, 0.65], ['standard', 0.65, 0.5664],
]) {
  test(`aligns stock text, symbol, and artwork bounds to the visible ${style} frame`, () => {
    const card = buildCardData({ style, colors: ['G', 'W'], type: '{outline20}Legendary Creature — Human Couple' });
    const expected = structuredClone(card);
    alignFrameLayout(expected);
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

test('text colors follow the visible frame, including rules and flavor, across switches', () => {
  const card = buildCardData({ style: 'standard', rules: 'Flying', flavor: 'Together.' });
  const text = card.text.rules.text;
  card.text.flavor = { text: 'Separate flavor box' };
  for (const [style, expected] of [
    ['borderless', ['white', 'white', 'white', 'white']],
    ['fullart', ['black', 'white', 'white', 'white']],
    ['standard', ['black', 'black', 'black', 'black']],
  ]) {
    card.frames = buildCardData({ style }).frames;
    alignFrameLayout(card);
    assert.deepEqual(['title', 'type', 'rules', 'flavor'].map(key => card.text[key].color || 'black'), expected);
    assert.equal(card.text.rules.text, text);
  }
  card.frames = buildCardData({style: 'borderless'}).frames;
  card.text.rules.color = 'red';
  alignFrameLayout(card);
  assert.equal(card.text.rules.color, 'red');
  const standard = buildCardData({ style: 'standard', rules: '{fontcolorblue}Flying' });
  standard.text.title.color = 'white';
  const original = structuredClone(standard.text);
  alignFrameLayout(standard);
  assert.deepEqual(standard.text, original);
});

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
