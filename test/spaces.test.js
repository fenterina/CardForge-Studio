const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LibraryStore, DEFAULT_LOCAL_SPACE_ID } = require('../src/main/libraryStore');
const { normalizeR2Url } = require('../src/main/cloudSync');

function tempStore(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardforge-spaces-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return new LibraryStore(dir);
}

test('legacy library.json without spaces resolves to default Personal space without mutating disk', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardforge-legacy-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const legacyIndex = {
    version: 1,
    batches: [{ id: 'batch_legacy', name: 'December 4', description: '', createdAt: '2026-12-04T00:00:00.000Z', updatedAt: '2026-12-04T00:00:00.000Z' }],
    cards: [],
  };
  fs.writeFileSync(path.join(dir, 'library.json'), JSON.stringify(legacyIndex, null, 2));
  const rawBefore = fs.readFileSync(path.join(dir, 'library.json'), 'utf8');

  const store = new LibraryStore(dir);
  const spaces = store.listSpaces();
  assert.equal(spaces.length, 1);
  assert.equal(spaces[0].id, DEFAULT_LOCAL_SPACE_ID);
  assert.equal(spaces[0].name, 'Personal');
  assert.equal(spaces[0].batchCount, 1);

  const batches = store.listBatches();
  assert.equal(batches[0].spaceId, DEFAULT_LOCAL_SPACE_ID);
  assert.equal(fs.readFileSync(path.join(dir, 'library.json'), 'utf8'), rawBefore);
});

test('creating, renaming, moving batches across local spaces, and deleting a space preserves all batches and cards', (t) => {
  const store = tempStore(t);
  const clientSpace = store.createSpace({ name: 'Client Proofs', description: 'Ready for review' });
  assert.equal(clientSpace.kind, 'local');
  assert.equal(store.listSpaces().length, 2);

  const batch = store.createBatch({ name: 'Order #42', spaceId: DEFAULT_LOCAL_SPACE_ID });
  const card = store.createCard({ title: 'Hero Card', batchId: batch.id, printType: 'holo' });

  // Move batch into Client Proofs space
  const moveRes = store.moveBatchToSpace(batch.id, clientSpace.id);
  assert.equal(moveRes.moved, true);
  assert.equal(moveRes.spaceName, 'Client Proofs');
  assert.equal(store.listBatches().find((b) => b.id === batch.id).spaceId, clientSpace.id);
  assert.equal(store.listCards({ spaceId: clientSpace.id }).length, 1);
  assert.equal(store.listCards({ spaceId: clientSpace.id })[0].id, card.id);

  // Rename space
  const renamed = store.updateSpace(clientSpace.id, { name: 'Ready to Print' });
  assert.equal(renamed.name, 'Ready to Print');

  // Delete space -> batches and cards stay safe and move back to Personal
  const del = store.deleteSpace(clientSpace.id);
  assert.equal(del.reassignedTo, DEFAULT_LOCAL_SPACE_ID);
  assert.equal(store.listBatches().find((b) => b.id === batch.id).spaceId, DEFAULT_LOCAL_SPACE_ID);
  assert.equal(store.listCards({ batchId: batch.id }).length, 1);
});

test('importBatchCopy imports a shared batch copy into a local space with metadata intact', (t) => {
  const store = tempStore(t);
  const res = store.importBatchCopy({
    spaceId: DEFAULT_LOCAL_SPACE_ID,
    name: 'Shared Order Copy',
    description: 'From teammate',
    cards: [
      {
        title: '{i}Fancy Title{/i}',
        libraryTitle: 'Clean Custom Name',
        printType: 'front-back',
        style: 'borderless',
        status: 'ready',
        customer: 'Alex',
        notes: 'Double-sided foil',
      },
    ],
  });
  assert.equal(res.count, 1);
  const cards = store.listCards({ batchId: res.batch.id });
  assert.equal(cards.length, 1);
  assert.equal(cards[0].displayTitle, 'Clean Custom Name');
  assert.equal(cards[0].printType, 'front-back');
  assert.equal(cards[0].status, 'ready');
  assert.equal(cards[0].customer, 'Alex');
});

test('normalizeR2Url validates Cloudflare R2 Worker URLs cleanly', () => {
  assert.equal(normalizeR2Url(''), '');
  assert.equal(normalizeR2Url('https://cardforge-media.example.workers.dev///'), 'https://cardforge-media.example.workers.dev');
  assert.throws(() => normalizeR2Url('ftp://invalid'));
});
