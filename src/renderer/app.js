const api = window.cardForge;

const state = {
  view: 'library', // 'library' | 'editor' | 'browser'
  selectedBatchId: 'all',
  search: '',
  batches: [],
  cards: [],
  selectedCards: new Set(),
  selectionMode: false,
  selectionBusy: false,
  selectionProgress: '',
  browserTabs: [],
  activeBrowserTabId: null,
  currentBrowserUrl: 'https://www.google.com/',
  currentBrowserTitle: 'Google',
  activeCardId: null,
  activeCardTitle: '',
  appInfo: null,
  modalOpenCount: 0,
  openBatchMenuId: null,
  editorZoomPercent: 100,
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
  btnEditorExport: document.getElementById('btn-editor-export-png'),
  batchMenu: document.getElementById('batch-menu'),
  btnWinMin: document.getElementById('btn-win-min'),
  btnWinMax: document.getElementById('btn-win-max'),
  btnWinClose: document.getElementById('btn-win-close'),
  iconWinMax: document.getElementById('icon-win-max'),
  iconWinRestore: document.getElementById('icon-win-restore'),

  viewLibrary: document.getElementById('view-library'),
  viewEditorBackdrop: document.getElementById('view-editor-backdrop'),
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
  batchList: document.getElementById('batch-list'),
  currentBatchTitle: document.getElementById('current-batch-title'),
  currentBatchDesc: document.getElementById('current-batch-desc'),

  searchInput: document.getElementById('search-input'),
  filterPanel: document.getElementById('library-filters'),
  filterCount: document.getElementById('filter-count'),
  resetFilters: document.getElementById('reset-filters'),
  filterStyle: document.getElementById('filter-style'),
  filterStatus: document.getElementById('filter-status'),
  sortCards: document.getElementById('sort-cards'),
  selectionBar: document.getElementById('selection-bar'),
  moveToBatch: document.getElementById('move-to-batch'),
  selectCards: document.getElementById('btn-select-cards'),
  selectAll: document.getElementById('select-all-cards'),
  selectionCount: document.getElementById('selection-count'),
  downloadFormat: document.getElementById('download-format'),
  downloadSelected: document.getElementById('btn-download-selected'),
  deleteSelected: document.getElementById('btn-delete-selected'),
  cardsGrid: document.getElementById('cards-grid'),
  emptyState: document.getElementById('empty-state'),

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

async function syncNativeViews() {
  const noModal = state.modalOpenCount === 0;
  await api.setEditorVisible(state.view === 'editor' && noModal);
  await api.setBrowserVisible(state.view === 'browser' && noModal);
}

async function switchView(view) {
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
  syncNativeViews();
}

// ---- Data Loading & Rendering ----

let refreshVersion = 0;
let displayedBatchId = 'all';
let refreshing = false;

async function refreshData() {
  const version = ++refreshVersion;
  if (displayedBatchId !== state.selectedBatchId) {
    state.selectedCards.clear();
    if (!state.selectionBusy) state.selectionMode = false;
    displayedBatchId = state.selectedBatchId;
  }
  refreshing = true;
  renderSelection();
  try {
    const [batches, allCards, filteredCards] = await Promise.all([
      api.listBatches(),
      api.listCards({}),
      api.listCards({
        batchId: state.selectedBatchId,
        search: state.search,
        ...currentLibraryFilters(),
      }),
    ]);
    if (version !== refreshVersion) return;
    state.selectedCards = new Set(filteredCards.filter((card) => state.selectedCards.has(card.id)).map((card) => card.id));
    state.batches = batches;
    state.cards = filteredCards;
    updateEditorExport(allCards.find((card) => card.id === state.activeCardId)?.printType);
    els.countAll.textContent = String(allCards.length);
    renderBatches();
    renderCards();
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

function renderBatches() {
  els.batchAllBtn.classList.toggle('is-active', state.selectedBatchId === 'all');
  els.moveToBatch.replaceChildren(new Option('Move to…', ''), ...batchOptions());

  els.batchList.innerHTML = state.batches
    .map((b) => {
      const active = state.selectedBatchId === b.id ? 'is-active' : '';
      const menuOpen = state.openBatchMenuId === b.id ? 'is-menu-open' : '';
      return `
        <div class="batch-row ${active} ${menuOpen}" data-batch-row="${escapeHtml(b.id)}">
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
    .join('');

  if (state.selectedBatchId === 'all') {
    els.currentBatchTitle.textContent = 'All Works';
    els.currentBatchDesc.textContent = 'Cards from all batches';
  } else {
    const b = state.batches.find((x) => x.id === state.selectedBatchId);
    els.currentBatchTitle.textContent = b ? b.name : 'Batch';
    els.currentBatchDesc.textContent = b?.description || `${b?.cardCount || 0} card(s) in this batch`;
  }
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

  closeBatchMenu();
  state.openBatchMenuId = batchId;

  const canDelete = state.batches.length > 1;
  const delItem = els.batchMenu.querySelector('[data-batch-menu-action="delete"]');
  if (delItem) {
    delItem.disabled = !canDelete;
    delItem.title = canDelete ? '' : 'Cannot delete the only remaining batch';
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

function renderEditorZoom(percent) {
  state.editorZoomPercent = Math.round(Number(percent) || 100);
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
  els.downloadFormat.disabled = els.downloadSelected.disabled = busy || !downloadable;
  els.downloadSelected.title = count && !downloadable ? 'Choose a print type on a selected card to download it' : 'Download images';
  for (const tile of els.cardsGrid.children) {
    const checkbox = tile.querySelector('.card-checkbox');
    checkbox.checked = state.selectedCards.has(tile.dataset.cardId);
    checkbox.disabled = busy;
    const printBadge = tile.querySelector('.print-badge');
    printBadge.disabled = busy;
    const download = tile.querySelector('[data-action="download"]');
    download.disabled = busy || !printBadge.dataset.type;
    download.title = printBadge.dataset.type ? 'Download PNG' : 'Choose a print type to download PNG';
    tile.querySelector('.card-thumb-btn').inert = selecting;
    tile.querySelector('.card-meta').inert = selecting;
  }
}

function updateEditorExport(printType) {
  const eligible = state.appInfo?.printTypes.some((type) => type.id === printType);
  els.btnEditorExport.disabled = !eligible;
  els.btnEditorExport.title = eligible
    ? 'Download a full-resolution PNG to the print type folder'
    : 'Save the card and choose a print type in the library to export PNG';
}

function toggleSelectionMode() {
  state.selectionMode = !state.selectionMode;
  state.selectedCards.clear();
  renderSelection();
}

function tileAction(action, label, card) {
  return `<button type="button" class="tile-btn" data-action="${action}" data-card-id="${escapeHtml(card.id)}"
      title="${label}" aria-label="${label} — ${escapeHtml(card.displayTitle)}">
    <svg class="card-action-icon" aria-hidden="true"><use href="#icon-card-${action}"></use></svg>
  </button>`;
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
      <svg aria-hidden="true"><use href="#icon-print-${current.id || 'unassigned'}"></use></svg>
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

function renderCards() {
  if (!state.cards.length) {
    els.cardsGrid.innerHTML = '';
    els.emptyState.hidden = false;
    return;
  }

  els.emptyState.hidden = true;
  const apiUrl = state.appInfo?.apiUrl || 'http://127.0.0.1:47821';

  els.cardsGrid.innerHTML = state.cards
    .map((card) => {
      const title = escapeHtml(card.displayTitle);
      const thumbHtml = card.hasThumb
        ? `<img class="card-thumb-img" draggable="false" src="${apiUrl}/thumbs/${encodeURIComponent(card.thumbFile)}?t=${encodeURIComponent(card.updatedAt)}" alt="${title}" loading="lazy" />`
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

      return `
        <article class="card-tile" draggable="true" data-card-id="${escapeHtml(card.id)}">
          ${printPicker(card)}
          <label class="card-pick">
            <input type="checkbox" class="card-checkbox" data-card-id="${escapeHtml(card.id)}" aria-label="Select ${title}" />
          </label>
          <button class="card-thumb-btn" data-action="open" data-card-id="${escapeHtml(card.id)}" title="Open in Card Editor">
            ${thumbHtml}
            <div class="thumb-hover-cta">
              <span class="thumb-hover-badge">Edit in Studio</span>
            </div>
          </button>

          <div class="card-meta">
            <div class="card-title-row">
              <h3 class="card-title" title="${title}">${title}</h3>
              <span class="style-tag">${styleLabel(card.style)}</span>
            </div>
            <div class="card-time">${els.sortCards.value.startsWith('created') ? 'Created ' + formatCardDate(card.createdAt) : 'Saved ' + formatCardDate(card.updatedAt || card.createdAt)}</div>

            <div class="card-controls-row">
              <select class="status-select" data-action="status" data-card-id="${escapeHtml(card.id)}" data-status="${escapeHtml(card.status)}" aria-label="Card status">
                <option value="draft" ${card.status === 'draft' ? 'selected' : ''}>Draft</option>
                <option value="review" ${card.status === 'review' ? 'selected' : ''}>Review</option>
                <option value="ready" ${card.status === 'ready' ? 'selected' : ''}>Ready</option>
                <option value="exported" ${card.status === 'exported' ? 'selected' : ''}>Exported</option>
              </select>

              <div class="tile-actions">
                ${tileAction('details', 'Edit card details', card)}
                ${tileAction('duplicate', 'Duplicate card', card)}
                ${tileAction('download', 'Download PNG', card)}
                ${tileAction('delete', 'Delete card', card)}
              </div>
            </div>
          </div>
        </article>
      `;
    })
    .join('');
}

function batchOptions() {
  return state.batches.map((batch) => new Option(batch.name, batch.id));
}

async function openCard(cardId) {
  await switchView('editor');
  const ok = await api.openCardInEditor(cardId);
  if (!ok) {
    showToast('Could not load card into editor.');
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
  if (bs.title) state.currentBrowserTitle = bs.title;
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
  state.selectedBatchId = 'all';
  refreshData();
});

els.batchList.addEventListener('click', (e) => {
  const menuBtn = e.target.closest('[data-batch-menu]');
  if (menuBtn) {
    e.stopPropagation();
    openBatchMenu(menuBtn.dataset.batchMenu, menuBtn.getBoundingClientRect());
    return;
  }

  const item = e.target.closest('[data-batch-id]');
  if (item) {
    closeBatchMenu();
    state.selectedBatchId = item.dataset.batchId;
    refreshData();
  }
});

els.batchList.addEventListener('contextmenu', (e) => {
  const row = e.target.closest('[data-batch-row]');
  if (!row) return;
  e.preventDefault();
  openBatchMenu(row.dataset.batchRow, {
    left: e.clientX,
    right: e.clientX + 8,
    top: e.clientY,
    bottom: e.clientY,
    width: 8,
  });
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
    if (state.batches.length <= 1) {
      showToast('Cannot delete the only remaining batch');
      return;
    }
    const fallback = state.batches.find((x) => x.id !== id);
    const msg = b.cardCount > 0
      ? `Delete batch "${b.name}"?\n\nIts ${b.cardCount} card(s) will be kept and moved to "${fallback?.name || 'another batch'}".`
      : `Delete empty batch "${b.name}"?`;
    if (!confirm(msg)) return;
    try {
      await api.deleteBatch(id);
      if (state.selectedBatchId === id) {
        state.selectedBatchId = 'all';
      }
      showToast(`Deleted batch "${b.name}"`);
      await refreshData();
    } catch (err) {
      showToast(err.message || 'Could not delete batch');
    }
  }
});

document.querySelector('.sidebar')?.addEventListener('scroll', closeBatchMenu);
window.addEventListener('resize', closeBatchMenu);

els.searchInput.addEventListener('input', () => {
  state.search = els.searchInput.value;
  refreshData();
});

function currentLibraryFilters() {
  return { style: els.filterStyle.value, status: els.filterStatus.value, sort: els.sortCards.value };
}

function renderFilterCount() {
  const count = [els.filterStyle, els.filterStatus, els.sortCards].filter((field) => field.selectedIndex > 0).length;
  els.filterCount.textContent = String(count);
  els.filterCount.hidden = !count;
  els.resetFilters.disabled = !count;
}

function restoreLibraryFilters(saved) {
  for (const [name, field] of Object.entries({ style: els.filterStyle, status: els.filterStatus, sort: els.sortCards })) {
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
  for (const field of [els.filterStyle, els.filterStatus, els.sortCards]) field.selectedIndex = 0;
  applyLibraryFilters();
  els.filterStyle.focus();
});

els.selectCards.addEventListener('click', toggleSelectionMode);

async function moveToBatch(ids, targetBatchId, sourceBatchId) {
  if (!ids.length || !targetBatchId || refreshing || state.selectionBusy) return;
  state.selectionBusy = true;
  state.selectionProgress = 'Moving cards…';
  renderSelection();
  try {
    const { count, batchName } = await api.moveCards(ids, targetBatchId, sourceBatchId);
    for (const id of ids) state.selectedCards.delete(id);
    if (!state.selectedCards.size) state.selectionMode = false;
    showToast(count ? `Moved ${count} ${count === 1 ? 'card' : 'cards'} to ${batchName}` : `Already in ${batchName}`);
  } catch (err) {
    showToast(err.message || 'Could not move the cards.', 5000);
  } finally {
    state.selectionBusy = false;
    state.selectionProgress = '';
    await refreshData();
  }
}

els.moveToBatch.addEventListener('change', () => {
  const target = els.moveToBatch.value;
  els.moveToBatch.value = '';
  moveToBatch([...state.selectedCards], target, state.selectedBatchId);
});

const cardDragType = 'application/x-cardforge-cards';
let draggedCards = null;
let dropRow = null;

function highlightDropRow(row) {
  if (row === dropRow) return;
  dropRow?.classList.remove('is-drop-target');
  row?.classList.add('is-drop-target');
  dropRow = row;
}

function endCardDrag() {
  draggedCards = null;
  highlightDropRow(null);
  els.viewLibrary.classList.remove('is-dragging');
}

els.cardsGrid.addEventListener('pointerdown', (e) => {
  const tile = e.target.closest('.card-tile');
  if (!tile) return;
  const control = e.target.closest('button, select, input');
  tile.draggable = !control || control.matches('.card-thumb-btn, .card-checkbox');
});

els.cardsGrid.addEventListener('dragstart', (e) => {
  const tile = e.target.closest('.card-tile');
  if (!tile || !tile.draggable || refreshing || state.selectionBusy) {
    e.preventDefault();
    return;
  }
  const id = tile.dataset.cardId;
  const ids = state.selectionMode && state.selectedCards.has(id) ? [...state.selectedCards] : [id];
  const selected = new Set(ids);
  const sources = new Set(state.cards.filter((card) => selected.has(card.id)).map((card) => card.batchId));
  draggedCards = { ids, sourceBatchId: state.selectedBatchId, sources };
  e.dataTransfer.setData(cardDragType, JSON.stringify(ids));
  e.dataTransfer.effectAllowed = 'move';
  els.viewLibrary.classList.add('is-dragging');
});
els.cardsGrid.addEventListener('dragend', endCardDrag);

function destinationRow(e) {
  if (!draggedCards || refreshing || state.selectionBusy || !e.dataTransfer.types.includes(cardDragType)) return null;
  const row = e.target.closest('[data-batch-row]');
  if (!row || (draggedCards.sources.size === 1 && draggedCards.sources.has(row.dataset.batchRow))) return null;
  return row;
}

els.batchList.addEventListener('dragover', (e) => {
  const row = destinationRow(e);
  highlightDropRow(row);
  if (!row) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'move';
});
els.batchList.addEventListener('dragleave', (e) => {
  if (!dropRow?.contains(e.relatedTarget)) highlightDropRow(null);
});
els.batchList.addEventListener('drop', (e) => {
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

async function runLibraryAction(action, ids, format) {
  if (refreshing || state.selectionBusy || !ids.length) return;
  const cardsLabel = ids.length === 1 ? '1 card' : `${ids.length} cards`;
  if (action === 'delete' && !confirm(`Permanently delete ${cardsLabel} from your library?`)) return;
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

els.downloadSelected.addEventListener('click', () => runLibraryAction('download', [...state.selectedCards], els.downloadFormat.value));
els.deleteSelected.addEventListener('click', () => runLibraryAction('delete', [...state.selectedCards]));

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
  const menu = e.target.closest('.print-menu');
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
    if (id === state.activeCardId) updateEditorExport(value);
    const type = state.appInfo.printTypes.find((item) => item.id === value);
    const label = type?.label || 'Unassigned';
    badge.dataset.type = value;
    badge.title = `Print type · ${label}`;
    badge.setAttribute('aria-label', `Print type for ${card.displayTitle}, ${label}`);
    badge.querySelector('use').setAttribute('href', `#icon-print-${value || 'unassigned'}`);
    badge.querySelector('span').textContent = type?.badge || 'Type';
    for (const item of tile.querySelectorAll('[role="menuitemradio"]')) {
      item.setAttribute('aria-checked', String(item.dataset.type === value));
    }
    renderSelection();
  } catch (err) {
    showToast(err.message || 'Could not save the print type', 5000);
    await refreshData();
  }
});

document.getElementById('btn-settings').addEventListener('click', async () => {
  const location = document.getElementById('download-location');
  els.settingsDialog.showModal();
  document.getElementById('settings-error').textContent = '';
  try {
    location.textContent = (await api.getAppInfo()).downloadDirectory || 'Choose a folder before your first download.';
  } catch (err) {
    document.getElementById('settings-error').textContent = err.message;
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
  const btn = e.target.closest('[data-action]');
  if (!btn || btn.tagName === 'SELECT') return;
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
  } else if (action === 'download') {
    await runLibraryAction('download', [cardId], 'png');
  } else if (action === 'delete') {
    const card = state.cards.find((c) => c.id === cardId);
    if (confirm(`Delete "${card?.displayTitle || 'this card'}" from your library?`)) {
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
      state.activeCardTitle = saved.displayTitle;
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

function openNewCardModal() {
  els.formNewCard.reset();
  els.newCardArtPath.value = '';
  els.newCardBatch.replaceChildren(...batchOptions(), new Option('Create new batch…', 'new'));
  if (state.selectedBatchId !== 'all') els.newCardBatch.value = state.selectedBatchId;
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

document.getElementById('btn-new-batch').addEventListener('click', () => {
  els.modalBatchTitle.textContent = 'New Batch';
  els.formBatch.reset();
  els.formBatch.elements.batchId.value = '';
  openModal('modal-batch');
});

async function handleImport() {
  const targetBatch = state.selectedBatchId === 'all' ? null : state.selectedBatchId;
  const res = await api.importCardConjurer(targetBatch);
  if (res?.imported?.length) {
    showToast(`Imported ${res.imported.length} card(s)`);
    await refreshData();
  }
}

document.getElementById('btn-import').addEventListener('click', handleImport);
document.getElementById('btn-empty-import').addEventListener('click', handleImport);

document.getElementById('btn-export-batch').addEventListener('click', async () => {
  const targetBatch = state.selectedBatchId === 'all' ? state.batches[0]?.id : state.selectedBatchId;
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
  openModal('modal-api');
});

document.getElementById('btn-pick-art').addEventListener('click', async () => {
  const fp = await api.pickArtFile();
  if (fp) els.newCardArtPath.value = fp;
});

// Editor toolbar actions
document.getElementById('btn-editor-save').addEventListener('click', async () => {
  try {
    const targetBatch = state.selectedBatchId === 'all' ? state.batches[0]?.id : state.selectedBatchId;
    const saved = await api.saveFromEditor(state.activeCardId ? {} : { batchId: targetBatch });
    showToast(`Saved "${saved.displayTitle}" to library`);
  } catch (err) {
    showToast(`Save failed: ${err.message}`);
  }
});

els.btnEditorExport.addEventListener('click', async () => {
  try {
    const res = await api.exportPngFromEditor();
    if (res?.exported) {
      showToast(`Exported PNG to ${res.filePath}`);
    }
  } catch (err) {
    showToast(`Export failed: ${err.message}`);
  }
});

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

document.getElementById('btn-editor-fit-art').addEventListener('click', () => api.fitEditorArt());
document.getElementById('btn-editor-reload').addEventListener('click', () => api.reloadEditor());
document.getElementById('btn-editor-blank').addEventListener('click', () => api.resetEditorBlank());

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
  const name = fd.get('name');
  const description = fd.get('description');

  if (id) {
    await api.updateBatch(id, { name, description });
    showToast(`Updated batch "${name}"`);
  } else {
    const batch = await api.createBatch({ name, description });
    state.selectedBatchId = batch.id;
    showToast(`Created batch "${batch.name}"`);
  }
  closeModal('modal-batch');
  await refreshData();
});

// Close modal buttons & overlay click & Escape & batch menu outside click
document.addEventListener('click', (e) => {
  if (!els.batchMenu.hidden && !e.target.closest('#batch-menu') && !e.target.closest('[data-batch-menu]')) {
    closeBatchMenu();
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
    for (const id of ['modal-new-card', 'modal-batch', 'modal-api']) {
      closeModal(id);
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
      document.getElementById('btn-editor-save').click();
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

api.onEditorCardChanged(({ cardId, title, printType }) => {
  state.activeCardId = cardId;
  updateEditorExport(printType);
  state.activeCardTitle = title || '';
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
  if (statusState === 'error' && message) {
    showToast(message, 4000);
  }
});

api.onEditorZoomChanged(({ percent }) => {
  renderEditorZoom(percent);
});

api.onEditorSaveShortcut(() => {
  if (state.view === 'editor') {
    document.getElementById('btn-editor-save').click();
  }
});

api.onEditorHistoryState((history) => {
  renderEditorHistory(history);
});

// Custom window controls
const updateButton = document.getElementById('btn-update');
const settingsUpdateButton = document.getElementById('settings-update-action');

function renderUpdateState({ phase, version, percent, portable }) {
  const controls = {
    idle: ['Check for updates', 'check', 'Checks automatically while the app is open.'],
    checking: ['Checking…', '', 'Checking GitHub for updates…'],
    current: ['Check for updates', 'check', 'You’re up to date.'],
    'check-failed': ['Check again', 'check', 'Couldn’t reach the update feed. Try again later.'],
    available: portable
      ? ['View update', 'release', `Version ${version} is available on GitHub for the portable edition.`]
      : ['Update', 'download', `Version ${version} is available to download.`],
    downloading: [`${percent}%`, '', `Downloading version ${version} · ${percent}%`],
    'download-failed': ['Retry update', 'download', 'Download failed. Try again when you’re connected.'],
    ready: ['Restart to update', 'install', `Version ${version} is ready. Save your work before restarting.`],
    confirming: ['Restart to update', '', `Version ${version} is ready to install.`],
    installing: ['Restarting…', '', `Installing version ${version}.`],
    'install-failed': ['Retry install', 'install', 'Couldn’t start the installer. Try again.'],
  };
  const control = controls[phase];
  document.getElementById('settings-updates').hidden = !control;
  updateButton.hidden = !version || phase === 'checking' || !control;
  if (!control) return;
  const [label, action, description] = control;
  for (const button of [updateButton, settingsUpdateButton]) {
    button.disabled = !action;
    button.dataset.updateAction = action;
    button.title = description;
  }
  updateButton.querySelector('span').textContent = label;
  updateButton.setAttribute('aria-label', `${label}. ${description}`);
  settingsUpdateButton.textContent = label;
  document.getElementById('update-status').textContent = description;
}

api.onUpdateState(renderUpdateState);
for (const button of [updateButton, settingsUpdateButton]) {
  button.addEventListener('click', async () => {
    try {
      await api.updateAction(button.dataset.updateAction);
    } catch (error) {
      showToast(error.message || 'Could not complete the update.', 5000);
    }
  });
}

function syncWindowMaxIcon(isMax) {
  if (els.iconWinMax) els.iconWinMax.hidden = Boolean(isMax);
  if (els.iconWinRestore) els.iconWinRestore.hidden = !isMax;
  if (els.btnWinMax) {
    els.btnWinMax.title = isMax ? 'Restore' : 'Maximize';
    els.btnWinMax.setAttribute('aria-label', isMax ? 'Restore' : 'Maximize');
  }
}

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
  const [zoom, isMax, history] = await Promise.all([
    api.getEditorZoom(),
    api.isWindowMaximized(),
    api.getEditorHistoryState(),
    refreshData(),
    refreshBrowserState(),
  ]);
  if (zoom) renderEditorZoom(zoom.percent);
  if (history) renderEditorHistory(history);
  syncWindowMaxIcon(isMax);
})();
