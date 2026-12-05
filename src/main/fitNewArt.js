// Runs in both the editor and the isolated download renderer.
async function fitNewArt() {
  const card = window.card;
  if (!card?.cfFitNewArt) return;
  const image = window.art;
  const source = image.src;
  if (!image.complete) {
    await new Promise(resolve => {
      function finish() {
        image.removeEventListener('load', finish);
        image.removeEventListener('error', finish);
        resolve();
      }
      image.addEventListener('load', finish);
      image.addEventListener('error', finish);
    });
  }
  if (window.card !== card || image.src !== source || !image.naturalWidth || !image.naturalHeight) return;
  const preserve = document.getElementById('art-preserve-position');
  const checked = preserve?.checked;
  try {
    if (preserve) preserve.checked = false;
    window.autoFitArt();
    delete card.cfFitNewArt;
  } finally {
    if (preserve) preserve.checked = checked;
  }
}

module.exports = { fitNewArt };
