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
  onWindowFocusChanged: (cb) => {
    const listener = (_evt, focused) => cb(Boolean(focused));
    ipcRenderer.on('window:focusChanged', listener);
    return () => ipcRenderer.removeListener('window:focusChanged', listener);
  },

  // Spaces & Cloud Sync
  listSpaces: () => ipcRenderer.invoke('spaces:list'),
  createSpace: (payload) => ipcRenderer.invoke('spaces:create', payload),
  updateSpace: (id, patch) => ipcRenderer.invoke('spaces:update', id, patch),
  deleteSpace: (id) => ipcRenderer.invoke('spaces:delete', id),
  leaveSpace: (id) => ipcRenderer.invoke('spaces:leave', id),
  joinSpaceByCode: (code) => ipcRenderer.invoke('spaces:joinByCode', code),
  regenerateSpaceInviteCode: (id) => ipcRenderer.invoke('spaces:regenerateInviteCode', id),
  getSpaceMembers: (id) => ipcRenderer.invoke('spaces:getMembers', id),
  updateSpaceMemberRole: (spaceId, userId, role) => ipcRenderer.invoke('spaces:updateMemberRole', spaceId, userId, role),
  removeSpaceMember: (spaceId, userId) => ipcRenderer.invoke('spaces:removeMember', spaceId, userId),
  moveBatchToSpace: (batchId, targetSpaceId) => ipcRenderer.invoke('batches:moveToSpace', batchId, targetSpaceId),

  cloudGetAuthState: () => ipcRenderer.invoke('cloud:getAuthState'),
  cloudSignIn: (creds) => ipcRenderer.invoke('cloud:signIn', creds),
  cloudSignUp: (creds) => ipcRenderer.invoke('cloud:signUp', creds),
  cloudVerifySignupCode: (payload) => ipcRenderer.invoke('cloud:verifySignupCode', payload),
  cloudResendSignupCode: (payload) => ipcRenderer.invoke('cloud:resendSignupCode', payload),
  cloudSignOut: () => ipcRenderer.invoke('cloud:signOut'),
  cloudUpdateDisplayName: (name) => ipcRenderer.invoke('cloud:updateDisplayName', name),
  cloudSetR2WorkerUrl: (url) => ipcRenderer.invoke('cloud:setR2WorkerUrl', url),
  cloudSyncNow: () => ipcRenderer.invoke('cloud:syncNow'),
  cloudSetOnline: (isOnline) => ipcRenderer.invoke('cloud:setOnline', Boolean(isOnline)),
  cloudGetPresence: () => ipcRenderer.invoke('cloud:getPresence'),
  onCloudAuthChanged: (cb) => {
    const listener = (_evt, auth) => cb(auth);
    ipcRenderer.on('cloud:authChanged', listener);
    return () => ipcRenderer.removeListener('cloud:authChanged', listener);
  },
  onCloudPresenceChanged: (cb) => {
    const listener = (_evt, presence) => cb(presence);
    ipcRenderer.on('cloud:presenceChanged', listener);
    return () => ipcRenderer.removeListener('cloud:presenceChanged', listener);
  },
  onBatchSyncProgress: (cb) => {
    const listener = (_evt, progress) => cb(progress);
    ipcRenderer.on('batches:syncProgress', listener);
    return () => ipcRenderer.removeListener('batches:syncProgress', listener);
  },

  // Batches
  listBatches: () => ipcRenderer.invoke('batches:list'),
  reorderBatches: (spaceId, orderedIds) => ipcRenderer.invoke('batches:reorder', { spaceId, orderedIds }),
  createBatch: (payload) => ipcRenderer.invoke('batches:create', payload),
  updateBatch: (id, patch) => ipcRenderer.invoke('batches:update', id, patch),
  deleteBatch: (id) => ipcRenderer.invoke('batches:delete', id),

  // Batch Trash (Local 7-Day Archive)
  listTrashBatches: () => ipcRenderer.invoke('trash:list'),
  getTrashBatch: (trashId) => ipcRenderer.invoke('trash:getBatch', trashId),
  restoreTrashBatch: (trashId, targetSpaceId) => ipcRenderer.invoke('trash:restore', trashId, targetSpaceId),
  deleteTrashBatchPermanently: (trashId) => ipcRenderer.invoke('trash:deletePermanently', trashId),
  emptyBatchTrash: () => ipcRenderer.invoke('trash:empty'),
  openTrashFolder: () => ipcRenderer.invoke('trash:openFolder'),

  // Cards
  listCards: (filters) => ipcRenderer.invoke('cards:list', filters),
  reorderCards: (batchId, orderedIds, sort) => ipcRenderer.invoke('cards:reorder', { batchId, orderedIds, sort }),
  createCard: (spec) => ipcRenderer.invoke('cards:create', spec),
  moveCards: (ids, targetBatchId, sourceBatchId) => ipcRenderer.invoke('cards:move', ids, targetBatchId, sourceBatchId),
  updateCard: (id, patch) => ipcRenderer.invoke('cards:update', id, patch),
  setPrintType: (id, value) => ipcRenderer.invoke('cards:setPrintType', id, value),
  duplicateCard: (id, targetBatchId) => ipcRenderer.invoke('cards:duplicate', id, targetBatchId),
  deleteCard: (id) => ipcRenderer.invoke('cards:delete', id),
  deleteCards: (ids, batchId) => ipcRenderer.invoke('cards:deleteSelected', ids, batchId),

  // File pickers & Import/Export
  onShowDialog: (cb) => {
    const listener = (_evt, spec) => cb(spec);
    ipcRenderer.on('ui:showDialog', listener);
    return () => ipcRenderer.removeListener('ui:showDialog', listener);
  },
  respondDialog: (requestId, value) => ipcRenderer.invoke('ui:dialogResponse', { requestId, value }),
  onSelectForDownload: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('library:selectForDownload', listener);
    return () => ipcRenderer.removeListener('library:selectForDownload', listener);
  },
  chooseDownloadDirectory: () => ipcRenderer.invoke('settings:chooseDownloadDirectory'),
  chooseTrashDirectory: () => ipcRenderer.invoke('settings:chooseTrashDirectory'),
  resetTrashDirectory: () => ipcRenderer.invoke('settings:resetTrashDirectory'),
  saveLibraryFilters: (filters) => ipcRenderer.invoke('settings:saveLibraryFilters', filters),
  getPngCacheStats: () => ipcRenderer.invoke('settings:getPngCacheStats'),
  clearPngCache: () => ipcRenderer.invoke('settings:clearPngCache'),
  pickArtFile: () => ipcRenderer.invoke('dialog:pickArt'),
  importCardConjurer: (batchId) => ipcRenderer.invoke('dialog:importCardConjurer', batchId),
  exportBatchBundle: (batchId) => ipcRenderer.invoke('dialog:exportBatchBundle', batchId),
  downloadCardImages: (ids, format) => ipcRenderer.invoke('dialog:downloadCardImages', ids, format),
  getPngCacheStatus: (ids) => ipcRenderer.invoke('cards:getPngCacheStatus', ids),
  prewarmPngs: (ids) => ipcRenderer.invoke('cards:prewarmPngs', ids),
  prioritizePng: (cardId) => ipcRenderer.send('cards:prioritizePng', cardId),
  preparePngs: (ids) => ipcRenderer.invoke('cards:preparePngs', ids),
  copyCardImage: (cardId) => ipcRenderer.invoke('cards:copyImage', cardId),
  startCardFileDrag: (ids) => ipcRenderer.send('cards:startFileDrag', ids),
  onDownloadProgress: (cb) => {
    const listener = (_evt, progress) => cb(progress);
    ipcRenderer.on('cards:downloadProgress', listener);
    return () => ipcRenderer.removeListener('cards:downloadProgress', listener);
  },
  onPngProgress: (cb) => {
    const listener = (_evt, progress) => cb(progress);
    ipcRenderer.on('cards:pngProgress', listener);
    return () => ipcRenderer.removeListener('cards:pngProgress', listener);
  },
  onPngPrewarmActive: (cb) => {
    const listener = (_evt, payload) => cb(payload);
    ipcRenderer.on('cards:pngPrewarmActive', listener);
    return () => ipcRenderer.removeListener('cards:pngPrewarmActive', listener);
  },
  onPngCacheUpdated: (cb) => {
    const listener = (_evt, payload) => cb(payload);
    ipcRenderer.on('cards:pngCacheUpdated', listener);
    return () => ipcRenderer.removeListener('cards:pngCacheUpdated', listener);
  },
  onFileDragEnded: (cb) => {
    const listener = () => cb();
    ipcRenderer.on('cards:fileDragEnded', listener);
    return () => ipcRenderer.removeListener('cards:fileDragEnded', listener);
  },

  // Live CardConjurer Editor bridge
  setEditorVisible: (visible) => ipcRenderer.invoke('editor:setVisible', visible),
  captureEditorPreview: () => ipcRenderer.invoke('editor:capturePreview'),
  openCardInEditor: (cardId) => ipcRenderer.invoke('editor:openCard', cardId),
  saveFromEditor: (opts) => ipcRenderer.invoke('editor:saveCurrent', opts),
  reloadEditor: () => ipcRenderer.invoke('editor:reload'),
  resetEditorBlank: () => ipcRenderer.invoke('editor:resetBlank'),
  undoEditor: () => ipcRenderer.invoke('editor:undo'),
  redoEditor: () => ipcRenderer.invoke('editor:redo'),
  getEditorHistoryState: () => ipcRenderer.invoke('editor:getHistoryState'),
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
