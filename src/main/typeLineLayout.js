// Also injected into CardConjurer. Frame layers are stored front to back.
function alignTypeLine(card) {
  const type = card?.text?.type;
  if (!type || (type.y !== 0.5664 && type.y !== 0.65) || !Array.isArray(card.frames)) return;
  for (const frame of card.frames) {
    if (frame.opacity === 0 || frame.opacity === '0' || frame.masks?.length) continue;
    const src = String(frame.src || '').split(/[?#]/)[0];
    const promo = /\/img\/frames\/promo\/(?:openHouse\/[wubrgmalc]|regular\/m15PromoFrame[wubrgmalc])\.png$/i.test(src);
    const standard = /\/img\/frames\/m15\/regular\/m15Frame[wubrgmalc]\.png$/i.test(src);
    if (!promo && !standard) continue;
    const bounds = frame.bounds || {};
    if ((bounds.y || 0) === 0 && (bounds.height ?? 1) === 1) {
      type.y = promo ? 0.65 : 0.5664;
    }
    return;
  }
}

module.exports = { alignTypeLine };
