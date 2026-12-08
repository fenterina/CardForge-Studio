function makeGuardError(code, message) {
  const err = new Error(message);
  err.code = code;
  return err;
}

class EditorSessionGuard {
  constructor() {
    this.activeCardId = null;
    this.activeCardRevision = null;
    this.loadedCardId = null;
    this.loadSeq = 0;
    this.loading = false;
    this.loadingKind = null; // 'card' | 'reset' | null
    this.loadingCardId = null;
  }

  isLoading() {
    return this.loading;
  }

  isLoadingCard() {
    return this.loading && this.loadingKind === 'card';
  }

  isResetting() {
    return this.loading && this.loadingKind === 'reset';
  }

  isCurrentLoad(seq) {
    return Number(seq) === this.loadSeq;
  }

  beginCardLoad(cardId) {
    this.loadSeq += 1;
    this.loading = true;
    this.loadingKind = 'card';
    this.loadingCardId = cardId || null;
    return this.loadSeq;
  }

  markEditorMutated(seq) {
    if (!this.isCurrentLoad(seq)) return false;
    this.loadedCardId = null;
    return true;
  }

  finishCardLoad(seq, { cardId, revision = null }) {
    if (!this.isCurrentLoad(seq)) return false;
    this.activeCardId = cardId || null;
    this.activeCardRevision = revision;
    this.loadedCardId = cardId || null;
    this.loading = false;
    this.loadingKind = null;
    this.loadingCardId = null;
    return true;
  }

  failCardLoad(seq, { editorMutated = false } = {}) {
    if (!this.isCurrentLoad(seq)) return false;
    this.loading = false;
    this.loadingKind = null;
    this.loadingCardId = null;
    if (editorMutated) {
      this.activeCardId = null;
      this.activeCardRevision = null;
      this.loadedCardId = null;
    }
    return true;
  }

  beginReset({ preserveActiveOnReload = false } = {}) {
    this.loadSeq += 1;
    this.loading = true;
    this.loadingKind = 'reset';
    this.loadingCardId = null;
    this.loadedCardId = null;
    if (!preserveActiveOnReload) {
      this.activeCardId = null;
      this.activeCardRevision = null;
    }
    return this.loadSeq;
  }

  finishReset(seq) {
    if (!this.isResetting()) return false;
    if (seq !== undefined && !this.isCurrentLoad(seq)) return false;
    this.loading = false;
    this.loadingKind = null;
    this.loadingCardId = null;
    this.loadedCardId = null;
    return true;
  }

  failReset(seq) {
    if (!this.isResetting()) return false;
    if (seq !== undefined && !this.isCurrentLoad(seq)) return false;
    this.loading = false;
    this.loadingKind = null;
    this.loadingCardId = null;
    this.activeCardId = null;
    this.activeCardRevision = null;
    this.loadedCardId = null;
    return true;
  }

  bindSavedCard(cardId, revision = null) {
    this.activeCardId = cardId || null;
    this.activeCardRevision = revision;
    this.loadedCardId = cardId || null;
  }

  remapActiveCard(fromId, toId, revision = null) {
    if (!fromId) return false;
    let remapped = false;
    if (this.activeCardId === fromId) {
      this.activeCardId = toId || null;
      this.activeCardRevision = toId ? revision : null;
      remapped = true;
    }
    if (this.loadedCardId === fromId) {
      this.loadedCardId = toId || null;
    }
    return remapped;
  }

  clearActiveCardIfIncluded(ids) {
    if (!this.activeCardId || !Array.isArray(ids) || !ids.includes(this.activeCardId)) {
      return false;
    }
    this.activeCardId = null;
    this.activeCardRevision = null;
    this.loadedCardId = null;
    return true;
  }

  assertCanSave(requestedTargetId = null) {
    if (this.loading) {
      throw makeGuardError(
        'EDITOR_LOADING',
        'Card is still loading in the editor. Wait a moment and try saving again.'
      );
    }
    const targetId = requestedTargetId || this.activeCardId;
    if (targetId && this.loadedCardId !== targetId) {
      throw makeGuardError(
        'EDITOR_CARD_MISMATCH',
        'The editor is not synced with the selected card. Re-open the card before saving.'
      );
    }
    if (!targetId && this.loadedCardId !== null) {
      throw makeGuardError(
        'EDITOR_CARD_MISMATCH',
        'The editor still contains another card. Reset to a blank card or wait before saving.'
      );
    }
    return {
      targetId,
      initialActiveId: this.activeCardId,
      initialLoadSeq: this.loadSeq,
    };
  }

  assertSnapshotMatches({
    targetId = null,
    initialActiveId = null,
    initialLoadSeq,
    snapshotLoadedCardId = null,
    snapshotLoadState = null,
  }) {
    if (
      this.loading ||
      !this.isCurrentLoad(initialLoadSeq) ||
      this.activeCardId !== initialActiveId
    ) {
      throw makeGuardError(
        'EDITOR_CARD_CHANGED',
        'The active card changed while saving. Try saving again.'
      );
    }
    if (snapshotLoadState === 'loading') {
      throw makeGuardError(
        'EDITOR_LOADING',
        'Card is still loading in the editor. Wait a moment and try saving again.'
      );
    }
    const snapId = snapshotLoadedCardId || null;
    if (targetId) {
      if (snapId !== targetId) {
        throw makeGuardError(
          'EDITOR_CARD_MISMATCH',
          'Editor card mismatch detected — save aborted to prevent overwriting the wrong card.'
        );
      }
    } else if (snapId !== null) {
      throw makeGuardError(
        'EDITOR_CARD_MISMATCH',
        'Editor card mismatch detected — save aborted to prevent saving another card as new.'
      );
    }
  }

  canCaptureAutoThumb(cardId, seq) {
    return (
      !this.loading &&
      this.isCurrentLoad(seq) &&
      this.activeCardId === cardId &&
      this.loadedCardId === cardId
    );
  }
}

module.exports = { EditorSessionGuard };
