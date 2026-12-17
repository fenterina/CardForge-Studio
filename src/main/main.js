const { app, BrowserWindow, WebContentsView, ipcMain, dialog, shell, Menu, nativeImage, safeStorage, powerMonitor, clipboard, ClipboardItem, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const { AppUpdates } = require('./appUpdates');
const { LibraryStore, safeFileName, getDisplayTitle } = require('./libraryStore');
const { BatchTrashStore, validateTrashDirectory } = require('./batchTrashStore');
const { CloudSyncService } = require('./cloudSync');
const { syncNicknameLayout } = require('./nicknameLayout');
const { fitNewArt } = require('./fitNewArt');
const { loadEditorCard } = require('./loadEditorCard');
const { alignFrameLayout, frameLayouts, tokenLayouts } = require('./frameLayout');
const { titleManaSuffix, installTitleManaRepair } = require('./titleMana');
const { downloadCardImages, renderCardPngBuffers, CardPngWorker, writeCardImage } = require('./cardImageExport');
const { CardPngCache, makeCardPngFingerprint } = require('./cardPngCache');
const { printTypes, printFolder, prepareDownloadDirectory } = require('./printTypes');
const { startLocalApi, DEFAULT_PORT } = require('./localApi');
const { EditorSessionGuard } = require('./editorSessionGuard');
const { isEditorAccessAuthorized, assertEditorAccess } = require('./editorAuthGate');
const { createPermissionController } = require('./permissionPolicy');
const { readClipboardImage } = require('./clipboardImage');

const TOPBAR_HEIGHT = 38;
const BROWSER_TABS_HEIGHT = 34;
const BROWSER_BAR_HEIGHT = 38;
const CARDCONJURER_URL = 'https://cardconjurer.app/';
const DEFAULT_NEW_TAB_URL = 'https://www.google.com/';
const updateRepository = { provider: 'github', owner: 'fenterina', repo: 'CardForge-Studio' };
const MIN_EDITOR_ZOOM = 0.35;
const MAX_EDITOR_ZOOM = 2.0;
const EDITOR_ZOOM_STEP = 0.05;
const EDITOR_HISTORY_SCRIPT = fs.readFileSync(path.join(__dirname, 'editorHistoryInject.js'), 'utf8');

let mainWindow = null;
let editorView = null;
let store = null;
let batchTrash = null;
let cloudSync = null;
let pngCache = null;
let pngWorker = null;
let pngRenderQueue = Promise.resolve();
let prewarmQueue = [];
let prewarmPaused = false;
let prewarmRunning = false;
let apiPort = DEFAULT_PORT;
let apiServer = null;
let apiToken = null;
const approvedArtPaths = new Set();
let showCustomDialogFn = null;
let editorVisible = false;
let browserVisible = false;
let editorReady = false;
const editorSession = new EditorSessionGuard();
let pendingResetSeq = null;
let pendingReloadCardId = null;
let editorZoomFactor = 1.0;
let editorHistoryState = { canUndo: false, canRedo: false, undoCount: 0, redoCount: 0 };

function broadcastEditorHistoryState(nextState = editorHistoryState) {
  editorHistoryState = {
    canUndo: Boolean(nextState.canUndo),
    canRedo: Boolean(nextState.canRedo),
    undoCount: Math.max(0, Number(nextState.undoCount) || 0),
    redoCount: Math.max(0, Number(nextState.redoCount) || 0),
    action: nextState.action || null,
    source: nextState.source || null,
  };
  mainWindow?.webContents.send('editor:historyState', editorHistoryState);
}

// Persistent Edge-style multi-tab browser state
let browserTabs = []; // [{ id, title, url, favicon }]
let activeBrowserTabId = null;
const browserTabViews = new Map(); // tabId -> WebContentsView

function makeTabId() {
  return `btab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function clampEditorZoom(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return 1.0;
  const clamped = Math.min(MAX_EDITOR_ZOOM, Math.max(MIN_EDITOR_ZOOM, num));
  return Math.round(clamped * 20) / 20;
}

function applyEditorZoom(nextFactor, persist = true) {
  editorZoomFactor = clampEditorZoom(nextFactor);
  if (editorView && !editorView.webContents.isDestroyed()) {
    try {
      editorView.webContents.setZoomFactor(editorZoomFactor);
    } catch {}
  }
  const payload = {
    zoomFactor: editorZoomFactor,
    percent: Math.round(editorZoomFactor * 100),
  };
  if (persist && store) {
    try {
      store.saveSettings({ editorZoom: editorZoomFactor });
    } catch {}
  }
  return payload;
}

function resolveLibraryDir() {
  if (process.env.CARDFORGE_LIBRARY_DIR) {
    return path.resolve(process.env.CARDFORGE_LIBRARY_DIR);
  }
  if (app.isPackaged) {
    return path.join(app.getPath('userData'), 'library');
  }
  // Keep dev working data completely separate from seed-library/ so installers never bundle dev/customer work
  return path.join(__dirname, '..', '..', 'dev-library');
}

function resolveSeedDir() {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'seed-library')
    : path.join(__dirname, '..', '..', 'seed-library');
}

function writePointerFile(libraryDir, port, token) {
  try {
    const pointerPath = path.join(os.homedir(), '.cardforge-studio.json');
    fs.writeFileSync(
      pointerPath,
      JSON.stringify(
        {
          app: 'CardForge Studio',
          libraryDir,
          apiUrl: `http://127.0.0.1:${port}`,
          apiToken: token || '',
          updatedAt: new Date().toISOString(),
        },
        null,
        2
      ),
      { encoding: 'utf8', mode: 0o600 }
    );
  } catch {
    // Non-fatal
  }
}

function installAppPermissionPolicies() {
  const defaultPolicy = createPermissionController({ context: 'default' });
  const editorPolicy = createPermissionController({ context: 'editor' });
  const browserPolicy = createPermissionController({
    context: 'browser',
    promptUser: async ({ origin, label }) => {
      if (!showCustomDialogFn || !mainWindow || mainWindow.isDestroyed()) return false;
      const picked = await showCustomDialogFn({
        title: 'Website Permission Request',
        message: `${origin} wants to access ${label}.`,
        detail: 'CardForge blocks camera, microphone, location, notifications, and clipboard reads by default.',
        buttons: [
          { id: 'deny', label: 'Block', tone: 'secondary' },
          { id: 'allow', label: 'Allow for this session', tone: 'primary' },
        ],
      });
      return picked === 'allow';
    },
  });

  defaultPolicy.installOnSession(session.defaultSession);
  editorPolicy.installOnSession(session.fromPartition('persist:cardforge-editor'));
  browserPolicy.installOnSession(session.fromPartition('persist:cardforge-browser'));
}

function getActiveBrowserTab() {
  if (!browserTabs.length) return null;
  return browserTabs.find((t) => t.id === activeBrowserTabId) || browserTabs[0];
}

function getActiveBrowserView() {
  const tab = getActiveBrowserTab();
  return tab ? browserTabViews.get(tab.id) || null : null;
}

let persistTabsTimer = null;

function flushPersistBrowserTabs() {
  clearTimeout(persistTabsTimer);
  persistTabsTimer = null;
  if (!store) return;
  try {
    const cleanTabs = browserTabs.map((t) => ({
      id: t.id,
      title: t.title || 'New Tab',
      url: t.url || DEFAULT_NEW_TAB_URL,
      favicon: t.favicon || '',
    }));
    const activeTab = getActiveBrowserTab();
    store.saveSettings({
      browserTabs: cleanTabs,
      activeBrowserTabId: activeTab ? activeTab.id : null,
      lastBrowserUrl: activeTab ? activeTab.url : DEFAULT_NEW_TAB_URL,
    });
  } catch {}
}

function persistBrowserTabs() {
  if (!store) return;
  clearTimeout(persistTabsTimer);
  persistTabsTimer = setTimeout(flushPersistBrowserTabs, 250);
}

function buildBrowserStatePayload() {
  const activeTab = getActiveBrowserTab();
  const activeView = activeTab ? browserTabViews.get(activeTab.id) : null;
  const wc = activeView && !activeView.webContents.isDestroyed() ? activeView.webContents : null;
  const liveUrl = wc ? wc.getURL() : '';
  return {
    tabs: browserTabs.map((t) => ({
      id: t.id,
      title: t.title || 'New Tab',
      url: t.url || DEFAULT_NEW_TAB_URL,
      favicon: t.favicon || '',
    })),
    activeTabId: activeTab ? activeTab.id : null,
    url: (liveUrl && /^https?:\/\//i.test(liveUrl)) ? liveUrl : (activeTab?.url || DEFAULT_NEW_TAB_URL),
    title: (wc && wc.getTitle()) || activeTab?.title || 'New Tab',
    canGoBack: wc ? (wc.navigationHistory ? wc.navigationHistory.canGoBack() : wc.canGoBack()) : false,
    canGoForward: wc ? (wc.navigationHistory ? wc.navigationHistory.canGoForward() : wc.canGoForward()) : false,
    loading: wc ? wc.isLoading() : false,
  };
}

function broadcastBrowserState() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  mainWindow.webContents.send('browser:state', buildBrowserStatePayload());
}

function layoutViews() {
  if (!mainWindow) return;
  const [width, height] = mainWindow.getContentSize();
  const inset = mainWindow.isMaximized() ? 0 : 1;
  if (editorView) {
    editorView.setBounds({
      x: inset,
      y: TOPBAR_HEIGHT,
      width: Math.max(0, width - inset * 2),
      height: Math.max(0, height - TOPBAR_HEIGHT - inset),
    });
  }
  const browserTopOffset = TOPBAR_HEIGHT + BROWSER_TABS_HEIGHT + BROWSER_BAR_HEIGHT;
  const browserBounds = {
    x: inset,
    y: browserTopOffset,
    width: Math.max(0, width - inset * 2),
    height: Math.max(0, height - browserTopOffset - inset),
  };
  for (const view of browserTabViews.values()) {
    try {
      view.setBounds(browserBounds);
    } catch {}
  }
}

function syncBrowserTabVisibility() {
  for (const [id, view] of browserTabViews.entries()) {
    try {
      view.setVisible(Boolean(browserVisible && id === activeBrowserTabId));
    } catch {}
  }
  if (browserVisible) layoutViews();
}

function ensureBrowserTabView(tab) {
  if (!mainWindow || !tab) return null;
  let view = browserTabViews.get(tab.id);
  if (view && !view.webContents.isDestroyed()) return view;

  view = new WebContentsView({
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      partition: 'persist:cardforge-browser',
    },
  });
  browserTabViews.set(tab.id, view);
  mainWindow.contentView.addChildView(view);
  layoutViews();
  view.setVisible(Boolean(browserVisible && tab.id === activeBrowserTabId));

  const syncTabMeta = () => {
    if (view.webContents.isDestroyed()) return;
    const target = browserTabs.find((t) => t.id === tab.id);
    if (!target) return;
    const url = view.webContents.getURL();
    const title = view.webContents.getTitle();
    if (url && /^https?:\/\//i.test(url)) {
      target.url = url;
    }
    if (title && title.trim()) {
      target.title = title.trim();
    } else if (target.url) {
      target.title = target.url.replace(/^https?:\/\//i, '').split('/')[0] || 'New Tab';
    }
    persistBrowserTabs();
    broadcastBrowserState();
  };

  view.webContents.on('did-navigate', syncTabMeta);
  view.webContents.on('did-navigate-in-page', syncTabMeta);
  view.webContents.on('page-title-updated', (_e, title) => {
    const target = browserTabs.find((t) => t.id === tab.id);
    if (target && title && title.trim()) {
      target.title = title.trim();
      persistBrowserTabs();
      broadcastBrowserState();
    }
  });
  view.webContents.on('page-favicon-updated', (_e, favicons) => {
    const target = browserTabs.find((t) => t.id === tab.id);
    if (target && Array.isArray(favicons) && favicons[0]) {
      target.favicon = favicons[0];
      persistBrowserTabs();
      broadcastBrowserState();
    }
  });
  view.webContents.on('did-start-loading', broadcastBrowserState);
  view.webContents.on('did-stop-loading', syncTabMeta);
  view.webContents.setWindowOpenHandler(({ url }) => {
    if (url && /^https?:\/\//i.test(url)) {
      createBrowserTab(url, true);
    }
    return { action: 'deny' };
  });
  view.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || (!input.control && !input.meta)) return;
    const key = String(input.key || '').toLowerCase();
    if (key === 't') {
      event.preventDefault();
      createBrowserTab(DEFAULT_NEW_TAB_URL, true);
    } else if (key === 'w') {
      event.preventDefault();
      closeBrowserTab(tab.id);
    } else if (key === 'tab' && browserTabs.length > 1) {
      event.preventDefault();
      const curIdx = browserTabs.findIndex((t) => t.id === activeBrowserTabId);
      const step = input.shift ? -1 : 1;
      const nextIdx = (curIdx + step + browserTabs.length) % browserTabs.length;
      selectBrowserTab(browserTabs[nextIdx].id);
    }
  });

  view.webContents.loadURL(tab.url || DEFAULT_NEW_TAB_URL);
  return view;
}

function createBrowserTab(rawUrl = DEFAULT_NEW_TAB_URL, activate = true) {
  const url = normalizeUrl(rawUrl);
  const hostTitle = url.includes('google.com')
    ? 'Google'
    : url.replace(/^https?:\/\//i, '').split('/')[0] || 'New Tab';
  const tab = {
    id: makeTabId(),
    title: hostTitle,
    url,
    favicon: '',
  };
  browserTabs.push(tab);
  if (activate || !activeBrowserTabId) {
    activeBrowserTabId = tab.id;
  }
  if (browserVisible && activeBrowserTabId === tab.id) {
    ensureBrowserTabView(tab);
  }
  syncBrowserTabVisibility();
  persistBrowserTabs();
  broadcastBrowserState();
  return buildBrowserStatePayload();
}

function selectBrowserTab(tabId) {
  const tab = browserTabs.find((t) => t.id === tabId);
  if (!tab) return buildBrowserStatePayload();
  activeBrowserTabId = tab.id;
  if (browserVisible) {
    ensureBrowserTabView(tab);
  }
  syncBrowserTabVisibility();
  persistBrowserTabs();
  broadcastBrowserState();
  return buildBrowserStatePayload();
}

function closeBrowserTab(tabId) {
  const idx = browserTabs.findIndex((t) => t.id === tabId);
  if (idx === -1) return buildBrowserStatePayload();

  const view = browserTabViews.get(tabId);
  if (view) {
    browserTabViews.delete(tabId);
    try {
      mainWindow?.contentView.removeChildView(view);
    } catch {}
    try {
      if (!view.webContents.isDestroyed()) view.webContents.close();
    } catch {}
  }

  browserTabs.splice(idx, 1);

  if (browserTabs.length === 0) {
    return createBrowserTab(DEFAULT_NEW_TAB_URL, true);
  }

  if (activeBrowserTabId === tabId) {
    const nextTab = browserTabs[Math.min(idx, browserTabs.length - 1)];
    activeBrowserTabId = nextTab.id;
    if (browserVisible) {
      ensureBrowserTabView(nextTab);
    }
  }

  syncBrowserTabVisibility();
  persistBrowserTabs();
  broadcastBrowserState();
  return buildBrowserStatePayload();
}

function setEditorVisible(visible) {
  const wantVisible = Boolean(visible);
  if (wantVisible && !isEditorAccessAuthorized(cloudSync?.getAuthState())) {
    editorVisible = false;
    cloudSync?.setEditingCard(null);
    editorView?.setVisible(false);
    return false;
  }
  editorVisible = wantVisible;
  if (editorVisible) {
    browserVisible = false;
    syncBrowserTabVisibility();
    if (editorSession.activeCardId) cloudSync?.setEditingCard(editorSession.activeCardId);
  } else {
    cloudSync?.setEditingCard(null);
  }
  if (!editorView) return editorVisible;
  editorView.setVisible(editorVisible);
  if (editorVisible) layoutViews();
  return editorVisible;
}

function setBrowserVisible(visible) {
  browserVisible = Boolean(visible);
  if (browserVisible) {
    editorVisible = false;
    editorView?.setVisible(false);
    if (!browserTabs.length) {
      createBrowserTab(DEFAULT_NEW_TAB_URL, true);
    } else {
      const activeTab = getActiveBrowserTab();
      if (activeTab) {
        activeBrowserTabId = activeTab.id;
        ensureBrowserTabView(activeTab);
      }
    }
  }
  syncBrowserTabVisibility();
  if (browserVisible) broadcastBrowserState();
}

function normalizeUrl(raw) {
  const s = String(raw || '').trim();
  if (!s) return DEFAULT_NEW_TAB_URL;
  if (/^https?:\/\//i.test(s)) return s;
  if (s.includes('.') && !s.includes(' ')) return `https://${s}`;
  return `https://www.google.com/search?q=${encodeURIComponent(s)}`;
}

async function waitForEditorReady(contents = editorView?.webContents) {
  if (!contents) throw new Error('Editor view is not initialized');
  const start = Date.now();
  while (Date.now() - start < 20000) {
    if (contents.isDestroyed()) throw new Error('Editor window closed.');
    try {
      const ready = await contents.executeJavaScript(
        `Boolean(typeof window.loadCard === 'function' && window.card?.text && window.cardCanvas && window.availableFrames?.length)`
      );
      if (ready) {
        if (contents === editorView?.webContents) editorReady = true;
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
  const toLocalUrl = (src) => {
    if (typeof src !== 'string') return src;
    if (src.startsWith('local-art://')) {
      const fname = src.replace('local-art://', '');
      return `http://127.0.0.1:${apiPort}/art/${encodeURIComponent(fname)}`;
    }
    if (src.startsWith('cloud-art://')) {
      const key = src.replace('cloud-art://', '');
      return `http://127.0.0.1:${apiPort}/cloud-media/${key.split('/').map(encodeURIComponent).join('/')}`;
    }
    return src;
  };
  if (typeof clone.artSource === 'string') {
    clone.artSource = toLocalUrl(clone.artSource);
  }
  if (Array.isArray(clone.frames)) {
    for (const frame of clone.frames) {
      if (frame && typeof frame.src === 'string') {
        frame.src = toLocalUrl(frame.src);
      }
    }
  }
  return clone;
}

async function syncEditorLoadedCardId(cardId, loadState = 'ready') {
  if (!editorView || editorView.webContents.isDestroyed()) return;
  try {
    await editorView.webContents.executeJavaScript(
      `window.__cfLoadedCardId = ${JSON.stringify(cardId || null)}; window.__cfLoadState = ${JSON.stringify(loadState)}; true;`
    );
  } catch {}
}

async function captureEditorSnapshot(maxThumbWidth = 420, includeFullPng = false) {
  await waitForEditorReady();
  return editorView.webContents.executeJavaScript(`
    (async () => {
      if (window.__cfLoadState === 'loading') {
        return {
          abortedLoading: true,
          loadedCardId: window.__cfLoadedCardId ?? null,
          loadState: 'loading',
        };
      }
      async function resolveBlobUrl(url, fallbackImg) {
        if (typeof url !== 'string' || !url.startsWith('blob:')) return url;
        try {
          const resp = await fetch(url);
          if (resp.ok) {
            const blob = await resp.blob();
            const dataUrl = await new Promise((resolve, reject) => {
              const reader = new FileReader();
              reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
              reader.onerror = reject;
              reader.readAsDataURL(blob);
            });
            if (dataUrl) return dataUrl;
          }
        } catch {}
        if (fallbackImg && fallbackImg.complete && fallbackImg.naturalWidth > 0 && fallbackImg.naturalHeight > 0) {
          try {
            const c = document.createElement('canvas');
            c.width = fallbackImg.naturalWidth;
            c.height = fallbackImg.naturalHeight;
            c.getContext('2d').drawImage(fallbackImg, 0, 0);
            return c.toDataURL('image/png');
          } catch {}
        }
        return '/img/blank.png';
      }

      // Text input schedules a delayed redraw. Flush it before saving the model and preview.
      await window.drawText();
      const savedSignature = ${Boolean(includeFullPng)} ? window.__cfHistory?.cardSignature() : null;
      const cleanCard = JSON.parse(JSON.stringify(window.card));
      if (Array.isArray(cleanCard.frames)) {
        cleanCard.frames.forEach((f) => {
          delete f.image;
          if (Array.isArray(f.masks)) f.masks.forEach((m) => delete m.image);
        });
      }

      // Persist ephemeral pasted/dropped blob: URLs so artwork survives app restarts
      if (typeof cleanCard.artSource === 'string' && cleanCard.artSource.startsWith('blob:')) {
        cleanCard.artSource = await resolveBlobUrl(cleanCard.artSource, window.art);
      }
      if (typeof cleanCard.setSymbolSource === 'string' && cleanCard.setSymbolSource.startsWith('blob:')) {
        cleanCard.setSymbolSource = await resolveBlobUrl(cleanCard.setSymbolSource, window.setSymbol);
      }
      if (typeof cleanCard.watermarkSource === 'string' && cleanCard.watermarkSource.startsWith('blob:')) {
        cleanCard.watermarkSource = await resolveBlobUrl(cleanCard.watermarkSource, window.watermark);
      }

      if (window.cardContext) {
        try { window.cardContext.setTransform(1, 0, 0, 1, 0, 0); } catch {}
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

      let fullPngDataUrl = null;
      if (${Boolean(includeFullPng)}) {
        try {
          fullPngDataUrl = srcCanvas.toDataURL('image/png');
        } catch (e) {
          fullPngDataUrl = null;
        }
      }

      return {
        cardData: cleanCard,
        savedSignature,
        thumbDataUrl,
        fullPngDataUrl,
        showCollectorInfo: localStorage.getItem('enableCollectorInfo') !== 'false',
        title: (cleanCard.text && cleanCard.text.title && cleanCard.text.title.text) || '',
        loadedCardId: window.__cfLoadedCardId ?? null,
        loadState: window.__cfLoadState ?? null,
      };
    })()
  `);
}

async function captureEditorImage(format) {
  await waitForEditorReady();
  return editorView.webContents.executeJavaScript(`
    (async () => {
      await window.drawText();
      await window.bottomInfoEdited();
      if (typeof window.drawCard === 'function') {
        try { window.drawCard(); } catch {}
      }
      const title = (window.card && window.card.text && window.card.text.title && window.card.text.title.text) || 'card';
      return {
        title,
        dataUrl: window.cardCanvas.toDataURL(${JSON.stringify('image/' + format)}, 0.95),
      };
    })()
  `);
}

async function openCardInEditor(cardId) {
  const loadSeq = editorSession.beginCardLoad(cardId);
  pendingResetSeq = null;
  pendingReloadCardId = null;
  mainWindow?.webContents.send('editor:status', {
    state: 'loading',
    cardId,
    message: 'Loading card...',
  });

  let editorMutated = false;
  try {
    const isCloud = Boolean(cloudSync?.hasCard(cardId));
    const card = isCloud ? await cloudSync.getCard(cardId) : store.getCard(cardId);
    if (!editorSession.isCurrentLoad(loadSeq)) return false;
    if (!card || !card.cardData) {
      editorSession.failCardLoad(loadSeq, { editorMutated: false });
      mainWindow?.webContents.send('editor:status', { state: 'error', message: 'Could not load card into editor.' });
      return false;
    }

    setEditorVisible(true);
    mainWindow?.webContents.send('editor:status', {
      state: 'loading',
      cardId: card.id,
      message: `Loading "${card.displayTitle}"...`,
    });

    await waitForEditorReady();
    if (!editorSession.isCurrentLoad(loadSeq)) return false;

    const hydrated = hydrateArtSource(card.cardData);
    const payloadJson = JSON.stringify(hydrated);
    const targetCardIdJson = JSON.stringify(card.id);

    if (!editorSession.markEditorMutated(loadSeq)) return false;
    editorMutated = true;

    const loadResult = await editorView.webContents.executeJavaScript(`
      (async () => {
        if (typeof window.__cfInstallCanvasSafety === 'function') {
          window.__cfInstallCanvasSafety();
        }
        const targetCardId = ${targetCardIdJson};
        const loadSeq = (window.__cfLoadSeq = (window.__cfLoadSeq || 0) + 1);
        window.__cfLoadState = 'loading';
        window.__cfLoadedCardId = null;
        if (window.__cfHistory) window.__cfHistory.setPaused(true);

        function waitForImageReady(img, timeoutMs = 4000) {
          if (!img || typeof img !== 'object' || !img.src) return Promise.resolve();
          if (img.complete) {
            return typeof img.decode === 'function' ? img.decode().catch(() => {}) : Promise.resolve();
          }
          return new Promise((resolve) => {
            let done = false;
            const finish = () => {
              if (done) return;
              done = true;
              clearTimeout(timer);
              img.removeEventListener('load', finish);
              img.removeEventListener('error', finish);
              resolve();
            };
            const timer = setTimeout(finish, timeoutMs);
            img.addEventListener('load', finish);
            img.addEventListener('error', finish);
          });
        }

        function redrawAll() {
          try {
            if (window.cardContext) window.cardContext.setTransform(1, 0, 0, 1, 0, 0);
            if (typeof window.drawFrames === 'function') window.drawFrames();
            if (typeof window.drawTextBuffer === 'function') window.drawTextBuffer();
            if (typeof window.bottomInfoEdited === 'function') window.bottomInfoEdited();
            if (typeof window.drawCard === 'function') window.drawCard();
          } catch {}
        }

        try {
          document.querySelectorAll('input[type="file"]').forEach((el) => {
            try { el.value = ''; } catch {}
          });

          const payload = JSON.parse(${JSON.stringify(payloadJson)});

          // Sanitize expired blob: URLs in-memory only (saved card JSON on disk is never modified)
          async function sanitizeBlobSource(url) {
            if (typeof url !== 'string' || !url.startsWith('blob:')) return url;
            try {
              const resp = await fetch(url);
              if (resp.ok) return url;
            } catch {}
            return '/img/blank.png';
          }
          payload.artSource = await sanitizeBlobSource(payload.artSource);
          payload.setSymbolSource = await sanitizeBlobSource(payload.setSymbolSource);
          payload.watermarkSource = await sanitizeBlobSource(payload.watermarkSource);
          if (window.__cfLoadSeq !== loadSeq) return { stale: true };

          if (window.cardContext) {
            try {
              window.cardContext.setTransform(1, 0, 0, 1, 0, 0);
              window.cardContext.globalCompositeOperation = 'source-over';
              window.cardContext.globalAlpha = 1;
              window.cardContext.filter = 'none';
            } catch {}
          }
          if (window.previewContext) {
            try { window.previewContext.setTransform(1, 0, 0, 1, 0, 0); } catch {}
          }

          const key = '__cardforge_active__';
          let deferredArtSource = null;
          try {
            try {
              localStorage.setItem(key, JSON.stringify(payload));
            } catch {
              if (typeof payload.artSource === 'string' && payload.artSource.length > 100000) {
                deferredArtSource = payload.artSource;
                localStorage.setItem(key, JSON.stringify({ ...payload, artSource: '/img/blank.png' }));
              } else {
                throw new Error('Card data exceeded browser localStorage quota');
              }
            }
            await (${loadEditorCard.toString()})(key);
          } finally {
            try { localStorage.removeItem(key); } catch {}
          }
          if (window.__cfLoadSeq !== loadSeq) return { stale: true };

          if (deferredArtSource && window.card) {
            window.card.artSource = deferredArtSource;
            if (window.art && typeof window.art === 'object') {
              window.art.src = deferredArtSource;
            }
          }

          await (${fitNewArt.toString()})();
          if (window.__cfLoadSeq !== loadSeq) return { stale: true };

          // Wait for artwork, symbol, watermark, frame/mask images, and fonts before marking ready
          const frameImgs = Array.isArray(window.card?.frames)
            ? window.card.frames.flatMap((f) => [
                f?.image,
                ...(Array.isArray(f?.masks) ? f.masks.map((m) => m?.image) : []),
              ]).filter(Boolean)
            : [];
          const fontsReady = document.fonts?.ready
            ? Promise.race([document.fonts.ready, new Promise((r) => setTimeout(r, 1500))])
            : Promise.resolve();
          await Promise.all([
            waitForImageReady(window.art, 4000),
            waitForImageReady(window.setSymbol, 2500),
            waitForImageReady(window.watermark, 2500),
            ...frameImgs.map((img) => waitForImageReady(img, 3000)),
            fontsReady,
          ]);
          if (window.__cfLoadSeq !== loadSeq) return { stale: true };

          redrawAll();
          if (window.__cfHistory) {
            window.__cfHistory.setPaused(false);
            window.__cfHistory.resetBaseline();
            window.__cfSavedSignature = window.__cfHistory.cardSignature();
          }
          window.__cfLoadedCardId = targetCardId;
          window.__cfLoadState = 'ready';

          setTimeout(() => {
            if (window.__cfLoadSeq !== loadSeq || window.__cfLoadedCardId !== targetCardId) return;
            redrawAll();
          }, 300);
          return { stale: false, loadedCardId: targetCardId };
        } catch (err) {
          if (window.__cfLoadSeq === loadSeq) {
            window.__cfLoadedCardId = null;
            window.__cfLoadState = 'error';
            if (window.__cfHistory) window.__cfHistory.setPaused(false);
          }
          throw err;
        }
      })()
    `);

    if (loadResult?.stale || !editorSession.finishCardLoad(loadSeq, {
      cardId: card.id,
      revision: isCloud ? (card.revision || 1) : null,
    })) {
      return false;
    }

    cloudSync?.setEditingCard(isCloud ? card.id : null);
    mainWindow?.webContents.send('editor:cardChanged', {
      cardId: card.id,
      kind: isCloud ? 'cloud' : 'local',
      role: isCloud ? (cloudSync.spaces.get(card.spaceId)?.role || 'viewer') : 'owner',
      printType: card.printType,
      title: card.displayTitle,
      batchId: card.batchId,
      status: card.status,
    });
    broadcastEditorHistoryState({ canUndo: false, canRedo: false, undoCount: 0, redoCount: 0 });
    mainWindow?.webContents.send('editor:status', {
      state: 'ready',
      cardId: card.id,
      message: `Editing "${card.displayTitle}"`,
    });

    // Auto-generate thumbnail if missing after frame images settle
    if (!card.hasThumb && (!isCloud || cloudSync.canEditSpace(card.spaceId))) {
      setTimeout(async () => {
        if (!editorSession.canCaptureAutoThumb(card.id, loadSeq)) return;
        try {
          const snap = await captureEditorSnapshot(420);
          if (!editorSession.canCaptureAutoThumb(card.id, loadSeq)) return;
          if (snap?.abortedLoading || snap?.loadedCardId !== card.id) return;
          if (snap.thumbDataUrl) {
            if (isCloud) {
              const updated = await cloudSync.updateCard(card.id, { thumbDataUrl: snap.thumbDataUrl }, { force: true });
              if (updated?.revision && editorSession.canCaptureAutoThumb(card.id, loadSeq)) {
                editorSession.bindSavedCard(card.id, updated.revision);
              }
            } else {
              store.updateCard(card.id, { thumbDataUrl: snap.thumbDataUrl });
              mainWindow?.webContents.send('library:changed');
            }
          }
        } catch {
          // Ignore background thumbnail errors
        }
      }, 2200);
    }
    return true;
  } catch (err) {
    if (editorSession.failCardLoad(loadSeq, { editorMutated })) {
      if (editorMutated) {
        cloudSync?.setEditingCard(null);
        mainWindow?.webContents.send('editor:cardChanged', { cardId: null, title: 'New Unsaved Card' });
      }
      mainWindow?.webContents.send('editor:status', { state: 'error', message: err.message });
    }
    return false;
  }
}

function createWindow() {
  const iconPngPath = path.join(__dirname, '..', '..', 'assets', 'icon.png');
  const iconIcoPath = path.join(__dirname, '..', '..', 'assets', 'icon.ico');
  let appIcon;
  try {
    if (fs.existsSync(iconPngPath)) {
      appIcon = nativeImage.createFromBuffer(fs.readFileSync(iconPngPath));
    } else if (fs.existsSync(iconIcoPath)) {
      appIcon = nativeImage.createFromPath(iconIcoPath);
    }
  } catch {}

  mainWindow = new BrowserWindow({
    width: 1460,
    height: 940,
    minWidth: 1080,
    minHeight: 700,
    title: 'CardForge Studio',
    backgroundColor: '#141416',
    titleBarStyle: 'hidden',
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
      preload: path.join(__dirname, 'editorPreload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      partition: 'persist:cardforge-editor',
    },
  });

  mainWindow.contentView.addChildView(editorView);
  editorView.setVisible(false);
  layoutViews();

  editorView.webContents.loadURL(CARDCONJURER_URL);
  editorView.webContents.on('did-finish-load', () => {
    editorReady = true;
    applyEditorZoom(editorZoomFactor, false);
    editorView.webContents.insertCSS(`
      html, body { scrollbar-color: #38383f #141416; }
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

          // Scroll wheel zooms artwork smoothly ONLY while hovering over the art box (Ctrl+Wheel zooms the editor page)
          canvas.addEventListener('wheel', (e) => {
            if (e.ctrlKey || e.metaKey || !isOverArt(e)) return;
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
              if (window.__cfHistory) window.__cfHistory.captureNow();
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

          // On first use CardConjurer stores its default but leaves the checkbox unchecked.
          const toggle = document.getElementById('enableCollectorInfo');
          const visible = localStorage.getItem('enableCollectorInfo') !== 'false';
          if (toggle && toggle.checked !== visible) {
            toggle.checked = visible;
            if (window.card?.bottomInfo) window.bottomInfoEdited();
          }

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

        // Reset file inputs on click so re-selecting the exact same file always triggers upload
        function patchFileInputs() {
          if (window.__cfFileInputFixInstalled) return;
          window.__cfFileInputFixInstalled = true;
          document.addEventListener('click', (e) => {
            const input = e.target && e.target.closest ? e.target.closest('input[type="file"]') : null;
            if (input) {
              try { input.value = ''; } catch {}
            }
          }, true);
        }

        // Guard Canvas 2D drawImage & CardConjurer's drawCard() against broken-image InvalidStateError
        // that otherwise skips cardContext.restore() and leaks cumulative ctx.translate() offsets across edits.
        function patchCanvasSafety() {
          if (typeof CanvasRenderingContext2D !== 'undefined' && !CanvasRenderingContext2D.prototype.__cfSafeDrawImage) {
            const origDrawImage = CanvasRenderingContext2D.prototype.drawImage;
            CanvasRenderingContext2D.prototype.drawImage = function () {
              try {
                return origDrawImage.apply(this, arguments);
              } catch (err) {
                if (err && err.name === 'InvalidStateError') {
                  return;
                }
                throw err;
              }
            };
            CanvasRenderingContext2D.prototype.__cfSafeDrawImage = true;
          }

          if (typeof window.drawCard === 'function' && !window.drawCard.__cfSafeWrapped) {
            const origDrawCard = window.drawCard;
            const safeDrawCard = function (...args) {
              const ctx = window.cardContext;
              const pctx = window.previewContext;
              if (ctx) {
                ctx.setTransform(1, 0, 0, 1, 0, 0);
                ctx.globalCompositeOperation = 'source-over';
                ctx.globalAlpha = 1;
                ctx.filter = 'none';
              }
              if (pctx && !(window.card && window.card.landscape)) {
                pctx.setTransform(1, 0, 0, 1, 0, 0);
              }
              try {
                return origDrawCard.apply(this, args);
              } finally {
                if (ctx) {
                  ctx.setTransform(1, 0, 0, 1, 0, 0);
                  ctx.globalCompositeOperation = 'source-over';
                  ctx.globalAlpha = 1;
                  ctx.filter = 'none';
                }
              }
            };
            safeDrawCard.__cfSafeWrapped = true;
            window.drawCard = safeDrawCard;
          }
        }
        window.__cfInstallCanvasSafety = patchCanvasSafety;

        function patchNicknameLayout() {
          const drawText = window.drawText;
          if (typeof drawText !== 'function' || drawText.__cfNicknameLayout) return;
          const syncLayout = ${syncNicknameLayout.toString()};
          const frameLayouts = ${JSON.stringify(frameLayouts)};
          const tokenLayouts = ${JSON.stringify(tokenLayouts)};
          const alignLayout = ${alignFrameLayout.toString()};
          const drawFrames = window.drawFrames;
          if (typeof drawFrames === 'function' && !drawFrames.cfFrameLayout) {
            window.drawFrames = function (...args) {
              if (alignLayout(window.card)) window.drawTextBuffer();
              return drawFrames.apply(this, args);
            };
            window.drawFrames.cfFrameLayout = true;
          }
          const originalFit = window.autoFitArt;
          if (typeof originalFit === 'function' && !originalFit.cfFrameLayout) {
            window.autoFitArt = function (...args) {
              if (alignLayout(window.card)) window.drawTextBuffer();
              return originalFit.apply(this, args);
            };
            window.autoFitArt.cfFrameLayout = true;
          }
          const autoFit = document.getElementById('art-update-autofit');
          if (autoFit) autoFit.checked = localStorage.getItem('autoFit') !== 'false';
          window.drawText = function (...args) {
            document.getElementById('text-editor')?.cfRefreshManaRepair?.();
            alignLayout(window.card);
            syncLayout(window.card?.text);
            return drawText.apply(this, args);
          };
          window.drawText.__cfNicknameLayout = true;
        }

        const applyAllPatches = () => {
          (${installTitleManaRepair.toString()})(${titleManaSuffix.toString()});
          attachCanvasGestures();
          clearLegacy();
          patchCollectorDefaults();
          patchCanvasSafety();
          patchNicknameLayout();
          const canvas = document.querySelector('#previewCanvas');
          return Boolean(
            canvas?.__cfBound &&
            window.__cfCollectorPatched &&
            window.drawCard?.__cfSafeWrapped &&
            window.drawText?.__cfNicknameLayout
          );
        };

        patchFileInputs();
        const done = applyAllPatches();
        setTimeout(() => { clearLegacy(); patchCollectorDefaults(); patchCanvasSafety(); }, 600);
        setTimeout(() => { clearLegacy(); patchCollectorDefaults(); patchCanvasSafety(); }, 1800);
        if (!done) {
          const obs = new MutationObserver(() => {
            if (applyAllPatches()) obs.disconnect();
          });
          obs.observe(document.documentElement, { childList: true, subtree: true });
        }
      })();
    `).catch(() => {});

    broadcastEditorHistoryState({ canUndo: false, canRedo: false, undoCount: 0, redoCount: 0 });
    editorView.webContents.executeJavaScript(EDITOR_HISTORY_SCRIPT).catch(() => {});

    if (editorSession.isLoadingCard()) {
      // A specific card load is awaiting waitForEditorReady(); let openCardInEditor emit ready.
    } else if (editorSession.isResetting()) {
      const resetSeq = pendingResetSeq;
      const reloadId = resetSeq === editorSession.loadSeq ? pendingReloadCardId : null;
      pendingResetSeq = null;
      pendingReloadCardId = null;
      if (reloadId) {
        openCardInEditor(reloadId).catch(() => {});
      } else {
        editorSession.finishReset(resetSeq);
        mainWindow?.webContents.send('editor:status', { state: 'ready', message: 'CardConjurer engine ready' });
      }
    } else {
      mainWindow?.webContents.send('editor:status', { state: 'ready', message: 'CardConjurer engine ready' });
    }
  });

  editorView.webContents.on('did-fail-load', (_e, code, desc) => {
    if (editorSession.isResetting()) {
      pendingResetSeq = null;
      pendingReloadCardId = null;
      editorSession.failReset();
      cloudSync?.setEditingCard(null);
      mainWindow?.webContents.send('editor:cardChanged', { cardId: null, title: 'New Unsaved Card' });
    }
    mainWindow?.webContents.send('editor:status', {
      state: 'error',
      message: `Editor failed to load (${code}: ${desc})`,
    });
  });

  mainWindow.on('resize', layoutViews);
  mainWindow.on('focus', () => {
    mainWindow?.webContents.send('window:focusChanged', true);
    if (cloudSync) {
      const minIntervalMs = (cloudSync.connected && !cloudSync.offline) ? 300000 : 15000;
      cloudSync.syncSilently({ minIntervalMs }).catch(() => {});
    }
  });
  mainWindow.on('blur', () => mainWindow?.webContents.send('window:focusChanged', false));
  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('window:maximizedChanged', true);
    layoutViews();
    setTimeout(layoutViews, 60);
  });
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('window:maximizedChanged', false);
    layoutViews();
    setTimeout(layoutViews, 60);
  });

  mainWindow.webContents.on('did-finish-load', () => {
    if (!cloudSync) return;
    const auth = cloudSync.getAuthState();
    mainWindow?.webContents.send('cloud:authChanged', auth);
    if (auth.signedIn || auth.spaceCount > 0) {
      mainWindow?.webContents.send('library:changed');
    }
    if (!auth.signedIn) {
      cloudSync.syncSilently({ minIntervalMs: 5000 }).catch(() => {});
    }
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  mainWindow.on('closed', () => {
    flushPersistBrowserTabs();
    browserTabViews.clear();
    mainWindow = null;
    editorView = null;
  });
}

function registerIpc(updates) {
  ipcMain.handle('app:info', () => {
    const settings = store.getSettings();
    return {
      name: 'CardForge Studio',
      version: app.getVersion(),
      libraryDir: store.rootDir,
      printTypes,
      downloadDirectory: settings.downloadDirectory || '',
      trashDirectory: batchTrash ? batchTrash.getTrashDir() : '',
      defaultTrashDirectory: batchTrash ? batchTrash.defaultDir : '',
      trashDirectoryIsCustom: Boolean(settings.trashDirectory),
      trashRetentionDays: batchTrash ? batchTrash.retentionDays : 7,
      libraryFilters: settings.libraryFilters,
      apiUrl: `http://127.0.0.1:${apiPort}`,
      activeCardId: editorSession.activeCardId,
      editorReady,
      editorLoading: editorSession.isLoading(),
    };
  });

  ipcMain.handle('app:openExternal', (_e, url) => shell.openExternal(url));
  ipcMain.handle('app:openLibraryFolder', () => shell.openPath(store.rootDir));

  // Custom Antigravity Action / Confirm Dialog bridge (replaces native dialog.showMessageBox)
  let dialogSeq = 0;
  const pendingDialogs = new Map();

  function showCustomDialog(spec) {
    if (!mainWindow || mainWindow.isDestroyed()) {
      return Promise.resolve(null);
    }
    const requestId = `dlg_${++dialogSeq}_${Date.now()}`;
    return new Promise((resolve) => {
      pendingDialogs.set(requestId, resolve);
      mainWindow.webContents.send('ui:showDialog', { requestId, ...spec });
    });
  }
  showCustomDialogFn = showCustomDialog;

  ipcMain.handle('ui:dialogResponse', (_e, { requestId, value }) => {
    const resolve = pendingDialogs.get(requestId);
    if (resolve) {
      pendingDialogs.delete(requestId);
      resolve(value ?? null);
    }
    return true;
  });

  mainWindow?.on('closed', () => {
    for (const resolve of pendingDialogs.values()) resolve(null);
    pendingDialogs.clear();
  });

  const workspaceUrl = pathToFileURL(path.join(__dirname, '..', 'renderer', 'index.html')).href;
  ipcMain.handle('updates:action', async (event, action) => {
    if (event.sender !== mainWindow?.webContents || event.senderFrame !== event.sender.mainFrame ||
        event.senderFrame.url !== workspaceUrl) throw new Error('Updates are available from the workspace.');
    if (action === 'check') await updates.check();
    if (action === 'online') await updates.checkAutomatically();
    if (action === 'download') await updates.download();
    if (action === 'release' && updates.state.portable && updates.state.phase === 'available') {
      await shell.openExternal(`https://github.com/${updateRepository.owner}/${updateRepository.repo}/releases/tag/v${encodeURIComponent(updates.state.version)}`);
    }
    if (action === 'install') {
      if (downloading) throw new Error('Wait for the card download to finish before restarting.');
      await updates.install(async () => {
        const picked = await showCustomDialog({
          title: `Restart and install CardForge Studio ${updates.state.version}?`,
          message: 'Save any card you’re editing before restarting. Your library and settings stay in place.',
          buttons: [
            { id: 'cancel', label: 'Later', tone: 'secondary' },
            { id: 'install', label: 'Restart and update', tone: 'primary' },
          ],
        });
        return picked === 'install' && !downloading;
      });
    }
    return updates.state;
  });

  // Custom Window Controls
  ipcMain.handle('window:minimize', () => {
    mainWindow?.minimize();
    return true;
  });
  ipcMain.handle('window:toggleMaximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
    } else {
      mainWindow.maximize();
    }
    return mainWindow.isMaximized();
  });
  ipcMain.handle('window:close', () => {
    mainWindow?.close();
    return true;
  });
  ipcMain.handle('window:isMaximized', () => Boolean(mainWindow?.isMaximized()));

  // Spaces & Cloud Sync
  ipcMain.handle('spaces:list', () => [
    ...store.listSpaces(),
    ...(cloudSync ? cloudSync.listSpaces() : []),
  ]);
  ipcMain.handle('spaces:create', async (_e, payload) => {
    if (payload?.kind === 'cloud') {
      return cloudSync.createSharedSpace(payload);
    }
    return store.createSpace(payload || {});
  });
  ipcMain.handle('spaces:update', async (_e, id, patch) => {
    if (cloudSync?.hasSpace(id)) return cloudSync.updateSharedSpace(id, patch);
    return store.updateSpace(id, patch);
  });
  ipcMain.handle('spaces:delete', async (_e, id) => {
    if (cloudSync?.hasSpace(id)) return cloudSync.deleteSharedSpace(id);
    return store.deleteSpace(id);
  });
  ipcMain.handle('spaces:leave', async (_e, id) => cloudSync.leaveSharedSpace(id));
  ipcMain.handle('spaces:joinByCode', async (_e, code) => cloudSync.joinSpaceByCode(code));
  ipcMain.handle('spaces:regenerateInviteCode', async (_e, id) => cloudSync.regenerateInviteCode(id));
  ipcMain.handle('spaces:getMembers', async (_e, id) => cloudSync.getSpaceMembers(id));
  ipcMain.handle('spaces:updateMemberRole', async (_e, spaceId, userId, role) => cloudSync.updateMemberRole(spaceId, userId, role));
  ipcMain.handle('spaces:removeMember', async (_e, spaceId, userId) => cloudSync.removeSpaceMember(spaceId, userId));

  ipcMain.handle('batches:moveToSpace', async (_e, batchId, targetSpaceId) => {
    const srcIsCloud = Boolean(cloudSync?.hasBatch(batchId));
    const dstIsCloud = Boolean(cloudSync?.hasSpace(targetSpaceId));

    // Local Space -> Local Space
    if (!srcIsCloud && !dstIsCloud) {
      return store.moveBatchToSpace(batchId, targetSpaceId);
    }

    // Cloud Space -> Cloud Space
    if (srcIsCloud && dstIsCloud) {
      const srcBatch = cloudSync.batches.get(batchId);
      const dstSpace = cloudSync.spaces.get(targetSpaceId);
      return cloudSync.moveBatchToSpace(batchId, targetSpaceId, (current, total, stage) => {
        mainWindow?.webContents.send('batches:syncProgress', {
          label: `Moving "${srcBatch?.name || 'Batch'}"`,
          destination: dstSpace?.name || 'Shared Space',
          current,
          total,
          stage,
        });
      });
    }

    // Local Batch -> Shared Space (upload & publish live, then remove ONLY unchanged uploaded cards)
    if (!srcIsCloud && dstIsCloud) {
      const localBatch = store.listBatches().find((b) => b.id === batchId);
      if (!localBatch) throw new Error('Batch not found.');
      const dstSpace = cloudSync.spaces.get(targetSpaceId);
      const localCards = store.listCards({ batchId }).map((meta) => store.getCard(meta.id)).filter(Boolean);
      const uploadedSnapshots = localCards.map((c) => ({ id: c.id, updatedAt: c.updatedAt }));
      const published = await cloudSync.publishLocalBatchToSpace({
        localBatch,
        localCards,
        targetSpaceId,
        onProgress: (current, total, stage) => {
          mainWindow?.webContents.send('batches:syncProgress', {
            label: `Sharing "${localBatch.name}"`,
            destination: dstSpace?.name || 'Shared Space',
            current,
            total,
            stage,
          });
        },
      });
      // Remove only the exact cards that were uploaded and haven't changed since; keep any newly added/edited cards
      const cleanup = store.removeUploadedCards(uploadedSnapshots, { deleteEmptyBatchId: batchId });
      if (cleanup.removedCardIds.length) {
        pngCache?.remove(cleanup.removedCardIds);
      }
      return {
        moved: true,
        kind: 'shared',
        ...published,
        keptLocalCount: cleanup.keptCardIds.length,
        batchDeleted: cleanup.batchDeleted,
      };
    }

    // Shared Batch -> Local Space (creates a safe local copy so teammates keep the shared batch intact)
    const srcBatch = cloudSync.batches.get(batchId);
    const localSpaces = store.listSpaces();
    const targetLocal = localSpaces.find((s) => s.id === targetSpaceId);
    if (!targetLocal) throw new Error('Destination local space not found.');
    const payload = await cloudSync.downloadBatchForLocalCopy(batchId, (current, total, stage) => {
      mainWindow?.webContents.send('batches:syncProgress', {
        label: `Copying "${srcBatch?.name || 'Batch'}"`,
        destination: targetLocal.name,
        current,
        total,
        stage,
      });
    });
    const imported = store.importBatchCopy({
      spaceId: targetSpaceId,
      name: payload.name,
      description: payload.description,
      cards: payload.cards,
    });
    return {
      moved: true,
      copiedToLocal: true,
      batchId: imported.batch.id,
      count: imported.count,
      spaceName: targetLocal.name,
    };
  });

  ipcMain.handle('cloud:getAuthState', () => cloudSync.getAuthState());
  ipcMain.handle('cloud:signIn', (_e, creds) => cloudSync.signIn(creds));
  ipcMain.handle('cloud:signUp', (_e, creds) => cloudSync.signUp(creds));
  ipcMain.handle('cloud:verifySignupCode', (_e, payload) => cloudSync.verifySignupCode(payload));
  ipcMain.handle('cloud:resendSignupCode', (_e, payload) => cloudSync.resendSignupCode(payload));
  ipcMain.handle('cloud:signOut', async () => {
    const res = await cloudSync.signOut();
    if (editorVisible) setEditorVisible(false);
    return res;
  });
  ipcMain.handle('cloud:updateDisplayName', (_e, name) => cloudSync.updateDisplayName(name));
  ipcMain.handle('cloud:setR2WorkerUrl', (_e, url) => cloudSync.setR2WorkerUrl(url));
  ipcMain.handle('cloud:syncNow', async () => {
    try {
      if (!cloudSync.user) {
        await cloudSync.init();
        if (!cloudSync.user) {
          throw new Error('Must be connected to the internet to sync Shared Spaces.');
        }
      } else {
        await cloudSync.refreshAll();
        cloudSync.syncSubscriptions();
        cloudSync.startAutoSync();
      }
      const auth = cloudSync.getAuthState();
      mainWindow?.webContents.send('cloud:authChanged', auth);
      mainWindow?.webContents.send('library:changed');
      return auth;
    } catch (err) {
      cloudSync.offline = true;
      cloudSync.connected = false;
      mainWindow?.webContents.send('cloud:authChanged', cloudSync.getAuthState());
      mainWindow?.webContents.send('library:changed');
      throw err;
    }
  });
  ipcMain.handle('cloud:setOnline', (_e, isOnline) => cloudSync.setNetworkOnline(Boolean(isOnline)));
  ipcMain.handle('cloud:getPresence', () => cloudSync.getPresenceSnapshot());

  // Batches (Local + Shared)
  ipcMain.handle('batches:list', () => {
    const localBatches = store.listBatches();
    const rawCloud = cloudSync ? cloudSync.listBatches() : [];
    const cloudOrder = store.getCloudBatchOrder();
    const bySpace = new Map();
    for (const b of rawCloud) {
      if (!bySpace.has(b.spaceId)) bySpace.set(b.spaceId, []);
      bySpace.get(b.spaceId).push(b);
    }
    const orderedCloud = [];
    for (const [spaceId, list] of bySpace.entries()) {
      const order = Array.isArray(cloudOrder[spaceId]) ? cloudOrder[spaceId] : null;
      if (order && order.length) {
        const rank = new Map(order.map((id, idx) => [id, idx]));
        list.sort((a, b) => {
          const ra = rank.has(a.id) ? rank.get(a.id) : Number.MAX_SAFE_INTEGER;
          const rb = rank.has(b.id) ? rank.get(b.id) : Number.MAX_SAFE_INTEGER;
          return ra - rb;
        });
      }
      orderedCloud.push(...list);
    }
    return [...localBatches, ...orderedCloud];
  });
  ipcMain.handle('batches:reorder', (_e, { spaceId, orderedIds } = {}) => store.reorderBatches(spaceId, orderedIds));
  ipcMain.handle('batches:create', async (_e, payload) => {
    if (payload?.spaceId && cloudSync?.hasSpace(payload.spaceId)) {
      return cloudSync.createBatch(payload);
    }
    return store.createBatch(payload || {});
  });
  ipcMain.handle('batches:update', async (_e, id, patch) => {
    if (cloudSync?.hasBatch(id)) return cloudSync.updateBatch(id, patch);
    return store.updateBatch(id, patch);
  });
  ipcMain.handle('batches:delete', async (_e, id) => {
    const isCloud = Boolean(cloudSync?.hasBatch(id));
    let archived = null;

    if (isCloud) {
      const batch = cloudSync.batches.get(id);
      if (!batch) throw new Error('Batch not found.');
      if (!cloudSync.canEditSpace(batch.spaceId)) {
        throw new Error('You have view-only access in this space.');
      }
      const space = cloudSync.spaces.get(batch.spaceId);
      const downloaded = await cloudSync.downloadBatchForLocalCopy(id, (current, total, stage) => {
        mainWindow?.webContents.send('batches:syncProgress', {
          label: `Archiving "${batch.name}" to Batch Trash`,
          destination: 'Local Batch Trash (7-day recovery)',
          current,
          total,
          stage: stage || 'Downloading cards…',
        });
      });
      archived = batchTrash.archiveBatch({
        batch,
        cards: downloaded.cards,
        sourceKind: 'cloud',
        sourceSpaceId: batch.spaceId,
        sourceSpaceName: space?.name || 'Shared Space',
      });
    } else {
      const localBatch = store.listBatches().find((b) => b.id === id);
      if (!localBatch) throw new Error(`Batch not found: ${id}`);
      const localSpace = store.listSpaces().find((s) => s.id === localBatch.spaceId);
      const localCards = store.listCards({ batchId: id }).map((meta) => {
        const full = store.getCard(meta.id);
        if (!full) return null;
        const artPath = full.artFile ? store.artFilePath(full.artFile) : null;
        const thumbPath = (full.thumbFile && store.safeThumbPath(full.thumbFile)) || (full.hasThumb ? store.thumbFilePath(full.id) : null);
        return {
          ...full,
          artPath: artPath && fs.existsSync(artPath) ? artPath : null,
          thumbPath: thumbPath && fs.existsSync(thumbPath) ? thumbPath : null,
        };
      }).filter(Boolean);
      archived = batchTrash.archiveBatch({
        batch: localBatch,
        cards: localCards,
        sourceKind: 'local',
        sourceSpaceId: localBatch.spaceId,
        sourceSpaceName: localSpace?.name || 'Personal',
      });
    }

    const res = isCloud
      ? await cloudSync.deleteBatch(id)
      : store.deleteBatch(id, { removeCards: true });
    if (Array.isArray(res?.removedCardIds) && res.removedCardIds.length) {
      pngCache?.remove(res.removedCardIds);
    }
    if (editorSession.clearActiveCardIfIncluded(res?.removedCardIds)) {
      cloudSync?.setEditingCard(null);
      syncEditorLoadedCardId(null, 'ready');
      mainWindow?.webContents.send('editor:cardChanged', { cardId: null });
    }
    return { ...res, archived };
  });

  // Batch Trash (Local 7-Day Recovery Archive)
  function buildLocalThumbDataUrl(thumbPath) {
    if (!thumbPath || !fs.existsSync(thumbPath)) return null;
    try {
      const ext = path.extname(thumbPath).toLowerCase();
      if (ext === '.png') {
        return `data:image/png;base64,${fs.readFileSync(thumbPath).toString('base64')}`;
      }
      const img = nativeImage.createFromPath(thumbPath);
      if (img && !img.isEmpty()) return img.toDataURL();
    } catch {}
    return null;
  }

  ipcMain.handle('trash:list', () => ({
    batches: batchTrash ? batchTrash.listBatches() : [],
    trashDirectory: batchTrash ? batchTrash.getTrashDir() : '',
    defaultTrashDirectory: batchTrash ? batchTrash.defaultDir : '',
    trashDirectoryIsCustom: Boolean(store.getSettings().trashDirectory),
    retentionDays: batchTrash ? batchTrash.retentionDays : 7,
  }));

  ipcMain.handle('trash:getBatch', (_e, trashId) => {
    if (!batchTrash) return null;
    return batchTrash.getBatch(trashId);
  });

  ipcMain.handle('trash:openFolder', () => {
    if (!batchTrash) return '';
    return shell.openPath(batchTrash.ensureTrashDir());
  });

  ipcMain.handle('trash:deletePermanently', (_e, trashId) => {
    if (!batchTrash) return { deleted: false };
    return batchTrash.deletePermanently(trashId);
  });

  ipcMain.handle('trash:empty', () => {
    if (!batchTrash) return { deletedCount: 0 };
    return batchTrash.emptyTrash();
  });

  ipcMain.handle('trash:restore', async (_e, trashId, targetSpaceId = null) => {
    if (!batchTrash) throw new Error('Batch Trash is unavailable.');
    const loaded = batchTrash.loadBatchForRestore(trashId);
    const localSpaces = store.listSpaces();
    const defaultLocalSpace = localSpaces[0];

    let destSpaceId = targetSpaceId || loaded.sourceSpaceId;
    let destIsCloud = Boolean(destSpaceId && cloudSync?.hasSpace(destSpaceId));

    // If original cloud space is unavailable/read-only/offline and no explicit target was chosen, fall back to local space
    if (destIsCloud) {
      const canUseCloud =
        Boolean(cloudSync.user) &&
        !cloudSync.offline &&
        cloudSync.canEditSpace(destSpaceId);
      if (!canUseCloud) {
        if (targetSpaceId) {
          throw new Error('That Shared Space is offline or read-only right now. Restore to a local space instead.');
        }
        destIsCloud = false;
        destSpaceId = defaultLocalSpace?.id || null;
      }
    } else if (!localSpaces.some((s) => s.id === destSpaceId)) {
      destSpaceId = defaultLocalSpace?.id || null;
    }

    if (destIsCloud) {
      const dstSpace = cloudSync.spaces.get(destSpaceId);
      const published = await cloudSync.publishLocalBatchToSpace({
        localBatch: {
          name: loaded.name,
          description: loaded.description,
          createdAt: loaded.createdAt,
        },
        localCards: loaded.cards,
        targetSpaceId: destSpaceId,
        onProgress: (current, total, stage) => {
          mainWindow?.webContents.send('batches:syncProgress', {
            label: `Restoring "${loaded.name}"`,
            destination: dstSpace?.name || 'Shared Space',
            current,
            total,
            stage,
          });
        },
      });
      batchTrash.deletePermanently(trashId);
      return {
        restored: true,
        kind: 'cloud',
        batchId: published.batchId,
        spaceId: destSpaceId,
        spaceName: dstSpace?.name || 'Shared Space',
        name: loaded.name,
        count: published.count,
      };
    }

    const dstLocal = localSpaces.find((s) => s.id === destSpaceId) || defaultLocalSpace;
    const localItems = loaded.cards.map((c) => ({
      ...c,
      thumbDataUrl: buildLocalThumbDataUrl(c.thumbPath),
    }));
    const imported = store.importBatchCopy({
      spaceId: dstLocal?.id || null,
      name: loaded.name,
      description: loaded.description,
      cards: localItems,
    });
    batchTrash.deletePermanently(trashId);
    mainWindow?.webContents.send('library:changed');
    return {
      restored: true,
      kind: 'local',
      batchId: imported.batch.id,
      spaceId: dstLocal?.id || null,
      spaceName: dstLocal?.name || 'Personal',
      name: loaded.name,
      count: imported.count,
    };
  });

  // Cards (Local + Shared)
  ipcMain.handle('cards:list', (_e, filters = {}) => {
    const { spaceId, batchId } = filters || {};
    if (batchId && batchId !== 'all') {
      if (cloudSync?.hasBatch(batchId)) return cloudSync.listCards(filters);
      return store.listCards(filters);
    }
    if (spaceId) {
      if (cloudSync?.hasSpace(spaceId)) return cloudSync.listCards(filters);
      return store.listCards(filters);
    }
    // "All Works" shows all local cards (Personal/local spaces stay local)
    return store.listCards(filters);
  });
  ipcMain.handle('cards:reorder', async (_e, { batchId, orderedIds, sort } = {}) => {
    if (!batchId || batchId === 'all') return { reordered: false };
    const library = cloudSync?.hasBatch(batchId) ? cloudSync : store;
    if (!sort) return library.reorderCards(batchId, orderedIds);
    const batchOrder = library.listCards({ batchId, sort }).map((card) => card.id);
    const batchIds = new Set(batchOrder);
    const visible = new Set(orderedIds.filter((id) => batchIds.has(id)));
    const reordered = visible.values();
    // Fill only the visible slots so hidden cards keep their positions.
    const nextOrder = batchOrder.map((id) => visible.has(id) ? reordered.next().value : id);
    return library.reorderCards(batchId, nextOrder);
  });
  function assertApprovedIpcArtPath(payload) {
    if (!payload || typeof payload !== 'object') return payload;
    if (payload.artPath !== undefined && payload.artPath !== null && payload.artPath !== '') {
      const resolved = path.resolve(String(payload.artPath));
      if (!approvedArtPaths.has(resolved)) {
        throw new Error('Artwork file must be chosen through the desktop file picker.');
      }
      return { ...payload, artPath: resolved };
    }
    return payload;
  }

  ipcMain.handle('cards:create', async (_e, spec) => {
    const safeSpec = assertApprovedIpcArtPath(spec);
    if ((safeSpec?.batchId && cloudSync?.hasBatch(safeSpec.batchId)) || (safeSpec?.spaceId && cloudSync?.hasSpace(safeSpec.spaceId))) {
      return cloudSync.createCard(safeSpec);
    }
    return store.createCard(safeSpec);
  });
  ipcMain.handle('cards:move', async (_e, ids, targetBatchId, sourceBatchId) => {
    const uniqueIds = [...new Set((Array.isArray(ids) ? ids : []).filter(Boolean))];
    if (!uniqueIds.length) throw new Error('Select at least one card to move.');

    const cloudIds = uniqueIds.filter((id) => cloudSync?.hasCard(id));
    const localIds = uniqueIds.filter((id) => !cloudSync?.hasCard(id));
    const targetIsCloud = Boolean(cloudSync?.hasBatch(targetBatchId));

    // Destination is a Shared Space batch
    if (targetIsCloud) {
      let totalMoved = 0;
      let batchName = cloudSync.batches.get(targetBatchId)?.name || 'Shared Batch';

      if (cloudIds.length) {
        const res = await cloudSync.moveCards(cloudIds, targetBatchId);
        totalMoved += res.count || 0;
        if (res.batchName) batchName = res.batchName;
      }

      if (localIds.length) {
        const localCards = localIds.map((id) => store.getCard(id)).filter(Boolean);
        if (localCards.length) {
          const uploadedSnapshots = localCards.map((c) => ({ id: c.id, updatedAt: c.updatedAt }));
          const uploaded = await cloudSync.uploadLocalCardsToBatch({
            localCards,
            targetBatchId,
            onProgress: (current, total) => {
              mainWindow?.webContents.send('batches:syncProgress', {
                label: `Transferring to "${batchName}"`,
                destination: 'Shared Space',
                current,
                total,
                stage: current >= total ? 'Finalizing sync…' : 'Uploading cards…',
              });
            },
          });
          // Remove local copies ONLY after cloud upload succeeds and only if unchanged during upload
          const movedLocalIds = localCards.map((c) => c.id);
          const cleanup = store.removeUploadedCards(uploadedSnapshots);
          if (cleanup.removedCardIds.length) {
            pngCache?.remove(cleanup.removedCardIds);
          }
          if (editorSession.activeCardId && cleanup.removedCardIds.includes(editorSession.activeCardId)) {
            const oldId = editorSession.activeCardId;
            const idx = movedLocalIds.indexOf(oldId);
            const nextId = uploaded.cardIds?.[idx] || null;
            editorSession.remapActiveCard(oldId, nextId, nextId ? 1 : null);
            syncEditorLoadedCardId(nextId, 'ready');
            cloudSync.setEditingCard(nextId);
            mainWindow?.webContents.send('editor:cardChanged', { cardId: nextId });
          }
          totalMoved += uploaded.count || 0;
          if (uploaded.batchName) batchName = uploaded.batchName;
        }
      }

      return { count: totalMoved, batchName, shared: true };
    }

    // Destination is a Local Space batch
    let totalMoved = 0;
    let batchName = store.listBatches().find((b) => b.id === targetBatchId)?.name || 'Batch';

    if (localIds.length) {
      const res = store.moveCards(localIds, targetBatchId, sourceBatchId);
      totalMoved += res.count || 0;
      if (res.batchName) batchName = res.batchName;
    }

    if (cloudIds.length) {
      const downloaded = await cloudSync.downloadCardsForLocalCopy(cloudIds);
      if (downloaded.length) {
        const imported = store.importCardsToBatch(targetBatchId, downloaded);
        totalMoved += imported.count || 0;
        if (imported.batchName) batchName = imported.batchName;
      }
    }

    return {
      count: totalMoved,
      batchName,
      copiedToLocal: cloudIds.length > 0 && localIds.length === 0,
    };
  });
  ipcMain.handle('cards:update', async (_e, id, patch) => {
    const safePatch = assertApprovedIpcArtPath(patch);
    if (cloudSync?.hasCard(id)) return cloudSync.updateCard(id, safePatch);
    return store.updateCard(id, safePatch);
  });
  ipcMain.handle('cards:setPrintType', async (_e, id, value) => {
    if (cloudSync?.hasCard(id)) return cloudSync.setPrintType(id, value);
    return store.setPrintType(id, value);
  });
  ipcMain.handle('cards:duplicate', async (_e, id, targetBatchId) => {
    if (cloudSync?.hasCard(id)) return cloudSync.duplicateCard(id, targetBatchId);
    return store.duplicateCard(id, targetBatchId);
  });
  const deleteSelectedCards = async (ids, batchId) => {
    const cloudIds = ids.filter((id) => cloudSync?.hasCard(id));
    const localIds = ids.filter((id) => !cloudSync?.hasCard(id));
    let count = 0;
    if (cloudIds.length) {
      const res = await cloudSync.deleteCards(cloudIds);
      count += res.count || 0;
    }
    if (localIds.length) {
      const res = store.deleteCards(localIds, batchId);
      count += res.count || 0;
    }
    pngCache?.remove(ids);
    if (editorSession.clearActiveCardIfIncluded(ids)) {
      cloudSync?.setEditingCard(null);
      syncEditorLoadedCardId(null, 'ready');
      mainWindow?.webContents.send('editor:cardChanged', { cardId: null });
    }
    return { count };
  };
  ipcMain.handle('cards:delete', async (_e, id) => {
    await deleteSelectedCards([id]);
    return { deleted: id };
  });
  ipcMain.handle('cards:deleteSelected', (_e, ids, batchId) => deleteSelectedCards(ids, batchId));

  // Dialogs
  async function chooseDownloadDirectory() {
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose a card download folder',
      defaultPath: store.getSettings().downloadDirectory || app.getPath('downloads'),
      properties: ['openDirectory', 'createDirectory'],
      buttonLabel: 'Use this folder',
    });
    if (canceled || !filePaths.length) return null;
    const directory = await prepareDownloadDirectory(filePaths[0]);
    store.saveSettings({ downloadDirectory: directory });
    return directory;
  }

  function resolveDownloadDirectory() {
    const saved = store.getSettings().downloadDirectory;
    return saved ? prepareDownloadDirectory(saved) : chooseDownloadDirectory();
  }

  ipcMain.handle('settings:chooseDownloadDirectory', chooseDownloadDirectory);
  ipcMain.handle('settings:chooseTrashDirectory', async () => {
    const currentDir = batchTrash ? batchTrash.getTrashDir() : store.rootDir;
    const { canceled, filePaths } = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose a local Batch Trash / Archive folder',
      defaultPath: fs.existsSync(currentDir) ? currentDir : app.getPath('documents'),
      properties: ['openDirectory', 'createDirectory'],
      buttonLabel: 'Use as Batch Trash',
    });
    if (canceled || !filePaths.length) return null;
    const validated = validateTrashDirectory(filePaths[0], {
      forbiddenExact: [store.rootDir],
      forbiddenSubtrees: [
        store.cardsDir,
        store.artDir,
        store.thumbsDir,
        store.exportsDir,
        path.join(store.rootDir, 'cloud-cache'),
        path.join(store.rootDir, 'png-cache'),
      ],
    });
    store.saveSettings({ trashDirectory: validated });
    batchTrash?.purgeExpired();
    return {
      trashDirectory: validated,
      isCustom: true,
    };
  });
  ipcMain.handle('settings:resetTrashDirectory', () => {
    store.saveSettings({ trashDirectory: '' });
    const dir = batchTrash ? batchTrash.ensureTrashDir() : path.join(store.rootDir, 'batch-trash');
    batchTrash?.purgeExpired();
    return {
      trashDirectory: dir,
      isCustom: false,
    };
  });
  ipcMain.handle('settings:saveLibraryFilters', (_e, { style, status, printType, sort }) => {
    store.saveSettings({ libraryFilters: { style, status, printType, sort } });
  });
  ipcMain.handle('settings:getPngCacheStats', () => pngCache ? pngCache.stats() : { count: 0, totalBytes: 0, maxBytes: 0 });
  ipcMain.handle('settings:clearPngCache', () => {
    const stats = pngCache ? pngCache.clear() : { count: 0, totalBytes: 0, maxBytes: 0 };
    mainWindow?.webContents.send('cards:pngCacheUpdated', { cleared: true, stats });
    return stats;
  });

  async function getEditorShowCollectorInfo() {
    const editor = editorView?.webContents;
    if (editor && !editor.isDestroyed() && editor.getURL().startsWith(CARDCONJURER_URL)) {
      try {
        return await editor.executeJavaScript("localStorage.getItem('enableCollectorInfo') !== 'false'");
      } catch {}
    }
    return true;
  }

  function getCardMetaById(id, localCardsMap = null) {
    if (cloudSync?.hasCard(id)) return cloudSync.cards.get(id);
    if (localCardsMap) return localCardsMap.get(id) || null;
    return store.readIndex().cards.find((card) => card.id === id) || null;
  }

  async function getCardForRender(id) {
    const card = cloudSync?.hasCard(id) ? await cloudSync.getCard(id) : store.getCard(id);
    if (card?.cardData) card.cardData = hydrateArtSource(card.cardData);
    return card;
  }

  function enqueuePngRender(task) {
    const run = pngRenderQueue.then(task, task);
    pngRenderQueue = run.catch(() => {});
    return run;
  }

  function ensurePngWorker() {
    if (!pngWorker) {
      pngWorker = new CardPngWorker({
        getParent: () => mainWindow,
        editorUrl: CARDCONJURER_URL,
        waitForEditorReady,
        getCard: getCardForRender,
      });
    }
    return pngWorker;
  }

  function writeDragIconForPath(pngPath, pngBuffer) {
    try {
      const iconPath = path.join(path.dirname(pngPath), '.drag-icon.png');
      const img = nativeImage.createFromBuffer(pngBuffer, { scaleFactor: 1.0 });
      if (!img.isEmpty()) {
        fs.writeFileSync(iconPath, img.resize({ width: 92, quality: 'good' }).toPNG());
      }
    } catch {}
  }

  async function renderAndCacheSingleCard(id, showCollectorInfo) {
    const meta = getCardMetaById(id);
    if (!meta) return null;
    const fp = makeCardPngFingerprint(meta, showCollectorInfo);
    const existing = pngCache.getValidPath(id, fp, { touch: true });
    if (existing) return { id, filePath: existing, alreadyCached: true };

    const worker = ensurePngWorker();
    const item = await worker.renderOne(id, showCollectorInfo);
    const latestMeta = getCardMetaById(id);
    if (!latestMeta) return null;
    const latestFp = makeCardPngFingerprint(latestMeta, showCollectorInfo);
    const stored = pngCache.put(id, {
      fingerprint: latestFp,
      displayTitle: getDisplayTitle(latestMeta),
      pngBuffer: item.buffer,
    });
    writeDragIconForPath(stored.filePath, item.buffer);
    mainWindow?.webContents.send('cards:pngCacheUpdated', {
      cachedIds: [id],
      stats: pngCache.stats(),
    });
    return { id, filePath: stored.filePath, alreadyCached: false };
  }

  async function pumpPrewarm() {
    if (prewarmRunning || prewarmPaused || !prewarmQueue.length || !pngCache) return;
    prewarmRunning = true;
    try {
      while (!prewarmPaused && prewarmQueue.length) {
        const id = prewarmQueue.shift();
        if (!id) continue;
        let connectionFailed = false;
        await enqueuePngRender(async () => {
          if (prewarmPaused) {
            prewarmQueue.unshift(id);
            return;
          }
          const showCollectorInfo = await getEditorShowCollectorInfo();
          const meta = getCardMetaById(id);
          if (!meta) return;
          const fp = makeCardPngFingerprint(meta, showCollectorInfo);
          if (pngCache.getValidPath(id, fp, { touch: false })) return;

          mainWindow?.webContents.send('cards:pngPrewarmActive', { cardId: id });
          try {
            await renderAndCacheSingleCard(id, showCollectorInfo);
          } catch (err) {
            if (/timed out connecting|internet|closed/i.test(err?.message || '')) {
              connectionFailed = true;
            }
          } finally {
            mainWindow?.webContents.send('cards:pngPrewarmActive', { cardId: null });
          }
        });
        if (connectionFailed) {
          prewarmQueue = [];
          break;
        }
      }
    } finally {
      prewarmRunning = false;
      if (!prewarmPaused && prewarmQueue.length) {
        pumpPrewarm();
      }
    }
  }

  async function ensureCardsCachedAsPng(ids, { onProgress = () => {} } = {}) {
    const uniqueIds = [...new Set((Array.isArray(ids) ? ids : []).filter(Boolean))];
    if (!uniqueIds.length) {
      return { readyIds: [], filePaths: [], failures: [], connectionError: null, stats: pngCache.stats() };
    }
    prewarmPaused = true;
    try {
      return await enqueuePngRender(async () => {
        const showCollectorInfo = await getEditorShowCollectorInfo();
        const localCardsMap = new Map(store.readIndex().cards.map((card) => [card.id, card]));
        const missingIds = [];
        const cachedMap = new Map();

        for (const id of uniqueIds) {
          const meta = getCardMetaById(id, localCardsMap);
          if (!meta) continue;
          const fp = makeCardPngFingerprint(meta, showCollectorInfo);
          const existingPath = pngCache.getValidPath(id, fp, { touch: true });
          if (existingPath) {
            cachedMap.set(id, existingPath);
          } else {
            missingIds.push(id);
          }
        }

        const failures = [];
        let connectionError = null;

        for (const [index, id] of missingIds.entries()) {
          onProgress(index + 1, missingIds.length);
          const meta = getCardMetaById(id);
          const title = meta ? getDisplayTitle(meta) : id;
          try {
            const res = await renderAndCacheSingleCard(id, showCollectorInfo);
            if (res?.filePath) cachedMap.set(id, res.filePath);
          } catch (err) {
            const msg = err?.message || 'Could not render full-resolution PNG.';
            if (/timed out connecting|internet/i.test(msg)) {
              connectionError = msg;
              break;
            }
            failures.push({ id, title, message: msg });
          }
        }

        const readyIds = uniqueIds.filter((id) => cachedMap.has(id));
        const filePaths = readyIds.map((id) => cachedMap.get(id));
        return { readyIds, filePaths, failures, connectionError, stats: pngCache.stats() };
      });
    } finally {
      prewarmPaused = false;
      pumpPrewarm();
    }
  }

  ipcMain.handle('cards:prewarmPngs', async (_e, ids = []) => {
    if (!pngCache) return { queued: 0 };
    const unique = [...new Set((Array.isArray(ids) ? ids : []).filter(Boolean))].slice(0, 40);
    const showCollectorInfo = await getEditorShowCollectorInfo();
    const localCardsMap = new Map(store.readIndex().cards.map((card) => [card.id, card]));
    const uncached = [];
    for (const id of unique) {
      const meta = getCardMetaById(id, localCardsMap);
      if (!meta) continue;
      const fp = makeCardPngFingerprint(meta, showCollectorInfo);
      if (!pngCache.getValidPath(id, fp, { touch: false })) {
        uncached.push(id);
      }
    }
    prewarmQueue = uncached;
    pumpPrewarm();
    return { queued: uncached.length };
  });

  ipcMain.on('cards:prioritizePng', (_e, cardId) => {
    if (!cardId || !pngCache) return;
    prewarmQueue = [cardId, ...prewarmQueue.filter((id) => id !== cardId)];
    pumpPrewarm();
  });

  ipcMain.handle('cards:getPngCacheStatus', async (_e, ids = []) => {
    if (!pngCache) return { cachedIds: [], stats: { count: 0, totalBytes: 0, maxBytes: 0 } };
    const showCollectorInfo = await getEditorShowCollectorInfo();
    const localCardsMap = new Map(store.readIndex().cards.map((card) => [card.id, card]));
    const metas = (Array.isArray(ids) ? ids : [])
      .map((id) => getCardMetaById(id, localCardsMap))
      .filter(Boolean);
    return {
      cachedIds: pngCache.getCachedIds(metas, showCollectorInfo),
      stats: pngCache.stats(),
    };
  });

  ipcMain.handle('cards:preparePngs', async (_e, ids = []) => {
    const list = [...new Set((Array.isArray(ids) ? ids : []).filter(Boolean))];
    if (!list.length) throw new Error('Select at least one card.');
    return ensureCardsCachedAsPng(list, {
      onProgress: (current, total) => {
        mainWindow?.webContents.send('cards:pngProgress', { current, total });
      },
    });
  });

  ipcMain.handle('cards:copyImage', async (_e, cardId) => {
    if (!cardId) throw new Error('Choose a card to copy.');
    const meta = getCardMetaById(cardId);
    if (!meta) throw new Error('Card not found.');
    const res = await ensureCardsCachedAsPng([cardId], {
      onProgress: (current, total) => {
        mainWindow?.webContents.send('cards:pngProgress', { current, total });
      },
    });
    if (!res.filePaths.length) {
      const reason = res.connectionError || res.failures[0]?.message || 'Could not render full-resolution PNG.';
      throw new Error(reason);
    }
    const pngBuffer = fs.readFileSync(res.filePaths[0]);
    const image = nativeImage.createFromBuffer(pngBuffer, { scaleFactor: 1.0 });
    if (image.isEmpty()) {
      throw new Error('Rendered PNG image could not be decoded for clipboard.');
    }
    await clipboard.write([new ClipboardItem({
      'image/png': new Blob([pngBuffer], { type: 'image/png' }),
    })]);
    const size = image.getSize();
    return {
      ok: true,
      cardId,
      title: getDisplayTitle(meta),
      width: size.width,
      height: size.height,
    };
  });

  ipcMain.on('cards:startFileDrag', (event, ids) => {
    try {
      if (!pngCache) return;
      const list = [...new Set((Array.isArray(ids) ? ids : [ids]).filter(Boolean))];
      if (!list.length) return;
      const localCardsMap = new Map(store.readIndex().cards.map((card) => [card.id, card]));
      const filePaths = [];
      for (const id of list) {
        const meta = getCardMetaById(id, localCardsMap);
        if (!meta) continue;
        // Try both collectorInfo true & false to stay synchronous inside dragstart
        const p =
          pngCache.getValidPath(id, makeCardPngFingerprint(meta, true), { touch: true }) ||
          pngCache.getValidPath(id, makeCardPngFingerprint(meta, false), { touch: true });
        if (p) filePaths.push(p);
      }
      if (!filePaths.length) return;

      const cachedIconPath = path.join(path.dirname(filePaths[0]), '.drag-icon.png');
      let icon = fs.existsSync(cachedIconPath)
        ? nativeImage.createFromPath(cachedIconPath)
        : nativeImage.createEmpty();
      if (icon.isEmpty()) {
        icon = nativeImage.createFromPath(filePaths[0]);
        if (!icon.isEmpty()) {
          icon = icon.resize({ width: 92, quality: 'good' });
        } else {
          icon = nativeImage.createFromPath(path.join(__dirname, '..', '..', 'assets', 'icon.png'));
        }
      }
      if (filePaths.length === 1) {
        event.sender.startDrag({ file: filePaths[0], icon });
      } else {
        event.sender.startDrag({ file: filePaths[0], files: filePaths, icon });
      }
    } catch (err) {
      console.error('CardForge startFileDrag error:', err);
    } finally {
      try {
        if (!event.sender.isDestroyed()) {
          event.sender.send('cards:fileDragEnded');
        }
      } catch {}
    }
  });

  let downloading = false;
  ipcMain.handle('dialog:downloadCardImages', async (_e, ids, format) => {
    if (downloading) throw new Error('A download is already in progress.');
    if (!Array.isArray(ids) || !ids.length) throw new Error('Select at least one card.');
    downloading = true;
    prewarmPaused = true;
    try {
      const localCardsMap = new Map(store.readIndex().cards.map((card) => [card.id, card]));
      const getMeta = (id) => (cloudSync?.hasCard(id) ? cloudSync.cards.get(id) : localCardsMap.get(id));
      const uniqueIds = [...new Set(ids)];
      const selected = uniqueIds.filter((id) => printFolder(getMeta(id)?.printType));
      if (!selected.length) return { savedIds: [], skippedCount: uniqueIds.length, failedCount: 0 };
      const directory = await resolveDownloadDirectory();
      if (!directory) return { canceled: true };
      // The download window has its own storage. Carry over the editor's visibility preference.
      const showCollectorInfo = await getEditorShowCollectorInfo();
      const { savedIds, skippedIds, failures, connectionError } = await downloadCardImages({
        parent: mainWindow, editorUrl: CARDCONJURER_URL, waitForEditorReady,
        directory, ids: selected, format, showCollectorInfo,
        getMetadata: (id) => (cloudSync?.hasCard(id) ? cloudSync.cards.get(id) : store.readIndex().cards.find((card) => card.id === id)),
        getCard: getCardForRender,
        onCardRendered: ({ id, format: renderedFmt, buffer, metadata }) => {
          if (renderedFmt === 'png' && pngCache && metadata) {
            const fp = makeCardPngFingerprint(metadata, showCollectorInfo);
            const stored = pngCache.put(id, { fingerprint: fp, displayTitle: getDisplayTitle(metadata), pngBuffer: buffer });
            writeDragIconForPath(stored.filePath, buffer);
          }
        },
        onProgress: (current, total) => mainWindow?.webContents.send('cards:downloadProgress', { current, total }),
      });
      if (format === 'png' && savedIds.length && pngCache) {
        mainWindow?.webContents.send('cards:pngCacheUpdated', { cachedIds: savedIds, stats: pngCache.stats() });
      }
      const failedCount = selected.length - skippedIds.length - savedIds.length;
      if (failedCount && mainWindow) {
        const details = failures.map(({ title, message }) => `${title} — ${message}`);
        if (connectionError) details.push(connectionError);
        await showCustomDialog({
          title: 'Card Downloads',
          message: `Saved ${savedIds.length} of ${selected.length} images.`,
          detail: details.join('\n'),
          buttons: [{ id: 'ok', label: 'OK', tone: 'primary' }],
        });
      }
      return { directory, savedIds, failedCount, skippedCount: uniqueIds.length - selected.length + skippedIds.length };
    } finally {
      downloading = false;
      prewarmPaused = false;
      pumpPrewarm();
    }
  });

  ipcMain.handle('dialog:pickArt', async () => {
    const res = await dialog.showOpenDialog(mainWindow, {
      title: 'Select Card Artwork',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const pickedPath = path.resolve(res.filePaths[0]);
    approvedArtPaths.add(pickedPath);
    return pickedPath;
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
    const sort = store.getSettings().libraryFilters?.sort;
    if (cloudSync?.hasBatch(batchId)) {
      const batch = cloudSync.batches.get(batchId);
      const cards = cloudSync.listCards({ batchId, sort });
      if (!cards.length) return { canceled: true, reason: 'No cards in batch' };
      const res = await dialog.showSaveDialog(mainWindow, {
        title: 'Export Batch (.cardconjurer)',
        defaultPath: path.join(store.exportsDir, `${safeFileName(batch?.name || 'batch')}.cardconjurer`),
        filters: [{ name: 'CardConjurer File', extensions: ['cardconjurer'] }],
      });
      if (res.canceled || !res.filePath) return { canceled: true };
      const bundle = [];
      for (const meta of cards) {
        const card = await cloudSync.getCard(meta.id);
        if (!card?.cardData) continue;
        const data = JSON.parse(JSON.stringify(card.cardData));
        if (card.artKey) {
          try {
            const abs = await cloudSync.ensureMediaCached(card.artKey);
            const ext = path.extname(abs).toLowerCase().replace('.', '');
            const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : 'image/png';
            data.artSource = `data:${mime};base64,${fs.readFileSync(abs).toString('base64')}`;
          } catch {}
        }
        bundle.push({ key: card.displayTitle, data });
      }
      fs.writeFileSync(res.filePath, JSON.stringify(bundle, null, 2), 'utf8');
      return { count: bundle.length, outPath: res.filePath };
    }
    const batches = store.listBatches();
    const batch = batches.find((b) => b.id === batchId);
    const cards = store.listCards({ batchId, sort });
    if (!cards.length) return { canceled: true, reason: 'No cards in batch' };

    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Export Batch (.cardconjurer)',
      defaultPath: path.join(store.exportsDir, `${safeFileName(batch?.name || 'batch')}.cardconjurer`),
      filters: [{ name: 'CardConjurer File', extensions: ['cardconjurer'] }],
    });
    if (res.canceled || !res.filePath) return { canceled: true };
    return store.exportCardConjurerBundle(cards.map((c) => c.id), res.filePath, true);
  });

  // Live Editor Bridge
  ipcMain.handle('editor:readClipboardImage', (event) => {
    const frame = event.senderFrame;
    if (!editorVisible || event.sender !== editorView?.webContents || !frame ||
        frame !== event.sender.mainFrame || frame.origin !== new URL(CARDCONJURER_URL).origin) {
      throw new Error('Clipboard image paste is only available in the card editor.');
    }
    return readClipboardImage(clipboard);
  });

  ipcMain.handle('editor:setVisible', (_e, visible) => {
    return setEditorVisible(visible);
  });

  ipcMain.handle('editor:capturePreview', async () => {
    if (!editorView || !editorVisible || editorView.webContents.isDestroyed()) return null;
    try {
      const img = await editorView.webContents.capturePage();
      if (!img || img.isEmpty()) return null;
      return `data:image/jpeg;base64,${img.toJPEG(85).toString('base64')}`;
    } catch {
      return null;
    }
  });

  ipcMain.handle('editor:openCard', (_e, cardId) => {
    assertEditorAccess(cloudSync?.getAuthState());
    return openCardInEditor(cardId);
  });

  let editorSavePending = false;
  ipcMain.handle('editor:saveCurrent', async (_e, opts = {}) => {
    if (editorSavePending) return null;
    editorSavePending = true;
    try {
      return await saveCurrentCard(opts);
    } finally {
      editorSavePending = false;
    }
  });

  async function saveCurrentCard(opts) {
    assertEditorAccess(cloudSync?.getAuthState());
    const saveCtx = editorSession.assertCanSave(opts.cardId || null);
    const { targetId, initialActiveId, initialLoadSeq } = saveCtx;
    const isCloudTarget = Boolean(
      (targetId && cloudSync?.hasCard(targetId)) ||
      (!targetId && opts.batchId && cloudSync?.hasBatch(opts.batchId))
    );
    const findTarget = () => {
      if (!targetId) return null;
      return isCloudTarget
        ? cloudSync.cards.get(targetId)
        : store.readIndex().cards.find((card) => card.id === targetId);
    };
    const initialTarget = findTarget();
    if (isCloudTarget && initialTarget && !cloudSync.canEditSpace(initialTarget.spaceId)) {
      throw new Error('You have view-only access in this Shared Space.');
    }
    let printType = initialTarget?.printType;
    if (!printFolder(printType)) {
      const picked = await showCustomDialog({
        title: 'Save to Batch',
        message: 'Choose a print type for this card.',
        choices: printTypes.map((type) => ({
          id: type.id,
          label: type.label,
          badge: type.badge,
          hint: `Sorted into ${type.folder} folder`,
        })),
        buttons: [{ id: 'cancel', label: 'Cancel', tone: 'secondary' }],
      });
      printType = printTypes.some((t) => t.id === picked) ? picked : null;
      if (!printType) return null;
      // Re-verify editor did not start loading or switch cards while dialog was open
      const afterDialogCtx = editorSession.assertCanSave(opts.cardId || null);
      if (afterDialogCtx.initialLoadSeq !== initialLoadSeq || afterDialogCtx.initialActiveId !== initialActiveId) {
        throw new Error('The active card changed while saving. Try saving again.');
      }
    }
    const snap = await captureEditorSnapshot(420, true);
    editorSession.assertSnapshotMatches({
      targetId,
      initialActiveId,
      initialLoadSeq,
      snapshotLoadedCardId: snap?.loadedCardId,
      snapshotLoadState: snap?.loadState,
    });
    const current = findTarget();
    if (targetId && !current) {
      throw new Error('The active card changed. Try saving again.');
    }
    let saved;
    if (isCloudTarget) {
      if (current) {
        const patch = {
          printType: printFolder(current.printType) ? current.printType : printType,
          title: snap.title || undefined,
          cardData: snap.cardData,
          thumbDataUrl: snap.thumbDataUrl,
          ...(opts.batchId ? { batchId: opts.batchId } : {}),
          ...(opts.status ? { status: opts.status } : {}),
        };
        try {
          saved = await cloudSync.updateCard(targetId, patch, { expectedRevision: editorSession.activeCardRevision });
        } catch (err) {
          if (err.code === 'CARD_CONFLICT' && mainWindow) {
            const picked = await showCustomDialog({
              title: 'Shared Card Conflict',
              message: 'A teammate saved a newer version of this card. Overwrite their changes with your version, or cancel to keep theirs?',
              buttons: [
                { id: 'cancel', label: 'Cancel', tone: 'secondary' },
                { id: 'overwrite', label: 'Overwrite', tone: 'danger' },
              ],
            });
            if (picked !== 'overwrite') return null;
            saved = await cloudSync.updateCard(targetId, patch, { force: true });
          } else {
            throw err;
          }
        }
        editorSession.bindSavedCard(saved.id, saved.revision);
      } else {
        saved = await cloudSync.createCard({
          printType,
          batchId: opts.batchId,
          title: snap.title || 'Untitled Card',
          cardData: snap.cardData,
          thumbDataUrl: snap.thumbDataUrl,
          status: opts.status || 'draft',
        });
        editorSession.bindSavedCard(saved.id, saved.revision);
        cloudSync.setEditingCard(saved.id);
      }
    } else if (current) {
      saved = store.updateCard(targetId, {
        printType: printFolder(current.printType) ? current.printType : printType,
        title: snap.title || undefined,
        cardData: snap.cardData,
        thumbDataUrl: snap.thumbDataUrl,
        ...(opts.batchId ? { batchId: opts.batchId } : {}),
        ...(opts.status ? { status: opts.status } : {}),
      });
      editorSession.bindSavedCard(saved.id, null);
    } else {
      saved = store.createCard({
        printType,
        batchId: opts.batchId || null,
        title: snap.title || 'Untitled Card',
        cardData: snap.cardData,
        thumbDataUrl: snap.thumbDataUrl,
        status: opts.status || 'draft',
      });
      editorSession.bindSavedCard(saved.id, null);
    }
    await syncEditorLoadedCardId(saved.id, 'ready');
    if (editorSession.isCurrentLoad(initialLoadSeq)) {
      await editorView.webContents.executeJavaScript(
        `if (window.__cfLoadedCardId === ${JSON.stringify(saved.id)}) window.__cfSavedSignature = ${JSON.stringify(snap.savedSignature ?? null)}; true;`
      ).catch(() => {});
    }
    if (pngCache && typeof snap.fullPngDataUrl === 'string' && snap.fullPngDataUrl.startsWith('data:image/png;base64,')) {
      try {
        const pngBuffer = Buffer.from(snap.fullPngDataUrl.slice('data:image/png;base64,'.length), 'base64');
        const fp = makeCardPngFingerprint(saved, snap.showCollectorInfo !== false);
        const stored = pngCache.put(saved.id, {
          fingerprint: fp,
          displayTitle: saved.displayTitle,
          pngBuffer,
        });
        writeDragIconForPath(stored.filePath, pngBuffer);
        mainWindow?.webContents.send('cards:pngCacheUpdated', {
          cachedIds: [saved.id],
          stats: pngCache.stats(),
        });
      } catch {}
    }
    mainWindow?.webContents.send('editor:cardChanged', {
      cardId: saved.id,
      kind: isCloudTarget ? 'cloud' : 'local',
      printType: saved.printType,
      title: saved.displayTitle,
      batchId: saved.batchId,
      status: saved.status,
    });
    mainWindow?.webContents.send('library:changed');
    return saved;
  }

  async function exportEditorImage(format) {
    const saveCtx = editorSession.assertCanSave();
    const id = saveCtx.targetId;
    const findCard = () => (cloudSync?.hasCard(id) ? cloudSync.cards.get(id) : store.readIndex().cards.find((card) => card.id === id));
    if (!printFolder(findCard()?.printType)) {
      throw new Error('Save the card to a batch and choose its print type in the library before downloading.');
    }
    const directory = await resolveDownloadDirectory();
    if (!directory) return { canceled: true };
    const { title, dataUrl } = await captureEditorImage(format);
    const card = findCard();
    const folder = printFolder(card?.printType);
    if (editorSession.isLoading() || !editorSession.isCurrentLoad(saveCtx.initialLoadSeq) || editorSession.activeCardId !== id || !folder) {
      throw new Error('The active card or print type changed. Try exporting again.');
    }
    const prefix = `data:image/${format};base64,`;
    if (!dataUrl?.startsWith(prefix)) throw new Error('The editor could not encode the card image.');
    const filePath = await writeCardImage(path.join(directory, folder), getDisplayTitle({ ...card, title }), format === 'jpeg' ? 'jpg' : 'png',
      Buffer.from(dataUrl.slice(prefix.length), 'base64'));
    return { exported: true, filePath };
  }

  ipcMain.on('editor:download', async (event, format) => {
    if (event.sender !== editorView?.webContents) return;
    if (format === 'selection') {
      mainWindow?.webContents.send('library:selectForDownload');
      return;
    }
    if (format !== 'png' && format !== 'jpeg') return;
    let message;
    try {
      const result = await exportEditorImage(format);
      if (result.canceled) return;
      message = `Downloaded to ${result.filePath}`;
    } catch (err) {
      message = err.message;
    }
    if (!event.sender.isDestroyed()) {
      const escaped = message.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
      event.sender.executeJavaScript(`window.notify?.(${JSON.stringify(escaped)}, 5)`).catch(() => {});
    }
  });

  ipcMain.handle('editor:reload', () => {
    const reloadId = editorSession.activeCardId;
    pendingReloadCardId = reloadId;
    pendingResetSeq = editorSession.beginReset({ preserveActiveOnReload: Boolean(reloadId) });
    broadcastEditorHistoryState({ canUndo: false, canRedo: false, undoCount: 0, redoCount: 0 });
    mainWindow?.webContents.send('editor:status', {
      state: 'loading',
      cardId: reloadId || null,
      message: reloadId ? 'Reloading editor & restoring card...' : 'Reloading editor...',
    });
    editorView?.webContents.reload();
    return true;
  });

  let blankRequestPending = false;
  ipcMain.handle('editor:resetBlank', async () => {
    const contents = editorView?.webContents;
    if (!contents || contents.isDestroyed() || blankRequestPending || editorSavePending || editorSession.isLoading()) return false;
    const { loadSeq, activeCardId } = editorSession;
    blankRequestPending = true;
    try {
      if (!activeCardId) {
        const empty = await contents.executeJavaScript('window.__cfHistory?.isPristineBlank?.()').catch(() => false);
        if (empty === true) return false;
      }
      const saved = activeCardId && await contents.executeJavaScript(
        `window.__cfLoadedCardId === ${JSON.stringify(activeCardId)} && window.__cfHistory?.matchesSavedCard(window.__cfSavedSignature)`
      ).catch(() => false);
      if (!saved) {
        const choice = await showCustomDialog({
          title: 'Start a blank card?',
          message: 'Starting a blank card discards any unsaved changes. To save your work, choose Keep Editing, then Save to Batch.',
          defaultButton: 'cancel',
          buttons: [
            { id: 'cancel', label: 'Keep Editing', tone: 'secondary' },
            { id: 'discard', label: 'Discard and Start Blank', tone: 'danger' },
          ],
        });
        if (choice !== 'discard') return false;
      }
      if (editorSavePending || !editorSession.isCurrentLoad(loadSeq) ||
          editorSession.activeCardId !== activeCardId || contents !== editorView?.webContents || contents.isDestroyed()) return false;

      pendingReloadCardId = null;
      pendingResetSeq = editorSession.beginReset();
      cloudSync?.setEditingCard(null);
      broadcastEditorHistoryState({ canUndo: false, canRedo: false, undoCount: 0, redoCount: 0 });
      mainWindow?.webContents.send('editor:cardChanged', { cardId: null, title: 'New Unsaved Card' });
      mainWindow?.webContents.send('editor:status', { state: 'loading', message: 'Resetting editor...' });
      await contents.loadURL(CARDCONJURER_URL);
      return true;
    } finally {
      blankRequestPending = false;
    }
  });

  // Card Editor Undo / Redo History
  ipcMain.on('editor:historyState', (_e, payload) => {
    if (!payload || typeof payload !== 'object') return;
    broadcastEditorHistoryState(payload);
  });

  ipcMain.handle('editor:getHistoryState', () => editorHistoryState);

  ipcMain.handle('editor:undo', async () => {
    await waitForEditorReady();
    const res = await editorView.webContents.executeJavaScript(
      `window.__cfHistory ? window.__cfHistory.undo() : { ok: false, canUndo: false, canRedo: false, undoCount: 0, redoCount: 0 }`
    );
    if (res && typeof res === 'object') {
      broadcastEditorHistoryState({ ...res, action: res.ok ? 'undo' : null, source: 'toolbar' });
    }
    return res;
  });

  ipcMain.handle('editor:redo', async () => {
    await waitForEditorReady();
    const res = await editorView.webContents.executeJavaScript(
      `window.__cfHistory ? window.__cfHistory.redo() : { ok: false, canUndo: false, canRedo: false, undoCount: 0, redoCount: 0 }`
    );
    if (res && typeof res === 'object') {
      broadcastEditorHistoryState({ ...res, action: res.ok ? 'redo' : null, source: 'toolbar' });
    }
    return res;
  });

  // Card Editor Page Zoom (Ctrl + Scroll Wheel, +/- shortcuts, Reset)
  ipcMain.handle('editor:setZoom', (_e, factor) => applyEditorZoom(factor, true));
  ipcMain.handle('editor:zoomStep', (_e, direction) => {
    const dir = Number(direction) >= 0 ? 1 : -1;
    return applyEditorZoom(editorZoomFactor + dir * EDITOR_ZOOM_STEP, true);
  });
  ipcMain.on('editor:zoomStep', (_e, direction) => {
    const dir = Number(direction) >= 0 ? 1 : -1;
    applyEditorZoom(editorZoomFactor + dir * EDITOR_ZOOM_STEP, true);
  });
  ipcMain.on('editor:zoomReset', () => {
    applyEditorZoom(1.0, true);
  });
  ipcMain.on('editor:requestSave', () => {
    mainWindow?.webContents.send('editor:saveShortcut');
  });

  // Embedded Multi-Tab Persistent Browser
  ipcMain.handle('browser:setVisible', (_e, visible) => {
    setBrowserVisible(visible);
    return true;
  });
  ipcMain.handle('browser:getState', () => buildBrowserStatePayload());
  ipcMain.handle('browser:newTab', (_e, rawUrl) => createBrowserTab(rawUrl || DEFAULT_NEW_TAB_URL, true));
  ipcMain.handle('browser:selectTab', (_e, tabId) => selectBrowserTab(tabId));
  ipcMain.handle('browser:closeTab', (_e, tabId) => closeBrowserTab(tabId));
  ipcMain.handle('browser:navigate', (_e, rawUrl) => {
    const url = normalizeUrl(rawUrl);
    let tab = getActiveBrowserTab();
    if (!tab) {
      createBrowserTab(url, true);
      return url;
    }
    tab.url = url;
    const view = ensureBrowserTabView(tab);
    if (view && !view.webContents.isDestroyed()) {
      view.webContents.loadURL(url);
    }
    persistBrowserTabs();
    broadcastBrowserState();
    return url;
  });
  ipcMain.handle('browser:back', () => {
    const view = getActiveBrowserView();
    if (!view || view.webContents.isDestroyed()) return false;
    const wc = view.webContents;
    if (wc.navigationHistory ? wc.navigationHistory.canGoBack() : wc.canGoBack()) {
      wc.navigationHistory ? wc.navigationHistory.goBack() : wc.goBack();
    }
    return true;
  });
  ipcMain.handle('browser:forward', () => {
    const view = getActiveBrowserView();
    if (!view || view.webContents.isDestroyed()) return false;
    const wc = view.webContents;
    if (wc.navigationHistory ? wc.navigationHistory.canGoForward() : wc.canGoForward()) {
      wc.navigationHistory ? wc.navigationHistory.goForward() : wc.goForward();
    }
    return true;
  });
  ipcMain.handle('browser:reload', () => {
    const view = getActiveBrowserView();
    if (view && !view.webContents.isDestroyed()) {
      view.webContents.reload();
    }
    return true;
  });
}

app.setAppUserModelId('com.cardforgestudio.app');

app.whenReady().then(async () => {
  const libraryDir = resolveLibraryDir();
  const seedDir = resolveSeedDir();

  store = new LibraryStore(libraryDir, seedDir);
  batchTrash = new BatchTrashStore({
    defaultDir: path.join(libraryDir, 'batch-trash'),
    getConfiguredDir: () => store.getSettings().trashDirectory,
  });
  try {
    batchTrash.purgeExpired();
  } catch {}
  pngCache = new CardPngCache(path.join(libraryDir, 'png-cache'));
  try {
    const localIds = store.readIndex().cards.map((c) => c.id);
    pngCache.pruneMissing(localIds, { idPrefix: 'card_' });
  } catch {}
  cloudSync = new CloudSyncService({
    rootDir: libraryDir,
    store,
    safeStorage,
    nativeImage,
    appVersion: app.getVersion(),
    onLibraryChanged: () => mainWindow?.webContents.send('library:changed'),
    onAuthChanged: (auth) => mainWindow?.webContents.send('cloud:authChanged', auth),
    onPresenceChanged: (presence) => mainWindow?.webContents.send('cloud:presenceChanged', presence),
    onCardsDeleted: (deletedIds) => {
      if (pngCache && Array.isArray(deletedIds) && deletedIds.length) {
        pngCache.remove(deletedIds);
        mainWindow?.webContents.send('cards:pngCacheUpdated', {
          removedIds: deletedIds,
          stats: pngCache.stats(),
        });
      }
    },
    onCloudSnapshotSynced: (cloudCardIds) => {
      if (pngCache && Array.isArray(cloudCardIds)) {
        pngCache.pruneMissing(cloudCardIds, { idPrefix: 'ccard_' });
      }
    },
  });
  const initialSettings = store.getSettings();
  editorZoomFactor = clampEditorZoom(initialSettings.editorZoom ?? 1.0);
  browserTabs = Array.isArray(initialSettings.browserTabs) ? initialSettings.browserTabs : [];
  activeBrowserTabId = initialSettings.activeBrowserTabId || browserTabs[0]?.id || null;

  const started = await startLocalApi({
    store,
    cloudSync,
    batchTrash,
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
  apiToken = started.apiToken;

  writePointerFile(libraryDir, apiPort, apiToken);
  installAppPermissionPolicies();
  const updater = app.isPackaged && process.platform === 'win32' ? require('electron-updater').autoUpdater : null;
  const portable = Boolean(process.env.PORTABLE_EXECUTABLE_FILE || process.env.PORTABLE_EXECUTABLE_DIR);
  // A portable-only electron-builder run omits app-update.yml.
  if (updater && portable) updater.setFeedURL(updateRepository);
  const updates = new AppUpdates(updater, portable, (state) => mainWindow?.webContents.send('updates:state', state));
  registerIpc(updates);
  createWindow();
  cloudSync.init().catch(() => {});
  const purgeTrashIfExpired = () => {
    try {
      const res = batchTrash?.purgeExpired();
      if (res?.purgedCount > 0) {
        mainWindow?.webContents.send('library:changed');
      }
    } catch {}
  };
  const trashPurgeTimer = setInterval(purgeTrashIfExpired, 60 * 60 * 1000);
  powerMonitor.on('resume', () => {
    purgeTrashIfExpired();
    cloudSync?.syncSilently({ force: true, resubscribe: true }).catch(() => {});
  });
  app.once('before-quit', () => {
    clearInterval(trashPurgeTimer);
    prewarmPaused = true;
    prewarmQueue = [];
    pngWorker?.dispose();
    cloudSync?.dispose();
  });
  if (updater) {
    const check = () => updates.checkAutomatically();
    const firstCheck = setTimeout(check, 4000);
    const periodicCheck = setInterval(check, 5 * 60 * 1000);
    powerMonitor.on('resume', check);
    app.once('before-quit', () => {
      powerMonitor.off('resume', check);
      clearTimeout(firstCheck);
      clearInterval(periodicCheck);
    });
  }
});

app.on('window-all-closed', () => {
  if (apiServer) {
    try { apiServer.close(); } catch {}
  }
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
