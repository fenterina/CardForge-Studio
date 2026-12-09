(() => {
  if (window.__cfHistoryInstalled) return;
  window.__cfHistoryInstalled = true;

  const MAX_HISTORY = 50;
  const UNDO_STORAGE_KEY = '__cardforge_undo__';
  const BLOB_THRESHOLD = 2048;

  // Deduplicate large strings (e.g., base64 uploaded art/symbols) so snapshots stay tiny in RAM
  const blobToToken = new Map();
  const tokenToBlob = new Map();
  let nextBlobId = 1;

  function dehydrateValue(val) {
    if (typeof val === 'string' && val.length > BLOB_THRESHOLD) {
      let token = blobToToken.get(val);
      if (!token) {
        token = `__CF_BLOB_${nextBlobId++}__`;
        blobToToken.set(val, token);
        tokenToBlob.set(token, val);
      }
      return token;
    }
    if (Array.isArray(val)) {
      return val.map(dehydrateValue);
    }
    if (val && typeof val === 'object') {
      const out = {};
      for (const k of Object.keys(val)) {
        if (k === 'image' || k === 'onload') continue;
        const child = val[k];
        if (typeof child === 'function') continue;
        if (typeof HTMLElement !== 'undefined' && child instanceof HTMLElement) continue;
        out[k] = dehydrateValue(child);
      }
      return out;
    }
    return val;
  }

  function hydrateValue(val) {
    if (typeof val === 'string' && tokenToBlob.has(val)) {
      return tokenToBlob.get(val);
    }
    if (Array.isArray(val)) {
      return val.map(hydrateValue);
    }
    if (val && typeof val === 'object') {
      const out = {};
      for (const k of Object.keys(val)) {
        out[k] = hydrateValue(val[k]);
      }
      return out;
    }
    return val;
  }

  function readUiMeta() {
    const val = (sel) => {
      const el = document.querySelector(sel);
      return el ? String(el.value ?? '') : null;
    };
    return {
      artX: val('#art-x'),
      artY: val('#art-y'),
      artZoom: val('#art-zoom'),
      artRotate: val('#art-rotate'),
    };
  }

  function stableStringify(val) {
    if (val === null || typeof val !== 'object') return JSON.stringify(val);
    if (Array.isArray(val)) return '[' + val.map(stableStringify).join(',') + ']';
    const keys = Object.keys(val).sort();
    const parts = [];
    for (const k of keys) {
      if (val[k] === undefined) continue;
      parts.push(JSON.stringify(k) + ':' + stableStringify(val[k]));
    }
    return '{' + parts.join(',') + '}';
  }

  function captureSnapshot() {
    if (!window.card || typeof window.card !== 'object') return null;
    try {
      const dehydrated = dehydrateValue(window.card);
      const json = stableStringify(dehydrated);
      return {
        json,
        settledJson: json,
        data: dehydrated,
        uiMeta: readUiMeta(),
        ts: Date.now(),
      };
    } catch {
      return null;
    }
  }

  function matchesSnapshot(entry, snap) {
    if (!entry || !snap) return false;
    return entry.json === snap.json || entry.settledJson === snap.json;
  }

  // History state
  let stack = [];
  let index = -1;
  let paused = false;
  let isRestoring = false;
  let pendingRestore = false;
  let restoreCooldownUntil = 0;
  let restoreEpoch = 0;
  let userDirtySinceRestore = true;
  let isPointerDown = false;
  let lastWheelTs = 0;
  let captureTimer = null;
  let focusedTextEl = null;
  let focusedTextStartValue = '';
  let focusedTextDirty = false;

  function getHistoryState(extra = {}) {
    return {
      canUndo: index > 0,
      canRedo: index >= 0 && index < stack.length - 1,
      undoCount: Math.max(0, index),
      redoCount: Math.max(0, stack.length - 1 - index),
      ...extra,
    };
  }

  function notifyHost(extra = {}) {
    try {
      window.postMessage(
        {
          source: 'cf-history',
          type: 'state',
          ...getHistoryState(extra),
        },
        '*'
      );
    } catch {}
  }

  function syncSettledBaseline(expectedEpoch, expectedIndex) {
    if (expectedEpoch !== restoreEpoch || expectedIndex !== index || userDirtySinceRestore || paused || isRestoring) {
      return;
    }
    const currentEntry = stack[index];
    if (!currentEntry) return;
    const settled = captureSnapshot();
    if (settled) {
      currentEntry.settledJson = settled.json;
    }
  }

  function pushSnapshot(snap) {
    if (!snap) return false;
    if (index >= 0 && matchesSnapshot(stack[index], snap)) {
      return false;
    }

    // Drop redo branch when a new user edit happens
    if (index < stack.length - 1) {
      stack = stack.slice(0, index + 1);
    }

    stack.push(snap);
    if (stack.length > MAX_HISTORY) {
      const overflow = stack.length - MAX_HISTORY;
      stack.splice(0, overflow);
    }
    index = stack.length - 1;
    notifyHost();
    return true;
  }

  function resetBaseline() {
    clearTimeout(captureTimer);
    captureTimer = null;
    restoreEpoch += 1;
    userDirtySinceRestore = true;
    blobToToken.clear();
    tokenToBlob.clear();
    const snap = captureSnapshot();
    if (snap) {
      stack = [snap];
      index = 0;
    } else {
      stack = [];
      index = -1;
    }
    notifyHost();
    return getHistoryState();
  }

  function captureActiveTextSelection() {
    const optionsEl = document.querySelector('#text-options');
    const textEditorEl = document.querySelector('#text-editor');
    const keys = Object.keys(window.card?.text || {});
    let idx = typeof window.selectedTextIndex === 'number' ? window.selectedTextIndex : 0;
    if (optionsEl && optionsEl.children && optionsEl.children.length) {
      const domIdx = Array.from(optionsEl.children).findIndex((el) =>
        el.classList && el.classList.contains('selected')
      );
      if (domIdx >= 0) idx = domIdx;
    }
    const key = idx >= 0 && idx < keys.length ? keys[idx] : null;
    const editorFocused = Boolean(textEditorEl && document.activeElement === textEditorEl);
    return { key, index: idx, editorFocused };
  }

  function restoreActiveTextSelection(sel) {
    if (!sel) return;
    const keys = Object.keys(window.card?.text || {});
    if (!keys.length) return;
    let targetIdx = sel.key ? keys.indexOf(sel.key) : -1;
    if (targetIdx === -1 && sel.index >= 0 && sel.index < keys.length) {
      targetIdx = sel.index;
    }
    if (targetIdx < 0) targetIdx = 0;

    const optionsEl = document.querySelector('#text-options');
    if (optionsEl && optionsEl.children && optionsEl.children[targetIdx]) {
      const targetOption = optionsEl.children[targetIdx];
      const alreadySelected = targetOption.classList && targetOption.classList.contains('selected');
      if (!alreadySelected && typeof targetOption.click === 'function') {
        try { targetOption.click(); } catch {}
      }
    }

    const textEditorEl = document.querySelector('#text-editor');
    if (sel.editorFocused && textEditorEl && typeof textEditorEl.focus === 'function') {
      try {
        textEditorEl.focus({ preventScroll: true });
        if (typeof textEditorEl.setSelectionRange === 'function') {
          const len = String(textEditorEl.value || '').length;
          textEditorEl.setSelectionRange(len, len);
        }
        focusedTextEl = textEditorEl;
        focusedTextStartValue = getEditableValue(textEditorEl);
        focusedTextDirty = false;
      } catch {}
    }
  }

  function isTextOnlyDiff(a, b) {
    if (!a || !b || !a.text || !b.text || typeof a.text !== 'object' || typeof b.text !== 'object') {
      return false;
    }
    const keysA = Object.keys(a.text);
    const keysB = Object.keys(b.text);
    if (keysA.length !== keysB.length || keysA.some((k, i) => k !== keysB[i])) {
      return false;
    }
    const topKeys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const k of topKeys) {
      if (k === 'text') continue;
      if (stableStringify(a[k]) !== stableStringify(b[k])) return false;
    }
    return stableStringify(a.text) !== stableStringify(b.text);
  }

  async function tryFastRestoreText(targetSnap) {
    if (!window.card || !targetSnap?.data?.text) return false;
    const sel = captureActiveTextSelection();
    const nextText = hydrateValue(targetSnap.data.text);
    window.card.text = nextText;

    const keys = Object.keys(nextText);
    const activeKey = (sel.key && nextText[sel.key])
      ? sel.key
      : (keys[sel.index] || keys[0] || null);
    const activeField = activeKey ? nextText[activeKey] : null;

    const textEditorEl = document.querySelector('#text-editor');
    const fontSizeEl = document.querySelector('#text-editor-font-size');
    if (activeField) {
      if (textEditorEl) {
        textEditorEl.value = activeField.text ?? '';
      }
      if (fontSizeEl) {
        fontSizeEl.value = activeField.fontSize || 0;
      }
    }

    if (sel.editorFocused && textEditorEl) {
      focusedTextEl = textEditorEl;
      focusedTextStartValue = getEditableValue(textEditorEl);
      focusedTextDirty = false;
    }

    try {
      if (typeof window.drawText === 'function') {
        await window.drawText();
      } else if (typeof window.drawTextBuffer === 'function') {
        window.drawTextBuffer();
      }
    } catch {}
    return true;
  }

  function isArtTransformOnlyDiff(a, b) {
    if (!a || !b) return false;
    const artKeys = new Set(['artX', 'artY', 'artZoom', 'artRotate']);
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    let hasArtDiff = false;
    for (const k of keys) {
      if (artKeys.has(k)) {
        if (a[k] !== b[k]) hasArtDiff = true;
      } else {
        if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) return false;
      }
    }
    return hasArtDiff;
  }

  function tryFastRestoreArt(targetSnap) {
    if (!targetSnap?.uiMeta || typeof window.artEdited !== 'function') return false;
    const xEl = document.querySelector('#art-x');
    const yEl = document.querySelector('#art-y');
    const zEl = document.querySelector('#art-zoom');
    const rEl = document.querySelector('#art-rotate');
    if (!xEl || !yEl || !zEl) return false;

    const { artX, artY, artZoom, artRotate } = targetSnap.uiMeta;
    if (artX === null || artY === null || artZoom === null) return false;

    xEl.value = artX;
    yEl.value = artY;
    zEl.value = artZoom;
    if (rEl && artRotate !== null) {
      rEl.value = artRotate;
    }
    window.artEdited();
    return true;
  }

  async function applySnapshot(targetSnap, prevSnap) {
    if (!targetSnap) return false;

    // Fast path 1: art pan/zoom/rotate only -> instant redraw without reloading frames
    if (prevSnap && isArtTransformOnlyDiff(prevSnap.data, targetSnap.data)) {
      if (tryFastRestoreArt(targetSnap)) {
        return true;
      }
    }

    // Fast path 2: text-only edits -> instant text redraw without calling loadCard()
    // (avoids resetting #text-options back to Mana Cost or flickering frames)
    if (prevSnap && isTextOnlyDiff(prevSnap.data, targetSnap.data)) {
      if (await tryFastRestoreText(targetSnap)) {
        return true;
      }
    }

    if (typeof window.loadCard !== 'function') return false;

    const prevTextSelection = captureActiveTextSelection();
    const hydrated = hydrateValue(targetSnap.data);

    async function sanitizeBlobSource(url) {
      if (typeof url !== 'string' || !url.startsWith('blob:')) return url;
      try {
        const resp = await fetch(url);
        if (resp.ok) return url;
      } catch {}
      return '/img/blank.png';
    }
    hydrated.artSource = await sanitizeBlobSource(hydrated.artSource);
    hydrated.setSymbolSource = await sanitizeBlobSource(hydrated.setSymbolSource);
    hydrated.watermarkSource = await sanitizeBlobSource(hydrated.watermarkSource);

    const payloadStr = JSON.stringify(hydrated);
    let deferredArtSource = null;

    const scrollX = window.scrollX;
    const scrollY = window.scrollY;

    if (window.cardContext) {
      try {
        window.cardContext.setTransform(1, 0, 0, 1, 0, 0);
        window.cardContext.globalCompositeOperation = 'source-over';
        window.cardContext.globalAlpha = 1;
        window.cardContext.filter = 'none';
      } catch {}
    }

    try {
      try {
        localStorage.setItem(UNDO_STORAGE_KEY, payloadStr);
      } catch {
        // Fallback if a huge embedded base64 art image exceeds localStorage quota
        if (typeof hydrated.artSource === 'string' && hydrated.artSource.length > 100000) {
          deferredArtSource = hydrated.artSource;
          const lite = { ...hydrated, artSource: '/img/blank.png' };
          localStorage.setItem(UNDO_STORAGE_KEY, JSON.stringify(lite));
        } else {
          return false;
        }
      }

      await window.loadCard(UNDO_STORAGE_KEY);
    } finally {
      try {
        localStorage.removeItem(UNDO_STORAGE_KEY);
      } catch {}
    }

    // CardConjurer's loadCard() -> loadTextOptions() always clicks the first tab (Mana Cost).
    // Restore the exact text tab & editor focus the user was editing before Undo/Redo.
    restoreActiveTextSelection(prevTextSelection);

    if (deferredArtSource && window.card) {
      window.card.artSource = deferredArtSource;
      if (window.art && typeof window.art === 'object') {
        window.art.src = deferredArtSource;
      }
    }

    // Ensure CardConjurer buffers & canvas finish redrawing cleanly
    const epochAtApply = restoreEpoch;
    const indexAtApply = index;
    const redraw = () => {
      try {
        if (window.cardContext) window.cardContext.setTransform(1, 0, 0, 1, 0, 0);
        if (typeof window.drawFrames === 'function') window.drawFrames();
        if (typeof window.drawTextBuffer === 'function') window.drawTextBuffer();
        if (typeof window.bottomInfoEdited === 'function') window.bottomInfoEdited();
        if (typeof window.drawCard === 'function') window.drawCard();
      } catch {}
      syncSettledBaseline(epochAtApply, indexAtApply);
    };
    redraw();
    setTimeout(redraw, 250);

    try {
      window.scrollTo(scrollX, scrollY);
    } catch {}

    return true;
  }

  async function flushRestore(prevSnap) {
    if (isRestoring) {
      pendingRestore = true;
      return;
    }

    clearTimeout(captureTimer);
    captureTimer = null;
    isRestoring = true;
    let referenceSnap = prevSnap;
    try {
      do {
        pendingRestore = false;
        const target = stack[index];
        if (target) {
          await applySnapshot(target, referenceSnap);
          referenceSnap = target;
        }
      } while (pendingRestore);
    } finally {
      restoreCooldownUntil = Date.now() + 450;
      isRestoring = false;
      syncSettledBaseline(restoreEpoch, index);
      notifyHost();
    }
  }

  function flushPendingCaptureIfNeeded() {
    if (paused || isRestoring || Date.now() < restoreCooldownUntil) return;
    if (captureTimer) {
      clearTimeout(captureTimer);
      captureTimer = null;
    }
    if (!userDirtySinceRestore) return;
    const current = captureSnapshot();
    if (current) pushSnapshot(current);
  }

  async function undo(source = 'api') {
    if (paused) return getHistoryState({ ok: false });

    // Capture any uncommitted in-progress edit right before undoing so Ctrl+Z undoes it
    if (!isRestoring && Date.now() >= restoreCooldownUntil) {
      flushPendingCaptureIfNeeded();
    }

    if (index <= 0) {
      notifyHost();
      return getHistoryState({ ok: false });
    }

    clearTimeout(captureTimer);
    captureTimer = null;
    const prevSnap = stack[index];
    index -= 1;
    restoreEpoch += 1;
    userDirtySinceRestore = false;
    notifyHost({ action: 'undo', source });
    await flushRestore(prevSnap);
    return getHistoryState({ ok: true });
  }

  async function redo(source = 'api') {
    if (paused) return getHistoryState({ ok: false });

    if (index < 0 || index >= stack.length - 1) {
      notifyHost();
      return getHistoryState({ ok: false });
    }

    clearTimeout(captureTimer);
    captureTimer = null;
    const prevSnap = stack[index];
    index += 1;
    restoreEpoch += 1;
    userDirtySinceRestore = false;
    notifyHost({ action: 'redo', source });
    await flushRestore(prevSnap);
    return getHistoryState({ ok: true });
  }

  function markUserEditIntent() {
    if (paused || isRestoring || Date.now() < restoreCooldownUntil) return;
    if (!userDirtySinceRestore) {
      // Lock in the latest settled CardConjurer state before allowing a new edit to diff against it
      syncSettledBaseline(restoreEpoch, index);
      userDirtySinceRestore = true;
    }
  }

  function scheduleCapture(delayMs = 350, fromUserInteraction = true) {
    if (paused || isRestoring || Date.now() < restoreCooldownUntil) return;
    if (fromUserInteraction) markUserEditIntent();
    if (!userDirtySinceRestore) return;
    clearTimeout(captureTimer);
    captureTimer = setTimeout(() => {
      captureTimer = null;
      if (paused || isRestoring || !userDirtySinceRestore || Date.now() < restoreCooldownUntil) return;
      if (isPointerDown || Date.now() - lastWheelTs < 380) {
        scheduleCapture(300, false);
        return;
      }
      const snap = captureSnapshot();
      if (snap) pushSnapshot(snap);
    }, delayMs);
  }

  function captureNow() {
    if (paused || isRestoring || Date.now() < restoreCooldownUntil) return;
    markUserEditIntent();
    clearTimeout(captureTimer);
    captureTimer = null;
    const snap = captureSnapshot();
    if (snap) pushSnapshot(snap);
  }

  function isTextEditableElement(el) {
    if (!el || el === document.body) return false;
    if (el.isContentEditable) return true;
    const tag = el.tagName;
    if (tag === 'TEXTAREA') return !el.readOnly && !el.disabled;
    if (tag === 'INPUT') {
      if (el.readOnly || el.disabled) return false;
      const type = String(el.type || 'text').toLowerCase();
      return type === 'text' || type === 'search' || type === 'url' || type === 'email' || type === 'password';
    }
    return false;
  }

  function getEditableValue(el) {
    if (!el) return '';
    return el.isContentEditable ? el.innerHTML : String(el.value ?? '');
  }

  function reconcileAfterNativeTextHistory(isRedo) {
    // Allow CardConjurer's own input handlers to finish updating window.card
    setTimeout(() => {
      if (paused || isRestoring) return;
      const snap = captureSnapshot();
      if (!snap) return;

      // Avoid double-undo: if native text undo brought window.card back to the previous
      // card snapshot, step index back instead of pushing a duplicate snapshot.
      if (!isRedo && index > 0 && matchesSnapshot(stack[index - 1], snap)) {
        index -= 1;
        userDirtySinceRestore = false;
        notifyHost();
        return;
      }
      if (isRedo && index < stack.length - 1 && matchesSnapshot(stack[index + 1], snap)) {
        index += 1;
        userDirtySinceRestore = false;
        notifyHost();
        return;
      }
      // Otherwise keep the current snapshot aligned if we are still in the same text edit
      if (index >= 0 && !matchesSnapshot(stack[index], snap)) {
        scheduleCapture(700);
      }
    }, 30);
  }

  // Keyboard shortcut handler: Ctrl+Z (Undo), Ctrl+Y / Ctrl+Shift+Z (Redo)
  window.addEventListener(
    'keydown',
    (e) => {
      if ((!e.ctrlKey && !e.metaKey) || e.altKey) return;
      const key = String(e.key || '').toLowerCase();
      const isUndo = key === 'z' && !e.shiftKey;
      const isRedo = key === 'y' || (key === 'z' && e.shiftKey);
      if (!isUndo && !isRedo) return;

      const active = document.activeElement;
      if (isTextEditableElement(active) && active === focusedTextEl && focusedTextDirty) {
        const before = getEditableValue(active);
        // Do not let native undo dig past the value present when this field was focused
        const canTryNative = isRedo || before !== focusedTextStartValue;
        if (canTryNative) {
          e.preventDefault();
          e.stopImmediatePropagation();

          // Commit any uncommitted text edit before native undo so the toolbar Redo button stays synced
          if (!isRedo && !isRestoring && Date.now() >= restoreCooldownUntil) {
            flushPendingCaptureIfNeeded();
          }

          try {
            document.execCommand(isRedo ? 'redo' : 'undo');
          } catch {}
          const after = getEditableValue(active);

          if (after !== before) {
            reconcileAfterNativeTextHistory(isRedo);
            return;
          }
          // Native text stack exhausted -> fall through to card-level history
          if (isRedo) {
            redo('keyboard');
          } else {
            undo('keyboard');
          }
          return;
        }
      }

      e.preventDefault();
      e.stopImmediatePropagation();
      if (isRedo) {
        redo('keyboard');
      } else {
        undo('keyboard');
      }
    },
    { capture: true }
  );

  // Track focus session for text fields so native undo only applies to active typing
  document.addEventListener(
    'focusin',
    (e) => {
      if (isTextEditableElement(e.target)) {
        focusedTextEl = e.target;
        focusedTextStartValue = getEditableValue(e.target);
        focusedTextDirty = false;
      } else {
        focusedTextEl = null;
        focusedTextStartValue = '';
        focusedTextDirty = false;
      }
    },
    { capture: true }
  );

  document.addEventListener(
    'focusout',
    (e) => {
      if (e.target === focusedTextEl) {
        focusedTextEl = null;
        focusedTextStartValue = '';
        focusedTextDirty = false;
      }
    },
    { capture: true }
  );

  // Track interaction boundaries so drags, wheel zooms, and typing collapse into clean steps
  document.addEventListener(
    'pointerdown',
    () => {
      // Flush any prior uncommitted edit before a new drag begins
      if (!paused && !isRestoring && Date.now() >= restoreCooldownUntil) {
        if (index === -1) {
          resetBaseline();
        } else if (captureTimer) {
          captureNow();
        } else {
          markUserEditIntent();
        }
      }
      isPointerDown = true;
    },
    { capture: true }
  );

  const onPointerEnd = () => {
    if (!isPointerDown) return;
    isPointerDown = false;
    scheduleCapture(120);
  };
  window.addEventListener('pointerup', onPointerEnd, { capture: true });
  window.addEventListener('pointercancel', onPointerEnd, { capture: true });

  document.addEventListener(
    'wheel',
    (e) => {
      if (e.ctrlKey || e.metaKey) return;
      if (Date.now() - lastWheelTs > 500 && captureTimer) {
        captureNow();
      } else {
        markUserEditIntent();
      }
      lastWheelTs = Date.now();
      scheduleCapture(450);
    },
    { capture: true, passive: true }
  );

  document.addEventListener(
    'input',
    (e) => {
      const target = e.target;
      if (isTextEditableElement(target)) {
        if (target === focusedTextEl) {
          focusedTextDirty = true;
        }
        // Give native typing bursts room before committing a card snapshot
        scheduleCapture(800);
      } else {
        scheduleCapture(300);
      }
    },
    { capture: true }
  );

  document.addEventListener(
    'change',
    () => {
      scheduleCapture(180);
    },
    { capture: true }
  );

  document.addEventListener(
    'blur',
    (e) => {
      if (isTextEditableElement(e.target)) {
        scheduleCapture(80);
      }
    },
    { capture: true }
  );

  document.addEventListener(
    'click',
    () => {
      scheduleCapture(220);
    },
    { capture: true }
  );

  document.addEventListener(
    'drop',
    () => {
      scheduleCapture(400);
    },
    { capture: true }
  );

  // Safety-net observer for async CardConjurer operations (Scryfall fetch, file uploads, frame pack loads)
  setInterval(() => {
    if (document.hidden || paused || isRestoring || isPointerDown || Date.now() < restoreCooldownUntil) return;
    if (Date.now() - lastWheelTs < 450) return;
    if (captureTimer) return;
    if (isTextEditableElement(document.activeElement)) return;
    const snap = captureSnapshot();
    if (!snap) return;
    if (!userDirtySinceRestore) {
      // Absorb async CardConjurer normalization after Undo/Redo without wiping the redo branch
      if (index >= 0 && stack[index]) stack[index].settledJson = snap.json;
      return;
    }
    if (index === -1 || !matchesSnapshot(stack[index], snap)) {
      pushSnapshot(snap);
    }
  }, 800);

  // Seed initial baseline once CardConjurer initializes window.card
  const seedInterval = setInterval(() => {
    if (window.card && typeof window.loadCard === 'function' && window.cardCanvas) {
      clearInterval(seedInterval);
      if (stack.length === 0) {
        resetBaseline();
      }
    }
  }, 250);

  window.__cfHistory = {
    undo: () => undo('toolbar'),
    redo: () => redo('toolbar'),
    resetBaseline,
    captureNow,
    cardSignature: () => captureSnapshot()?.json ?? null,
    matchesSavedCard: (signature) => typeof signature === 'string' && !paused && !isRestoring &&
      !pendingRestore && !isPointerDown && signature === captureSnapshot()?.json,
    isPristineBlank: () => {
      const card = window.card;
      if (!card || paused || isRestoring || isPointerDown || captureTimer || index !== 0 || stack.length !== 1) return false;
      if (card.frames?.length || Object.values(card.text || {}).some((box) => String(box?.text ?? '').trim())) return false;
      if ([card.artSource, card.setSymbolSource, card.watermarkSource].some((src) => src && src !== '/img/blank.png')) return false;
      return matchesSnapshot(stack[0], captureSnapshot());
    },
    setPaused: (val) => {
      paused = Boolean(val);
      if (paused) {
        clearTimeout(captureTimer);
        captureTimer = null;
      }
    },
    getState: () => getHistoryState(),
  };
})();
