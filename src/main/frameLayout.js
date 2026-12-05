const promo = { typeY: 0.65, rulesY: 0.7143, rulesHeight: 0.2048, symbolY: 0.6743 };
const frameLayouts = {
  standard: { typeY: 0.5664, rulesY: 0.6303, rulesHeight: 0.2875, symbolY: 0.591,
    art: { x: 0.0767, y: 0.1129, width: 0.8476, height: 0.4429 } },
  fullart: { ...promo, art: { x: 0.0614, y: 0.1124, width: 0.8774, height: 0.8086 } },
  borderless: { ...promo, art: { x: 0, y: 0, width: 1, height: 0.9224 } },
};

// Also injected into CardConjurer. Frame layers are stored front to back.
function alignFrameLayout(card) {
  const type = card?.text?.type;
  if (!Array.isArray(card?.frames)) return;
  for (const frame of card.frames) {
    if (frame.opacity === 0 || frame.opacity === '0' || frame.masks?.length) continue;
    const src = String(frame.src || '').split(/[?#]/)[0];
    const promo = /\/img\/frames\/promo\/(?:openHouse\/[wubrgmalc]|regular\/m15PromoFrame[wubrgmalc])\.png$/i.test(src);
    const standard = /\/img\/frames\/m15\/regular\/m15Frame[wubrgmalc]\.png$/i.test(src);
    if (!promo && !standard) continue;
    let colorsChanged = false;
    const borderless = promo && !/openHouse/i.test(src);
    for (const key of ['title', 'type', 'rules', 'flavor']) {
      const box = card.text?.[key];
      if (!box || box.conditionalColor || ![undefined, '', 'black', 'white'].includes(box.color)) continue;
      const white = promo && (key !== 'title' || borderless);
      if (white && box.color !== 'white') {
        box.color = 'white';
        colorsChanged = true;
      } else if (!white && box.color === 'white' && (promo || box.cfFrameWhite)) {
        delete box.color;
        colorsChanged = true;
      }
      if (white) box.cfFrameWhite = true;
      else delete box.cfFrameWhite;
    }
    const bounds = frame.bounds || {};
    if ((bounds.y || 0) === 0 && (bounds.height ?? 1) === 1) {
      const layout = standard ? frameLayouts.standard : /openHouse/i.test(src) ? frameLayouts.fullart : frameLayouts.borderless;
      if (type && (type.y === 0.5664 || type.y === 0.65)) type.y = layout.typeY;
      const rules = card.text?.rules;
      if (rules && (rules.y === 0.6303 || rules.y === 0.7143)) {
        rules.y = layout.rulesY;
        if (rules.height === 0.2875 || rules.height === 0.2048) rules.height = layout.rulesHeight;
      }
      const art = card.artBounds;
      if (art && Object.values(frameLayouts).some(({ art: box }) => Object.keys(box).every(key => box[key] === art[key]))) {
        Object.assign(art, layout.art);
      }
      if (card.setSymbolBounds && [0.591, 0.6743].includes(card.setSymbolBounds.y)) {
        card.setSymbolBounds.y = layout.symbolY;
        if ([0.591, 0.6743].includes(card.setSymbolY)) card.setSymbolY = card.setSymbolBounds.y;
      }
    }
    return colorsChanged;
  }
}

module.exports = { alignFrameLayout, frameLayouts };
