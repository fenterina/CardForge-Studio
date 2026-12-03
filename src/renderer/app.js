const api = window.cardForge;

const state = {
  view: 'library', // 'library' | 'editor' | 'browser'
  selectedBatchId: 'all',
  search: '',
  filterStyle: 'all',
  filterStatus: 'all',
  sortBy: 'updated-desc',
  batches: [],
  cards: [],
  bookmarks: [],
  currentBrowserUrl: 'https://www.google.com/',
  currentBrowserTitle: 'Google',
  activeCardId: null,
  activeCardTitle: '',
  appInfo: null,
  modalOpenCount: 0,
};

// Elements
const els = {
  tabLibrary: document.getElementById('tab-library'),
  tabEditor: document.getElementById('tab-editor'),
  tabBrowser: document.getElementById('tab-browser'),
  activeCardPill: document.getElementById('active-card-pill'),
  libraryActions: document.getElementById('library-actions'),
  editorActions: document.getElementById('editor-actions'),
  editorStatusText: document.getElementById('editor-status-text'),

  viewLibrary: document.getElementById('view-library'),
  viewEditorBackdrop: document.getElementById('view-editor-backdrop'),
  viewBrowser: document.getElementById('view-browser'),

  btnBrowserBack: document.getElementById('btn-browser-back'),
  btnBrowserForward: document.getElementById('btn-browser-forward'),
  btnBrowserReload: document.getElementById('btn-browser-reload'),
  btnBrowserPin: document.getElementById('btn-browser-pin'),
  btnBrowserExternal: document.getElementById('btn-browser-external'),
  formBrowserUrl: document.getElementById('form-browser-url'),
  browserUrlInput: document.getElementById('browser-url-input'),
  browserBookmarks: document.getElementById('browser-bookmarks'),

  batchAllBtn: document.getElementById('batch-all-btn'),
  countAll: document.getElementById('count-all'),
  batchList: document.getElementById('batch-list'),
  currentBatchTitle: document.getElementById('current-batch-title'),
  currentBatchDesc: document.getElementById('current-batch-desc'),

  searchInput: document.getElementById('search-input'),
  filterStyle: document.getElementById('filter-style'),
  filterStatus: document.getElementById('filter-status'),
  sortCards: document.getElementById('sort-cards'),
  cardsGrid: document.getElementById('cards-grid'),
  emptyState: document.getElementById('empty-state'),

  modalNewCard: document.getElementById('modal-new-card'),
  formNewCard: document.getElementById('form-new-card'),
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

async function refreshData() {
  const [batches, allCards, filteredCards] = await Promise.all([
    api.listBatches(),
    api.listCards({}),
    api.listCards({
      batchId: state.selectedBatchId,
      search: state.search,
      style: state.filterStyle,
      status: state.filterStatus,
      sort: state.sortBy,
    }),
  ]);

  state.batches = batches;
  state.cards = filteredCards;
  els.countAll.textContent = String(allCards.length);

  renderBatches();
  renderCards();
}

function renderBatches() {
  els.batchAllBtn.classList.toggle('is-active', state.selectedBatchId === 'all');
  const canDelete = state.batches.length > 1;

  els.batchList.innerHTML = state.batches
    .map((b) => {
      const active = state.selectedBatchId === b.id ? 'is-active' : '';
      const delBtn = canDelete
        ? `<button class="batch-edit-btn is-danger" data-delete-batch="${escapeHtml(b.id)}" title="Delete batch">
            <svg width="13" height="13" viewBox="0 0 20 20" fill="none">
              <path d="M4.5 6h11M8 6V4.2h4V6m-6.5 0l.7 10h7.6l.7-10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>`
        : '';
      return `
        <div class="batch-row">
          <button class="batch-item ${active}" data-batch-id="${escapeHtml(b.id)}">
            <span class="batch-label">${escapeHtml(b.name)}</span>
            <span class="batch-count">${b.cardCount}</span>
          </button>
          <div class="batch-row-actions">
            <button class="batch-edit-btn" data-edit-batch="${escapeHtml(b.id)}" title="Rename batch">
              <svg width="13" height="13" viewBox="0 0 20 20" fill="none">
                <path d="M13.8 3.2l3 3L7.2 15.8 3.5 16.5l.7-3.7 9.6-9.6z" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" />
              </svg>
            </button>
            ${delBtn}
          </div>
        </div>
      `;
    })
    .join('');

  if (state.selectedBatchId === 'all') {
    els.currentBatchTitle.textContent = 'All Works';
    els.currentBatchDesc.textContent = 'Click any card to open and edit it live in the Card Editor.';
  } else {
    const b = state.batches.find((x) => x.id === state.selectedBatchId);
    els.currentBatchTitle.textContent = b ? b.name : 'Batch';
    els.currentBatchDesc.textContent = b?.description || `${b?.cardCount || 0} card(s) in this batch`;
  }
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
      const thumbHtml = card.hasThumb
        ? `<img class="card-thumb-img" src="${apiUrl}/thumbs/${encodeURIComponent(card.thumbFile)}?t=${encodeURIComponent(card.updatedAt)}" alt="${escapeHtml(card.title)}" loading="lazy" />`
        : `
          <div class="card-placeholder">
            <div class="placeholder-top">
              <span class="placeholder-title">${escapeHtml(card.title)}</span>
              <span class="placeholder-mana">${escapeHtml(card.mana || '')}</span>
            </div>
            <div class="placeholder-mid">Click to render &amp; edit in Studio</div>
            <div class="placeholder-bottom">
              <span>${escapeHtml(card.type || 'Custom Card')}</span>
              <span>${escapeHtml(card.pt || '')}</span>
            </div>
          </div>
        `;

      return `
        <article class="card-tile" data-card-id="${escapeHtml(card.id)}">
          <button class="card-thumb-btn" data-action="open" data-card-id="${escapeHtml(card.id)}" title="Open in Card Editor">
            ${thumbHtml}
            <div class="thumb-hover-cta">
              <span class="thumb-hover-badge">Edit in Studio</span>
            </div>
          </button>

          <div class="card-meta">
            <div class="card-title-row">
              <h3 class="card-title" title="${escapeHtml(card.title)}">${escapeHtml(card.title)}</h3>
              <span class="style-tag">${styleLabel(card.style)}</span>
            </div>
            <div class="card-time">${state.sortBy.startsWith('created') ? 'Created ' + formatCardDate(card.createdAt) : 'Saved ' + formatCardDate(card.updatedAt || card.createdAt)}</div>

            <div class="card-controls-row">
              <select class="status-select" data-action="status" data-card-id="${escapeHtml(card.id)}" data-status="${escapeHtml(card.status)}" aria-label="Card status">
                <option value="draft" ${card.status === 'draft' ? 'selected' : ''}>Draft</option>
                <option value="review" ${card.status === 'review' ? 'selected' : ''}>Review</option>
                <option value="ready" ${card.status === 'ready' ? 'selected' : ''}>Ready</option>
                <option value="exported" ${card.status === 'exported' ? 'selected' : ''}>Exported</option>
              </select>

              <div class="tile-actions">
                <button class="tile-btn" data-action="duplicate" data-card-id="${escapeHtml(card.id)}" title="Duplicate card">
                  <svg viewBox="0 0 20 20" fill="none">
                    <rect x="7" y="7" width="9.5" height="9.5" rx="1.5" stroke="currentColor" stroke-width="1.6" />
                    <path d="M13 7V5a1.5 1.5 0 0 0-1.5-1.5H5A1.5 1.5 0 0 0 3.5 5v6.5A1.5 1.5 0 0 0 5 13h2" stroke="currentColor" stroke-width="1.6" />
                  </svg>
                </button>
                <button class="tile-btn" data-action="export" data-card-id="${escapeHtml(card.id)}" title="Export .cardconjurer">
                  <svg viewBox="0 0 20 20" fill="none">
                    <path d="M10 12V3m0 0L6.5 6.5M10 3l3.5 3.5M4 15.5h12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
                  </svg>
                </button>
                <button class="tile-btn is-danger" data-action="delete" data-card-id="${escapeHtml(card.id)}" title="Delete card">
                  <svg viewBox="0 0 20 20" fill="none">
                    <path d="M4.5 6h11M8 6V4.2h4V6m-6.5 0l.7 10h7.6l.7-10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" />
                  </svg>
                </button>
              </div>
            </div>
          </div>
        </article>
      `;
    })
    .join('');
}

function populateBatchSelect(selectEl) {
  selectEl.innerHTML = state.batches
    .map((b) => `<option value="${escapeHtml(b.id)}">${escapeHtml(b.name)}</option>`)
    .join('');
  if (state.selectedBatchId !== 'all') {
    selectEl.value = state.selectedBatchId;
  }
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

// Browser tab controls & pinned links
function renderBookmarks() {
  els.browserBookmarks.innerHTML = state.bookmarks
    .map(
      (b) => `
      <span class="bookmark-chip" data-bm-url="${escapeHtml(b.url)}" title="${escapeHtml(b.url)}">
        <span>${escapeHtml(b.title)}</span>
        <button class="bookmark-remove" data-bm-remove="${escapeHtml(b.id)}" title="Remove pinned link">×</button>
      </span>
    `
    )
    .join('');
}

async function refreshBrowserSettings() {
  const s = await api.browserGetSettings();
  state.bookmarks = s.bookmarks || [];
  if (s.lastBrowserUrl && !els.browserUrlInput.value) {
    state.currentBrowserUrl = s.lastBrowserUrl;
    els.browserUrlInput.value = s.lastBrowserUrl;
  }
  renderBookmarks();
}

els.formBrowserUrl.addEventListener('submit', async (e) => {
  e.preventDefault();
  const url = await api.browserNavigate(els.browserUrlInput.value);
  if (url) {
    state.currentBrowserUrl = url;
    els.browserUrlInput.value = url;
  }
});

els.btnBrowserBack.addEventListener('click', () => api.browserBack());
els.btnBrowserForward.addEventListener('click', () => api.browserForward());
els.btnBrowserReload.addEventListener('click', () => api.browserReload());
els.btnBrowserExternal.addEventListener('click', () => {
  const target = els.browserUrlInput.value || state.currentBrowserUrl;
  if (target) api.openExternal(target);
});

els.btnBrowserPin.addEventListener('click', async () => {
  const url = (els.browserUrlInput.value || state.currentBrowserUrl || '').trim();
  if (!url) return showToast('Enter or open a link first');
  const title = (state.currentBrowserTitle || '')
    .replace(/\s*-\s*Google Sheets$/i, '')
    .trim()
    .slice(0, 26) || url.replace(/^https?:\/\//i, '').slice(0, 26);
  const s = await api.browserAddBookmark({ title, url });
  state.bookmarks = s.bookmarks || [];
  renderBookmarks();
  showToast(`Pinned "${title}"`);
});

els.browserBookmarks.addEventListener('click', async (e) => {
  const removeBtn = e.target.closest('[data-bm-remove]');
  if (removeBtn) {
    e.stopPropagation();
    const s = await api.browserRemoveBookmark(removeBtn.dataset.bmRemove);
    state.bookmarks = s.bookmarks || [];
    renderBookmarks();
    return;
  }
  const chip = e.target.closest('[data-bm-url]');
  if (chip) {
    const url = chip.dataset.bmUrl;
    els.browserUrlInput.value = url;
    await api.browserNavigate(url);
  }
});

api.onBrowserState((bs) => {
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
});

els.batchAllBtn.addEventListener('click', () => {
  state.selectedBatchId = 'all';
  refreshData();
});

els.batchList.addEventListener('click', async (e) => {
  const deleteBtn = e.target.closest('[data-delete-batch]');
  if (deleteBtn) {
    const id = deleteBtn.dataset.deleteBatch;
    const b = state.batches.find((x) => x.id === id);
    if (!b) return;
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
    return;
  }

  const editBtn = e.target.closest('[data-edit-batch]');
  if (editBtn) {
    const id = editBtn.dataset.editBatch;
    const b = state.batches.find((x) => x.id === id);
    if (!b) return;
    els.modalBatchTitle.textContent = 'Rename Batch';
    els.formBatch.elements.batchId.value = b.id;
    els.formBatch.elements.name.value = b.name;
    els.formBatch.elements.description.value = b.description || '';
    openModal('modal-batch');
    return;
  }

  const item = e.target.closest('[data-batch-id]');
  if (item) {
    state.selectedBatchId = item.dataset.batchId;
    refreshData();
  }
});

els.searchInput.addEventListener('input', () => {
  state.search = els.searchInput.value;
  refreshData();
});

els.filterStyle.addEventListener('change', () => {
  state.filterStyle = els.filterStyle.value;
  refreshData();
});

els.filterStatus.addEventListener('change', () => {
  state.filterStatus = els.filterStatus.value;
  refreshData();
});

els.sortCards.addEventListener('change', () => {
  state.sortBy = els.sortCards.value;
  refreshData();
});

els.cardsGrid.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-action]');
  if (!btn || btn.tagName === 'SELECT') return;
  const { action, cardId } = btn.dataset;

  if (action === 'open') {
    await openCard(cardId);
  } else if (action === 'duplicate') {
    await api.duplicateCard(cardId);
    showToast('Card duplicated');
    await refreshData();
  } else if (action === 'export') {
    const res = await api.exportCardBundle(cardId);
    if (res?.outPath) showToast(`Exported to ${res.outPath}`);
  } else if (action === 'delete') {
    const card = state.cards.find((c) => c.id === cardId);
    if (confirm(`Delete "${card?.title || 'this card'}" from your library?`)) {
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
  showToast(`Status updated to ${newStatus}`);
});

// Topbar & Empty state buttons
function openNewCardModal() {
  els.formNewCard.reset();
  els.newCardArtPath.value = '';
  populateBatchSelect(els.newCardBatch);
  openModal('modal-new-card');
}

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
    els.editorStatusText.textContent = 'Saving...';
    const targetBatch = state.selectedBatchId === 'all' ? state.batches[0]?.id : state.selectedBatchId;
    const saved = await api.saveFromEditor({ batchId: targetBatch });
    els.editorStatusText.textContent = `Saved "${saved.title}"`;
    showToast(`Saved "${saved.title}" to library`);
  } catch (err) {
    els.editorStatusText.textContent = 'Save failed';
    showToast(`Save failed: ${err.message}`);
  }
});

document.getElementById('btn-editor-export-png').addEventListener('click', async () => {
  try {
    const res = await api.exportPngFromEditor();
    if (res?.exported) {
      showToast(`Exported PNG to ${res.filePath}`);
    }
  } catch (err) {
    showToast(`Export failed: ${err.message}`);
  }
});

document.getElementById('btn-editor-fit-art').addEventListener('click', () => api.fitEditorArt());
document.getElementById('btn-editor-reload').addEventListener('click', () => api.reloadEditor());
document.getElementById('btn-editor-blank').addEventListener('click', () => api.resetEditorBlank());

// Form submissions
let openAfterCreate = true;
els.formNewCard.addEventListener('click', (e) => {
  const submitBtn = e.target.closest('button[type="submit"]');
  if (submitBtn && submitBtn.dataset.openAfter !== undefined) {
    openAfterCreate = submitBtn.dataset.openAfter === 'true';
  }
});

els.formNewCard.addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(els.formNewCard);
  const primary = fd.get('color') || 'M';
  const secondary = fd.get('secondaryColor') || '';
  const colors = secondary ? [primary, secondary] : [primary];

  const created = await api.createCard({
    title: fd.get('title'),
    mana: fd.get('mana'),
    batchId: fd.get('batchId'),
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
  });

  closeModal('modal-new-card');
  showToast(`Created "${created.title}"`);
  await refreshData();

  if (openAfterCreate) {
    await openCard(created.id);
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

// Close modal buttons & overlay click & Escape
document.addEventListener('click', (e) => {
  const closeBtn = e.target.closest('[data-close-modal]');
  if (closeBtn) {
    closeModal(closeBtn.dataset.closeModal);
    return;
  }
  if (e.target.classList.contains('modal-overlay')) {
    closeModal(e.target.id);
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    for (const id of ['modal-new-card', 'modal-batch', 'modal-api']) {
      closeModal(id);
    }
  }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's' && state.view === 'editor') {
    e.preventDefault();
    document.getElementById('btn-editor-save').click();
  }
});

// Push events from main process
api.onLibraryChanged(() => {
  refreshData();
});

api.onEditorCardChanged(({ cardId, title }) => {
  state.activeCardId = cardId;
  state.activeCardTitle = title || '';
  if (title) {
    els.activeCardPill.textContent = title;
    els.activeCardPill.hidden = false;
  } else {
    els.activeCardPill.hidden = true;
  }
  if (cardId && state.view !== 'editor') {
    switchView('editor');
  }
});

api.onEditorStatus(({ message }) => {
  if (message) els.editorStatusText.textContent = message;
});

// Bootstrap
(async () => {
  state.appInfo = await api.getAppInfo();
  await Promise.all([refreshData(), refreshBrowserSettings()]);
})();
