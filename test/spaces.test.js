const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LibraryStore, DEFAULT_LOCAL_SPACE_ID } = require('../src/main/libraryStore');
const { CloudSyncService, CARD_META_COLUMNS, normalizeR2Url, isAuthRejectionError, safeStorageFileName, makeCloudArtKey, compressArtBuffer, hasBitmapAlphaTransparency } = require('../src/main/cloudSync');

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

test('signUp detects duplicate email via empty identities array and explicit errors', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardforge-auth-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const mgr = new CloudSyncService({ rootDir: dir });

  // Case 1: Supabase anti-enumeration response (identities: [])
  mgr.supabase = {
    auth: {
      signUp: async () => ({
        data: { user: { id: 'u1', email: 'taken@example.com', identities: [] }, session: null },
        error: null,
      }),
    },
  };
  const dup1 = await mgr.signUp({ email: 'taken@example.com', password: 'password123', displayName: 'Francis' });
  assert.equal(dup1.ok, false);
  assert.equal(dup1.code, 'EMAIL_IN_USE');
  assert.match(dup1.error, /already exists/i);

  // Case 2: Explicit "User already registered" error
  mgr.supabase.auth.signUp = async () => ({
    data: { user: null, session: null },
    error: { message: 'User already registered', code: 'user_already_exists' },
  });
  const dup2 = await mgr.signUp({ email: 'taken@example.com', password: 'password123', displayName: 'Francis' });
  assert.equal(dup2.ok, false);
  assert.equal(dup2.code, 'EMAIL_IN_USE');

  // Case 3: Brand new user requiring OTP code confirmation
  mgr.supabase.auth.signUp = async () => ({
    data: { user: { id: 'u2', email: 'new@example.com', identities: [{ provider: 'email' }] }, session: null },
    error: null,
  });
  const fresh = await mgr.signUp({ email: 'New@Example.com', password: 'password123', displayName: 'Francis' });
  assert.equal(fresh.ok, true);
  assert.equal(fresh.needsConfirmation, true);
  assert.equal(fresh.email, 'new@example.com');
});

test('verifySignupCode validates format and verifies OTP token cleanly', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardforge-otp-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const mgr = new CloudSyncService({ rootDir: dir });

  const shortRes = await mgr.verifySignupCode({ email: 'new@example.com', token: '123' });
  assert.equal(shortRes.ok, false);
  assert.equal(shortRes.code, 'VALIDATION');

  let receivedArgs = null;
  mgr.supabase = {
    auth: {
      verifyOtp: async (args) => {
        receivedArgs = args;
        return { data: { session: null, user: { id: 'u2', email: 'new@example.com' } }, error: null };
      },
    },
  };
  const okRes = await mgr.verifySignupCode({ email: 'New@Example.com', token: '123 456', displayName: 'Francis' });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.accountCreated, true);
  assert.deepEqual(receivedArgs, { email: 'new@example.com', token: '123456', type: 'signup' });
});

test('reorderBatches persists custom order for both local spaces and cloud spaces', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardforge-reorder-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new LibraryStore(dir);
  const b1 = store.createBatch({ name: 'Alpha', spaceId: DEFAULT_LOCAL_SPACE_ID });
  const b2 = store.createBatch({ name: 'Beta', spaceId: DEFAULT_LOCAL_SPACE_ID });
  const b3 = store.createBatch({ name: 'Gamma', spaceId: DEFAULT_LOCAL_SPACE_ID });

  // Reorder local batches into [Alpha, Gamma, Beta]
  const res = store.reorderBatches(DEFAULT_LOCAL_SPACE_ID, [b1.id, b3.id, b2.id]);
  assert.equal(res.reordered, true);
  assert.equal(res.kind, 'local');

  // Verify order persists on fresh reload from disk
  const reloaded = new LibraryStore(dir);
  const personalIds = reloaded.listBatches()
    .filter((b) => b.spaceId === DEFAULT_LOCAL_SPACE_ID)
    .map((b) => b.id);
  assert.deepEqual(personalIds.slice(0, 3), [b1.id, b3.id, b2.id]);

  // Reorder cloud space batches persists in settings
  const cloudRes = reloaded.reorderBatches('cloud_space_1', ['cb_3', 'cb_1', 'cb_2']);
  assert.equal(cloudRes.reordered, true);
  assert.equal(cloudRes.kind, 'cloud');
  assert.deepEqual(new LibraryStore(dir).getCloudBatchOrder().cloud_space_1, ['cb_3', 'cb_1', 'cb_2']);
});

test('uploadLocalCardsToBatch transfers local cards with media into a Shared Space batch', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardforge-transfer-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new LibraryStore(dir);
  const localBatch = store.createBatch({ name: 'December 4', spaceId: DEFAULT_LOCAL_SPACE_ID });
  const localCard = store.createCard({
    batchId: localBatch.id,
    title: 'Twelve Ways to Misbehave',
    printType: 'holo',
    style: 'borderless',
    status: 'draft',
    customer: 'YVOC',
  });

  const mgr = new CloudSyncService({ rootDir: dir, store, autoSyncIntervalMs: 0 });
  mgr.user = { id: 'user_1', email: 'test@example.com' };
  mgr.spaces.set('cspace_1', { id: 'cspace_1', name: 'YVOC', kind: 'cloud', role: 'owner' });
  mgr.batches.set('cbatch_1', { id: 'cbatch_1', spaceId: 'cspace_1', name: 'December 6', kind: 'cloud' });

  let insertedRows = null;
  mgr.supabase = {
    from: (table) => ({
      insert: async (rows) => {
        if (table === 'cards') insertedRows = rows;
        return { error: null };
      },
    }),
  };

  const fullLocal = store.getCard(localCard.id);
  const res = await mgr.uploadLocalCardsToBatch({
    localCards: [fullLocal],
    targetBatchId: 'cbatch_1',
  });

  assert.equal(res.count, 1);
  assert.equal(res.batchName, 'December 6');
  assert.equal(res.spaceName, 'YVOC');
  assert.equal(insertedRows.length, 1);
  assert.equal(insertedRows[0].space_id, 'cspace_1');
  assert.equal(insertedRows[0].batch_id, 'cbatch_1');
  assert.equal(insertedRows[0].title, 'Twelve Ways to Misbehave');
  assert.equal(insertedRows[0].print_type, 'holo');
  assert.equal(mgr.cards.has(insertedRows[0].id), true);

  // Verify local import helper for Shared -> Local card copy preserves metadata
  const imported = store.importCardsToBatch(localBatch.id, [
    {
      title: '{i}Shared Card{/i}',
      libraryTitle: 'Clean Shared Title',
      printType: 'front-back',
      style: 'borderless',
      status: 'ready',
      customer: 'Client B',
      notes: 'Copied from YVOC',
    },
  ]);
  assert.equal(imported.count, 1);
  const importedCard = store.getCard(imported.cardIds[0]);
  assert.equal(importedCard.displayTitle, 'Clean Shared Title');
  assert.equal(importedCard.printType, 'front-back');
  assert.equal(importedCard.status, 'ready');
});

function makeFakeSupabase({ spaces = [], batches = [], cards = [], members = [], setSessionImpl = null } = {}) {
  const subscribedChannels = [];
  const makeQuery = (rows) => ({
    select: () => ({
      eq: async () => ({ data: rows, error: null }),
      order: async () => ({ data: rows, error: null }),
    }),
  });
  return {
    subscribedChannels,
    auth: {
      setSession: setSessionImpl || (async (tokens) => ({
        data: {
          session: {
            access_token: tokens.access_token,
            refresh_token: tokens.refresh_token,
            user: { id: 'u1', email: 'owner@example.com', user_metadata: { display_name: 'Owner' } },
          },
        },
        error: null,
      })),
    },
    rpc: async () => ({ data: { display_name: 'Owner' }, error: null }),
    from: (table) => {
      if (table === 'space_members') return makeQuery(members);
      if (table === 'spaces') return makeQuery(spaces);
      if (table === 'batches') return makeQuery(batches);
      if (table === 'cards') return makeQuery(cards);
      return makeQuery([]);
    },
    channel: (name) => {
      const ch = {
        name,
        on() { return ch; },
        subscribe(cb) {
          subscribedChannels.push(name);
          if (cb) cb('SUBSCRIBED');
          return ch;
        },
        track: async () => {},
        presenceState: () => ({}),
      };
      return ch;
    },
    removeChannel: async () => {},
  };
}

test('init restores persisted session, loads shared spaces, and notifies renderer library immediately', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardforge-autosync-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  let libraryChangedCount = 0;
  let authChangedCount = 0;
  const mgr = new CloudSyncService({
    rootDir: dir,
    autoSyncIntervalMs: 0,
    onLibraryChanged: () => { libraryChangedCount += 1; },
    onAuthChanged: () => { authChangedCount += 1; },
  });
  t.after(() => mgr.dispose());

  mgr.savePersistedSession({ access_token: 'tok-a', refresh_token: 'ref-a' });
  mgr.supabase = makeFakeSupabase({
    members: [{ space_id: 'sp-yvoc', role: 'owner' }],
    spaces: [{ id: 'sp-yvoc', name: 'YVOC', description: '', owner_id: 'u1', invite_code: 'CF-1234', updated_at: '2026-12-07T07:00:00Z' }],
    batches: [{ id: 'cbatch_1', space_id: 'sp-yvoc', name: 'December 6', description: '', created_by: 'u1', updated_at: '2026-12-07T08:00:00Z' }],
    cards: [{ id: 'ccard_1', space_id: 'sp-yvoc', batch_id: 'cbatch_1', title: 'Test Card', revision: 1, updated_at: '2026-12-07T08:00:00Z' }],
  });

  const auth = await mgr.init();
  assert.equal(auth.signedIn, true);
  assert.equal(mgr.listSpaces().length, 1);
  assert.equal(mgr.listBatches().length, 1);
  assert.equal(mgr.listBatches()[0].name, 'December 6');
  assert.ok(authChangedCount >= 1);

  // Wait past the 80ms emitLibraryChanged debounce
  await new Promise((r) => setTimeout(r, 140));
  assert.equal(libraryChangedCount, 1);

  // Subsequent silent sync with unchanged snapshot does not re-emit library:changed
  const changed = await mgr.syncSilently({ force: true });
  assert.equal(changed, false);
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(libraryChangedCount, 1);
});

test('init preserves persisted session on transient network error and recovers automatically on silent sync', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardforge-offline-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  assert.equal(isAuthRejectionError({ name: 'AuthRetryableFetchError', message: 'fetch failed', status: 0 }), false);
  assert.equal(isAuthRejectionError({ message: 'Invalid Refresh Token: Refresh Token Not Found', status: 400 }), true);

  const mgr = new CloudSyncService({ rootDir: dir, autoSyncIntervalMs: 0 });
  t.after(() => mgr.dispose());
  mgr.savePersistedSession({ access_token: 'tok-a', refresh_token: 'ref-a' });

  let online = false;
  mgr.supabase = makeFakeSupabase({
    members: [{ space_id: 'sp-1', role: 'owner' }],
    spaces: [{ id: 'sp-1', name: 'YVOC', description: '', owner_id: 'u1', invite_code: 'CF-1234', updated_at: '2026-12-07T07:00:00Z' }],
    setSessionImpl: async (tokens) => {
      if (!online) {
        return { data: { session: null }, error: { name: 'AuthRetryableFetchError', message: 'fetch failed', status: 0 } };
      }
      return {
        data: {
          session: {
            access_token: tokens.access_token,
            refresh_token: tokens.refresh_token,
            user: { id: 'u1', email: 'owner@example.com', user_metadata: { display_name: 'Owner' } },
          },
        },
        error: null,
      };
    },
  });

  // First startup while offline keeps session file intact
  const offlineAuth = await mgr.init();
  assert.equal(offlineAuth.signedIn, false);
  assert.equal(fs.existsSync(mgr.sessionFile), true);

  // Network returns -> silent sync automatically restores session and spaces
  online = true;
  const recovered = await mgr.syncSilently({ force: true });
  assert.equal(recovered, true);
  assert.equal(mgr.getAuthState().signedIn, true);
  assert.equal(mgr.listSpaces().length, 1);
});

test('shared spaces and batches stay visible offline from cached snapshot and clear on signOut', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardforge-offline-cache-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  // First session online: syncs YVOC + December 6 and writes spaces-snapshot.json
  const onlineMgr = new CloudSyncService({ rootDir: dir, autoSyncIntervalMs: 0 });
  t.after(() => onlineMgr.dispose());
  onlineMgr.savePersistedSession({ access_token: 'tok-a', refresh_token: 'ref-a' });
  onlineMgr.supabase = makeFakeSupabase({
    members: [{ space_id: 'sp-yvoc', role: 'owner' }],
    spaces: [{ id: 'sp-yvoc', name: 'YVOC', description: '', owner_id: 'u1', invite_code: 'CF-1234', updated_at: '2026-12-07T07:00:00Z' }],
    batches: [{ id: 'cbatch_dec6', space_id: 'sp-yvoc', name: 'December 6', description: '', created_by: 'u1', updated_at: '2026-12-07T08:00:00Z' }],
    cards: [
      { id: 'ccard_1', space_id: 'sp-yvoc', batch_id: 'cbatch_dec6', title: 'Card 1', revision: 1, updated_at: '2026-12-07T08:00:00Z' },
      { id: 'ccard_2', space_id: 'sp-yvoc', batch_id: 'cbatch_dec6', title: 'Card 2', revision: 1, updated_at: '2026-12-07T08:01:00Z' },
    ],
  });
  await onlineMgr.init();
  assert.equal(fs.existsSync(onlineMgr.snapshotFile), true);
  assert.equal(onlineMgr.listBatches()[0].offline, false);
  assert.equal(onlineMgr.listCards({ batchId: 'cbatch_dec6' }).length, 2);

  // Drop connection mid-session -> spaces/batches stay visible with offline:true, cards gated
  onlineMgr.setNetworkOnline(false);
  assert.equal(onlineMgr.listSpaces().length, 1);
  assert.equal(onlineMgr.listSpaces()[0].offline, true);
  assert.equal(onlineMgr.listBatches()[0].name, 'December 6');
  assert.equal(onlineMgr.listBatches()[0].offline, true);
  assert.equal(onlineMgr.listCards({ batchId: 'cbatch_dec6' }).length, 0);

  // Cold restart completely offline -> cached YVOC + December 6 (count 2) still appear in sidebar
  const offlineMgr = new CloudSyncService({ rootDir: dir, autoSyncIntervalMs: 0 });
  t.after(() => offlineMgr.dispose());
  offlineMgr.supabase = makeFakeSupabase({
    setSessionImpl: async () => ({
      data: { session: null },
      error: { name: 'AuthRetryableFetchError', message: 'fetch failed', status: 0 },
    }),
  });
  const offlineAuth = await offlineMgr.init();
  assert.equal(offlineAuth.offline, true);
  assert.equal(offlineAuth.hasPersistedSession, true);
  assert.equal(offlineAuth.cachedUser?.email, 'owner@example.com');
  assert.equal(offlineMgr.listSpaces().length, 1);
  assert.equal(offlineMgr.listSpaces()[0].name, 'YVOC');
  assert.equal(offlineMgr.listSpaces()[0].offline, true);
  assert.equal(offlineMgr.listBatches().length, 1);
  assert.equal(offlineMgr.listBatches()[0].name, 'December 6');
  assert.equal(offlineMgr.listBatches()[0].cardCount, 2);
  assert.equal(offlineMgr.listBatches()[0].offline, true);
  assert.equal(offlineMgr.listCards({ batchId: 'cbatch_dec6' }).length, 0);

  // Explicit signOut clears cached snapshot
  offlineMgr.supabase.auth.signOut = async () => ({ error: null });
  await offlineMgr.signOut();
  assert.equal(fs.existsSync(offlineMgr.snapshotFile), false);
  assert.equal(offlineMgr.listSpaces().length, 0);
});

test('cloud storage art keys strip CardConjurer styling tags and invalid characters while preserving card title', async (t) => {
  assert.equal(safeStorageFileName('{outline20}T and A, Cat Lords'), 'T-and-A-Cat-Lords');
  assert.equal(safeStorageFileName('{outline20}{fontcolorwhite}Festival {W}'), 'Festival-W');
  assert.equal(safeStorageFileName('Æther Vial — “Édition” (100%)?#&'), 'ther-Vial-Edition-100');
  assert.equal(safeStorageFileName('🔥🔥🔥'), 'art');
  assert.equal(safeStorageFileName(''), 'art');

  const sampleKey = makeCloudArtKey('space-123', '{outline20}T and A, Cat Lords', '.PNG');
  assert.match(sampleKey, /^spaces\/space-123\/art\/T-and-A-Cat-Lords-[a-f0-9]{6}\.png$/);

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardforge-storage-key-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const uploadedKeys = [];
  let savedRow = null;
  const mgr = new CloudSyncService({ rootDir: dir, autoSyncIntervalMs: 0 });
  t.after(() => mgr.dispose());
  mgr.user = { id: 'u1', email: 'owner@example.com' };
  mgr.spaces.set('sp-1', { id: 'sp-1', name: 'YVOC', kind: 'cloud', role: 'owner' });
  mgr.batches.set('cb-1', { id: 'cb-1', spaceId: 'sp-1', name: 'Batch', kind: 'cloud' });
  mgr.cards.set('ccard_1', {
    id: 'ccard_1',
    kind: 'cloud',
    spaceId: 'sp-1',
    batchId: 'cb-1',
    title: '{outline20}T and A, Cat Lords',
    displayTitle: 'T and A, Cat Lords',
    revision: 1,
    artKey: null,
    thumbKey: null,
    cardData: {},
  });

  mgr.supabase = {
    storage: {
      from: () => ({
        upload: async (key) => {
          // Reject keys containing curly braces or other disallowed characters, matching Supabase Storage
          if (!/^[a-zA-Z0-9/_.-]+$/.test(key)) {
            return { error: { message: `Invalid key: ${key}` } };
          }
          uploadedKeys.push(key);
          return { data: { path: key }, error: null };
        },
      }),
    },
    from: () => ({
      update: (patch) => ({
        eq: () => ({
          select: () => ({
            single: async () => {
              savedRow = {
                id: 'ccard_1',
                space_id: 'sp-1',
                batch_id: 'cb-1',
                title: patch.title || '{outline20}T and A, Cat Lords',
                card_data: patch.card_data,
                art_key: patch.art_key,
                revision: patch.revision,
                updated_at: patch.updated_at,
              };
              return { data: savedRow, error: null };
            },
          }),
        }),
      }),
    }),
  };

  const tinyPng = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const updated = await mgr.updateCard('ccard_1', {
    title: '{outline20}T and A, Cat Lords',
    cardData: {
      text: { title: { text: '{outline20}T and A, Cat Lords' } },
      artSource: tinyPng,
    },
  });

  assert.equal(uploadedKeys.length, 1);
  assert.match(uploadedKeys[0], /^spaces\/sp-1\/art\/T-and-A-Cat-Lords-[a-f0-9]{6}\.png$/);
  assert.equal(updated.title, '{outline20}T and A, Cat Lords');
  assert.equal(updated.displayTitle, 'T and A, Cat Lords');
  assert.equal(savedRow.card_data.artSource, `cloud-art://${uploadedKeys[0]}`);
});

test('transferring a shared batch to Personal space preserves newest-first creation order and timestamps', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardforge-order-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new LibraryStore(dir);
  const mgr = new CloudSyncService({ rootDir: dir, store, autoSyncIntervalMs: 0 });
  t.after(() => mgr.dispose());

  mgr.batches.set('cb_order', {
    id: 'cb_order',
    kind: 'cloud',
    spaceId: 'sp_yvoc',
    name: 'December 7',
    description: 'Shared batch',
  });
  // Stored newest-first (as returned by Supabase)
  mgr.cards.set('c_new', {
    id: 'c_new',
    batchId: 'cb_order',
    spaceId: 'sp_yvoc',
    title: '{outline20}Newest Card',
    libraryTitle: 'Newest Card',
    createdAt: '2026-12-03T10:00:00.000Z',
    updatedAt: '2026-12-03T10:05:00.000Z',
  });
  mgr.cards.set('c_mid', {
    id: 'c_mid',
    batchId: 'cb_order',
    spaceId: 'sp_yvoc',
    title: 'Middle Card',
    createdAt: '2026-12-02T10:00:00.000Z',
    updatedAt: '2026-12-02T10:05:00.000Z',
  });
  mgr.cards.set('c_old', {
    id: 'c_old',
    batchId: 'cb_order',
    spaceId: 'sp_yvoc',
    title: 'Oldest Card',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:05:00.000Z',
  });

  const payload = await mgr.downloadBatchForLocalCopy('cb_order');
  const imported = store.importBatchCopy({
    spaceId: DEFAULT_LOCAL_SPACE_ID,
    name: payload.name,
    description: payload.description,
    cards: payload.cards,
  });

  const newestFirst = store.listCards({ batchId: imported.batch.id, sort: 'created-desc' });
  assert.deepEqual(
    newestFirst.map((c) => c.displayTitle),
    ['Newest Card', 'Middle Card', 'Oldest Card']
  );
  assert.equal(newestFirst[0].createdAt, '2026-12-03T10:00:00.000Z');
  assert.equal(newestFirst[0].updatedAt, '2026-12-03T10:05:00.000Z');
  assert.equal(newestFirst[2].createdAt, '2026-12-01T10:00:00.000Z');

  const oldestFirst = store.listCards({ batchId: imported.batch.id, sort: 'created-asc' });
  assert.deepEqual(
    oldestFirst.map((c) => c.displayTitle),
    ['Oldest Card', 'Middle Card', 'Newest Card']
  );

  // Raw library.json index order also has newest card at index 0
  const rawIndex = store.readIndex().cards.filter((c) => c.batchId === imported.batch.id);
  assert.deepEqual(
    rawIndex.map((c) => c.title),
    ['{outline20}Newest Card', 'Middle Card', 'Oldest Card']
  );

  // Also verify timestamp-less imports keep input newest-first order instead of reversing
  const noTs = store.importBatchCopy({
    spaceId: DEFAULT_LOCAL_SPACE_ID,
    name: 'No Timestamps',
    cards: [{ title: 'Card 3' }, { title: 'Card 2' }, { title: 'Card 1' }],
  });
  assert.deepEqual(
    store.listCards({ batchId: noTs.batch.id, sort: 'created-desc' }).map((c) => c.displayTitle),
    ['Card 3', 'Card 2', 'Card 1']
  );
});

test('refreshAll omits card_data, caches cardData on demand, and invalidates on revision change', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardforge-egress-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const mgr = new CloudSyncService({ rootDir: dir, autoSyncIntervalMs: 0 });
  t.after(() => mgr.dispose());
  mgr.user = { id: 'u1', email: 'owner@example.com' };

  const selectCols = [];
  let cardDataFetches = 0;
  let currentRevision = 1;
  let currentCardData = { version: 'borderless', text: { title: { text: 'Alpha v1' } } };

  mgr.supabase = {
    from: (table) => ({
      select: (cols) => {
        if (table === 'cards') selectCols.push(cols);
        if (table === 'space_members') {
          return { eq: () => ({ order: async () => ({ data: [{ space_id: 'sp-1', role: 'owner' }], error: null }) }) };
        }
        if (table === 'spaces') {
          return { order: () => ({ order: async () => ({ data: [{ id: 'sp-1', name: 'YVOC', owner_id: 'u1', updated_at: '2026-12-07T00:00:00Z' }], error: null }) }) };
        }
        if (table === 'batches') {
          return { order: () => ({ order: async () => ({ data: [{ id: 'cb-1', space_id: 'sp-1', name: 'Dec', updated_at: '2026-12-07T00:00:00Z' }], error: null }) }) };
        }
        if (table === 'cards') {
          return {
            order: () => ({
              order: async () => ({
                data: [{
                  id: 'ccard_1',
                  space_id: 'sp-1',
                  batch_id: 'cb-1',
                  title: 'Alpha',
                  revision: currentRevision,
                  updated_at: `2026-12-07T00:0${currentRevision}:00Z`,
                }],
                error: null,
              }),
            }),
            eq: () => ({
              maybeSingle: async () => {
                cardDataFetches += 1;
                return { data: { id: 'ccard_1', card_data: currentCardData, revision: currentRevision }, error: null };
              },
            }),
          };
        }
        return { order: async () => ({ data: [], error: null }) };
      },
    }),
  };

  await mgr.refreshAll();
  assert.equal(selectCols[0], CARD_META_COLUMNS);
  assert.equal(selectCols[0].includes('card_data'), false);
  assert.equal(mgr.cards.get('ccard_1').cardData, null);

  // First getCard fetches card_data once
  const first = await mgr.getCard('ccard_1');
  assert.equal(cardDataFetches, 1);
  assert.equal(first.cardData.text.title.text, 'Alpha v1');

  // Second getCard + unchanged refreshAll reuse cached cardData (zero extra DB fetches)
  await mgr.refreshAll();
  const second = await mgr.getCard('ccard_1');
  assert.equal(cardDataFetches, 1);
  assert.equal(second.cardData.text.title.text, 'Alpha v1');

  // Revision bump invalidates cached cardData and fetches fresh version
  currentRevision = 2;
  currentCardData = { version: 'borderless', text: { title: { text: 'Alpha v2' } } };
  await mgr.refreshAll();
  assert.equal(mgr.cards.get('ccard_1').cardData, null);
  const third = await mgr.getCard('ccard_1');
  assert.equal(cardDataFetches, 2);
  assert.equal(third.cardData.text.title.text, 'Alpha v2');
});

test('offloadEmbeddedCardMedia extracts large base64 frame images and ensureMediaCached falls back to Supabase on R2 404', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardforge-frame-r2-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const mgr = new CloudSyncService({ rootDir: dir, autoSyncIntervalMs: 0 });
  t.after(() => mgr.dispose());
  mgr.user = { id: 'u1', email: 'owner@example.com' };
  mgr.spaces.set('f21a92c4-899f-40f6-b512-6b857ff43f3a', { id: 'f21a92c4-899f-40f6-b512-6b857ff43f3a', name: 'YVOC', kind: 'cloud', role: 'owner' });

  // Build a valid PNG buffer > 16 KB so it triggers frame offloading
  const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const bigPng = Buffer.concat([pngHeader, Buffer.alloc(18 * 1024, 0x42)]);
  const bigDataUrl = `data:image/png;base64,${bigPng.toString('base64')}`;

  const uploaded = [];
  mgr.uploadMedia = async (key, buf, contentType) => {
    uploaded.push({ key, bytes: buf.length, contentType });
    return key;
  };

  const cardData = {
    frames: [
      { name: 'Custom Frame', src: bigDataUrl },
      { name: 'Stock Frame', src: '/img/frames/m15/regular/m15FrameW.png' },
    ],
  };
  await mgr.offloadEmbeddedCardMedia('f21a92c4-899f-40f6-b512-6b857ff43f3a', 'The Great Thumb', cardData);
  assert.equal(uploaded.length, 1);
  assert.match(cardData.frames[0].src, /^cloud-art:\/\/spaces\/f21a92c4-899f-40f6-b512-6b857ff43f3a\/art\/The-Great-Thumb-frame-1-[a-f0-9]{6}\.png$/);
  assert.equal(cardData.frames[1].src, '/img/frames/m15/regular/m15FrameW.png');

  // Verify R2 404 falls back seamlessly to Supabase Storage
  const origFetch = global.fetch;
  t.after(() => { global.fetch = origFetch; });
  global.fetch = async () => new Response('Not found', { status: 404 });
  mgr.getR2WorkerUrl = () => 'https://cardforge-media.example.workers.dev';
  mgr.getAccessToken = async () => 'jwt-token';
  const fallbackBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  let supabaseFallbackCalls = 0;
  mgr.supabase = {
    storage: {
      from: () => ({
        download: async () => {
          supabaseFallbackCalls += 1;
          return { data: new Blob([fallbackBytes]), error: null };
        },
      }),
    },
  };

  const key = 'spaces/f21a92c4-899f-40f6-b512-6b857ff43f3a/art/legacy-card.png';
  const cachedPath = await mgr.ensureMediaCached(key);
  assert.equal(supabaseFallbackCalls, 1);
  assert.deepEqual(fs.readFileSync(cachedPath), fallbackBytes);
});

test('compressArtBuffer converts large opaque PNGs to 92% JPEG while preserving transparent and small PNGs', () => {
  // Alpha detection helper
  const opaqueBitmap = Buffer.from([10, 20, 30, 255, 40, 50, 60, 255]);
  const transparentBitmap = Buffer.from([10, 20, 30, 255, 40, 50, 60, 128]);
  assert.equal(hasBitmapAlphaTransparency(opaqueBitmap), false);
  assert.equal(hasBitmapAlphaTransparency(transparentBitmap), true);

  const bigPng = Buffer.alloc(600 * 1024, 0x11);
  const smallPng = Buffer.alloc(100 * 1024, 0x22);
  const fakeJpg = Buffer.alloc(120 * 1024, 0x33);
  let lastQuality = null;

  const makeMockNativeImage = (bitmap, jpgOut = fakeJpg) => ({
    createFromBuffer: () => ({
      isEmpty: () => false,
      toBitmap: () => bitmap,
      toJPEG: (q) => {
        lastQuality = q;
        return jpgOut;
      },
    }),
  });

  // 1. Large opaque PNG -> 92% JPEG
  const compressed = compressArtBuffer(bigPng, 'image/png', makeMockNativeImage(opaqueBitmap), '.png');
  assert.equal(compressed.ext, '.jpg');
  assert.equal(compressed.contentType, 'image/jpeg');
  assert.equal(compressed.buffer, fakeJpg);
  assert.equal(lastQuality, 92);

  // 2. Large PNG with transparent pixel -> stays PNG
  const keptTransparent = compressArtBuffer(bigPng, 'image/png', makeMockNativeImage(transparentBitmap), '.png');
  assert.equal(keptTransparent.ext, '.png');
  assert.equal(keptTransparent.contentType, 'image/png');
  assert.equal(keptTransparent.buffer, bigPng);

  // 3. Small PNG (<= 300 KB) -> stays PNG untouched
  const keptSmall = compressArtBuffer(smallPng, 'image/png', makeMockNativeImage(opaqueBitmap), '.png');
  assert.equal(keptSmall.ext, '.png');
  assert.equal(keptSmall.buffer, smallPng);

  // 4. Existing JPEG -> stays JPEG untouched
  const keptJpg = compressArtBuffer(bigPng, 'image/jpeg', makeMockNativeImage(opaqueBitmap), '.jpg');
  assert.equal(keptJpg.ext, '.jpg');
  assert.equal(keptJpg.buffer, bigPng);

  // 5. If JPEG is not at least 15% smaller -> keeps original PNG
  const barelySmallerJpg = Buffer.alloc(580 * 1024, 0x44);
  const keptOriginal = compressArtBuffer(bigPng, 'image/png', makeMockNativeImage(opaqueBitmap, barelySmallerJpg), '.png');
  assert.equal(keptOriginal.ext, '.png');
  assert.equal(keptOriginal.buffer, bigPng);
});

test('cleanupOrphanedSpaceStorage removes only validated orphan keys for the target space via Supabase Storage API', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cardforge-orphans-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const mgr = new CloudSyncService({ rootDir: dir, autoSyncIntervalMs: 0 });
  t.after(() => mgr.dispose());
  mgr.user = { id: 'u1', email: 'owner@example.com' };
  mgr.spaces.set('f21a92c4-899f-40f6-b512-6b857ff43f3a', {
    id: 'f21a92c4-899f-40f6-b512-6b857ff43f3a',
    name: 'YVOC',
    kind: 'cloud',
    role: 'owner',
    ownerId: 'u1',
  });

  const removedBatches = [];
  mgr.supabase = {
    rpc: async (fn, params) => {
      assert.equal(fn, 'list_orphaned_space_media');
      assert.equal(params.p_space_id, 'f21a92c4-899f-40f6-b512-6b857ff43f3a');
      return {
        data: [
          'spaces/f21a92c4-899f-40f6-b512-6b857ff43f3a/art/old-orphan-123456.png',
          'spaces/f21a92c4-899f-40f6-b512-6b857ff43f3a/art/Beth-&-Ayden,-Vowkeepers-d24b8c.png',
          'spaces/other-space/art/should-be-ignored.png',
          'spaces/f21a92c4-899f-40f6-b512-6b857ff43f3a/thumbs/ccard_old.jpg',
        ],
        error: null,
      };
    },
    storage: {
      from: () => ({
        remove: async (keys) => {
          removedBatches.push(keys);
          return { data: keys, error: null };
        },
      }),
    },
  };

  const res = await mgr.cleanupOrphanedOwnedSpaces();
  assert.deepEqual(res.failedKeys, []);
  assert.deepEqual(res.deletedKeys, [
    'spaces/f21a92c4-899f-40f6-b512-6b857ff43f3a/art/old-orphan-123456.png',
    'spaces/f21a92c4-899f-40f6-b512-6b857ff43f3a/art/Beth-&-Ayden,-Vowkeepers-d24b8c.png',
    'spaces/f21a92c4-899f-40f6-b512-6b857ff43f3a/thumbs/ccard_old.jpg',
  ]);
  assert.equal(removedBatches.length, 1);
});
