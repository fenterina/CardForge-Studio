const fs = require('node:fs');
const path = require('node:path');
const { getDisplayTitle, safeFileName } = require('./libraryStore');

const DEFAULT_MAX_CACHE_BYTES = 500 * 1024 * 1024; // 500 MB local-only LRU cap

function sanitizePngFileName(title) {
  let name = safeFileName(title).replace(/\.+$/, '') || 'card';
  if (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name)) name = `_${name}`;
  return `${name}.png`;
}

function makeCardPngFingerprint(meta, showCollectorInfo = true) {
  if (!meta) return '';
  const title = getDisplayTitle(meta);
  const updatedAt = String(meta.updatedAt || meta.createdAt || '');
  const revision = meta.revision !== undefined && meta.revision !== null ? String(meta.revision) : '';
  return `render:2|${updatedAt}|r:${revision}|t:${title}|c:${showCollectorInfo ? '1' : '0'}`;
}

class CardPngCache {
  constructor(cacheDir, { maxBytes = DEFAULT_MAX_CACHE_BYTES } = {}) {
    this.cacheDir = cacheDir;
    this.maxBytes = Math.max(1024 * 1024, Number(maxBytes) || DEFAULT_MAX_CACHE_BYTES);
    this.indexFile = path.join(cacheDir, 'index.json');
    fs.mkdirSync(this.cacheDir, { recursive: true });
    this.index = this.loadIndex();
  }

  loadIndex() {
    try {
      if (fs.existsSync(this.indexFile)) {
        const raw = fs.readFileSync(this.indexFile, 'utf8').replace(/^\uFEFF/, '');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object' && parsed.entries && typeof parsed.entries === 'object') {
          return { version: 1, entries: parsed.entries };
        }
      }
    } catch {}
    return { version: 1, entries: {} };
  }

  saveIndex() {
    fs.mkdirSync(this.cacheDir, { recursive: true });
    const tmp = `${this.indexFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.index, null, 2), 'utf8');
    fs.renameSync(tmp, this.indexFile);
  }

  cardDir(cardId) {
    const clean = String(cardId || '').replace(/[^A-Za-z0-9_-]/g, '');
    if (!clean) throw new Error('Invalid card ID for PNG cache.');
    return path.join(this.cacheDir, clean);
  }

  getValidPath(cardId, fingerprint, { touch = true } = {}) {
    if (!cardId || !fingerprint) return null;
    const entry = this.index.entries[cardId];
    if (!entry || entry.fingerprint !== fingerprint || !entry.fileName) return null;
    const fullPath = path.join(this.cardDir(cardId), entry.fileName);
    if (!fs.existsSync(fullPath)) {
      delete this.index.entries[cardId];
      try { this.saveIndex(); } catch {}
      return null;
    }
    if (touch) {
      entry.lastUsedAt = Date.now();
      try { this.saveIndex(); } catch {}
    }
    return fullPath;
  }

  getCachedIds(cardsMetaList = [], showCollectorInfo = true) {
    const cachedIds = [];
    let dirty = false;
    for (const meta of cardsMetaList) {
      if (!meta?.id) continue;
      const entry = this.index.entries[meta.id];
      if (!entry || !entry.fileName) continue;
      const fp = makeCardPngFingerprint(meta, showCollectorInfo);
      if (entry.fingerprint !== fp) continue;
      const fullPath = path.join(this.cardDir(meta.id), entry.fileName);
      if (fs.existsSync(fullPath)) {
        cachedIds.push(meta.id);
      } else {
        delete this.index.entries[meta.id];
        dirty = true;
      }
    }
    if (dirty) {
      try { this.saveIndex(); } catch {}
    }
    return cachedIds;
  }

  put(cardId, { fingerprint, displayTitle, pngBuffer }) {
    if (!cardId || !fingerprint || !Buffer.isBuffer(pngBuffer) || !pngBuffer.length) {
      throw new Error('Invalid PNG cache entry.');
    }
    const dir = this.cardDir(cardId);
    // Wipe previous cached file for this card (e.g., if renamed or updated)
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    fs.mkdirSync(dir, { recursive: true });

    const fileName = sanitizePngFileName(displayTitle);
    const filePath = path.join(dir, fileName);
    fs.writeFileSync(filePath, pngBuffer);

    const now = Date.now();
    this.index.entries[cardId] = {
      fingerprint,
      fileName,
      bytes: pngBuffer.length,
      cachedAt: now,
      lastUsedAt: now,
    };
    this.evictIfNeeded(cardId);
    this.saveIndex();
    return { filePath, fileName, bytes: pngBuffer.length };
  }

  remove(cardIds) {
    const list = Array.isArray(cardIds) ? cardIds : [cardIds];
    let changed = false;
    for (const id of list) {
      if (!id) continue;
      if (this.index.entries[id]) {
        delete this.index.entries[id];
        changed = true;
      }
      try {
        const dir = this.cardDir(id);
        if (fs.existsSync(dir)) {
          fs.rmSync(dir, { recursive: true, force: true });
          changed = true;
        }
      } catch {}
    }
    if (changed) {
      try { this.saveIndex(); } catch {}
    }
    return changed;
  }

  pruneMissing(validCardIds, { idPrefix = null } = {}) {
    const validSet = new Set(validCardIds || []);
    const toRemove = [];
    for (const id of Object.keys(this.index.entries)) {
      if (idPrefix && !id.startsWith(idPrefix)) continue;
      if (!validSet.has(id)) toRemove.push(id);
    }
    // Also remove orphan directories on disk not in index
    try {
      for (const entry of fs.readdirSync(this.cacheDir, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        const id = entry.name;
        if (idPrefix && !id.startsWith(idPrefix)) continue;
        if (!validSet.has(id) || !this.index.entries[id]) {
          toRemove.push(id);
        }
      }
    } catch {}
    if (toRemove.length) {
      this.remove([...new Set(toRemove)]);
    }
    return toRemove.length;
  }

  evictIfNeeded(protectedId = null) {
    let totalBytes = 0;
    const entries = Object.entries(this.index.entries);
    for (const [, meta] of entries) {
      totalBytes += Number(meta?.bytes) || 0;
    }
    if (totalBytes <= this.maxBytes) return 0;

    // Sort least-recently-used first
    entries.sort((a, b) => (a[1]?.lastUsedAt || 0) - (b[1]?.lastUsedAt || 0));
    let evicted = 0;
    for (const [id, meta] of entries) {
      if (totalBytes <= this.maxBytes) break;
      if (id === protectedId) continue;
      delete this.index.entries[id];
      try { fs.rmSync(this.cardDir(id), { recursive: true, force: true }); } catch {}
      totalBytes -= Number(meta?.bytes) || 0;
      evicted += 1;
    }
    return evicted;
  }

  clear() {
    for (const id of Object.keys(this.index.entries)) {
      try { fs.rmSync(this.cardDir(id), { recursive: true, force: true }); } catch {}
    }
    try {
      for (const entry of fs.readdirSync(this.cacheDir, { withFileTypes: true })) {
        if (entry.isDirectory()) {
          fs.rmSync(path.join(this.cacheDir, entry.name), { recursive: true, force: true });
        }
      }
    } catch {}
    this.index = { version: 1, entries: {} };
    this.saveIndex();
    return this.stats();
  }

  stats() {
    let count = 0;
    let totalBytes = 0;
    let dirty = false;
    for (const [id, meta] of Object.entries(this.index.entries)) {
      if (!meta?.fileName) continue;
      try {
        const fullPath = path.join(this.cardDir(id), meta.fileName);
        if (fs.existsSync(fullPath)) {
          count += 1;
          totalBytes += Number(meta.bytes) || fs.statSync(fullPath).size;
        } else {
          delete this.index.entries[id];
          dirty = true;
        }
      } catch {}
    }
    if (dirty) {
      try { this.saveIndex(); } catch {}
    }
    return { count, totalBytes, maxBytes: this.maxBytes };
  }
}

module.exports = {
  CardPngCache,
  makeCardPngFingerprint,
  sanitizePngFileName,
  DEFAULT_MAX_CACHE_BYTES,
};
