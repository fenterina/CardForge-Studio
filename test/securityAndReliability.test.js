const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { LibraryStore } = require('../src/main/libraryStore');
const { startLocalApi } = require('../src/main/localApi');
const { CloudSyncService, normalizeR2Url, parseCloudMediaKey } = require('../src/main/cloudSync');
const { createPermissionController } = require('../src/main/permissionPolicy');

const VALID_PNG_B64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const VALID_PNG_DATA_URL = `data:image/png;base64,${VALID_PNG_B64}`;
const VALID_PNG_BUF = Buffer.from(VALID_PNG_B64, 'base64');

function tempDir(t, prefix = 'cardforge-sec-') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function httpRequest(port, { method = 'GET', path: reqPath = '/', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path: reqPath, headers }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch {}
        resolve({ status: res.statusCode, headers: res.headers, text, json });
      });
    });
    req.on('error', reject);
    if (body !== null) req.write(body);
    req.end();
  });
}

// #1 + #2 + #9: Local API auth, CORS restrictions, artPath blocking, and streaming body size limit
test('localApi enforces bearer token auth, blocks browser cross-origin API calls, rejects artPath/filePath, and enforces body size cap', async (t) => {
  const dir = tempDir(t, 'cardforge-api-');
  const store = new LibraryStore(dir);
  const started = await startLocalApi({
    store,
    port: 0,
    maxBodyBytes: 2048,
  });
  t.after(() => new Promise((r) => started.server.close(r)));

  // Unauthenticated /api/* is rejected with 401 and has no wildcard CORS
  const noAuth = await httpRequest(started.port, { method: 'GET', path: '/api/cards' });
  assert.equal(noAuth.status, 401);
  assert.equal(noAuth.headers['access-control-allow-origin'], undefined);

  // Browser cross-origin request with Origin header is blocked with 403 even with valid token
  const crossOrigin = await httpRequest(started.port, {
    method: 'GET',
    path: '/api/cards',
    headers: {
      Origin: 'https://evil.example',
      Authorization: `Bearer ${started.apiToken}`,
    },
  });
  assert.equal(crossOrigin.status, 403);
  assert.equal(crossOrigin.headers['access-control-allow-origin'], undefined);

  // Valid bearer token without Origin succeeds
  const okRes = await httpRequest(started.port, {
    method: 'GET',
    path: '/api/health',
    headers: { Authorization: `Bearer ${started.apiToken}` },
  });
  assert.equal(okRes.status, 200);
  assert.equal(okRes.json.ok, true);

  // Rejects arbitrary artPath over HTTP (#2)
  const secretFile = path.join(dir, 'private-note.txt');
  fs.writeFileSync(secretFile, 'top secret customer file');
  const artPathAttempt = await httpRequest(started.port, {
    method: 'POST',
    path: '/api/cards',
    headers: {
      Authorization: `Bearer ${started.apiToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ title: 'Sneaky', artPath: secretFile }),
  });
  assert.equal(artPathAttempt.status, 400);
  assert.match(artPathAttempt.json.error, /artPath/i);

  // Rejects arbitrary filePath on /api/import over HTTP (#2)
  const importPathAttempt = await httpRequest(started.port, {
    method: 'POST',
    path: '/api/import',
    headers: {
      Authorization: `Bearer ${started.apiToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ filePath: secretFile }),
  });
  assert.equal(importPathAttempt.status, 400);

  // Accepts valid PNG artDataUrl over HTTP and serves /art/ with CORS ONLY for https://cardconjurer.app
  const created = await httpRequest(started.port, {
    method: 'POST',
    path: '/api/cards',
    headers: {
      Authorization: `Bearer ${started.apiToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ title: 'Valid Art', artDataUrl: VALID_PNG_DATA_URL }),
  });
  assert.equal(created.status, 201);
  const artFile = created.json.card.artFile;
  assert.ok(artFile && artFile.endsWith('.png'));

  const artEvilCors = await httpRequest(started.port, {
    method: 'GET',
    path: `/art/${encodeURIComponent(artFile)}`,
    headers: { Origin: 'https://evil.example' },
  });
  assert.equal(artEvilCors.status, 200);
  assert.equal(artEvilCors.headers['access-control-allow-origin'], undefined);

  const artEditorCors = await httpRequest(started.port, {
    method: 'GET',
    path: `/art/${encodeURIComponent(artFile)}`,
    headers: { Origin: 'https://cardconjurer.app' },
  });
  assert.equal(artEditorCors.status, 200);
  assert.equal(artEditorCors.headers['access-control-allow-origin'], 'https://cardconjurer.app');

  // Enforces streaming body size cap (#9) -> 413 Payload Too Large
  const hugeBody = JSON.stringify({ title: 'Big', notes: 'x'.repeat(4096) });
  const tooLarge = await httpRequest(started.port, {
    method: 'POST',
    path: '/api/cards',
    headers: {
      Authorization: `Bearer ${started.apiToken}`,
      'Content-Type': 'application/json',
    },
    body: hugeBody,
  });
  assert.equal(tooLarge.status, 413);
});

// #2: Real image magic-byte validation on saveArtFromPath and saveArtFromDataUrl
test('LibraryStore rejects non-image files and SVG payloads as card artwork', (t) => {
  const dir = tempDir(t, 'cardforge-img-');
  const store = new LibraryStore(dir);

  const disguisedTxt = path.join(dir, 'secret.png');
  fs.writeFileSync(disguisedTxt, 'not really a png, just sensitive text');
  assert.throws(() => store.saveArtFromPath(disguisedTxt, 'secret'), /valid PNG, JPEG, WebP, or GIF/i);

  const svgDataUrl = `data:image/svg+xml;base64,${Buffer.from('<svg onload=alert(1)></svg>').toString('base64')}`;
  assert.throws(() => store.saveArtFromDataUrl(svgDataUrl, 'xss'), /valid PNG, JPEG, WebP, or GIF/i);

  const realPngPath = path.join(dir, 'real.png');
  fs.writeFileSync(realPngPath, VALID_PNG_BUF);
  const saved = store.saveArtFromPath(realPngPath, 'hero');
  assert.match(saved, /^hero-[a-f0-9]{6}\.png$/);
  assert.deepEqual(fs.readFileSync(store.artFilePath(saved)), VALID_PNG_BUF);
});

// #3: Deleting a card cannot traverse outside thumbsDir via poisoned thumbFile
test('LibraryStore ignores external thumbFile patches and blocks path traversal on card delete', (t) => {
  const dir = tempDir(t, 'cardforge-thumb-');
  const store = new LibraryStore(dir);
  const victim = path.join(dir, 'do-not-delete.txt');
  fs.writeFileSync(victim, 'important user file');

  const card = store.createCard({ title: 'Safe Card' });
  // External updateCard patch must ignore thumbFile
  const patched = store.updateCard(card.id, { thumbFile: '../do-not-delete.txt' });
  assert.equal(patched.thumbFile, null);

  // Even if library.json on disk is manually tampered with, deleteCard must not escape thumbsDir
  const idx = store.readIndex();
  idx.cards[0].thumbFile = '../do-not-delete.txt';
  store.writeIndex(idx);

  store.deleteCard(card.id);
  assert.equal(fs.existsSync(victim), true);
  assert.equal(fs.readFileSync(victim, 'utf8'), 'important user file');
});

// #4: Shared Space cache isolation per account, auth check, snapshot outside cloud-cache, cleanup on sign-out
test('CloudSyncService keeps snapshot outside cloud-cache, isolates media per account, checks access, and wipes on sign-out', async (t) => {
  const dir = tempDir(t, 'cardforge-cloud-priv-');
  const store = new LibraryStore(dir);
  const syncedSnapshots = [];
  const mgr = new CloudSyncService({
    rootDir: dir,
    store,
    autoSyncIntervalMs: 0,
    onCloudSnapshotSynced: (ids) => syncedSnapshots.push(ids),
  });
  t.after(() => mgr.dispose());

  // Snapshot file is outside cloud-cache/
  assert.equal(path.dirname(mgr.snapshotFile), dir);
  assert.equal(mgr.snapshotFile.startsWith(mgr.cacheDir), false);

  // Invalid keys like spaces-snapshot.json are always rejected
  assert.throws(() => parseCloudMediaKey('spaces-snapshot.json'), /Invalid media key/i);

  // Account A caches private art
  const spaceA = 'space-private-a';
  const keyA = `spaces/${spaceA}/art/secret-a1b2c3.png`;
  mgr.user = { id: 'user_A', email: 'a@example.com' };
  mgr.session = { access_token: 'tok-a' };
  mgr.spaces.set(spaceA, { id: spaceA, name: 'Secret A', role: 'owner', inviteCode: 'INV-A' });
  mgr.hasLiveSynced = true;
  mgr.saveCachedSnapshot();
  const cachedA = mgr.writeCacheFile(keyA, VALID_PNG_BUF);
  assert.ok(cachedA.includes(path.join('users', 'user_A')));
  assert.equal(await mgr.ensureMediaCached(keyA), cachedA);

  // Verify HTTP /cloud-media/ serves to signed-in owner and blocks spaces-snapshot.json
  const started = await startLocalApi({ store, cloudSync: mgr, port: 0 });
  t.after(() => new Promise((r) => started.server.close(r)));

  const snapHttp = await httpRequest(started.port, { method: 'GET', path: '/cloud-media/spaces-snapshot.json' });
  assert.equal(snapHttp.status, 400);

  const okMedia = await httpRequest(started.port, { method: 'GET', path: `/cloud-media/${keyA}` });
  assert.equal(okMedia.status, 200);

  // Switch to Account B who is NOT in spaceA -> 403 Forbidden
  mgr.user = { id: 'user_B', email: 'b@example.com' };
  mgr.spaces.clear();
  mgr.spaces.set('space-b', { id: 'space-b', name: 'Space B', role: 'owner' });
  const deniedMedia = await httpRequest(started.port, { method: 'GET', path: `/cloud-media/${keyA}` });
  assert.equal(deniedMedia.status, 403);

  // Switch back to Account A and sign out -> cached files wiped, /cloud-media/ returns 401, PNG cache pruned
  mgr.user = { id: 'user_A', email: 'a@example.com' };
  mgr.spaces.set(spaceA, { id: spaceA, name: 'Secret A', role: 'owner' });
  mgr.supabase = { auth: { signOut: async () => ({ error: null }) } };
  await mgr.signOut();

  assert.equal(fs.existsSync(cachedA), false);
  assert.deepEqual(syncedSnapshots.at(-1), []);
  const signedOutMedia = await httpRequest(started.port, { method: 'GET', path: `/cloud-media/${keyA}` });
  assert.equal(signedOutMedia.status, 401);
});

// #5: Installer packages dedicated seed-library rather than dev working folder
test('package.json extraResources ships dedicated seed-library separate from dev workspace', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  const seedResource = pkg.build.extraResources.find((r) => r.to === 'seed-library');
  assert.ok(seedResource);
  assert.equal(seedResource.from, 'seed-library');
  assert.equal(fs.existsSync(path.join(__dirname, '..', 'seed-library', 'library.json')), true);
});

// #7: Permission policy denies sensitive requests by default and prompts in browser context
test('permissionPolicy denies sensitive permissions by default and prompts in browser context', async () => {
  const editorPolicy = createPermissionController({ context: 'editor' });
  assert.equal(editorPolicy.checkPermission('fullscreen', 'https://cardconjurer.app'), true);
  assert.equal(editorPolicy.checkPermission('clipboard-read', 'https://cardconjurer.app'), false);
  assert.equal(await editorPolicy.handlePermissionRequest('clipboard-read', 'https://cardconjurer.app'), false);
  assert.equal(editorPolicy.checkPermission('media', 'https://cardconjurer.app'), false);
  assert.equal(await editorPolicy.handlePermissionRequest('media', 'https://cardconjurer.app', { mediaTypes: ['video'] }), false);
  assert.equal(await editorPolicy.handlePermissionRequest('geolocation', 'https://cardconjurer.app'), false);

  const prompts = [];
  const browserPolicy = createPermissionController({
    context: 'browser',
    promptUser: async (req) => {
      prompts.push(req);
      return req.permission === 'notifications';
    },
  });

  // High-risk hardware permissions are denied without prompting
  assert.equal(await browserPolicy.handlePermissionRequest('usb', 'https://site.example'), false);
  assert.equal(prompts.length, 0);

  // Camera denied by user -> cached decision
  assert.equal(
    await browserPolicy.handlePermissionRequest('media', 'https://meet.example/room', { mediaTypes: ['video'] }),
    false
  );
  assert.equal(prompts.length, 1);
  assert.equal(prompts[0].origin, 'https://meet.example');
  assert.equal(prompts[0].label, 'your camera');
  assert.equal(
    await browserPolicy.handlePermissionRequest('media', 'https://meet.example/room', { mediaTypes: ['video'] }),
    false
  );
  assert.equal(prompts.length, 1); // cached

  // Notifications granted by user -> checkPermission returns true only for that origin
  assert.equal(await browserPolicy.handlePermissionRequest('notifications', 'https://app.example/inbox'), true);
  assert.equal(browserPolicy.checkPermission('notifications', 'https://app.example'), true);
  assert.equal(browserPolicy.checkPermission('notifications', 'https://other.example'), false);
});

// #8: Require https:// for Cloudflare R2 Worker URL
test('normalizeR2Url rejects plaintext http:// URLs to protect bearer tokens', () => {
  assert.throws(() => normalizeR2Url('http://r2.example.workers.dev'), /https:\/\//i);
  assert.throws(() => normalizeR2Url('http://localhost:8787'), /https:\/\//i);
  assert.equal(normalizeR2Url('https://r2.example.workers.dev/'), 'https://r2.example.workers.dev');
});

// #10: Moving a shared card across spaces keeps original intact if artwork download/upload fails
test('CloudSyncService moveCards aborts and preserves original card if cross-space artwork transfer fails', async (t) => {
  const dir = tempDir(t, 'cardforge-movefail-');
  const mgr = new CloudSyncService({ rootDir: dir, autoSyncIntervalMs: 0 });
  t.after(() => mgr.dispose());

  mgr.user = { id: 'u1', email: 'owner@example.com' };
  mgr.spaces.set('sp_src', { id: 'sp_src', name: 'Source Space', role: 'owner' });
  mgr.spaces.set('sp_dst', { id: 'sp_dst', name: 'Dest Space', role: 'owner' });
  mgr.batches.set('b_src', { id: 'b_src', spaceId: 'sp_src', name: 'Source Batch' });
  mgr.batches.set('b_dst', { id: 'b_dst', spaceId: 'sp_dst', name: 'Dest Batch' });
  mgr.cards.set('ccard_orig', {
    id: 'ccard_orig',
    spaceId: 'sp_src',
    batchId: 'b_src',
    title: 'Precious Art Card',
    displayTitle: 'Precious Art Card',
    artKey: 'spaces/sp_src/art/precious-112233.png',
    thumbKey: null,
    cardData: { artSource: 'cloud-art://spaces/sp_src/art/precious-112233.png' },
    revision: 1,
  });

  // Simulate media download outage
  mgr.ensureMediaCached = async () => {
    throw new Error('Simulated storage outage');
  };

  let insertedCount = 0;
  let deletedCount = 0;
  mgr.supabase = {
    from: () => ({
      insert: async () => { insertedCount += 1; return { error: null }; },
      delete: () => ({ in: async () => { deletedCount += 1; return { error: null }; } }),
    }),
  };

  await assert.rejects(
    () => mgr.moveCards(['ccard_orig'], 'b_dst'),
    /Simulated storage outage/i
  );

  // Zero destination rows inserted, zero source rows deleted, original card untouched
  assert.equal(insertedCount, 0);
  assert.equal(deletedCount, 0);
  assert.equal(mgr.cards.has('ccard_orig'), true);
  assert.equal(mgr.cards.get('ccard_orig').artKey, 'spaces/sp_src/art/precious-112233.png');
});

// #11: Editing or adding cards to a local batch during upload preserves the new/edited work
test('LibraryStore removeUploadedCards preserves cards added or modified while batch upload was in flight', (t) => {
  const dir = tempDir(t, 'cardforge-concurrent-');
  const store = new LibraryStore(dir);
  const batch = store.createBatch({ name: 'Order 99' });

  const c1 = store.createCard({ batchId: batch.id, title: 'Card 1' });
  const c2 = store.createCard({ batchId: batch.id, title: 'Card 2' });
  const snapshots = [
    { id: c1.id, updatedAt: c1.updatedAt },
    { id: c2.id, updatedAt: c2.updatedAt },
  ];

  // Simulate user editing Card 2 AND adding Card 3 while upload of [c1, c2] is running
  const idx = store.readIndex();
  idx.cards.find((c) => c.id === c2.id).updatedAt = '2099-01-01T00:00:00.000Z';
  store.writeIndex(idx);
  const c3 = store.createCard({ batchId: batch.id, title: 'Card 3 (Added Mid-Upload)' });

  const cleanup = store.removeUploadedCards(snapshots, { deleteEmptyBatchId: batch.id });
  assert.deepEqual(cleanup.removedCardIds, [c1.id]);
  assert.equal(cleanup.batchDeleted, false);
  assert.equal(cleanup.keptCardIds.includes(c2.id), true);
  assert.equal(cleanup.keptCardIds.includes(c3.id), true);

  // Batch still exists with c2 and c3 intact; c1 was cleanly removed
  const remaining = store.listCards({ batchId: batch.id }).map((c) => c.id);
  assert.equal(remaining.includes(c1.id), false);
  assert.equal(remaining.includes(c2.id), true);
  assert.equal(remaining.includes(c3.id), true);

  // When all remaining cards are uploaded with matching updatedAt, batch IS deleted
  const finalSnaps = store.listCards({ batchId: batch.id }).map((c) => ({ id: c.id, updatedAt: c.updatedAt }));
  const finalCleanup = store.removeUploadedCards(finalSnaps, { deleteEmptyBatchId: batch.id });
  assert.equal(finalCleanup.batchDeleted, true);
  assert.equal(store.listBatches().some((b) => b.id === batch.id), false);
});

// #12: Atomic database-level revision check catches simultaneous saves even if pre-check passed
test('CloudSyncService updateCard enforces atomic revision CAS on UPDATE and cleans up orphan uploads on conflict', async (t) => {
  const dir = tempDir(t, 'cardforge-cas-');
  const mgr = new CloudSyncService({ rootDir: dir, autoSyncIntervalMs: 0 });
  t.after(() => mgr.dispose());

  mgr.user = { id: 'user_2', email: 'teammate2@example.com' };
  mgr.spaces.set('sp_1', { id: 'sp_1', name: 'Team', role: 'editor' });
  mgr.batches.set('b_1', { id: 'b_1', spaceId: 'sp_1', name: 'Batch' });
  mgr.cards.set('ccard_race', {
    id: 'ccard_race',
    spaceId: 'sp_1',
    batchId: 'b_1',
    title: 'Shared Card',
    displayTitle: 'Shared Card',
    revision: 3,
    artKey: null,
    thumbKey: null,
    cardData: {},
  });

  // Simulate DB currently at revision 3 during SELECT pre-check, then another teammate bumps it to 4 right before UPDATE
  let dbRevision = 3;
  const uploaded = [];
  const removed = [];
  let updateEqFilters = {};

  mgr.supabase = {
    storage: {
      from: () => ({
        upload: async (key) => {
          uploaded.push(key);
          // Teammate wins the race while our art upload is in flight!
          dbRevision = 4;
          return { data: { path: key }, error: null };
        },
        remove: async (keys) => {
          removed.push(...keys);
          return { data: keys, error: null };
        },
      }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          single: async () => ({ data: { revision: dbRevision, updated_by: 'user_1' }, error: null }),
        }),
      }),
      update: () => {
        updateEqFilters = {};
        const chain = {
          eq(col, val) {
            updateEqFilters[col] = val;
            return chain;
          },
          select() {
            return {
              maybeSingle: async () => {
                // Atomic DB check: revision must match dbRevision
                if (updateEqFilters.revision !== dbRevision) {
                  return { data: null, error: null };
                }
                return { data: { id: 'ccard_race', revision: dbRevision + 1 }, error: null };
              },
            };
          },
        };
        return chain;
      },
    }),
  };

  await assert.rejects(
    () => mgr.updateCard(
      'ccard_race',
      { cardData: { text: { title: { text: 'My Edit' } }, artSource: VALID_PNG_DATA_URL } },
      { expectedRevision: 3 }
    ),
    (err) => err.code === 'CARD_CONFLICT'
  );

  // Verify the UPDATE passed .eq('revision', 3) atomically and cleaned up the orphan upload
  assert.equal(updateEqFilters.id, 'ccard_race');
  assert.equal(updateEqFilters.revision, 3);
  assert.equal(uploaded.length, 1);
  assert.deepEqual(removed, uploaded);
});

// #13: Paginates Supabase queries past the 1,000-row PostgREST limit
test('CloudSyncService refreshAll paginates beyond 1,000 cards so large shared libraries are never truncated', async (t) => {
  const dir = tempDir(t, 'cardforge-paginate-');
  const mgr = new CloudSyncService({ rootDir: dir, autoSyncIntervalMs: 0 });
  t.after(() => mgr.dispose());

  mgr.user = { id: 'u1', email: 'owner@example.com' };
  const allCards = Array.from({ length: 1250 }, (_, i) => ({
    id: `ccard_${String(i).padStart(4, '0')}`,
    space_id: 'sp_big',
    batch_id: 'cb_big',
    title: `Card ${i}`,
    revision: 1,
    created_at: '2026-12-01T00:00:00.000Z',
    updated_at: '2026-12-01T00:00:00.000Z',
  }));

  const makePaginatedTable = (rows) => ({
    select: () => {
      const chain = {
        eq: () => chain,
        order: () => chain,
        range: async (from, to) => ({
          data: rows.slice(from, to + 1),
          error: null,
        }),
      };
      return chain;
    },
  });

  mgr.supabase = {
    from: (table) => {
      if (table === 'space_members') return makePaginatedTable([{ space_id: 'sp_big', role: 'owner' }]);
      if (table === 'spaces') return makePaginatedTable([{ id: 'sp_big', name: 'Big Space', owner_id: 'u1' }]);
      if (table === 'batches') return makePaginatedTable([{ id: 'cb_big', space_id: 'sp_big', name: 'Big Batch' }]);
      if (table === 'cards') return makePaginatedTable(allCards);
      return makePaginatedTable([]);
    },
  };

  await mgr.refreshAll();
  assert.equal(mgr.cards.size, 1250);
  assert.equal(mgr.cards.has('ccard_0000'), true);
  assert.equal(mgr.cards.has('ccard_1249'), true);
});
