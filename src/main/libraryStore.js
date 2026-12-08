const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { printFolder } = require('./printTypes');
const { buildCardData, inferStyleFromVersion } = require('./cardBuilder');
const { syncNicknameLayout } = require('./nicknameLayout');
const { alignFrameLayout } = require('./frameLayout');
const {
  parseValidatedImageDataUrl,
  readValidatedImageFile,
  isSafeSingleSegmentName,
  resolveContainedPath,
} = require('./imageValidation');

const DEFAULT_LOCAL_SPACE_ID = 'space_personal';

function uid(prefix) {
  return `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
}

function makeSpace(name, description, now) {
  return {
    id: uid('space'),
    name,
    description,
    createdAt: now,
    updatedAt: now,
  };
}

function makeBatch(name, description, now, spaceId = DEFAULT_LOCAL_SPACE_ID) {
  return {
    id: uid('batch'),
    spaceId,
    name,
    description,
    createdAt: now,
    updatedAt: now,
  };
}

// CardConjurer uses inline styling in the printed title. Only strip styling,
// so symbols like {W} and literal braces continue to work in library names.
function getDisplayTitle({ title, libraryTitle }) {
  if (libraryTitle) return libraryTitle;
  return String(title || '')
    .replace(/\{(?:outline|font|shadow|kerning|linecap|linejoin)[^{}]*\}|\{\/?[bi]\}/gi, '')
    .trim() || 'Untitled Card';
}

function safeFileName(name) {
  return String(name || 'card')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, '-')
    .slice(0, 64) || 'card';
}

class LibraryStore {
  constructor(rootDir, seedDir = null) {
    this.rootDir = rootDir;
    this.seedDir = seedDir;
    this.indexFile = path.join(rootDir, 'library.json');
    this.cardsDir = path.join(rootDir, 'cards');
    this.artDir = path.join(rootDir, 'art');
    this.thumbsDir = path.join(rootDir, 'thumbs');
    this.exportsDir = path.join(rootDir, 'exports');

    this.ensureStructure();
  }

  ensureStructure() {
    for (const d of [this.rootDir, this.cardsDir, this.artDir, this.thumbsDir, this.exportsDir]) {
      fs.mkdirSync(d, { recursive: true });
    }

    if (!fs.existsSync(this.indexFile) && this.seedDir && fs.existsSync(path.join(this.seedDir, 'library.json'))) {
      this.copyDirRecursive(this.seedDir, this.rootDir);
    }

    if (!fs.existsSync(this.indexFile)) {
      const now = new Date().toISOString();
      const initial = {
        version: 1,
        spaces: [
          {
            id: DEFAULT_LOCAL_SPACE_ID,
            name: 'Personal',
            description: 'Local batches on this device',
            createdAt: now,
            updatedAt: now,
          },
        ],
        batches: [
          {
            id: 'batch_default',
            spaceId: DEFAULT_LOCAL_SPACE_ID,
            name: 'Default Batch',
            description: 'General custom card orders',
            createdAt: now,
            updatedAt: now,
          },
        ],
        cards: [],
      };
      this.writeIndex(initial);
    }
  }

  copyDirRecursive(src, dst) {
    fs.mkdirSync(dst, { recursive: true });
    for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
      const s = path.join(src, entry.name);
      const d = path.join(dst, entry.name);
      if (entry.isDirectory()) {
        this.copyDirRecursive(s, d);
      } else if (!fs.existsSync(d)) {
        fs.copyFileSync(s, d);
      }
    }
  }

  readIndex() {
    const raw = fs.readFileSync(this.indexFile, 'utf8').replace(/^\uFEFF/, '');
    return JSON.parse(raw);
  }

  writeIndex(index) {
    const tmp = `${this.indexFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(index, null, 2), 'utf8');
    fs.renameSync(tmp, this.indexFile);
  }

  cardFilePath(id) {
    return path.join(this.cardsDir, `${id}.json`);
  }

  thumbFilePath(id) {
    if (!isSafeSingleSegmentName(String(id || ''))) {
      throw new Error('Invalid card ID for thumbnail path.');
    }
    return resolveContainedPath(this.thumbsDir, `${id}.png`);
  }

  safeThumbPath(thumbFile) {
    if (!isSafeSingleSegmentName(thumbFile)) return null;
    try {
      return resolveContainedPath(this.thumbsDir, thumbFile);
    } catch {
      return null;
    }
  }

  artFilePath(filename) {
    const clean = path.basename(String(filename || ''));
    if (!isSafeSingleSegmentName(clean)) {
      throw new Error('Invalid art filename.');
    }
    return resolveContainedPath(this.artDir, clean);
  }

  // ---- Spaces (Local) ----

  resolveLocalSpaces(idx) {
    if (Array.isArray(idx.spaces) && idx.spaces.length > 0) {
      return idx.spaces;
    }
    const fallbackNow = idx.batches?.[0]?.createdAt || new Date().toISOString();
    return [
      {
        id: DEFAULT_LOCAL_SPACE_ID,
        name: 'Personal',
        description: 'Local batches on this device',
        createdAt: fallbackNow,
        updatedAt: fallbackNow,
      },
    ];
  }

  ensureSpacesArray(idx) {
    if (!Array.isArray(idx.spaces) || idx.spaces.length === 0) {
      idx.spaces = this.resolveLocalSpaces(idx);
    }
    const defaultId = idx.spaces[0].id;
    const validIds = new Set(idx.spaces.map((s) => s.id));
    for (const b of idx.batches) {
      if (!b.spaceId || !validIds.has(b.spaceId)) b.spaceId = defaultId;
    }
    return idx.spaces;
  }

  listSpaces() {
    const idx = this.readIndex();
    const spaces = this.resolveLocalSpaces(idx);
    const defaultId = spaces[0].id;
    const validIds = new Set(spaces.map((s) => s.id));
    const batchCounts = {};
    const cardCounts = {};
    const batchSpace = {};
    for (const b of idx.batches) {
      const sid = b.spaceId && validIds.has(b.spaceId) ? b.spaceId : defaultId;
      batchSpace[b.id] = sid;
      batchCounts[sid] = (batchCounts[sid] || 0) + 1;
    }
    for (const c of idx.cards) {
      const sid = batchSpace[c.batchId] || defaultId;
      cardCounts[sid] = (cardCounts[sid] || 0) + 1;
    }
    return spaces.map((s) => ({
      ...s,
      kind: 'local',
      role: 'owner',
      batchCount: batchCounts[s.id] || 0,
      cardCount: cardCounts[s.id] || 0,
    }));
  }

  createSpace({ name, description = '' }) {
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('Enter a name for the new space.');
    const idx = this.readIndex();
    this.ensureSpacesArray(idx);
    const now = new Date().toISOString();
    const space = makeSpace(cleanName, String(description || '').trim(), now);
    idx.spaces.push(space);
    this.writeIndex(idx);
    return { ...space, kind: 'local', role: 'owner', batchCount: 0, cardCount: 0 };
  }

  updateSpace(id, patch) {
    const idx = this.readIndex();
    this.ensureSpacesArray(idx);
    const space = idx.spaces.find((s) => s.id === id);
    if (!space) throw new Error(`Space not found: ${id}`);
    if (patch.name !== undefined) {
      const cleanName = String(patch.name).trim();
      if (cleanName) space.name = cleanName;
    }
    if (patch.description !== undefined) space.description = String(patch.description).trim();
    space.updatedAt = new Date().toISOString();
    this.writeIndex(idx);
    return { ...space, kind: 'local', role: 'owner' };
  }

  deleteSpace(id) {
    const idx = this.readIndex();
    this.ensureSpacesArray(idx);
    if (idx.spaces.length <= 1) {
      throw new Error('Cannot delete the only remaining local space.');
    }
    const targetIdx = idx.spaces.findIndex((s) => s.id === id);
    if (targetIdx === -1) throw new Error(`Space not found: ${id}`);
    idx.spaces.splice(targetIdx, 1);
    const fallbackId = idx.spaces[0].id;
    for (const b of idx.batches) {
      if (b.spaceId === id) b.spaceId = fallbackId;
    }
    this.writeIndex(idx);
    return { deleted: id, reassignedTo: fallbackId };
  }

  moveBatchToSpace(batchId, targetSpaceId) {
    const idx = this.readIndex();
    this.ensureSpacesArray(idx);
    const space = idx.spaces.find((s) => s.id === targetSpaceId);
    if (!space) throw new Error('The destination space no longer exists.');
    const batch = idx.batches.find((b) => b.id === batchId);
    if (!batch) throw new Error(`Batch not found: ${batchId}`);
    if (batch.spaceId === targetSpaceId) {
      return { moved: false, batch, spaceName: space.name };
    }
    const now = new Date().toISOString();
    batch.spaceId = targetSpaceId;
    batch.updatedAt = now;
    space.updatedAt = now;
    this.writeIndex(idx);
    return { moved: true, batch, spaceName: space.name };
  }

  reorderBatches(spaceId, orderedBatchIds = []) {
    const cleanIds = Array.isArray(orderedBatchIds)
      ? [...new Set(orderedBatchIds.map((id) => String(id || '').trim()).filter(Boolean))]
      : [];
    if (!spaceId || !cleanIds.length) return { reordered: false };

    const idx = this.readIndex();
    const spaces = this.resolveLocalSpaces(idx);
    const defaultSpaceId = spaces[0].id;
    const validSpaces = new Set(spaces.map((s) => s.id));
    const isLocalSpace = validSpaces.has(spaceId);

    if (!isLocalSpace) {
      // Persist per-device custom batch order for Cloud/Shared Spaces in settings
      const settings = this.getSettings();
      const cloudOrder = { ...(settings.cloudBatchOrder || {}) };
      cloudOrder[spaceId] = cleanIds;
      this.saveSettings({ cloudBatchOrder: cloudOrder });
      return { reordered: true, kind: 'cloud', spaceId, orderedIds: cleanIds };
    }

    const resolveSpace = (b) => (b.spaceId && validSpaces.has(b.spaceId) ? b.spaceId : defaultSpaceId);
    const spaceBatches = idx.batches.filter((b) => resolveSpace(b) === spaceId);
    if (spaceBatches.length <= 1) return { reordered: false };

    const byId = new Map(spaceBatches.map((b) => [b.id, b]));
    const orderedSpaceBatches = [];
    for (const id of cleanIds) {
      const b = byId.get(id);
      if (b) {
        orderedSpaceBatches.push(b);
        byId.delete(id);
      }
    }
    // Append any remaining batches in this space that weren't in cleanIds
    for (const b of byId.values()) orderedSpaceBatches.push(b);

    let cursor = 0;
    idx.batches = idx.batches.map((b) => (resolveSpace(b) === spaceId ? orderedSpaceBatches[cursor++] : b));
    this.writeIndex(idx);
    return { reordered: true, kind: 'local', spaceId, orderedIds: orderedSpaceBatches.map((b) => b.id) };
  }

  getCloudBatchOrder() {
    return this.getSettings().cloudBatchOrder || {};
  }

  // ---- Batches ----

  listBatches() {
    const idx = this.readIndex();
    const spaces = this.resolveLocalSpaces(idx);
    const defaultSpaceId = spaces[0].id;
    const validSpaces = new Set(spaces.map((s) => s.id));
    const counts = {};
    for (const c of idx.cards) {
      counts[c.batchId] = (counts[c.batchId] || 0) + 1;
    }
    return idx.batches.map((b) => ({
      ...b,
      spaceId: b.spaceId && validSpaces.has(b.spaceId) ? b.spaceId : defaultSpaceId,
      kind: 'local',
      cardCount: counts[b.id] || 0,
    }));
  }

  createBatch({ name, description = '', spaceId = null }) {
    const idx = this.readIndex();
    const spaces = this.resolveLocalSpaces(idx);
    const targetSpaceId = spaces.some((s) => s.id === spaceId) ? spaceId : spaces[0].id;
    const now = new Date().toISOString();
    const batch = makeBatch(String(name || '').trim() || 'New Batch', String(description || '').trim(), now, targetSpaceId);
    idx.batches.unshift(batch);
    this.writeIndex(idx);
    return { ...batch, kind: 'local', cardCount: 0 };
  }

  updateBatch(id, patch) {
    const idx = this.readIndex();
    const batch = idx.batches.find((b) => b.id === id);
    if (!batch) throw new Error(`Batch not found: ${id}`);
    if (patch.name !== undefined) batch.name = String(patch.name).trim() || batch.name;
    if (patch.description !== undefined) batch.description = String(patch.description).trim();
    batch.updatedAt = new Date().toISOString();
    this.writeIndex(idx);
    return batch;
  }

  cleanupDeletedCardFiles(removedCards, remainingCards) {
    const referencedArt = new Set(remainingCards.map((c) => c.artFile).filter(Boolean));
    const referencedThumbs = new Set(remainingCards.map((c) => c.thumbFile).filter(Boolean));
    for (const card of removedCards) {
      try { fs.rmSync(this.cardFilePath(card.id), { force: true }); } catch {}
      try { fs.rmSync(this.thumbFilePath(card.id), { force: true }); } catch {}
      if (card.thumbFile && !referencedThumbs.has(card.thumbFile)) {
        const safeThumb = this.safeThumbPath(card.thumbFile);
        if (safeThumb) {
          try { fs.rmSync(safeThumb, { force: true }); } catch {}
        }
      }
      if (card.artFile && !referencedArt.has(card.artFile)) {
        try { fs.rmSync(this.artFilePath(card.artFile), { force: true }); } catch {}
      }
    }
  }

  removeUploadedCards(uploadedSnapshots = [], { deleteEmptyBatchId = null } = {}) {
    const expectedById = new Map();
    for (const snap of Array.isArray(uploadedSnapshots) ? uploadedSnapshots : []) {
      if (snap && snap.id) {
        expectedById.set(snap.id, snap.updatedAt ?? null);
      }
    }

    const idx = this.readIndex();
    const removed = [];
    const keptCardIds = [];
    const removedIdSet = new Set();

    idx.cards = idx.cards.filter((card) => {
      if (!expectedById.has(card.id)) return true;
      const expectedUpdatedAt = expectedById.get(card.id);
      if (expectedUpdatedAt !== null && card.updatedAt !== expectedUpdatedAt) {
        keptCardIds.push(card.id);
        return true;
      }
      removed.push(card);
      removedIdSet.add(card.id);
      return false;
    });

    for (const batch of idx.batches) {
      if (Array.isArray(batch.cardOrder)) {
        batch.cardOrder = batch.cardOrder.filter((cid) => !removedIdSet.has(cid));
      }
    }

    let batchDeleted = false;
    if (deleteEmptyBatchId) {
      const remainingInBatch = idx.cards.filter((c) => c.batchId === deleteEmptyBatchId);
      if (remainingInBatch.length === 0) {
        const targetIdx = idx.batches.findIndex((b) => b.id === deleteEmptyBatchId);
        if (targetIdx !== -1) {
          idx.batches.splice(targetIdx, 1);
          batchDeleted = true;
        }
      } else {
        for (const c of remainingInBatch) {
          if (!keptCardIds.includes(c.id)) keptCardIds.push(c.id);
        }
      }
    }

    if (removed.length || batchDeleted) {
      this.writeIndex(idx);
    }
    if (removed.length) {
      this.cleanupDeletedCardFiles(removed, idx.cards);
    }
    return {
      removedCardIds: removed.map((c) => c.id),
      keptCardIds,
      batchDeleted,
    };
  }

  deleteBatch(id, { removeCards = true } = {}) {
    const idx = this.readIndex();
    const targetIdx = idx.batches.findIndex((b) => b.id === id);
    if (targetIdx === -1) throw new Error(`Batch not found: ${id}`);
    if (!removeCards && idx.batches.length <= 1) {
      throw new Error('Cannot delete the only remaining batch.');
    }
    idx.batches.splice(targetIdx, 1);
    if (removeCards) {
      const removedCards = idx.cards.filter((c) => c.batchId === id);
      const removedIds = removedCards.map((c) => c.id);
      idx.cards = idx.cards.filter((c) => c.batchId !== id);
      this.writeIndex(idx);
      this.cleanupDeletedCardFiles(removedCards, idx.cards);
      return { deleted: id, removedCards: removedIds.length, removedCardIds: removedIds };
    }
    const fallbackId = idx.batches[0].id;
    for (const c of idx.cards) {
      if (c.batchId === id) c.batchId = fallbackId;
    }
    this.writeIndex(idx);
    return { deleted: id, reassignedTo: fallbackId };
  }

  orderCardsForImport(cards = []) {
    const list = Array.isArray(cards) ? cards : [];
    const baseMs = Date.now() - list.length;
    const entries = list.map((item, idx) => {
      const parsed = Date.parse(item?.createdAt || '');
      return {
        item,
        idx,
        hasCreatedAt: Number.isFinite(parsed),
        createdMs: Number.isFinite(parsed) ? parsed : null,
      };
    });
    const anyTimestamp = entries.some((e) => e.hasCreatedAt);
    if (anyTimestamp) {
      entries.sort((a, b) => {
        const ta = a.hasCreatedAt ? a.createdMs : baseMs + (list.length - 1 - a.idx);
        const tb = b.hasCreatedAt ? b.createdMs : baseMs + (list.length - 1 - b.idx);
        if (ta !== tb) return ta - tb;
        // Preserve display order (input[0] is newest -> inserted last so unshift puts it first)
        return b.idx - a.idx;
      });
    } else {
      entries.reverse();
    }
    return entries.map((e, i) => {
      const fallbackIso = new Date(baseMs + i).toISOString();
      const createdAt = e.hasCreatedAt ? e.item.createdAt : fallbackIso;
      const parsedUpd = Date.parse(e.item?.updatedAt || '');
      const updatedAt = Number.isFinite(parsedUpd) ? e.item.updatedAt : createdAt;
      return { ...e.item, createdAt, updatedAt };
    });
  }

  importCardsToBatch(targetBatchId, cards = []) {
    const idx = this.readIndex();
    const target = idx.batches.find((b) => b.id === targetBatchId);
    if (!target) throw new Error('The destination batch no longer exists.');
    const ordered = this.orderCardsForImport(cards);
    const createdCards = [];
    for (const item of ordered) {
      const created = this.createCard({
        batchId: targetBatchId,
        printType: item.printType || undefined,
        title: item.title,
        libraryTitle: item.libraryTitle,
        style: item.style,
        type: item.type,
        mana: item.mana,
        pt: item.pt,
        colors: item.colors,
        status: item.status || 'draft',
        customer: item.customer || '',
        notes: item.notes || '',
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        artPath: item.artPath || null,
        thumbDataUrl: item.thumbDataUrl || null,
        cardData: item.cardData || null,
      });
      createdCards.push(created);
    }
    return { count: createdCards.length, batchName: target.name, cardIds: createdCards.map((c) => c.id) };
  }

  importBatchCopy({ spaceId = null, name, description = '', cards = [] }) {
    const createdBatch = this.createBatch({ name: name || 'Imported Batch', description, spaceId });
    const ordered = this.orderCardsForImport(cards);
    const createdCards = [];
    for (const item of ordered) {
      const created = this.createCard({
        batchId: createdBatch.id,
        printType: item.printType || undefined,
        title: item.title,
        libraryTitle: item.libraryTitle,
        style: item.style,
        type: item.type,
        mana: item.mana,
        pt: item.pt,
        colors: item.colors,
        status: item.status || 'draft',
        customer: item.customer || '',
        notes: item.notes || '',
        createdAt: item.createdAt,
        updatedAt: item.updatedAt,
        artPath: item.artPath || null,
        thumbDataUrl: item.thumbDataUrl || null,
        cardData: item.cardData || null,
      });
      createdCards.push(created);
    }
    return { batch: createdBatch, count: createdCards.length };
  }

  // ---- Art & Thumbnails ----

  saveArtFromPath(sourcePath, hintName = 'art') {
    if (!sourcePath || !fs.existsSync(sourcePath)) return null;
    const { buffer, ext } = readValidatedImageFile(sourcePath);
    const filename = `${safeFileName(hintName)}-${crypto.randomBytes(3).toString('hex')}${ext}`;
    fs.writeFileSync(this.artFilePath(filename), buffer);
    return filename;
  }

  saveArtFromDataUrl(dataUrl, hintName = 'art') {
    if (!dataUrl) return null;
    const { buffer, ext } = parseValidatedImageDataUrl(dataUrl);
    const filename = `${safeFileName(hintName)}-${crypto.randomBytes(3).toString('hex')}${ext}`;
    fs.writeFileSync(this.artFilePath(filename), buffer);
    return filename;
  }

  saveThumbnailDataUrl(cardId, dataUrl) {
    const match = /^data:image\/png;base64,(.+)$/.exec(dataUrl || '');
    if (!match) return null;
    const outPath = this.thumbFilePath(cardId);
    const tmpPath = `${outPath}.tmp`;
    fs.writeFileSync(tmpPath, Buffer.from(match[1], 'base64'));
    fs.renameSync(tmpPath, outPath);
    return `${cardId}.png`;
  }

  // ---- Cards ----

  setPrintType(id, printType) {
    if (printType !== '' && !printFolder(printType)) throw new Error('Unknown print type.');
    const index = this.readIndex();
    const card = index.cards.find((item) => item.id === id);
    if (!card) throw new Error('Card no longer in the library.');
    if ((card.printType || '') === printType) return;
    if (printType) card.printType = printType;
    else delete card.printType;
    this.writeIndex(index);
  }

  listCards({ spaceId = null, batchId = null, search = '', style = '', status = '', printType = '', sort = 'updated-desc' } = {}) {
    const idx = this.readIndex();
    const q = String(search || '').trim().toLowerCase();
    let allowedBatchIds = null;
    if (spaceId) {
      const spaces = this.resolveLocalSpaces(idx);
      const defaultSpaceId = spaces[0].id;
      const validSpaces = new Set(spaces.map((s) => s.id));
      allowedBatchIds = new Set(
        idx.batches
          .filter((b) => (b.spaceId && validSpaces.has(b.spaceId) ? b.spaceId : defaultSpaceId) === spaceId)
          .map((b) => b.id)
      );
    }
    let thumbFiles;
    try {
      thumbFiles = new Set(fs.readdirSync(this.thumbsDir));
    } catch {
      thumbFiles = new Set();
    }
    const filtered = idx.cards
      .map((card) => ({ ...card, displayTitle: getDisplayTitle(card) }))
      .filter((c) => {
        if (allowedBatchIds && !allowedBatchIds.has(c.batchId)) return false;
        if (batchId && batchId !== 'all' && c.batchId !== batchId) return false;
        if (style && style !== 'all' && c.style !== style) return false;
        if (status && status !== 'all' && c.status !== status) return false;
        if (printType === 'unassigned') {
          if (c.printType) return false;
        } else if (printType && printType !== 'all' && c.printType !== printType) {
          return false;
        }
        if (q) {
          const hay = `${c.displayTitle} ${c.title} ${c.type || ''} ${c.notes || ''} ${c.customer || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .map((c) => ({
        ...c,
        hasThumb: Boolean(c.thumbFile && isSafeSingleSegmentName(c.thumbFile) && thumbFiles.has(c.thumbFile)),
      }));

    const timeOf = (val) => {
      const t = Date.parse(val || '');
      return Number.isFinite(t) ? t : 0;
    };

    const customBatch = sort === 'custom' && batchId && batchId !== 'all'
      ? idx.batches.find((b) => b.id === batchId)
      : null;
    const customIndex = customBatch && Array.isArray(customBatch.cardOrder)
      ? new Map(customBatch.cardOrder.map((id, i) => [id, i]))
      : null;

    filtered.sort((a, b) => {
      switch (sort) {
        case 'custom': {
          if (customIndex) {
            const ia = customIndex.has(a.id) ? customIndex.get(a.id) : -1;
            const ib = customIndex.has(b.id) ? customIndex.get(b.id) : -1;
            if (ia !== -1 && ib !== -1) return ia - ib;
            if (ia === -1 && ib !== -1) return -1;
            if (ia !== -1 && ib === -1) return 1;
          }
          return timeOf(b.createdAt) - timeOf(a.createdAt);
        }
        case 'created-asc':
          return timeOf(a.createdAt) - timeOf(b.createdAt);
        case 'created-desc':
          return timeOf(b.createdAt) - timeOf(a.createdAt);
        case 'updated-asc':
          return timeOf(a.updatedAt || a.createdAt) - timeOf(b.updatedAt || b.createdAt);
        case 'title-asc':
          return a.displayTitle.localeCompare(b.displayTitle);
        case 'updated-desc':
        default:
          return timeOf(b.updatedAt || b.createdAt) - timeOf(a.updatedAt || a.createdAt);
      }
    });

    return filtered;
  }

  getCard(id) {
    const idx = this.readIndex();
    const meta = idx.cards.find((c) => c.id === id);
    if (!meta) return null;
    let cardData = null;
    const file = this.cardFilePath(id);
    if (fs.existsSync(file)) {
      cardData = JSON.parse(fs.readFileSync(file, 'utf8'));
      syncNicknameLayout(cardData?.text);
      alignFrameLayout(cardData);
    }
    const safeThumb = this.safeThumbPath(meta.thumbFile);
    return {
      ...meta,
      displayTitle: getDisplayTitle(meta),
      hasThumb: Boolean(safeThumb && fs.existsSync(safeThumb)),
      cardData,
    };
  }

  createCard(input) {
    const idx = this.readIndex();
    const now = new Date().toISOString();
    const id = uid('card');

    if (input.printType && !printFolder(input.printType)) throw new Error('Unknown print type.');
    let batch = idx.batches.find((b) => b.id === input.batchId) || idx.batches[0];
    if (input.newBatchName !== undefined || !batch) {
      const name = input.newBatchName === undefined ? 'Default Batch' : String(input.newBatchName).trim();
      if (!name) throw new Error('Enter a name for the new batch.');
      const spaces = this.resolveLocalSpaces(idx);
      const targetSpaceId = spaces.some((s) => s.id === input.spaceId) ? input.spaceId : spaces[0].id;
      batch = makeBatch(name, '', now, targetSpaceId);
      idx.batches.unshift(batch);
    }

    let artFile = input.artFile || null;
    if (!artFile && input.artPath && fs.existsSync(input.artPath)) {
      artFile = this.saveArtFromPath(input.artPath, input.title || 'art');
    } else if (!artFile && input.artDataUrl) {
      artFile = this.saveArtFromDataUrl(input.artDataUrl, input.title || 'art');
    }

    let cardData;
    if (input.cardData && typeof input.cardData === 'object') {
      cardData = JSON.parse(JSON.stringify(input.cardData));
      syncNicknameLayout(cardData.text);
      if (artFile) {
        cardData.artSource = `local-art://${artFile}`;
      } else if (typeof cardData.artSource === 'string' && cardData.artSource.startsWith('data:image/')) {
        const saved = this.saveArtFromDataUrl(cardData.artSource, input.title || cardData?.text?.title?.text || 'art');
        if (saved) {
          artFile = saved;
          cardData.artSource = `local-art://${saved}`;
        }
      } else if (typeof cardData.artSource === 'string' && cardData.artSource.includes('/art/')) {
        const fname = path.basename(cardData.artSource.split('?')[0]);
        if (fs.existsSync(this.artFilePath(fname))) {
          artFile = fname;
          cardData.artSource = `local-art://${fname}`;
        }
      }
    } else {
      cardData = buildCardData({
        ...input,
        artSource: artFile ? `local-art://${artFile}` : (input.artUrl || '/img/blank.png'),
      });
    }

    const title = (input.title || cardData?.text?.title?.text || 'Untitled Card').trim();
    const style = input.style || inferStyleFromVersion(cardData.version);
    const type = input.type || cardData?.text?.type?.text || '';
    const colors = Array.isArray(input.colors) && input.colors.length
      ? input.colors
      : [input.color || 'M'];

    let thumbFile = null;
    if (input.thumbDataUrl) {
      thumbFile = this.saveThumbnailDataUrl(id, input.thumbDataUrl);
    }

    const createdAt = input.createdAt && Number.isFinite(Date.parse(input.createdAt)) ? input.createdAt : now;
    const updatedAt = input.updatedAt && Number.isFinite(Date.parse(input.updatedAt)) ? input.updatedAt : createdAt;
    const baseTitle = getDisplayTitle({ title });
    const libTitle = String(input.libraryTitle || '').trim();

    const meta = {
      id,
      batchId: batch.id,
      ...(input.printType ? { printType: input.printType } : {}),
      title,
      ...(libTitle && libTitle !== baseTitle ? { libraryTitle: libTitle } : {}),
      type,
      mana: input.mana || cardData?.text?.mana?.text || '',
      pt: input.pt || cardData?.text?.pt?.text || '',
      style,
      colors,
      status: input.status || 'draft',
      customer: input.customer || '',
      notes: input.notes || '',
      artFile,
      thumbFile,
      createdAt,
      updatedAt,
    };

    fs.writeFileSync(this.cardFilePath(id), JSON.stringify(cardData, null, 2), 'utf8');
    idx.cards.unshift(meta);
    batch.updatedAt = now;
    this.writeIndex(idx);

    return { ...meta, displayTitle: getDisplayTitle(meta), hasThumb: Boolean(thumbFile), cardData };
  }

  updateCard(id, patch) {
    const idx = this.readIndex();
    const meta = idx.cards.find((c) => c.id === id);
    if (!meta) throw new Error(`Card not found: ${id}`);

    const now = new Date().toISOString();

    if (patch.printType !== undefined) {
      if (!printFolder(patch.printType)) throw new Error('Unknown print type.');
      meta.printType = patch.printType;
    }

    if (patch.artPath && fs.existsSync(patch.artPath)) {
      meta.artFile = this.saveArtFromPath(patch.artPath, patch.title || meta.title);
    } else if (patch.artDataUrl) {
      meta.artFile = this.saveArtFromDataUrl(patch.artDataUrl, patch.title || meta.title);
    }

    if (patch.cardData && typeof patch.cardData === 'object') {
      const dataCopy = JSON.parse(JSON.stringify(patch.cardData));
      syncNicknameLayout(dataCopy.text);
      // If editor uploaded a huge data URL directly as artSource, offload it to library/art/
      if (typeof dataCopy.artSource === 'string' && dataCopy.artSource.startsWith('data:image/')) {
        const saved = this.saveArtFromDataUrl(dataCopy.artSource, patch.title || meta.title);
        if (saved) {
          meta.artFile = saved;
          dataCopy.artSource = `local-art://${saved}`;
        }
      } else if (typeof dataCopy.artSource === 'string' && dataCopy.artSource.includes('/art/')) {
        const fname = path.basename(dataCopy.artSource.split('?')[0]);
        if (fs.existsSync(this.artFilePath(fname))) {
          meta.artFile = fname;
          dataCopy.artSource = `local-art://${fname}`;
        }
      }
      fs.writeFileSync(this.cardFilePath(id), JSON.stringify(dataCopy, null, 2), 'utf8');

      if (!patch.title && dataCopy.text?.title?.text) {
        meta.title = dataCopy.text.title.text.trim() || meta.title;
      }
      if (dataCopy.text?.type?.text !== undefined) meta.type = dataCopy.text.type.text;
      if (dataCopy.text?.mana?.text !== undefined) meta.mana = dataCopy.text.mana.text;
      if (dataCopy.text?.pt?.text !== undefined) meta.pt = dataCopy.text.pt.text;
      if (dataCopy.version) meta.style = inferStyleFromVersion(dataCopy.version);
    }

    if (patch.thumbDataUrl) {
      meta.thumbFile = this.saveThumbnailDataUrl(id, patch.thumbDataUrl);
    }

    for (const field of ['title', 'batchId', 'status', 'customer', 'notes', 'style']) {
      if (patch[field] !== undefined) meta[field] = patch[field];
    }
    if (patch.libraryTitle !== undefined) {
      const name = String(patch.libraryTitle || '').trim();
      if (name && name !== getDisplayTitle({ title: meta.title })) meta.libraryTitle = name;
      else delete meta.libraryTitle;
    }

    meta.updatedAt = now;
    const batch = idx.batches.find((b) => b.id === meta.batchId);
    if (batch) batch.updatedAt = now;
    this.writeIndex(idx);

    return this.getCard(id);
  }

  duplicateCard(id, targetBatchId = null) {
    const existing = this.getCard(id);
    if (!existing) throw new Error(`Card not found: ${id}`);
    const newCard = this.createCard({
      batchId: targetBatchId || existing.batchId,
      title: `${existing.displayTitle} (Copy)`,
      style: existing.style,
      colors: existing.colors,
      status: 'draft',
      customer: existing.customer,
      notes: existing.notes,
      artFile: existing.artFile,
      cardData: existing.cardData,
    });
    if (existing.hasThumb) {
      try {
        const srcThumb = this.safeThumbPath(existing.thumbFile) || this.thumbFilePath(id);
        const dstThumb = this.thumbFilePath(newCard.id);
        fs.copyFileSync(srcThumb, dstThumb);
        const idx = this.readIndex();
        const createdMeta = idx.cards.find((c) => c.id === newCard.id);
        if (createdMeta) {
          createdMeta.thumbFile = `${newCard.id}.png`;
          this.writeIndex(idx);
        }
        return this.getCard(newCard.id);
      } catch {}
    }
    return newCard;
  }

  deleteCard(id) {
    this.deleteCards([id]);
    return { deleted: id };
  }

  reorderCards(batchId, orderedCardIds = []) {
    if (!batchId || batchId === 'all') return { reordered: false };
    const cleanIds = Array.isArray(orderedCardIds)
      ? [...new Set(orderedCardIds.map((id) => String(id || '').trim()).filter(Boolean))]
      : [];
    if (!cleanIds.length) return { reordered: false };

    const idx = this.readIndex();
    const batch = idx.batches.find((b) => b.id === batchId);
    if (!batch) throw new Error('Batch not found.');

    const batchCardIds = new Set(idx.cards.filter((c) => c.batchId === batchId).map((c) => c.id));
    if (!batchCardIds.size) return { reordered: false };

    const nextOrder = [];
    const seen = new Set();
    for (const id of cleanIds) {
      if (batchCardIds.has(id) && !seen.has(id)) {
        nextOrder.push(id);
        seen.add(id);
      }
    }
    // Preserve any cards in this batch not present in cleanIds (e.g. if added concurrently)
    const prevOrder = Array.isArray(batch.cardOrder) ? batch.cardOrder : [];
    for (const id of prevOrder) {
      if (batchCardIds.has(id) && !seen.has(id)) {
        nextOrder.push(id);
        seen.add(id);
      }
    }
    for (const id of batchCardIds) {
      if (!seen.has(id)) {
        nextOrder.push(id);
        seen.add(id);
      }
    }

    batch.cardOrder = nextOrder;
    batch.updatedAt = new Date().toISOString();
    this.writeIndex(idx);
    return { reordered: true, batchId, cardOrder: nextOrder };
  }

  moveCards(ids, targetBatchId, sourceBatchId = 'all') {
    if (!Array.isArray(ids) || !ids.length) throw new Error('Select at least one card to move.');
    const index = this.readIndex();
    const target = index.batches.find((batch) => batch.id === targetBatchId);
    if (!target) throw new Error('The destination batch no longer exists.');
    const selected = new Set(ids);
    const cards = index.cards.filter((card) => selected.has(card.id));
    if (cards.length !== selected.size || cards.some((card) => sourceBatchId !== 'all' && card.batchId !== sourceBatchId)) {
      throw new Error('The selection changed. Select the cards again.');
    }
    const moving = cards.filter((card) => card.batchId !== targetBatchId);
    if (moving.length) {
      const movedIdSet = new Set(moving.map((card) => card.id));
      const affected = new Set(moving.map((card) => card.batchId));
      affected.add(targetBatchId);
      const now = new Date().toISOString();
      for (const card of moving) card.batchId = targetBatchId;
      for (const batch of index.batches) {
        if (affected.has(batch.id)) {
          batch.updatedAt = now;
          if (Array.isArray(batch.cardOrder)) {
            if (batch.id === targetBatchId) {
              batch.cardOrder = [
                ...moving.map((c) => c.id),
                ...batch.cardOrder.filter((cid) => !movedIdSet.has(cid)),
              ];
            } else {
              batch.cardOrder = batch.cardOrder.filter((cid) => !movedIdSet.has(cid));
            }
          }
        }
      }
      this.writeIndex(index);
    }
    return { count: moving.length, batchName: target.name };
  }

  deleteCards(ids, batchId = 'all') {
    if (!Array.isArray(ids) || !ids.length) throw new Error('Select at least one card.');
    const selected = new Set(ids);
    const idx = this.readIndex();
    const removed = idx.cards.filter((card) => selected.has(card.id));
    if (removed.length !== selected.size || removed.some((card) => batchId !== 'all' && card.batchId !== batchId)) {
      throw new Error('The selection changed. Refresh the batch and try again.');
    }
    idx.cards = idx.cards.filter((card) => !selected.has(card.id));
    for (const batch of idx.batches) {
      if (Array.isArray(batch.cardOrder)) {
        batch.cardOrder = batch.cardOrder.filter((cid) => !selected.has(cid));
      }
    }
    this.writeIndex(idx);
    this.cleanupDeletedCardFiles(removed, idx.cards);
    return { count: selected.size };
  }

  // ---- Import / Export .cardconjurer ----

  importCardConjurerData(raw, batchId = null) {
    const entries = Array.isArray(raw) ? raw : [{ key: raw?.text?.title?.text || 'Imported Card', data: raw }];
    const imported = [];
    for (const entry of entries) {
      const cardData = entry.data || entry;
      let artFile = null;
      if (typeof cardData.artSource === 'string' && cardData.artSource.startsWith('data:image/')) {
        artFile = this.saveArtFromDataUrl(cardData.artSource, entry.key || 'imported');
        if (artFile) cardData.artSource = `local-art://${artFile}`;
      }
      const created = this.createCard({
        batchId,
        title: entry.key || cardData?.text?.title?.text || 'Imported Card',
        artFile,
        cardData,
      });
      imported.push(created);
    }
    return imported;
  }

  importCardConjurerFile(filePath, batchId = null) {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return this.importCardConjurerData(raw, batchId);
  }

  exportCardConjurerBundle(cardIds, outPath, embedArt = true) {
    const metaById = new Map(this.readIndex().cards.map((c) => [c.id, c]));
    const bundle = [];
    for (const id of cardIds) {
      const meta = metaById.get(id);
      if (!meta) continue;
      const file = this.cardFilePath(id);
      if (!fs.existsSync(file)) continue;
      const data = JSON.parse(fs.readFileSync(file, 'utf8'));
      syncNicknameLayout(data?.text);
      alignFrameLayout(data);
      if (embedArt && typeof data.artSource === 'string' && data.artSource.startsWith('local-art://')) {
        const fname = data.artSource.replace('local-art://', '');
        const abs = this.artFilePath(fname);
        if (fs.existsSync(abs)) {
          const ext = path.extname(abs).toLowerCase().replace('.', '');
          const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : 'image/png';
          data.artSource = `data:${mime};base64,${fs.readFileSync(abs).toString('base64')}`;
        } else {
          data.artSource = '/img/blank.png';
        }
      }
      bundle.push({ key: getDisplayTitle(meta), data });
    }
    fs.writeFileSync(outPath, JSON.stringify(bundle, null, 2), 'utf8');
    return { count: bundle.length, outPath };
  }

  // ---- Browser Bookmarks & Settings ----

  settingsFilePath() {
    return path.join(this.rootDir, 'settings.json');
  }

  getSettings() {
    const defaults = {
      editorZoom: 1,
      lastBrowserUrl: 'https://www.google.com/',
      browserTabs: null,
      activeBrowserTabId: null,
    };
    const p = this.settingsFilePath();
    if (!fs.existsSync(p)) {
      const initialTab = { id: 'btab_home', title: 'Google', url: 'https://www.google.com/', favicon: '' };
      return { ...defaults, browserTabs: [initialTab], activeBrowserTabId: initialTab.id };
    }
    try {
      const raw = fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '');
      const parsed = JSON.parse(raw);
      let tabs = Array.isArray(parsed.browserTabs)
        ? parsed.browserTabs.filter((t) => t && typeof t.url === 'string' && /^https?:\/\//i.test(t.url))
        : [];
      if (!tabs.length) {
        const seedUrl =
          typeof parsed.lastBrowserUrl === 'string' &&
          /^https?:\/\//i.test(parsed.lastBrowserUrl) &&
          !parsed.lastBrowserUrl.includes('accounts.google.com') &&
          !parsed.lastBrowserUrl.includes('/oauth/')
            ? parsed.lastBrowserUrl
            : 'https://www.google.com/';
        const seedTitle = seedUrl.includes('canva.com') ? 'Canva' : seedUrl.includes('google.com') ? 'Google' : seedUrl.replace(/^https?:\/\//i, '').split('/')[0];
        tabs = [{ id: 'btab_home', title: seedTitle, url: seedUrl, favicon: '' }];
      }
      const activeId = tabs.some((t) => t.id === parsed.activeBrowserTabId)
        ? parsed.activeBrowserTabId
        : tabs[0].id;
      return {
        ...defaults,
        ...parsed,
        browserTabs: tabs,
        activeBrowserTabId: activeId,
      };
    } catch {
      const fallbackTab = { id: 'btab_home', title: 'Google', url: 'https://www.google.com/', favicon: '' };
      return { ...defaults, browserTabs: [fallbackTab], activeBrowserTabId: fallbackTab.id };
    }
  }

  saveSettings(patch) {
    const file = this.settingsFilePath();
    const current = fs.existsSync(file)
      ? JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''))
      : this.getSettings();
    const next = { ...current, ...patch };
    const tmp = `${file}.${crypto.randomUUID()}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify(next, null, 2), 'utf8');
      fs.renameSync(tmp, file);
    } finally {
      fs.rmSync(tmp, { force: true });
    }
    return next;
  }
}

module.exports = { LibraryStore, DEFAULT_LOCAL_SPACE_ID, safeFileName, getDisplayTitle };
