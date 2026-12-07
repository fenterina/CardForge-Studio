const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { LibraryStore, DEFAULT_LOCAL_SPACE_ID } = require('../src/main/libraryStore');
const { CloudSyncService, normalizeR2Url } = require('../src/main/cloudSync');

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
