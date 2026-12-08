const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LibraryStore } = require('../src/main/libraryStore');
const { CloudSyncService } = require('../src/main/cloudSync');

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardforge-reorder-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('local batch custom card order persists, puts newly created cards at slot #1, and prunes deleted cards', (t) => {
  const dir = tempDir(t);
  const store = new LibraryStore(dir);
  const batch = store.createBatch({ name: 'Order #42' });

  const c1 = store.createCard({ batchId: batch.id, title: 'Card 1', createdAt: '2026-12-08T10:00:00.000Z' });
  const c2 = store.createCard({ batchId: batch.id, title: 'Card 2', createdAt: '2026-12-08T10:01:00.000Z' });
  const c3 = store.createCard({ batchId: batch.id, title: 'Card 3', createdAt: '2026-12-08T10:02:00.000Z' });

  // Reorder to [c2, c3, c1]
  const res = store.reorderCards(batch.id, [c2.id, c3.id, c1.id]);
  assert.equal(res.reordered, true);
  assert.deepEqual(res.cardOrder, [c2.id, c3.id, c1.id]);

  // Verify custom order persists across store reload
  const reopened = new LibraryStore(dir);
  assert.deepEqual(
    reopened.listCards({ batchId: batch.id, sort: 'custom' }).map((c) => c.id),
    [c2.id, c3.id, c1.id]
  );

  // Switching to created-desc does not erase saved custom order
  assert.deepEqual(
    reopened.listCards({ batchId: batch.id, sort: 'created-desc' }).map((c) => c.id),
    [c3.id, c2.id, c1.id]
  );

  // Creating a missing card later puts it cleanly at slot #1 in custom order so it can be dragged into place
  const c4 = reopened.createCard({ batchId: batch.id, title: 'Missing Card', createdAt: '2026-12-08T10:05:00.000Z' });
  assert.deepEqual(
    reopened.listCards({ batchId: batch.id, sort: 'custom' }).map((c) => c.id),
    [c4.id, c2.id, c3.id, c1.id]
  );

  // Dragging c4 into slot #2 persists
  reopened.reorderCards(batch.id, [c2.id, c4.id, c3.id, c1.id]);
  assert.deepEqual(
    reopened.listCards({ batchId: batch.id, sort: 'custom' }).map((c) => c.id),
    [c2.id, c4.id, c3.id, c1.id]
  );

  // Deleting a card prunes its ID from batch.cardOrder
  reopened.deleteCards([c3.id], batch.id);
  assert.deepEqual(
    reopened.listCards({ batchId: batch.id, sort: 'custom' }).map((c) => c.id),
    [c2.id, c4.id, c1.id]
  );
  const idxBatch = reopened.readIndex().batches.find((b) => b.id === batch.id);
  assert.deepEqual(idxBatch.cardOrder, [c2.id, c4.id, c1.id]);
});

test('cloud batch custom card order syncs to Supabase, respects editor permissions, and sorts custom order', async (t) => {
  const dir = tempDir(t);
  const store = new LibraryStore(dir);
  const cloud = new CloudSyncService({ rootDir: dir, store, autoSyncIntervalMs: 0 });
  const updates = [];
  cloud.user = { id: 'user_1', email: 'test@example.com' };
  cloud.hasLiveSynced = true;
  cloud.offline = false;
  cloud.supabase = {
    from(table) {
      return {
        update(patch) {
          return {
            async eq(col, val) {
              updates.push({ table, patch, col, val });
              return { error: null };
            },
          };
        },
      };
    },
  };

  cloud.spaces.set('space_1', { id: 'space_1', name: 'Team', role: 'editor' });
  cloud.spaces.set('space_ro', { id: 'space_ro', name: 'ReadOnly', role: 'viewer' });
  cloud.batches.set('cbatch_1', { id: 'cbatch_1', kind: 'cloud', spaceId: 'space_1', name: 'Batch A', cardOrder: null });
  cloud.batches.set('cbatch_ro', { id: 'cbatch_ro', kind: 'cloud', spaceId: 'space_ro', name: 'Batch RO', cardOrder: null });
  cloud.cards.set('cc_1', { id: 'cc_1', kind: 'cloud', spaceId: 'space_1', batchId: 'cbatch_1', displayTitle: 'A', createdAt: '2026-12-08T10:00:00.000Z' });
  cloud.cards.set('cc_2', { id: 'cc_2', kind: 'cloud', spaceId: 'space_1', batchId: 'cbatch_1', displayTitle: 'B', createdAt: '2026-12-08T10:01:00.000Z' });
  cloud.cards.set('cc_3', { id: 'cc_3', kind: 'cloud', spaceId: 'space_1', batchId: 'cbatch_1', displayTitle: 'C', createdAt: '2026-12-08T10:02:00.000Z' });

  // Viewer cannot reorder
  await assert.rejects(() => cloud.reorderCards('cbatch_ro', ['x']), /view-only/i);

  // Editor can reorder and Supabase receives card_order
  const res = await cloud.reorderCards('cbatch_1', ['cc_3', 'cc_1', 'cc_2']);
  assert.equal(res.reordered, true);
  assert.deepEqual(res.cardOrder, ['cc_3', 'cc_1', 'cc_2']);
  assert.equal(updates.length, 1);
  assert.equal(updates[0].table, 'batches');
  assert.deepEqual(updates[0].patch.card_order, ['cc_3', 'cc_1', 'cc_2']);

  // listCards with sort: 'custom' honors the saved order and puts new cards first
  cloud.cards.set('cc_4', { id: 'cc_4', kind: 'cloud', spaceId: 'space_1', batchId: 'cbatch_1', displayTitle: 'New', createdAt: '2026-12-08T10:05:00.000Z' });
  assert.deepEqual(
    cloud.listCards({ batchId: 'cbatch_1', sort: 'custom' }).map((c) => c.id),
    ['cc_4', 'cc_3', 'cc_1', 'cc_2']
  );
});
