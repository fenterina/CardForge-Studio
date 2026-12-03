const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('cardForge', {
  getAppInfo: () => ipcRenderer.invoke('app:info'),
  openExternal: (url) => ipcRenderer.invoke('app:openExternal', url),
  openLibraryFolder: () => ipcRenderer.invoke('app:openLibraryFolder'),

  // Batches
  listBatches: () => ipcRenderer.invoke('batches:list'),
  createBatch: (payload) => ipcRenderer.invoke('batches:create', payload),
  updateBatch: (id, patch) => ipcRenderer.invoke('batches:update', id, patch),
  deleteBatch: (id) => ipcRenderer.invoke('batches:delete', id),

  // Cards
  listCards: (filters) => ipcRenderer.invoke('cards:list', filters),
  getCard: (id) => ipcRenderer.invoke('cards:get', id),
  createCard: (spec) => ipcRenderer.invoke('cards:create', spec),
  updateCard: (id, patch) => ipcRenderer.invoke('cards:update', id, patch),
  duplicateCard: (id, targetBatchId) => ipcRenderer.invoke('cards:duplicate', id, targetBatchId),
  deleteCard: (id) => ipcRenderer.invoke('cards:delete', id),

  // File pickers & Import/Export
  pickArtFile: () => ipcRenderer.invoke('dialog:pickArt'),
  importCardConjurer: (batchId) => ipcRenderer.invoke('dialog:importCardConjurer', batchId),
  exportBatchBundle: (batchId) => ipcRenderer.invoke('dialog:exportBatchBundle', batchId),
  exportCardBundle: (cardId) => ipcRenderer.invoke('dialog:exportCardBundle', cardId),

  // Live CardConjurer Editor bridge
  setEditorVisible: (visible) => ipcRenderer.invoke('editor:setVisible', visible),
  openCardInEditor: (cardId) => ipcRenderer.invoke('editor:openCard', cardId),
  saveFromEditor: (opts) => ipcRenderer.invoke('editor:saveCurrent', opts),
  exportPngFromEditor: () => ipcRenderer.invoke('editor:exportPng'),
  reloadEditor: () => ipcRenderer.invoke('editor:reload'),
  resetEditorBlank: () => ipcRenderer.invoke('editor:resetBlank'),
  fitEditorArt: () => ipcRenderer.invoke('editor:fitArt'),

  // Embedded Sheets / Web Browser Tab
  setBrowserVisible: (visible) => ipcRenderer.invoke('browser:setVisible', visible),
  browserNavigate: (url) => ipcRenderer.invoke('browser:navigate', url),
  browserBack: () => ipcRenderer.invoke('browser:back'),
  browserForward: () => ipcRenderer.invoke('browser:forward'),
  browserReload: () => ipcRenderer.invoke('browser:reload'),
  browserGetSettings: () => ipcRenderer.invoke('browser:getSettings'),
  browserAddBookmark: (payload) => ipcRenderer.invoke('browser:addBookmark', payload),
  browserRemoveBookmark: (id) => ipcRenderer.invoke('browser:removeBookmark', id),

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
});
