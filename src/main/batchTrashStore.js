const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { safeFileName, getDisplayTitle } = require('./libraryStore');
const { isSafeSingleSegmentName, resolveContainedPath } = require('./imageValidation');

const TRASH_SCHEMA = 'cardforge-batch-trash-v1';
const DEFAULT_RETENTION_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;
const TRASH_ID_RE = /^trash_[a-f0-9]{10}$/;

function makeTrashId() {
  return `trash_${crypto.randomBytes(5).toString('hex')}`;
}

function isSafeTrashId(id) {
  return typeof id === 'string' && TRASH_ID_RE.test(id);
}

function isSubPath(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function validateTrashDirectory(targetDir, { forbiddenExact = [], forbiddenSubtrees = [] } = {}) {
  const raw = String(targetDir || '').trim();
  if (!raw) throw new Error('Choose a valid folder for Batch Trash.');
  const resolved = path.resolve(raw);
  const resolvedLower = resolved.toLowerCase();
  for (const forbidden of forbiddenExact) {
    if (!forbidden) continue;
    if (resolvedLower === path.resolve(forbidden).toLowerCase()) {
      throw new Error('Choose a separate folder instead of the main CardForge library root.');
    }
  }
  for (const subtree of forbiddenSubtrees) {
    if (!subtree) continue;
    if (isSubPath(subtree, resolved)) {
      throw new Error('Choose a folder outside CardForge’s internal data directories.');
    }
  }
  fs.mkdirSync(resolved, { recursive: true });
  const stat = fs.statSync(resolved);
  if (!stat.isDirectory()) {
    throw new Error('Selected path is not a folder.');
  }
  const probe = path.join(resolved, `.cardforge-trash-probe-${crypto.randomBytes(4).toString('hex')}`);
  try {
    fs.writeFileSync(probe, 'ok', 'utf8');
  } finally {
    try { fs.rmSync(probe, { force: true }); } catch {}
  }
  return resolved;
}

function copyIfExists(srcPath, destPath) {
  if (!srcPath || !fs.existsSync(srcPath)) return false;
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.copyFileSync(srcPath, destPath);
  return true;
}

function writeBufferFile(destPath, buffer) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) return false;
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  fs.writeFileSync(destPath, buffer);
  return true;
}

function parseDataUrl(dataUrl) {
  const m = /^data:image\/(png|jpeg|jpg|webp|gif);base64,(.+)$/i.exec(String(dataUrl || ''));
  if (!m) return null;
  const sub = m[1].toLowerCase();
  const ext = sub === 'jpeg' ? '.jpg' : `.${sub}`;
  return { buffer: Buffer.from(m[2], 'base64'), ext };
}

class BatchTrashStore {
  constructor({ defaultDir, getConfiguredDir = null, retentionDays = DEFAULT_RETENTION_DAYS } = {}) {
    if (!defaultDir) throw new Error('BatchTrashStore requires defaultDir.');
    this.defaultDir = path.resolve(defaultDir);
    this.getConfiguredDir = typeof getConfiguredDir === 'function' ? getConfiguredDir : null;
    this.retentionDays = Math.max(1, Number(retentionDays) || DEFAULT_RETENTION_DAYS);
  }

  getTrashDir() {
    let configured = '';
    try {
      configured = String(this.getConfiguredDir ? (this.getConfiguredDir() || '') : '').trim();
    } catch {}
    return configured ? path.resolve(configured) : this.defaultDir;
  }

  ensureTrashDir() {
    const dir = this.getTrashDir();
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  findEntryDir(trashId) {
    if (!isSafeTrashId(trashId)) return null;
    const root = this.getTrashDir();
    if (!fs.existsSync(root)) return null;
    let entries;
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      return null;
    }
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      if (!ent.name.endsWith(trashId)) continue;
      const dirPath = resolveContainedPath(root, ent.name);
      const manifestPath = path.join(dirPath, 'batch.json');
      if (!fs.existsSync(manifestPath)) continue;
      try {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
        if (manifest?.schema === TRASH_SCHEMA && manifest?.trashId === trashId) {
          return { dirPath, manifestPath, manifest };
        }
      } catch {}
    }
    return null;
  }

  scanAllEntries() {
    const root = this.getTrashDir();
    if (!fs.existsSync(root)) return [];
    let entries;
    try {
      entries = fs.readdirSync(root, { withFileTypes: true });
    } catch {
      return [];
    }
    const found = [];
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      let dirPath;
      try {
        dirPath = resolveContainedPath(root, ent.name);
      } catch {
        continue;
      }
      const manifestPath = path.join(dirPath, 'batch.json');
      if (!fs.existsSync(manifestPath)) continue;
      try {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8').replace(/^\uFEFF/, ''));
        if (manifest?.schema !== TRASH_SCHEMA || !isSafeTrashId(manifest?.trashId)) continue;
        found.push({ dirPath, manifestPath, manifest });
      } catch {}
    }
    return found;
  }

  getExpiresAtMs(manifest) {
    const exp = Date.parse(manifest?.expiresAt || '');
    if (Number.isFinite(exp)) return exp;
    const del = Date.parse(manifest?.deletedAt || '');
    if (Number.isFinite(del)) {
      const days = Math.max(1, Number(manifest?.retentionDays) || this.retentionDays);
      return del + days * DAY_MS;
    }
    return 0;
  }

  purgeExpired(nowMs = Date.now()) {
    const entries = this.scanAllEntries();
    const purgedIds = [];
    for (const item of entries) {
      const expiresMs = this.getExpiresAtMs(item.manifest);
      if (expiresMs > 0 && expiresMs <= nowMs) {
        try {
          fs.rmSync(item.dirPath, { recursive: true, force: true });
          purgedIds.push(item.manifest.trashId);
        } catch {}
      }
    }
    return { purgedCount: purgedIds.length, purgedIds };
  }

  archiveBatch({
    batch,
    cards = [],
    sourceKind = 'local',
    sourceSpaceId = null,
    sourceSpaceName = '',
    nowMs = Date.now(),
  }) {
    if (!batch || !batch.name) throw new Error('Cannot archive an invalid batch.');
    const root = this.ensureTrashDir();
    const trashId = makeTrashId();
    const slug = safeFileName(batch.name).slice(0, 48) || 'batch';
    const folderName = `${slug}__${trashId}`;
    const entryDir = resolveContainedPath(root, folderName);
    const cardsDir = path.join(entryDir, 'cards');
    const artDir = path.join(entryDir, 'art');
    const thumbsDir = path.join(entryDir, 'thumbs');

    fs.mkdirSync(cardsDir, { recursive: true });
    fs.mkdirSync(artDir, { recursive: true });
    fs.mkdirSync(thumbsDir, { recursive: true });

    const deletedAt = new Date(nowMs).toISOString();
    const expiresAt = new Date(nowMs + this.retentionDays * DAY_MS).toISOString();
    const archivedCards = [];

    try {
      for (let i = 0; i < cards.length; i += 1) {
        const item = cards[i] || {};
        const cardKey = isSafeSingleSegmentName(String(item.id || ''))
          ? String(item.id)
          : `card_${String(i + 1).padStart(4, '0')}`;

        let savedArtName = null;
        if (item.artPath && fs.existsSync(item.artPath)) {
          const base = safeFileName(path.basename(item.artPath, path.extname(item.artPath))).slice(0, 48) || 'art';
          const ext = /^\.[a-z0-9]{1,8}$/i.test(path.extname(item.artPath)) ? path.extname(item.artPath).toLowerCase() : '.png';
          savedArtName = `${base}-${String(i + 1).padStart(3, '0')}${ext}`;
          copyIfExists(item.artPath, path.join(artDir, savedArtName));
        } else if (item.artDataUrl) {
          const decoded = parseDataUrl(item.artDataUrl);
          if (decoded) {
            const base = safeFileName(item.displayTitle || item.title || 'art').slice(0, 48) || 'art';
            savedArtName = `${base}-${String(i + 1).padStart(3, '0')}${decoded.ext}`;
            writeBufferFile(path.join(artDir, savedArtName), decoded.buffer);
          }
        }

        let savedThumbName = null;
        if (item.thumbPath && fs.existsSync(item.thumbPath)) {
          const ext = /^\.[a-z0-9]{1,8}$/i.test(path.extname(item.thumbPath)) ? path.extname(item.thumbPath).toLowerCase() : '.png';
          savedThumbName = `${cardKey}${ext}`;
          copyIfExists(item.thumbPath, path.join(thumbsDir, savedThumbName));
        } else if (item.thumbDataUrl) {
          const decoded = parseDataUrl(item.thumbDataUrl);
          if (decoded) {
            savedThumbName = `${cardKey}${decoded.ext}`;
            writeBufferFile(path.join(thumbsDir, savedThumbName), decoded.buffer);
          }
        }

        let cardDataFile = null;
        if (item.cardData && typeof item.cardData === 'object') {
          const clonedData = JSON.parse(JSON.stringify(item.cardData));
          if (savedArtName) {
            clonedData.artSource = `trash-art://${savedArtName}`;
          }
          cardDataFile = `${cardKey}.json`;
          fs.writeFileSync(path.join(cardsDir, cardDataFile), JSON.stringify(clonedData, null, 2), 'utf8');
        }

        const displayTitle = getDisplayTitle({ title: item.title, libraryTitle: item.libraryTitle });
        archivedCards.push({
          id: cardKey,
          printType: item.printType || undefined,
          title: item.title || 'Untitled Card',
          libraryTitle: item.libraryTitle || undefined,
          displayTitle,
          type: item.type || '',
          mana: item.mana || '',
          pt: item.pt || '',
          style: item.style || 'borderless',
          colors: Array.isArray(item.colors) && item.colors.length ? item.colors : ['M'],
          status: item.status || 'draft',
          customer: item.customer || '',
          notes: item.notes || '',
          createdAt: item.createdAt || deletedAt,
          updatedAt: item.updatedAt || item.createdAt || deletedAt,
          artFile: savedArtName,
          thumbFile: savedThumbName,
          cardDataFile,
        });
      }

      const manifest = {
        schema: TRASH_SCHEMA,
        trashId,
        deletedAt,
        expiresAt,
        retentionDays: this.retentionDays,
        sourceKind: sourceKind === 'cloud' ? 'cloud' : 'local',
        sourceSpaceId: sourceSpaceId || null,
        sourceSpaceName: String(sourceSpaceName || '').trim(),
        originalBatchId: batch.id || null,
        name: String(batch.name || 'Untitled Batch').trim(),
        description: String(batch.description || '').trim(),
        createdAt: batch.createdAt || deletedAt,
        updatedAt: batch.updatedAt || deletedAt,
        cardCount: archivedCards.length,
        cards: archivedCards,
      };

      const manifestPath = path.join(entryDir, 'batch.json');
      const tmpPath = `${manifestPath}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(manifest, null, 2), 'utf8');
      fs.renameSync(tmpPath, manifestPath);

      return this.formatSummary(manifest, nowMs);
    } catch (err) {
      try { fs.rmSync(entryDir, { recursive: true, force: true }); } catch {}
      throw err;
    }
  }

  formatSummary(manifest, nowMs = Date.now()) {
    const expiresMs = this.getExpiresAtMs(manifest);
    const msRemaining = Math.max(0, expiresMs - nowMs);
    const previewThumbs = (Array.isArray(manifest.cards) ? manifest.cards : [])
      .filter((c) => c.thumbFile && isSafeSingleSegmentName(c.thumbFile))
      .slice(0, 4)
      .map((c) => ({
        cardId: c.id,
        title: c.displayTitle || getDisplayTitle(c),
        thumbFile: c.thumbFile,
      }));
    return {
      trashId: manifest.trashId,
      name: manifest.name,
      description: manifest.description || '',
      sourceKind: manifest.sourceKind === 'cloud' ? 'cloud' : 'local',
      sourceSpaceId: manifest.sourceSpaceId || null,
      sourceSpaceName: manifest.sourceSpaceName || (manifest.sourceKind === 'cloud' ? 'Shared Space' : 'Personal'),
      originalBatchId: manifest.originalBatchId || null,
      cardCount: Array.isArray(manifest.cards) ? manifest.cards.length : (Number(manifest.cardCount) || 0),
      deletedAt: manifest.deletedAt,
      expiresAt: manifest.expiresAt,
      retentionDays: Number(manifest.retentionDays) || this.retentionDays,
      msRemaining,
      previewThumbs,
    };
  }

  listBatches(nowMs = Date.now()) {
    this.purgeExpired(nowMs);
    const entries = this.scanAllEntries();
    return entries
      .map(({ manifest }) => this.formatSummary(manifest, nowMs))
      .sort((a, b) => (Date.parse(b.deletedAt || '') || 0) - (Date.parse(a.deletedAt || '') || 0));
  }

  getBatch(trashId, nowMs = Date.now()) {
    this.purgeExpired(nowMs);
    const found = this.findEntryDir(trashId);
    if (!found) return null;
    const { dirPath, manifest } = found;
    const summary = this.formatSummary(manifest, nowMs);
    const cards = (Array.isArray(manifest.cards) ? manifest.cards : []).map((c) => {
      const thumbPath = c.thumbFile && isSafeSingleSegmentName(c.thumbFile)
        ? path.join(dirPath, 'thumbs', c.thumbFile)
        : null;
      return {
        ...c,
        displayTitle: c.displayTitle || getDisplayTitle(c),
        hasThumb: Boolean(thumbPath && fs.existsSync(thumbPath)),
      };
    });
    return { ...summary, cards };
  }

  loadBatchForRestore(trashId, nowMs = Date.now()) {
    this.purgeExpired(nowMs);
    const found = this.findEntryDir(trashId);
    if (!found) throw new Error('Archived batch not found or already expired.');
    const { dirPath, manifest } = found;
    const cards = [];
    for (const c of Array.isArray(manifest.cards) ? manifest.cards : []) {
      let artPath = null;
      if (c.artFile && isSafeSingleSegmentName(c.artFile)) {
        const candidate = resolveContainedPath(path.join(dirPath, 'art'), c.artFile);
        if (fs.existsSync(candidate)) artPath = candidate;
      }
      let thumbPath = null;
      if (c.thumbFile && isSafeSingleSegmentName(c.thumbFile)) {
        const candidate = resolveContainedPath(path.join(dirPath, 'thumbs'), c.thumbFile);
        if (fs.existsSync(candidate)) thumbPath = candidate;
      }
      let cardData = null;
      if (c.cardDataFile && isSafeSingleSegmentName(c.cardDataFile)) {
        const dataPath = resolveContainedPath(path.join(dirPath, 'cards'), c.cardDataFile);
        if (fs.existsSync(dataPath)) {
          cardData = JSON.parse(fs.readFileSync(dataPath, 'utf8'));
        }
      }
      cards.push({
        id: c.id,
        printType: c.printType || undefined,
        title: c.title || 'Untitled Card',
        libraryTitle: c.libraryTitle || undefined,
        displayTitle: c.displayTitle || getDisplayTitle(c),
        style: c.style || 'borderless',
        type: c.type || '',
        mana: c.mana || '',
        pt: c.pt || '',
        colors: Array.isArray(c.colors) && c.colors.length ? c.colors : ['M'],
        status: c.status || 'draft',
        customer: c.customer || '',
        notes: c.notes || '',
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
        artPath,
        thumbPath,
        cardData,
      });
    }
    return {
      trashId: manifest.trashId,
      dirPath,
      name: manifest.name,
      description: manifest.description || '',
      sourceKind: manifest.sourceKind === 'cloud' ? 'cloud' : 'local',
      sourceSpaceId: manifest.sourceSpaceId || null,
      sourceSpaceName: manifest.sourceSpaceName || '',
      createdAt: manifest.createdAt,
      updatedAt: manifest.updatedAt,
      cards,
    };
  }

  getThumbPath(trashId, fileName) {
    if (!isSafeTrashId(trashId) || !isSafeSingleSegmentName(String(fileName || ''))) return null;
    const found = this.findEntryDir(trashId);
    if (!found) return null;
    try {
      const full = resolveContainedPath(path.join(found.dirPath, 'thumbs'), fileName);
      return fs.existsSync(full) ? full : null;
    } catch {
      return null;
    }
  }

  deletePermanently(trashId) {
    const found = this.findEntryDir(trashId);
    if (!found) return { deleted: false, trashId };
    fs.rmSync(found.dirPath, { recursive: true, force: true });
    return { deleted: true, trashId };
  }

  emptyTrash() {
    const entries = this.scanAllEntries();
    let count = 0;
    for (const item of entries) {
      try {
        fs.rmSync(item.dirPath, { recursive: true, force: true });
        count += 1;
      } catch {}
    }
    return { deletedCount: count };
  }
}

module.exports = {
  BatchTrashStore,
  TRASH_SCHEMA,
  DEFAULT_RETENTION_DAYS,
  DAY_MS,
  validateTrashDirectory,
  isSafeTrashId,
  isSubPath,
};
