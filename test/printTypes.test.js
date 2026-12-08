const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LibraryStore } = require('../src/main/libraryStore');
const { printFolder, prepareDownloadDirectory } = require('../src/main/printTypes');

function temporaryDirectory(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardforge-print-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('assigning, changing and clearing a legacy card type only changes its index field', (t) => {
  const store = new LibraryStore(temporaryDirectory(t));
  const validPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const card = store.createCard({ title: 'Original', artDataUrl: validPng, thumbDataUrl: 'data:image/png;base64,AQ==' });
  store.createCard({ title: 'Other' });
  const before = fs.readFileSync(store.indexFile, 'utf8');
  const files = [store.cardFilePath(card.id), store.thumbFilePath(card.id), store.artFilePath(card.artFile)];
  const originals = files.map((p) => fs.readFileSync(p));
  for (const type of ['front', 'front-back', 'holo']) {
    store.setPrintType(card.id, type);
    const reopened = new LibraryStore(store.rootDir);
    assert.equal(reopened.getCard(card.id).printType, type);
    const expected = JSON.parse(before);
    expected.cards.find((item) => item.id === card.id).printType = type;
    assert.deepEqual(reopened.readIndex(), expected);
  }
  assert.throws(() => store.setPrintType(card.id, '../other'));
  store.setPrintType(card.id, '');
  assert.equal(fs.readFileSync(store.indexFile, 'utf8'), before);
  assert.deepEqual(files.map((p) => fs.readFileSync(p)), originals);
});

test('the download destination is reusable and preserves files and preferences', async (t) => {
  const store = new LibraryStore(temporaryDirectory(t));
  const dir = temporaryDirectory(t);
  assert.equal(printFolder('front-back'), 'Standard');
  assert.equal(printFolder('unknown'), undefined);
  await prepareDownloadDirectory(dir);
  const existing = path.join(dir, 'Front', 'existing.png');
  fs.writeFileSync(existing, 'existing');
  fs.rmdirSync(path.join(dir, 'Holo'));
  await prepareDownloadDirectory(dir);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['Front', 'Holo', 'Standard']);
  assert.equal(fs.readFileSync(existing, 'utf8'), 'existing');
  fs.writeFileSync(store.settingsFilePath(), '{"editorZoom":1.4,"custom":[1]}');
  store.saveSettings({ downloadDirectory: dir });
  assert.deepEqual(JSON.parse(fs.readFileSync(store.settingsFilePath())), { editorZoom: 1.4, custom: [1], downloadDirectory: dir });
  fs.writeFileSync(store.settingsFilePath(), 'damaged');
  assert.throws(() => store.saveSettings({ downloadDirectory: dir }));
  assert.equal(fs.readFileSync(store.settingsFilePath(), 'utf8'), 'damaged');
});

test('listCards filters cleanly by printType including holo, standard (front-back), front, and unassigned', (t) => {
  const store = new LibraryStore(temporaryDirectory(t));
  const batch = store.createBatch({ name: 'Mix' });
  const h = store.createCard({ batchId: batch.id, title: 'Holo Card', printType: 'holo' });
  const s = store.createCard({ batchId: batch.id, title: 'Standard Card', printType: 'front-back' });
  const f = store.createCard({ batchId: batch.id, title: 'Front Card', printType: 'front' });
  const u = store.createCard({ batchId: batch.id, title: 'Unassigned Card' });

  assert.deepEqual(store.listCards({ batchId: batch.id, printType: 'holo' }).map((c) => c.id), [h.id]);
  assert.deepEqual(store.listCards({ batchId: batch.id, printType: 'front-back' }).map((c) => c.id), [s.id]);
  assert.deepEqual(store.listCards({ batchId: batch.id, printType: 'front' }).map((c) => c.id), [f.id]);
  assert.deepEqual(store.listCards({ batchId: batch.id, printType: 'unassigned' }).map((c) => c.id), [u.id]);
  assert.equal(store.listCards({ batchId: batch.id, printType: 'all' }).length, 4);
});
