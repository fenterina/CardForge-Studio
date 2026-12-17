const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LibraryStore } = require('../src/main/libraryStore');
const { BatchTrashStore, DAY_MS, validateTrashDirectory } = require('../src/main/batchTrashStore');
const { startLocalApi } = require('../src/main/localApi');

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aN9sAAAAASUVORK5CYII=';
const TINY_PNG_DATA_URL = `data:image/png;base64,${TINY_PNG_BASE64}`;
const TINY_PNG_BUF = Buffer.from(TINY_PNG_BASE64, 'base64');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test('BatchTrashStore archives batch with full cardData/art/thumbs and restores cleanly to LibraryStore', () => {
  const rootDir = makeTempDir('cf-trash-lib-');
  const customTrashDir = makeTempDir('cf-trash-custom-');
  try {
    const store = new LibraryStore(rootDir);
    const trash = new BatchTrashStore({
      defaultDir: path.join(rootDir, 'batch-trash'),
      getConfiguredDir: () => customTrashDir,
    });

    const batch = store.createBatch({ name: 'December 12', description: 'Holiday orders' });
    const card = store.createCard({
      batchId: batch.id,
      title: 'Frost Guardian',
      type: 'Legendary Creature — Wolf',
      mana: '{2}{U}{W}',
      pt: '4/4',
      printType: 'holo',
      artDataUrl: TINY_PNG_DATA_URL,
      thumbDataUrl: TINY_PNG_DATA_URL,
      notes: 'Rush order',
    });

    const full = store.getCard(card.id);
    const nowMs = Date.parse('2026-12-17T12:00:00.000Z');
    const summary = trash.archiveBatch({
      batch,
      cards: [{
        ...full,
        artPath: store.artFilePath(full.artFile),
        thumbPath: store.thumbFilePath(full.id),
      }],
      sourceKind: 'local',
      sourceSpaceId: batch.spaceId,
      sourceSpaceName: 'Personal',
      nowMs,
    });

    assert.equal(summary.name, 'December 12');
    assert.equal(summary.cardCount, 1);
    assert.equal(summary.retentionDays, 7);
    assert.equal(summary.previewThumbs.length, 1);

    // Delete original batch from active store
    store.deleteBatch(batch.id, { removeCards: true });
    assert.equal(store.listCards({ batchId: batch.id }).length, 0);

    // Verify archived batch is listed and inspectable
    const listed = trash.listBatches(nowMs + 1000);
    assert.equal(listed.length, 1);
    const detail = trash.getBatch(summary.trashId, nowMs + 1000);
    assert.equal(detail.cards.length, 1);
    assert.equal(detail.cards[0].hasThumb, true);
    assert.equal(detail.cards[0].printType, 'holo');

    // Restore back into LibraryStore
    const loaded = trash.loadBatchForRestore(summary.trashId, nowMs + 2000);
    assert.equal(loaded.cards.length, 1);
    assert.ok(loaded.cards[0].artPath && fs.existsSync(loaded.cards[0].artPath));
    assert.ok(loaded.cards[0].thumbPath && fs.existsSync(loaded.cards[0].thumbPath));
    assert.ok(loaded.cards[0].cardData && typeof loaded.cards[0].cardData === 'object');

    const restored = store.importBatchCopy({
      spaceId: loaded.sourceSpaceId,
      name: loaded.name,
      description: loaded.description,
      cards: loaded.cards.map((c) => ({
        ...c,
        thumbDataUrl: `data:image/png;base64,${fs.readFileSync(c.thumbPath).toString('base64')}`,
      })),
    });

    assert.equal(restored.batch.name, 'December 12');
    assert.equal(restored.count, 1);
    const restoredCards = store.listCards({ batchId: restored.batch.id });
    assert.equal(restoredCards.length, 1);
    assert.equal(restoredCards[0].title, 'Frost Guardian');
    assert.equal(restoredCards[0].printType, 'holo');
    assert.equal(restoredCards[0].hasThumb, true);
    assert.ok(restoredCards[0].artFile && fs.existsSync(store.artFilePath(restoredCards[0].artFile)));

    // Clean up trash entry after successful restore
    const delRes = trash.deletePermanently(summary.trashId);
    assert.equal(delRes.deleted, true);
    assert.equal(trash.listBatches(nowMs + 3000).length, 0);
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
    fs.rmSync(customTrashDir, { recursive: true, force: true });
  }
});

test('BatchTrashStore auto-purges entries strictly after 7 days without touching unrelated user files', () => {
  const trashDir = makeTempDir('cf-trash-expiry-');
  try {
    // Unrelated user file and folder in the same custom directory
    const userFile = path.join(trashDir, 'my-notes.txt');
    const userFolder = path.join(trashDir, 'unrelated-folder');
    fs.writeFileSync(userFile, 'keep me', 'utf8');
    fs.mkdirSync(userFolder, { recursive: true });
    fs.writeFileSync(path.join(userFolder, 'doc.txt'), 'safe', 'utf8');

    const trash = new BatchTrashStore({ defaultDir: trashDir });
    const t0 = Date.parse('2026-12-10T00:00:00.000Z');
    const older = trash.archiveBatch({
      batch: { id: 'cbatch_old', name: 'December 10' },
      cards: [],
      sourceKind: 'cloud',
      sourceSpaceId: 'space_1',
      sourceSpaceName: 'YVOC MTG',
      nowMs: t0,
    });
    const newer = trash.archiveBatch({
      batch: { id: 'cbatch_new', name: 'December 15' },
      cards: [],
      sourceKind: 'cloud',
      sourceSpaceId: 'space_1',
      sourceSpaceName: 'YVOC MTG',
      nowMs: t0 + 5 * DAY_MS,
    });

    // At 6 days 23 hours: both remain
    const beforeExpiry = trash.listBatches(t0 + 7 * DAY_MS - 3600 * 1000);
    assert.equal(beforeExpiry.length, 2);

    // At 7 days + 1 second: older is purged, newer stays, user files untouched
    const purgeRes = trash.purgeExpired(t0 + 7 * DAY_MS + 1000);
    assert.equal(purgeRes.purgedCount, 1);
    assert.deepEqual(purgeRes.purgedIds, [older.trashId]);

    const afterExpiry = trash.listBatches(t0 + 7 * DAY_MS + 1000);
    assert.equal(afterExpiry.length, 1);
    assert.equal(afterExpiry[0].trashId, newer.trashId);

    // Unrelated user files must still exist
    assert.equal(fs.existsSync(userFile), true);
    assert.equal(fs.existsSync(path.join(userFolder, 'doc.txt')), true);

    // Empty Trash removes remaining CardForge archive only, leaving user files intact
    const emptied = trash.emptyTrash();
    assert.equal(emptied.deletedCount, 1);
    assert.equal(fs.existsSync(userFile), true);
    assert.equal(fs.existsSync(path.join(userFolder, 'doc.txt')), true);
  } finally {
    fs.rmSync(trashDir, { recursive: true, force: true });
  }
});

test('validateTrashDirectory rejects library root and internal subdirectories while accepting valid user folders', () => {
  const rootDir = makeTempDir('cf-trash-validate-');
  const validDir = path.join(rootDir, 'my-custom-trash');
  const cardsDir = path.join(rootDir, 'cards');
  fs.mkdirSync(cardsDir, { recursive: true });
  try {
    const opts = {
      forbiddenExact: [rootDir],
      forbiddenSubtrees: [cardsDir, path.join(rootDir, 'art'), path.join(rootDir, 'png-cache')],
    };
    assert.throws(() => validateTrashDirectory(rootDir, opts), /library root/i);
    assert.throws(() => validateTrashDirectory(cardsDir, opts), /internal data/i);
    assert.throws(() => validateTrashDirectory(path.join(cardsDir, 'sub'), opts), /internal data/i);

    const validated = validateTrashDirectory(validDir, opts);
    assert.equal(validated, path.resolve(validDir));
    assert.equal(fs.existsSync(validated), true);
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});

test('localApi serves archived trash thumbnails safely and blocks traversal', async () => {
  const rootDir = makeTempDir('cf-trash-api-');
  let server;
  try {
    const store = new LibraryStore(rootDir);
    const trash = new BatchTrashStore({ defaultDir: path.join(rootDir, 'batch-trash') });
    const thumbSrc = path.join(rootDir, 'sample.png');
    fs.writeFileSync(thumbSrc, TINY_PNG_BUF);

    const archived = trash.archiveBatch({
      batch: { id: 'cbatch_api', name: 'API Batch' },
      cards: [{
        id: 'ccard_abc1234567',
        title: 'Test Card',
        thumbPath: thumbSrc,
        cardData: { version: 'm15Regular' },
      }],
      sourceKind: 'cloud',
      sourceSpaceId: 'sp1',
      sourceSpaceName: 'YVOC MTG',
    });

    const started = await startLocalApi({ store, batchTrash: trash, port: 0 });
    server = started.server;
    const base = `http://127.0.0.1:${started.port}`;

    const okRes = await fetch(`${base}/trash-thumbs/${archived.trashId}/${archived.previewThumbs[0].thumbFile}`);
    assert.equal(okRes.status, 200);
    assert.equal(okRes.headers.get('content-type'), 'image/png');
    const body = Buffer.from(await okRes.arrayBuffer());
    assert.deepEqual(body, TINY_PNG_BUF);

    const badRes = await fetch(`${base}/trash-thumbs/${archived.trashId}/..%2Fbatch.json`);
    assert.equal(badRes.status, 400);

    const badIdRes = await fetch(`${base}/trash-thumbs/not_valid_id/sample.png`);
    assert.equal(badIdRes.status, 404);
  } finally {
    if (server) server.close();
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});

test('CloudSyncService publishLocalBatchToSpace uploads artPath and thumbPath from BatchTrashStore', async () => {
  const { CloudSyncService } = require('../src/main/cloudSync');
  const rootDir = makeTempDir('cf-trash-cloud-restore-');
  const artSrc = path.join(rootDir, 'wolf-art.png');
  const thumbSrc = path.join(rootDir, 'wolf-thumb.png');
  fs.writeFileSync(artSrc, TINY_PNG_BUF);
  fs.writeFileSync(thumbSrc, TINY_PNG_BUF);

  try {
    const store = new LibraryStore(rootDir);
    const trash = new BatchTrashStore({ defaultDir: path.join(rootDir, 'batch-trash') });
    const archived = trash.archiveBatch({
      batch: { id: 'cbatch_old', name: 'December 12', description: 'Recovered batch' },
      cards: [{
        id: 'ccard_1122334455',
        title: 'Snow Wolf',
        printType: 'holo',
        artPath: artSrc,
        thumbPath: thumbSrc,
        cardData: { version: 'm15Regular', artSource: 'cloud-art://old' },
      }],
      sourceKind: 'cloud',
      sourceSpaceId: 'space_cloud_1',
      sourceSpaceName: 'YVOC MTG',
    });

    const loaded = trash.loadBatchForRestore(archived.trashId);
    const svc = new CloudSyncService({ rootDir, store, autoSyncIntervalMs: 0 });
    svc.user = { id: 'user_1' };
    svc.spaces.set('space_cloud_1', { id: 'space_cloud_1', name: 'YVOC MTG', role: 'owner', kind: 'cloud' });

    const uploadedMedia = [];
    const insertedBatches = [];
    let insertedCards = [];
    svc.uploadArt = async (spaceId, titleHint, buf, contentType, ext) => {
      const key = `spaces/${spaceId}/art/${titleHint.replace(/\s+/g, '-')}${ext}`;
      uploadedMedia.push({ kind: 'art', key, size: buf.length, contentType });
      return key;
    };
    svc.uploadMedia = async (key, buf, contentType) => {
      uploadedMedia.push({ kind: 'thumb', key, size: buf.length, contentType });
    };
    svc.refreshAll = async () => {};
    svc.supabase = {
      from(table) {
        return {
          insert: async (rows) => {
            if (table === 'batches') insertedBatches.push(rows);
            if (table === 'cards') insertedCards = rows;
            return { error: null };
          },
          delete: () => ({ eq: async () => ({ error: null }) }),
        };
      },
    };

    const published = await svc.publishLocalBatchToSpace({
      localBatch: { name: loaded.name, description: loaded.description, createdAt: loaded.createdAt },
      localCards: loaded.cards,
      targetSpaceId: 'space_cloud_1',
    });

    assert.equal(published.count, 1);
    assert.equal(insertedBatches.length, 1);
    assert.equal(insertedBatches[0].name, 'December 12');
    assert.equal(insertedCards.length, 1);
    assert.ok(insertedCards[0].art_key.startsWith('spaces/space_cloud_1/art/'));
    assert.ok(insertedCards[0].thumb_key.startsWith('spaces/space_cloud_1/thumbs/'));
    assert.equal(insertedCards[0].card_data.artSource, `cloud-art://${insertedCards[0].art_key}`);
    assert.equal(uploadedMedia.length, 2);
  } finally {
    fs.rmSync(rootDir, { recursive: true, force: true });
  }
});
