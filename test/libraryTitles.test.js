const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LibraryStore } = require('../src/main/libraryStore');

test('library titles hide styling and custom names survive editor saves', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardforge-title-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new LibraryStore(dir);
  const printed = '{outline20}{fontcolorwhite}Festival {W}';
  const card = store.createCard({ title: printed });
  const original = fs.readFileSync(store.cardFilePath(card.id), 'utf8');

  assert.equal(store.listCards()[0].displayTitle, 'Festival {W}');
  store.updateCard(card.id, { libraryTitle: 'Wedding', notes: 'Second proof' });
  assert.equal(fs.readFileSync(store.cardFilePath(card.id), 'utf8'), original);
  const saved = store.updateCard(card.id, { title: printed, cardData: card.cardData });
  assert.equal(saved.displayTitle, 'Wedding');
  assert.equal(saved.cardData.text.title.text, printed);
  assert.equal(new LibraryStore(dir).listCards({ search: 'Wedding' })[0].id, card.id);

  const bundle = path.join(dir, 'cards.cardconjurer');
  store.exportCardConjurerBundle([card.id], bundle);
  const [entry] = JSON.parse(fs.readFileSync(bundle, 'utf8'));
  assert.equal(entry.key, 'Wedding');
  assert.equal(entry.data.text.title.text, printed);
  assert.equal(store.updateCard(card.id, { libraryTitle: '' }).displayTitle, 'Festival {W}');
});
