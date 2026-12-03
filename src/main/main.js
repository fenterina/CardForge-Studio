const { app, BrowserWindow, WebContentsView, ipcMain, dialog, shell, Menu, nativeImage } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { LibraryStore, safeFileName } = require('./libraryStore');
const { startLocalApi, DEFAULT_PORT } = require('./localApi');

const TOPBAR_HEIGHT = 38;
const BROWSER_BAR_HEIGHT = 40;
const CARDCONJURER_URL = 'https://cardconjurer.app/';

let mainWindow = null;
let editorView = null;
let browserView = null;
let store = null;
let apiPort = DEFAULT_PORT;
let apiServer = null;
let editorVisible = false;
let browserVisible = false;
let browserLoaded = false;
let editorReady = false;
let activeCardId = null;

function resolveLibraryDir() {
  if (process.env.CARDFORGE_LIBRARY_DIR) {
    return path.resolve(process.env.CARDFORGE_LIBRARY_DIR);
  }
  if (app.isPackaged) {
    return path.join(app.getPath('userData'), 'library');
  }
  return path.join(__dirname, '..', '..', 'library');
}

function writePointerFile(libraryDir, port) {
  try {
    const pointerPath = path.join(os.homedir(), '.cardforge-studio.json');
    fs.writeFileSync(
      pointerPath,
      JSON.stringify(
        {
          app: 'CardForge Studio',
          libraryDir,
          apiUrl: `http://127.0.0.1:${port}`,
          updatedAt: new Date().toISOString(),
        },
        null,
        2
      ),
      'utf8'
    );
  } catch {
    // Non-fatal
  }
}

function layoutViews() {
  if (!mainWindow) return;
  const [width, height] = mainWindow.getContentSize();
  if (editorView) {
    editorView.setBounds({
      x: 0,
      y: TOPBAR_HEIGHT,
      width: Math.max(0, width),
      height: Math.max(0, height - TOPBAR_HEIGHT),
    });
  }
  if (browserView) {
    const topOffset = TOPBAR_HEIGHT + BROWSER_BAR_HEIGHT;
    browserView.setBounds({
      x: 0,
      y: topOffset,
      width: Math.max(0, width),
      height: Math.max(0, height - topOffset),
    });
  }
}

function setEditorVisible(visible) {
  editorVisible = Boolean(visible);
  if (editorVisible) {
    browserVisible = false;
    browserView?.setVisible(false);
  }
  if (!editorView) return;
  editorView.setVisible(editorVisible);
  if (editorVisible) layoutViews();
}

function setBrowserVisible(visible) {
  browserVisible = Boolean(visible);
  if (browserVisible) {
    editorVisible = false;
    editorView?.setVisible(false);
    if (!browserLoaded && browserView) {
      browserLoaded = true;
      const startUrl = store.getSettings().lastBrowserUrl || 'https://www.google.com/';
      browserView.webContents.loadURL(startUrl);
    }
  }
  if (!browserView) return;
  browserView.setVisible(browserVisible);
  if (browserVisible) layoutViews();
}

function normalizeUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return 'https://www.google.com/';
  if (/^https?:\/\//i.test(s)) return s;
  if (s.includes('.') && !s.includes(' ')) return `https://${s}`;
  return `https://www.google.com/search?q=${encodeURIComponent(s)}`;
}

async function waitForEditorReady(timeoutMs = 20000) {
  if (!editorView) throw new Error('Editor view is not initialized');
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const ready = await editorView.webContents.executeJavaScript(
        `Boolean(typeof window.loadCard === 'function' && window.card && window.cardCanvas)`
      );
      if (ready) {
        editorReady = true;
        return true;
      }
    } catch {
      // Page still loading
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error('Timed out waiting for CardConjurer editor to initialize. Check your internet connection.');
}

function hydrateArtSource(cardData) {
  const clone = JSON.parse(JSON.stringify(cardData));
  if (typeof clone.artSource === 'string' && clone.artSource.startsWith('local-art://')) {
    const fname = clone.artSource.replace('local-art://', '');
    clone.artSource = `http://127.0.0.1:${apiPort}/art/${encodeURIComponent(fname)}`;
  }
  return clone;
}

async function captureEditorSnapshot(maxThumbWidth = 420) {
  await waitForEditorReady();
  return editorView.webContents.executeJavaScript(`
    (async () => {
      const cleanCard = JSON.parse(JSON.stringify(window.card));
      if (Array.isArray(cleanCard.frames)) {
        cleanCard.frames.forEach((f) => {
          delete f.image;
          if (Array.isArray(f.masks)) f.masks.forEach((m) => delete m.image);
        });
      }

      if (typeof window.drawCard === 'function') {
        try { window.drawCard(); } catch {}
      }

      const srcCanvas = window.cardCanvas;
      const thumbCanvas = document.createElement('canvas');
      const scale = Math.min(1, ${maxThumbWidth} / (srcCanvas.width || 1500));
      thumbCanvas.width = Math.max(1, Math.round(srcCanvas.width * scale));
      thumbCanvas.height = Math.max(1, Math.round(srcCanvas.height * scale));
      const tctx = thumbCanvas.getContext('2d');
      tctx.drawImage(srcCanvas, 0, 0, thumbCanvas.width, thumbCanvas.height);

      let thumbDataUrl = null;
      try {
        thumbDataUrl = thumbCanvas.toDataURL('image/png');
      } catch (e) {
        thumbDataUrl = null;
      }

      return {
        cardData: cleanCard,
        thumbDataUrl,
        title: (cleanCard.text && cleanCard.text.title && cleanCard.text.title.text) || '',
      };
    })()
  `);
}

async function captureFullResPng() {
  await waitForEditorReady();
  return editorView.webContents.executeJavaScript(`
    (() => {
      if (typeof window.drawCard === 'function') {
        try { window.drawCard(); } catch {}
      }
      const title = (window.card && window.card.text && window.card.text.title && window.card.text.title.text) || 'card';
      return {
        title,
        dataUrl: window.cardCanvas.toDataURL('image/png'),
      };
    })()
  `);
}

async function openCardInEditor(cardId) {
  const card = store.getCard(cardId);
  if (!card || !card.cardData) return false;

  activeCardId = card.id;
  setEditorVisible(true);
  mainWindow?.webContents.send('editor:cardChanged', {
    cardId: card.id,
    title: card.title,
    batchId: card.batchId,
    status: card.status,
  });
  mainWindow?.webContents.send('editor:status', { state: 'loading', message: `Loading "${card.title}"...` });

  try {
    await waitForEditorReady();
    const hydrated = hydrateArtSource(card.cardData);
    const payloadJson = JSON.stringify(hydrated);

    await editorView.webContents.executeJavaScript(`
      (async () => {
        const key = '__cardforge_active__';
        localStorage.setItem(key, ${JSON.stringify(payloadJson)});
        await window.loadCard(key);
        setTimeout(() => {
          try {
            if (typeof window.drawFrames === 'function') window.drawFrames();
            if (typeof window.drawTextBuffer === 'function') window.drawTextBuffer();
            if (typeof window.bottomInfoEdited === 'function') window.bottomInfoEdited();
            if (typeof window.drawCard === 'function') window.drawCard();
          } catch {}
        }, 400);
        return true;
      })()
    `);

    mainWindow?.webContents.send('editor:status', { state: 'ready', message: `Editing "${card.title}"` });

    // Auto-generate thumbnail if missing after frame images settle
    if (!card.hasThumb) {
      setTimeout(async () => {
        if (activeCardId !== card.id) return;
        try {
          const snap = await captureEditorSnapshot(420);
          if (snap.thumbDataUrl) {
            store.updateCard(card.id, { thumbDataUrl: snap.thumbDataUrl });
            mainWindow?.webContents.send('library:changed');
          }
        } catch {
          // Ignore background thumbnail errors
        }
      }, 2200);
    }
    return true;
  } catch (err) {
    mainWindow?.webContents.send('editor:status', { state: 'error', message: err.message });
    return false;
  }
}

function createWindow() {
  const iconPngPath = path.join(__dirname, '..', '..', 'assets', 'icon.png');
  const iconIcoPath = path.join(__dirname, '..', '..', 'assets', 'icon.ico');
  const appIcon = fs.existsSync(iconPngPath)
    ? nativeImage.createFromPath(iconPngPath)
    : (fs.existsSync(iconIcoPath) ? nativeImage.createFromPath(iconIcoPath) : undefined);

  mainWindow = new BrowserWindow({
    width: 1460,
    height: 940,
    minWidth: 1080,
    minHeight: 700,
    title: 'CardForge Studio',
    backgroundColor: '#12141b',
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#12141b',
      symbolColor: '#9aa4b8',
      height: TOPBAR_HEIGHT,
    },
    icon: appIcon,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  if (appIcon && !appIcon.isEmpty()) {
    mainWindow.setIcon(appIcon);
  }

  Menu.setApplicationMenu(null);

  editorView = new WebContentsView({
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      partition: 'persist:cardforge-editor',
    },
  });

  mainWindow.contentView.addChildView(editorView);
  editorView.setVisible(false);

  // Embedded general Browser tab (Canva, Scryfall, shared Sheets, web search, references)
  browserView = new WebContentsView({
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      partition: 'persist:cardforge-browser',
    },
  });
  mainWindow.contentView.addChildView(browserView);
  browserView.setVisible(false);
  layoutViews();

  const sendBrowserState = () => {
    if (!browserView || !mainWindow) return;
    const wc = browserView.webContents;
    const url = wc.getURL();
    if (url && /^https?:\/\//i.test(url) && !url.includes('accounts.google.com')) {
      store.saveSettings({ lastBrowserUrl: url });
    }
    mainWindow.webContents.send('browser:state', {
      url,
      title: wc.getTitle(),
      canGoBack: wc.navigationHistory ? wc.navigationHistory.canGoBack() : wc.canGoBack(),
      canGoForward: wc.navigationHistory ? wc.navigationHistory.canGoForward() : wc.canGoForward(),
      loading: wc.isLoading(),
    });
  };

  browserView.webContents.on('did-navigate', sendBrowserState);
  browserView.webContents.on('did-navigate-in-page', sendBrowserState);
  browserView.webContents.on('page-title-updated', sendBrowserState);
  browserView.webContents.on('did-start-loading', sendBrowserState);
  browserView.webContents.on('did-stop-loading', sendBrowserState);
  browserView.webContents.setWindowOpenHandler(({ url }) => {
    if (url && /^https?:\/\//i.test(url)) {
      browserView.webContents.loadURL(url);
    }
    return { action: 'deny' };
  });

  editorView.webContents.loadURL(CARDCONJURER_URL);
  editorView.webContents.on('did-finish-load', () => {
    editorReady = true;
    editorView.webContents.insertCSS(`
      html, body { scrollbar-color: #3a3f4b #161920; }
      #previewCanvas { cursor: default; touch-action: none; }
      #previewCanvas.cf-over-art { cursor: grab; }
      #previewCanvas.cf-dragging { cursor: grabbing; }
    `).catch(() => {});

    // Replace CardConjurer's built-in canvas drag handlers with a clean, conflict-free controller:
    // - Scroll wheel zooms ONLY while hovering over the art area (never drags)
    // - Dragging ONLY works while manually holding left-click AND hovering over the art image
    // - Double-click on the art area auto-fits the artwork
    editorView.webContents.executeJavaScript(`
      (() => {
        if (window.__cfArtGesturesInstalled) return;
        window.__cfArtGesturesInstalled = true;

        function attachCanvasGestures() {
          const canvas = document.querySelector('#previewCanvas');
          if (!canvas || canvas.__cfBound) return Boolean(canvas && canvas.__cfBound);
          canvas.__cfBound = true;

          // Clear CardConjurer's built-in mouse handlers so they cannot conflict or stick
          canvas.onmousedown = null;
          canvas.onmousemove = null;
          canvas.onmouseup = null;
          canvas.onmouseout = null;

          function getCardPoint(e) {
            const rect = canvas.getBoundingClientRect();
            if (!rect.width || !rect.height) return null;
            const relX = (e.clientX - rect.left) / rect.width;
            const relY = (e.clientY - rect.top) / rect.height;
            const cw = (window.card && window.card.width) || 2010;
            const ch = (window.card && window.card.height) || 2814;
            return { rect, relX, relY, pxX: relX * cw, pxY: relY * ch, cw, ch };
          }

          function isOverArt(e) {
            const pt = getCardPoint(e);
            if (!pt || pt.relX < 0 || pt.relX > 1 || pt.relY < 0 || pt.relY > 1) return false;
            const b = window.card && window.card.artBounds;
            if (!b) return true;
            return (
              pt.relX >= b.x &&
              pt.relX <= b.x + b.width &&
              pt.relY >= b.y &&
              pt.relY <= b.y + b.height
            );
          }

          let dragging = false;
          let startClientX = 0;
          let startClientY = 0;
          let startArtX = 0;
          let startArtY = 0;

          function stopDragging() {
            if (!dragging) return;
            dragging = false;
            canvas.classList.remove('cf-dragging');
          }

          // Scroll wheel zooms artwork smoothly ONLY while hovering over the art box
          canvas.addEventListener('wheel', (e) => {
            if (!isOverArt(e)) return;
            stopDragging();

            const xEl = document.querySelector('#art-x');
            const yEl = document.querySelector('#art-y');
            const zEl = document.querySelector('#art-zoom');
            if (!xEl || !yEl || !zEl || !window.card || typeof window.artEdited !== 'function') return;

            e.preventDefault();
            e.stopPropagation();

            const pt = getCardPoint(e);
            const oldZoom = parseFloat(zEl.value) || (window.card.artZoom * 100) || 100;
            const oldX = parseFloat(xEl.value) || 0;
            const oldY = parseFloat(yEl.value) || 0;

            const step = e.shiftKey ? 1.015 : 1.06;
            const factor = e.deltaY < 0 ? step : (1 / step);
            const newZoom = Math.min(1000, Math.max(5, oldZoom * factor));
            const ratio = newZoom / oldZoom;

            const newX = pt.pxX - (pt.pxX - oldX) * ratio;
            const newY = pt.pxY - (pt.pxY - oldY) * ratio;

            zEl.value = newZoom.toFixed(1);
            xEl.value = Math.round(newX);
            yEl.value = Math.round(newY);
            window.artEdited();
          }, { passive: false });

          canvas.addEventListener('pointerdown', (e) => {
            // Only start dragging on primary left-click directly over the art area
            if (e.button !== 0 || !isOverArt(e)) {
              stopDragging();
              return;
            }
            const xEl = document.querySelector('#art-x');
            const yEl = document.querySelector('#art-y');
            if (!xEl || !yEl || !window.card) return;

            dragging = true;
            startClientX = e.clientX;
            startClientY = e.clientY;
            startArtX = parseFloat(xEl.value) || 0;
            startArtY = parseFloat(yEl.value) || 0;
            canvas.classList.add('cf-dragging');
            e.preventDefault();
          });

          canvas.addEventListener('pointermove', (e) => {
            const over = isOverArt(e);
            canvas.classList.toggle('cf-over-art', over);

            // Strictly require active left mouse button held down AND hovering over the art
            if (!dragging) return;
            if ((e.buttons & 1) !== 1 || !over) {
              stopDragging();
              return;
            }

            const xEl = document.querySelector('#art-x');
            const yEl = document.querySelector('#art-y');
            if (!xEl || !yEl || !window.card || typeof window.artEdited !== 'function') return;

            const pt = getCardPoint(e);
            const dx = ((e.clientX - startClientX) / pt.rect.width) * pt.cw;
            const dy = ((e.clientY - startClientY) / pt.rect.height) * pt.ch;
            xEl.value = Math.round(startArtX + dx);
            yEl.value = Math.round(startArtY + dy);
            window.artEdited();
          });

          canvas.addEventListener('pointerup', stopDragging);
          canvas.addEventListener('pointercancel', stopDragging);
          canvas.addEventListener('pointerleave', () => {
            canvas.classList.remove('cf-over-art');
            stopDragging();
          });
          window.addEventListener('pointerup', stopDragging);
          window.addEventListener('blur', stopDragging);

          // Double-click over the art area auto-fits artwork cleanly
          canvas.addEventListener('dblclick', (e) => {
            if (!isOverArt(e)) return;
            stopDragging();
            if (typeof window.autoFitArt === 'function') {
              const preserve = document.querySelector('#art-preserve-position');
              const wasChecked = preserve ? preserve.checked : false;
              if (preserve) preserve.checked = false;
              window.autoFitArt();
              if (preserve) preserve.checked = wasChecked;
            }
          });

          return true;
        }

        // Re-clear CardConjurer's legacy handlers briefly after creator-23.js initializes
        const clearLegacy = () => {
          const c = document.querySelector('#previewCanvas');
          if (c) {
            c.onmousedown = null;
            c.onmousemove = null;
            c.onmouseup = null;
            c.onmouseout = null;
          }
        };

        // Enhance CardConjurer's "Save as Default" Collector button to ALSO persist Artist (e.g. YVOC) & Year
        function patchCollectorDefaults() {
          if (typeof window.setDefaultCollector !== 'function' || window.__cfCollectorPatched) return;
          window.__cfCollectorPatched = true;

          const origSetDefault = window.setDefaultCollector;
          window.setDefaultCollector = function (...args) {
            origSetDefault.apply(this, args);
            try {
              const saved = JSON.parse(localStorage.getItem('defaultCollector') || '{}');
              const artistEl = document.querySelector('#info-artist');
              const yearEl = document.querySelector('#info-year');
              if (artistEl) saved.artist = artistEl.value;
              if (yearEl) saved.year = yearEl.value;
              localStorage.setItem('defaultCollector', JSON.stringify(saved));
              if (window.defaultCollector && typeof window.defaultCollector === 'object') {
                window.defaultCollector.artist = saved.artist;
                window.defaultCollector.year = saved.year;
              }
            } catch {}
          };

          // Restore saved default artist & year on initial load / blank card
          try {
            const saved = JSON.parse(localStorage.getItem('defaultCollector') || '{}');
            const artistEl = document.querySelector('#info-artist');
            const yearEl = document.querySelector('#info-year');
            if (saved.artist && artistEl && !artistEl.value) {
              if (typeof window.artistEdited === 'function') {
                window.artistEdited(saved.artist);
              } else {
                artistEl.value = saved.artist;
              }
            }
            if (saved.year && yearEl) {
              yearEl.value = saved.year;
              if (typeof window.bottomInfoEdited === 'function') window.bottomInfoEdited();
            }
          } catch {}
        }

        attachCanvasGestures();
        patchCollectorDefaults();
        setTimeout(() => { clearLegacy(); patchCollectorDefaults(); }, 600);
        setTimeout(() => { clearLegacy(); patchCollectorDefaults(); }, 1800);
        const obs = new MutationObserver(() => {
          attachCanvasGestures();
          clearLegacy();
          patchCollectorDefaults();
        });
        obs.observe(document.documentElement, { childList: true, subtree: true });
      })();
    `).catch(() => {});

    mainWindow?.webContents.send('editor:status', { state: 'ready', message: 'CardConjurer engine ready' });
  });

  editorView.webContents.on('did-fail-load', (_e, code, desc) => {
    mainWindow?.webContents.send('editor:status', {
      state: 'error',
      message: `Editor failed to load (${code}: ${desc})`,
    });
  });

  mainWindow.on('resize', layoutViews);
  mainWindow.on('maximize', () => setTimeout(layoutViews, 60));
  mainWindow.on('unmaximize', () => setTimeout(layoutViews, 60));

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  mainWindow.on('closed', () => {
    mainWindow = null;
    editorView = null;
    browserView = null;
    browserLoaded = false;
  });
}

function registerIpc() {
  ipcMain.handle('app:info', () => ({
    name: 'CardForge Studio',
    version: app.getVersion(),
    libraryDir: store.rootDir,
    apiUrl: `http://127.0.0.1:${apiPort}`,
    activeCardId,
    editorReady,
  }));

  ipcMain.handle('app:openExternal', (_e, url) => shell.openExternal(url));
  ipcMain.handle('app:openLibraryFolder', () => shell.openPath(store.rootDir));

  // Batches
  ipcMain.handle('batches:list', () => store.listBatches());
  ipcMain.handle('batches:create', (_e, payload) => store.createBatch(payload));
  ipcMain.handle('batches:update', (_e, id, patch) => store.updateBatch(id, patch));
  ipcMain.handle('batches:delete', (_e, id) => store.deleteBatch(id));

  // Cards
  ipcMain.handle('cards:list', (_e, filters) => store.listCards(filters));
  ipcMain.handle('cards:get', (_e, id) => store.getCard(id));
  ipcMain.handle('cards:create', (_e, spec) => store.createCard(spec));
  ipcMain.handle('cards:update', (_e, id, patch) => store.updateCard(id, patch));
  ipcMain.handle('cards:duplicate', (_e, id, targetBatchId) => store.duplicateCard(id, targetBatchId));
  ipcMain.handle('cards:delete', (_e, id) => {
    if (activeCardId === id) activeCardId = null;
    return store.deleteCard(id);
  });

  // Dialogs
  ipcMain.handle('dialog:pickArt', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Card Artwork',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    return res.filePaths[0];
  });

  ipcMain.handle('dialog:importCardConjurer', async (_e, batchId) => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Import .cardconjurer File',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'CardConjurer Files', extensions: ['cardconjurer', 'json'] }],
    });
    if (res.canceled || !res.filePaths.length) return { imported: [] };
    const imported = [];
    for (const fp of res.filePaths) {
      imported.push(...store.importCardConjurerFile(fp, batchId || null));
    }
    return { imported };
  });

  ipcMain.handle('dialog:exportBatchBundle', async (_e, batchId) => {
    const batches = store.listBatches();
    const batch = batches.find((b) => b.id === batchId);
    const cards = store.listCards({ batchId });
    if (!cards.length) return { canceled: true, reason: 'No cards in batch' };

    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Export Batch (.cardconjurer)',
      defaultPath: path.join(store.exportsDir, `${safeFileName(batch?.name || 'batch')}.cardconjurer`),
      filters: [{ name: 'CardConjurer File', extensions: ['cardconjurer'] }],
    });
    if (res.canceled || !res.filePath) return { canceled: true };
    return store.exportCardConjurerBundle(cards.map((c) => c.id), res.filePath, true);
  });

  ipcMain.handle('dialog:exportCardBundle', async (_e, cardId) => {
    const card = store.getCard(cardId);
    if (!card) return { canceled: true };
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Export Card (.cardconjurer)',
      defaultPath: path.join(store.exportsDir, `${safeFileName(card.title)}.cardconjurer`),
      filters: [{ name: 'CardConjurer File', extensions: ['cardconjurer'] }],
    });
    if (res.canceled || !res.filePath) return { canceled: true };
    return store.exportCardConjurerBundle([cardId], res.filePath, true);
  });

  // Live Editor Bridge
  ipcMain.handle('editor:setVisible', (_e, visible) => {
    setEditorVisible(visible);
    return true;
  });

  ipcMain.handle('editor:openCard', (_e, cardId) => openCardInEditor(cardId));

  ipcMain.handle('editor:saveCurrent', async (_e, opts = {}) => {
    const snap = await captureEditorSnapshot(420);
    const targetId = opts.cardId || activeCardId;
    let saved;
    if (targetId && store.getCard(targetId)) {
      saved = store.updateCard(targetId, {
        title: snap.title || undefined,
        cardData: snap.cardData,
        thumbDataUrl: snap.thumbDataUrl,
        ...(opts.batchId ? { batchId: opts.batchId } : {}),
        ...(opts.status ? { status: opts.status } : {}),
      });
    } else {
      saved = store.createCard({
        batchId: opts.batchId || null,
        title: snap.title || 'Untitled Card',
        cardData: snap.cardData,
        thumbDataUrl: snap.thumbDataUrl,
        status: opts.status || 'draft',
      });
      activeCardId = saved.id;
    }
    mainWindow?.webContents.send('editor:cardChanged', {
      cardId: saved.id,
      title: saved.title,
      batchId: saved.batchId,
      status: saved.status,
    });
    mainWindow?.webContents.send('library:changed');
    return saved;
  });

  ipcMain.handle('editor:exportPng', async () => {
    const { title, dataUrl } = await captureFullResPng();
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Export High-Res Card PNG',
      defaultPath: path.join(store.exportsDir, `${safeFileName(title)}.png`),
      filters: [{ name: 'PNG Image', extensions: ['png'] }],
    });
    if (res.canceled || !res.filePath) return { canceled: true };
    const b64 = dataUrl.replace(/^data:image\/png;base64,/, '');
    fs.writeFileSync(res.filePath, Buffer.from(b64, 'base64'));

    // Also refresh thumbnail & mark exported if editing a tracked card
    if (activeCardId && store.getCard(activeCardId)) {
      try {
        const snap = await captureEditorSnapshot(420);
        store.updateCard(activeCardId, {
          status: 'exported',
          thumbDataUrl: snap.thumbDataUrl,
        });
        mainWindow?.webContents.send('library:changed');
      } catch {}
    }
    return { exported: true, filePath: res.filePath };
  });

  ipcMain.handle('editor:reload', () => {
    editorView?.webContents.reload();
    return true;
  });

  ipcMain.handle('editor:resetBlank', () => {
    activeCardId = null;
    editorView?.webContents.loadURL(CARDCONJURER_URL);
    mainWindow?.webContents.send('editor:cardChanged', { cardId: null, title: 'New Unsaved Card' });
    return true;
  });

  ipcMain.handle('editor:fitArt', async () => {
    await waitForEditorReady();
    await editorView.webContents.executeJavaScript(`
      (() => {
        if (typeof window.autoFitArt === 'function') {
          const preserve = document.querySelector('#art-preserve-position');
          const wasChecked = preserve ? preserve.checked : false;
          if (preserve) preserve.checked = false;
          window.autoFitArt();
          if (preserve) preserve.checked = wasChecked;
        }
      })()
    `);
    return true;
  });

  // Embedded Sheets / Web Browser Tab
  ipcMain.handle('browser:setVisible', (_e, visible) => {
    setBrowserVisible(visible);
    return true;
  });
  ipcMain.handle('browser:navigate', (_e, rawUrl) => {
    if (!browserView) return false;
    const url = normalizeUrl(rawUrl);
    browserLoaded = true;
    browserView.webContents.loadURL(url);
    return url;
  });
  ipcMain.handle('browser:back', () => {
    if (!browserView) return false;
    const wc = browserView.webContents;
    if (wc.navigationHistory ? wc.navigationHistory.canGoBack() : wc.canGoBack()) {
      wc.navigationHistory ? wc.navigationHistory.goBack() : wc.goBack();
    }
    return true;
  });
  ipcMain.handle('browser:forward', () => {
    if (!browserView) return false;
    const wc = browserView.webContents;
    if (wc.navigationHistory ? wc.navigationHistory.canGoForward() : wc.canGoForward()) {
      wc.navigationHistory ? wc.navigationHistory.goForward() : wc.goForward();
    }
    return true;
  });
  ipcMain.handle('browser:reload', () => {
    browserView?.webContents.reload();
    return true;
  });
  ipcMain.handle('browser:getSettings', () => store.getSettings());
  ipcMain.handle('browser:addBookmark', (_e, payload) => store.addBookmark(payload));
  ipcMain.handle('browser:removeBookmark', (_e, id) => store.removeBookmark(id));
}

app.setAppUserModelId('com.cardforgestudio.app');

app.whenReady().then(async () => {
  const libraryDir = resolveLibraryDir();
  const seedDir = app.isPackaged
    ? path.join(process.resourcesPath, 'seed-library')
    : null;

  store = new LibraryStore(libraryDir, seedDir);

  const started = await startLocalApi({
    store,
    port: DEFAULT_PORT,
    onLibraryChanged: () => {
      mainWindow?.webContents.send('library:changed');
    },
    onOpenCard: async (id) => {
      if (!mainWindow) return false;
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      return openCardInEditor(id);
    },
  });
  apiServer = started.server;
  apiPort = started.port;

  writePointerFile(libraryDir, apiPort);
  registerIpc();
  createWindow();
});

app.on('window-all-closed', () => {
  if (apiServer) {
    try { apiServer.close(); } catch {}
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
