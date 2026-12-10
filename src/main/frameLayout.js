const promo = { typeY: 0.65, rulesY: 0.7143, rulesHeight: 0.2048, symbolY: 0.6743 };
const frameLayouts = {
  standard: { typeY: 0.5664, rulesY: 0.6303, rulesHeight: 0.2875, symbolY: 0.591,
    art: { x: 0.0767, y: 0.1129, width: 0.8476, height: 0.4429 } },
  fullart: { ...promo, art: { x: 0.0614, y: 0.1124, width: 0.8774, height: 0.8086 } },
  borderless: { ...promo, art: { x: 0, y: 0, width: 1, height: 0.9224 } },
};

// CardConjurer's Short token shifts the Regular type bar down 59px on its 2100px design grid.
const shortOffset = 59 / 2100;
const tokenLayouts = {
  regular: promo,
  tall: frameLayouts.standard,
  short: {
    typeY: promo.typeY + shortOffset, rulesY: promo.rulesY + shortOffset,
    rulesHeight: promo.rulesHeight - shortOffset, symbolY: promo.symbolY + shortOffset,
  },
  textless: { typeY: 0.8196, symbolY: 0.8439 },
};

// Also injected into CardConjurer. Frame layers are stored front to back.
function alignFrameLayout(card) {
  if (!Array.isArray(card?.frames)) return;
  const defaults = [frameLayouts.standard, ...Object.values(tokenLayouts)];
  let changed = false;
  // Bounds saved from Edit Bounds can be rounded to four decimal places.
  function alignValue(box, key, layout, field, tolerance = 0.00005) {
    const value = box?.[key];
    const target = layout[field];
    if (typeof value !== 'number' || target == null) return false;
    if (value === target) return true;
    if (!defaults.some(stock => Math.abs(stock[field] - value) <= tolerance)) return false;
    box[key] = target;
    changed = true;
    return true;
  }
  const positioned = new Set();
  for (const frame of card.frames) {
    if (frame.opacity === 0 || frame.opacity === '0') continue;
    const src = String(frame.src || '').split(/[?#]/)[0];
    const token = src.match(/\/img\/frames\/token\/(regular|short|tall|textless)(?:-borderless)?\/(?:tokenFrame[wubrgmalc](?:Regular|Short|Tall|Textless)|frameC|snow)\.png$/i)
      || src.match(/\/img\/frames\/token\/m15\/(regular|textless)\/(?:nyx\/)?[wubrgmalc]\.png$/i);
    const promo = /\/img\/frames\/promo\/(?:openHouse\/[wubrgmalc]|regular\/m15PromoFrame[wubrgmalc])\.png$/i.test(src);
    const standard = /\/img\/frames\/m15\/regular\/m15Frame[wubrgmalc]\.png$/i.test(src);
    if (!token && !promo && !standard) continue;
    const borderless = promo && !/openHouse/i.test(src);
    const layout = token ? tokenLayouts[token[1].toLowerCase()]
      : standard ? frameLayouts.standard : borderless ? frameLayouts.borderless : frameLayouts.fullart;
    const masks = frame.masks || [];
    const bounds = frame.bounds || {};
    const stockHeight = (bounds.y || 0) === 0 && (bounds.height ?? 1) === 1;
    // A type-only or rules-only layer owns that section above the underlying frame.
    for (const part of ['Title', 'Type', 'Rules']) {
      if (positioned.has(part) || (masks.length && !(masks.length === 1 && masks[0].name === part))) continue;
      positioned.add(part);
      if (!stockHeight) continue;
      if (part === 'Type') {
        alignValue(card.text?.type, 'y', layout, 'typeY');
        if (alignValue(card.setSymbolBounds, 'y', layout, 'symbolY')) {
          // The symbol controls store the position in whole canvas pixels.
          alignValue(card, 'setSymbolY', layout, 'symbolY', 0.5 / (card.height || 2814));
        }
      } else if (part === 'Rules') {
        if (alignValue(card.text?.rules, 'y', layout, 'rulesY')) {
          alignValue(card.text.rules, 'height', layout, 'rulesHeight');
        }
      } else {
        const title = card.text?.title;
        const centerTitle = token && title?.x === 0.0854 && title.width === 0.8292 &&
          title.y === 0.0522 && !card.text.mana?.text && !card.text.nickname?.text;
        if (centerTitle && !title.align) {
          title.align = 'center';
          title.cfTokenCentered = true;
          changed = true;
        } else if (!centerTitle && title?.cfTokenCentered) {
          if (title.align === 'center') delete title.align;
          delete title.cfTokenCentered;
          changed = true;
        }
      }
    }
    if (masks.length) continue;
    if (token) break;
    for (const key of ['title', 'type', 'rules', 'flavor']) {
      const box = card.text?.[key];
      if (!box || box.conditionalColor || ![undefined, '', 'black', 'white'].includes(box.color)) continue;
      const white = promo && (key !== 'title' || borderless);
      if (white && box.color !== 'white') {
        box.color = 'white';
        changed = true;
      } else if (!white && box.color === 'white' && (promo || box.cfFrameWhite)) {
        delete box.color;
        changed = true;
      }
      if (white) box.cfFrameWhite = true;
      else delete box.cfFrameWhite;
    }
    if (stockHeight) {
      const art = card.artBounds;
      if (art && Object.values(frameLayouts).some(({ art: box }) => Object.keys(box).every(key => box[key] === art[key]))) {
        Object.assign(art, layout.art);
      }
    }
    break;
  }
  return changed;
}

module.exports = { alignFrameLayout, frameLayouts, tokenLayouts };
