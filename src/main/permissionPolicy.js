const ALWAYS_ALLOWED_PERMISSIONS = new Set([
  'fullscreen',
  'clipboard-sanitized-write',
]);

const BROWSER_PROMPTABLE_PERMISSIONS = new Set([
  'media',
  'geolocation',
  'notifications',
  'clipboard-read',
]);

function describePermission(permission, details = {}) {
  if (permission === 'media') {
    const types = Array.isArray(details.mediaTypes) ? details.mediaTypes : [];
    const hasAudio = types.includes('audio');
    const hasVideo = types.includes('video');
    if (hasAudio && hasVideo) return 'your camera and microphone';
    if (hasVideo) return 'your camera';
    if (hasAudio) return 'your microphone';
    return 'your camera or microphone';
  }
  if (permission === 'geolocation') return 'your location';
  if (permission === 'notifications') return 'desktop notifications';
  if (permission === 'clipboard-read') return 'reading your clipboard';
  return permission;
}

function normalizeOrigin(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    if (u.protocol === 'http:' || u.protocol === 'https:') return u.origin;
  } catch {}
  return '';
}

function makePermissionDecisionKey(origin, permission, details = {}) {
  const mediaPart = permission === 'media' && Array.isArray(details.mediaTypes)
    ? [...details.mediaTypes].sort().join(',')
    : '';
  return `${origin}|${permission}|${mediaPart}`;
}

function createPermissionController({ context = 'default', promptUser = null } = {}) {
  const decisions = new Map(); // key -> boolean
  const inflightPrompts = new Map(); // key -> Promise<boolean>

  function checkPermission(permission, requestingOrigin, details = {}) {
    if (ALWAYS_ALLOWED_PERMISSIONS.has(permission)) return true;
    if (context !== 'browser' || !BROWSER_PROMPTABLE_PERMISSIONS.has(permission)) {
      return false;
    }
    const origin = normalizeOrigin(requestingOrigin || details.requestingUrl);
    if (!origin) return false;
    const key = makePermissionDecisionKey(origin, permission, details);
    return decisions.get(key) === true;
  }

  async function handlePermissionRequest(permission, requestingUrl, details = {}) {
    if (ALWAYS_ALLOWED_PERMISSIONS.has(permission)) return true;
    if (context !== 'browser' || !BROWSER_PROMPTABLE_PERMISSIONS.has(permission) || typeof promptUser !== 'function') {
      return false;
    }

    const origin = normalizeOrigin(details.requestingUrl || requestingUrl);
    if (!origin) return false;

    const key = makePermissionDecisionKey(origin, permission, details);
    if (decisions.has(key)) {
      return decisions.get(key);
    }

    if (inflightPrompts.has(key)) {
      return inflightPrompts.get(key);
    }

    const promptPromise = (async () => {
      try {
        const granted = Boolean(await promptUser({
          origin,
          permission,
          label: describePermission(permission, details),
          details,
        }));
        decisions.set(key, granted);
        return granted;
      } catch {
        return false;
      } finally {
        inflightPrompts.delete(key);
      }
    })();

    inflightPrompts.set(key, promptPromise);
    return promptPromise;
  }

  function installOnSession(targetSession) {
    if (!targetSession) return;
    if (typeof targetSession.setPermissionCheckHandler === 'function') {
      targetSession.setPermissionCheckHandler((_wc, permission, requestingOrigin, details) => {
        return checkPermission(permission, requestingOrigin, details || {});
      });
    }
    if (typeof targetSession.setPermissionRequestHandler === 'function') {
      targetSession.setPermissionRequestHandler((wc, permission, callback, details) => {
        const url = details?.requestingUrl || (typeof wc?.getURL === 'function' ? wc.getURL() : '');
        handlePermissionRequest(permission, url, details || {})
          .then((allowed) => callback(Boolean(allowed)))
          .catch(() => callback(false));
      });
    }
  }

  return {
    checkPermission,
    handlePermissionRequest,
    installOnSession,
    clearDecisions: () => decisions.clear(),
  };
}

module.exports = {
  ALWAYS_ALLOWED_PERMISSIONS,
  BROWSER_PROMPTABLE_PERMISSIONS,
  describePermission,
  createPermissionController,
};
