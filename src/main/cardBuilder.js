const COLOR_NAMES = {
  W: 'White',
  U: 'Blue',
  B: 'Black',
  R: 'Red',
  G: 'Green',
  M: 'Multicolored',
  A: 'Artifact',
  L: 'Land',
  C: 'Colorless',
};

const OPENHOUSE_CODE = {
  W: 'w', U: 'u', B: 'b', R: 'r', G: 'g', M: 'm', A: 'a', L: 'l', C: 'c',
};

const PT_BOUNDS = { x: 0.7573, y: 0.8848, width: 0.188, height: 0.0733 };
const HOLO_BOUNDS = { x: 0.436, y: 0.9034, width: 0.128, height: 0.0458 };
const CROWN_REGULAR_BOUNDS = { x: 0.0274, y: 0.0191, width: 0.9454, height: 0.1667 };
const CROWN_FLOATING_BOUNDS = { x: 0.0307, y: 0.0191, width: 0.9387, height: 0.1024 };
const CROWN_BORDER_COVER_BOUNDS = { x: 0.0394, y: 0.0277, width: 0.9214, height: 0.0177 };

const RIGHT_HALF_MASK = {
  src: '/img/frames/maskRightHalf.png',
  name: 'Right Half',
};

function getFramePath(style, colorCode) {
  if (style === 'borderless') {
    return `/img/frames/promo/regular/m15PromoFrame${colorCode}.png`;
  }
  if (style === 'fullart') {
    return `/img/frames/promo/openHouse/${OPENHOUSE_CODE[colorCode] || 'm'}.png`;
  }
  return `/img/frames/m15/regular/m15Frame${colorCode}.png`;
}

function buildFrames(spec) {
  const style = spec.style || 'borderless';
  const colors = Array.isArray(spec.colors) && spec.colors.length > 0
    ? spec.colors
    : [spec.color || 'M'];
  const primary = (colors[0] || 'M').toUpperCase();
  const secondary = colors[1] ? colors[1].toUpperCase() : null;
  const ptColor = (spec.ptColor || (secondary ? 'M' : primary)).toUpperCase();
  const holoColor = (spec.holoColor || (secondary ? 'M' : primary)).toUpperCase();
  const legendary = spec.legendary !== undefined ? Boolean(spec.legendary) : true;
  const holoStamp = spec.holoStamp !== undefined ? Boolean(spec.holoStamp) : true;

  const layersBottomToTop = [];

  layersBottomToTop.push({
    name: `${COLOR_NAMES[primary] || primary} Frame`,
    src: getFramePath(style, primary),
    masks: [],
  });

  if (secondary) {
    layersBottomToTop.push({
      name: `${COLOR_NAMES[secondary] || secondary} Frame`,
      src: getFramePath(style, secondary),
      masks: [{ ...RIGHT_HALF_MASK }],
    });
  }

  if (legendary) {
    const isFloating = style === 'borderless';
    if (!isFloating) {
      layersBottomToTop.push({
        name: 'Legend Crown Border Cover',
        src: '/img/black.png',
        bounds: { ...CROWN_BORDER_COVER_BOUNDS },
        masks: [],
      });
    }

    const crownBounds = isFloating ? CROWN_FLOATING_BOUNDS : CROWN_REGULAR_BOUNDS;
    const crownSuffix = isFloating ? 'Floating.png' : '.png';

    layersBottomToTop.push({
      name: `${COLOR_NAMES[primary] || primary} Legend Crown`,
      src: `/img/frames/m15/crowns/m15Crown${primary}${crownSuffix}`,
      bounds: { ...crownBounds },
      masks: [],
    });

    if (secondary) {
      layersBottomToTop.push({
        name: `${COLOR_NAMES[secondary] || secondary} Legend Crown`,
        src: `/img/frames/m15/crowns/m15Crown${secondary}${crownSuffix}`,
        bounds: { ...crownBounds },
        masks: [{ ...RIGHT_HALF_MASK }],
      });
    }
  }

  if (holoStamp) {
    layersBottomToTop.push({
      name: `${COLOR_NAMES[holoColor] || holoColor} Holo Stamp`,
      src: `/img/frames/m15/holoStamps/m15HoloStamp${holoColor}.png`,
      bounds: { ...HOLO_BOUNDS },
      masks: [],
    });
  }

  if (spec.pt) {
    layersBottomToTop.push({
      name: `${COLOR_NAMES[ptColor] || ptColor} Power/Toughness`,
      src: `/img/frames/m15/regular/m15PT${ptColor === 'L' ? 'M' : ptColor}.png`,
      bounds: { ...PT_BOUNDS },
      masks: [],
    });
  }

  return layersBottomToTop.reverse();
}

function buildCardData(spec) {
  const style = spec.style || 'borderless';
  const width = 2010;
  const height = 2814;

  const isPromo = style === 'borderless' || style === 'fullart';
  const version =
    style === 'borderless' ? 'promoRegular' :
    style === 'fullart' ? 'promoOpenHouse' :
    'm15Regular';

  const artBounds =
    style === 'borderless' ? { x: 0, y: 0, width: 1, height: 0.9224 } :
    style === 'fullart' ? { x: 0.0614, y: 0.1124, width: 0.8774, height: 0.8086 } :
    { x: 0.0767, y: 0.1129, width: 0.8476, height: 0.4429 };

  const setSymbolBounds = isPromo
    ? { x: 0.9213, y: 0.6743, width: 0.12, height: 0.0410, vertical: 'center', horizontal: 'right' }
    : { x: 0.9213, y: 0.5910, width: 0.12, height: 0.0410, vertical: 'center', horizontal: 'right' };

  const watermarkBounds = isPromo
    ? { x: 0.5, y: 0.8177, width: 0.75, height: 0.1472 }
    : { x: 0.5, y: 0.7762, width: 0.75, height: 0.2305 };

  let rulesText = spec.rules || '';
  if (spec.flavor) {
    const trimmed = String(spec.flavor).trim();
    const cleanFlavor = trimmed.startsWith('“') || trimmed.startsWith('"')
      ? trimmed
      : `“${trimmed}”`;
    rulesText = rulesText ? `${rulesText}{flavor}${cleanFlavor}` : `{flavor}${cleanFlavor}`;
  }

  const text = {
    mana: {
      name: 'Mana Cost',
      text: spec.mana || '',
      y: 0.0613,
      width: 0.9292,
      height: 71 / 2100,
      oneLine: true,
      size: 71 / 1638,
      align: 'right',
      shadowX: -0.001,
      shadowY: 0.0029,
      manaCost: true,
      manaSpacing: 0,
    },
    title: {
      name: 'Title',
      text: spec.title || 'Untitled Card',
      x: 0.0854,
      y: 0.0522,
      width: 0.8292,
      height: 0.0543,
      oneLine: true,
      font: 'belerenb',
      size: 0.0381,
      ...(style === 'borderless' ? { color: 'white', shadowX: 0.0014, shadowY: 0.001 } : {}),
    },
    type: {
      name: 'Type',
      text: spec.type ?? 'Legendary Creature — Human',
      x: 0.0854,
      y: isPromo ? 0.65 : 0.5664,
      width: 0.8292,
      height: 0.0543,
      oneLine: true,
      font: 'belerenb',
      size: 0.0324,
      ...(isPromo ? { color: 'white', shadowX: 0.0014, shadowY: 0.001 } : {}),
    },
    rules: {
      name: 'Rules Text',
      text: rulesText,
      x: 0.086,
      y: isPromo ? 0.7143 : 0.6303,
      width: 0.828,
      height: isPromo ? 0.2048 : 0.2875,
      size: 0.0362,
      ...(isPromo ? { color: 'white', shadowX: 0.0014, shadowY: 0.001 } : {}),
    },
    pt: {
      name: 'Power/Toughness',
      text: spec.pt || '',
      x: 0.7928,
      y: 0.902,
      width: 0.1367,
      height: 0.0372,
      size: 0.0372,
      font: 'belerenbsc',
      oneLine: true,
      align: 'center',
    },
  };

  const setCode = (spec.setSymbol || 'blb').toLowerCase();
  const setRarity = (spec.setSymbolRarity || 'm').toLowerCase();
  const setSymbolSource = spec.setSymbolUrl
    ? spec.setSymbolUrl
    : `/img/setSymbols/official/${setCode}-${setRarity}.svg`;

  const infoNumber = spec.collectorNumber || '001/100';
  const infoRarity = spec.collectorRarity || 'M';
  const infoYear = spec.year || '2026';
  const infoSet = spec.collectorSet || infoYear;
  const infoArtist = spec.artist || 'YVOC';

  const bottomInfo = {
    midLeft: {
      text: `{elemidinfo-set} \u2022 {elemidinfo-language}  {savex}{fontbelerenbsc}{fontsize${height * 0.001}}{upinline${height * 0.0005}}\uFFEE{savex2}{elemidinfo-artist}`,
      x: 0.0647,
      y: 0.9548,
      width: 0.8707,
      height: 0.0171,
      oneLine: true,
      font: 'gothammedium',
      size: 0.0171,
      color: 'white',
      outlineWidth: 0.003,
    },
    topLeft: {
      text: '{elemidinfo-number}',
      x: 0.0647,
      y: 0.9377,
      width: 0.8707,
      height: 0.0171,
      oneLine: true,
      font: 'gothammedium',
      size: 0.0171,
      color: 'white',
      outlineWidth: 0.003,
    },
    note: {
      text: '{loadx2}{elemidinfo-note}',
      x: 0.0647,
      y: 0.9377,
      width: 0.8707,
      height: 0.0171,
      oneLine: true,
      font: 'gothammedium',
      size: 0.0171,
      color: 'white',
      outlineWidth: 0.003,
    },
    rarity: {
      text: '{loadx}{elemidinfo-rarity}',
      x: 0.0647,
      y: 0.9377,
      width: 0.8707,
      height: 0.0171,
      oneLine: true,
      font: 'gothammedium',
      size: 0.0171,
      color: 'white',
      outlineWidth: 0.003,
    },
  };

  return {
    width,
    height,
    marginX: 0,
    marginY: 0,
    margins: false,
    noCorners: false,
    frames: buildFrames(spec),
    artSource: spec.artSource || '/img/blank.png',
    artBounds,
    artX: spec.artX ?? 0,
    artY: spec.artY ?? 0,
    artZoom: spec.artZoom ?? 1,
    artRotate: spec.artRotate ?? 0,
    setSymbolSource,
    setSymbolBounds,
    setSymbolX: setSymbolBounds.x,
    setSymbolY: setSymbolBounds.y,
    setSymbolZoom: spec.setSymbolZoom ?? 1,
    watermarkSource: '/img/blank.png',
    watermarkBounds,
    watermarkX: watermarkBounds.x,
    watermarkY: watermarkBounds.y,
    watermarkZoom: 1,
    watermarkLeft: 'none',
    watermarkRight: 'none',
    watermarkOpacity: 0.4,
    version,
    manaSymbols: [],
    onload: null,
    text,
    bottomInfo,
    bottomInfoColor: 'white',
    bottomInfoTranslate: { x: 0, y: 0 },
    bottomInfoRotate: 0,
    bottomInfoZoom: 1,
    hideBottomInfoBorder: false,
    showsFlavorBar: true,
    infoNumber,
    infoRarity,
    infoSet,
    infoLanguage: '',
    infoNote: '',
    infoYear,
    infoArtist,
    serialNumber: '',
    serialTotal: '',
    serialX: 0,
    serialY: 0,
    serialScale: 1,
  };
}

function inferStyleFromVersion(version = '') {
  const v = String(version).toLowerCase();
  if (v.includes('promoregular') || v.includes('borderless')) return 'borderless';
  if (v.includes('openhouse') || v.includes('extended')) return 'fullart';
  return 'standard';
}

module.exports = {
  buildCardData,
  inferStyleFromVersion,
  COLOR_NAMES,
};
