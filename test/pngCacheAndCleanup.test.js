const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { CardPngCache, makeCardPngFingerprint, sanitizePngFileName } = require('../src/main/cardPngCache');
const { CloudSyncService } = require('../src/main/cloudSync');

const SAMPLE_PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

test('CardPngCache stores clean PNG filenames, validates fingerprints, removes on delete, and enforces LRU cap', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardforge-pngcache-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  assert.equal(sanitizePngFileName('CON'), '_CON.png');
  assert.equal(sanitizePngFileName('My Hero: Foil?'), 'My-Hero-Foil.png');

  const cache = new CardPngCache(dir, { maxBytes: 1024 * 1024 });
  const cardA = { id: 'card_a', title: '{i}Lightning Bolt{/i}', updatedAt: '2026-12-08T01:00:00Z' };
  const fpA = makeCardPngFingerprint(cardA, true);

  const stored = cache.put(cardA.id, {
    fingerprint: fpA,
    displayTitle: 'Lightning Bolt',
    pngBuffer: SAMPLE_PNG,
  });
  assert.equal(path.basename(stored.filePath), 'Lightning-Bolt.png');
  assert.equal(fs.existsSync(stored.filePath), true);
  assert.equal(cache.getValidPath(cardA.id, fpA), stored.filePath);
  assert.deepEqual(cache.getCachedIds([cardA], true), ['card_a']);

  const legacyFingerprint = `render:2|${cardA.updatedAt}|r:|t:Lightning Bolt|c:1`;
  cache.index.entries[cardA.id].fingerprint = legacyFingerprint;
  assert.equal(cache.getValidPath(cardA.id, fpA), null);
  assert.deepEqual(cache.getCachedIds([cardA], true), []);
  cache.index.entries[cardA.id].fingerprint = fpA;

  // Fingerprint changes when card is edited -> cache miss
  const editedCardA = { ...cardA, updatedAt: '2026-12-08T02:00:00Z' };
  assert.equal(cache.getValidPath(cardA.id, makeCardPngFingerprint(editedCardA, true)), null);
  assert.deepEqual(cache.getCachedIds([editedCardA], true), []);

  // Prefix-scoped pruneMissing only touches matching prefix
  const cloudCard = { id: 'ccard_1', title: 'Shared Dragon', updatedAt: '2026-12-08T01:00:00Z', revision: 2 };
  cache.put(cloudCard.id, {
    fingerprint: makeCardPngFingerprint(cloudCard, true),
    displayTitle: 'Shared Dragon',
    pngBuffer: SAMPLE_PNG,
  });
  cache.pruneMissing([], { idPrefix: 'card_' });
  assert.equal(fs.existsSync(path.join(dir, 'card_a')), false);
  assert.equal(fs.existsSync(path.join(dir, 'ccard_1')), true);

  // Remove wipes directory and updates stats
  cache.remove(['ccard_1']);
  assert.equal(fs.existsSync(path.join(dir, 'ccard_1')), false);
  assert.equal(cache.stats().count, 0);
  assert.equal(cache.stats().totalBytes, 0);
});

test('CardPngCache LRU eviction removes oldest entries when exceeding maxBytes', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardforge-pnglru-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const cache = new CardPngCache(dir, { maxBytes: 1024 * 1024 }); // 1 MB cap
  const chunk = Buffer.alloc(600 * 1024, 0xaa); // 600 KB each

  const c1 = { id: 'card_1', title: 'First', updatedAt: 't1' };
  const c2 = { id: 'card_2', title: 'Second', updatedAt: 't2' };
  cache.put(c1.id, { fingerprint: makeCardPngFingerprint(c1), displayTitle: 'First', pngBuffer: chunk });
  // Make c1 slightly older
  cache.index.entries.card_1.lastUsedAt -= 5000;
  cache.saveIndex();

  cache.put(c2.id, { fingerprint: makeCardPngFingerprint(c2), displayTitle: 'Second', pngBuffer: chunk });
  assert.equal(cache.getValidPath(c1.id, makeCardPngFingerprint(c1)), null);
  assert.ok(cache.getValidPath(c2.id, makeCardPngFingerprint(c2)));
  assert.equal(cache.stats().count, 1);

  cache.clear();
  assert.equal(cache.stats().count, 0);
});

test('CloudSyncService deleteCards wipes unreferenced R2 + local cache files while protecting shared art', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardforge-r2del-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const deletedCallbackIds = [];
  const mgr = new CloudSyncService({
    rootDir: dir,
    onCardsDeleted: (ids) => deletedCallbackIds.push(...ids),
  });
  const spaceId = '11111111-1111-1111-1111-111111111111';
  const sharedArtKey = `spaces/${spaceId}/art/shared-hero-aa11bb.png`;
  const uniqueThumbKey = `spaces/${spaceId}/thumbs/ccard_del-1122.jpg`;
  const otherThumbKey = `spaces/${spaceId}/thumbs/ccard_keep-3344.jpg`;

  mgr.user = { id: 'u1' };
  mgr.session = { access_token: 'tok-test' };
  mgr.spaces.set(spaceId, { id: spaceId, role: 'owner', ownerId: 'u1' });
  mgr.cards.set('ccard_del', { id: 'ccard_del', spaceId, batchId: 'b1', artKey: sharedArtKey, thumbKey: uniqueThumbKey });
  mgr.cards.set('ccard_keep', { id: 'ccard_keep', spaceId, batchId: 'b1', artKey: sharedArtKey, thumbKey: otherThumbKey });

  // Seed local cloud cache files
  for (const key of [sharedArtKey, uniqueThumbKey]) {
    const abs = mgr.cacheFilePath(key);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, Buffer.from('cached'));
  }

  mgr.getR2WorkerUrl = () => 'https://r2.example.workers.dev';
  mgr.getAccessToken = async () => 'tok-test';

  const r2Deletes = [];
  const origFetch = global.fetch;
  t.after(() => { global.fetch = origFetch; });
  global.fetch = async (url, opts) => {
    if (opts?.method === 'DELETE') {
      r2Deletes.push(url);
      return { ok: true, status: 200 };
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  mgr.supabase = {
    from: () => ({
      delete: () => ({
        in: async () => ({ error: null }),
      }),
      select: () => ({
        eq: () => ({
          in: async () => ({ data: [], error: null }),
        }),
      }),
    }),
  };

  const res = await mgr.deleteCards(['ccard_del']);
  assert.equal(res.count, 1);
  assert.deepEqual(deletedCallbackIds, ['ccard_del']);
  // Unique thumb deleted from R2 + local cache; shared art preserved!
  assert.deepEqual(r2Deletes, [`https://r2.example.workers.dev/media/${uniqueThumbKey}`]);
  assert.equal(fs.existsSync(mgr.cacheFilePath(uniqueThumbKey)), false);
  assert.equal(fs.existsSync(mgr.cacheFilePath(sharedArtKey)), true);
});

test('CloudSyncService deleteSharedSpace deletes R2 objects BEFORE deleting the space row', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardforge-spacedel-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const deletedCallbackIds = [];
  const mgr = new CloudSyncService({
    rootDir: dir,
    onCardsDeleted: (ids) => deletedCallbackIds.push(...ids),
  });
  const spaceId = '22222222-2222-2222-2222-222222222222';
  const artKey = `spaces/${spaceId}/art/dragon-abcdef.png`;
  const thumbKey = `spaces/${spaceId}/thumbs/ccard_sp1-aa11.jpg`;

  mgr.user = { id: 'u1' };
  mgr.spaces.set(spaceId, { id: spaceId, role: 'owner', ownerId: 'u1' });
  mgr.cards.set('ccard_sp1', { id: 'ccard_sp1', spaceId, batchId: 'b1', artKey, thumbKey });
  mgr.getR2WorkerUrl = () => 'https://r2.example.workers.dev';
  mgr.getAccessToken = async () => 'tok-test';
  mgr.refreshAll = async () => ({ changed: true });
  mgr.syncSubscriptions = () => {};

  const timeline = [];
  const origFetch = global.fetch;
  t.after(() => { global.fetch = origFetch; });
  global.fetch = async (url, opts) => {
    if (opts?.method === 'DELETE') {
      timeline.push(`r2:delete:${url.split('/media/')[1]}`);
      return { ok: true, status: 200 };
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  mgr.supabase = {
    from: (table) => ({
      select: () => ({
        eq: async () => ({
          data: [{ id: 'ccard_sp1', art_key: artKey, thumb_key: thumbKey }],
          error: null,
        }),
      }),
      delete: () => ({
        eq: async () => {
          timeline.push(`db:delete:${table}`);
          return { error: null };
        },
      }),
    }),
  };

  await mgr.deleteSharedSpace(spaceId);
  assert.deepEqual(deletedCallbackIds, ['ccard_sp1']);
  const spaceDeleteIdx = timeline.indexOf('db:delete:spaces');
  const cardsDeleteIdx = timeline.indexOf('db:delete:cards');
  const artDeleteIdx = timeline.indexOf(`r2:delete:${artKey}`);
  const thumbDeleteIdx = timeline.indexOf(`r2:delete:${thumbKey}`);
  assert.ok(cardsDeleteIdx >= 0 && artDeleteIdx > cardsDeleteIdx && thumbDeleteIdx > cardsDeleteIdx);
  assert.ok(spaceDeleteIdx > artDeleteIdx && spaceDeleteIdx > thumbDeleteIdx);
});

test('CloudSyncService falls back to Supabase Storage remove() when R2 URL is blank and cleans realtime deletes', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardforge-sbdel-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const deletedCallbackIds = [];
  const mgr = new CloudSyncService({
    rootDir: dir,
    onCardsDeleted: (ids) => deletedCallbackIds.push(...ids),
  });
  const spaceId = '33333333-3333-3333-3333-333333333333';
  const artKey = `spaces/${spaceId}/art/knight-123456.png`;
  const thumbKey = `spaces/${spaceId}/thumbs/ccard_rt-99aa.jpg`;

  mgr.getR2WorkerUrl = () => '';
  const storageRemoved = [];
  mgr.supabase = {
    from: () => ({
      select: () => ({
        eq: () => ({
          in: async () => ({ data: [], error: null }),
        }),
      }),
    }),
    storage: {
      from: () => ({
        remove: async (keys) => {
          storageRemoved.push(...keys);
          return { data: keys, error: null };
        },
      }),
    },
  };

  const cleanupRes = await mgr.cleanupUnreferencedMedia([artKey, thumbKey]);
  assert.deepEqual(cleanupRes.deletedKeys.sort(), [artKey, thumbKey].sort());
  assert.deepEqual(storageRemoved.sort(), [artKey, thumbKey].sort());

  // Realtime DELETE on another device cleans local cloud cache and notifies PNG cache
  const rtArt = `spaces/${spaceId}/art/remote-del.png`;
  const abs = mgr.cacheFilePath(rtArt);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, Buffer.from('img'));
  mgr.cards.set('ccard_remote', { id: 'ccard_remote', spaceId, batchId: 'b1', artKey: rtArt, thumbKey: null });
  mgr.handleCardEvent({ eventType: 'DELETE', old: { id: 'ccard_remote' } });

  assert.equal(mgr.cards.has('ccard_remote'), false);
  assert.equal(fs.existsSync(abs), false);
  assert.deepEqual(deletedCallbackIds, ['ccard_remote']);
});
