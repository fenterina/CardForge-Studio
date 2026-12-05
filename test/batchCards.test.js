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
