const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LibraryStore } = require('../src/main/libraryStore');

function library(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardforge-batches-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return new LibraryStore(dir);
}

test('creating a card commits its new batch and print type in the same index write', (t) => {
  const store = library(t);
  let writes = 0;
  const write = store.writeIndex.bind(store);
  store.writeIndex = (index) => { writes++; write(index); };
  for (const invalid of [{ newBatchName: '  ' }, { newBatchName: 'Unused', printType: 'unknown' }]) {
    assert.throws(() => store.createCard({ title: 'Rejected', ...invalid }));
  }
  assert.equal(writes, 0);
  const card = store.createCard({ title: 'Moon', newBatchName: '  Proofs  ', printType: 'holo', type: '' });
  assert.equal(writes, 1);
  const reopened = new LibraryStore(store.rootDir);
  assert.equal(reopened.listBatches().find((b) => b.id === card.batchId).name, 'Proofs');
  assert.equal(reopened.getCard(card.id).printType, 'holo');
  assert.equal(reopened.getCard(card.id).cardData.text.type.text, '');
  assert.equal(reopened.createCard({ title: 'Sun', batchId: card.batchId }).printType, undefined);
});

test('moving a selection changes batch membership atomically and preserves originals', (t) => {
  const store = library(t);
  const first = store.createCard({ title: 'First', printType: 'front-back', thumbDataUrl: 'data:image/png;base64,AA==' });
  const second = store.createCard({ title: 'Second', printType: 'holo' });
  const destination = store.createCard({ title: 'Third', newBatchName: 'Destination' });
  const files = [store.thumbFilePath(first.id), ...[first, second, destination].map((card) => store.cardFilePath(card.id))];
  const bytes = files.map((file) => fs.readFileSync(file));
  const before = fs.readFileSync(store.indexFile);
  assert.throws(() => store.moveCards([first.id, 'missing'], destination.batchId));
  assert.throws(() => store.moveCards([first.id, destination.id], destination.batchId, first.batchId));
  assert.throws(() => store.moveCards([first.id], 'missing'));
  assert.deepEqual(fs.readFileSync(store.indexFile), before);
  const ids = [first.id, second.id, first.id, destination.id];
  assert.equal(store.moveCards(ids, destination.batchId).count, 2);
  assert.deepEqual(store.readIndex().cards, JSON.parse(before).cards.map((card) => ({ ...card, batchId: destination.batchId })));
  const moved = fs.readFileSync(store.indexFile);
  assert.equal(store.moveCards(ids, destination.batchId).count, 0);
  assert.deepEqual(fs.readFileSync(store.indexFile), moved);
  assert.deepEqual(files.map((file) => fs.readFileSync(file)), bytes);
});

test('batch listing preserves sort order for ordered selection downloads', (t) => {
  const store = library(t);
  const oldest = store.createCard({ title: 'Zeta', printType: 'holo' });
  const middle = store.createCard({ title: 'Alpha', printType: 'holo' });
  const newest = store.createCard({ title: 'Mid', printType: 'holo' });
  const index = store.readIndex();
  const times = new Map([
    [oldest.id, '2026-12-01T10:00:00.000Z'],
    [middle.id, '2026-12-03T10:00:00.000Z'],
    [newest.id, '2026-12-06T10:00:00.000Z'],
  ]);
  for (const card of index.cards) {
    card.createdAt = times.get(card.id);
    card.updatedAt = times.get(card.id);
  }
  store.writeIndex(index);

  // User clicks middle first, then oldest, then newest; filter order (created-desc) must win.
  const clickedOrder = new Set([middle.id, oldest.id, newest.id]);
  const newestFirst = store.listCards({ sort: 'created-desc' });
  assert.deepEqual(
    newestFirst.filter((card) => clickedOrder.has(card.id)).map((card) => card.id),
    [newest.id, middle.id, oldest.id],
  );
  const titleAsc = store.listCards({ sort: 'title-asc' });
  assert.deepEqual(
    titleAsc.filter((card) => clickedOrder.has(card.id)).map((card) => card.id),
    [middle.id, newest.id, oldest.id],
  );
});

test('duplicating a card preserves its thumbnail without altering the original', (t) => {
  const store = library(t);
  const original = store.createCard({
    title: 'Original',
    printType: 'holo',
    thumbDataUrl: 'data:image/png;base64,AA==',
  });
  const copy = store.duplicateCard(original.id);
  assert.equal(copy.hasThumb, true);
  assert.equal(copy.thumbFile, `${copy.id}.png`);
  assert.equal(fs.existsSync(store.thumbFilePath(copy.id)), true);
  assert.deepEqual(
    fs.readFileSync(store.thumbFilePath(copy.id)),
    fs.readFileSync(store.thumbFilePath(original.id)),
  );
  const listed = store.listCards({});
  assert.equal(listed.find((c) => c.id === copy.id).hasThumb, true);
});

test('deleting a batch deletes its cards and unreferenced art/thumb files from disk without moving them', (t) => {
  const store = library(t);
  const keepBatch = store.createBatch({ name: 'Keep Batch' });
  const oldBatch = store.createBatch({ name: 'Old Batch' });
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

  const uniqueCard = store.createCard({
    batchId: oldBatch.id,
    title: 'Old Unique Card',
    artDataUrl: png,
    thumbDataUrl: png,
  });
  const sharedCard = store.createCard({
    batchId: oldBatch.id,
    title: 'Shared Art Card',
    artDataUrl: png,
    thumbDataUrl: png,
  });
  // Duplicate sharedCard and move the copy to Keep Batch so its artFile is still referenced
  const keptCopy = store.duplicateCard(sharedCard.id);
  store.moveCards([keptCopy.id], keepBatch.id);

  assert.equal(fs.existsSync(store.cardFilePath(uniqueCard.id)), true);
  assert.equal(fs.existsSync(store.thumbFilePath(uniqueCard.id)), true);
  assert.equal(fs.existsSync(store.artFilePath(uniqueCard.artFile)), true);
  assert.equal(fs.existsSync(store.artFilePath(sharedCard.artFile)), true);

  const res = store.deleteBatch(oldBatch.id);
  assert.equal(res.deleted, oldBatch.id);
  assert.equal(res.removedCards, 2);

  // Cards were deleted (not moved to Keep Batch or Default Batch)
  assert.deepEqual(
    store.listCards({}).map((c) => c.id),
    [keptCopy.id],
  );
  // Card JSON, thumb, and unreferenced art files are removed from disk
  assert.equal(fs.existsSync(store.cardFilePath(uniqueCard.id)), false);
  assert.equal(fs.existsSync(store.thumbFilePath(uniqueCard.id)), false);
  assert.equal(fs.existsSync(store.artFilePath(uniqueCard.artFile)), false);
  assert.equal(fs.existsSync(store.cardFilePath(sharedCard.id)), false);
  assert.equal(fs.existsSync(store.thumbFilePath(sharedCard.id)), false);
  // Art file still referenced by keptCopy in Keep Batch stays intact
  assert.equal(fs.existsSync(store.artFilePath(sharedCard.artFile)), true);

  // Deleting the remaining batches leaves 0 batches cleanly without recreating a Default Batch
  for (const batch of store.listBatches()) {
    store.deleteBatch(batch.id);
  }
  assert.equal(store.listBatches().length, 0);
  assert.equal(store.listCards({}).length, 0);
  assert.equal(fs.existsSync(store.artFilePath(sharedCard.artFile)), false);
});
