const { test } = require('node:test');
const assert = require('node:assert/strict');
const { isEditorAccessAuthorized, assertEditorAccess } = require('../src/main/editorAuthGate');

test('blocks signed-out users with no persisted session from opening the Card Editor', () => {
  assert.equal(isEditorAccessAuthorized(null), false);
  assert.equal(isEditorAccessAuthorized({}), false);
  assert.equal(isEditorAccessAuthorized({ signedIn: false, hasPersistedSession: false }), false);

  assert.throws(
    () => assertEditorAccess({ signedIn: false, hasPersistedSession: false }),
    (err) => err.code === 'AUTH_REQUIRED'
  );
});

test('allows active signed-in sessions and returning persisted sessions', () => {
  assert.equal(isEditorAccessAuthorized({ signedIn: true, hasPersistedSession: false }), true);
  assert.equal(isEditorAccessAuthorized({ signedIn: false, hasPersistedSession: true }), true);
  assert.equal(isEditorAccessAuthorized({ signedIn: true, hasPersistedSession: true }), true);

  assert.doesNotThrow(() => assertEditorAccess({ signedIn: true, hasPersistedSession: false }));
  assert.doesNotThrow(() => assertEditorAccess({ signedIn: false, hasPersistedSession: true }));
});
