const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cardForge', {
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  updateAction: (action) => ipcRenderer.invoke('updates:action', action),
  onUpdateState: (cb) => {
    const listener = (_evt, state) => cb(state);
    ipcRenderer.on('updates:state', listener);
    return () => ipcRenderer.removeListener('updates:state', listener);
  },
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
  openLibraryFolder: () => ipcRenderer.invoke('app:openLibraryFolder'),

  // Window controls
  minimizeWindow: () => ipcRenderer.invoke('window:minimize'),
  toggleMaximizeWindow: () => ipcRenderer.invoke('window:toggleMaximize'),
  closeWindow: () => ipcRenderer.invoke('window:close'),
  isWindowMaximized: () => ipcRenderer.invoke('window:isMaximized'),
  onWindowMaximizedChanged: (cb) => {
    const listener = (_evt, isMax) => cb(Boolean(isMax));
    ipcRenderer.on('window:maximizedChanged', listener);
    return () => ipcRenderer.removeListener('window:maximizedChanged', listener);
  },

  // Batches
  listBatches: () => ipcRenderer.invoke('batches:list'),
  createBatch: (payload) => ipcRenderer.invoke('batches:create', payload),
  updateBatch: (id, patch) => ipcRenderer.invoke('batches:update', id, patch),
  deleteBatch: (id) => ipcRenderer.invoke('batches:delete', id),

  // Cards
  listCards: (filters) => ipcRenderer.invoke('cards:list', filters),
  getCard: (id) => ipcRenderer.invoke('cards:get', id),
  createCard: (spec) => ipcRenderer.invoke('cards:create', spec),
  moveCards: (ids, targetBatchId, sourceBatchId) => ipcRenderer.invoke('cards:move', ids, targetBatchId, sourceBatchId),
  updateCard: (id, patch) => ipcRenderer.invoke('cards:update', id, patch),
  setPrintType: (id, value) => ipcRenderer.invoke('cards:setPrintType', id, value),
  duplicateCard: (id, targetBatchId) => ipcRenderer.invoke('cards:duplicate', id, targetBatchId),
  deleteCard: (id) => ipcRenderer.invoke('cards:delete', id),
  deleteCards: (ids, batchId) => ipcRenderer.invoke('cards:deleteSelected', ids, batchId),

  // File pickers & Import/Export
  onSelectForDownload: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('library:selectForDownload', listener);
    return () => ipcRenderer.removeListener('library:selectForDownload', listener);
  },
  chooseDownloadDirectory: () => ipcRenderer.invoke('settings:chooseDownloadDirectory'),
  saveLibraryFilters: (filters) => ipcRenderer.invoke('settings:saveLibraryFilters', filters),
  pickArtFile: () => ipcRenderer.invoke('dialog:pickArt'),
  importCardConjurer: (batchId) => ipcRenderer.invoke('dialog:importCardConjurer', batchId),
  exportBatchBundle: (batchId) => ipcRenderer.invoke('dialog:exportBatchBundle', batchId),
  exportCardBundle: (cardId) => ipcRenderer.invoke('dialog:exportCardBundle', cardId),
  downloadCardImages: (ids, format) => ipcRenderer.invoke('dialog:downloadCardImages', ids, format),
  onDownloadProgress: (cb) => {
    const listener = (_evt, progress) => cb(progress);
    ipcRenderer.on('cards:downloadProgress', listener);
    return () => ipcRenderer.removeListener('cards:downloadProgress', listener);
  },

  // Live CardConjurer Editor bridge
  setEditorVisible: (visible) => ipcRenderer.invoke('editor:setVisible', visible),
  openCardInEditor: (cardId) => ipcRenderer.invoke('editor:openCard', cardId),
  saveFromEditor: (opts) => ipcRenderer.invoke('editor:saveCurrent', opts),
  exportPngFromEditor: () => ipcRenderer.invoke('editor:exportPng'),
  reloadEditor: () => ipcRenderer.invoke('editor:reload'),
  resetEditorBlank: () => ipcRenderer.invoke('editor:resetBlank'),
  fitEditorArt: () => ipcRenderer.invoke('editor:fitArt'),
  undoEditor: () => ipcRenderer.invoke('editor:undo'),
  redoEditor: () => ipcRenderer.invoke('editor:redo'),
  getEditorHistoryState: () => ipcRenderer.invoke('editor:getHistoryState'),
  getEditorZoom: () => ipcRenderer.invoke('editor:getZoom'),
  setEditorZoom: (factor) => ipcRenderer.invoke('editor:setZoom', factor),
  stepEditorZoom: (direction) => ipcRenderer.invoke('editor:zoomStep', direction),

  // Embedded Multi-Tab Persistent Browser
  setBrowserVisible: (visible) => ipcRenderer.invoke('browser:setVisible', visible),
  browserGetState: () => ipcRenderer.invoke('browser:getState'),
  browserNewTab: (url) => ipcRenderer.invoke('browser:newTab', url),
  browserSelectTab: (tabId) => ipcRenderer.invoke('browser:selectTab', tabId),
  browserCloseTab: (tabId) => ipcRenderer.invoke('browser:closeTab', tabId),
  browserNavigate: (url) => ipcRenderer.invoke('browser:navigate', url),
  browserBack: () => ipcRenderer.invoke('browser:back'),
  browserForward: () => ipcRenderer.invoke('browser:forward'),
  browserReload: () => ipcRenderer.invoke('browser:reload'),

  // Push events from main process (e.g. external AI / CLI updated the library)
  onBrowserState: (cb) => {
    const listener = (_evt, payload) => cb(payload);
    ipcRenderer.on('browser:state', listener);
    return () => ipcRenderer.removeListener('browser:state', listener);
  },
  onLibraryChanged: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('library:changed', listener);
    return () => ipcRenderer.removeListener('library:changed', listener);
  },
  onEditorCardChanged: (cb) => {
    const listener = (_evt, payload) => cb(payload);
    ipcRenderer.on('editor:cardChanged', listener);
    return () => ipcRenderer.removeListener('editor:cardChanged', listener);
  },
  onEditorStatus: (cb) => {
    const listener = (_evt, payload) => cb(payload);
    ipcRenderer.on('editor:status', listener);
    return () => ipcRenderer.removeListener('editor:status', listener);
  },
  onEditorZoomChanged: (cb) => {
    const listener = (_evt, payload) => cb(payload);
    ipcRenderer.on('editor:zoomChanged', listener);
    return () => ipcRenderer.removeListener('editor:zoomChanged', listener);
  },
  onEditorSaveShortcut: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('editor:saveShortcut', listener);
    return () => ipcRenderer.removeListener('editor:saveShortcut', listener);
  },
  onEditorHistoryState: (cb) => {
    const listener = (_evt, payload) => cb(payload);
    ipcRenderer.on('editor:historyState', listener);
    return () => ipcRenderer.removeListener('editor:historyState', listener);
  },
});
