const fs = require('node:fs/promises');
const path = require('node:path');
const { BrowserWindow } = require('electron');
const { getDisplayTitle, safeFileName } = require('./libraryStore');
const { printFolder } = require('./printTypes');

const { fitNewArt } = require('./fitNewArt');
const { loadEditorCard } = require('./loadEditorCard');

const extensions = new Map([['png', 'png'], ['jpeg', 'jpg'], ['webp', 'webp']]);

// This function runs in the isolated CardConjurer page.
async function renderCardImage(payload, format, showCollectorInfo, fitNewArt, loadEditorCard) {
  const key = '__cardforge_download__';
  const inlineImages = new Map();
  const { ImageLoadTracker, FontLoadTracker } = window;
  ImageLoadTracker.start();
  FontLoadTracker.start();
  try {
    // CardConjurer draws this layer only when its page checkbox is checked.
    document.getElementById('enableCollectorInfo').checked = showCollectorInfo;
    const json = JSON.stringify(payload, (_key, value) => {
      if (typeof value === 'string' && value.startsWith('data:image/')) inlineImages.set(value, null);
      return value;
    });
    try {
      localStorage.setItem(key, json);
    } catch (err) {
      if (err.name !== 'QuotaExceededError' || !inlineImages.size) throw err;
      // Imported artwork, custom frames and masks can exceed the editor's storage quota.
      for (const source of inlineImages.keys()) {
        const blob = await (await fetch(source)).blob();
        inlineImages.set(source, URL.createObjectURL(blob));
      }
      localStorage.setItem(key, JSON.stringify(payload, (_key, value) => inlineImages.get(value) || value));
    }
    await loadEditorCard(key);
    await fitNewArt();
    const frameImages = window.card.frames.flatMap((frame) => [frame.image, ...frame.masks.map((mask) => mask.image)]);
    await Promise.all(frameImages.map((image) => image.decode()));
    await window.drawText();
    await window.bottomInfoEdited();
    const [images] = await Promise.all([
      ImageLoadTracker.waitForAll(), FontLoadTracker.waitForAll(), document.fonts.ready,
    ]);
    if (images.some((image) => !image)) throw new Error('A card image could not be loaded.');

    // Redraw with the loaded assets and fonts before reading the full-size canvas.
    window.cardContext.resetTransform();
    window.drawFrames();
    await window.drawText();
    await window.bottomInfoEdited();
    window.drawCard();
    let canvas = window.cardCanvas;
    if (format === 'jpeg') {
      const opaque = document.createElement('canvas');
      opaque.width = canvas.width;
      opaque.height = canvas.height;
      const context = opaque.getContext('2d');
      context.fillStyle = 'white';
      context.fillRect(0, 0, opaque.width, opaque.height);
      context.drawImage(canvas, 0, 0);
      canvas = opaque;
    }
    return canvas.toDataURL(`image/${format}`, 0.95);
  } finally {
    ImageLoadTracker.stop();
    FontLoadTracker.stop();
    localStorage.removeItem(key);
    for (const url of inlineImages.values()) {
      if (url) URL.revokeObjectURL(url);
    }
  }
}

async function withTimeout(promise, message) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(message)), 60000); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

async function writeCardImage(directory, title, extension, data) {
  let name = safeFileName(title).replace(/\.+$/, '') || 'card';
  if (/^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name)) name = `_${name}`;
  for (let copy = 1; ; copy++) {
    const filename = copy === 1 ? name : `${name} (${copy})`;
    const filePath = path.join(directory, `${filename}.${extension}`);
    let handle;
    try {
      handle = await fs.open(filePath, 'wx');
    } catch (err) {
      if (err.code === 'EEXIST') continue;
      throw err;
    }
    try {
      try {
        await handle.writeFile(data);
      } finally {
        await handle.close();
      }
    } catch (err) {
      await fs.unlink(filePath);
      throw err;
    }
    return filePath;
  }
}

async function downloadCardImages({ parent, editorUrl, waitForEditorReady, getCard, getMetadata, directory, ids, format, showCollectorInfo = true, onProgress, onCardRendered }) {
  const extension = extensions.get(format);
  if (!extension) throw new Error('Choose PNG, JPEG, or WebP.');
  const worker = new BrowserWindow({
    parent, show: false,
    webPreferences: { partition: 'cardforge-download', sandbox: true, backgroundThrottling: false },
  });
  worker.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const savedIds = [];
  const skippedIds = [];
  const failures = [];
  let connectionError;
  let needsLoad = true;
  try {
    for (const [index, id] of ids.entries()) {
      if (worker.isDestroyed()) throw new Error('The download window closed.');
      onProgress(index + 1, ids.length);
      if (needsLoad) {
        try {
          await withTimeout(worker.loadURL(editorUrl), 'Timed out connecting to CardConjurer.');
          await waitForEditorReady(worker.webContents);
          needsLoad = false;
        } catch (err) {
          connectionError = err.message;
          break;
        }
      }
      let title = id;
      try {
        const card = await getCard(id);
        if (!card?.cardData) throw new Error('Saved card data is missing.');
        title = card.displayTitle;
        const payload = JSON.stringify(JSON.stringify(card.cardData));
        const script = `(${renderCardImage})(JSON.parse(${payload}), ${JSON.stringify(format)}, ${Boolean(showCollectorInfo)}, ${fitNewArt}, ${loadEditorCard})`;
        needsLoad = true; // Discard a partially loaded or timed-out render before the next card.
        const url = await withTimeout(worker.webContents.executeJavaScript(script), 'Timed out rendering the card.');
        const prefix = `data:image/${format};base64,`;
        if (!url?.startsWith(prefix)) throw new Error('The image could not be encoded.');
        needsLoad = false;
        const buffer = Buffer.from(url.slice(prefix.length), 'base64');
        const latest = getMetadata(id);
        if (typeof onCardRendered === 'function' && latest) {
          try { onCardRendered({ id, format, buffer, metadata: latest }); } catch {}
        }
        const folder = printFolder(latest?.printType);
        if (!folder) {
          skippedIds.push(id);
          continue;
        }
        await writeCardImage(path.join(directory, folder), getDisplayTitle(latest), extension, buffer);
        savedIds.push(id);
      } catch (err) {
        failures.push({ title, message: err.message });
      }
    }
  } finally {
    if (!worker.isDestroyed()) worker.destroy();
  }
  return { savedIds, skippedIds, failures, connectionError };
}

async function renderCardPngBuffers({ parent, editorUrl, waitForEditorReady, getCard, ids, showCollectorInfo = true, onProgress = () => {} }) {
  const worker = new BrowserWindow({
    parent, show: false,
    webPreferences: { partition: 'cardforge-download', sandbox: true, backgroundThrottling: false },
  });
  worker.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  const rendered = [];
  const failures = [];
  let connectionError;
  let needsLoad = true;
  try {
    for (const [index, id] of ids.entries()) {
      if (worker.isDestroyed()) throw new Error('The render window closed.');
      onProgress(index + 1, ids.length);
      if (needsLoad) {
        try {
          await withTimeout(worker.loadURL(editorUrl), 'Timed out connecting to CardConjurer.');
          await waitForEditorReady(worker.webContents);
          needsLoad = false;
        } catch (err) {
          connectionError = err.message;
          break;
        }
      }
      let title = id;
      try {
        const card = await getCard(id);
        if (!card?.cardData) throw new Error('Saved card data is missing.');
        title = card.displayTitle;
        const payload = JSON.stringify(JSON.stringify(card.cardData));
        const script = `(${renderCardImage})(JSON.parse(${payload}), "png", ${Boolean(showCollectorInfo)}, ${fitNewArt}, ${loadEditorCard})`;
        needsLoad = true;
        const url = await withTimeout(worker.webContents.executeJavaScript(script), 'Timed out rendering the card.');
        const prefix = 'data:image/png;base64,';
        if (!url?.startsWith(prefix)) throw new Error('The PNG image could not be encoded.');
        needsLoad = false;
        const buffer = Buffer.from(url.slice(prefix.length), 'base64');
        rendered.push({ id, title, buffer });
      } catch (err) {
        failures.push({ id, title, message: err.message });
      }
    }
  } finally {
    if (!worker.isDestroyed()) worker.destroy();
  }
  return { rendered, failures, connectionError };
}

class CardPngWorker {
  constructor({ getParent, editorUrl, waitForEditorReady, getCard, idleTimeoutMs = 90000 }) {
    this.getParent = getParent;
    this.editorUrl = editorUrl;
    this.waitForEditorReady = waitForEditorReady;
    this.getCard = getCard;
    this.idleTimeoutMs = idleTimeoutMs;
    this.worker = null;
    this.loaded = false;
    this.idleTimer = null;
    this.busy = false;
    this.disposed = false;
  }

  clearIdleTimer() {
    if (this.idleTimer) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
  }

  scheduleIdleDestroy() {
    this.clearIdleTimer();
    if (this.disposed || !this.worker || this.worker.isDestroyed()) return;
    this.idleTimer = setTimeout(() => {
      if (!this.busy) this.destroyWorker();
    }, this.idleTimeoutMs);
  }

  destroyWorker() {
    this.clearIdleTimer();
    this.loaded = false;
    if (this.worker && !this.worker.isDestroyed()) {
      try { this.worker.destroy(); } catch {}
    }
    this.worker = null;
  }

  dispose() {
    this.disposed = true;
    this.destroyWorker();
  }

  async ensureLoaded() {
    if (this.disposed) throw new Error('Renderer shutting down.');
    this.clearIdleTimer();
    if (!this.worker || this.worker.isDestroyed()) {
      const parent = typeof this.getParent === 'function' ? this.getParent() : null;
      this.worker = new BrowserWindow({
        parent: parent && !parent.isDestroyed() ? parent : undefined,
        show: false,
        webPreferences: { partition: 'cardforge-download', sandbox: true, backgroundThrottling: false },
      });
      this.worker.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      this.loaded = false;
    }
    if (!this.loaded) {
      await withTimeout(this.worker.loadURL(this.editorUrl), 'Timed out connecting to CardConjurer.');
      await this.waitForEditorReady(this.worker.webContents);
      this.loaded = true;
    }
  }

  async renderOne(id, showCollectorInfo = true) {
    this.busy = true;
    this.clearIdleTimer();
    try {
      await this.ensureLoaded();
      if (!this.worker || this.worker.isDestroyed()) throw new Error('The render window closed.');
      const card = await this.getCard(id);
      if (!card?.cardData) throw new Error('Saved card data is missing.');
      const title = card.displayTitle || id;
      const payload = JSON.stringify(JSON.stringify(card.cardData));
      const script = `(${renderCardImage})(JSON.parse(${payload}), "png", ${Boolean(showCollectorInfo)}, ${fitNewArt}, ${loadEditorCard})`;
      this.loaded = false; // Discard partially loaded state if this render throws or times out.
      const url = await withTimeout(this.worker.webContents.executeJavaScript(script), 'Timed out rendering the card.');
      const prefix = 'data:image/png;base64,';
      if (!url?.startsWith(prefix)) throw new Error('The PNG image could not be encoded.');
      this.loaded = true;
      return { id, title, buffer: Buffer.from(url.slice(prefix.length), 'base64') };
    } finally {
      this.busy = false;
      this.scheduleIdleDestroy();
    }
  }
}

module.exports = { downloadCardImages, renderCardPngBuffers, CardPngWorker, writeCardImage };
