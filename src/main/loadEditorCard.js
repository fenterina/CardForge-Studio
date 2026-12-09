// Runs inside CardConjurer in both the live editor and the full-resolution renderer.
async function loadEditorCard(key) {
  const loading = window.loadCard(key);
  const card = window.card;
  await loading;
  if (window.card !== card) return;
  const script = '/js/frames/versionPlaneswalker.js';
  if (!/^planeswalker/i.test(card?.version) || !card.planeswalker || !card.text?.ability0) return;
  if (card.onload && card.onload !== script) return;
  if (!card.onload) {
    // Some saved cards have the ability layout and costs but omit the frame's load script.
    card.onload = script;
    await window.loadScript(script);
  }
  if (window.card !== card) return;

  // The frame script's mask onload can select a different mask and reload the icons.
  // These images are outside CardConjurer's bulk-download ImageLoadTracker.
  async function waitForImage(image) {
    while (!image.complete) {
      await new Promise((resolve) => {
        const controller = new AbortController();
        const done = () => { controller.abort(); resolve(); };
        image.addEventListener('load', done, { signal: controller.signal });
        image.addEventListener('error', done, { signal: controller.signal });
      });
    }
    if (!image.naturalWidth) throw new Error('A planeswalker frame image could not be loaded.');
  }

  window.fixPlaneswalkerInputs(window.planeswalkerEdited);
  await waitForImage(window.planeswalkerTextMask);
  if (window.card !== card) return;
  if (card.planeswalker.invert || document.getElementById('planeswalker-invert').checked) {
    window.invertPlaneswalkerColors(true);
  }
  await Promise.all([
    window.plusIcon, window.minusIcon, window.neutralIcon, window.lightToDark, window.darkToLight,
  ].map(waitForImage));
  await document.fonts.load('16px belerenbsc');
  if (window.card === card) window.planeswalkerEdited();
}

module.exports = { loadEditorCard };
