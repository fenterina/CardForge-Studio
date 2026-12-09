const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const { loadEditorCard } = require('../src/main/loadEditorCard');

function load(window) {
  return vm.runInNewContext(`(${loadEditorCard})('saved')`, {
    window, AbortController,
    document: { getElementById: () => ({ checked: false }), fonts: { load: async () => {} } },
  });
}

test('restores a saved planeswalker with no load script and waits for its loyalty icons', async () => {
  const loadedImage = { complete: true, naturalWidth: 100 };
  const plus = Object.assign(new EventTarget(), { complete: false, naturalWidth: 0 });
  const scripts = [];
  const draws = [];
  let iconStarted;
  const waiting = new Promise((resolve) => { iconStarted = resolve; });
  const window = {
    card: { version: 'planeswalkerRegular', text: { ability0: {} }, planeswalker: { abilities: ['+2', '-3', '-8', ''] } },
    loadCard: async () => {},
    loadScript: async (path) => scripts.push(path),
    fixPlaneswalkerInputs: (draw) => draw(),
    planeswalkerEdited: () => { draws.push(plus.complete); iconStarted(); },
    planeswalkerTextMask: loadedImage, plusIcon: plus, minusIcon: loadedImage,
    neutralIcon: loadedImage, lightToDark: loadedImage, darkToLight: loadedImage,
  };
  const rendering = load(window);
  await waiting;
  assert.deepEqual(draws, [false]);
  plus.naturalWidth = 100;
  plus.complete = true;
  plus.dispatchEvent(new Event('load'));
  await rendering;
  assert.deepEqual(draws, [false, true]);
  assert.deepEqual(scripts, ['/js/frames/versionPlaneswalker.js']);
  await load(window);
  assert.equal(scripts.length, 1, 'loadCard already handles the explicit script on subsequent loads');
});

test('ordinary frames and planeswalkers with a custom frame script retain their own loading behavior', async () => {
  for (const card of [
    { version: 'regular' },
    { version: 'planeswalkerCustom', onload: '/custom.js', planeswalker: {}, text: { ability0: {} } },
  ]) {
    await load({ card, loadCard: async (key) => assert.equal(key, 'saved') });
  }
});
