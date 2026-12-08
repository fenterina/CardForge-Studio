function isEditorAccessAuthorized(authState) {
  return Boolean(authState && (authState.signedIn || authState.hasPersistedSession));
}

function assertEditorAccess(authState) {
  if (!isEditorAccessAuthorized(authState)) {
    const err = new Error('Sign in to your CardForge account to use the Card Editor.');
    err.code = 'AUTH_REQUIRED';
    throw err;
  }
}

module.exports = {
  isEditorAccessAuthorized,
  assertEditorAccess,
};
