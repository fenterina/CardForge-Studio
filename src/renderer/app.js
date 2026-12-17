const api = window.cardForge;

const state = {
  view: 'library', // 'library' | 'editor' | 'browser'
  selectedBatchId: 'all',
  selectedSpaceId: null,
  search: '',
  spaces: [],
  collapsedSpaces: new Set(JSON.parse(localStorage.getItem('cf_collapsed_spaces') || '[]')),
  batches: [],
  cards: [],
  trashBatches: [],
  trashDirectory: '',
  trashDirectoryIsCustom: false,
  trashRetentionDays: 7,
  selectedTrashId: null,
  activeTrashBatch: null,
  selectedCards: new Set(),
  selectionMode: false,
  selectionBusy: false,
  selectionProgress: '',
  cachedPngIds: new Set(),
  preparingPngIds: new Set(),
  prewarmingCardId: null,
  hoveredCardId: null,
  browserTabs: [],
  activeBrowserTabId: null,
  currentBrowserUrl: 'https://www.google.com/',
  activeCardId: null,
  editorLoading: false,
  editorSaving: false,
  appInfo: null,
  cloudAuth: { signedIn: false, connected: false, user: null, r2WorkerUrl: '', mediaProvider: 'Supabase Storage' },
  authLoaded: false,
  pendingAuthAction: null,
  presenceByCard: {},
  modalOpenCount: 0,
  openBatchMenuId: null,
  openSpaceMenuId: null,
  shareSpaceId: null,
  authMode: 'signin',
};

// Elements
const els = {
  tabLibrary: document.getElementById('tab-library'),
  tabEditor: document.getElementById('tab-editor'),
  tabBrowser: document.getElementById('tab-browser'),
  browserTabCount: document.getElementById('browser-tab-count'),
  btnTopbarNewTab: document.getElementById('btn-topbar-new-tab'),
  activeCardPill: document.getElementById('active-card-pill'),
  libraryActions: document.getElementById('library-actions'),
  editorActions: document.getElementById('editor-actions'),
  btnEditorUndo: document.getElementById('btn-editor-undo'),
  btnEditorRedo: document.getElementById('btn-editor-redo'),
  btnEditorBlank: document.getElementById('btn-editor-blank'),
  btnEditorSave: document.getElementById('btn-editor-save'),
  batchMenu: document.getElementById('batch-menu'),
  spaceMenu: document.getElementById('space-menu'),
  btnWinMin: document.getElementById('btn-win-min'),
  btnWinMax: document.getElementById('btn-win-max'),
  btnWinClose: document.getElementById('btn-win-close'),
  iconWinMax: document.getElementById('icon-win-max'),
  iconWinRestore: document.getElementById('icon-win-restore'),

  viewLibrary: document.getElementById('view-library'),
  viewEditorBackdrop: document.getElementById('view-editor-backdrop'),
  editorFreezeFrame: document.getElementById('editor-freeze-frame'),
  editorLoading: document.getElementById('editor-loading'),
  viewBrowser: document.getElementById('view-browser'),

  browserTabsStrip: document.getElementById('browser-tabs-strip'),
  btnBrowserNewTab: document.getElementById('btn-browser-new-tab'),
  btnBrowserBack: document.getElementById('btn-browser-back'),
  btnBrowserForward: document.getElementById('btn-browser-forward'),
  btnBrowserReload: document.getElementById('btn-browser-reload'),
  btnBrowserExternal: document.getElementById('btn-browser-external'),
  formBrowserUrl: document.getElementById('form-browser-url'),
  browserUrlInput: document.getElementById('browser-url-input'),

  batchAllBtn: document.getElementById('batch-all-btn'),
  countAll: document.getElementById('count-all'),
  btnBatchTrash: document.getElementById('btn-batch-trash'),
  countTrash: document.getElementById('count-trash'),
  batchList: document.getElementById('batch-list'),
  btnNewSpace: document.getElementById('btn-new-space'),
  btnJoinSpace: document.getElementById('btn-join-space'),
  btnCloudAccount: document.getElementById('btn-cloud-account'),
  accountStatusDot: document.getElementById('account-status-dot'),
  accountBtnLabel: document.getElementById('account-btn-label'),
  currentBatchTitle: document.getElementById('current-batch-title'),
  currentBatchDesc: document.getElementById('current-batch-desc'),

  searchInput: document.getElementById('search-input'),
  filterPanel: document.getElementById('library-filters'),
  filterCount: document.getElementById('filter-count'),
  resetFilters: document.getElementById('reset-filters'),
  filterStyle: document.getElementById('filter-style'),
  filterStatus: document.getElementById('filter-status'),
  filterPrintType: document.getElementById('filter-print-type'),
  sortCards: document.getElementById('sort-cards'),
  selectionBar: document.getElementById('selection-bar'),
  moveToBatch: document.getElementById('move-to-batch'),
  selectCards: document.getElementById('btn-select-cards'),
  selectAll: document.getElementById('select-all-cards'),
  selectionCount: document.getElementById('selection-count'),
  copySelected: document.getElementById('btn-copy-selected'),
  dragSelected: document.getElementById('btn-drag-selected'),
  dragSelectedLabel: document.getElementById('drag-selected-label'),
  downloadFormat: document.getElementById('download-format'),
  downloadSelected: document.getElementById('btn-download-selected'),
  deleteSelected: document.getElementById('btn-delete-selected'),
  cardsGrid: document.getElementById('cards-grid'),
  sortControls: document.querySelector('.sort-controls'),
  trashToolbarActions: document.getElementById('trash-toolbar-actions'),
  btnTrashBack: document.getElementById('btn-trash-back'),
  btnTrashOpenFolder: document.getElementById('btn-trash-open-folder'),
  btnTrashEmpty: document.getElementById('btn-trash-empty'),
  trashView: document.getElementById('trash-view'),
  trashBannerPath: document.getElementById('trash-banner-path'),
  btnTrashChangeFolder: document.getElementById('btn-trash-change-folder'),
  trashDetailBar: document.getElementById('trash-detail-bar'),
  trashDetailMeta: document.getElementById('trash-detail-meta'),
  btnTrashDetailRestore: document.getElementById('btn-trash-detail-restore'),
  btnTrashDetailDelete: document.getElementById('btn-trash-detail-delete'),
  trashBatchesGrid: document.getElementById('trash-batches-grid'),
  trashCardsGrid: document.getElementById('trash-cards-grid'),
  trashEmptyState: document.getElementById('trash-empty-state'),
  btnTrashEmptyOpen: document.getElementById('btn-trash-empty-open'),
  btnTrashEmptyChange: document.getElementById('btn-trash-empty-change'),
  emptyState: document.getElementById('empty-state'),
  offlineState: document.getElementById('offline-state'),
  offlineStateTitle: document.getElementById('offline-state-title'),
  offlineStateText: document.getElementById('offline-state-text'),
  btnOfflineRetry: document.getElementById('btn-offline-retry'),

  modalNewCard: document.getElementById('modal-new-card'),
  formNewCard: document.getElementById('form-new-card'),
  detailsDialog: document.getElementById('card-details-dialog'),
  settingsDialog: document.getElementById('settings-dialog'),
  detailsForm: document.getElementById('form-card-details'),
  newCardBatch: document.getElementById('new-card-batch'),
  newCardArtPath: document.getElementById('new-card-art-path'),

  modalBatch: document.getElementById('modal-batch'),
  modalBatchTitle: document.getElementById('modal-batch-title'),
  formBatch: document.getElementById('form-batch'),

  modalSpace: document.getElementById('modal-space'),
  modalSpaceTitle: document.getElementById('modal-space-title'),
  formSpace: document.getElementById('form-space'),
  modalJoinSpace: document.getElementById('modal-join-space'),
  formJoinSpace: document.getElementById('form-join-space'),
  modalShareSpace: document.getElementById('modal-share-space'),
  modalAccount: document.getElementById('modal-account'),
  formAuth: document.getElementById('form-auth'),
  formProfile: document.getElementById('form-profile'),

  modalApi: document.getElementById('modal-api'),
  infoApiUrl: document.getElementById('info-api-url'),
  infoLibraryDir: document.getElementById('info-library-dir'),

  toast: document.getElementById('toast'),
};

let toastTimer = null;
function showToast(msg, duration = 2800) {
  els.toast.textContent = msg;
  els.toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    els.toast.hidden = true;
  }, duration);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function styleLabel(style) {
  if (style === 'borderless') return 'Borderless';
  if (style === 'fullart') return 'Full-Art';
  return 'Standard';
}

function formatCardDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

// ---- View Switching & Native WebContentsView Sync ----

let nativeViewSyncSeq = 0;

function hideEditorFreezeFrame() {
  if (els.editorFreezeFrame) {
    els.editorFreezeFrame.hidden = true;
    els.editorFreezeFrame.removeAttribute('src');
  }
  if (els.editorLoading) els.editorLoading.hidden = false;
}

async function syncNativeViews() {
  const seq = ++nativeViewSyncSeq;
  const noModal = state.modalOpenCount === 0;
  const wantEditor = state.view === 'editor' && noModal;
  const wantBrowser = state.view === 'browser' && noModal;

  if (state.view === 'editor' && !noModal && els.editorFreezeFrame && els.editorFreezeFrame.hidden) {
    try {
      const previewUrl = await api.captureEditorPreview();
      if (seq !== nativeViewSyncSeq) return;
      if (previewUrl) {
        els.editorFreezeFrame.src = previewUrl;
        els.editorFreezeFrame.hidden = false;
        if (els.editorLoading) els.editorLoading.hidden = true;
        await els.editorFreezeFrame.decode().catch(() => {});
        if (seq !== nativeViewSyncSeq) return;
      }
    } catch {}
  }

  await api.setEditorVisible(wantEditor);
  if (seq !== nativeViewSyncSeq) return;
  if (wantEditor || state.view !== 'editor') {
    hideEditorFreezeFrame();
  }
  await api.setBrowserVisible(wantBrowser);
}

function isSignedInForEditor() {
  return Boolean(state.cloudAuth?.signedIn || state.cloudAuth?.hasPersistedSession);
}

async function ensureAuthStateLoaded() {
  if (state.authLoaded) return state.cloudAuth;
  try {
    const auth = await api.cloudGetAuthState();
    if (auth) renderCloudAccountUi(auth);
  } catch {}
  return state.cloudAuth;
}

async function requireSignedInForEditor(action, message) {
  await ensureAuthStateLoaded();
  if (isSignedInForEditor()) return true;
  state.pendingAuthAction = action || null;
  openAccountModal('signin', {
    gateMessage: message || 'Sign in or create a free account to open the Card Editor.',
  });
  return false;
}

async function resumePendingAuthAction() {
  const action = state.pendingAuthAction;
  state.pendingAuthAction = null;
  if (!action || !isSignedInForEditor()) return;
  if (action.type === 'editor') {
    await switchView('editor');
  } else if (action.type === 'openCard' && action.cardId) {
    await openCard(action.cardId);
  } else if (action.type === 'newCard') {
    await openNewCardModal();
  }
}

async function switchView(view) {
  if (view === 'editor') {
    const allowed = await requireSignedInForEditor(
      { type: 'editor' },
      'Sign in or create a free account to open the Card Editor.'
    );
    if (!allowed) return;
  }
  closeBatchMenu();
  state.view = view;
  const isLib = view === 'library';
  const isEditor = view === 'editor';
  const isBrowser = view === 'browser';

  els.tabLibrary.classList.toggle('is-active', isLib);
  els.tabLibrary.setAttribute('aria-selected', String(isLib));
  els.tabEditor.classList.toggle('is-active', isEditor);
  els.tabEditor.setAttribute('aria-selected', String(isEditor));
  els.tabBrowser.classList.toggle('is-active', isBrowser);
  els.tabBrowser.setAttribute('aria-selected', String(isBrowser));

  els.libraryActions.hidden = !isLib;
  els.editorActions.hidden = !isEditor;
  els.viewLibrary.hidden = !isLib;
  els.viewEditorBackdrop.hidden = !isEditor;
  els.viewBrowser.hidden = !isBrowser;

  await syncNativeViews();
  if (isLib) {
    await refreshData();
  }
}

function openModal(id) {
  const el = document.getElementById(id);
  if (!el || !el.hidden) return;
  el.hidden = false;
  state.modalOpenCount += 1;
  syncNativeViews();
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (!el || el.hidden) return;
  el.hidden = true;
  state.modalOpenCount = Math.max(0, state.modalOpenCount - 1);
  if ((id === 'modal-account' || id === 'modal-verify-email') && !state.transitioningAuthModal && !isSignedInForEditor()) {
    state.pendingAuthAction = null;
  }
  if (id === 'modal-account-created' && state.pendingAuthAction && isSignedInForEditor()) {
    resumePendingAuthAction();
  }
  syncNativeViews();
}

// ---- Centered Transfer Progress Overlay ----
const syncProgressOverlayEl = document.getElementById('sync-progress-overlay');
const syncProgressTitleEl = document.getElementById('sync-progress-title');
const syncProgressPctEl = document.getElementById('sync-progress-pct');
const syncProgressBarEl = document.getElementById('sync-progress-bar');
const syncProgressFillEl = document.getElementById('sync-progress-fill');
const syncProgressSubEl = document.getElementById('sync-progress-sub');
let syncProgressOpen = false;

function showSyncProgress({ title = 'Syncing…', destination = '', current = 0, total = 0, stage = '' } = {}) {
  if (!syncProgressOverlayEl) return;
  if (!syncProgressOpen) {
    syncProgressOpen = true;
    syncProgressOverlayEl.hidden = false;
    state.modalOpenCount += 1;
    syncNativeViews();
  }
  syncProgressTitleEl.textContent = title;
  const hasTotal = Number.isFinite(total) && total > 0;
  const safeCurrent = hasTotal ? Math.min(total, Math.max(0, Number(current) || 0)) : 0;
  if (hasTotal) {
    const pct = Math.min(100, Math.max(0, Math.round((safeCurrent / total) * 100)));
    syncProgressPctEl.textContent = `${pct}%`;
    syncProgressBarEl?.setAttribute('aria-valuenow', String(pct));
    syncProgressFillEl.classList.remove('is-indeterminate');
    syncProgressFillEl.style.width = `${pct}%`;
    if (stage && safeCurrent >= total) {
      syncProgressSubEl.textContent = destination ? `${stage} (${destination})` : stage;
    } else {
      const prefix = stage ? `${stage.replace(/…$/, '')} · ` : '';
      const destSuffix = destination ? ` → ${destination}` : '';
      syncProgressSubEl.textContent = `${prefix}${safeCurrent} of ${total} card${total === 1 ? '' : 's'}${destSuffix}`;
    }
  } else {
    syncProgressPctEl.textContent = '…';
    syncProgressBarEl?.setAttribute('aria-valuenow', '0');
    syncProgressFillEl.style.width = '';
    syncProgressFillEl.classList.add('is-indeterminate');
    const base = stage || 'Preparing cards…';
    syncProgressSubEl.textContent = destination ? `${base} (${destination})` : base;
  }
}

function hideSyncProgress() {
  if (!syncProgressOpen || !syncProgressOverlayEl) return;
  syncProgressOpen = false;
  syncProgressOverlayEl.hidden = true;
  state.modalOpenCount = Math.max(0, state.modalOpenCount - 1);
  syncNativeViews();
}

// ---- Unified Antigravity Action & Confirm Dialog ----
const actionDialogEl = document.getElementById('action-dialog');
const actionDialogTitleEl = document.getElementById('action-dialog-title');
const actionDialogMsgEl = document.getElementById('action-dialog-message');
const actionDialogDetailEl = document.getElementById('action-dialog-detail');
const actionDialogChoicesEl = document.getElementById('action-dialog-choices');
const actionDialogFooterEl = document.getElementById('action-dialog-footer');
const actionDialogCloseBtn = document.getElementById('action-dialog-close');

let actionDialogQueue = Promise.resolve();
let activeActionDialogResolve = null;

function finishActionDialog(value) {
  const resolve = activeActionDialogResolve;
  if (!resolve) return;
  activeActionDialogResolve = null;
  if (actionDialogEl?.open) {
    actionDialogEl.close();
  }
  state.modalOpenCount = Math.max(0, state.modalOpenCount - 1);
  syncNativeViews();
  resolve(value ?? null);
}

actionDialogCloseBtn?.addEventListener('click', () => finishActionDialog(null));
actionDialogEl?.addEventListener('cancel', (e) => {
  e.preventDefault();
  finishActionDialog(null);
});
actionDialogEl?.addEventListener('click', (e) => {
  if (e.target !== actionDialogEl) return;
  const r = actionDialogEl.getBoundingClientRect();
  const outside = e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  if (outside) finishActionDialog(null);
});

function showActionDialog(spec = {}) {
  const run = () => new Promise((resolve) => {
    if (!actionDialogEl) {
      resolve(null);
      return;
    }
    activeActionDialogResolve = resolve;
    actionDialogTitleEl.textContent = spec.title || 'Confirm';
    actionDialogMsgEl.textContent = spec.message || '';
    actionDialogMsgEl.hidden = !spec.message;

    if (spec.detail) {
      actionDialogDetailEl.textContent = spec.detail;
      actionDialogDetailEl.hidden = false;
    } else {
      actionDialogDetailEl.textContent = '';
      actionDialogDetailEl.hidden = true;
    }

    actionDialogChoicesEl.innerHTML = '';
    if (Array.isArray(spec.choices) && spec.choices.length) {
      for (const ch of spec.choices) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'action-choice-btn';
        btn.innerHTML = `
          ${ch.badge ? `<span class="action-choice-badge">${escapeHtml(ch.badge)}</span>` : ''}
          <span class="action-choice-copy">
            <span class="action-choice-label">${escapeHtml(ch.label || '')}</span>
            ${ch.hint ? `<span class="action-choice-hint">${escapeHtml(ch.hint)}</span>` : ''}
          </span>
          <span class="action-choice-arrow" aria-hidden="true">›</span>
        `;
        btn.addEventListener('click', () => finishActionDialog(ch.id));
        actionDialogChoicesEl.appendChild(btn);
      }
      actionDialogChoicesEl.hidden = false;
    } else {
      actionDialogChoicesEl.hidden = true;
    }

    actionDialogFooterEl.innerHTML = '';
    const buttons = Array.isArray(spec.buttons) && spec.buttons.length
      ? spec.buttons
      : [
          { id: 'cancel', label: 'Cancel', tone: 'secondary' },
          { id: 'confirm', label: 'Confirm', tone: 'primary' },
        ];
    let focusTarget = null;
    for (const b of buttons) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const tone = b.tone === 'danger' ? 'danger' : b.tone === 'primary' ? 'primary' : 'secondary';
      btn.className = `btn-pill btn-pill-${tone}`;
      btn.textContent = b.label || 'OK';
      btn.addEventListener('click', () => finishActionDialog(b.id === 'cancel' ? null : b.id));
      actionDialogFooterEl.appendChild(btn);
      const shouldFocus = spec.defaultButton ? b.id === spec.defaultButton : tone === 'primary' || tone === 'danger';
      if (shouldFocus) focusTarget = btn;
    }

    state.modalOpenCount += 1;
    syncNativeViews();
    actionDialogEl.showModal();
    const firstChoice = actionDialogChoicesEl.querySelector('button');
    (firstChoice || focusTarget || actionDialogFooterEl.querySelector('button'))?.focus();
  });

  const next = actionDialogQueue.then(run, run);
  actionDialogQueue = next.catch(() => {});
  return next;
}

async function confirmAction({ title, message, confirmLabel = 'Delete', cancelLabel = 'Cancel', tone = 'danger' }) {
  const picked = await showActionDialog({
    title,
    message,
    buttons: [
      { id: 'cancel', label: cancelLabel, tone: 'secondary' },
      { id: 'confirm', label: confirmLabel, tone },
    ],
  });
  return picked === 'confirm';
}

api.onShowDialog?.(async ({ requestId, ...spec }) => {
  const value = await showActionDialog(spec);
  await api.respondDialog(requestId, value);
});

// ---- Data Loading & Rendering ----

let refreshVersion = 0;
let displayedBatchId = 'all';
let refreshing = false;
let pendingRefreshAfterReorder = false;

async function refreshData() {
  if (activeCardReorder) {
    pendingRefreshAfterReorder = true;
    return;
  }
  const version = ++refreshVersion;
  const viewKey = state.selectedSpaceId ? `space:${state.selectedSpaceId}` : state.selectedBatchId;
  if (displayedBatchId !== viewKey) {
    state.selectedCards.clear();
    if (!state.selectionBusy) state.selectionMode = false;
    displayedBatchId = viewKey;
  }
  refreshing = true;
  renderSelection();
  try {
    const isTrashView = state.selectedBatchId === '__trash__' && !state.selectedSpaceId;
    const filters = currentLibraryFilters();
    const listQuery = {
      spaceId: state.selectedSpaceId,
      batchId: state.selectedSpaceId ? 'all' : (isTrashView ? 'all' : state.selectedBatchId),
      search: state.search,
      ...filters,
    };
    const needFullPrintCounts = !isTrashView && filters.printType && filters.printType !== 'all';
    const [spaces, batches, trashData, filteredCards, allPrintCards, activeTrashBatch] = await Promise.all([
      api.listSpaces(),
      api.listBatches(),
      api.listTrashBatches ? api.listTrashBatches().catch(() => null) : Promise.resolve(null),
      isTrashView ? Promise.resolve([]) : api.listCards(listQuery),
      needFullPrintCounts ? api.listCards({ ...listQuery, printType: 'all' }) : Promise.resolve(null),
      isTrashView && state.selectedTrashId && api.getTrashBatch
        ? api.getTrashBatch(state.selectedTrashId).catch(() => null)
        : Promise.resolve(null),
    ]);
    if (version !== refreshVersion) return;
    if (trashData) {
      state.trashBatches = Array.isArray(trashData.batches) ? trashData.batches : [];
      state.trashDirectory = trashData.trashDirectory || '';
      state.trashDirectoryIsCustom = Boolean(trashData.trashDirectoryIsCustom);
      state.trashRetentionDays = Number(trashData.retentionDays) || 7;
    }
    if (isTrashView) {
      if (state.selectedTrashId && !activeTrashBatch) {
        state.selectedTrashId = null;
      }
      state.activeTrashBatch = activeTrashBatch || null;
    } else {
      state.selectedTrashId = null;
      state.activeTrashBatch = null;
      // Reset selection if the currently selected batch/space was deleted remotely
      if (state.selectedBatchId !== 'all' && !state.selectedSpaceId && !batches.some((b) => b.id === state.selectedBatchId)) {
        state.selectedBatchId = 'all';
      }
      if (state.selectedSpaceId && !spaces.some((s) => s.id === state.selectedSpaceId)) {
        state.selectedSpaceId = null;
        state.selectedBatchId = 'all';
      }
    }
    state.selectedCards = new Set(filteredCards.filter((card) => state.selectedCards.has(card.id)).map((card) => card.id));
    state.spaces = spaces;
    state.batches = batches;
    state.cards = filteredCards;
    if (!isTrashView) {
      updatePrintTypeFilterCounts(allPrintCards || filteredCards);
    }
    const localCount = batches
      .filter((batch) => batch.kind !== 'cloud')
      .reduce((sum, batch) => sum + (batch.cardCount || 0), 0);
    els.countAll.textContent = String(localCount);
    if (els.countTrash) {
      const trashCount = state.trashBatches.length;
      els.countTrash.textContent = String(trashCount);
      els.countTrash.hidden = trashCount === 0;
    }
    if (els.btnBatchTrash) {
      const n = state.trashBatches.length;
      els.btnBatchTrash.title = n > 0 ? `Batch Trash (${n} deleted batch${n === 1 ? '' : 'es'})` : 'Batch Trash (7-day recovery)';
    }
    renderBatches();
    if (isTrashView) {
      renderTrashView();
    } else {
      if (els.trashView) els.trashView.hidden = true;
      if (els.trashToolbarActions) els.trashToolbarActions.hidden = true;
      if (els.sortControls) els.sortControls.hidden = false;
      els.cardsGrid.hidden = false;
      renderCards();
      syncPngCacheStatus(filteredCards);
    }
  } catch (err) {
    if (version !== refreshVersion) return;
    state.cards = [];
    state.selectedCards.clear();
    renderCards();
    showToast(err.message || 'Could not load cards', 5000);
  } finally {
    if (version === refreshVersion) {
      refreshing = false;
      renderSelection();
    }
  }
}

function saveCollapsedSpaces() {
  try {
    localStorage.setItem('cf_collapsed_spaces', JSON.stringify([...state.collapsedSpaces]));
  } catch {}
}

function isCloudOffline() {
  return !navigator.onLine || Boolean(state.cloudAuth?.offline);
}

function getSelectedCloudOfflineInfo() {
  if (state.selectedSpaceId) {
    const space = state.spaces.find((s) => s.id === state.selectedSpaceId);
    if (space?.kind !== 'cloud') return null;
    if (isCloudOffline() || space.offline) {
      const connecting = navigator.onLine && !state.cloudAuth?.offline && Boolean(space.offline);
      return { name: space.name, isSpace: true, connecting };
    }
    return null;
  }
  if (state.selectedBatchId && state.selectedBatchId !== 'all') {
    const batch = state.batches.find((b) => b.id === state.selectedBatchId);
    if (batch?.kind !== 'cloud') return null;
    const space = state.spaces.find((s) => s.id === batch.spaceId);
    if (isCloudOffline() || batch.offline || space?.offline) {
      const connecting = navigator.onLine && !state.cloudAuth?.offline && Boolean(batch.offline || space?.offline);
      return { name: batch.name, spaceName: space?.name || 'Shared Space', isSpace: false, connecting };
    }
  }
  return null;
}

function renderBatches() {
  const isTrash = !state.selectedSpaceId && state.selectedBatchId === '__trash__';
  els.batchAllBtn.classList.toggle('is-active', state.selectedBatchId === 'all' && !state.selectedSpaceId);
  if (els.btnBatchTrash) {
    els.btnBatchTrash.classList.toggle('is-active', isTrash);
  }
  els.moveToBatch.replaceChildren(new Option('Move to…', ''), ...batchOptions());
  const globalOffline = isCloudOffline();

  els.batchList.innerHTML = state.spaces
    .map((space) => {
      const isCloud = space.kind === 'cloud';
      const spaceOffline = isCloud && (globalOffline || Boolean(space.offline));
      const canEdit = space.role !== 'viewer';
      const collapsed = state.collapsedSpaces.has(space.id);
      const isActiveSpace = state.selectedSpaceId === space.id;
      const spaceMenuOpen = state.openSpaceMenuId === space.id;
      const spaceBatches = state.batches.filter((b) => b.spaceId === space.id);

      const batchesHtml = spaceBatches.length
        ? spaceBatches
            .map((b) => {
              const active = !state.selectedSpaceId && state.selectedBatchId === b.id ? 'is-active' : '';
              const menuOpen = state.openBatchMenuId === b.id ? 'is-menu-open' : '';
              return `
                <div class="batch-row ${active} ${menuOpen}" draggable="true" data-batch-row="${escapeHtml(b.id)}" data-space-id="${escapeHtml(space.id)}" data-batch-kind="${isCloud ? 'cloud' : 'local'}">
                  <button class="batch-item ${active}" data-batch-id="${escapeHtml(b.id)}">
                    <span class="batch-label">${escapeHtml(b.name)}</span>
                    <span class="batch-count">${b.cardCount}</span>
                  </button>
                  <button class="batch-menu-btn" type="button" data-batch-menu="${escapeHtml(b.id)}" title="Batch options" aria-label="Batch options" aria-haspopup="menu" aria-expanded="${state.openBatchMenuId === b.id ? 'true' : 'false'}">
                    <svg width="14" height="14" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                      <circle cx="10" cy="4.5" r="1.4" />
                      <circle cx="10" cy="10" r="1.4" />
                      <circle cx="10" cy="15.5" r="1.4" />
                    </svg>
                  </button>
                </div>
              `;
            })
            .join('')
        : `<div class="space-empty-hint">${isCloud ? 'Drop a batch here to share' : 'No batches yet'}</div>`;

      return `
        <div class="space-group ${isCloud ? 'is-cloud' : 'is-local'} ${collapsed ? 'is-collapsed' : ''}" data-space-group="${escapeHtml(space.id)}" data-space-kind="${isCloud ? 'cloud' : 'local'}">
          <div class="space-header ${isActiveSpace ? 'is-active' : ''} ${spaceMenuOpen ? 'is-menu-open' : ''}">
            <button type="button" class="space-toggle-btn" data-space-toggle="${escapeHtml(space.id)}" title="${escapeHtml(space.description || space.name)}">
              <svg class="space-chevron" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M3 4.5 6 7.5 9 4.5" />
              </svg>
              <span class="space-name">${escapeHtml(space.name)}</span>
              ${isCloud ? `<span class="space-badge ${spaceOffline ? 'is-offline' : ''}">${spaceOffline ? 'Offline' : (space.role === 'viewer' ? 'View' : 'Shared')}</span>` : ''}
            </button>
            ${canEdit ? `<button type="button" class="space-action-btn" data-space-new-batch="${escapeHtml(space.id)}" title="New batch in ${escapeHtml(space.name)}" aria-label="New batch in ${escapeHtml(space.name)}">
              <svg width="13" height="13" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M10 4v12M4 10h12"/></svg>
            </button>` : ''}
            <button type="button" class="space-action-btn" data-space-menu="${escapeHtml(space.id)}" title="Space options" aria-label="Space options" aria-haspopup="menu">
              <svg width="13" height="13" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
                <circle cx="10" cy="4.5" r="1.4" />
                <circle cx="10" cy="10" r="1.4" />
                <circle cx="10" cy="15.5" r="1.4" />
              </svg>
            </button>
          </div>
          <div class="space-batches">${batchesHtml}</div>
        </div>
      `;
    })
    .join('');

  const printSummary = formatPrintTypeSummary();
  const printSuffix = printSummary ? ` · ${printSummary}` : '';

  if (state.selectedSpaceId) {
    const s = state.spaces.find((x) => x.id === state.selectedSpaceId);
    const sOffline = s?.kind === 'cloud' && (globalOffline || Boolean(s.offline));
    els.currentBatchTitle.textContent = s ? s.name : 'Space';
    const baseDesc = s?.kind === 'cloud'
      ? `${s.description ? s.description + ' · ' : ''}Shared Space (${s.role}) · ${sOffline ? 'Offline' : 'Live Sync'}`
      : (s?.description || 'Local Space on this device');
    els.currentBatchDesc.textContent = `${baseDesc}${printSuffix}`;
  } else if (state.selectedBatchId === '__trash__') {
    if (state.activeTrashBatch) {
      els.currentBatchTitle.textContent = `Batch Trash · ${state.activeTrashBatch.name}`;
      els.currentBatchDesc.textContent = `${state.activeTrashBatch.cardCount} card${state.activeTrashBatch.cardCount === 1 ? '' : 's'} · From ${state.activeTrashBatch.sourceSpaceName || 'Library'} · ${formatTrashCountdown(state.activeTrashBatch.msRemaining).label}`;
    } else {
      els.currentBatchTitle.textContent = 'Batch Trash';
      const count = state.trashBatches.length;
      els.currentBatchDesc.textContent = count > 0
        ? `${count} deleted batch${count === 1 ? '' : 'es'} stored locally · Auto-deletes after ${state.trashRetentionDays} days`
        : `Deleted batches are kept locally for ${state.trashRetentionDays} days before permanent removal`;
    }
  } else if (state.selectedBatchId === 'all') {
    els.currentBatchTitle.textContent = 'All Works';
    els.currentBatchDesc.textContent = `Local cards across your device${printSuffix}`;
  } else {
    const b = state.batches.find((x) => x.id === state.selectedBatchId);
    const parentSpace = b ? state.spaces.find((s) => s.id === b.spaceId) : null;
    const bOffline = parentSpace?.kind === 'cloud' && (globalOffline || Boolean(b?.offline || parentSpace?.offline));
    els.currentBatchTitle.textContent = b ? b.name : 'Batch';
    const prefix = parentSpace?.kind === 'cloud' ? `${parentSpace.name} (Shared · ${bOffline ? 'Offline' : 'Live Sync'}) · ` : '';
    els.currentBatchDesc.textContent = `${prefix}${b?.description || `${b?.cardCount || 0} card(s) in this batch`}${printSuffix}`;
  }
}

function closeSpaceMenu() {
  if (!state.openSpaceMenuId && els.spaceMenu.hidden) return;
  state.openSpaceMenuId = null;
  els.spaceMenu.hidden = true;
  for (const hdr of els.batchList.querySelectorAll('.space-header.is-menu-open')) {
    hdr.classList.remove('is-menu-open');
  }
}

function openSpaceMenu(spaceId, anchorRect) {
  if (state.openSpaceMenuId === spaceId && !els.spaceMenu.hidden) {
    closeSpaceMenu();
    return;
  }
  closeBatchMenu();
  closeSpaceMenu();
  const space = state.spaces.find((s) => s.id === spaceId);
  if (!space) return;
  state.openSpaceMenuId = spaceId;

  const isCloud = space.kind === 'cloud';
  const isOwner = space.role === 'owner';
  const canEdit = space.role !== 'viewer';
  const localCount = state.spaces.filter((s) => s.kind !== 'cloud').length;

  const newBatchBtn = els.spaceMenu.querySelector('[data-space-menu-action="new-batch"]');
  const shareBtn = els.spaceMenu.querySelector('[data-space-menu-action="share"]');
  const renameBtn = els.spaceMenu.querySelector('[data-space-menu-action="rename"]');
  const delBtn = els.spaceMenu.querySelector('[data-space-menu-action="delete"]');
  const delLabel = document.getElementById('space-menu-delete-label');

  if (newBatchBtn) newBatchBtn.hidden = !canEdit;
  if (shareBtn) shareBtn.hidden = !isCloud;
  if (renameBtn) renameBtn.hidden = !isOwner;
  if (delBtn && delLabel) {
    if (isCloud && !isOwner) {
      delLabel.textContent = 'Leave Space';
      delBtn.disabled = false;
    } else {
      delLabel.textContent = 'Delete Space';
      delBtn.disabled = !isCloud && localCount <= 1;
      delBtn.title = !isCloud && localCount <= 1 ? 'Cannot delete the only local space' : '';
    }
  }

  const hdr = els.batchList.querySelector(`[data-space-group="${CSS.escape(spaceId)}"] .space-header`);
  if (hdr) hdr.classList.add('is-menu-open');

  els.spaceMenu.hidden = false;
  const menuW = els.spaceMenu.offsetWidth || 188;
  const menuH = els.spaceMenu.offsetHeight || 140;
  let left = anchorRect.right - 8;
  let top = anchorRect.bottom + 4;
  if (left + menuW > window.innerWidth - 10) left = Math.max(10, anchorRect.left - menuW + anchorRect.width);
  if (top + menuH > window.innerHeight - 10) top = Math.max(10, anchorRect.top - menuH - 4);
  els.spaceMenu.style.left = `${Math.round(left)}px`;
  els.spaceMenu.style.top = `${Math.round(top)}px`;
}

function closeBatchMenu() {
  if (!state.openBatchMenuId && els.batchMenu.hidden) return;
  state.openBatchMenuId = null;
  els.batchMenu.hidden = true;
  for (const row of els.batchList.querySelectorAll('.batch-row.is-menu-open')) {
    row.classList.remove('is-menu-open');
    const btn = row.querySelector('.batch-menu-btn');
    if (btn) btn.setAttribute('aria-expanded', 'false');
  }
}

function openBatchMenu(batchId, anchorRect) {
  if (state.openBatchMenuId === batchId && !els.batchMenu.hidden) {
    closeBatchMenu();
    return;
  }

  closeSpaceMenu();
  closeBatchMenu();
  state.openBatchMenuId = batchId;

  const batch = state.batches.find((x) => x.id === batchId);
  const isCloud = batch?.kind === 'cloud';
  const canEdit = !isCloud || batch?.role !== 'viewer';
  const renameItem = els.batchMenu.querySelector('[data-batch-menu-action="rename"]');
  if (renameItem) renameItem.hidden = !canEdit;
  const delItem = els.batchMenu.querySelector('[data-batch-menu-action="delete"]');
  if (delItem) {
    delItem.hidden = isCloud && !canEdit;
    delItem.disabled = !canEdit;
    delItem.title = '';
  }

  const row = els.batchList.querySelector(`[data-batch-row="${CSS.escape(batchId)}"]`);
  if (row) {
    row.classList.add('is-menu-open');
    const btn = row.querySelector('.batch-menu-btn');
    if (btn) btn.setAttribute('aria-expanded', 'true');
  }

  els.batchMenu.hidden = false;
  const menuW = els.batchMenu.offsetWidth || 184;
  const menuH = els.batchMenu.offsetHeight || 124;

  let left = anchorRect.right - 8;
  let top = anchorRect.bottom + 4;
  if (left + menuW > window.innerWidth - 10) {
    left = Math.max(10, anchorRect.left - menuW + anchorRect.width);
  }
  if (top + menuH > window.innerHeight - 10) {
    top = Math.max(10, anchorRect.top - menuH - 4);
  }

  els.batchMenu.style.left = `${Math.round(left)}px`;
  els.batchMenu.style.top = `${Math.round(top)}px`;
}

function renderEditorHistory(history) {
  const canUndo = Boolean(history?.canUndo);
  const canRedo = Boolean(history?.canRedo);
  const undoCount = Number(history?.undoCount) || 0;
  const redoCount = Number(history?.redoCount) || 0;

  if (els.btnEditorUndo) {
    els.btnEditorUndo.disabled = !canUndo;
    els.btnEditorUndo.title = undoCount > 0 ? `Undo (Ctrl+Z) — ${undoCount} step${undoCount === 1 ? '' : 's'}` : 'Undo (Ctrl+Z)';
  }
  if (els.btnEditorRedo) {
    els.btnEditorRedo.disabled = !canRedo;
    els.btnEditorRedo.title = redoCount > 0 ? `Redo (Ctrl+Y) — ${redoCount} step${redoCount === 1 ? '' : 's'}` : 'Redo (Ctrl+Y)';
  }
}

function renderSelection() {
  const count = state.selectedCards.size;
  const downloadable = state.cards.filter((card) => state.selectedCards.has(card.id) &&
    state.appInfo?.printTypes.some((type) => type.id === card.printType)).length;
  const busy = refreshing || state.selectionBusy;
  const selecting = state.selectionMode;
  els.viewLibrary.classList.toggle('is-selecting', selecting);
  els.selectCards.textContent = selecting ? 'Done' : 'Select';
  els.selectCards.setAttribute('aria-expanded', String(selecting));
  els.selectCards.disabled = state.selectionBusy || (!selecting && (refreshing || !state.cards.length));
  els.selectionBar.hidden = !selecting;
  els.selectionCount.textContent = state.selectionProgress || (count > downloadable
    ? `${count} selected · ${downloadable} downloadable` : `${count} selected`);
  els.selectAll.textContent = count && count === state.cards.length ? 'Deselect all' : 'Select all';
  els.selectAll.disabled = busy || !state.cards.length;
  els.deleteSelected.disabled = busy || !count;
  const sourceBatches = new Set(state.cards.filter((card) => state.selectedCards.has(card.id)).map((card) => card.batchId));
  for (const option of els.moveToBatch.options) {
    option.disabled = !option.value || (sourceBatches.size === 1 && sourceBatches.has(option.value));
  }
  els.moveToBatch.disabled = busy || !count || !Array.from(els.moveToBatch.options).some((option) => !option.disabled);
  const selectedIds = getSelectedCardIdsInOrder();
  const allSelectedCached = count > 0 && selectedIds.every((id) => state.cachedPngIds.has(id));
  const anySelectedPreparing = selectedIds.some((id) => state.preparingPngIds.has(id));
  if (els.copySelected) {
    els.copySelected.disabled = busy || count !== 1 || anySelectedPreparing;
    els.copySelected.title = count === 1
      ? 'Copy full-resolution PNG to clipboard (Ctrl+C)'
      : 'Select 1 card to copy to clipboard (use Drag to Canva for multiple cards)';
  }
  if (els.dragSelected && els.dragSelectedLabel) {
    els.dragSelected.disabled = busy || !count || anySelectedPreparing;
    els.dragSelected.draggable = !busy && allSelectedCached && !anySelectedPreparing;
    els.dragSelected.classList.toggle('is-ready', allSelectedCached && !anySelectedPreparing);
    if (anySelectedPreparing) {
      els.dragSelectedLabel.textContent = 'Preparing PNGs…';
    } else if (allSelectedCached) {
      els.dragSelectedLabel.textContent = count === 1 ? 'Drag PNG → Canva' : `Drag ${count} PNGs → Canva`;
      els.dragSelected.title = 'Grab and drag straight onto your Canva page (full-res lossless PNG)';
    } else {
      els.dragSelectedLabel.textContent = count <= 1 ? 'Prep Drag for Canva' : `Prep ${count} PNGs for Canva`;
      els.dragSelected.title = 'Render full-res lossless PNGs locally so you can drag them straight onto Canva';
    }
  }
  els.downloadFormat.disabled = els.downloadSelected.disabled = busy || !downloadable;
  els.downloadSelected.title = count && !downloadable ? 'Choose a print type on a selected card to download it' : 'Download images';
  for (const tile of els.cardsGrid.children) {
    const isSelected = state.selectedCards.has(tile.dataset.cardId);
    tile.classList.toggle('is-selected', selecting && isSelected);
    const checkbox = tile.querySelector('.card-checkbox');
    if (checkbox) {
      checkbox.checked = isSelected;
      checkbox.disabled = busy;
    }
    const printBadge = tile.querySelector('.print-badge');
    if (printBadge) printBadge.disabled = busy;
    const download = tile.querySelector('[data-action="download"]');
    if (download && printBadge) {
      download.disabled = busy || !printBadge.dataset.type;
      download.title = printBadge.dataset.type ? 'Download PNG' : 'Choose a print type to download PNG';
    }
    const thumbBtn = tile.querySelector('.card-thumb-btn');
    if (thumbBtn) thumbBtn.inert = selecting;
    const cardMeta = tile.querySelector('.card-meta');
    if (cardMeta) cardMeta.inert = selecting;
  }
}

function toggleSelectionMode() {
  state.selectionMode = !state.selectionMode;
  state.selectedCards.clear();
  renderSelection();
}

function cardMoreMenu(card, isViewer) {
  const id = escapeHtml(card.id);
  const title = escapeHtml(card.displayTitle);
  const menuId = `card-menu-${id}`;
  return `
    <button type="button" class="tile-more-btn" popovertarget="${menuId}" aria-haspopup="menu"
        title="More actions" aria-label="More actions for ${title}">
      <svg class="card-action-icon" aria-hidden="true"><use href="#icon-card-more"></use></svg>
    </button>
    <div id="${menuId}" class="library-popover card-more-menu" popover role="menu" aria-label="Actions for ${title}">
      ${isViewer ? '' : `
      <button type="button" role="menuitem" data-action="details" data-card-id="${id}">
        <svg class="card-action-icon" aria-hidden="true"><use href="#icon-card-details"></use></svg>
        <span>Edit details</span>
      </button>
      <button type="button" role="menuitem" data-action="duplicate" data-card-id="${id}">
        <svg class="card-action-icon" aria-hidden="true"><use href="#icon-card-duplicate"></use></svg>
        <span>Duplicate</span>
      </button>`}
      <button type="button" role="menuitem" data-action="copy-image" data-card-id="${id}">
        <svg class="card-action-icon" aria-hidden="true"><use href="#icon-card-copy"></use></svg>
        <span>Copy PNG</span>
        <span class="menu-shortcut">Ctrl+C</span>
      </button>
      <button type="button" role="menuitem" data-action="download" data-card-id="${id}">
        <svg class="card-action-icon" aria-hidden="true"><use href="#icon-card-download"></use></svg>
        <span>Download PNG</span>
      </button>
      ${isViewer ? '' : `
      <div class="context-menu-divider" role="separator"></div>
      <button type="button" role="menuitem" class="is-danger" data-action="delete" data-card-id="${id}">
        <svg class="card-action-icon" aria-hidden="true"><use href="#icon-card-delete"></use></svg>
        <span>Delete</span>
      </button>`}
    </div>`;
}

function canReorderCardsInCurrentView() {
  if (state.selectionMode) return false;
  if (!state.selectedBatchId || state.selectedBatchId === 'all') return false;
  if (state.cards.length < 2) return false;
  const batch = state.batches.find((b) => b.id === state.selectedBatchId);
  if (batch && batch.role === 'viewer') return false;
  return true;
}

function cardReorderPill(card, canReorder) {
  const isPreparing = !canReorder && (state.preparingPngIds.has(card.id) || state.prewarmingCardId === card.id);
  const visible = isPreparing || canReorder;
  const cls = isPreparing ? 'drag-png-pill is-preparing' : 'reorder-pill';
  const label = isPreparing ? 'Prepping…' : 'Reorder';
  const title = isPreparing
    ? 'Rendering full-resolution PNG for Canva…'
    : 'Drag to rearrange cards in this batch';
  return `
    <button type="button" class="${cls}" data-reorder-card="${escapeHtml(card.id)}" draggable="false" title="${title}" aria-label="${title} — ${escapeHtml(card.displayTitle)}"${visible ? '' : ' hidden'}>
      <svg class="drag-pill-icon" aria-hidden="true"><use href="#icon-card-drag"></use></svg>
      <span>${label}</span>
    </button>`;
}

function updateDragPillStates() {
  const canReorder = canReorderCardsInCurrentView();
  for (const pill of els.cardsGrid.querySelectorAll('[data-reorder-card]')) {
    const id = pill.dataset.reorderCard;
    const isPreparing = !canReorder && (state.preparingPngIds.has(id) || state.prewarmingCardId === id);
    pill.className = isPreparing ? 'drag-png-pill is-preparing' : 'reorder-pill';
    pill.hidden = !isPreparing && !canReorder;
    const span = pill.querySelector('span');
    if (span) span.textContent = isPreparing ? 'Prepping…' : 'Reorder';
    pill.title = isPreparing
      ? 'Rendering full-resolution PNG for Canva…'
      : 'Drag to rearrange cards in this batch';
  }
}

async function syncPngCacheStatus(cards = state.cards) {
  if (!api.getPngCacheStatus) return;
  try {
    const ids = (cards || []).map((c) => c.id);
    if (!ids.length) {
      state.cachedPngIds.clear();
      return;
    }
    const res = await api.getPngCacheStatus(ids);
    state.cachedPngIds = new Set(res?.cachedIds || []);
    updateDragPillStates();
    renderSelection();
    // Automatically pre-warm uncached cards in the active batch (both Local & Shared Spaces)
    // so dragging any card straight onto Canva works immediately without clicking Prep.
    const uncached = ids.filter((id) => !state.cachedPngIds.has(id));
    if (uncached.length && api.prewarmPngs) {
      api.prewarmPngs(uncached).catch(() => {});
    }
  } catch {}
}

function formatByteSize(bytes) {
  const num = Math.max(0, Number(bytes) || 0);
  if (num < 1024) return `${num} B`;
  if (num < 1024 * 1024) return `${(num / 1024).toFixed(1)} KB`;
  return `${(num / (1024 * 1024)).toFixed(1)} MB`;
}

async function refreshPngCacheStatsUi() {
  const output = document.getElementById('png-cache-status');
  const clearBtn = document.getElementById('btn-clear-png-cache');
  if (!output || !api.getPngCacheStats) return;
  try {
    const stats = await api.getPngCacheStats();
    const count = stats?.count || 0;
    output.textContent = count
      ? `${count} ${count === 1 ? 'card' : 'cards'} · ${formatByteSize(stats.totalBytes)} (local only)`
      : 'Empty (0 B)';
    if (clearBtn) clearBtn.disabled = count === 0;
  } catch {
    output.textContent = 'Unavailable';
  }
}

async function prepareCardPngs(ids, { silent = false, showSelectionProgress = false } = {}) {
  const list = [...new Set((Array.isArray(ids) ? ids : [ids]).filter(Boolean))];
  if (!list.length) return null;
  const missing = list.filter((id) => !state.cachedPngIds.has(id) && !state.preparingPngIds.has(id));
  if (!missing.length) {
    return { readyIds: list.filter((id) => state.cachedPngIds.has(id)), failures: [] };
  }
  for (const id of missing) state.preparingPngIds.add(id);
  if (showSelectionProgress) {
    state.selectionBusy = true;
    state.selectionProgress = missing.length === 1 ? 'Preparing PNG…' : `Preparing ${missing.length} PNGs…`;
  }
  updateDragPillStates();
  renderSelection();
  try {
    const res = await api.preparePngs(missing);
    for (const id of res?.readyIds || []) state.cachedPngIds.add(id);
    if (!silent) {
      const readyCount = list.filter((id) => state.cachedPngIds.has(id)).length;
      if (res?.connectionError) {
        showToast(res.connectionError, 5000);
      } else if (res?.failures?.length) {
        showToast(`Prepared ${readyCount} PNG${readyCount === 1 ? '' : 's'} (${res.failures.length} failed).`, 5000);
      } else if (readyCount === 1) {
        showToast('Full-res PNG ready — drag the card straight onto Canva!', 3800);
      } else if (readyCount > 1) {
        showToast(`${readyCount} full-res PNGs ready — drag "Drag ${readyCount} PNGs → Canva" straight onto Canva!`, 4500);
      }
    }
    return res;
  } catch (err) {
    if (!silent) showToast(err.message || 'Could not prepare full-res PNG', 5000);
    return null;
  } finally {
    for (const id of missing) state.preparingPngIds.delete(id);
    if (showSelectionProgress) {
      state.selectionBusy = false;
      state.selectionProgress = '';
    }
    updateDragPillStates();
    renderSelection();
  }
}

async function copyCardPngToClipboard(cardId) {
  if (!cardId || state.preparingPngIds.has(cardId)) return;
  const wasCached = state.cachedPngIds.has(cardId);
  state.preparingPngIds.add(cardId);
  updateDragPillStates();
  renderSelection();
  if (!wasCached) showToast('Rendering full-res PNG for clipboard…', 4000);
  try {
    const res = await api.copyCardImage(cardId);
    state.cachedPngIds.add(cardId);
    const dims = res?.width && res?.height ? ` (${res.width}×${res.height} PNG)` : '';
    showToast(`Copied "${res?.title || 'card'}"${dims} — press Ctrl+V in Canva!`, 3600);
  } catch (err) {
    showToast(err.message || 'Could not copy card PNG', 5000);
  } finally {
    state.preparingPngIds.delete(cardId);
    updateDragPillStates();
    renderSelection();
  }
}

function printPicker(card) {
  const types = state.appInfo.printTypes;
  const empty = { id: '', badge: '–', label: 'Unassigned' };
  const current = types.find((type) => type.id === card.printType) || empty;
  const menuId = `print-menu-${escapeHtml(card.id)}`;
  const title = escapeHtml(card.displayTitle);
  return `
    <button class="print-badge" type="button" popovertarget="${menuId}" aria-haspopup="menu"
        data-type="${current.id}" aria-label="Print type for ${title}, ${current.label}" title="Print type · ${current.label}">
      <span>${current.id ? current.badge : 'Type'}</span>
    </button>
    <div id="${menuId}" class="library-popover print-menu" popover role="menu" aria-label="Print type for ${title}">
      <div class="print-menu-label" aria-hidden="true">Print type</div>
      ${[...types, empty].map((type) => `
        ${type.id ? '' : '<div class="context-menu-divider" role="separator"></div>'}
        <button type="button" role="menuitemradio" tabindex="-1" aria-checked="${type.id === current.id}" data-type="${type.id}">
          <span class="type-code" aria-hidden="true">${type.badge}</span>
          ${type.label}
          <svg class="type-check" viewBox="0 0 16 16" aria-hidden="true"><path d="m3 8 3 3 7-7"/></svg>
        </button>`).join('')}
    </div>`;
}

function cardThumbUrl(card, apiUrl) {
  if (!card.hasThumb) return '';
  if (card.kind === 'cloud' && card.thumbKey) {
    const encoded = card.thumbKey.split('/').map(encodeURIComponent).join('/');
    return `${apiUrl}/cloud-media/${encoded}?t=${encodeURIComponent(card.updatedAt || '')}`;
  }
  return `${apiUrl}/thumbs/${encodeURIComponent(card.thumbFile)}?t=${encodeURIComponent(card.updatedAt || '')}`;
}

function formatTrashCountdown(msRemaining) {
  const ms = Math.max(0, Number(msRemaining) || 0);
  const hours = Math.ceil(ms / (60 * 60 * 1000));
  if (hours <= 1) return { label: '< 1h left', urgent: true };
  if (hours < 24) return { label: `${hours}h left`, urgent: true };
  const days = Math.ceil(ms / (24 * 60 * 60 * 1000));
  return { label: `${days} day${days === 1 ? '' : 's'} left`, urgent: days <= 1 };
}

function trashThumbUrl(trashId, fileName, apiUrl) {
  if (!trashId || !fileName || !apiUrl) return '';
  return `${apiUrl}/trash-thumbs/${encodeURIComponent(trashId)}/${encodeURIComponent(fileName)}`;
}

function renderTrashView() {
  if (!els.trashView) return;
  els.cardsGrid.hidden = true;
  els.cardsGrid.innerHTML = '';
  els.emptyState.hidden = true;
  if (els.offlineState) els.offlineState.hidden = true;
  if (els.sortControls) els.sortControls.hidden = true;
  if (els.trashToolbarActions) els.trashToolbarActions.hidden = false;
  els.trashView.hidden = false;

  const apiUrl = state.appInfo?.apiUrl || '';
  const query = String(state.search || '').trim().toLowerCase();
  if (els.trashBannerPath) {
    els.trashBannerPath.textContent = state.trashDirectory || 'Default folder';
  }
  if (els.btnTrashEmpty) {
    els.btnTrashEmpty.disabled = state.trashBatches.length === 0;
  }

  const detail = state.activeTrashBatch;
  if (detail) {
    if (els.btnTrashBack) els.btnTrashBack.hidden = false;
    if (els.trashDetailBar) els.trashDetailBar.hidden = false;
    if (els.trashBatchesGrid) els.trashBatchesGrid.hidden = true;
    if (els.trashEmptyState) els.trashEmptyState.hidden = true;

    const countdown = formatTrashCountdown(detail.msRemaining);
    if (els.trashDetailMeta) {
      els.trashDetailMeta.innerHTML = `
        <span class="trash-origin-pill">${escapeHtml(detail.sourceSpaceName)} (${detail.sourceKind === 'cloud' ? 'Shared' : 'Local'})</span>
        <span>Deleted ${escapeHtml(formatCardDate(detail.deletedAt))}</span>
        <span class="trash-expiry-pill ${countdown.urgent ? 'is-urgent' : ''}">${escapeHtml(countdown.label)}</span>
      `;
    }

    const cards = (detail.cards || []).filter((c) => {
      if (!query) return true;
      const hay = `${c.displayTitle || ''} ${c.title || ''} ${c.type || ''} ${c.customer || ''} ${c.notes || ''}`.toLowerCase();
      return hay.includes(query);
    });

    if (els.trashCardsGrid) {
      els.trashCardsGrid.hidden = false;
      if (!cards.length) {
        els.trashCardsGrid.innerHTML = '';
        if (els.trashEmptyState) {
          els.trashEmptyState.hidden = false;
          els.trashEmptyState.querySelector('h2').textContent = query ? 'No matching archived cards' : 'This deleted batch has no cards';
          els.trashEmptyState.querySelector('p').textContent = query
            ? 'Try clearing your search filter to see all cards in this deleted batch.'
            : 'You can still restore this empty batch or delete it permanently.';
        }
      } else {
        els.trashCardsGrid.innerHTML = cards
          .map((card) => {
            const title = escapeHtml(card.displayTitle || card.title || 'Untitled Card');
            const src = card.hasThumb && card.thumbFile ? trashThumbUrl(detail.trashId, card.thumbFile, apiUrl) : '';
            const printTypeInfo = (state.appInfo?.printTypes || []).find((t) => t.id === card.printType);
            const thumbHtml = src
              ? `<img class="card-thumb-img" draggable="false" src="${src}" alt="${title}" loading="lazy" />`
              : `<div class="card-placeholder">
                   <div class="placeholder-top"><span class="placeholder-title">${title}</span></div>
                   <div class="placeholder-bottom"><span>${escapeHtml(card.type || 'Custom Card')}</span><span>${escapeHtml(card.pt || '')}</span></div>
                 </div>`;
            return `
              <article class="card-tile trash-card-tile">
                <div class="card-media">
                  ${printTypeInfo ? `<span class="print-badge" data-type="${escapeHtml(printTypeInfo.id)}"><span>${escapeHtml(printTypeInfo.badge || printTypeInfo.label)}</span></span>` : ''}
                  <div class="card-thumb-btn">${thumbHtml}</div>
                </div>
                <div class="card-meta">
                  <div class="card-title-row">
                    <h3 class="card-title" title="${title}">${title}</h3>
                    <span class="style-tag">${styleLabel(card.style)}</span>
                  </div>
                  <div class="card-time">Created ${escapeHtml(formatCardDate(card.createdAt))}</div>
                </div>
              </article>
            `;
          })
          .join('');
      }
    }
    return;
  }

  // Batch Trash overview
  if (els.btnTrashBack) els.btnTrashBack.hidden = true;
  if (els.trashDetailBar) els.trashDetailBar.hidden = true;
  if (els.trashCardsGrid) {
    els.trashCardsGrid.hidden = true;
    els.trashCardsGrid.innerHTML = '';
  }

  const batches = state.trashBatches.filter((b) => {
    if (!query) return true;
    const hay = `${b.name || ''} ${b.description || ''} ${b.sourceSpaceName || ''}`.toLowerCase();
    return hay.includes(query);
  });

  if (!batches.length) {
    if (els.trashBatchesGrid) {
      els.trashBatchesGrid.hidden = true;
      els.trashBatchesGrid.innerHTML = '';
    }
    if (els.trashEmptyState) {
      els.trashEmptyState.hidden = false;
      els.trashEmptyState.querySelector('h2').textContent = query ? 'No matching deleted batches' : 'Batch Trash is empty';
      els.trashEmptyState.querySelector('p').textContent = query
        ? 'Try another search term or clear the search box.'
        : `Deleted batches (local and shared) appear here for ${state.trashRetentionDays} days before being permanently removed, while freeing cloud storage right away.`;
    }
    return;
  }

  if (els.trashEmptyState) els.trashEmptyState.hidden = true;
  if (els.trashBatchesGrid) {
    els.trashBatchesGrid.hidden = false;
    els.trashBatchesGrid.innerHTML = batches
      .map((b) => {
        const countdown = formatTrashCountdown(b.msRemaining);
        const thumbs = (b.previewThumbs || []).slice(0, 4);
        const collageHtml = thumbs.length
          ? thumbs
              .map((t) => `<img class="trash-collage-thumb" src="${trashThumbUrl(b.trashId, t.thumbFile, apiUrl)}" alt="${escapeHtml(t.title)}" loading="lazy" />`)
              .join('')
          : `<div class="trash-collage-empty">${b.cardCount > 0 ? `${b.cardCount} card${b.cardCount === 1 ? '' : 's'}` : 'Empty batch'}</div>`;

        return `
          <article class="trash-batch-card" data-trash-id="${escapeHtml(b.trashId)}">
            <div class="trash-collage">${collageHtml}</div>
            <div class="trash-batch-head">
              <h3 class="trash-batch-name">${escapeHtml(b.name)}</h3>
              <span class="trash-expiry-pill ${countdown.urgent ? 'is-urgent' : ''}" title="Auto-deletes ${escapeHtml(formatCardDate(b.expiresAt))}">${escapeHtml(countdown.label)}</span>
            </div>
            <div class="trash-batch-meta">
              <span class="trash-origin-pill">${escapeHtml(b.sourceSpaceName)} · ${b.sourceKind === 'cloud' ? 'Shared' : 'Local'}</span>
              <span>${b.cardCount} card${b.cardCount === 1 ? '' : 's'}</span>
              <span>· Deleted ${escapeHtml(formatCardDate(b.deletedAt))}</span>
            </div>
            <div class="trash-batch-actions">
              <button type="button" class="btn btn-secondary" data-trash-action="view" data-trash-id="${escapeHtml(b.trashId)}">View</button>
              <button type="button" class="btn btn-primary" data-trash-action="restore" data-trash-id="${escapeHtml(b.trashId)}">Restore</button>
              <button type="button" class="btn btn-ghost btn-icon is-danger-text" data-trash-action="delete" data-trash-id="${escapeHtml(b.trashId)}" title="Delete permanently" aria-label="Delete ${escapeHtml(b.name)} permanently">
                <svg class="card-action-icon" aria-hidden="true"><use href="#icon-card-delete"/></svg>
              </button>
            </div>
          </article>
        `;
      })
      .join('');
  }
}

async function restoreTrashedBatch(trashId) {
  const item = state.trashBatches.find((b) => b.trashId === trashId) || state.activeTrashBatch;
  if (!item) return;

  let targetSpaceId = item.sourceSpaceId || null;
  let willUploadToCloud = false;
  const targetSpace = state.spaces.find((s) => s.id === targetSpaceId);

  if (item.sourceKind === 'cloud') {
    const canRestoreToOriginal =
      Boolean(targetSpace) &&
      targetSpace.kind === 'cloud' &&
      targetSpace.role !== 'viewer' &&
      !isCloudOffline() &&
      !targetSpace.offline;
    if (canRestoreToOriginal) {
      willUploadToCloud = true;
    } else {
      const localFallback = state.spaces.find((s) => s.kind !== 'cloud');
      const ok = await confirmAction({
        title: 'Restore Batch Locally?',
        message: `"${item.sourceSpaceName || 'Original Shared Space'}" isn’t available right now (offline, read-only, or removed). Restore "${item.name}" to "${localFallback?.name || 'Personal'}" instead? You can drag it back to a Shared Space anytime.`,
        confirmLabel: 'Restore Locally',
        tone: 'primary',
      });
      if (!ok) return;
      targetSpaceId = localFallback?.id || null;
      willUploadToCloud = false;
    }
  } else if (!targetSpace) {
    const localFallback = state.spaces.find((s) => s.kind !== 'cloud');
    targetSpaceId = localFallback?.id || null;
  }

  if (willUploadToCloud && item.cardCount > 0) {
    showSyncProgress({
      title: `Restoring "${item.name}"`,
      destination: targetSpace?.name || 'Shared Space',
      current: 0,
      total: item.cardCount,
      stage: 'Uploading cards…',
    });
  }

  try {
    const res = await api.restoreTrashBatch(trashId, targetSpaceId);
    state.selectedTrashId = null;
    state.activeTrashBatch = null;
    state.selectedSpaceId = null;
    state.selectedBatchId = res.batchId || 'all';
    if (res.spaceId) {
      state.collapsedSpaces.delete(res.spaceId);
      saveCollapsedSpaces();
    }
    showToast(`Restored "${res.name}" (${res.count} card${res.count === 1 ? '' : 's'}) to ${res.spaceName}`, 4200);
    await refreshData();
  } catch (err) {
    showToast(err.message || 'Could not restore batch', 5500);
  } finally {
    hideSyncProgress();
  }
}

async function deleteTrashedBatchPermanently(trashId) {
  const item = state.trashBatches.find((b) => b.trashId === trashId) || state.activeTrashBatch;
  if (!item) return;
  const ok = await confirmAction({
    title: 'Delete Permanently?',
    message: `Permanently delete "${item.name}" (${item.cardCount} card${item.cardCount === 1 ? '' : 's'}) from Batch Trash? This cannot be undone.`,
    confirmLabel: 'Delete Permanently',
  });
  if (!ok) return;
  try {
    await api.deleteTrashBatchPermanently(trashId);
    if (state.selectedTrashId === trashId) {
      state.selectedTrashId = null;
      state.activeTrashBatch = null;
    }
    showToast(`Permanently deleted "${item.name}"`);
    await refreshData();
  } catch (err) {
    showToast(err.message || 'Could not delete archived batch', 4500);
  }
}

async function emptyAllBatchTrash() {
  const count = state.trashBatches.length;
  if (!count) return;
  const ok = await confirmAction({
    title: 'Empty Batch Trash?',
    message: `Permanently delete all ${count} archived batch${count === 1 ? '' : 'es'} from your local Batch Trash folder? This cannot be undone.`,
    confirmLabel: 'Empty Trash',
  });
  if (!ok) return;
  try {
    const res = await api.emptyBatchTrash();
    state.selectedTrashId = null;
    state.activeTrashBatch = null;
    showToast(`Permanently deleted ${res?.deletedCount || count} archived batch${count === 1 ? '' : 'es'}`);
    await refreshData();
  } catch (err) {
    showToast(err.message || 'Could not empty Batch Trash', 4500);
  }
}

function renderCards() {
  if (!state.selectedSpaceId && state.selectedBatchId === '__trash__') {
    renderTrashView();
    return;
  }
  if (els.trashView) els.trashView.hidden = true;
  if (els.trashToolbarActions) els.trashToolbarActions.hidden = true;
  if (els.sortControls) els.sortControls.hidden = false;
  els.cardsGrid.hidden = false;
  const cloudOfflineInfo = getSelectedCloudOfflineInfo();
  if (cloudOfflineInfo) {
    els.cardsGrid.innerHTML = '';
    els.emptyState.hidden = true;
    if (els.offlineState) {
      els.offlineState.hidden = false;
      if (els.offlineStateTitle) {
        els.offlineStateTitle.textContent = cloudOfflineInfo.connecting
          ? 'Connecting to Shared Space…'
          : 'Must be connected to the internet';
      }
      if (els.offlineStateText) {
        els.offlineStateText.textContent = cloudOfflineInfo.connecting
          ? `Syncing "${cloudOfflineInfo.name}" from the cloud…`
          : `"${cloudOfflineInfo.name}" is in a Shared Space and needs an internet connection to load. Your cards are safe in the cloud.`;
      }
      if (els.btnOfflineRetry) {
        els.btnOfflineRetry.hidden = Boolean(cloudOfflineInfo.connecting);
      }
    }
    return;
  }

  if (els.offlineState) els.offlineState.hidden = true;

  if (!state.cards.length) {
    els.cardsGrid.innerHTML = '';
    els.emptyState.hidden = false;
    return;
  }

  els.emptyState.hidden = true;
  const apiUrl = state.appInfo?.apiUrl || 'http://127.0.0.1:47821';

  const canReorder = canReorderCardsInCurrentView();

  els.cardsGrid.innerHTML = state.cards
    .map((card) => {
      const title = escapeHtml(card.displayTitle);
      const isViewer = card.kind === 'cloud' && card.role === 'viewer';
      const thumbSrc = cardThumbUrl(card, apiUrl);
      const editors = state.presenceByCard[card.id] || card.editingBy || [];
      const presenceHtml = editors.length
        ? `<span class="presence-pill">Editing · ${escapeHtml(editors.map((u) => u.displayName).join(', '))}</span>`
        : '';
      const thumbHtml = thumbSrc
        ? `<img class="card-thumb-img" draggable="false" src="${thumbSrc}" alt="${title}" loading="lazy" />`
        : `
          <div class="card-placeholder">
            <div class="placeholder-top">
              <span class="placeholder-title">${title}</span>
              <span class="placeholder-mana">${escapeHtml(card.mana || '')}</span>
            </div>
            <div class="placeholder-bottom">
              <span>${escapeHtml(card.type || 'Custom Card')}</span>
              <span>${escapeHtml(card.pt || '')}</span>
            </div>
          </div>
        `;

      const isSelected = state.selectedCards.has(card.id);
      return `
        <article class="card-tile${state.selectionMode && isSelected ? ' is-selected' : ''}" draggable="true" data-card-id="${escapeHtml(card.id)}">
          <div class="card-media">
            ${presenceHtml}
            ${cardReorderPill(card, canReorder)}
            ${printPicker(card)}
            <button class="card-thumb-btn" data-action="open" data-card-id="${escapeHtml(card.id)}" title="Open in Card Editor">
              ${thumbHtml}
              <div class="thumb-hover-cta">
                <span class="thumb-hover-badge">${isViewer ? 'View in Studio' : 'Edit in Studio'}</span>
              </div>
            </button>
          </div>
          <label class="card-pick">
            <input type="checkbox" class="card-checkbox" data-card-id="${escapeHtml(card.id)}" aria-label="Select ${title}" ${isSelected ? 'checked' : ''} />
          </label>

          <div class="card-meta">
            <div class="card-title-row">
              <h3 class="card-title" title="${title}">${title}</h3>
              <span class="style-tag">${styleLabel(card.style)}</span>
            </div>
            <div class="card-time">${(els.sortCards.value.startsWith('created') || els.sortCards.value === 'custom') ? 'Created ' + formatCardDate(card.createdAt) : 'Saved ' + formatCardDate(card.updatedAt || card.createdAt)}</div>

            <div class="card-controls-row">
              <select class="status-select" data-action="status" data-card-id="${escapeHtml(card.id)}" data-status="${escapeHtml(card.status)}" aria-label="Card status" ${isViewer ? 'disabled' : ''}>
                <option value="draft" ${card.status === 'draft' ? 'selected' : ''}>Draft</option>
                <option value="review" ${card.status === 'review' ? 'selected' : ''}>Review</option>
                <option value="ready" ${card.status === 'ready' ? 'selected' : ''}>Ready</option>
                <option value="exported" ${card.status === 'exported' ? 'selected' : ''}>Exported</option>
              </select>

              <div class="tile-actions">
                ${cardMoreMenu(card, isViewer)}
              </div>
            </div>
          </div>
        </article>
      `;
    })
    .join('');
  renderSelection();
}

function batchOptions() {
  const spaceName = new Map(state.spaces.map((s) => [s.id, s.name]));
  return state.batches
    .filter((b) => b.role !== 'viewer')
    .map((batch) => {
      const sName = spaceName.get(batch.spaceId);
      const label = state.spaces.length > 1 && sName ? `${sName} / ${batch.name}` : batch.name;
      return new Option(label, batch.id);
    });
}

function updateEditorSaveButton() {
  els.btnEditorBlank.disabled = state.editorLoading || state.editorSaving;
  const btn = els.btnEditorSave;
  if (!btn) return;
  const busy = state.editorLoading || state.editorSaving;
  btn.disabled = busy;
  btn.setAttribute('aria-busy', String(busy));
  const label = btn.querySelector('span');
  if (label) {
    label.textContent = state.editorLoading
      ? 'Loading…'
      : state.editorSaving
        ? 'Saving…'
        : 'Save to Batch';
  }
}

function setEditorLoading(loading) {
  state.editorLoading = Boolean(loading);
  updateEditorSaveButton();
}

let openCardRequestSeq = 0;
async function openCard(cardId) {
  const allowed = await requireSignedInForEditor(
    { type: 'openCard', cardId },
    'Sign in or create a free account to open and edit cards.'
  );
  if (!allowed) return;
  const reqSeq = ++openCardRequestSeq;
  setEditorLoading(true);
  await switchView('editor');
  try {
    const ok = await api.openCardInEditor(cardId);
    if (reqSeq === openCardRequestSeq && !ok) {
      setEditorLoading(false);
      showToast('Could not load card into editor.');
    }
  } catch (err) {
    if (reqSeq === openCardRequestSeq) {
      setEditorLoading(false);
      showToast(`Could not load card: ${err.message}`, 4000);
    }
  }
}

// ---- Event Listeners ----

els.tabLibrary.addEventListener('click', () => switchView('library'));
els.tabEditor.addEventListener('click', () => switchView('editor'));
els.tabBrowser.addEventListener('click', () => switchView('browser'));

// Edge-style persistent multi-tab browser
function applyBrowserState(bs) {
  if (!bs) return;
  if (Array.isArray(bs.tabs)) {
    state.browserTabs = bs.tabs;
  }
  if (bs.activeTabId !== undefined) {
    state.activeBrowserTabId = bs.activeTabId;
  }
  if (bs.url) {
    state.currentBrowserUrl = bs.url;
    if (document.activeElement !== els.browserUrlInput) {
      els.browserUrlInput.value = bs.url;
    }
    if (bs.url.includes('accounts.google.com')) {
      showToast('Google blocks sign-in inside embedded apps — use the external browser button (top right) or a shareable link.', 5500);
    }
  }
  els.btnBrowserBack.disabled = !bs.canGoBack;
  els.btnBrowserForward.disabled = !bs.canGoForward;
  renderBrowserTabs();
}

function renderBrowserTabs() {
  const count = state.browserTabs.length;
  if (els.browserTabCount) {
    els.browserTabCount.textContent = String(count);
    els.browserTabCount.hidden = count === 0;
  }

  els.browserTabsStrip.innerHTML = state.browserTabs
    .map((t) => {
      const active = t.id === state.activeBrowserTabId ? 'is-active' : '';
      const iconHtml = t.favicon
        ? `<img class="browser-tab-favicon" src="${escapeHtml(t.favicon)}" alt="" onerror="this.style.display='none'" />`
        : `<svg class="browser-tab-globe" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <circle cx="10" cy="10" r="6.8" stroke="currentColor" stroke-width="1.5" />
            <path d="M3.4 10h13.2M10 3.2c2.1 2.1 2.1 11.5 0 13.6M10 3.2c-2.1 2.1-2.1 11.5 0 13.6" stroke="currentColor" stroke-width="1.4" />
          </svg>`;
      return `
        <div class="browser-tab-pill ${active}" role="tab" aria-selected="${active ? 'true' : 'false'}" data-btab-id="${escapeHtml(t.id)}" title="${escapeHtml(`${t.title || 'New Tab'}\n${t.url || ''}`)}">
          ${iconHtml}
          <span class="browser-tab-title">${escapeHtml(t.title || 'New Tab')}</span>
          <button type="button" class="browser-tab-close" data-btab-close="${escapeHtml(t.id)}" title="Close tab" aria-label="Close tab">×</button>
        </div>
      `;
    })
    .join('');

  const activeEl = els.browserTabsStrip.querySelector('.browser-tab-pill.is-active');
  if (activeEl) {
    activeEl.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }
}

async function openNewBrowserTabAndFocus() {
  if (state.view !== 'browser') {
    await switchView('browser');
  }
  const bs = await api.browserNewTab();
  applyBrowserState(bs);
  els.browserUrlInput.focus();
  els.browserUrlInput.select();
}

async function refreshBrowserState() {
  const bs = await api.browserGetState();
  applyBrowserState(bs);
}

els.btnTopbarNewTab.addEventListener('click', openNewBrowserTabAndFocus);
els.btnBrowserNewTab.addEventListener('click', openNewBrowserTabAndFocus);

els.browserTabsStrip.addEventListener('click', async (e) => {
  const closeBtn = e.target.closest('[data-btab-close]');
  if (closeBtn) {
    e.stopPropagation();
    const bs = await api.browserCloseTab(closeBtn.dataset.btabClose);
    applyBrowserState(bs);
    return;
  }
  const pill = e.target.closest('[data-btab-id]');
  if (pill) {
    const bs = await api.browserSelectTab(pill.dataset.btabId);
    applyBrowserState(bs);
  }
});

// Middle-click a browser tab to close it (like Edge)
els.browserTabsStrip.addEventListener('auxclick', async (e) => {
  if (e.button !== 1) return;
  const pill = e.target.closest('[data-btab-id]');
  if (!pill) return;
  e.preventDefault();
  const bs = await api.browserCloseTab(pill.dataset.btabId);
  applyBrowserState(bs);
});

els.formBrowserUrl.addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = await api.browserNavigate(els.browserUrlInput.value);
  if (url) {
    state.currentBrowserUrl = url;
    els.browserUrlInput.value = url;
  }
  els.browserUrlInput.blur();
});

els.btnBrowserBack.addEventListener('click', () => api.browserBack());
els.btnBrowserForward.addEventListener('click', () => api.browserForward());
els.btnBrowserReload.addEventListener('click', () => api.browserReload());
els.btnBrowserExternal.addEventListener('click', () => {
  const target = els.browserUrlInput.value || state.currentBrowserUrl;
  if (target) api.openExternal(target);
});

api.onBrowserState((bs) => {
  applyBrowserState(bs);
});

els.batchAllBtn.addEventListener('click', () => {
  closeBatchMenu();
  closeSpaceMenu();
  state.selectedSpaceId = null;
  state.selectedBatchId = 'all';
  state.selectedTrashId = null;
  refreshData();
});

els.btnBatchTrash?.addEventListener('click', () => {
  closeBatchMenu();
  closeSpaceMenu();
  state.selectedSpaceId = null;
  state.selectedBatchId = '__trash__';
  state.selectedTrashId = null;
  refreshData();
});

els.btnTrashBack?.addEventListener('click', () => {
  state.selectedTrashId = null;
  state.activeTrashBatch = null;
  refreshData();
});

els.btnTrashOpenFolder?.addEventListener('click', () => api.openTrashFolder?.());
els.btnTrashEmptyOpen?.addEventListener('click', () => api.openTrashFolder?.());
els.btnTrashEmpty?.addEventListener('click', emptyAllBatchTrash);
els.btnTrashDetailRestore?.addEventListener('click', () => {
  if (state.selectedTrashId) restoreTrashedBatch(state.selectedTrashId);
});
els.btnTrashDetailDelete?.addEventListener('click', () => {
  if (state.selectedTrashId) deleteTrashedBatchPermanently(state.selectedTrashId);
});

const openSettingsForTrash = () => document.getElementById('btn-settings')?.click();
els.btnTrashChangeFolder?.addEventListener('click', openSettingsForTrash);
els.btnTrashEmptyChange?.addEventListener('click', openSettingsForTrash);

els.trashBatchesGrid?.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-trash-action]');
  if (!btn) return;
  const trashId = btn.dataset.trashId;
  const action = btn.dataset.trashAction;
  if (!trashId) return;
  if (action === 'view') {
    state.selectedTrashId = trashId;
    refreshData();
  } else if (action === 'restore') {
    restoreTrashedBatch(trashId);
  } else if (action === 'delete') {
    deleteTrashedBatchPermanently(trashId);
  }
});

els.batchList.addEventListener('click', (e) => {
  const newBatchBtn = e.target.closest('[data-space-new-batch]');
  if (newBatchBtn) {
    e.stopPropagation();
    openNewBatchModal(newBatchBtn.dataset.spaceNewBatch);
    return;
  }

  const spaceMenuBtn = e.target.closest('[data-space-menu]');
  if (spaceMenuBtn) {
    e.stopPropagation();
    openSpaceMenu(spaceMenuBtn.dataset.spaceMenu, spaceMenuBtn.getBoundingClientRect());
    return;
  }

  const spaceToggle = e.target.closest('[data-space-toggle]');
  if (spaceToggle) {
    const sid = spaceToggle.dataset.spaceToggle;
    if (state.collapsedSpaces.has(sid)) state.collapsedSpaces.delete(sid);
    else state.collapsedSpaces.add(sid);
    saveCollapsedSpaces();
    renderBatches();
    return;
  }

  const menuBtn = e.target.closest('[data-batch-menu]');
  if (menuBtn) {
    e.stopPropagation();
    openBatchMenu(menuBtn.dataset.batchMenu, menuBtn.getBoundingClientRect());
    return;
  }

  const item = e.target.closest('[data-batch-id]');
  if (item) {
    closeBatchMenu();
    closeSpaceMenu();
    state.selectedSpaceId = null;
    state.selectedBatchId = item.dataset.batchId;
    refreshData();
  }
});

els.batchList.addEventListener('contextmenu', (e) => {
  const row = e.target.closest('[data-batch-row]');
  if (row) {
    e.preventDefault();
    openBatchMenu(row.dataset.batchRow, {
      left: e.clientX,
      right: e.clientX + 8,
      top: e.clientY,
      bottom: e.clientY,
      width: 8,
    });
    return;
  }
  const spaceGroup = e.target.closest('[data-space-group]');
  if (spaceGroup) {
    e.preventDefault();
    openSpaceMenu(spaceGroup.dataset.spaceGroup, {
      left: e.clientX,
      right: e.clientX + 8,
      top: e.clientY,
      bottom: e.clientY,
      width: 8,
    });
  }
});

els.spaceMenu.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-space-menu-action]');
  if (!btn || btn.disabled) return;
  const action = btn.dataset.spaceMenuAction;
  const spaceId = state.openSpaceMenuId;
  closeSpaceMenu();
  if (!spaceId) return;
  const space = state.spaces.find((s) => s.id === spaceId);
  if (!space) return;

  if (action === 'new-batch') {
    openNewBatchModal(spaceId);
    return;
  }
  if (action === 'share') {
    openShareSpaceModal(spaceId);
    return;
  }
  if (action === 'rename') {
    els.modalSpaceTitle.textContent = 'Rename Space';
    els.formSpace.reset();
    els.formSpace.elements.spaceId.value = space.id;
    els.formSpace.elements.name.value = space.name;
    els.formSpace.elements.description.value = space.description || '';
    document.getElementById('space-kind-wrap').hidden = true;
    document.getElementById('space-role-wrap').hidden = true;
    document.getElementById('space-form-error').hidden = true;
    openModal('modal-space');
    return;
  }
  if (action === 'delete') {
    if (space.kind === 'cloud' && space.role !== 'owner') {
      const ok = await confirmAction({
        title: 'Leave Space',
        message: `Are you sure you want to leave "${space.name}"? You can rejoin anytime with an invite code.`,
        confirmLabel: 'Leave',
      });
      if (!ok) return;
      try {
        await api.leaveSpace(space.id);
        if (state.selectedSpaceId === space.id) state.selectedSpaceId = null;
        showToast(`Left "${space.name}"`);
        await refreshData();
      } catch (err) {
        showToast(err.message || 'Could not leave space', 5000);
      }
      return;
    }
    const msg = space.kind === 'cloud'
      ? `Are you sure you want to permanently delete "${space.name}" and all its shared batches for everyone? This action cannot be undone.`
      : `Delete local Space "${space.name}"? Its batches will be kept and moved to another local space.`;
    const ok = await confirmAction({
      title: 'Delete Space',
      message: msg,
      confirmLabel: 'Delete',
    });
    if (!ok) return;
    try {
      await api.deleteSpace(space.id);
      if (state.selectedSpaceId === space.id) state.selectedSpaceId = null;
      showToast(`Deleted Space "${space.name}"`);
      await refreshData();
    } catch (err) {
      showToast(err.message || 'Could not delete space', 5000);
    }
  }
});

els.batchMenu.addEventListener('click', async (e) => {
  const actionBtn = e.target.closest('[data-batch-menu-action]');
  if (!actionBtn || actionBtn.disabled) return;
  const action = actionBtn.dataset.batchMenuAction;
  const id = state.openBatchMenuId;
  closeBatchMenu();
  if (!id) return;

  const b = state.batches.find((x) => x.id === id);
  if (!b) return;

  if (action === 'rename') {
    els.modalBatchTitle.textContent = 'Rename Batch';
    els.formBatch.elements.batchId.value = b.id;
    els.formBatch.elements.name.value = b.name;
    els.formBatch.elements.description.value = b.description || '';
    openModal('modal-batch');
    return;
  }

  if (action === 'export') {
    const res = await api.exportBatchBundle(id);
    if (res?.outPath) {
      showToast(`Exported ${res.count} card(s) to .cardconjurer`);
    } else if (res?.reason) {
      showToast(res.reason);
    }
    return;
  }

  if (action === 'delete') {
    const isCloud = b.kind === 'cloud';
    const retention = state.trashRetentionDays || 7;
    let msg;
    if (isCloud) {
      msg = b.cardCount > 0
        ? `Delete "${b.name}" and its ${b.cardCount} card(s) from this Shared Space? Cloud storage will be freed immediately, and a local copy will be kept in your Batch Trash folder for ${retention} days before permanent removal.`
        : `Delete empty shared batch "${b.name}"? A local copy will be kept in Batch Trash for ${retention} days.`;
    } else {
      msg = b.cardCount > 0
        ? `Move "${b.name}" and its ${b.cardCount} card(s) to Batch Trash? It will be permanently deleted after ${retention} days.`
        : `Move empty batch "${b.name}" to Batch Trash? It will be permanently deleted after ${retention} days.`;
    }
    const ok = await confirmAction({
      title: 'Move Batch to Trash',
      message: msg,
      confirmLabel: 'Move to Trash',
    });
    if (!ok) return;
    if (isCloud && b.cardCount > 0) {
      showSyncProgress({
        title: `Archiving "${b.name}" to Batch Trash`,
        destination: 'Local Batch Trash (7-day recovery)',
        current: 0,
        total: b.cardCount,
        stage: 'Downloading cards…',
      });
    }
    try {
      const res = await api.deleteBatch(id);
      if (state.selectedBatchId === id) {
        state.selectedBatchId = 'all';
      }
      const deletedCount = Number(res?.removedCards) || 0;
      const suffix = isCloud
        ? ` (cloud space freed · kept locally for ${retention} days)`
        : ` (kept in Batch Trash for ${retention} days)`;
      showToast(
        deletedCount > 0
          ? `Moved "${b.name}" (${deletedCount} card${deletedCount === 1 ? '' : 's'}) to Batch Trash${suffix}`
          : `Moved "${b.name}" to Batch Trash${suffix}`,
        4500
      );
      await refreshData();
    } catch (err) {
      showToast(err.message || 'Could not delete batch', 5000);
    } finally {
      hideSyncProgress();
    }
  }
});

document.querySelector('.sidebar')?.addEventListener('scroll', () => {
  closeBatchMenu();
  closeSpaceMenu();
});
window.addEventListener('resize', () => {
  closeBatchMenu();
  closeSpaceMenu();
});

let searchTimer = null;
els.searchInput.addEventListener('input', () => {
  state.search = els.searchInput.value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(refreshData, 120);
});

let lastPrintTypeCounts = { all: 0, holo: 0, 'front-back': 0, front: 0, unassigned: 0 };

function updatePrintTypeFilterCounts(cards = []) {
  const counts = { all: 0, holo: 0, 'front-back': 0, front: 0, unassigned: 0 };
  for (const c of cards || []) {
    counts.all += 1;
    if (c.printType === 'holo') counts.holo += 1;
    else if (c.printType === 'front-back') counts['front-back'] += 1;
    else if (c.printType === 'front') counts.front += 1;
    else counts.unassigned += 1;
  }
  lastPrintTypeCounts = counts;
  const select = els.filterPrintType;
  if (!select) return;
  const labels = {
    all: `All print types (${counts.all})`,
    holo: `Holo (${counts.holo})`,
    'front-back': `Standard (${counts['front-back']})`,
    front: `Front (${counts.front})`,
    unassigned: `Unassigned (${counts.unassigned})`,
  };
  for (const opt of select.options) {
    if (labels[opt.value]) opt.textContent = labels[opt.value];
  }
}

function formatPrintTypeSummary() {
  const selected = els.filterPrintType?.value || 'all';
  if (selected !== 'all') {
    const names = { holo: 'Holo', 'front-back': 'Standard', front: 'Front', unassigned: 'Unassigned' };
    const n = state.cards.length;
    return `Showing ${n} ${names[selected] || ''} card${n === 1 ? '' : 's'}`;
  }
  const c = lastPrintTypeCounts;
  const parts = [];
  if (c.holo) parts.push(`${c.holo} Holo`);
  if (c['front-back']) parts.push(`${c['front-back']} Standard`);
  if (c.front) parts.push(`${c.front} Front`);
  if (c.unassigned && parts.length) parts.push(`${c.unassigned} Unassigned`);
  return parts.join(', ');
}

function currentLibraryFilters() {
  return {
    style: els.filterStyle.value,
    status: els.filterStatus.value,
    printType: els.filterPrintType?.value || 'all',
    sort: els.sortCards.value,
  };
}

function renderFilterCount() {
  const count = [els.filterStyle, els.filterStatus, els.filterPrintType, els.sortCards]
    .filter((field) => field && field.selectedIndex > 0).length;
  els.filterCount.textContent = String(count);
  els.filterCount.hidden = !count;
  els.resetFilters.disabled = !count;
}

function restoreLibraryFilters(saved) {
  for (const [name, field] of Object.entries({
    style: els.filterStyle,
    status: els.filterStatus,
    printType: els.filterPrintType,
    sort: els.sortCards,
  })) {
    if (!field) continue;
    field.value = saved?.[name] ?? field.options[0].value;
    if (field.selectedIndex < 0) field.selectedIndex = 0;
  }
  renderFilterCount();
}

function applyLibraryFilters() {
  renderFilterCount();
  api.saveLibraryFilters(currentLibraryFilters()).catch((err) => showToast(err.message || 'Could not save library filters', 5000));
  refreshData();
}

els.filterPanel.addEventListener('change', applyLibraryFilters);
els.resetFilters.addEventListener('click', () => {
  for (const field of [els.filterStyle, els.filterStatus, els.filterPrintType, els.sortCards]) {
    if (field) field.selectedIndex = 0;
  }
  applyLibraryFilters();
  els.filterStyle.focus();
});

els.selectCards.addEventListener('click', toggleSelectionMode);

async function moveToBatch(ids, targetBatchId, sourceBatchId) {
  if (!ids.length || !targetBatchId || refreshing || state.selectionBusy) return;
  const targetBatch = state.batches.find((b) => b.id === targetBatchId);
  const transferringToCloud = targetBatch?.kind === 'cloud';
  state.selectionBusy = true;
  state.selectionProgress = transferringToCloud ? 'Transferring to Shared Space…' : 'Moving cards…';
  renderSelection();
  if (transferringToCloud) {
    showSyncProgress({
      title: `Transferring to "${targetBatch.name}"`,
      destination: 'Shared Space',
      current: 0,
      total: ids.length,
      stage: 'Uploading cards…',
    });
  }
  try {
    const { count, batchName, copiedToLocal, shared } = await api.moveCards(ids, targetBatchId, sourceBatchId);
    for (const id of ids) state.selectedCards.delete(id);
    if (!state.selectedCards.size) state.selectionMode = false;
    if (!count) {
      showToast(`Already in ${batchName}`);
    } else if (copiedToLocal) {
      showToast(`Copied ${count} ${count === 1 ? 'card' : 'cards'} to ${batchName} (local copy)`);
    } else if (shared) {
      showToast(`Transferred ${count} ${count === 1 ? 'card' : 'cards'} to ${batchName}`);
    } else {
      showToast(`Moved ${count} ${count === 1 ? 'card' : 'cards'} to ${batchName}`);
    }
  } catch (err) {
    showToast(cleanIpcError(err, 'Could not move the cards.'), 5000);
  } finally {
    state.selectionBusy = false;
    state.selectionProgress = '';
    await refreshData();
    hideSyncProgress();
  }
}

function getSelectedCardIdsInOrder() {
  return state.cards.filter((card) => state.selectedCards.has(card.id)).map((card) => card.id);
}

els.moveToBatch.addEventListener('change', () => {
  const target = els.moveToBatch.value;
  els.moveToBatch.value = '';
  moveToBatch(getSelectedCardIdsInOrder(), target, state.selectedBatchId);
});

const cardDragType = 'application/x-cardforge-cards';
const batchDragType = 'application/x-cardforge-batch';
let draggedCards = null;
let draggedBatch = null;
let dropRow = null;
let dropSpaceGroup = null;
let reorderTarget = null; // { row, position: 'before' | 'after' }

function highlightDropRow(row) {
  if (row === dropRow) return;
  dropRow?.classList.remove('is-drop-target');
  row?.classList.add('is-drop-target');
  dropRow = row;
}

function highlightDropSpace(group) {
  if (group === dropSpaceGroup) return;
  dropSpaceGroup?.classList.remove('is-batch-drop-target');
  group?.classList.add('is-batch-drop-target');
  dropSpaceGroup = group;
}

function highlightReorderRow(row, position = null) {
  if (reorderTarget?.row === row && reorderTarget?.position === position) return;
  if (reorderTarget?.row) {
    reorderTarget.row.classList.remove('is-reorder-before', 'is-reorder-after');
  }
  if (row && position) {
    row.classList.add(position === 'before' ? 'is-reorder-before' : 'is-reorder-after');
    reorderTarget = { row, position };
  } else {
    reorderTarget = null;
  }
}

function endCardDrag() {
  draggedCards = null;
  highlightDropRow(null);
  els.viewLibrary.classList.remove('is-dragging');
}

function endBatchDrag() {
  if (draggedBatch?.rowEl) draggedBatch.rowEl.classList.remove('is-batch-dragging');
  draggedBatch = null;
  highlightDropSpace(null);
  highlightReorderRow(null);
}

let hoverPrepTimer = null;
let hoverPrepCardId = null;

els.cardsGrid.addEventListener('mouseover', (e) => {
  const tile = e.target.closest('.card-tile');
  const cardId = tile ? tile.dataset.cardId : null;
  state.hoveredCardId = cardId;

  if (cardId !== hoverPrepCardId) {
    clearTimeout(hoverPrepTimer);
    hoverPrepCardId = cardId;
    if (cardId && !state.cachedPngIds.has(cardId) && !state.preparingPngIds.has(cardId) && state.prewarmingCardId !== cardId && !state.selectionBusy) {
      hoverPrepTimer = setTimeout(() => {
        if (hoverPrepCardId === cardId && !state.cachedPngIds.has(cardId)) {
          api.prioritizePng?.(cardId);
        }
      }, 150);
    }
  }
});

els.cardsGrid.addEventListener('mouseleave', () => {
  state.hoveredCardId = null;
  clearTimeout(hoverPrepTimer);
  hoverPrepCardId = null;
});

// Smooth iPhone-style FLIP card reordering via the Reorder pill handle
let activeCardReorder = null;

function flipReorderGrid(placeholderTile, mutateDom, animatingUntil, flipGenMap) {
  const tiles = [...els.cardsGrid.querySelectorAll('.card-tile')];
  const before = new Map(tiles.map((t) => [t, t.getBoundingClientRect()]));
  mutateDom();
  const moved = [];
  for (const t of tiles) {
    if (t === placeholderTile) continue;
    const prev = before.get(t);
    const next = t.getBoundingClientRect();
    const dx = prev.left - next.left;
    const dy = prev.top - next.top;
    if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) {
      t.style.transition = 'none';
      t.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
      moved.push(t);
    }
  }
  if (!moved.length) return;
  void els.cardsGrid.offsetHeight;
  const now = performance.now();
  for (const t of moved) {
    const gen = (flipGenMap.get(t) || 0) + 1;
    flipGenMap.set(t, gen);
    t.style.transition = 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)';
    t.style.transform = 'translate3d(0, 0, 0)';
    animatingUntil.set(t, now + 225);
    setTimeout(() => {
      if (flipGenMap.get(t) === gen) {
        t.style.transition = '';
        t.style.transform = '';
      }
    }, 260);
  }
}

function startCardReorderDrag(startEvent, tile) {
  if (activeCardReorder || refreshing || state.selectionBusy || !canReorderCardsInCurrentView()) return;
  startEvent.preventDefault();
  startEvent.stopPropagation();

  for (const pop of document.querySelectorAll('.library-popover:popover-open')) {
    try { pop.hidePopover(); } catch {}
  }

  const batchId = state.selectedBatchId;
  const initialRect = tile.getBoundingClientRect();
  const offsetX = startEvent.clientX - initialRect.left;
  const offsetY = startEvent.clientY - initialRect.top;
  const initialTiles = [...els.cardsGrid.querySelectorAll('.card-tile')];
  const initialOrder = initialTiles.map((el) => el.dataset.cardId);

  const clone = tile.cloneNode(true);
  clone.querySelectorAll('.library-popover').forEach((el) => el.remove());
  clone.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'));
  clone.classList.add('card-reorder-floating');
  clone.style.width = `${initialRect.width}px`;
  clone.style.height = `${initialRect.height}px`;
  clone.style.transform = `translate3d(${initialRect.left}px, ${initialRect.top}px, 0) scale(1.03)`;
  document.body.appendChild(clone);

  tile.classList.add('is-reorder-placeholder');
  document.body.classList.add('is-reordering-cards');

  const scrollContainer = document.querySelector('.library-main');
  const animatingUntil = new WeakMap();
  const flipGenMap = new WeakMap();
  let pointerX = startEvent.clientX;
  let pointerY = startEvent.clientY;
  let rafId = null;
  let finished = false;

  const checkSwap = () => {
    const now = performance.now();
    const tiles = [...els.cardsGrid.querySelectorAll('.card-tile')];
    const placeholderIdx = tiles.indexOf(tile);
    if (placeholderIdx === -1) return;

    for (let i = 0; i < tiles.length; i++) {
      const target = tiles[i];
      if (target === tile) continue;
      if ((animatingUntil.get(target) || 0) > now) continue;
      const r = target.getBoundingClientRect();
      const padX = r.width * 0.12;
      const padY = r.height * 0.12;
      if (
        pointerX >= r.left + padX &&
        pointerX <= r.right - padX &&
        pointerY >= r.top + padY &&
        pointerY <= r.bottom - padY
      ) {
        flipReorderGrid(
          tile,
          () => {
            if (placeholderIdx < i) target.after(tile);
            else target.before(tile);
          },
          animatingUntil,
          flipGenMap
        );
        break;
      }
    }
  };

  const tick = () => {
    if (finished) return;
    const x = pointerX - offsetX;
    const y = pointerY - offsetY;
    clone.style.transform = `translate3d(${x}px, ${y}px, 0) scale(1.03)`;

    if (scrollContainer) {
      const sr = scrollContainer.getBoundingClientRect();
      const edge = 68;
      if (pointerY < sr.top + edge && scrollContainer.scrollTop > 0) {
        const factor = Math.max(0.2, (sr.top + edge - pointerY) / edge);
        scrollContainer.scrollTop -= Math.round(14 * factor);
        checkSwap();
      } else if (pointerY > sr.bottom - edge) {
        const factor = Math.max(0.2, (pointerY - (sr.bottom - edge)) / edge);
        scrollContainer.scrollTop += Math.round(14 * factor);
        checkSwap();
      }
    }
    rafId = requestAnimationFrame(tick);
  };

  const onPointerMove = (e) => {
    pointerX = e.clientX;
    pointerY = e.clientY;
    checkSwap();
  };

  const cleanupAndFinish = async (cancelled) => {
    if (finished) return;
    finished = true;
    if (rafId) cancelAnimationFrame(rafId);
    window.removeEventListener('pointermove', onPointerMove, true);
    window.removeEventListener('pointerup', onPointerUp, true);
    window.removeEventListener('pointercancel', onPointerCancel, true);
    window.removeEventListener('keydown', onKeyDown, true);
    activeCardReorder = null;

    if (cancelled) {
      flipReorderGrid(
        tile,
        () => {
          const byId = new Map([...els.cardsGrid.querySelectorAll('.card-tile')].map((el) => [el.dataset.cardId, el]));
          for (const id of initialOrder) {
            const el = byId.get(id);
            if (el) els.cardsGrid.appendChild(el);
          }
        },
        animatingUntil,
        flipGenMap
      );
    }

    const destRect = tile.getBoundingClientRect();
    clone.style.transition = 'transform 190ms cubic-bezier(0.22, 1, 0.36, 1), box-shadow 190ms ease';
    clone.style.transform = `translate3d(${destRect.left}px, ${destRect.top}px, 0) scale(1)`;
    clone.style.boxShadow = '0 4px 14px rgba(0, 0, 0, 0.28)';

    await new Promise((r) => setTimeout(r, 195));
    clone.remove();
    tile.classList.remove('is-reorder-placeholder');
    document.body.classList.remove('is-reordering-cards');

    if (cancelled) {
      if (pendingRefreshAfterReorder) {
        pendingRefreshAfterReorder = false;
        refreshData();
      }
      return;
    }

    const finalOrder = [...els.cardsGrid.querySelectorAll('.card-tile')].map((el) => el.dataset.cardId);
    const changed = finalOrder.length === initialOrder.length && finalOrder.some((id, idx) => id !== initialOrder[idx]);
    if (!changed) {
      if (pendingRefreshAfterReorder) {
        pendingRefreshAfterReorder = false;
        refreshData();
      }
      return;
    }

    // Sync state.cards immediately so there is zero flash or jump
    const cardById = new Map(state.cards.map((c) => [c.id, c]));
    state.cards = finalOrder.map((id) => cardById.get(id)).filter(Boolean);

    const previousSort = els.sortCards.value;
    const switchedToCustom = previousSort !== 'custom';
    if (switchedToCustom) {
      els.sortCards.value = 'custom';
      renderFilterCount();
      api.saveLibraryFilters(currentLibraryFilters()).catch(() => {});
    }

    try {
      await api.reorderCards(batchId, finalOrder, previousSort);
      if (switchedToCustom) {
        showToast('Switched to Custom order', 2400);
      }
      if (pendingRefreshAfterReorder) {
        pendingRefreshAfterReorder = false;
        refreshData();
      }
    } catch (err) {
      showToast(err.message || 'Could not save custom card order', 4500);
      pendingRefreshAfterReorder = false;
      await refreshData();
    }
  };

  const onPointerUp = () => cleanupAndFinish(false);
  const onPointerCancel = () => cleanupAndFinish(true);
  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      cleanupAndFinish(true);
    }
  };

  activeCardReorder = { cancel: () => cleanupAndFinish(true) };
  window.addEventListener('pointermove', onPointerMove, true);
  window.addEventListener('pointerup', onPointerUp, true);
  window.addEventListener('pointercancel', onPointerCancel, true);
  window.addEventListener('keydown', onKeyDown, true);
  rafId = requestAnimationFrame(tick);
}

els.cardsGrid.addEventListener('pointerdown', (e) => {
  const tile = e.target.closest('.card-tile');
  if (!tile) return;
  const reorderPill = e.target.closest('[data-reorder-card]');
  if (reorderPill) {
    tile.draggable = false;
    if (e.button === 0 && !reorderPill.classList.contains('is-preparing')) {
      startCardReorderDrag(e, tile);
    }
    return;
  }
  const control = e.target.closest('button, select, input, .library-popover');
  tile.draggable = !control || control.matches('.card-thumb-btn, .card-checkbox');
});

els.cardsGrid.addEventListener('dragstart', (e) => {
  if (activeCardReorder || e.target.closest('[data-reorder-card]')) {
    e.preventDefault();
    return;
  }
  const tile = e.target.closest('.card-tile');
  if (!tile || !tile.draggable || refreshing || state.selectionBusy) {
    e.preventDefault();
    return;
  }
  const id = tile.dataset.cardId;
  if (!id) {
    e.preventDefault();
    return;
  }
  const ids = state.selectionMode && state.selectedCards.has(id)
    ? getSelectedCardIdsInOrder()
    : [id];
  const selected = new Set(ids);
  const cardsList = state.cards.filter((card) => selected.has(card.id));
  const sources = new Set(cardsList.map((card) => card.batchId));
  const canMoveInApp = !cardsList.some((card) => card.kind === 'cloud' && card.role === 'viewer');
  const allCached = ids.length > 0 && ids.every((cid) => state.cachedPngIds.has(cid));

  if (allCached) {
    // Native OS file drag: drops exact full-resolution lossless PNG directly onto Canva
    // AND still allows dropping onto any sidebar batch inside CardForge!
    draggedCards = { ids, sourceBatchId: state.selectedBatchId, sources, nativeFileDrag: true, canMoveInApp };
    e.preventDefault();
    e.stopPropagation();
    els.viewLibrary.classList.add('is-dragging');
    api.startCardFileDrag(ids);
    return;
  }

  for (const cid of ids) {
    if (!state.cachedPngIds.has(cid)) api.prioritizePng?.(cid);
  }
  if (!canMoveInApp) {
    e.preventDefault();
    e.stopPropagation();
    prepareCardPngs(ids);
    return;
  }
  draggedCards = { ids, sourceBatchId: state.selectedBatchId, sources, nativeFileDrag: false, canMoveInApp, uncachedFallback: true };
  e.dataTransfer.setData(cardDragType, JSON.stringify(ids));
  e.dataTransfer.effectAllowed = 'move';
  els.viewLibrary.classList.add('is-dragging');
});
els.cardsGrid.addEventListener('dragend', (e) => {
  if (draggedCards?.uncachedFallback && e.dataTransfer?.dropEffect === 'none') {
    showToast('Rendering full-res PNG — wait a moment, then drag the card straight onto Canva!', 4200);
  }
  endCardDrag();
});

// Drag Batches across Spaces (Local -> Shared Space for instant teammate sync, Shared -> Local, etc.)
els.batchList.addEventListener('dragstart', (e) => {
  const row = e.target.closest('[data-batch-row]');
  if (!row || refreshing || state.selectionBusy) return;
  closeBatchMenu();
  closeSpaceMenu();
  draggedBatch = {
    batchId: row.dataset.batchRow,
    sourceSpaceId: row.dataset.spaceId,
    kind: row.dataset.batchKind,
    rowEl: row,
  };
  row.classList.add('is-batch-dragging');
  e.dataTransfer.setData(batchDragType, JSON.stringify({ batchId: draggedBatch.batchId }));
  e.dataTransfer.effectAllowed = 'move';
});
els.batchList.addEventListener('dragend', endBatchDrag);

function destinationRow(e) {
  if (!draggedCards || !draggedCards.canMoveInApp || refreshing || state.selectionBusy) return null;
  const validType = draggedCards.nativeFileDrag
    ? e.dataTransfer.types.includes('Files')
    : e.dataTransfer.types.includes(cardDragType);
  if (!validType) return null;
  const row = e.target.closest('[data-batch-row]');
  if (!row || (draggedCards.sources.size === 1 && draggedCards.sources.has(row.dataset.batchRow))) return null;
  const targetBatch = state.batches.find((b) => b.id === row.dataset.batchRow);
  if (targetBatch?.kind === 'cloud' && targetBatch.role === 'viewer') return null;
  return row;
}

function destinationSpaceGroup(e) {
  if (!draggedBatch || refreshing || state.selectionBusy || !e.dataTransfer.types.includes(batchDragType)) return null;
  const group = e.target.closest('[data-space-group]');
  if (!group || group.dataset.spaceGroup === draggedBatch.sourceSpaceId) return null;
  const targetSpace = state.spaces.find((s) => s.id === group.dataset.spaceGroup);
  if (!targetSpace || targetSpace.role === 'viewer') return null;
  return group;
}

async function moveBatchIntoSpace(batchId, targetSpaceId) {
  const batch = state.batches.find((b) => b.id === batchId);
  const targetSpace = state.spaces.find((s) => s.id === targetSpaceId);
  if (!batch || !targetSpace) return;
  const involvesCloud = batch.kind === 'cloud' || targetSpace.kind === 'cloud';
  if (involvesCloud) {
    const verb = batch.kind !== 'cloud' && targetSpace.kind === 'cloud'
      ? 'Sharing'
      : batch.kind === 'cloud' && targetSpace.kind !== 'cloud'
        ? 'Copying'
        : 'Moving';
    showSyncProgress({
      title: `${verb} "${batch.name}"`,
      destination: targetSpace.name,
      current: 0,
      total: Number(batch.cardCount) || 0,
      stage: verb === 'Copying' ? 'Downloading cards…' : 'Uploading cards…',
    });
  }
  try {
    const res = await api.moveBatchToSpace(batchId, targetSpaceId);
    if (res?.kind === 'shared') {
      state.selectedSpaceId = null;
      state.selectedBatchId = res.batchId;
      state.collapsedSpaces.delete(targetSpaceId);
      saveCollapsedSpaces();
      showToast(`Shared "${batch.name}" (${res.count} card${res.count === 1 ? '' : 's'}) to ${res.spaceName} — workmates can see it now!`, 5500);
    } else if (res?.copiedToLocal) {
      state.selectedSpaceId = null;
      state.selectedBatchId = res.batchId;
      showToast(`Copied "${batch.name}" into ${res.spaceName} (local copy)`, 4500);
    } else if (res?.moved) {
      showToast(`Moved "${batch.name}" to ${res.spaceName}`);
    }
    await refreshData();
  } catch (err) {
    showToast(err.message || 'Could not move batch to space', 6000);
  } finally {
    hideSyncProgress();
  }
}

function destinationReorderRow(e) {
  if (!draggedBatch || refreshing || state.selectionBusy || !e.dataTransfer.types.includes(batchDragType)) return null;
  const row = e.target.closest('[data-batch-row]');
  if (!row || row.dataset.spaceId !== draggedBatch.sourceSpaceId) return null;
  if (row.dataset.batchRow === draggedBatch.batchId) return { row, same: true, position: null };
  const rect = row.getBoundingClientRect();
  const position = e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
  return { row, same: false, position };
}

async function reorderBatchInSpace(spaceId, draggedBatchId, targetBatchId, position) {
  const spaceBatches = state.batches.filter((b) => b.spaceId === spaceId);
  const currentIds = spaceBatches.map((b) => b.id);
  const fromIdx = currentIds.indexOf(draggedBatchId);
  const targetIdx = currentIds.indexOf(targetBatchId);
  if (fromIdx === -1 || targetIdx === -1 || draggedBatchId === targetBatchId) return;

  const nextIds = currentIds.filter((id) => id !== draggedBatchId);
  const insertAt = nextIds.indexOf(targetBatchId) + (position === 'after' ? 1 : 0);
  nextIds.splice(insertAt, 0, draggedBatchId);

  if (nextIds.every((id, i) => id === currentIds[i])) return;

  // Optimistic local state update so sidebar reorders immediately with zero flicker
  const byId = new Map(spaceBatches.map((b) => [b.id, b]));
  const reorderedSpaceBatches = nextIds.map((id) => byId.get(id)).filter(Boolean);
  let cursor = 0;
  state.batches = state.batches.map((b) => (b.spaceId === spaceId ? reorderedSpaceBatches[cursor++] : b));
  renderBatches();

  try {
    await api.reorderBatches(spaceId, nextIds);
  } catch (err) {
    showToast(err.message || 'Could not save batch order', 4500);
    await refreshData();
  }
}

els.batchList.addEventListener('dragover', (e) => {
  if (draggedBatch) {
    const reorder = destinationReorderRow(e);
    if (reorder) {
      highlightDropSpace(null);
      if (reorder.same) {
        highlightReorderRow(null);
      } else {
        highlightReorderRow(reorder.row, reorder.position);
      }
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      return;
    }
    highlightReorderRow(null);
    const group = destinationSpaceGroup(e);
    highlightDropSpace(group);
    if (!group) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    return;
  }
  const row = destinationRow(e);
  highlightDropRow(row);
  if (!row) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = draggedCards?.nativeFileDrag ? 'copy' : 'move';
});
els.batchList.addEventListener('dragleave', (e) => {
  if (dropRow && !dropRow.contains(e.relatedTarget)) highlightDropRow(null);
  if (dropSpaceGroup && !dropSpaceGroup.contains(e.relatedTarget)) highlightDropSpace(null);
  if (reorderTarget?.row && !reorderTarget.row.contains(e.relatedTarget)) highlightReorderRow(null);
});
els.batchList.addEventListener('drop', (e) => {
  if (draggedBatch) {
    const reorder = destinationReorderRow(e);
    if (reorder) {
      e.preventDefault();
      const { batchId, sourceSpaceId } = draggedBatch;
      const targetBatchId = reorder.row.dataset.batchRow;
      const position = reorder.position;
      endBatchDrag();
      if (!reorder.same && position) {
        reorderBatchInSpace(sourceSpaceId, batchId, targetBatchId, position);
      }
      return;
    }
    const group = destinationSpaceGroup(e);
    if (!group) return;
    e.preventDefault();
    const { batchId } = draggedBatch;
    const targetSpaceId = group.dataset.spaceGroup;
    endBatchDrag();
    moveBatchIntoSpace(batchId, targetSpaceId);
    return;
  }
  const row = destinationRow(e);
  if (!row) return;
  e.preventDefault();
  const { ids, sourceBatchId } = draggedCards;
  endCardDrag();
  moveToBatch(ids, row.dataset.batchRow, sourceBatchId);
});

els.selectAll.addEventListener('click', () => {
  const allSelected = state.selectedCards.size === state.cards.length;
  state.selectedCards = new Set(allSelected ? [] : state.cards.map((card) => card.id));
  renderSelection();
});

els.cardsGrid.addEventListener('change', (e) => {
  if (!state.selectionMode || !e.target.matches('.card-checkbox')) return;
  const id = e.target.dataset.cardId;
  if (e.target.checked) state.selectedCards.add(id);
  else state.selectedCards.delete(id);
  renderSelection();
});

api.onSelectForDownload(async () => {
  await switchView('library');
  if (!state.selectionMode && state.cards.length) toggleSelectionMode();
});

api.onDownloadProgress(({ current, total }) => {
  state.selectionProgress = `Downloading card ${current} of ${total}…`;
  els.selectionCount.textContent = state.selectionProgress;
});

api.onPngProgress?.(({ current, total }) => {
  if (state.selectionBusy) {
    state.selectionProgress = total > 1 ? `Preparing PNG ${current} of ${total}…` : 'Preparing PNG…';
    els.selectionCount.textContent = state.selectionProgress;
  }
});

api.onPngPrewarmActive?.(({ cardId }) => {
  state.prewarmingCardId = cardId || null;
  updateDragPillStates();
});

api.onFileDragEnded?.(() => {
  setTimeout(() => {
    if (draggedCards?.nativeFileDrag) endCardDrag();
  }, 120);
});

api.onPngCacheUpdated?.((payload) => {
  if (payload?.cleared) {
    state.cachedPngIds.clear();
  }
  for (const id of payload?.cachedIds || []) {
    state.cachedPngIds.add(id);
    if (state.prewarmingCardId === id) state.prewarmingCardId = null;
  }
  for (const id of payload?.removedIds || []) state.cachedPngIds.delete(id);
  updateDragPillStates();
  renderSelection();
  if (els.settingsDialog?.open) refreshPngCacheStatsUi();
});

async function runLibraryAction(action, ids, format) {
  if (refreshing || state.selectionBusy || !ids.length) return;
  const cardsLabel = ids.length === 1 ? '1 card' : `${ids.length} cards`;
  if (action === 'delete') {
    const ok = await confirmAction({
      title: ids.length === 1 ? 'Delete Card' : 'Delete Cards',
      message: `Are you sure you want to permanently delete ${cardsLabel} from your library? This action cannot be undone.`,
      confirmLabel: 'Delete',
    });
    if (!ok) return;
  }
  state.selectionBusy = true;
  state.selectionProgress = action === 'delete' ? 'Deleting…' : 'Preparing download…';
  renderSelection();
  try {
    if (action === 'delete') {
      await api.deleteCards(ids, state.selectedBatchId);
      showToast(`Deleted ${cardsLabel}`);
      state.selectedCards.clear();
      state.selectionMode = false;
    } else {
      if (!state.selectionMode) showToast('Downloading PNG…');
      const result = await api.downloadCardImages(ids, format);
      if (result.canceled) return;
      for (const id of result.savedIds) state.selectedCards.delete(id);
      const saved = result.savedIds.length;
      const messages = [`Downloaded ${saved} ${saved === 1 ? 'image' : 'images'}${saved ? ' to ' + result.directory : ''}.`];
      if (result.skippedCount) messages.push(`Skipped ${result.skippedCount} without a print type.`);
      if (result.failedCount) messages.push(`${result.failedCount} failed.`);
      showToast(messages.join(' '), 6000);
      if (!state.selectedCards.size) state.selectionMode = false;
    }
  } catch (err) {
    showToast(err.message || 'Could not complete the card action', 6000);
  } finally {
    state.selectionBusy = false;
    state.selectionProgress = '';
    renderSelection();
    await refreshData();
  }
}

els.copySelected?.addEventListener('click', () => {
  const ids = getSelectedCardIdsInOrder();
  if (ids.length === 1) copyCardPngToClipboard(ids[0]);
});

els.dragSelected?.addEventListener('click', () => {
  const ids = getSelectedCardIdsInOrder();
  if (!ids.length) return;
  const allReady = ids.every((id) => state.cachedPngIds.has(id));
  if (allReady) {
    showToast(`Grab and drag this green button straight onto your Canva page (${ids.length} full-res PNG${ids.length === 1 ? '' : 's'})!`, 3600);
  } else {
    prepareCardPngs(ids, { showSelectionProgress: true });
  }
});

els.dragSelected?.addEventListener('dragstart', (e) => {
  e.preventDefault();
  e.stopPropagation();
  const ids = getSelectedCardIdsInOrder();
  if (!ids.length || !ids.every((id) => state.cachedPngIds.has(id))) return;
  api.startCardFileDrag(ids);
});

els.downloadSelected.addEventListener('click', () => runLibraryAction('download', getSelectedCardIdsInOrder(), els.downloadFormat.value));
els.deleteSelected.addEventListener('click', () => runLibraryAction('delete', getSelectedCardIdsInOrder()));

els.cardsGrid.addEventListener('toggle', (e) => {
  if (e.newState === 'open' && e.target.matches('.print-menu')) {
    e.target.querySelector('[aria-checked="true"]').focus({ preventScroll: true });
  }
}, true);

els.cardsGrid.addEventListener('keydown', (e) => {
  const option = e.target.closest('[role="menuitemradio"]');
  if (!option) return;
  const options = [...option.parentElement.querySelectorAll('[role="menuitemradio"]')];
  const index = options.indexOf(option);
  const next = { ArrowDown: (index + 1) % options.length, ArrowUp: (index + options.length - 1) % options.length,
    Home: 0, End: options.length - 1 }[e.key];
  if (next === undefined) return;
  e.preventDefault();
  options[next].focus();
});

els.cardsGrid.addEventListener('focusout', (e) => {
  const menu = e.target.closest('.print-menu, .card-more-menu');
  if (menu && e.relatedTarget && !menu.contains(e.relatedTarget) && e.relatedTarget !== menu.previousElementSibling && menu.matches(':popover-open')) {
    menu.hidePopover();
  }
});

els.cardsGrid.addEventListener('click', async (e) => {
  const option = e.target.closest('.print-menu [role="menuitemradio"]');
  if (!option || refreshing || state.selectionBusy) return;
  const tile = option.closest('.card-tile');
  const badge = tile.querySelector('.print-badge');
  const id = tile.dataset.cardId;
  const value = option.dataset.type;
  option.parentElement.hidePopover();
  badge.focus({ preventScroll: true });
  if (badge.dataset.type === value) return;
  try {
    await api.setPrintType(id, value);
    const card = state.cards.find((item) => item.id === id);
    if (!card) return;
    card.printType = value;
    const type = state.appInfo.printTypes.find((item) => item.id === value);
    const label = type?.label || 'Unassigned';
    badge.dataset.type = value;
    badge.title = `Print type · ${label}`;
    badge.setAttribute('aria-label', `Print type for ${card.displayTitle}, ${label}`);
    badge.querySelector('span').textContent = type?.badge || 'Type';
    for (const item of tile.querySelectorAll('[role="menuitemradio"]')) {
      item.setAttribute('aria-checked', String(item.dataset.type === value));
    }
    if (els.filterPrintType?.value && els.filterPrintType.value !== 'all') {
      await refreshData();
    } else {
      updatePrintTypeFilterCounts(state.cards);
      renderBatches();
      renderSelection();
    }
  } catch (err) {
    showToast(err.message || 'Could not save the print type', 5000);
    await refreshData();
  }
});

document.getElementById('btn-settings').addEventListener('click', async () => {
  const location = document.getElementById('download-location');
  const trashLocation = document.getElementById('trash-location');
  const resetTrashBtn = document.getElementById('reset-trash-directory');
  els.settingsDialog.showModal();
  document.getElementById('settings-error').textContent = '';
  refreshPngCacheStatsUi();
  try {
    const info = await api.getAppInfo();
    location.textContent = info.downloadDirectory || 'Choose a folder before your first download.';
    if (trashLocation) {
      trashLocation.textContent = info.trashDirectory || info.defaultTrashDirectory || '';
    }
    if (resetTrashBtn) {
      resetTrashBtn.hidden = !info.trashDirectoryIsCustom;
    }
  } catch (err) {
    document.getElementById('settings-error').textContent = err.message;
  }
});

document.getElementById('choose-trash-directory')?.addEventListener('click', async (e) => {
  const button = e.currentTarget;
  const error = document.getElementById('settings-error');
  const trashLocation = document.getElementById('trash-location');
  const resetTrashBtn = document.getElementById('reset-trash-directory');
  button.disabled = true;
  error.textContent = '';
  try {
    const res = await api.chooseTrashDirectory();
    if (res?.trashDirectory) {
      if (trashLocation) trashLocation.textContent = res.trashDirectory;
      if (resetTrashBtn) resetTrashBtn.hidden = !res.isCustom;
      showToast('Updated Batch Trash folder');
      await refreshData();
    }
  } catch (err) {
    error.textContent = `Could not use this folder for Batch Trash. ${err.message}`;
  } finally {
    button.disabled = false;
  }
});

document.getElementById('open-trash-directory')?.addEventListener('click', () => {
  api.openTrashFolder?.();
});

document.getElementById('reset-trash-directory')?.addEventListener('click', async (e) => {
  const button = e.currentTarget;
  const trashLocation = document.getElementById('trash-location');
  button.disabled = true;
  try {
    const res = await api.resetTrashDirectory();
    if (res?.trashDirectory && trashLocation) {
      trashLocation.textContent = res.trashDirectory;
    }
    button.hidden = true;
    showToast('Reset Batch Trash folder to default');
    await refreshData();
  } catch (err) {
    document.getElementById('settings-error').textContent = err.message || 'Could not reset Batch Trash folder.';
  } finally {
    button.disabled = false;
  }
});

document.getElementById('btn-clear-png-cache')?.addEventListener('click', async (e) => {
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    await api.clearPngCache();
    state.cachedPngIds.clear();
    updateDragPillStates();
    renderSelection();
    await refreshPngCacheStatsUi();
    showToast('Cleared local PNG drag cache');
  } catch (err) {
    showToast(err.message || 'Could not clear PNG cache', 4500);
  } finally {
    await refreshPngCacheStatsUi();
  }
});

document.getElementById('choose-download-directory').addEventListener('click', async (e) => {
  const button = e.currentTarget;
  const error = document.getElementById('settings-error');
  button.disabled = true;
  error.textContent = '';
  try {
    const directory = await api.chooseDownloadDirectory();
    if (directory) document.getElementById('download-location').textContent = directory;
  } catch (err) {
    error.textContent = `Could not use this folder. ${err.message}`;
  } finally {
    button.disabled = false;
  }
});

els.cardsGrid.addEventListener('click', async (e) => {
  if (state.selectionMode) return;
  const reorderPill = e.target.closest('[data-reorder-card]');
  if (reorderPill) {
    return;
  }
  const btn = e.target.closest('[data-action]');
  if (!btn || btn.tagName === 'SELECT') return;
  const menu = btn.closest('.card-more-menu');
  if (menu && menu.matches(':popover-open')) {
    try { menu.hidePopover(); } catch {}
  }
  const { action, cardId } = btn.dataset;

  if (action === 'open') {
    await openCard(cardId);
  } else if (action === 'details') {
    const card = state.cards.find((item) => item.id === cardId);
    if (card) openCardDetails(card);
  } else if (action === 'duplicate') {
    await api.duplicateCard(cardId);
    showToast('Card duplicated');
    await refreshData();
  } else if (action === 'copy-image') {
    await copyCardPngToClipboard(cardId);
  } else if (action === 'download') {
    await runLibraryAction('download', [cardId], 'png');
  } else if (action === 'delete') {
    const card = state.cards.find((c) => c.id === cardId);
    const ok = await confirmAction({
      title: 'Delete Card',
      message: `Are you sure you want to delete "${card?.displayTitle || 'this card'}"? This action cannot be undone.`,
      confirmLabel: 'Delete',
    });
    if (ok) {
      await api.deleteCard(cardId);
      showToast('Card deleted');
      await refreshData();
    }
  }
});

els.cardsGrid.addEventListener('change', async (e) => {
  const sel = e.target.closest('select[data-action="status"]');
  if (!sel) return;
  const cardId = sel.dataset.cardId;
  const newStatus = sel.value;
  sel.dataset.status = newStatus;
  await api.updateCard(cardId, { status: newStatus });
  await refreshData();
  showToast(`Status updated to ${newStatus}`);
});

// Topbar & Empty state buttons
function openCardDetails(card) {
  const form = els.detailsForm;
  form.dataset.cardId = card.id;
  form.elements.libraryTitle.defaultValue = card.displayTitle;
  form.elements.customer.defaultValue = card.customer || '';
  form.elements.notes.defaultValue = card.notes || '';
  form.querySelector('.form-error').hidden = true;
  form.reset();
  els.detailsDialog.showModal();
  form.elements.libraryTitle.select();
}

els.detailsDialog.addEventListener('click', (e) => {
  if (e.target.closest('[data-close-details]')) els.detailsDialog.close();
});

els.detailsForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const form = els.detailsForm;
  const submit = form.querySelector('[type="submit"]');
  if (submit.disabled) return;
  const patch = {};
  for (const [name, value] of new FormData(form)) {
    if (value !== form.elements[name].defaultValue) patch[name] = value.trim();
  }
  if (!Object.keys(patch).length) return els.detailsDialog.close();
  const id = form.dataset.cardId;
  submit.disabled = true;
  try {
    const saved = await api.updateCard(id, patch);
    if (state.activeCardId === id) {
      els.activeCardPill.textContent = saved.displayTitle;
    }
    els.detailsDialog.close();
    await refreshData();
    els.cardsGrid.querySelector(`[data-action="details"][data-card-id="${CSS.escape(id)}"]`)?.focus({ preventScroll: true });
    showToast('Card details saved');
  } catch (err) {
    const error = form.querySelector('.form-error');
    error.textContent = err.message || 'Could not save card details';
    error.hidden = false;
  } finally {
    submit.disabled = false;
  }
});

async function openNewCardModal() {
  const allowed = await requireSignedInForEditor(
    { type: 'newCard' },
    'Sign in or create a free account to create and edit cards.'
  );
  if (!allowed) return;
  els.formNewCard.reset();
  els.newCardArtPath.value = '';
  els.newCardBatch.replaceChildren(...batchOptions(), new Option('Create new batch…', 'new'));
  if (state.selectedBatchId !== 'all' && state.selectedBatchId !== '__trash__') els.newCardBatch.value = state.selectedBatchId;
  els.formNewCard.elements.printType.replaceChildren(new Option('Unassigned', ''),
    ...state.appInfo.printTypes.map((type) => new Option(`${type.badge} · ${type.label}`, type.id)));
  updateNewBatchField();
  openModal('modal-new-card');
}

function updateNewBatchField() {
  const input = els.formNewCard.elements.newBatchName;
  const creating = els.newCardBatch.value === 'new';
  input.disabled = !creating;
  input.closest('label').hidden = !creating;
  input.setCustomValidity('');
}

els.newCardBatch.addEventListener('change', () => {
  updateNewBatchField();
  if (els.newCardBatch.value === 'new') els.formNewCard.elements.newBatchName.focus();
});
els.formNewCard.elements.newBatchName.addEventListener('input', (e) => e.target.setCustomValidity(''));

document.getElementById('btn-new-card').addEventListener('click', openNewCardModal);
document.getElementById('btn-empty-new').addEventListener('click', openNewCardModal);

function openNewBatchModal(spaceId = null) {
  els.modalBatchTitle.textContent = 'New Batch';
  els.formBatch.reset();
  els.formBatch.elements.batchId.value = '';
  els.formBatch.elements.spaceId.value = spaceId || state.selectedSpaceId || state.spaces[0]?.id || '';
  openModal('modal-batch');
}

function renderCloudAccountUi(auth) {
  state.cloudAuth = auth || state.cloudAuth;
  state.authLoaded = true;
  const signedIn = Boolean(state.cloudAuth?.signedIn);
  const cachedUser = !signedIn && state.cloudAuth?.hasPersistedSession ? state.cloudAuth?.cachedUser : null;
  const online = signedIn && Boolean(state.cloudAuth?.connected) && navigator.onLine && !state.cloudAuth?.offline;
  if (els.accountStatusDot) els.accountStatusDot.classList.toggle('is-online', online);
  if (els.accountBtnLabel) {
    if (signedIn) {
      els.accountBtnLabel.textContent = state.cloudAuth.user?.displayName || state.cloudAuth.user?.email || 'Account';
    } else if (cachedUser) {
      els.accountBtnLabel.textContent = `${cachedUser.displayName || cachedUser.email || 'Account'} (Offline)`;
    } else {
      els.accountBtnLabel.textContent = 'Sign in';
    }
    els.btnCloudAccount.title = els.accountBtnLabel.textContent;
  }
  const signedOutView = document.getElementById('account-signed-out-view');
  const signedInView = document.getElementById('account-signed-in-view');
  if (signedOutView) signedOutView.hidden = signedIn;
  if (signedInView) signedInView.hidden = !signedIn;
  if (signedIn) {
    document.getElementById('account-profile-email').textContent = state.cloudAuth.user?.email || '';
    const nameInput = document.getElementById('profile-display-name');
    if (nameInput && document.activeElement !== nameInput) {
      nameInput.value = state.cloudAuth.user?.displayName || '';
    }
  }
  const r2Input = document.getElementById('settings-r2-url');
  if (r2Input && document.activeElement !== r2Input) {
    r2Input.value = state.cloudAuth.r2WorkerUrl || '';
  }
}

function clearAuthMessages() {
  const errEl = document.getElementById('auth-error');
  const infoEl = document.getElementById('auth-info');
  const actionsEl = document.getElementById('auth-error-actions');
  const switchBtn = document.getElementById('btn-auth-switch-signin');
  const verifyBtn = document.getElementById('btn-auth-goto-verify');
  if (errEl) errEl.hidden = true;
  if (infoEl) infoEl.hidden = true;
  if (actionsEl) actionsEl.hidden = true;
  if (switchBtn) switchBtn.hidden = true;
  if (verifyBtn) verifyBtn.hidden = true;
}

function setAuthMode(mode) {
  state.authMode = mode === 'signup' ? 'signup' : 'signin';
  document.getElementById('auth-tab-signin').classList.toggle('is-active', state.authMode === 'signin');
  document.getElementById('auth-tab-signup').classList.toggle('is-active', state.authMode === 'signup');
  document.getElementById('auth-name-field').hidden = state.authMode !== 'signup';
  document.getElementById('btn-auth-submit').textContent = state.authMode === 'signup' ? 'Create Account' : 'Sign In';
  clearAuthMessages();
}

function openAccountModal(mode = 'signin', { gateMessage = '' } = {}) {
  renderCloudAccountUi(state.cloudAuth);
  setAuthMode(mode);
  const titleEl = document.getElementById('modal-account-title');
  const gateBanner = document.getElementById('auth-gate-banner');
  const gateMsgEl = document.getElementById('auth-gate-message');
  const showGate = Boolean(gateMessage) && !state.cloudAuth?.signedIn;
  if (titleEl) {
    titleEl.textContent = showGate ? 'Sign in to CardForge Studio' : 'CardForge Account';
  }
  if (gateBanner) gateBanner.hidden = !showGate;
  if (gateMsgEl && gateMessage) gateMsgEl.textContent = gateMessage;
  openModal('modal-account');
}

let verifyResendTimer = null;

function startVerifyResendCooldown(seconds = 30) {
  const btn = document.getElementById('btn-resend-verify-code');
  if (!btn) return;
  if (verifyResendTimer) {
    clearInterval(verifyResendTimer);
    verifyResendTimer = null;
  }
  let remaining = seconds;
  btn.disabled = true;
  btn.textContent = `Resend in ${remaining}s`;
  verifyResendTimer = setInterval(() => {
    remaining -= 1;
    if (remaining <= 0) {
      clearInterval(verifyResendTimer);
      verifyResendTimer = null;
      btn.disabled = false;
      btn.textContent = 'Resend code';
    } else {
      btn.textContent = `Resend in ${remaining}s`;
    }
  }, 1000);
}

function openVerifyEmailModal({ email, displayName = '' }) {
  state.pendingVerification = { email: String(email || '').trim().toLowerCase(), displayName: String(displayName || '').trim() };
  state.transitioningAuthModal = true;
  closeModal('modal-account');
  state.transitioningAuthModal = false;
  const targetEl = document.getElementById('verify-email-target');
  const inputEl = document.getElementById('verify-code-input');
  const errEl = document.getElementById('verify-email-error');
  const infoEl = document.getElementById('verify-email-info');
  if (targetEl) targetEl.textContent = state.pendingVerification.email;
  if (inputEl) inputEl.value = '';
  if (errEl) errEl.hidden = true;
  if (infoEl) infoEl.hidden = true;
  openModal('modal-verify-email');
  startVerifyResendCooldown(30);
  setTimeout(() => inputEl?.focus(), 40);
}

function openAccountCreatedModal({ displayName = '', email = '' }) {
  state.transitioningAuthModal = true;
  closeModal('modal-account');
  closeModal('modal-verify-email');
  state.transitioningAuthModal = false;
  const nameEl = document.getElementById('created-account-name');
  const emailEl = document.getElementById('created-account-email');
  if (nameEl) nameEl.textContent = displayName || (email ? email.split('@')[0] : 'Member');
  if (emailEl) emailEl.textContent = email || '';
  openModal('modal-account-created');
}

async function openShareSpaceModal(spaceId) {
  const space = state.spaces.find((s) => s.id === spaceId);
  if (!space || space.kind !== 'cloud') return;
  state.shareSpaceId = spaceId;
  const isOwner = space.role === 'owner';
  document.getElementById('modal-share-space-title').textContent = `Share "${space.name}"`;
  document.getElementById('share-invite-code').textContent = space.inviteCode || '—';
  document.getElementById('btn-rotate-invite-code').hidden = !isOwner;
  document.getElementById('share-default-role-row').hidden = !isOwner;
  document.getElementById('share-default-role').value = space.defaultInviteRole || 'editor';
  document.getElementById('btn-leave-shared-space').hidden = isOwner;
  document.getElementById('share-space-error').hidden = true;
  openModal('modal-share-space');
  await refreshShareMembersList(spaceId, isOwner);
}

async function refreshShareMembersList(spaceId, isOwner) {
  const listEl = document.getElementById('share-members-list');
  listEl.innerHTML = '<div class="space-empty-hint">Loading members…</div>';
  try {
    const members = await api.getSpaceMembers(spaceId);
    listEl.innerHTML = members
      .map((m) => `
        <div class="member-row" data-member-id="${escapeHtml(m.user_id)}">
          <div class="member-info">
            <span class="member-name">${escapeHtml(m.display_name || 'Member')}</span>
            <span class="member-email">${escapeHtml(m.email || '')}</span>
          </div>
          <div class="member-actions">
            ${isOwner && m.role !== 'owner'
              ? `<select class="select-input" data-member-role="${escapeHtml(m.user_id)}" aria-label="Role">
                   <option value="editor" ${m.role === 'editor' ? 'selected' : ''}>Editor</option>
                   <option value="viewer" ${m.role === 'viewer' ? 'selected' : ''}>Viewer</option>
                 </select>
                 <button type="button" class="btn btn-ghost is-danger-text" data-member-remove="${escapeHtml(m.user_id)}">Remove</button>`
              : `<span class="member-role-badge">${escapeHtml(m.role)}</span>`}
          </div>
        </div>
      `)
      .join('');
  } catch (err) {
    listEl.innerHTML = `<div class="form-error">${escapeHtml(err.message || 'Could not load members')}</div>`;
  }
}

els.btnCloudAccount?.addEventListener('click', () => openAccountModal('signin'));

els.btnNewSpace?.addEventListener('click', () => {
  els.modalSpaceTitle.textContent = 'New Space';
  els.formSpace.reset();
  els.formSpace.elements.spaceId.value = '';
  document.getElementById('space-kind-wrap').hidden = false;
  document.getElementById('space-role-wrap').hidden = false;
  els.formSpace.elements.kind.value = state.cloudAuth.signedIn ? 'cloud' : 'local';
  document.getElementById('space-role-wrap').hidden = els.formSpace.elements.kind.value !== 'cloud';
  document.getElementById('space-form-error').hidden = true;
  openModal('modal-space');
});

els.formSpace?.elements.kind.addEventListener('change', () => {
  document.getElementById('space-role-wrap').hidden = els.formSpace.elements.kind.value !== 'cloud';
});

els.btnJoinSpace?.addEventListener('click', () => {
  if (!state.cloudAuth.signedIn) {
    showToast('Sign in first to join a Shared Space', 3500);
    openAccountModal('signin');
    return;
  }
  els.formJoinSpace.reset();
  document.getElementById('join-space-error').hidden = true;
  openModal('modal-join-space');
});

for (const tab of document.querySelectorAll('[data-auth-mode]')) {
  tab.addEventListener('click', () => setAuthMode(tab.dataset.authMode));
}

function cleanIpcError(err, fallback = 'Something went wrong.') {
  const raw = String(err?.message || err || '').trim();
  if (!raw) return fallback;
  return raw.replace(/^Error invoking remote method '[^']+':\s*(?:Error:\s*)?/i, '') || fallback;
}

els.formAuth?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(els.formAuth);
  const errEl = document.getElementById('auth-error');
  const actionsEl = document.getElementById('auth-error-actions');
  const switchBtn = document.getElementById('btn-auth-switch-signin');
  const verifyBtn = document.getElementById('btn-auth-goto-verify');
  const submitBtn = document.getElementById('btn-auth-submit');
  clearAuthMessages();
  submitBtn.disabled = true;
  try {
    const payload = {
      email: String(fd.get('email') || '').trim(),
      password: String(fd.get('password') || ''),
      displayName: String(fd.get('displayName') || '').trim(),
    };
    const res = state.authMode === 'signup'
      ? await api.cloudSignUp(payload)
      : await api.cloudSignIn(payload);

    if (res && res.ok === false) {
      errEl.textContent = res.error || 'Authentication failed.';
      errEl.hidden = false;
      if (res.code === 'EMAIL_IN_USE') {
        if (switchBtn) switchBtn.hidden = false;
        if (actionsEl) actionsEl.hidden = false;
      } else if (res.code === 'EMAIL_NOT_CONFIRMED') {
        state.pendingVerification = { email: res.email || payload.email, displayName: payload.displayName };
        if (verifyBtn) verifyBtn.hidden = false;
        if (actionsEl) actionsEl.hidden = false;
      }
      return;
    }

    if (res?.needsConfirmation) {
      openVerifyEmailModal({
        email: res.email || payload.email,
        displayName: res.displayName || payload.displayName,
      });
      return;
    }

    renderCloudAccountUi(res.auth);
    els.formAuth.reset();
    await refreshData();
    if (res?.accountCreated) {
      openAccountCreatedModal({
        displayName: res.auth?.user?.displayName || res.displayName || payload.displayName,
        email: res.auth?.user?.email || res.email || payload.email,
      });
    } else {
      closeModal('modal-account');
      showToast(`Signed in as ${res.auth?.user?.displayName || payload.email}`);
      await resumePendingAuthAction();
    }
  } catch (err) {
    errEl.textContent = cleanIpcError(err, 'Authentication failed.');
    errEl.hidden = false;
  } finally {
    submitBtn.disabled = false;
  }
});

document.getElementById('btn-auth-switch-signin')?.addEventListener('click', () => {
  const emailVal = els.formAuth?.elements.email?.value || '';
  setAuthMode('signin');
  if (els.formAuth?.elements.email) els.formAuth.elements.email.value = emailVal;
  els.formAuth?.elements.password?.focus();
});

document.getElementById('btn-auth-goto-verify')?.addEventListener('click', async () => {
  const email = state.pendingVerification?.email || els.formAuth?.elements.email?.value?.trim() || '';
  if (!email) return;
  openVerifyEmailModal({ email, displayName: state.pendingVerification?.displayName || '' });
  try {
    const res = await api.cloudResendSignupCode({ email });
    const infoEl = document.getElementById('verify-email-info');
    if (res?.ok && infoEl) {
      infoEl.textContent = 'A fresh verification code was sent to your email.';
      infoEl.hidden = false;
    }
  } catch {}
});

document.getElementById('verify-code-input')?.addEventListener('input', (e) => {
  const cleaned = String(e.target.value || '').replace(/[^0-9]/g, '').slice(0, 10);
  if (e.target.value !== cleaned) e.target.value = cleaned;
});

document.getElementById('form-verify-email')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const inputEl = document.getElementById('verify-code-input');
  const errEl = document.getElementById('verify-email-error');
  const infoEl = document.getElementById('verify-email-info');
  const submitBtn = document.getElementById('btn-verify-code-submit');
  if (errEl) errEl.hidden = true;
  if (infoEl) infoEl.hidden = true;
  const email = state.pendingVerification?.email || '';
  const displayName = state.pendingVerification?.displayName || '';
  const token = String(inputEl?.value || '').trim();
  submitBtn.disabled = true;
  submitBtn.textContent = 'Verifying…';
  try {
    const res = await api.cloudVerifySignupCode({ email, token, displayName });
    if (!res?.ok) {
      if (errEl) {
        errEl.textContent = res?.error || 'Invalid or expired verification code.';
        errEl.hidden = false;
      }
      return;
    }
    if (res.auth) renderCloudAccountUi(res.auth);
    els.formAuth?.reset();
    await refreshData();
    openAccountCreatedModal({
      displayName: res.auth?.user?.displayName || res.displayName || displayName,
      email: res.auth?.user?.email || res.email || email,
    });
  } catch (err) {
    if (errEl) {
      errEl.textContent = cleanIpcError(err, 'Verification failed.');
      errEl.hidden = false;
    }
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = 'Verify Account';
  }
});

document.getElementById('btn-resend-verify-code')?.addEventListener('click', async () => {
  const email = state.pendingVerification?.email || '';
  const errEl = document.getElementById('verify-email-error');
  const infoEl = document.getElementById('verify-email-info');
  if (!email) return;
  if (errEl) errEl.hidden = true;
  if (infoEl) infoEl.hidden = true;
  try {
    const res = await api.cloudResendSignupCode({ email });
    if (!res?.ok) {
      if (errEl) {
        errEl.textContent = res?.error || 'Could not resend verification code.';
        errEl.hidden = false;
      }
      return;
    }
    startVerifyResendCooldown(30);
    if (infoEl) {
      infoEl.textContent = 'A new verification code has been sent to your email.';
      infoEl.hidden = false;
    }
  } catch (err) {
    if (errEl) {
      errEl.textContent = cleanIpcError(err, 'Could not resend verification code.');
      errEl.hidden = false;
    }
  }
});

document.getElementById('btn-verify-back')?.addEventListener('click', () => {
  state.transitioningAuthModal = true;
  closeModal('modal-verify-email');
  state.transitioningAuthModal = false;
  openAccountModal('signup', {
    gateMessage: state.pendingAuthAction ? 'Sign in or create a free account to open the Card Editor.' : '',
  });
  if (state.pendingVerification?.email && els.formAuth?.elements.email) {
    els.formAuth.elements.email.value = state.pendingVerification.email;
  }
});

document.getElementById('btn-account-created-done')?.addEventListener('click', () => {
  closeModal('modal-account-created');
});

els.formProfile?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const name = document.getElementById('profile-display-name').value.trim();
  if (!name) return;
  try {
    const auth = await api.cloudUpdateDisplayName(name);
    renderCloudAccountUi(auth);
    showToast('Display name updated');
  } catch (err) {
    showToast(err.message || 'Could not update display name', 5000);
  }
});

document.getElementById('btn-cloud-sync-now')?.addEventListener('click', async () => {
  try {
    const auth = await api.cloudSyncNow();
    renderCloudAccountUi(auth);
    showToast('Synced Shared Spaces');
  } catch (err) {
    showToast(err.message || 'Sync failed', 5000);
  }
});

document.getElementById('btn-cloud-signout')?.addEventListener('click', async () => {
  try {
    const res = await api.cloudSignOut();
    renderCloudAccountUi(res.auth);
    state.selectedSpaceId = null;
    state.selectedBatchId = 'all';
    closeModal('modal-account');
    showToast('Signed out');
    if (state.view === 'editor') {
      await switchView('library');
    } else {
      await refreshData();
    }
  } catch (err) {
    showToast(err.message || 'Could not sign out', 5000);
  }
});

els.formSpace?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(els.formSpace);
  const spaceId = String(fd.get('spaceId') || '');
  const name = String(fd.get('name') || '').trim();
  const description = String(fd.get('description') || '').trim();
  const kind = String(fd.get('kind') || 'local');
  const defaultInviteRole = String(fd.get('defaultInviteRole') || 'editor');
  const errEl = document.getElementById('space-form-error');
  errEl.hidden = true;

  if (!spaceId && kind === 'cloud' && !state.cloudAuth.signedIn) {
    closeModal('modal-space');
    showToast('Sign in first to create a Shared Space', 3500);
    openAccountModal('signin');
    return;
  }

  try {
    if (spaceId) {
      await api.updateSpace(spaceId, { name, description });
      showToast(`Updated Space "${name}"`);
      closeModal('modal-space');
      await refreshData();
    } else {
      const created = await api.createSpace({ name, description, kind, defaultInviteRole });
      closeModal('modal-space');
      await refreshData();
      if (created?.kind === 'cloud') {
        showToast(`Created Shared Space "${created.name}"`);
        openShareSpaceModal(created.id);
      } else {
        showToast(`Created Space "${created.name}"`);
      }
    }
  } catch (err) {
    errEl.textContent = err.message || 'Could not save Space';
    errEl.hidden = false;
  }
});

els.formJoinSpace?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const code = String(new FormData(els.formJoinSpace).get('code') || '').trim();
  const errEl = document.getElementById('join-space-error');
  errEl.hidden = true;
  try {
    const joined = await api.joinSpaceByCode(code);
    closeModal('modal-join-space');
    state.collapsedSpaces.delete(joined.id);
    saveCollapsedSpaces();
    showToast(`Joined Shared Space "${joined.name}"!`);
    await refreshData();
  } catch (err) {
    errEl.textContent = err.message || 'Could not join Space';
    errEl.hidden = false;
  }
});

document.getElementById('btn-copy-invite-code')?.addEventListener('click', async () => {
  const code = document.getElementById('share-invite-code').textContent.trim();
  if (!code || code === '—') return;
  try {
    await navigator.clipboard.writeText(code);
    showToast(`Copied invite code ${code}`);
  } catch {
    showToast(code);
  }
});

document.getElementById('btn-rotate-invite-code')?.addEventListener('click', async () => {
  if (!state.shareSpaceId) return;
  try {
    const nextCode = await api.regenerateSpaceInviteCode(state.shareSpaceId);
    document.getElementById('share-invite-code').textContent = nextCode;
    showToast(`Generated new invite code: ${nextCode}`);
    await refreshData();
  } catch (err) {
    showToast(err.message || 'Could not rotate code', 5000);
  }
});

document.getElementById('share-default-role')?.addEventListener('change', async (e) => {
  if (!state.shareSpaceId) return;
  try {
    await api.updateSpace(state.shareSpaceId, { defaultInviteRole: e.target.value });
    showToast(`Default invite access set to ${e.target.value}`);
    await refreshData();
  } catch (err) {
    showToast(err.message || 'Could not update invite role', 5000);
  }
});

document.getElementById('share-members-list')?.addEventListener('change', async (e) => {
  const sel = e.target.closest('[data-member-role]');
  if (!sel || !state.shareSpaceId) return;
  try {
    await api.updateSpaceMemberRole(state.shareSpaceId, sel.dataset.memberRole, sel.value);
    showToast('Updated member role');
  } catch (err) {
    showToast(err.message || 'Could not update role', 5000);
  }
});

document.getElementById('share-members-list')?.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-member-remove]');
  if (!btn || !state.shareSpaceId) return;
  const ok = await confirmAction({
    title: 'Remove Member',
    message: 'Remove this member from the Shared Space? They will lose access until invited again.',
    confirmLabel: 'Remove',
  });
  if (!ok) return;
  try {
    await api.removeSpaceMember(state.shareSpaceId, btn.dataset.memberRemove);
    await refreshShareMembersList(state.shareSpaceId, true);
    showToast('Removed member');
  } catch (err) {
    showToast(err.message || 'Could not remove member', 5000);
  }
});

document.getElementById('btn-leave-shared-space')?.addEventListener('click', async () => {
  if (!state.shareSpaceId) return;
  const ok = await confirmAction({
    title: 'Leave Space',
    message: 'Are you sure you want to leave this Shared Space? You can rejoin anytime with an invite code.',
    confirmLabel: 'Leave',
  });
  if (!ok) return;
  try {
    await api.leaveSpace(state.shareSpaceId);
    closeModal('modal-share-space');
    state.selectedSpaceId = null;
    state.selectedBatchId = 'all';
    showToast('Left Shared Space');
    await refreshData();
  } catch (err) {
    showToast(err.message || 'Could not leave space', 5000);
  }
});

document.getElementById('btn-save-r2-url')?.addEventListener('click', async () => {
  const input = document.getElementById('settings-r2-url');
  const errEl = document.getElementById('settings-error');
  errEl.textContent = '';
  try {
    const saved = await api.cloudSetR2WorkerUrl(input.value);
    input.value = saved;
    showToast(saved ? 'Cloudflare R2 media Worker connected!' : 'Using Supabase Storage for cloud media');
  } catch (err) {
    errEl.textContent = err.message || 'Invalid R2 Worker URL';
  }
});

async function handleImport() {
  const targetBatch = (state.selectedBatchId === 'all' || state.selectedBatchId === '__trash__') ? null : state.selectedBatchId;
  const res = await api.importCardConjurer(targetBatch);
  if (res?.imported?.length) {
    showToast(`Imported ${res.imported.length} card(s)`);
    await refreshData();
  }
}

document.getElementById('btn-import').addEventListener('click', handleImport);
document.getElementById('btn-empty-import').addEventListener('click', handleImport);

document.getElementById('btn-export-batch').addEventListener('click', async () => {
  const targetBatch = (state.selectedBatchId === 'all' || state.selectedBatchId === '__trash__') ? state.batches[0]?.id : state.selectedBatchId;
  if (!targetBatch) return showToast('No batch available to export');
  const res = await api.exportBatchBundle(targetBatch);
  if (res?.outPath) {
    showToast(`Exported ${res.count} card(s) to .cardconjurer`);
  } else if (res?.reason) {
    showToast(res.reason);
  }
});

document.getElementById('btn-open-folder').addEventListener('click', () => api.openLibraryFolder());
document.getElementById('btn-api-open-folder').addEventListener('click', () => api.openLibraryFolder());

document.getElementById('btn-api-info').addEventListener('click', () => {
  els.infoApiUrl.textContent = state.appInfo?.apiUrl || 'http://127.0.0.1:47821';
  els.infoLibraryDir.textContent = state.appInfo?.libraryDir || '';
  els.modalApi.showModal();
});

document.getElementById('btn-pick-art').addEventListener('click', async () => {
  const fp = await api.pickArtFile();
  if (fp) els.newCardArtPath.value = fp;
});

// Editor toolbar actions
async function triggerEditorSave() {
  if (state.editorLoading) {
    showToast('Card is still loading — wait a moment before saving.', 2600);
    return;
  }
  if (state.editorSaving) return;
  state.editorSaving = true;
  updateEditorSaveButton();
  try {
    const targetBatch = (state.selectedBatchId === 'all' || state.selectedBatchId === '__trash__') ? state.batches[0]?.id : state.selectedBatchId;
    const saved = await api.saveFromEditor(state.activeCardId ? {} : { batchId: targetBatch });
    if (saved) showToast(`Saved "${saved.displayTitle}" to library`);
  } catch (err) {
    showToast(`Save failed: ${err.message}`, 4000);
  } finally {
    state.editorSaving = false;
    updateEditorSaveButton();
  }
}

els.btnEditorSave?.addEventListener('click', triggerEditorSave);

async function triggerEditorUndo() {
  try {
    const res = await api.undoEditor();
    if (res) renderEditorHistory(res);
  } catch (err) {
    showToast(`Undo failed: ${err.message}`);
  }
}

async function triggerEditorRedo() {
  try {
    const res = await api.redoEditor();
    if (res) renderEditorHistory(res);
  } catch (err) {
    showToast(`Redo failed: ${err.message}`);
  }
}

els.btnEditorUndo?.addEventListener('click', triggerEditorUndo);
els.btnEditorRedo?.addEventListener('click', triggerEditorRedo);

document.getElementById('btn-editor-reload').addEventListener('click', () => {
  setEditorLoading(true);
  api.reloadEditor();
});
els.btnEditorBlank.addEventListener('click', async () => {
  try {
    await api.resetEditorBlank();
  } catch (err) {
    showToast(`Could not start a blank card: ${err.message}`, 4000);
  }
});

// Form submissions
els.formNewCard.addEventListener('submit', async (e) => {
  e.preventDefault();
  if (els.formNewCard.getAttribute('aria-busy') === 'true') return;
  const fd = new FormData(els.formNewCard);
  const creatingBatch = els.newCardBatch.value === 'new';
  const newBatchName = String(fd.get('newBatchName') || '').trim();
  if (creatingBatch && !newBatchName) {
    els.formNewCard.elements.newBatchName.setCustomValidity('Enter a batch name.');
    els.formNewCard.reportValidity();
    return;
  }
  const openAfterCreate = e.submitter?.dataset.openAfter !== 'false';
  const primary = fd.get('color') || 'M';
  const secondary = fd.get('secondaryColor') || '';
  const colors = secondary ? [primary, secondary] : [primary];

  const spec = {
    title: fd.get('title'),
    mana: fd.get('mana'),
    ...(creatingBatch ? { newBatchName } : { batchId: fd.get('batchId') }),
    printType: fd.get('printType'),
    type: fd.get('type'),
    pt: fd.get('pt'),
    style: fd.get('style'),
    colors,
    setSymbol: fd.get('setSymbol') || 'blb',
    artist: fd.get('artist') || 'YVOC',
    rules: fd.get('rules'),
    flavor: fd.get('flavor'),
    artPath: fd.get('artPath') || null,
    customer: fd.get('customer') || '',
    legendary: fd.get('legendary') === 'on',
    holoStamp: fd.get('holoStamp') === 'on',
  };
  const submits = els.formNewCard.querySelectorAll('[type="submit"]');
  els.formNewCard.setAttribute('aria-busy', 'true');
  for (const button of submits) button.disabled = true;
  try {
    const created = await api.createCard(spec);
    closeModal('modal-new-card');
    if (creatingBatch || state.selectedBatchId !== 'all') state.selectedBatchId = created.batchId;
    showToast(`Created "${created.displayTitle}"`);
    await refreshData();
    if (openAfterCreate) await openCard(created.id);
  } catch (err) {
    showToast(err.message || 'Could not create the card.', 5000);
  } finally {
    els.formNewCard.removeAttribute('aria-busy');
    for (const button of submits) button.disabled = false;
  }
});

els.formBatch.addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(els.formBatch);
  const id = fd.get('batchId');
  const spaceId = fd.get('spaceId') || null;
  const name = fd.get('name');
  const description = fd.get('description');

  try {
    if (id) {
      await api.updateBatch(id, { name, description });
      showToast(`Updated batch "${name}"`);
    } else {
      const batch = await api.createBatch({ name, description, spaceId });
      state.selectedSpaceId = null;
      state.selectedBatchId = batch.id;
      if (batch.spaceId) {
        state.collapsedSpaces.delete(batch.spaceId);
        saveCollapsedSpaces();
      }
      showToast(`Created batch "${batch.name}"`);
    }
    closeModal('modal-batch');
    await refreshData();
  } catch (err) {
    showToast(err.message || 'Could not save batch', 5000);
  }
});

// Close modal buttons & overlay click & Escape & batch/space menu outside click
document.addEventListener('click', (e) => {
  if (!els.batchMenu.hidden && !e.target.closest('#batch-menu') && !e.target.closest('[data-batch-menu]')) {
    closeBatchMenu();
  }
  if (!els.spaceMenu.hidden && !e.target.closest('#space-menu') && !e.target.closest('[data-space-menu]')) {
    closeSpaceMenu();
  }
  const closeBtn = e.target.closest('[data-close-modal]');
  if (closeBtn) {
    closeModal(closeBtn.dataset.closeModal);
    return;
  }
  if (e.target.classList.contains('modal-overlay')) {
    closeModal(e.target.id);
  }
});

window.addEventListener(
  'wheel',
  (e) => {
    if (state.view !== 'editor' || (!e.ctrlKey && !e.metaKey)) return;
    e.preventDefault();
    api.stepEditorZoom(e.deltaY < 0 ? 1 : -1);
  },
  { passive: false }
);

document.addEventListener('keydown', (e) => {
  if (els.detailsDialog.open || els.settingsDialog.open) return;
  if (e.key === 'Escape') {
    if (document.querySelector('.library-popover:popover-open')) return;
    if (state.view === 'library' && state.selectionMode && !state.selectionBusy && !state.modalOpenCount && !state.openBatchMenuId) {
      toggleSelectionMode();
      els.selectCards.focus();
      return;
    }
    closeBatchMenu();
    closeSpaceMenu();
    for (const id of ['modal-new-card', 'modal-batch', 'modal-space', 'modal-join-space', 'modal-share-space', 'modal-account']) {
      closeModal(id);
    }
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'c' && !e.shiftKey && !e.altKey && state.view === 'library' && state.modalOpenCount === 0) {
    const active = document.activeElement;
    const inEditable = active && (active.matches('input, textarea, select') || active.isContentEditable);
    const hasTextSelection = Boolean(window.getSelection && window.getSelection().toString());
    if (!inEditable && !hasTextSelection) {
      const targetId = state.selectionMode
        ? (state.selectedCards.size === 1 ? getSelectedCardIdsInOrder()[0] : null)
        : state.hoveredCardId;
      if (targetId) {
        e.preventDefault();
        copyCardPngToClipboard(targetId);
        return;
      }
    }
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 't' && state.modalOpenCount === 0) {
    e.preventDefault();
    openNewBrowserTabAndFocus();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'w' && state.view === 'browser' && state.activeBrowserTabId) {
    e.preventDefault();
    api.browserCloseTab(state.activeBrowserTabId).then(applyBrowserState);
    return;
  }
  if ((e.ctrlKey || e.metaKey) && state.view === 'editor' && state.modalOpenCount === 0) {
    const key = e.key.toLowerCase();
    if (key === 's') {
      e.preventDefault();
      triggerEditorSave();
    } else if (key === 'z' && !e.shiftKey && !e.altKey) {
      e.preventDefault();
      triggerEditorUndo();
    } else if ((key === 'y' || (key === 'z' && e.shiftKey)) && !e.altKey) {
      e.preventDefault();
      triggerEditorRedo();
    } else if (e.key === '=' || e.key === '+' || e.code === 'NumpadAdd') {
      e.preventDefault();
      api.stepEditorZoom(1);
    } else if (e.key === '-' || e.key === '_' || e.code === 'NumpadSubtract') {
      e.preventDefault();
      api.stepEditorZoom(-1);
    } else if (e.key === '0' || e.code === 'Numpad0') {
      e.preventDefault();
      api.setEditorZoom(1);
    }
  }
});

// Push events from main process
api.onLibraryChanged(() => {
  refreshData();
});

api.onEditorCardChanged(({ cardId, title }) => {
  state.activeCardId = cardId;
  if (cardId && title) {
    els.activeCardPill.textContent = title;
    els.activeCardPill.hidden = false;
  } else {
    els.activeCardPill.hidden = true;
  }
  if (cardId && state.view !== 'editor') {
    switchView('editor');
  }
});

api.onEditorStatus(({ state: statusState, message }) => {
  if (statusState === 'loading') {
    setEditorLoading(true);
  } else if (statusState === 'ready') {
    setEditorLoading(false);
  } else if (statusState === 'error') {
    setEditorLoading(false);
    if (message) showToast(message, 4000);
  }
});

api.onEditorSaveShortcut(() => {
  if (state.view === 'editor') {
    triggerEditorSave();
  }
});

api.onEditorHistoryState((history) => {
  renderEditorHistory(history);
});

api.onCloudAuthChanged((auth) => {
  const prevSignedIn = Boolean(state.cloudAuth?.signedIn);
  const prevSpaceCount = Number(state.cloudAuth?.spaceCount || 0);
  const prevOffline = Boolean(state.cloudAuth?.offline);
  const prevConnected = Boolean(state.cloudAuth?.connected);
  renderCloudAccountUi(auth);
  if (state.view === 'editor' && !isSignedInForEditor()) {
    switchView('library');
  }
  const nextSignedIn = Boolean(auth?.signedIn);
  const nextSpaceCount = Number(auth?.spaceCount || 0);
  const nextOffline = Boolean(auth?.offline);
  const nextConnected = Boolean(auth?.connected);
  if (prevSignedIn !== nextSignedIn || prevSpaceCount !== nextSpaceCount || prevOffline !== nextOffline || prevConnected !== nextConnected) {
    refreshData();
  }
});

els.btnOfflineRetry?.addEventListener('click', async () => {
  if (!navigator.onLine) {
    showToast('Still offline — connect to the internet and try again.', 4000);
    return;
  }
  const btn = els.btnOfflineRetry;
  btn.disabled = true;
  btn.textContent = 'Connecting…';
  try {
    const auth = await api.cloudSyncNow();
    if (auth) renderCloudAccountUi(auth);
    await refreshData();
  } catch {
    showToast('Must be connected to the internet to load this Shared Space.', 4000);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Try again';
  }
});

window.addEventListener('offline', () => {
  api.cloudSetOnline?.(false).catch(() => {});
  renderCloudAccountUi({ ...(state.cloudAuth || {}), offline: true, connected: false });
  renderBatches();
  renderCards();
});

window.addEventListener('online', () => {
  api.updateAction('online').catch(() => {});
  api.cloudSetOnline?.(true).catch(() => {});
  api.cloudSyncNow()
    .then((auth) => {
      if (auth) renderCloudAccountUi(auth);
      refreshData();
    })
    .catch(() => {});
});

api.onCloudPresenceChanged((presence) => {
  const next = presence || {};
  if (JSON.stringify(state.presenceByCard) === JSON.stringify(next)) return;
  state.presenceByCard = next;
  if (state.view === 'library') renderCards();
});

api.onBatchSyncProgress(({ label, destination, current, total, stage }) => {
  showSyncProgress({
    title: label || 'Syncing…',
    destination: destination || '',
    current,
    total,
    stage: stage || '',
  });
});

// App updates
const updateButton = document.getElementById('btn-update');
const titleUpdate = document.getElementById('title-update');
const settingsUpdateButton = document.getElementById('settings-update-action');

function renderUpdateState({ phase, version, percent, portable }) {
  const controls = {
    idle: ['Check for updates', 'check', 'Checks automatically while the app is open.'],
    checking: ['Checking…', '', 'Checking GitHub for updates…'],
    current: ['Check for updates', 'check', 'You’re up to date.'],
    'check-failed': ['Check again', 'check', 'Couldn’t reach the update feed. Try again later.'],
    available: portable
      ? ['View update', 'release', `Version ${version} is available on GitHub for the portable edition.`]
      : ['Download update', 'download', `Version ${version} is available to download.`],
    downloading: [`Downloading ${percent}%`, '', `Downloading version ${version} · ${percent}%`],
    'download-failed': ['Retry update', 'download', 'Download failed. Try again when you’re connected.'],
    ready: ['Restart to update', 'install', `Version ${version} is ready. Save your work before restarting.`],
    confirming: ['Restart to update', '', `Version ${version} is ready to install.`],
    installing: ['Restarting…', '', `Installing version ${version}.`],
    'install-failed': ['Retry install', 'install', 'Couldn’t start the installer. Try again.'],
  };
  const control = controls[phase];
  document.getElementById('settings-updates').hidden = !control;
  updateButton.hidden = !version || phase === 'checking' || !control;
  titleUpdate.hidden = updateButton.hidden;
  if (!control) return;
  const [label, action, description] = control;
  for (const button of [updateButton, settingsUpdateButton, titleUpdate]) {
    button.disabled = !action;
    button.dataset.updateAction = action;
    button.title = description;
  }
  updateButton.querySelector('span').textContent = label;
  titleUpdate.textContent = {
    available: 'Update', downloading: percent + '%', ready: 'Restart',
    'download-failed': 'Retry', 'install-failed': 'Retry',
  }[phase] || label;
  titleUpdate.setAttribute('aria-label', label + '. ' + description);
  updateButton.setAttribute('aria-label', `${label}. ${description}`);
  settingsUpdateButton.textContent = label;
  document.getElementById('update-status').textContent = description;
}

api.onUpdateState(renderUpdateState);
for (const button of [updateButton, settingsUpdateButton, titleUpdate]) {
  button.addEventListener('click', async () => {
    try {
      await api.updateAction(button.dataset.updateAction);
    } catch (error) {
      showToast(error.message || 'Could not complete the update.', 5000);
    }
  });
}

function syncWindowMaxIcon(isMax) {
  const maximized = Boolean(isMax);
  document.body.classList.toggle('is-maximized', maximized);
  if (els.iconWinMax) els.iconWinMax.hidden = maximized;
  if (els.iconWinRestore) els.iconWinRestore.hidden = !maximized;
  if (els.btnWinMax) {
    els.btnWinMax.title = maximized ? 'Restore' : 'Maximize';
    els.btnWinMax.setAttribute('aria-label', maximized ? 'Restore' : 'Maximize');
  }
}

api.onWindowFocusChanged((focused) => {
  document.body.classList.toggle('is-window-blurred', !focused);
});

els.btnWinMin?.addEventListener('click', () => api.minimizeWindow());
els.btnWinMax?.addEventListener('click', async () => {
  const isMax = await api.toggleMaximizeWindow();
  syncWindowMaxIcon(isMax);
});
els.btnWinClose?.addEventListener('click', () => api.closeWindow());
api.onWindowMaximizedChanged(syncWindowMaxIcon);

// Bootstrap
(async () => {
  state.appInfo = await api.getAppInfo();
  restoreLibraryFilters(state.appInfo.libraryFilters);
  document.getElementById('btn-filter').disabled = false;
  document.getElementById('update-version').textContent = `CardForge Studio ${state.appInfo.version}`;
  renderUpdateState(await api.updateAction('state'));
  const [isMax, history, cloudAuth, presence] = await Promise.all([
    api.isWindowMaximized(),
    api.getEditorHistoryState(),
    api.cloudGetAuthState(),
    api.cloudGetPresence(),
    refreshData(),
    refreshBrowserState(),
  ]);
  if (cloudAuth) renderCloudAccountUi(cloudAuth);
  if (!navigator.onLine) {
    api.cloudSetOnline?.(false).catch(() => {});
    renderBatches();
    renderCards();
  }
  if (presence) state.presenceByCard = presence;
  if (history) renderEditorHistory(history);
  syncWindowMaxIcon(isMax);
})();
