const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { printFolder } = require('./printTypes');
const { buildCardData, inferStyleFromVersion } = require('./cardBuilder');
const { syncNicknameLayout } = require('./nicknameLayout');
const { alignFrameLayout } = require('./frameLayout');

function uid(prefix) {
  return `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
}

function makeBatch(name, description, now) {
  return {
    id: uid('batch'), name, description,
    createdAt: now, updatedAt: now,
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
      const initial = {
        version: 1,
        batches: [
          {
            id: 'batch_default',
            name: 'Default Batch',
            description: 'General custom card orders',
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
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
    return path.join(this.thumbsDir, `${id}.png`);
  }

  artFilePath(filename) {
    return path.join(this.artDir, path.basename(filename));
  }

  // ---- Batches ----

  listBatches() {
    const idx = this.readIndex();
    const counts = {};
    for (const c of idx.cards) {
      counts[c.batchId] = (counts[c.batchId] || 0) + 1;
    }
    return idx.batches.map((b) => ({
      ...b,
      cardCount: counts[b.id] || 0,
    }));
  }

  createBatch({ name, description = '' }) {
    const idx = this.readIndex();
    const now = new Date().toISOString();
    const batch = makeBatch(String(name || '').trim() || 'New Batch', String(description || '').trim(), now);
    idx.batches.unshift(batch);
    this.writeIndex(idx);
    return { ...batch, cardCount: 0 };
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

  deleteBatch(id) {
    const idx = this.readIndex();
    if (idx.batches.length <= 1) {
      throw new Error('Cannot delete the only remaining batch.');
    }
    const targetIdx = idx.batches.findIndex((b) => b.id === id);
    if (targetIdx === -1) throw new Error(`Batch not found: ${id}`);
    idx.batches.splice(targetIdx, 1);
    const fallbackId = idx.batches[0].id;
    for (const c of idx.cards) {
      if (c.batchId === id) c.batchId = fallbackId;
    }
    this.writeIndex(idx);
    return { deleted: id, reassignedTo: fallbackId };
  }

  // ---- Art & Thumbnails ----

  saveArtFromPath(sourcePath, hintName = 'art') {
    if (!sourcePath || !fs.existsSync(sourcePath)) return null;
    const ext = path.extname(sourcePath).toLowerCase() || '.png';
    const filename = `${safeFileName(hintName)}-${crypto.randomBytes(3).toString('hex')}${ext}`;
    fs.copyFileSync(sourcePath, this.artFilePath(filename));
    return filename;
  }

  saveArtFromDataUrl(dataUrl, hintName = 'art') {
    const match = /^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/.exec(dataUrl || '');
    if (!match) return null;
    const ext = match[1] === 'jpeg' ? '.jpg' : `.${match[1]}`;
    const filename = `${safeFileName(hintName)}-${crypto.randomBytes(3).toString('hex')}${ext}`;
    fs.writeFileSync(this.artFilePath(filename), Buffer.from(match[2], 'base64'));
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

  listCards({ batchId = null, search = '', style = '', status = '', sort = 'updated-desc' } = {}) {
    const idx = this.readIndex();
    const q = String(search || '').trim().toLowerCase();
    const filtered = idx.cards
      .map((card) => ({ ...card, displayTitle: getDisplayTitle(card) }))
      .filter((c) => {
        if (batchId && batchId !== 'all' && c.batchId !== batchId) return false;
        if (style && style !== 'all' && c.style !== style) return false;
        if (status && status !== 'all' && c.status !== status) return false;
        if (q) {
          const hay = `${c.displayTitle} ${c.title} ${c.type || ''} ${c.notes || ''} ${c.customer || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .map((c) => ({
        ...c,
        hasThumb: Boolean(c.thumbFile && fs.existsSync(path.join(this.thumbsDir, c.thumbFile))),
      }));

    const timeOf = (val) => {
      const t = Date.parse(val || '');
      return Number.isFinite(t) ? t : 0;
    };

    filtered.sort((a, b) => {
      switch (sort) {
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
    return {
      ...meta,
      displayTitle: getDisplayTitle(meta),
      hasThumb: Boolean(meta.thumbFile && fs.existsSync(path.join(this.thumbsDir, meta.thumbFile))),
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
      batch = makeBatch(name, '', now);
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

    const meta = {
      id,
      batchId: batch.id,
      ...(input.printType ? { printType: input.printType } : {}),
      title,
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
      createdAt: now,
      updatedAt: now,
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
        fs.copyFileSync(this.thumbFilePath(id), this.thumbFilePath(newCard.id));
        return this.updateCard(newCard.id, { thumbFile: `${newCard.id}.png` });
      } catch {}
    }
    return newCard;
  }

  deleteCard(id) {
    this.deleteCards([id]);
    return { deleted: id };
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
      const affected = new Set(moving.map((card) => card.batchId));
      affected.add(targetBatchId);
      const now = new Date().toISOString();
      for (const card of moving) card.batchId = targetBatchId;
      for (const batch of index.batches) {
        if (affected.has(batch.id)) batch.updatedAt = now;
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
    this.writeIndex(idx);

    for (const id of selected) {
      for (const file of [this.cardFilePath(id), this.thumbFilePath(id)]) {
        try { fs.rmSync(file, { force: true }); } catch {}
      }
    }
    return { count: selected.size };
  }

  // ---- Import / Export .cardconjurer ----

  importCardConjurerFile(filePath, batchId = null) {
    const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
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

  exportCardConjurerBundle(cardIds, outPath, embedArt = true) {
    const bundle = [];
    for (const id of cardIds) {
      const card = this.getCard(id);
      if (!card || !card.cardData) continue;
      const data = JSON.parse(JSON.stringify(card.cardData));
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
      bundle.push({ key: card.displayTitle, data });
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

  addBookmark({ title, url }) {
    const settings = this.getSettings();
    const cleanUrl = String(url || '').trim();
    if (!cleanUrl) throw new Error('URL is required');
    const cleanTitle = String(title || '').trim() || cleanUrl.replace(/^https?:\/\//i, '').slice(0, 28);
    const existing = settings.bookmarks.find((b) => b.url === cleanUrl);
    if (existing) {
      existing.title = cleanTitle;
    } else {
      settings.bookmarks.push({ id: uid('bm'), title: cleanTitle, url: cleanUrl });
    }
    return this.saveSettings({ bookmarks: settings.bookmarks });
  }

  removeBookmark(id) {
    const settings = this.getSettings();
    const next = settings.bookmarks.filter((b) => b.id !== id);
    return this.saveSettings({ bookmarks: next });
  }
}

module.exports = { LibraryStore, safeFileName, getDisplayTitle };
