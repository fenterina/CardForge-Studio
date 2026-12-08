const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EditorSessionGuard } = require('../src/main/editorSessionGuard');

test('rejects saving while a card is still loading so the previous card cannot overwrite the newly opened card', () => {
  const guard = new EditorSessionGuard();

  // Card A ("The Lovers") is fully loaded
  const seqA = guard.beginCardLoad('card_lovers');
  assert.equal(guard.markEditorMutated(seqA), true);
  assert.equal(guard.finishCardLoad(seqA, { cardId: 'card_lovers', revision: 1 }), true);
  assert.equal(guard.activeCardId, 'card_lovers');
  assert.equal(guard.loadedCardId, 'card_lovers');

  // User clicks older Card B ("F/B card") and immediately hits Save before Card B finishes loading
  const seqB = guard.beginCardLoad('card_older_fb');
  assert.equal(guard.isLoading(), true);
  // activeCardId must not have flipped to Card B prematurely
  assert.equal(guard.activeCardId, 'card_lovers');

  assert.throws(
    () => guard.assertCanSave(),
    (err) => err.code === 'EDITOR_LOADING'
  );
  assert.throws(
    () => guard.assertCanSave('card_older_fb'),
    (err) => err.code === 'EDITOR_LOADING'
  );

  // Once Card B actually finishes loading, saving Card B succeeds only with Card B snapshot identity
  assert.equal(guard.markEditorMutated(seqB), true);
  assert.equal(guard.finishCardLoad(seqB, { cardId: 'card_older_fb', revision: 3 }), true);
  assert.equal(guard.isLoading(), false);
  assert.equal(guard.activeCardId, 'card_older_fb');
  assert.equal(guard.loadedCardId, 'card_older_fb');
  assert.equal(guard.activeCardRevision, 3);

  const ctx = guard.assertCanSave();
  assert.equal(ctx.targetId, 'card_older_fb');

  // Even if CardConjurer somehow still reported Card A's ID, snapshot verification aborts the save
  assert.throws(
    () => guard.assertSnapshotMatches({
      ...ctx,
      snapshotLoadedCardId: 'card_lovers',
      snapshotLoadState: 'ready',
    }),
    (err) => err.code === 'EDITOR_CARD_MISMATCH'
  );

  // Matching Card B snapshot identity passes
  assert.doesNotThrow(() => {
    guard.assertSnapshotMatches({
      ...ctx,
      snapshotLoadedCardId: 'card_older_fb',
      snapshotLoadState: 'ready',
    });
  });
});

test('aborts save if snapshot reports CardConjurer is mid-load or another card switched in during capture', () => {
  const guard = new EditorSessionGuard();
  const seqA = guard.beginCardLoad('card_a');
  guard.finishCardLoad(seqA, { cardId: 'card_a' });

  const ctx = guard.assertCanSave();

  // Mid-load flag from editorView must abort
  assert.throws(
    () => guard.assertSnapshotMatches({
      ...ctx,
      snapshotLoadedCardId: 'card_a',
      snapshotLoadState: 'loading',
    }),
    (err) => err.code === 'EDITOR_LOADING'
  );

  // If another card load starts while captureEditorSnapshot is awaiting, post-capture check must abort
  guard.beginCardLoad('card_b');
  assert.throws(
    () => guard.assertSnapshotMatches({
      ...ctx,
      snapshotLoadedCardId: 'card_a',
      snapshotLoadState: 'ready',
    }),
    (err) => err.code === 'EDITOR_CARD_CHANGED'
  );
});

test('rapid sequential card opens discard stale loads so an earlier slow load cannot overwrite a newer selection', () => {
  const guard = new EditorSessionGuard();

  const seq1 = guard.beginCardLoad('card_slow_cloud');
  const seq2 = guard.beginCardLoad('card_fast_local');

  // Stale load 1 checks in late
  assert.equal(guard.isCurrentLoad(seq1), false);
  assert.equal(guard.markEditorMutated(seq1), false);
  assert.equal(guard.finishCardLoad(seq1, { cardId: 'card_slow_cloud', revision: 1 }), false);
  assert.equal(guard.isLoading(), true);

  // Current load 2 finishes cleanly
  assert.equal(guard.isCurrentLoad(seq2), true);
  assert.equal(guard.markEditorMutated(seq2), true);
  assert.equal(guard.finishCardLoad(seq2, { cardId: 'card_fast_local', revision: null }), true);
  assert.equal(guard.activeCardId, 'card_fast_local');
  assert.equal(guard.loadedCardId, 'card_fast_local');
  assert.equal(guard.isLoading(), false);

  // Late failure from stale load 1 must not disturb load 2
  assert.equal(guard.failCardLoad(seq1, { editorMutated: true }), false);
  assert.equal(guard.activeCardId, 'card_fast_local');
  assert.equal(guard.loadedCardId, 'card_fast_local');
});

test('failed card load preserves previous card if editor was untouched, or clears binding if editor was mutated', () => {
  const guard = new EditorSessionGuard();
  const seqA = guard.beginCardLoad('card_a');
  guard.finishCardLoad(seqA, { cardId: 'card_a', revision: 2 });

  // Failure before touching CardConjurer (e.g. cloud fetch error) keeps Card A intact
  const seqB = guard.beginCardLoad('card_b');
  assert.equal(guard.failCardLoad(seqB, { editorMutated: false }), true);
  assert.equal(guard.isLoading(), false);
  assert.equal(guard.activeCardId, 'card_a');
  assert.equal(guard.loadedCardId, 'card_a');
  assert.equal(guard.activeCardRevision, 2);

  // Failure AFTER touching CardConjurer clears activeCardId & loadedCardId so half-loaded canvas cannot overwrite Card A or Card C
  const seqC = guard.beginCardLoad('card_c');
  guard.markEditorMutated(seqC);
  assert.equal(guard.failCardLoad(seqC, { editorMutated: true }), true);
  assert.equal(guard.isLoading(), false);
  assert.equal(guard.activeCardId, null);
  assert.equal(guard.loadedCardId, null);
  assert.equal(guard.activeCardRevision, null);
});

test('supports blank card creation, remapping on local-to-cloud move, deletion cleanup, and reset locks', () => {
  const guard = new EditorSessionGuard();

  // Initial blank editor allows saving a new card (targetId = null)
  const blankCtx = guard.assertCanSave();
  assert.equal(blankCtx.targetId, null);
  assert.doesNotThrow(() => {
    guard.assertSnapshotMatches({
      ...blankCtx,
      snapshotLoadedCardId: undefined,
      snapshotLoadState: undefined,
    });
  });

  // Saving a new card binds both activeCardId and loadedCardId
  guard.bindSavedCard('card_new_1', null);
  assert.equal(guard.activeCardId, 'card_new_1');
  assert.equal(guard.loadedCardId, 'card_new_1');

  // Moving local card to cloud remaps ID seamlessly
  assert.equal(guard.remapActiveCard('card_new_1', 'ccard_cloud_1', 1), true);
  assert.equal(guard.activeCardId, 'ccard_cloud_1');
  assert.equal(guard.loadedCardId, 'ccard_cloud_1');
  assert.equal(guard.activeCardRevision, 1);

  // Resetting to blank blocks saving until reset finishes
  const resetSeq = guard.beginReset();
  assert.equal(guard.isLoading(), true);
  assert.equal(guard.isResetting(), true);
  assert.throws(() => guard.assertCanSave(), (err) => err.code === 'EDITOR_LOADING');
  assert.equal(guard.finishReset(resetSeq), true);
  assert.equal(guard.isLoading(), false);
  assert.equal(guard.activeCardId, null);
  assert.equal(guard.loadedCardId, null);

  // Deleting active card clears binding
  guard.bindSavedCard('card_del', null);
  assert.equal(guard.clearActiveCardIfIncluded(['card_other', 'card_del']), true);
  assert.equal(guard.activeCardId, null);
  assert.equal(guard.loadedCardId, null);
});

test('auto-thumbnail capture is only allowed when the exact load sequence and card remain active and idle', () => {
  const guard = new EditorSessionGuard();
  const seqA = guard.beginCardLoad('card_a');
  assert.equal(guard.canCaptureAutoThumb('card_a', seqA), false);

  guard.finishCardLoad(seqA, { cardId: 'card_a' });
  assert.equal(guard.canCaptureAutoThumb('card_a', seqA), true);

  // Opening another card immediately invalidates Card A's pending auto-thumb timer
  guard.beginCardLoad('card_b');
  assert.equal(guard.canCaptureAutoThumb('card_a', seqA), false);
});
