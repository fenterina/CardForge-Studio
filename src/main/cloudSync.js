const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { createClient } = require('@supabase/supabase-js');
const { CLOUD_CONFIG } = require('./cloudConfig');
const { getDisplayTitle } = require('./libraryStore');
const { printFolder } = require('./printTypes');
const { buildCardData, inferStyleFromVersion } = require('./cardBuilder');
const { syncNicknameLayout } = require('./nicknameLayout');
const { alignFrameLayout } = require('./frameLayout');
const {
  parseValidatedImageDataUrl,
  readValidatedImageFile,
  resolveContainedPath,
} = require('./imageValidation');

const MIME_BY_EXT = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

function uid(prefix) {
  return `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
}

function safeStorageFileName(name, fallback = 'art') {
  const raw = String(name || '').trim();
  const base = raw ? getDisplayTitle({ title: raw }) : '';
  const slug = base
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 64);
  return slug || fallback;
}

function makeCloudArtKey(spaceId, titleHint, ext = '.png') {
  const normalizedExt = /^\.[a-z0-9]{1,8}$/i.test(String(ext || '')) ? String(ext).toLowerCase() : '.png';
  const cleanName = `${safeStorageFileName(titleHint, 'art')}-${crypto.randomBytes(3).toString('hex')}${normalizedExt}`;
  return `spaces/${spaceId}/art/${cleanName}`;
}

function normalizeR2Url(url) {
  const s = String(url || '').trim().replace(/\/+$/, '');
  if (!s) return '';
  if (!/^https:\/\//i.test(s)) throw new Error('Cloudflare R2 Worker URL must start with https://');
  let parsed;
  try {
    parsed = new URL(s);
  } catch {
    throw new Error('Cloudflare R2 Worker URL must be a valid https:// URL.');
  }
  if (parsed.protocol !== 'https:' || !parsed.hostname) {
    throw new Error('Cloudflare R2 Worker URL must start with https://');
  }
  return s;
}

function parseCloudMediaKey(objectKey) {
  const clean = String(objectKey || '').replace(/^\/+/, '');
  const match = /^spaces\/([A-Za-z0-9_-]+)\/(art|thumbs)\/([A-Za-z0-9._-]+)$/.exec(clean);
  if (!match || clean.includes('..') || clean.includes('\\') || clean.includes('\0')) {
    const err = new Error('Invalid media key');
    err.code = 'INVALID_MEDIA_KEY';
    throw err;
  }
  return {
    key: clean,
    spaceId: match[1],
    folder: match[2],
    fileName: match[3],
  };
}

function sanitizeCacheUserSegment(userId) {
  const clean = String(userId || '').replace(/[^A-Za-z0-9_-]/g, '');
  return clean || '_unscoped';
}

function dataUrlToBuffer(dataUrl, { validateMagic = true } = {}) {
  if (validateMagic) {
    try {
      return parseValidatedImageDataUrl(dataUrl);
    } catch {
      return null;
    }
  }
  const match = /^data:image\/(png|jpeg|jpg|webp|gif);base64,(.+)$/i.exec(dataUrl || '');
  if (!match) return null;
  const sub = match[1].toLowerCase();
  const ext = sub === 'jpeg' ? '.jpg' : `.${sub}`;
  const contentType = sub === 'jpg' ? 'image/jpeg' : `image/${sub}`;
  return { buffer: Buffer.from(match[2], 'base64'), ext, contentType };
}

const ART_COMPRESS_MIN_BYTES = 300 * 1024;
const ART_JPEG_QUALITY = 92;

function hasBitmapAlphaTransparency(bitmap) {
  if (!bitmap || bitmap.length < 4) return true;
  for (let i = 3; i < bitmap.length; i += 4) {
    if (bitmap[i] < 255) return true;
  }
  return false;
}

function compressArtBuffer(buffer, contentType, nativeImage, extHint = '.png') {
  const ct = String(contentType || MIME_BY_EXT[String(extHint || '').toLowerCase()] || 'image/png').toLowerCase();
  const fallbackExt = /^\.[a-z0-9]{1,8}$/i.test(String(extHint || ''))
    ? String(extHint).toLowerCase()
    : (ct === 'image/jpeg' ? '.jpg' : ct === 'image/webp' ? '.webp' : ct === 'image/gif' ? '.gif' : '.png');

  if (nativeImage && ct === 'image/png' && buffer?.length > ART_COMPRESS_MIN_BYTES) {
    try {
      const img = nativeImage.createFromBuffer(buffer);
      if (img && !img.isEmpty() && typeof img.toBitmap === 'function' && typeof img.toJPEG === 'function') {
        const bitmap = img.toBitmap();
        if (!hasBitmapAlphaTransparency(bitmap)) {
          const jpg = img.toJPEG(ART_JPEG_QUALITY);
          if (jpg && jpg.length > 0 && jpg.length < buffer.length * 0.85) {
            return { buffer: jpg, ext: '.jpg', contentType: 'image/jpeg' };
          }
        }
      }
    } catch {}
  }

  return { buffer, ext: fallbackExt, contentType: ct };
}

function compressThumbBuffer(buffer, contentType, nativeImage) {
  if (nativeImage && buffer?.length > 48 * 1024) {
    try {
      const img = nativeImage.createFromBuffer(buffer);
      if (img && !img.isEmpty()) {
        const jpg = img.toJPEG(82);
        if (jpg && jpg.length > 0 && jpg.length < buffer.length) {
          return { buffer: jpg, ext: '.jpg', contentType: 'image/jpeg' };
        }
      }
    } catch {}
  }
  const ext = contentType === 'image/jpeg' ? '.jpg' : contentType === 'image/webp' ? '.webp' : '.png';
  return { buffer, ext, contentType: contentType || 'image/png' };
}

const CARD_META_COLUMNS = [
  'id',
  'space_id',
  'batch_id',
  'print_type',
  'title',
  'library_title',
  'card_type',
  'mana',
  'pt',
  'style',
  'colors',
  'status',
  'customer',
  'notes',
  'art_key',
  'thumb_key',
  'revision',
  'updated_by',
  'created_at',
  'updated_at',
].join(', ');

const INLINE_MEDIA_OFFLOAD_MIN_BYTES = 16 * 1024;

function mapCardRow(row, prevCardData = null) {
  return {
    id: row.id,
    kind: 'cloud',
    spaceId: row.space_id,
    batchId: row.batch_id,
    printType: row.print_type || undefined,
    title: row.title || 'Untitled Card',
    libraryTitle: row.library_title || undefined,
    displayTitle: getDisplayTitle({ title: row.title, libraryTitle: row.library_title }),
    type: row.card_type || '',
    mana: row.mana || '',
    pt: row.pt || '',
    style: row.style || 'borderless',
    colors: Array.isArray(row.colors) && row.colors.length ? row.colors : ['M'],
    status: row.status || 'draft',
    customer: row.customer || '',
    notes: row.notes || '',
    artKey: row.art_key || null,
    thumbKey: row.thumb_key || null,
    hasThumb: Boolean(row.thumb_key),
    cardData: row.card_data !== undefined ? (row.card_data || null) : prevCardData,
    revision: Number(row.revision) || 1,
    updatedBy: row.updated_by || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function isAuthRejectionError(error) {
  if (!error) return false;
  const name = String(error.name || '');
  const msg = String(error.message || '');
  const code = String(error.code || '');
  const status = Number(error.status || 0);
  if (/retryable|fetch|network|timeout/i.test(name)) return false;
  if (/fetch failed|network|econn|enotfound|etimedout|timeout|socket|offline/i.test(msg)) return false;
  if (status >= 500 || status === 0 && !/invalid|expired|revoked|not_found|jwt|refresh_token/i.test(`${msg} ${code}`)) {
    return false;
  }
  if (status >= 400 && status < 500) return true;
  return /invalid refresh token|refresh_token_not_found|invalid_grant|invalid jwt|session_not_found|user_not_found/i.test(`${msg} ${code}`);
}

class CloudSyncService {
  constructor({ rootDir, store, safeStorage = null, nativeImage = null, appVersion = null, autoSyncIntervalMs = 300000, onLibraryChanged = () => {}, onAuthChanged = () => {}, onPresenceChanged = () => {}, onCardsDeleted = () => {}, onCloudSnapshotSynced = () => {} }) {
    this.rootDir = rootDir;
    this.store = store;
    this.safeStorage = safeStorage;
    this.nativeImage = nativeImage;
    this.appVersion = appVersion ? String(appVersion).trim() : null;
    this.autoSyncIntervalMs = Number(autoSyncIntervalMs) >= 0 ? Number(autoSyncIntervalMs) : 300000;
    this.onLibraryChanged = onLibraryChanged;
    this.onAuthChanged = onAuthChanged;
    this.onPresenceChanged = onPresenceChanged;
    this.onCardsDeleted = onCardsDeleted;
    this.onCloudSnapshotSynced = onCloudSnapshotSynced;

    this.sessionFile = path.join(rootDir, 'cloud-session.dat');
    this.cacheDir = path.join(rootDir, 'cloud-cache');
    this.snapshotFile = path.join(rootDir, 'cloud-snapshot.json');
    this.legacySnapshotFile = path.join(this.cacheDir, 'spaces-snapshot.json');
    fs.mkdirSync(this.cacheDir, { recursive: true });
    // Remove legacy snapshot stored inside media cache dir so invite codes can never live in cloud-cache
    try { fs.rmSync(this.legacySnapshotFile, { force: true }); } catch {}

    this.supabase = createClient(CLOUD_CONFIG.supabaseUrl, CLOUD_CONFIG.supabasePublishableKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
      realtime: {
        params: { eventsPerSecond: 10 },
      },
    });

    this.session = null;
    this.user = null;
    this.cachedUser = null;
    this.profile = null;
    this.connected = false;
    this.offline = false;
    this.hasLiveSynced = false;

    this.spaces = new Map(); // spaceId -> space obj (with role)
    this.batches = new Map(); // batchId -> batch obj
    this.cards = new Map(); // cardId -> mapped card obj
    this.channels = new Map(); // spaceId -> realtime channel
    this.userChannel = null;
    this.presenceBySpace = new Map(); // spaceId -> Map<cardId, Array<{userId, displayName}>>
    this.activeEditingCardId = null;
    this.activeEditingSpaceId = null;

    this.inflightDownloads = new Map();
    this.inflightCardData = new Map();
    this.changeDebounceTimer = null;
    this.autoSyncTimer = null;
    this.reconnectTimer = null;
    this.orphanCleanupTimer = null;
    this.orphanCleanupRan = false;
    this.initInFlight = null;
    this.syncInFlight = null;
    this.lastSyncedAt = 0;
    this.disposed = false;

    this.loadCachedSnapshot();

    this.supabase.auth.onAuthStateChange((_event, nextSession) => {
      if (nextSession) {
        this.session = nextSession;
        this.user = nextSession.user || this.user;
        this.savePersistedSession(nextSession);
      }
    });
  }

  getR2WorkerUrl() {
    try {
      const saved = this.store?.getSettings()?.r2WorkerUrl;
      if (saved) return normalizeR2Url(saved);
    } catch {}
    return normalizeR2Url(CLOUD_CONFIG.defaultR2WorkerUrl);
  }

  setR2WorkerUrl(url) {
    const clean = normalizeR2Url(url);
    this.store.saveSettings({ r2WorkerUrl: clean });
    this.onAuthChanged(this.getAuthState());
    return clean;
  }

  // ---- Session Persistence ----

  loadPersistedSession() {
    if (!fs.existsSync(this.sessionFile)) return null;
    try {
      const raw = fs.readFileSync(this.sessionFile);
      let text;
      if (raw.subarray(0, 4).toString('ascii') === 'ENC1' && this.safeStorage?.isEncryptionAvailable?.()) {
        text = this.safeStorage.decryptString(raw.subarray(4));
      } else {
        text = raw.toString('utf8');
      }
      const parsed = JSON.parse(text);
      if (parsed?.access_token && parsed?.refresh_token) return parsed;
    } catch {}
    return null;
  }

  savePersistedSession(session) {
    if (!session?.access_token || !session?.refresh_token) return;
    const payload = JSON.stringify({
      access_token: session.access_token,
      refresh_token: session.refresh_token,
    });
    try {
      if (this.safeStorage?.isEncryptionAvailable?.()) {
        const encrypted = this.safeStorage.encryptString(payload);
        fs.writeFileSync(this.sessionFile, Buffer.concat([Buffer.from('ENC1', 'ascii'), encrypted]));
      } else {
        fs.writeFileSync(this.sessionFile, payload, { encoding: 'utf8', mode: 0o600 });
      }
    } catch {}
  }

  clearPersistedSession() {
    try {
      fs.rmSync(this.sessionFile, { force: true });
    } catch {}
  }

  saveCachedSnapshot() {
    if (!this.user || !this.hasLiveSynced) return;
    try {
      const batchCardCounts = {};
      const spaceCardCounts = {};
      for (const c of this.cards.values()) {
        batchCardCounts[c.batchId] = (batchCardCounts[c.batchId] || 0) + 1;
        spaceCardCounts[c.spaceId] = (spaceCardCounts[c.spaceId] || 0) + 1;
      }
      const authUser = this.getAuthState().user;
      const payload = {
        version: 1,
        savedAt: new Date().toISOString(),
        user: authUser,
        spaces: [...this.spaces.values()].map((s) => ({
          id: s.id,
          kind: 'cloud',
          name: s.name,
          description: s.description || '',
          ownerId: s.ownerId,
          inviteCode: s.inviteCode,
          defaultInviteRole: s.defaultInviteRole || 'editor',
          role: s.role || 'viewer',
          createdAt: s.createdAt,
          updatedAt: s.updatedAt,
          cachedCardCount: spaceCardCounts[s.id] || 0,
        })),
        batches: [...this.batches.values()].map((b) => ({
          id: b.id,
          kind: 'cloud',
          spaceId: b.spaceId,
          name: b.name,
          description: b.description || '',
          createdBy: b.createdBy,
          createdAt: b.createdAt,
          updatedAt: b.updatedAt,
          cachedCardCount: batchCardCounts[b.id] || 0,
        })),
      };
      const jsonText = JSON.stringify(payload, null, 2);
      const tmp = `${this.snapshotFile}.tmp`;
      if (this.safeStorage?.isEncryptionAvailable?.()) {
        const encrypted = this.safeStorage.encryptString(jsonText);
        fs.writeFileSync(tmp, Buffer.concat([Buffer.from('ENC1', 'ascii'), encrypted]));
      } else {
        fs.writeFileSync(tmp, jsonText, { encoding: 'utf8', mode: 0o600 });
      }
      fs.renameSync(tmp, this.snapshotFile);
      try { fs.rmSync(this.legacySnapshotFile, { force: true }); } catch {}
    } catch {}
  }

  loadCachedSnapshot() {
    if (!fs.existsSync(this.sessionFile) || !fs.existsSync(this.snapshotFile)) return false;
    try {
      const rawBuf = fs.readFileSync(this.snapshotFile);
      let text;
      if (rawBuf.subarray(0, 4).toString('ascii') === 'ENC1' && this.safeStorage?.isEncryptionAvailable?.()) {
        text = this.safeStorage.decryptString(rawBuf.subarray(4));
      } else {
        text = rawBuf.toString('utf8');
      }
      const raw = JSON.parse(text);
      if (!raw || !Array.isArray(raw.spaces) || !Array.isArray(raw.batches)) return false;
      this.cachedUser = raw.user || null;
      this.spaces.clear();
      for (const s of raw.spaces) {
        if (!s?.id) continue;
        this.spaces.set(s.id, {
          ...s,
          kind: 'cloud',
          cachedCardCount: Number(s.cachedCardCount) || 0,
        });
      }
      this.batches.clear();
      for (const b of raw.batches) {
        if (!b?.id || !this.spaces.has(b.spaceId)) continue;
        this.batches.set(b.id, {
          ...b,
          kind: 'cloud',
          cachedCardCount: Number(b.cachedCardCount) || 0,
        });
      }
      return this.spaces.size > 0;
    } catch {
      return false;
    }
  }

  clearCachedSnapshot() {
    this.cachedUser = null;
    try {
      fs.rmSync(this.snapshotFile, { force: true });
    } catch {}
    try {
      fs.rmSync(this.legacySnapshotFile, { force: true });
    } catch {}
  }

  clearUserMediaCache(userId = null) {
    try {
      if (userId) {
        const userDir = this.userCacheDir(userId);
        fs.rmSync(userDir, { recursive: true, force: true });
      }
      // Also wipe any legacy unscoped cache directories from older app versions
      fs.rmSync(path.join(this.cacheDir, 'spaces'), { recursive: true, force: true });
      fs.rmSync(this.legacySnapshotFile, { force: true });
    } catch {}
  }

  async init() {
    if (this.disposed) return this.getAuthState();
    if (this.initInFlight) return this.initInFlight;

    this.initInFlight = (async () => {
      const persisted = this.loadPersistedSession();
      if (!persisted) return this.getAuthState();
      if (this.spaces.size === 0) this.loadCachedSnapshot();
      try {
        const { data, error } = await this.supabase.auth.setSession(persisted);
        if (error || !data?.session) {
          if (isAuthRejectionError(error)) {
            const prevUserId = this.user?.id || this.cachedUser?.id || null;
            this.clearPersistedSession();
            this.clearCachedSnapshot();
            this.clearUserMediaCache(prevUserId);
            this.spaces.clear();
            this.batches.clear();
            this.cards.clear();
            this.inflightDownloads.clear();
            this.offline = false;
            this.stopAutoSync();
            try { this.onCloudSnapshotSynced([]); } catch {}
            this.onAuthChanged(this.getAuthState());
            this.emitLibraryChanged();
          } else {
            this.offline = true;
            this.connected = false;
            this.startAutoSync();
            this.scheduleReconnect(5000);
            this.onAuthChanged(this.getAuthState());
            this.emitLibraryChanged();
          }
          return this.getAuthState();
        }
        this.session = data.session;
        this.user = data.session.user;
        this.cachedUser = null;
        this.savePersistedSession(data.session);
        await this.ensureProfile();
        await this.refreshAll();
        this.syncSubscriptions();
        this.startAutoSync();
        this.scheduleOrphanCleanup();
        this.onAuthChanged(this.getAuthState());
        this.emitLibraryChanged();
      } catch {
        // Offline startup: keep persisted session and cached Shared Spaces visible so the user
        // never thinks their batches disappeared, and retry automatically when online.
        this.offline = true;
        this.connected = false;
        this.startAutoSync();
        this.scheduleReconnect(5000);
        this.onAuthChanged(this.getAuthState());
        this.emitLibraryChanged();
      }
      return this.getAuthState();
    })();

    try {
      return await this.initInFlight;
    } finally {
      this.initInFlight = null;
    }
  }

  getAuthState() {
    const hasSession = Boolean(this.user && this.session);
    const hasPersisted = !hasSession && fs.existsSync(this.sessionFile);
    return {
      signedIn: hasSession,
      connected: hasSession && this.connected && !this.offline,
      offline: Boolean(this.offline),
      hasPersistedSession: hasPersisted,
      cachedUser: !hasSession && hasPersisted ? this.cachedUser : null,
      user: this.user
        ? {
            id: this.user.id,
            email: this.user.email || '',
            displayName: this.profile?.display_name || this.user.user_metadata?.display_name || (this.user.email || '').split('@')[0] || 'Member',
          }
        : null,
      spaceCount: this.spaces.size,
      r2WorkerUrl: this.getR2WorkerUrl(),
      mediaProvider: this.getR2WorkerUrl() ? 'Cloudflare R2' : 'Supabase Storage',
    };
  }

  async ensureProfile(displayName = null) {
    if (!this.user) return null;
    try {
      const { data, error } = await this.supabase.rpc('ensure_my_profile', {
        p_display_name: displayName || null,
        p_app_version: this.appVersion || null,
      });
      if (!error && data) {
        this.profile = data;
      }
    } catch {}
    return this.profile;
  }

  async signUp({ email, password, displayName }) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanName = String(displayName || '').trim();
    if (!cleanEmail || !password) {
      return { ok: false, code: 'VALIDATION', error: 'Email and password are required.' };
    }
    if (String(password).length < 6) {
      return { ok: false, code: 'VALIDATION', error: 'Password must be at least 6 characters.' };
    }

    const resolvedName = cleanName || cleanEmail.split('@')[0];
    const { data, error } = await this.supabase.auth.signUp({
      email: cleanEmail,
      password: String(password),
      options: { data: { display_name: resolvedName } },
    });
    if (error) {
      const msg = String(error.message || '');
      const code = String(error.code || '');
      if (/already registered|already exists|email_exists|user_already_exists/i.test(`${msg} ${code}`)) {
        return {
          ok: false,
          code: 'EMAIL_IN_USE',
          email: cleanEmail,
          error: 'An account with this email already exists. Please sign in instead.',
        };
      }
      return { ok: false, code: code || 'SIGNUP_FAILED', error: msg || 'Could not create account.' };
    }

    // Supabase returns an empty identities array instead of an error when email confirmation
    // is enabled and an account with this email already exists.
    if (data?.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
      return {
        ok: false,
        code: 'EMAIL_IN_USE',
        email: cleanEmail,
        error: 'An account with this email already exists. Please sign in instead.',
      };
    }

    if (!data.session) {
      return {
        ok: true,
        needsConfirmation: true,
        email: cleanEmail,
        displayName: resolvedName,
        auth: this.getAuthState(),
      };
    }

    this.session = data.session;
    this.user = data.session.user;
    this.savePersistedSession(data.session);
    await this.ensureProfile(resolvedName);
    await this.refreshAll();
    this.syncSubscriptions();
    this.startAutoSync();
    this.onAuthChanged(this.getAuthState());
    this.emitLibraryChanged();
    return {
      ok: true,
      needsConfirmation: false,
      accountCreated: true,
      email: cleanEmail,
      displayName: resolvedName,
      auth: this.getAuthState(),
    };
  }

  async verifySignupCode({ email, token, displayName }) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanToken = String(token || '').replace(/[\s-]+/g, '').trim();
    const cleanName = String(displayName || '').trim();
    if (!cleanEmail) {
      return { ok: false, code: 'VALIDATION', error: 'Email address is missing.' };
    }
    if (!cleanToken || cleanToken.length < 6) {
      return { ok: false, code: 'VALIDATION', error: 'Enter the 6-digit verification code from your email.' };
    }

    const { data, error } = await this.supabase.auth.verifyOtp({
      email: cleanEmail,
      token: cleanToken,
      type: 'signup',
    });
    if (error) {
      const msg = String(error.message || '');
      const friendly = /expired|invalid|token/i.test(msg)
        ? 'Invalid or expired verification code. Check your email or request a new code.'
        : (msg || 'Verification failed.');
      return { ok: false, code: 'OTP_INVALID', error: friendly };
    }

    if (data?.session) {
      this.session = data.session;
      this.user = data.session.user;
      this.savePersistedSession(data.session);
      await this.ensureProfile(cleanName || this.user?.user_metadata?.display_name || null);
      await this.refreshAll();
      this.syncSubscriptions();
      this.startAutoSync();
      this.onAuthChanged(this.getAuthState());
      this.emitLibraryChanged();
      return {
        ok: true,
        accountCreated: true,
        email: cleanEmail,
        displayName: this.getAuthState().user?.displayName || cleanName || cleanEmail.split('@')[0],
        auth: this.getAuthState(),
      };
    }

    return {
      ok: true,
      accountCreated: true,
      needsSignIn: true,
      email: cleanEmail,
      displayName: cleanName || cleanEmail.split('@')[0],
      auth: this.getAuthState(),
    };
  }

  async resendSignupCode({ email }) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail) {
      return { ok: false, error: 'Email address is missing.' };
    }
    const { error } = await this.supabase.auth.resend({
      type: 'signup',
      email: cleanEmail,
    });
    if (error) {
      return { ok: false, error: error.message || 'Could not resend verification code.' };
    }
    return { ok: true };
  }

  async signIn({ email, password }) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail || !password) {
      return { ok: false, code: 'VALIDATION', error: 'Email and password are required.' };
    }

    const { data, error } = await this.supabase.auth.signInWithPassword({
      email: cleanEmail,
      password: String(password),
    });
    if (error) {
      const msg = String(error.message || '');
      if (/email not confirmed/i.test(msg)) {
        return {
          ok: false,
          code: 'EMAIL_NOT_CONFIRMED',
          email: cleanEmail,
          error: 'This email is not verified yet. Enter the verification code sent to your inbox.',
        };
      }
      if (/invalid login credentials/i.test(msg)) {
        return {
          ok: false,
          code: 'INVALID_CREDENTIALS',
          error: 'Incorrect email or password.',
        };
      }
      return { ok: false, code: error.code || 'SIGNIN_FAILED', error: msg || 'Sign in failed.' };
    }

    this.session = data.session;
    this.user = data.session.user;
    this.savePersistedSession(data.session);
    await this.ensureProfile();
    await this.refreshAll();
    this.syncSubscriptions();
    this.startAutoSync();
    this.onAuthChanged(this.getAuthState());
    this.emitLibraryChanged();
    return { ok: true, auth: this.getAuthState() };
  }

  async signOut() {
    const prevUserId = this.user?.id || this.cachedUser?.id || null;
    this.stopAutoSync();
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    clearTimeout(this.orphanCleanupTimer);
    this.orphanCleanupTimer = null;
    this.orphanCleanupRan = false;
    await this.teardownSubscriptions();
    try {
      await this.supabase.auth.signOut();
    } catch {}
    this.session = null;
    this.user = null;
    this.cachedUser = null;
    this.profile = null;
    this.connected = false;
    this.offline = false;
    this.hasLiveSynced = false;
    this.spaces.clear();
    this.batches.clear();
    this.cards.clear();
    this.presenceBySpace.clear();
    this.inflightDownloads.clear();
    this.inflightCardData.clear();
    this.clearPersistedSession();
    this.clearCachedSnapshot();
    this.clearUserMediaCache(prevUserId);
    try { this.onCloudSnapshotSynced([]); } catch {}
    this.onAuthChanged(this.getAuthState());
    this.emitLibraryChanged();
    return { auth: this.getAuthState() };
  }

  async updateDisplayName(name) {
    if (!this.user) throw new Error('Sign in required.');
    const clean = String(name || '').trim();
    if (!clean) throw new Error('Display name cannot be empty.');
    await this.ensureProfile(clean);
    try {
      await this.supabase.auth.updateUser({ data: { display_name: clean } });
    } catch {}
    this.onAuthChanged(this.getAuthState());
    this.retrackPresence();
    return this.getAuthState();
  }

  // ---- Change Notifications ----

  emitLibraryChanged() {
    clearTimeout(this.changeDebounceTimer);
    this.changeDebounceTimer = setTimeout(() => {
      if (this.user && this.hasLiveSynced) {
        this.saveCachedSnapshot();
      }
      this.onLibraryChanged();
    }, 80);
  }

  // ---- Snapshot Sync & Auto-Sync ----

  computeSnapshotSignature() {
    const spacesSig = [...this.spaces.values()]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((s) => `${s.id}|${s.name}|${s.role}|${s.inviteCode || ''}|${s.updatedAt || ''}`)
      .join(';');
    const batchesSig = [...this.batches.values()]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((b) => `${b.id}|${b.spaceId}|${b.name}|${b.updatedAt || ''}|${Array.isArray(b.cardOrder) ? b.cardOrder.join(',') : ''}`)
      .join(';');
    const cardsSig = [...this.cards.values()]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((c) => `${c.id}|${c.batchId}|${c.revision}|${c.title}|${c.status}|${c.printType || ''}|${c.thumbKey || ''}|${c.artKey || ''}|${c.updatedAt || ''}`)
      .join(';');
    return `${spacesSig}#${batchesSig}#${cardsSig}`;
  }

  startAutoSync() {
    if (this.disposed || this.autoSyncIntervalMs <= 0 || this.autoSyncTimer) return;
    this.autoSyncTimer = setInterval(() => {
      this.syncSilently({ minIntervalMs: Math.floor(this.autoSyncIntervalMs * 0.75) }).catch(() => {});
    }, this.autoSyncIntervalMs);
    if (typeof this.autoSyncTimer.unref === 'function') this.autoSyncTimer.unref();
  }

  stopAutoSync() {
    if (this.autoSyncTimer) {
      clearInterval(this.autoSyncTimer);
      this.autoSyncTimer = null;
    }
  }

  scheduleReconnect(delayMs = 5000) {
    if (this.disposed || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.syncSilently({ force: true, resubscribe: true }).catch(() => {});
    }, delayMs);
    if (typeof this.reconnectTimer.unref === 'function') this.reconnectTimer.unref();
  }

  async syncSilently({ minIntervalMs = 0, force = false, resubscribe = false } = {}) {
    if (this.disposed) return false;
    if (this.syncInFlight) return this.syncInFlight;
    if (!force && minIntervalMs > 0 && this.lastSyncedAt > 0 && (Date.now() - this.lastSyncedAt) < minIntervalMs) {
      return false;
    }

    this.syncInFlight = (async () => {
      if (!this.user) {
        if (!fs.existsSync(this.sessionFile)) return false;
        await this.init();
        return Boolean(this.user);
      }

      const wasConnected = this.connected;
      const wasOffline = this.offline;
      const prevSpaceCount = this.spaces.size;
      try {
        const { changed } = await this.refreshAll();
        if (resubscribe) {
          await this.teardownSubscriptions();
        }
        this.syncSubscriptions();
        if (changed || !wasConnected || wasOffline || prevSpaceCount !== this.spaces.size) {
          this.onAuthChanged(this.getAuthState());
          this.emitLibraryChanged();
        }
        return changed;
      } catch {
        const flippedOffline = !this.offline || this.connected;
        this.offline = true;
        this.connected = false;
        if (flippedOffline) {
          this.onAuthChanged(this.getAuthState());
          this.emitLibraryChanged();
        }
        this.scheduleReconnect(10000);
        return false;
      }
    })();

    try {
      return await this.syncInFlight;
    } finally {
      this.syncInFlight = null;
    }
  }

  setNetworkOnline(isOnline) {
    if (this.disposed) return this.getAuthState();
    if (!isOnline) {
      const changed = !this.offline || this.connected;
      this.offline = true;
      this.connected = false;
      if (changed) {
        this.onAuthChanged(this.getAuthState());
        this.emitLibraryChanged();
      }
      return this.getAuthState();
    }
    this.syncSilently({ force: true, resubscribe: true }).catch(() => {});
    return this.getAuthState();
  }

  dispose() {
    this.disposed = true;
    this.stopAutoSync();
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = null;
    clearTimeout(this.orphanCleanupTimer);
    this.orphanCleanupTimer = null;
    clearTimeout(this.changeDebounceTimer);
    this.changeDebounceTimer = null;
    this.teardownSubscriptions().catch(() => {});
  }

  scheduleOrphanCleanup(delayMs = 10000) {
    if (this.disposed || this.orphanCleanupRan || this.orphanCleanupTimer || this.getR2WorkerUrl()) return;
    if (!this.user || !this.supabase || typeof this.supabase.rpc !== 'function') return;
    this.orphanCleanupTimer = setTimeout(() => {
      this.orphanCleanupTimer = null;
      if (this.disposed || this.orphanCleanupRan || !this.user) return;
      this.orphanCleanupRan = true;
      this.cleanupOrphanedOwnedSpaces().catch(() => {});
    }, delayMs);
    if (typeof this.orphanCleanupTimer.unref === 'function') this.orphanCleanupTimer.unref();
  }

  async cleanupOrphanedOwnedSpaces() {
    if (this.disposed || !this.user || this.getR2WorkerUrl()) return { deletedKeys: [], failedKeys: [] };
    const deletedKeys = [];
    const failedKeys = [];
    for (const space of this.spaces.values()) {
      if (space.role !== 'owner' && space.ownerId !== this.user.id) continue;
      const res = await this.cleanupOrphanedSpaceStorage(space.id);
      deletedKeys.push(...res.deletedKeys);
      failedKeys.push(...res.failedKeys);
    }
    return { deletedKeys, failedKeys };
  }

  async cleanupOrphanedSpaceStorage(spaceId) {
    if (!this.user || this.getR2WorkerUrl() || !this.canEditSpace(spaceId)) {
      return { deletedKeys: [], failedKeys: [] };
    }
    if (!this.supabase || typeof this.supabase.rpc !== 'function') {
      return { deletedKeys: [], failedKeys: [] };
    }
    try {
      const { data, error } = await this.supabase.rpc('list_orphaned_space_media', { p_space_id: spaceId });
      if (error || !Array.isArray(data) || !data.length) {
        return { deletedKeys: [], failedKeys: [] };
      }
      const expectedPrefix = `spaces/${spaceId}/`;
      const validKeys = data.filter((k) => (
        typeof k === 'string'
        && (k.startsWith(`${expectedPrefix}art/`) || k.startsWith(`${expectedPrefix}thumbs/`))
        && !k.includes('..')
        && !k.includes('\\')
        && !k.includes('\0')
      ));
      if (!validKeys.length) return { deletedKeys: [], failedKeys: [] };
      return this.deleteRemoteMediaBatch(validKeys);
    } catch {
      return { deletedKeys: [], failedKeys: [] };
    }
  }

  async fetchAllRows(buildQuery, pageSize = 1000) {
    const rows = [];
    let from = 0;
    while (true) {
      const query = buildQuery();
      if (!query || typeof query.range !== 'function') {
        const res = await query;
        if (res?.error) throw new Error(res.error.message);
        return Array.isArray(res?.data) ? res.data : [];
      }
      const to = from + pageSize - 1;
      const { data, error } = await query.range(from, to);
      if (error) throw new Error(error.message);
      const page = Array.isArray(data) ? data : [];
      rows.push(...page);
      if (page.length < pageSize) break;
      from += pageSize;
    }
    return rows;
  }

  async refreshAll() {
    if (!this.user) return { changed: false };
    const beforeSig = this.computeSnapshotSignature();
    const withOrder = (q, col, opts) => (q && typeof q.order === 'function' ? q.order(col, opts) : q);
    const [membersData, spacesData, batchesData, cardsData] = await Promise.all([
      this.fetchAllRows(() => {
        const q = this.supabase.from('space_members').select('space_id, role').eq('user_id', this.user.id);
        return withOrder(q, 'space_id', { ascending: true });
      }),
      this.fetchAllRows(() => {
        const q = this.supabase.from('spaces').select('*').order('created_at', { ascending: true });
        return withOrder(q, 'id', { ascending: true });
      }),
      this.fetchAllRows(() => {
        const q = this.supabase.from('batches').select('*').order('updated_at', { ascending: false });
        return withOrder(q, 'id', { ascending: true });
      }),
      this.fetchAllRows(() => {
        const q = this.supabase.from('cards').select(CARD_META_COLUMNS).order('updated_at', { ascending: false });
        return withOrder(q, 'id', { ascending: true });
      }),
    ]);

    const roleBySpace = new Map((membersData || []).map((m) => [m.space_id, m.role]));

    this.spaces.clear();
    for (const s of spacesData || []) {
      this.spaces.set(s.id, {
        id: s.id,
        kind: 'cloud',
        name: s.name,
        description: s.description || '',
        ownerId: s.owner_id,
        inviteCode: s.invite_code,
        defaultInviteRole: s.default_invite_role || 'editor',
        role: roleBySpace.get(s.id) || (s.owner_id === this.user.id ? 'owner' : 'viewer'),
        createdAt: s.created_at,
        updatedAt: s.updated_at,
      });
    }

    this.batches.clear();
    for (const b of batchesData || []) {
      if (!this.spaces.has(b.space_id)) continue;
      this.batches.set(b.id, {
        id: b.id,
        kind: 'cloud',
        spaceId: b.space_id,
        name: b.name,
        description: b.description || '',
        cardOrder: Array.isArray(b.card_order) ? b.card_order : null,
        createdBy: b.created_by,
        createdAt: b.created_at,
        updatedAt: b.updated_at,
      });
    }

    const prevCardMap = new Map(this.cards);
    const prevCards = [...prevCardMap.values()];
    this.cards.clear();
    for (const row of cardsData || []) {
      if (!this.batches.has(row.batch_id)) continue;
      const prev = prevCardMap.get(row.id);
      const nextRev = Number(row.revision) || 1;
      const keepCardData = prev && prev.cardData && prev.revision === nextRev && prev.updatedAt === row.updated_at
        ? prev.cardData
        : null;
      this.cards.set(row.id, mapCardRow(row, keepCardData));
    }

    const removedOrReplaced = [];
    const removedCardIds = [];
    for (const prev of prevCards) {
      const next = this.cards.get(prev.id);
      if (!next) {
        removedOrReplaced.push(prev);
        removedCardIds.push(prev.id);
      } else if ((prev.artKey && prev.artKey !== next.artKey) || (prev.thumbKey && prev.thumbKey !== next.thumbKey)) {
        removedOrReplaced.push({
          artKey: prev.artKey !== next.artKey ? prev.artKey : null,
          thumbKey: prev.thumbKey !== next.thumbKey ? prev.thumbKey : null,
        });
      }
    }
    if (removedOrReplaced.length) this.cleanupCachedMedia(removedOrReplaced);
    if (removedCardIds.length) {
      try { this.onCardsDeleted(removedCardIds); } catch {}
    }
    try { this.onCloudSnapshotSynced([...this.cards.keys()]); } catch {}

    this.offline = false;
    this.hasLiveSynced = true;
    this.lastSyncedAt = Date.now();
    this.saveCachedSnapshot();
    const afterSig = this.computeSnapshotSignature();
    return { changed: beforeSig !== afterSig };
  }

  // ---- Realtime Subscriptions & Live Editing Presence ----

  async teardownSubscriptions() {
    for (const ch of this.channels.values()) {
      try { await this.supabase.removeChannel(ch); } catch {}
    }
    this.channels.clear();
    if (this.userChannel) {
      try { await this.supabase.removeChannel(this.userChannel); } catch {}
      this.userChannel = null;
    }
    this.connected = false;
  }

  syncSubscriptions() {
    if (!this.user) return;

    // Subscribe to membership changes for the current user (e.g. role updated or removed from space)
    if (!this.userChannel) {
      this.userChannel = this.supabase
        .channel(`cf-user:${this.user.id}`)
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'space_members', filter: `user_id=eq.${this.user.id}` },
          async () => {
            try {
              await this.refreshAll();
              this.syncSubscriptions();
              this.onAuthChanged(this.getAuthState());
              this.emitLibraryChanged();
            } catch {}
          }
        )
        .subscribe();
    }

    // Remove channels for spaces we are no longer in
    for (const [spaceId, ch] of this.channels.entries()) {
      if (!this.spaces.has(spaceId)) {
        this.supabase.removeChannel(ch).catch(() => {});
        this.channels.delete(spaceId);
        this.presenceBySpace.delete(spaceId);
      }
    }

    // Subscribe to each active Shared Space
    for (const spaceId of this.spaces.keys()) {
      if (this.channels.has(spaceId)) continue;
      const channel = this.supabase.channel(`cf-space:${spaceId}`, {
        config: { presence: { key: this.user.id } },
      });

      channel
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'spaces', filter: `id=eq.${spaceId}` },
          (payload) => this.handleSpaceEvent(spaceId, payload)
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'batches', filter: `space_id=eq.${spaceId}` },
          (payload) => this.handleBatchEvent(payload)
        )
        .on(
          'postgres_changes',
          { event: '*', schema: 'public', table: 'cards', filter: `space_id=eq.${spaceId}` },
          (payload) => this.handleCardEvent(payload)
        )
        .on('presence', { event: 'sync' }, () => {
          this.handlePresenceSync(spaceId, channel);
        })
        .subscribe(async (status) => {
          const isSub = status === 'SUBSCRIBED';
          if (isSub) {
            const wasDisconnected = !this.connected;
            this.connected = true;
            this.onAuthChanged(this.getAuthState());
            try {
              await channel.track(this.buildPresencePayload(spaceId));
            } catch {}
            if (wasDisconnected && this.lastSyncedAt > 0 && (Date.now() - this.lastSyncedAt) > 5000) {
              this.syncSilently({ minIntervalMs: 5000 }).catch(() => {});
            }
          } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
            if (!this.disposed && this.user && this.spaces.has(spaceId)) {
              if (this.connected) {
                this.connected = false;
                this.onAuthChanged(this.getAuthState());
              }
              this.scheduleReconnect(5000);
            }
          }
        });

      this.channels.set(spaceId, channel);
    }

    if (this.spaces.size === 0) {
      this.connected = true;
      this.onAuthChanged(this.getAuthState());
    }
  }

  buildPresencePayload(spaceId) {
    const auth = this.getAuthState();
    return {
      userId: this.user?.id || '',
      displayName: auth.user?.displayName || 'Member',
      editingCardId: this.activeEditingSpaceId === spaceId ? this.activeEditingCardId : null,
      at: Date.now(),
    };
  }

  handlePresenceSync(spaceId, channel) {
    const raw = channel.presenceState() || {};
    const byCard = new Map();
    for (const entries of Object.values(raw)) {
      for (const entry of entries || []) {
        if (!entry?.editingCardId || entry.userId === this.user?.id) continue;
        if (!byCard.has(entry.editingCardId)) byCard.set(entry.editingCardId, []);
        const list = byCard.get(entry.editingCardId);
        if (!list.some((x) => x.userId === entry.userId)) {
          list.push({ userId: entry.userId, displayName: entry.displayName || 'Teammate' });
        }
      }
    }
    this.presenceBySpace.set(spaceId, byCard);
    this.onPresenceChanged(this.getPresenceSnapshot());
  }

  getPresenceSnapshot() {
    const result = {};
    for (const byCard of this.presenceBySpace.values()) {
      for (const [cardId, users] of byCard.entries()) {
        result[cardId] = users;
      }
    }
    return result;
  }

  setEditingCard(cardId) {
    const card = cardId ? this.cards.get(cardId) : null;
    const nextCardId = card ? card.id : null;
    const nextSpaceId = card ? card.spaceId : null;
    if (nextCardId === this.activeEditingCardId && nextSpaceId === this.activeEditingSpaceId) return;
    const prevSpaceId = this.activeEditingSpaceId;
    this.activeEditingCardId = nextCardId;
    this.activeEditingSpaceId = nextSpaceId;

    const touched = new Set([prevSpaceId, nextSpaceId].filter(Boolean));
    for (const sid of touched) {
      const ch = this.channels.get(sid);
      if (ch) ch.track(this.buildPresencePayload(sid)).catch(() => {});
    }
  }

  retrackPresence() {
    for (const [sid, ch] of this.channels.entries()) {
      ch.track(this.buildPresencePayload(sid)).catch(() => {});
    }
  }

  handleSpaceEvent(spaceId, payload) {
    if (payload.eventType === 'DELETE') {
      this.spaces.delete(spaceId);
      for (const [bid, b] of this.batches.entries()) {
        if (b.spaceId === spaceId) this.batches.delete(bid);
      }
      const removedCards = [];
      for (const [cid, c] of this.cards.entries()) {
        if (c.spaceId === spaceId) {
          removedCards.push(c);
          this.cards.delete(cid);
        }
      }
      if (removedCards.length) {
        this.cleanupCachedMedia(removedCards);
        try { this.onCardsDeleted(removedCards.map((c) => c.id)); } catch {}
      }
      this.syncSubscriptions();
    } else if (payload.new) {
      const existing = this.spaces.get(spaceId);
      this.spaces.set(spaceId, {
        ...(existing || {}),
        id: payload.new.id,
        kind: 'cloud',
        name: payload.new.name,
        description: payload.new.description || '',
        ownerId: payload.new.owner_id,
        inviteCode: payload.new.invite_code,
        defaultInviteRole: payload.new.default_invite_role || 'editor',
        role: existing?.role || (payload.new.owner_id === this.user?.id ? 'owner' : 'viewer'),
        createdAt: payload.new.created_at,
        updatedAt: payload.new.updated_at,
      });
    }
    this.emitLibraryChanged();
  }

  handleBatchEvent(payload) {
    if (payload.eventType === 'DELETE') {
      const id = payload.old?.id;
      if (id) {
        this.batches.delete(id);
        const removedCards = [];
        for (const [cid, c] of this.cards.entries()) {
          if (c.batchId === id) {
            removedCards.push(c);
            this.cards.delete(cid);
          }
        }
        if (removedCards.length) {
          this.cleanupCachedMedia(removedCards);
          try { this.onCardsDeleted(removedCards.map((c) => c.id)); } catch {}
        }
      }
    } else if (payload.new) {
      const b = payload.new;
      if (this.spaces.has(b.space_id)) {
        this.batches.set(b.id, {
          id: b.id,
          kind: 'cloud',
          spaceId: b.space_id,
          name: b.name,
          description: b.description || '',
          cardOrder: Array.isArray(b.card_order) ? b.card_order : null,
          createdBy: b.created_by,
          createdAt: b.created_at,
          updatedAt: b.updated_at,
        });
      }
    }
    this.emitLibraryChanged();
  }

  handleCardEvent(payload) {
    if (payload.eventType === 'DELETE') {
      const id = payload.old?.id;
      if (id) {
        const existing = this.cards.get(id);
        this.cards.delete(id);
        if (existing) this.cleanupCachedMedia([existing]);
        try { this.onCardsDeleted([id]); } catch {}
      }
    } else if (payload.new) {
      const prev = this.cards.get(payload.new.id);
      const nextRev = Number(payload.new.revision) || 1;
      const keepCardData = prev && prev.cardData && prev.revision === nextRev && prev.updatedAt === payload.new.updated_at
        ? prev.cardData
        : null;
      const mapped = mapCardRow(payload.new, keepCardData);
      this.cards.set(mapped.id, mapped);
      if (prev && ((prev.artKey && prev.artKey !== mapped.artKey) || (prev.thumbKey && prev.thumbKey !== mapped.thumbKey))) {
        this.cleanupCachedMedia([{
          artKey: prev.artKey !== mapped.artKey ? prev.artKey : null,
          thumbKey: prev.thumbKey !== mapped.thumbKey ? prev.thumbKey : null,
        }]);
      }
    }
    this.emitLibraryChanged();
  }

  // ---- Local Cloud Media Cache + Pluggable R2 / Supabase Storage ----

  userCacheDir(userId = this.user?.id) {
    return resolveContainedPath(this.cacheDir, 'users', sanitizeCacheUserSegment(userId));
  }

  cacheFilePath(objectKey, userId = this.user?.id) {
    const parsed = parseCloudMediaKey(objectKey);
    return resolveContainedPath(this.userCacheDir(userId), 'spaces', parsed.spaceId, parsed.folder, parsed.fileName);
  }

  writeCacheFile(objectKey, buffer, userId = this.user?.id) {
    const abs = this.cacheFilePath(objectKey, userId);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    const tmp = `${abs}.${crypto.randomBytes(3).toString('hex')}.tmp`;
    fs.writeFileSync(tmp, buffer);
    fs.renameSync(tmp, abs);
    return abs;
  }

  async getAccessToken() {
    const { data } = await this.supabase.auth.getSession();
    const token = data?.session?.access_token || this.session?.access_token;
    if (!token) throw new Error('Sign in required for cloud media.');
    return token;
  }

  async uploadMedia(objectKey, buffer, contentType) {
    const r2Url = this.getR2WorkerUrl();
    if (r2Url) {
      const token = await this.getAccessToken();
      const encoded = objectKey.split('/').map(encodeURIComponent).join('/');
      const res = await fetch(`${r2Url}/media/${encoded}`, {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': contentType,
        },
        body: buffer,
      });
      if (!res.ok) {
        const errText = await res.text().catch(() => res.statusText);
        throw new Error(`Cloudflare R2 upload failed (${res.status}): ${errText}`);
      }
    } else {
      const { error } = await this.supabase.storage
        .from(CLOUD_CONFIG.storageBucket)
        .upload(objectKey, buffer, { contentType, upsert: true });
      if (error) throw new Error(`Cloud storage upload failed: ${error.message}`);
    }
    this.writeCacheFile(objectKey, buffer);
    return objectKey;
  }

  async uploadArt(spaceId, titleHint, buffer, contentType, extHint = '.png') {
    const prepared = compressArtBuffer(buffer, contentType, this.nativeImage, extHint);
    const artKey = makeCloudArtKey(spaceId, titleHint, prepared.ext);
    await this.uploadMedia(artKey, prepared.buffer, prepared.contentType);
    return artKey;
  }

  async offloadEmbeddedCardMedia(spaceId, titleHint, cardData, uploadedKeys = null) {
    if (!cardData || typeof cardData !== 'object' || !Array.isArray(cardData.frames)) return cardData;
    for (let i = 0; i < cardData.frames.length; i += 1) {
      const frame = cardData.frames[i];
      if (!frame || typeof frame.src !== 'string') continue;
      if (frame.src.startsWith('data:image/') && frame.src.length >= INLINE_MEDIA_OFFLOAD_MIN_BYTES) {
        const decoded = dataUrlToBuffer(frame.src);
        if (decoded) {
          const frameKey = makeCloudArtKey(spaceId, `${titleHint || 'card'}-frame-${i + 1}`, decoded.ext);
          await this.uploadMedia(frameKey, decoded.buffer, decoded.contentType);
          if (Array.isArray(uploadedKeys)) uploadedKeys.push(frameKey);
          frame.src = `cloud-art://${frameKey}`;
        }
      } else if (frame.src.includes('/cloud-media/')) {
        const keyPart = decodeURIComponent(frame.src.split('/cloud-media/')[1].split('?')[0]);
        const parsedKey = parseCloudMediaKey(keyPart);
        frame.src = `cloud-art://${parsedKey.key}`;
      }
    }
    return cardData;
  }

  async ensureCardData(cardId) {
    const card = this.cards.get(cardId);
    if (!card) return null;
    if (card.cardData && typeof card.cardData === 'object') return card.cardData;
    if (!this.supabase || typeof this.supabase.from !== 'function') return card.cardData || null;

    const inflightKey = `${cardId}:${card.revision || 1}`;
    if (this.inflightCardData.has(inflightKey)) {
      return this.inflightCardData.get(inflightKey);
    }

    const promise = (async () => {
      const q = this.supabase.from('cards').select('id, card_data, revision').eq('id', cardId);
      const res = typeof q?.maybeSingle === 'function'
        ? await q.maybeSingle()
        : (typeof q?.single === 'function' ? await q.single() : await q);
      if (res?.error) throw new Error(res.error.message);
      const row = Array.isArray(res?.data) ? res.data[0] : res?.data;
      const loaded = row?.card_data || null;
      const latest = this.cards.get(cardId);
      if (latest && loaded && (!row?.revision || Number(row.revision) === latest.revision)) {
        latest.cardData = loaded;
      }
      return loaded;
    })();

    this.inflightCardData.set(inflightKey, promise);
    try {
      return await promise;
    } finally {
      this.inflightCardData.delete(inflightKey);
    }
  }

  async ensureCardDataBatch(cardIds = []) {
    const missing = [...new Set(cardIds)].filter((id) => {
      const c = this.cards.get(id);
      return c && !c.cardData;
    });
    if (!missing.length || !this.supabase || typeof this.supabase.from !== 'function') return;

    const chunkSize = 50;
    for (let i = 0; i < missing.length; i += chunkSize) {
      const chunk = missing.slice(i, i + chunkSize);
      const q = this.supabase.from('cards').select('id, card_data, revision');
      if (!q || typeof q.in !== 'function') continue;
      const { data, error } = await q.in('id', chunk);
      if (error) throw new Error(error.message);
      for (const row of data || []) {
        const card = this.cards.get(row.id);
        if (card && row.card_data) {
          card.cardData = row.card_data;
        }
      }
    }
  }

  async ensureMediaCached(objectKey) {
    const parsed = parseCloudMediaKey(objectKey);
    if (!this.user?.id) {
      const err = new Error('Sign in required to access Shared Space media.');
      err.code = 'AUTH_REQUIRED';
      throw err;
    }
    if (!this.spaces.has(parsed.spaceId)) {
      const err = new Error('You do not have access to this Shared Space.');
      err.code = 'ACCESS_DENIED';
      throw err;
    }

    const activeUserId = this.user.id;
    const abs = this.cacheFilePath(parsed.key, activeUserId);
    if (fs.existsSync(abs)) return abs;

    const inflightKey = `${activeUserId}:${parsed.key}`;
    if (this.inflightDownloads.has(inflightKey)) {
      return this.inflightDownloads.get(inflightKey);
    }

    const promise = (async () => {
      let buffer;
      const r2Url = this.getR2WorkerUrl();
      if (r2Url) {
        const token = await this.getAccessToken();
        const encoded = parsed.key.split('/').map(encodeURIComponent).join('/');
        const res = await fetch(`${r2Url}/media/${encoded}`, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (res.ok) {
          buffer = Buffer.from(await res.arrayBuffer());
        } else if (res.status === 404 && this.supabase?.storage) {
          // Graceful fallback during R2 migration or if a teammate on an older app version uploaded to Supabase Storage
          const { data, error } = await this.supabase.storage
            .from(CLOUD_CONFIG.storageBucket)
            .download(parsed.key);
          if (error || !data) throw new Error(`Cloudflare R2 download failed (${res.status})`);
          buffer = Buffer.from(await data.arrayBuffer());
        } else {
          throw new Error(`Cloudflare R2 download failed (${res.status})`);
        }
      } else {
        const { data, error } = await this.supabase.storage
          .from(CLOUD_CONFIG.storageBucket)
          .download(parsed.key);
        if (error || !data) throw new Error(error?.message || 'Media not found');
        buffer = Buffer.from(await data.arrayBuffer());
      }
      if (this.user?.id !== activeUserId || !this.spaces.has(parsed.spaceId)) {
        const err = new Error('Session changed while downloading media.');
        err.code = 'AUTH_REQUIRED';
        throw err;
      }
      return this.writeCacheFile(parsed.key, buffer, activeUserId);
    })();

    this.inflightDownloads.set(inflightKey, promise);
    try {
      return await promise;
    } finally {
      this.inflightDownloads.delete(inflightKey);
    }
  }

  // ---- Read Accessors (Merged with LocalStore in main.js) ----

  hasSpace(spaceId) {
    return this.spaces.has(spaceId);
  }

  hasBatch(batchId) {
    return this.batches.has(batchId);
  }

  hasCard(cardId) {
    return this.cards.has(cardId);
  }

  canEditSpace(spaceId) {
    const s = this.spaces.get(spaceId);
    return Boolean(s && (s.role === 'owner' || s.role === 'editor'));
  }

  listSpaces() {
    const batchCounts = {};
    const cardCounts = {};
    for (const b of this.batches.values()) {
      batchCounts[b.spaceId] = (batchCounts[b.spaceId] || 0) + 1;
    }
    for (const c of this.cards.values()) {
      cardCounts[c.spaceId] = (cardCounts[c.spaceId] || 0) + 1;
    }
    const isOffline = Boolean(this.offline || !this.hasLiveSynced);
    return [...this.spaces.values()].map((s) => ({
      ...s,
      offline: isOffline,
      batchCount: batchCounts[s.id] || 0,
      cardCount: this.hasLiveSynced ? (cardCounts[s.id] || 0) : (Number(s.cachedCardCount) || 0),
    }));
  }

  listBatches() {
    const counts = {};
    for (const c of this.cards.values()) {
      counts[c.batchId] = (counts[c.batchId] || 0) + 1;
    }
    const isOffline = Boolean(this.offline || !this.hasLiveSynced);
    return [...this.batches.values()].map((b) => ({
      ...b,
      offline: isOffline,
      role: this.spaces.get(b.spaceId)?.role || 'viewer',
      cardCount: this.hasLiveSynced ? (counts[b.id] || 0) : (Number(b.cachedCardCount) || 0),
    }));
  }

  listCards({ spaceId = null, batchId = null, search = '', style = '', status = '', printType = '', sort = 'updated-desc' } = {}) {
    if (this.offline || !this.hasLiveSynced) return [];
    const q = String(search || '').trim().toLowerCase();
    const presence = this.getPresenceSnapshot();
    const filtered = [...this.cards.values()]
      .filter((c) => {
        if (spaceId && c.spaceId !== spaceId) return false;
        if (batchId && batchId !== 'all' && c.batchId !== batchId) return false;
        if (style && style !== 'all' && c.style !== style) return false;
        if (status && status !== 'all' && c.status !== status) return false;
        if (printType === 'unassigned') {
          if (c.printType) return false;
        } else if (printType && printType !== 'all' && c.printType !== printType) {
          return false;
        }
        if (q) {
          const hay = `${c.displayTitle} ${c.title} ${c.type || ''} ${c.notes || ''} ${c.customer || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .map((c) => ({
        ...c,
        role: this.spaces.get(c.spaceId)?.role || 'viewer',
        editingBy: presence[c.id] || [],
      }));

    const timeOf = (val) => {
      const t = Date.parse(val || '');
      return Number.isFinite(t) ? t : 0;
    };

    const customBatch = sort === 'custom' && batchId && batchId !== 'all'
      ? this.batches.get(batchId)
      : null;
    const customIndex = customBatch && Array.isArray(customBatch.cardOrder)
      ? new Map(customBatch.cardOrder.map((id, i) => [id, i]))
      : null;

    filtered.sort((a, b) => {
      switch (sort) {
        case 'custom': {
          if (customIndex) {
            const ia = customIndex.has(a.id) ? customIndex.get(a.id) : -1;
            const ib = customIndex.has(b.id) ? customIndex.get(b.id) : -1;
            if (ia !== -1 && ib !== -1) return ia - ib;
            if (ia === -1 && ib !== -1) return -1;
            if (ia !== -1 && ib === -1) return 1;
          }
          return timeOf(b.createdAt) - timeOf(a.createdAt);
        }
        case 'created-asc':
          return timeOf(a.createdAt) - timeOf(b.createdAt);
        case 'created-desc':
          return timeOf(b.createdAt) - timeOf(a.createdAt);
        case 'updated-asc':
          return timeOf(a.updatedAt || a.createdAt) - timeOf(b.updatedAt || b.createdAt);
        case 'title-asc':
          return a.displayTitle.localeCompare(b.displayTitle);
        case 'updated-desc':
        default:
          return timeOf(b.updatedAt || b.createdAt) - timeOf(a.updatedAt || a.createdAt);
      }
    });

    return filtered;
  }

  async reorderCards(batchId, orderedCardIds = []) {
    const batch = this.batches.get(batchId);
    if (!batch) throw new Error('Shared batch not found.');
    if (!this.canEditSpace(batch.spaceId)) {
      throw new Error('You have view-only access in this Shared Space.');
    }
    const cleanIds = Array.isArray(orderedCardIds)
      ? [...new Set(orderedCardIds.map((id) => String(id || '').trim()).filter(Boolean))]
      : [];
    if (!cleanIds.length) return { reordered: false };

    const batchCardIds = new Set(
      [...this.cards.values()].filter((c) => c.batchId === batchId).map((c) => c.id)
    );
    if (!batchCardIds.size) return { reordered: false };

    const nextOrder = [];
    const seen = new Set();
    for (const id of cleanIds) {
      if (batchCardIds.has(id) && !seen.has(id)) {
        nextOrder.push(id);
        seen.add(id);
      }
    }
    for (const id of Array.isArray(batch.cardOrder) ? batch.cardOrder : []) {
      if (batchCardIds.has(id) && !seen.has(id)) {
        nextOrder.push(id);
        seen.add(id);
      }
    }
    for (const id of batchCardIds) {
      if (!seen.has(id)) {
        nextOrder.push(id);
        seen.add(id);
      }
    }

    const now = new Date().toISOString();
    const { error } = await this.supabase
      .from('batches')
      .update({ card_order: nextOrder, updated_at: now })
      .eq('id', batchId);
    if (error) throw new Error(error.message);

    batch.cardOrder = nextOrder;
    batch.updatedAt = now;
    this.emitLibraryChanged();
    return { reordered: true, batchId, cardOrder: nextOrder };
  }

  // ---- Space Management ----

  async createSharedSpace({ name, description = '', defaultInviteRole = 'editor' }) {
    if (!this.user) throw new Error('Sign in to create a Shared Space.');
    const cleanName = String(name || '').trim();
    if (!cleanName) throw new Error('Enter a name for the Shared Space.');

    const { data, error } = await this.supabase.rpc('create_shared_space', {
      p_name: cleanName,
      p_description: String(description || '').trim(),
      p_default_role: defaultInviteRole === 'viewer' ? 'viewer' : 'editor',
    });
    if (error) throw new Error(error.message);

    await this.refreshAll();
    this.syncSubscriptions();
    this.onAuthChanged(this.getAuthState());
    this.emitLibraryChanged();
    return this.spaces.get(data.id);
  }

  async joinSpaceByCode(code) {
    if (!this.user) throw new Error('Sign in to join a Shared Space.');
    const { data, error } = await this.supabase.rpc('join_space_by_code', {
      p_code: String(code || '').trim(),
    });
    if (error) throw new Error(error.message);

    await this.refreshAll();
    this.syncSubscriptions();
    this.onAuthChanged(this.getAuthState());
    this.emitLibraryChanged();
    return this.spaces.get(data.id);
  }

  async updateSharedSpace(spaceId, { name, description, defaultInviteRole }) {
    const patch = { updated_at: new Date().toISOString() };
    if (name !== undefined && String(name).trim()) patch.name = String(name).trim();
    if (description !== undefined) patch.description = String(description).trim();
    if (defaultInviteRole === 'editor' || defaultInviteRole === 'viewer') {
      patch.default_invite_role = defaultInviteRole;
    }
    const { error } = await this.supabase.from('spaces').update(patch).eq('id', spaceId);
    if (error) throw new Error(error.message);
    await this.refreshAll();
    this.emitLibraryChanged();
    return this.spaces.get(spaceId);
  }

  async regenerateInviteCode(spaceId) {
    const { data, error } = await this.supabase.rpc('regenerate_space_invite_code', { p_space_id: spaceId });
    if (error) throw new Error(error.message);
    const space = this.spaces.get(spaceId);
    if (space) space.inviteCode = data;
    this.emitLibraryChanged();
    return data;
  }

  async getSpaceMembers(spaceId) {
    const { data, error } = await this.supabase.rpc('get_space_members', { p_space_id: spaceId });
    if (error) throw new Error(error.message);
    return data || [];
  }

  async updateMemberRole(spaceId, userId, role) {
    if (role !== 'editor' && role !== 'viewer') throw new Error('Invalid role.');
    const { error } = await this.supabase
      .from('space_members')
      .update({ role })
      .eq('space_id', spaceId)
      .eq('user_id', userId);
    if (error) throw new Error(error.message);
    return this.getSpaceMembers(spaceId);
  }

  async removeSpaceMember(spaceId, userId) {
    const { error } = await this.supabase
      .from('space_members')
      .delete()
      .eq('space_id', spaceId)
      .eq('user_id', userId);
    if (error) throw new Error(error.message);
    return this.getSpaceMembers(spaceId);
  }

  async leaveSharedSpace(spaceId) {
    if (!this.user) throw new Error('Sign in required.');
    const { error } = await this.supabase
      .from('space_members')
      .delete()
      .eq('space_id', spaceId)
      .eq('user_id', this.user.id);
    if (error) throw new Error(error.message);
    await this.refreshAll();
    this.syncSubscriptions();
    this.onAuthChanged(this.getAuthState());
    this.emitLibraryChanged();
    return { left: spaceId };
  }

  async deleteSharedSpace(spaceId) {
    const space = this.spaces.get(spaceId);
    if (space && space.role !== 'owner' && space.ownerId !== this.user?.id) {
      throw new Error('Only the space owner can delete a Shared Space.');
    }
    const candidateKeys = new Set();
    const removedCardIds = new Set();
    for (const c of this.cards.values()) {
      if (c.spaceId === spaceId) {
        removedCardIds.add(c.id);
        if (c.artKey) candidateKeys.add(c.artKey);
        if (c.thumbKey) candidateKeys.add(c.thumbKey);
      }
    }
    try {
      const rows = await this.fetchAllRows(() => {
        const q = this.supabase
          .from('cards')
          .select('id, art_key, thumb_key')
          .eq('space_id', spaceId);
        return q && typeof q.order === 'function' ? q.order('id', { ascending: true }) : q;
      });
      for (const r of rows || []) {
        if (r.id) removedCardIds.add(r.id);
        if (r.art_key) candidateKeys.add(r.art_key);
        if (r.thumb_key) candidateKeys.add(r.thumb_key);
      }
    } catch {}

    // Delete cards first, then delete R2 / Storage objects WHILE space still exists
    // (R2 Worker checks can_edit_space(spaceId) against Supabase).
    const { error: cardsDelErr } = await this.supabase.from('cards').delete().eq('space_id', spaceId);
    if (cardsDelErr) throw new Error(cardsDelErr.message);

    for (const [cid, c] of this.cards.entries()) {
      if (c.spaceId === spaceId) this.cards.delete(cid);
    }

    if (candidateKeys.size) {
      await this.cleanupUnreferencedMedia([...candidateKeys], { skipDbCheck: true });
    }

    const { error } = await this.supabase.from('spaces').delete().eq('id', spaceId);
    if (error) throw new Error(error.message);
    if (removedCardIds.size) {
      try { this.onCardsDeleted([...removedCardIds]); } catch {}
    }
    await this.refreshAll();
    this.syncSubscriptions();
    this.onAuthChanged(this.getAuthState());
    this.emitLibraryChanged();
    return { deleted: spaceId };
  }

  // ---- Cloud Batches ----

  async createBatch({ spaceId, name, description = '' }) {
    if (!this.canEditSpace(spaceId)) throw new Error('You have view-only access in this space.');
    const now = new Date().toISOString();
    const row = {
      id: uid('cbatch'),
      space_id: spaceId,
      name: String(name || '').trim() || 'New Batch',
      description: String(description || '').trim(),
      created_by: this.user.id,
      created_at: now,
      updated_at: now,
    };
    const { error } = await this.supabase.from('batches').insert(row);
    if (error) throw new Error(error.message);
    const batch = {
      id: row.id,
      kind: 'cloud',
      spaceId: row.space_id,
      name: row.name,
      description: row.description,
      createdBy: row.created_by,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      cardCount: 0,
    };
    this.batches.set(batch.id, batch);
    this.emitLibraryChanged();
    return batch;
  }

  async updateBatch(batchId, patch) {
    const batch = this.batches.get(batchId);
    if (!batch) throw new Error('Batch not found.');
    if (!this.canEditSpace(batch.spaceId)) throw new Error('You have view-only access in this space.');
    const update = { updated_at: new Date().toISOString() };
    if (patch.name !== undefined && String(patch.name).trim()) update.name = String(patch.name).trim();
    if (patch.description !== undefined) update.description = String(patch.description).trim();
    const { error } = await this.supabase.from('batches').update(update).eq('id', batchId);
    if (error) throw new Error(error.message);
    Object.assign(batch, {
      name: update.name ?? batch.name,
      description: update.description ?? batch.description,
      updatedAt: update.updated_at,
    });
    this.emitLibraryChanged();
    return batch;
  }

  cleanupCachedMedia(removedCards) {
    const referencedKeys = new Set();
    for (const c of this.cards.values()) {
      if (c.artKey) referencedKeys.add(c.artKey);
      if (c.thumbKey) referencedKeys.add(c.thumbKey);
    }
    for (const c of removedCards) {
      for (const key of [c.artKey, c.thumbKey]) {
        if (!key || referencedKeys.has(key)) continue;
        try {
          fs.rmSync(this.cacheFilePath(key), { force: true });
        } catch {}
      }
    }
  }

  async deleteRemoteMediaBatch(objectKeys = []) {
    const keys = [...new Set((Array.isArray(objectKeys) ? objectKeys : []).filter((k) => typeof k === 'string' && k.trim()))];
    if (!keys.length) return { deletedKeys: [], failedKeys: [] };

    for (const key of keys) {
      try {
        fs.rmSync(this.cacheFilePath(key), { force: true });
      } catch {}
    }

    const deletedKeys = [];
    const failedKeys = [];
    const r2Url = this.getR2WorkerUrl();

    if (r2Url) {
      let token = null;
      try {
        token = await this.getAccessToken();
      } catch {
        return { deletedKeys, failedKeys: keys };
      }
      const concurrency = 6;
      for (let i = 0; i < keys.length; i += concurrency) {
        const chunk = keys.slice(i, i + concurrency);
        await Promise.all(
          chunk.map(async (key) => {
            try {
              const encoded = key.split('/').map(encodeURIComponent).join('/');
              const res = await fetch(`${r2Url}/media/${encoded}`, {
                method: 'DELETE',
                headers: { Authorization: `Bearer ${token}` },
              });
              if (res.ok || res.status === 404) {
                deletedKeys.push(key);
              } else {
                failedKeys.push(key);
              }
            } catch {
              failedKeys.push(key);
            }
          })
        );
      }
      return { deletedKeys, failedKeys };
    }

    if (this.supabase?.storage) {
      const batchSize = 50;
      for (let i = 0; i < keys.length; i += batchSize) {
        const chunk = keys.slice(i, i + batchSize);
        try {
          const { error } = await this.supabase.storage
            .from(CLOUD_CONFIG.storageBucket)
            .remove(chunk);
          if (error) {
            failedKeys.push(...chunk);
          } else {
            deletedKeys.push(...chunk);
          }
        } catch {
          failedKeys.push(...chunk);
        }
      }
    }
    return { deletedKeys, failedKeys };
  }

  async cleanupUnreferencedMedia(candidateKeys = [], { skipDbCheck = false } = {}) {
    const uniqueKeys = [...new Set((Array.isArray(candidateKeys) ? candidateKeys : []).filter((k) => typeof k === 'string' && k.trim()))];
    if (!uniqueKeys.length) return { deletedKeys: [], failedKeys: [] };

    // 1. Check local in-memory cards first
    const localRefs = new Set();
    for (const c of this.cards.values()) {
      if (c.artKey) localRefs.add(c.artKey);
      if (c.thumbKey) localRefs.add(c.thumbKey);
    }
    let toDelete = uniqueKeys.filter((k) => !localRefs.has(k));
    if (!toDelete.length) return { deletedKeys: [], failedKeys: [] };

    // 2. Verify against Supabase DB so duplicated cards on other devices never lose shared art/thumbs
    if (!skipDbCheck && this.supabase) {
      const bySpace = new Map();
      const ungrouped = [];
      for (const key of toDelete) {
        const m = /^spaces\/([^/]+)\/(art|thumbs)\//.exec(key);
        if (!m) {
          ungrouped.push(key);
          continue;
        }
        const [, spaceId, folder] = m;
        if (!bySpace.has(spaceId)) bySpace.set(spaceId, { art: [], thumbs: [] });
        bySpace.get(spaceId)[folder].push(key);
      }

      const safeToDelete = [...ungrouped];
      for (const [spaceId, group] of bySpace.entries()) {
        const dbRefs = new Set();
        let dbCheckFailed = false;
        try {
          if (group.art.length) {
            const { data, error } = await this.supabase
              .from('cards')
              .select('art_key')
              .eq('space_id', spaceId)
              .in('art_key', group.art);
            if (error) dbCheckFailed = true;
            else for (const row of data || []) if (row.art_key) dbRefs.add(row.art_key);
          }
          if (!dbCheckFailed && group.thumbs.length) {
            const { data, error } = await this.supabase
              .from('cards')
              .select('thumb_key')
              .eq('space_id', spaceId)
              .in('thumb_key', group.thumbs);
            if (error) dbCheckFailed = true;
            else for (const row of data || []) if (row.thumb_key) dbRefs.add(row.thumb_key);
          }
        } catch {
          dbCheckFailed = true;
        }
        if (dbCheckFailed) continue;
        for (const k of [...group.art, ...group.thumbs]) {
          if (!dbRefs.has(k)) safeToDelete.push(k);
        }
      }
      toDelete = safeToDelete;
    }

    if (!toDelete.length) return { deletedKeys: [], failedKeys: [] };
    return this.deleteRemoteMediaBatch(toDelete);
  }

  async deleteBatch(batchId) {
    const batch = this.batches.get(batchId);
    if (!batch) throw new Error('Batch not found.');
    if (!this.canEditSpace(batch.spaceId)) throw new Error('You have view-only access in this space.');

    const candidateKeys = new Set();
    const removedCardIds = new Set();
    for (const c of this.cards.values()) {
      if (c.batchId === batchId) {
        removedCardIds.add(c.id);
        if (c.artKey) candidateKeys.add(c.artKey);
        if (c.thumbKey) candidateKeys.add(c.thumbKey);
      }
    }
    try {
      const rows = await this.fetchAllRows(() => {
        const q = this.supabase
          .from('cards')
          .select('id, art_key, thumb_key')
          .eq('batch_id', batchId);
        return q && typeof q.order === 'function' ? q.order('id', { ascending: true }) : q;
      });
      for (const r of rows || []) {
        if (r.id) removedCardIds.add(r.id);
        if (r.art_key) candidateKeys.add(r.art_key);
        if (r.thumb_key) candidateKeys.add(r.thumb_key);
      }
    } catch {}

    const { error } = await this.supabase.from('batches').delete().eq('id', batchId);
    if (error) throw new Error(error.message);
    this.batches.delete(batchId);
    const removedCards = [];
    for (const [cid, c] of this.cards.entries()) {
      if (c.batchId === batchId) {
        removedCards.push(c);
        this.cards.delete(cid);
      }
    }
    this.cleanupCachedMedia(removedCards);
    if (candidateKeys.size) {
      await this.cleanupUnreferencedMedia([...candidateKeys]);
    }
    const allRemovedIds = [...removedCardIds];
    if (allRemovedIds.length) {
      try { this.onCardsDeleted(allRemovedIds); } catch {}
    }
    this.emitLibraryChanged();
    return { deleted: batchId, removedCards: allRemovedIds.length, removedCardIds: allRemovedIds };
  }

  async moveBatchToSpace(batchId, targetSpaceId, onProgress = () => {}) {
    const batch = this.batches.get(batchId);
    if (!batch) throw new Error('Batch not found.');
    const target = this.spaces.get(targetSpaceId);
    if (!target) throw new Error('Destination Shared Space not found.');
    if (!this.canEditSpace(batch.spaceId) || !this.canEditSpace(targetSpaceId)) {
      throw new Error('Editor permission is required in both spaces to move this batch.');
    }
    if (batch.spaceId === targetSpaceId) {
      return { moved: false, spaceName: target.name };
    }
    // Re-upload/copy media keys under the new space prefix so target space members can read them via RLS
    const batchCards = [...this.cards.values()].filter((c) => c.batchId === batchId);
    await this.ensureCardDataBatch(batchCards.filter((c) => c.artKey).map((c) => c.id));
    const oldMediaKeys = [];
    const total = batchCards.length;
    let completed = 0;
    onProgress(0, total, 'Moving cards…');
    for (const card of batchCards) {
      const updates = {};
      if (card.artKey) {
        oldMediaKeys.push(card.artKey);
        const abs = await this.ensureMediaCached(card.artKey);
        const fname = path.basename(card.artKey);
        const ext = path.extname(fname).toLowerCase() || '.png';
        const stem = path.basename(fname, path.extname(fname));
        const normalizedExt = /^\.[a-z0-9]{1,8}$/i.test(ext) ? ext : '.png';
        const newKey = `spaces/${targetSpaceId}/art/${safeStorageFileName(stem, 'art')}${normalizedExt}`;
        await this.uploadMedia(newKey, fs.readFileSync(abs), MIME_BY_EXT[ext] || 'image/png');
        updates.art_key = newKey;
        if (card.cardData && typeof card.cardData === 'object') {
          updates.card_data = { ...card.cardData, artSource: `cloud-art://${newKey}` };
        }
      }
      if (card.thumbKey) {
        oldMediaKeys.push(card.thumbKey);
        const abs = await this.ensureMediaCached(card.thumbKey);
        const fname = path.basename(card.thumbKey);
        const ext = path.extname(fname).toLowerCase();
        const newKey = `spaces/${targetSpaceId}/thumbs/${fname}`;
        await this.uploadMedia(newKey, fs.readFileSync(abs), MIME_BY_EXT[ext] || 'image/jpeg');
        updates.thumb_key = newKey;
      }
      if (Object.keys(updates).length) {
        const { error: cardUpdateErr } = await this.supabase.from('cards').update(updates).eq('id', card.id);
        if (cardUpdateErr) throw new Error(cardUpdateErr.message);
      }
      completed += 1;
      onProgress(completed, total, 'Moving cards…');
    }

    onProgress(total, total, 'Finalizing sync…');
    const now = new Date().toISOString();
    const { error } = await this.supabase
      .from('batches')
      .update({ space_id: targetSpaceId, updated_at: now })
      .eq('id', batchId);
    if (error) throw new Error(error.message);

    await this.refreshAll();
    if (oldMediaKeys.length) {
      await this.cleanupUnreferencedMedia(oldMediaKeys);
    }
    this.emitLibraryChanged();
    return { moved: true, spaceName: target.name };
  }

  // ---- Drag Local Batch → Shared Space (Instant Publish!) ----

  async publishLocalBatchToSpace({ localBatch, localCards, targetSpaceId, onProgress = () => {} }) {
    if (!this.user) throw new Error('Sign in to share a batch to a Shared Space.');
    const targetSpace = this.spaces.get(targetSpaceId);
    if (!targetSpace) throw new Error('Shared Space not found.');
    if (!this.canEditSpace(targetSpaceId)) throw new Error('You have view-only access in this Shared Space.');

    const now = new Date().toISOString();
    const cloudBatchId = uid('cbatch');

    const { error: batchErr } = await this.supabase.from('batches').insert({
      id: cloudBatchId,
      space_id: targetSpaceId,
      name: localBatch.name,
      description: localBatch.description || '',
      created_by: this.user.id,
      created_at: localBatch.createdAt || now,
      updated_at: now,
    });
    if (batchErr) throw new Error(`Could not create shared batch: ${batchErr.message}`);

    const total = localCards.length;
    let completed = 0;
    onProgress(0, total, 'Uploading cards…');

    // Upload cards in parallel chunks of 4 for blazing-fast sync
    const preparedRows = [];
    const concurrency = 4;
    for (let i = 0; i < localCards.length; i += concurrency) {
      const chunk = localCards.slice(i, i + concurrency);
      const chunkRows = await Promise.all(
        chunk.map(async (item) => {
          const cloudCardId = uid('ccard');
          let artKey = null;
          let thumbKey = null;
          const cardData = item.cardData ? JSON.parse(JSON.stringify(item.cardData)) : {};

          // Upload artwork if present on disk (explicit artPath or store artFile) or embedded as data URL
          const resolvedArtPath =
            (item.artPath && fs.existsSync(item.artPath) ? item.artPath : null) ||
            (item.artFile && fs.existsSync(this.store.artFilePath(item.artFile)) ? this.store.artFilePath(item.artFile) : null);
          if (resolvedArtPath) {
            const ext = path.extname(resolvedArtPath).toLowerCase() || '.png';
            artKey = await this.uploadArt(targetSpaceId, item.displayTitle || item.title, fs.readFileSync(resolvedArtPath), MIME_BY_EXT[ext] || 'image/png', ext);
            cardData.artSource = `cloud-art://${artKey}`;
          } else if (typeof cardData.artSource === 'string' && cardData.artSource.startsWith('data:image/')) {
            const decoded = dataUrlToBuffer(cardData.artSource);
            if (decoded) {
              artKey = await this.uploadArt(targetSpaceId, item.displayTitle || item.title, decoded.buffer, decoded.contentType, decoded.ext);
              cardData.artSource = `cloud-art://${artKey}`;
            }
          }

          await this.offloadEmbeddedCardMedia(targetSpaceId, item.displayTitle || item.title, cardData);

          // Upload compressed thumbnail
          const resolvedThumbPath =
            (item.thumbPath && fs.existsSync(item.thumbPath) ? item.thumbPath : null) ||
            (item.hasThumb && fs.existsSync(this.store.thumbFilePath(item.id)) ? this.store.thumbFilePath(item.id) : null);
          if (resolvedThumbPath) {
            const rawThumb = fs.readFileSync(resolvedThumbPath);
            const thumbExt = path.extname(resolvedThumbPath).toLowerCase();
            const thumbMime = MIME_BY_EXT[thumbExt] || 'image/png';
            const compressed = compressThumbBuffer(rawThumb, thumbMime, this.nativeImage);
            thumbKey = `spaces/${targetSpaceId}/thumbs/${cloudCardId}${compressed.ext}`;
            await this.uploadMedia(thumbKey, compressed.buffer, compressed.contentType);
          }

          completed += 1;
          onProgress(completed, total, 'Uploading cards…');

          return {
            id: cloudCardId,
            space_id: targetSpaceId,
            batch_id: cloudBatchId,
            print_type: printFolder(item.printType) ? item.printType : null,
            title: item.title || 'Untitled Card',
            library_title: item.libraryTitle || null,
            card_type: item.type || '',
            mana: item.mana || '',
            pt: item.pt || '',
            style: item.style || 'borderless',
            colors: Array.isArray(item.colors) && item.colors.length ? item.colors : ['M'],
            status: item.status || 'draft',
            customer: item.customer || '',
            notes: item.notes || '',
            art_key: artKey,
            thumb_key: thumbKey,
            card_data: cardData,
            revision: 1,
            updated_by: this.user.id,
            created_at: item.createdAt || now,
            updated_at: item.updatedAt || now,
          };
        })
      );
      preparedRows.push(...chunkRows);
    }

    if (preparedRows.length) {
      onProgress(total, total, 'Finalizing sync…');
      const { error: cardsErr } = await this.supabase.from('cards').insert(preparedRows);
      if (cardsErr) {
        // Roll back empty batch on failure so local data stays untouched
        await this.supabase.from('batches').delete().eq('id', cloudBatchId);
        throw new Error(`Could not upload cards to Shared Space: ${cardsErr.message}`);
      }
    }

    onProgress(total, total, 'Refreshing Shared Space…');
    await this.refreshAll();
    this.emitLibraryChanged();
    return {
      batchId: cloudBatchId,
      spaceName: targetSpace.name,
      count: preparedRows.length,
    };
  }

  async uploadLocalCardsToBatch({ localCards, targetBatchId, onProgress = () => {} }) {
    if (!this.user) throw new Error('Sign in to transfer cards to a Shared Space.');
    const target = this.batches.get(targetBatchId);
    if (!target) throw new Error('Destination shared batch not found.');
    const targetSpaceId = target.spaceId;
    const targetSpace = this.spaces.get(targetSpaceId);
    if (!targetSpace) throw new Error('Shared Space not found.');
    if (!this.canEditSpace(targetSpaceId)) throw new Error('You have view-only access in this Shared Space.');
    if (!Array.isArray(localCards) || !localCards.length) {
      return { count: 0, batchName: target.name, spaceName: targetSpace.name, cardIds: [] };
    }

    const now = new Date().toISOString();
    const total = localCards.length;
    let completed = 0;
    onProgress(0, total, 'Uploading cards…');
    const preparedRows = [];
    const concurrency = 4;

    for (let i = 0; i < localCards.length; i += concurrency) {
      const chunk = localCards.slice(i, i + concurrency);
      const chunkRows = await Promise.all(
        chunk.map(async (item) => {
          const cloudCardId = uid('ccard');
          let artKey = null;
          let thumbKey = null;
          const cardData = item.cardData ? JSON.parse(JSON.stringify(item.cardData)) : {};

          if (item.artFile && fs.existsSync(this.store.artFilePath(item.artFile))) {
            const abs = this.store.artFilePath(item.artFile);
            const ext = path.extname(item.artFile).toLowerCase() || '.png';
            artKey = await this.uploadArt(targetSpaceId, item.displayTitle || item.title, fs.readFileSync(abs), MIME_BY_EXT[ext] || 'image/png', ext);
            cardData.artSource = `cloud-art://${artKey}`;
          } else if (typeof cardData.artSource === 'string' && cardData.artSource.startsWith('data:image/')) {
            const decoded = dataUrlToBuffer(cardData.artSource);
            if (decoded) {
              artKey = await this.uploadArt(targetSpaceId, item.displayTitle || item.title, decoded.buffer, decoded.contentType, decoded.ext);
              cardData.artSource = `cloud-art://${artKey}`;
            }
          }

          await this.offloadEmbeddedCardMedia(targetSpaceId, item.displayTitle || item.title, cardData);

          const thumbAbs = (item.thumbFile && this.store.safeThumbPath(item.thumbFile)) || this.store.thumbFilePath(item.id);
          if (item.hasThumb && thumbAbs && fs.existsSync(thumbAbs)) {
            const rawThumb = fs.readFileSync(thumbAbs);
            const compressed = compressThumbBuffer(rawThumb, 'image/png', this.nativeImage);
            thumbKey = `spaces/${targetSpaceId}/thumbs/${cloudCardId}${compressed.ext}`;
            await this.uploadMedia(thumbKey, compressed.buffer, compressed.contentType);
          }

          completed += 1;
          onProgress(completed, total);

          return {
            id: cloudCardId,
            space_id: targetSpaceId,
            batch_id: targetBatchId,
            print_type: printFolder(item.printType) ? item.printType : null,
            title: item.title || 'Untitled Card',
            library_title: item.libraryTitle || null,
            card_type: item.type || '',
            mana: item.mana || '',
            pt: item.pt || '',
            style: item.style || 'borderless',
            colors: Array.isArray(item.colors) && item.colors.length ? item.colors : ['M'],
            status: item.status || 'draft',
            customer: item.customer || '',
            notes: item.notes || '',
            art_key: artKey,
            thumb_key: thumbKey,
            card_data: cardData,
            revision: 1,
            updated_by: this.user.id,
            created_at: item.createdAt || now,
            updated_at: now,
          };
        })
      );
      preparedRows.push(...chunkRows);
    }

    const { error: cardsErr } = await this.supabase.from('cards').insert(preparedRows);
    if (cardsErr) {
      throw new Error(`Could not transfer card(s) to Shared Space: ${cardsErr.message}`);
    }

    for (const row of preparedRows) {
      this.cards.set(row.id, mapCardRow(row));
    }
    this.emitLibraryChanged();
    return {
      count: preparedRows.length,
      batchName: target.name,
      spaceName: targetSpace.name,
      cardIds: preparedRows.map((r) => r.id),
    };
  }

  async downloadCardsForLocalCopy(cardIds) {
    await this.ensureCardDataBatch(cardIds);
    const items = [];
    for (const id of cardIds) {
      const card = this.cards.get(id);
      if (!card) continue;
      let artPath = null;
      if (card.artKey) {
        try { artPath = await this.ensureMediaCached(card.artKey); } catch {}
      }
      let thumbDataUrl = null;
      if (card.thumbKey) {
        try {
          const thumbAbs = await this.ensureMediaCached(card.thumbKey);
          const ext = path.extname(thumbAbs).toLowerCase();
          if (ext === '.png') {
            thumbDataUrl = `data:image/png;base64,${fs.readFileSync(thumbAbs).toString('base64')}`;
          } else if (this.nativeImage) {
            const img = this.nativeImage.createFromPath(thumbAbs);
            if (!img.isEmpty()) thumbDataUrl = img.toDataURL();
          }
        } catch {}
      }
      items.push({
        printType: card.printType,
        title: card.title,
        libraryTitle: card.libraryTitle,
        style: card.style,
        type: card.type,
        mana: card.mana,
        pt: card.pt,
        colors: card.colors,
        status: card.status,
        customer: card.customer,
        notes: card.notes,
        createdAt: card.createdAt,
        updatedAt: card.updatedAt,
        artPath,
        thumbDataUrl,
        cardData: card.cardData ? JSON.parse(JSON.stringify(card.cardData)) : null,
      });
    }
    return items;
  }

  // ---- Copy Shared Batch → Local Space ----

  async downloadBatchForLocalCopy(batchId, onProgress = () => {}) {
    const batch = this.batches.get(batchId);
    if (!batch) throw new Error('Shared batch not found.');
    const timeOf = (val) => {
      const t = Date.parse(val || '');
      return Number.isFinite(t) ? t : 0;
    };
    const batchCards = [...this.cards.values()]
      .filter((c) => c.batchId === batchId)
      .sort((a, b) => timeOf(b.createdAt || b.updatedAt) - timeOf(a.createdAt || a.updatedAt));
    await this.ensureCardDataBatch(batchCards.map((c) => c.id));
    const total = batchCards.length;
    let completed = 0;
    onProgress(0, total, 'Downloading cards…');
    const items = [];
    for (const card of batchCards) {
      let artPath = null;
      if (card.artKey) {
        try { artPath = await this.ensureMediaCached(card.artKey); } catch {}
      }
      let thumbDataUrl = null;
      let thumbPath = null;
      if (card.thumbKey) {
        try {
          const thumbAbs = await this.ensureMediaCached(card.thumbKey);
          thumbPath = thumbAbs;
          const ext = path.extname(thumbAbs).toLowerCase();
          if (ext === '.png') {
            thumbDataUrl = `data:image/png;base64,${fs.readFileSync(thumbAbs).toString('base64')}`;
          } else if (this.nativeImage) {
            const img = this.nativeImage.createFromPath(thumbAbs);
            if (!img.isEmpty()) thumbDataUrl = img.toDataURL();
          }
        } catch {}
      }
      items.push({
        id: card.id,
        printType: card.printType,
        title: card.title,
        libraryTitle: card.libraryTitle,
        style: card.style,
        type: card.type,
        mana: card.mana,
        pt: card.pt,
        colors: card.colors,
        status: card.status,
        customer: card.customer,
        notes: card.notes,
        createdAt: card.createdAt,
        updatedAt: card.updatedAt,
        artPath,
        thumbPath,
        thumbDataUrl,
        cardData: card.cardData,
      });
      completed += 1;
      onProgress(completed, total, 'Downloading cards…');
    }
    onProgress(total, total, 'Saving local copy…');
    return { name: batch.name, description: batch.description, cards: items };
  }

  // ---- Cloud Cards CRUD ----

  async createCard(spec) {
    let batch = this.batches.get(spec.batchId);
    if (spec.newBatchName !== undefined && spec.spaceId) {
      batch = await this.createBatch({ spaceId: spec.spaceId, name: spec.newBatchName });
    }
    if (!batch) throw new Error('Target shared batch not found.');
    if (!this.canEditSpace(batch.spaceId)) throw new Error('You have view-only access in this space.');
    if (spec.printType && !printFolder(spec.printType)) throw new Error('Unknown print type.');

    const now = new Date().toISOString();
    const id = uid('ccard');
    const spaceId = batch.spaceId;
    let artKey = null;

    if (spec.artPath && fs.existsSync(spec.artPath)) {
      const { buffer, ext, contentType } = readValidatedImageFile(spec.artPath);
      artKey = await this.uploadArt(spaceId, spec.title || 'art', buffer, contentType, ext);
    } else if (spec.artDataUrl) {
      const decoded = dataUrlToBuffer(spec.artDataUrl);
      if (!decoded) throw new Error('Artwork must be a valid PNG, JPEG, WebP, or GIF image.');
      artKey = await this.uploadArt(spaceId, spec.title || 'art', decoded.buffer, decoded.contentType, decoded.ext);
    }

    let cardData;
    if (spec.cardData && typeof spec.cardData === 'object') {
      cardData = JSON.parse(JSON.stringify(spec.cardData));
      syncNicknameLayout(cardData.text);
      if (artKey) {
        cardData.artSource = `cloud-art://${artKey}`;
      } else if (typeof cardData.artSource === 'string' && cardData.artSource.startsWith('data:image/')) {
        const decoded = dataUrlToBuffer(cardData.artSource);
        if (decoded) {
          artKey = await this.uploadArt(spaceId, spec.title || 'art', decoded.buffer, decoded.contentType, decoded.ext);
          cardData.artSource = `cloud-art://${artKey}`;
        }
      }
      await this.offloadEmbeddedCardMedia(spaceId, spec.title || 'card', cardData);
    } else {
      cardData = buildCardData({
        ...spec,
        artSource: artKey ? `cloud-art://${artKey}` : (spec.artUrl || '/img/blank.png'),
      });
    }

    let thumbKey = null;
    if (spec.thumbDataUrl) {
      const decoded = dataUrlToBuffer(spec.thumbDataUrl);
      if (decoded) {
        const compressed = compressThumbBuffer(decoded.buffer, decoded.contentType, this.nativeImage);
        thumbKey = `spaces/${spaceId}/thumbs/${id}${compressed.ext}`;
        await this.uploadMedia(thumbKey, compressed.buffer, compressed.contentType);
      }
    }

    const row = {
      id,
      space_id: spaceId,
      batch_id: batch.id,
      print_type: spec.printType || null,
      title: (spec.title || cardData?.text?.title?.text || 'Untitled Card').trim(),
      library_title: null,
      card_type: spec.type || cardData?.text?.type?.text || '',
      mana: spec.mana || cardData?.text?.mana?.text || '',
      pt: spec.pt || cardData?.text?.pt?.text || '',
      style: spec.style || inferStyleFromVersion(cardData.version),
      colors: Array.isArray(spec.colors) && spec.colors.length ? spec.colors : [spec.color || 'M'],
      status: spec.status || 'draft',
      customer: spec.customer || '',
      notes: spec.notes || '',
      art_key: artKey,
      thumb_key: thumbKey,
      card_data: cardData,
      revision: 1,
      updated_by: this.user.id,
      created_at: now,
      updated_at: now,
    };

    const { error } = await this.supabase.from('cards').insert(row);
    if (error) throw new Error(error.message);

    const mapped = mapCardRow(row);
    this.cards.set(id, mapped);
    this.emitLibraryChanged();
    return mapped;
  }

  async getCard(cardId) {
    const cached = this.cards.get(cardId);
    if (!cached) return null;
    const rawCardData = await this.ensureCardData(cardId);
    if (cached.artKey) {
      try { await this.ensureMediaCached(cached.artKey); } catch {}
    }
    const cardData = rawCardData ? JSON.parse(JSON.stringify(rawCardData)) : null;
    if (cardData) {
      if (Array.isArray(cardData.frames)) {
        for (const frame of cardData.frames) {
          if (typeof frame?.src === 'string' && frame.src.startsWith('cloud-art://')) {
            const key = frame.src.slice('cloud-art://'.length);
            try { await this.ensureMediaCached(key); } catch {}
          }
        }
      }
      syncNicknameLayout(cardData.text);
      alignFrameLayout(cardData);
    }
    return { ...cached, cardData };
  }

  async updateCard(cardId, patch, { expectedRevision = null, force = false } = {}) {
    const existing = this.cards.get(cardId);
    if (!existing) throw new Error(`Shared card not found: ${cardId}`);
    if (!this.canEditSpace(existing.spaceId)) throw new Error('You have view-only access in this space.');

    const hasExpectedRevision = expectedRevision !== null && expectedRevision !== undefined && Number.isFinite(Number(expectedRevision));
    const expectedRevNum = hasExpectedRevision ? Number(expectedRevision) : null;
    let baseRevision = existing.revision || 1;

    // Fast-fail conflict check before uploading large media, plus latest revision lookup when force-overwriting
    if ((hasExpectedRevision && !force) || force) {
      try {
        const latestRes = await this.supabase
          .from('cards')
          .select('revision, updated_by')
          .eq('id', cardId)
          .single();
        const latest = latestRes?.data;
        if (latest && Number.isFinite(Number(latest.revision))) {
          baseRevision = Math.max(baseRevision, Number(latest.revision));
          if (hasExpectedRevision && !force && Number(latest.revision) !== expectedRevNum) {
            const err = new Error('A teammate saved a newer version of this card while you were editing.');
            err.code = 'CARD_CONFLICT';
            throw err;
          }
        }
      } catch (err) {
        if (err?.code === 'CARD_CONFLICT') throw err;
        // Ignore mock/network errors on the pre-check; the atomic UPDATE below is authoritative.
      }
    }

    const now = new Date().toISOString();
    const spaceId = existing.spaceId;
    const nextRevision = hasExpectedRevision && !force ? expectedRevNum + 1 : baseRevision + 1;
    const dbPatch = {
      updated_at: now,
      updated_by: this.user.id,
      revision: nextRevision,
    };

    if (patch.printType !== undefined) {
      if (patch.printType !== '' && !printFolder(patch.printType)) throw new Error('Unknown print type.');
      dbPatch.print_type = patch.printType || null;
    }

    const uploadedKeys = [];
    let nextArtKey = existing.artKey;
    try {
      if (patch.artPath && fs.existsSync(patch.artPath)) {
        const { buffer, ext, contentType } = readValidatedImageFile(patch.artPath);
        nextArtKey = await this.uploadArt(spaceId, patch.title || existing.title, buffer, contentType, ext);
        uploadedKeys.push(nextArtKey);
        dbPatch.art_key = nextArtKey;
      }

      if (patch.cardData && typeof patch.cardData === 'object') {
        const dataCopy = JSON.parse(JSON.stringify(patch.cardData));
        syncNicknameLayout(dataCopy.text);
        if (typeof dataCopy.artSource === 'string' && dataCopy.artSource.startsWith('data:image/')) {
          const decoded = dataUrlToBuffer(dataCopy.artSource);
          if (decoded) {
            nextArtKey = await this.uploadArt(spaceId, patch.title || existing.title, decoded.buffer, decoded.contentType, decoded.ext);
            uploadedKeys.push(nextArtKey);
            dbPatch.art_key = nextArtKey;
            dataCopy.artSource = `cloud-art://${nextArtKey}`;
          }
        } else if (typeof dataCopy.artSource === 'string' && dataCopy.artSource.includes('/cloud-media/')) {
          const keyPart = decodeURIComponent(dataCopy.artSource.split('/cloud-media/')[1].split('?')[0]);
          const parsedKey = parseCloudMediaKey(keyPart);
          nextArtKey = parsedKey.key;
          dbPatch.art_key = parsedKey.key;
          dataCopy.artSource = `cloud-art://${parsedKey.key}`;
        }
        await this.offloadEmbeddedCardMedia(spaceId, patch.title || existing.title, dataCopy, uploadedKeys);
        dbPatch.card_data = dataCopy;
        if (!patch.title && dataCopy.text?.title?.text) {
          dbPatch.title = dataCopy.text.title.text.trim() || existing.title;
        }
        if (dataCopy.text?.type?.text !== undefined) dbPatch.card_type = dataCopy.text.type.text;
        if (dataCopy.text?.mana?.text !== undefined) dbPatch.mana = dataCopy.text.mana.text;
        if (dataCopy.text?.pt?.text !== undefined) dbPatch.pt = dataCopy.text.pt.text;
        if (dataCopy.version) dbPatch.style = inferStyleFromVersion(dataCopy.version);
      }

      if (patch.thumbDataUrl) {
        const decoded = dataUrlToBuffer(patch.thumbDataUrl, { validateMagic: false });
        if (decoded) {
          const compressed = compressThumbBuffer(decoded.buffer, decoded.contentType, this.nativeImage);
          const thumbKey = `spaces/${spaceId}/thumbs/${cardId}-${crypto.randomBytes(2).toString('hex')}${compressed.ext}`;
          await this.uploadMedia(thumbKey, compressed.buffer, compressed.contentType);
          uploadedKeys.push(thumbKey);
          dbPatch.thumb_key = thumbKey;
        }
      }

      if (patch.title !== undefined) dbPatch.title = patch.title;
      if (patch.batchId !== undefined) dbPatch.batch_id = patch.batchId;
      if (patch.status !== undefined) dbPatch.status = patch.status;
      if (patch.customer !== undefined) dbPatch.customer = patch.customer;
      if (patch.notes !== undefined) dbPatch.notes = patch.notes;
      if (patch.style !== undefined) dbPatch.style = patch.style;
      if (patch.libraryTitle !== undefined) {
        const name = String(patch.libraryTitle || '').trim();
        const baseTitle = getDisplayTitle({ title: dbPatch.title || existing.title });
        dbPatch.library_title = name && name !== baseTitle ? name : null;
      }

      let updateChain = this.supabase
        .from('cards')
        .update(dbPatch)
        .eq('id', cardId);

      // Atomic database-level Compare-And-Swap on revision when expectedRevision is supplied
      if (hasExpectedRevision && !force) {
        updateChain = updateChain.eq('revision', expectedRevNum);
      }

      const selected = updateChain.select(CARD_META_COLUMNS);
      const { data, error } = (hasExpectedRevision && !force && typeof selected.maybeSingle === 'function')
        ? await selected.maybeSingle()
        : await selected.single();

      if (hasExpectedRevision && !force && ((!error && !data) || error?.code === 'PGRST116')) {
        if (uploadedKeys.length) {
          await this.deleteRemoteMediaBatch(uploadedKeys).catch(() => {});
        }
        const err = new Error('A teammate saved a newer version of this card while you were editing.');
        err.code = 'CARD_CONFLICT';
        throw err;
      }
      if (error) {
        if (uploadedKeys.length) {
          await this.deleteRemoteMediaBatch(uploadedKeys).catch(() => {});
        }
        throw new Error(error.message);
      }

      const prevArtKey = existing.artKey;
      const prevThumbKey = existing.thumbKey;
      const nextCardData = dbPatch.card_data !== undefined ? dbPatch.card_data : (existing.cardData || null);
      const mapped = mapCardRow(data, nextCardData);
      this.cards.set(cardId, mapped);
      const replacedKeys = [];
      if (prevArtKey && prevArtKey !== mapped.artKey) replacedKeys.push(prevArtKey);
      if (prevThumbKey && prevThumbKey !== mapped.thumbKey) replacedKeys.push(prevThumbKey);
      if (replacedKeys.length) {
        await this.cleanupUnreferencedMedia(replacedKeys);
      }
      this.emitLibraryChanged();
      return mapped;
    } catch (err) {
      if (err?.code !== 'CARD_CONFLICT' && uploadedKeys.length) {
        await this.deleteRemoteMediaBatch(uploadedKeys).catch(() => {});
      }
      throw err;
    }
  }

  async setPrintType(cardId, printType) {
    return this.updateCard(cardId, { printType });
  }

  async duplicateCard(cardId, targetBatchId = null) {
    const existing = this.cards.get(cardId);
    if (!existing) throw new Error('Shared card not found.');
    const destBatchId = targetBatchId || existing.batchId;
    const destBatch = this.batches.get(destBatchId);
    if (!destBatch || !this.canEditSpace(destBatch.spaceId)) {
      throw new Error('You have view-only access in this space.');
    }
    const existingCardData = await this.ensureCardData(cardId);
    const now = new Date().toISOString();
    const newId = uid('ccard');
    const row = {
      id: newId,
      space_id: destBatch.spaceId,
      batch_id: destBatch.id,
      print_type: existing.printType || null,
      title: `${existing.displayTitle} (Copy)`,
      library_title: null,
      card_type: existing.type || '',
      mana: existing.mana || '',
      pt: existing.pt || '',
      style: existing.style || 'borderless',
      colors: existing.colors || ['M'],
      status: 'draft',
      customer: existing.customer || '',
      notes: existing.notes || '',
      art_key: existing.artKey || null,
      thumb_key: existing.thumbKey || null,
      card_data: existingCardData ? JSON.parse(JSON.stringify(existingCardData)) : {},
      revision: 1,
      updated_by: this.user.id,
      created_at: now,
      updated_at: now,
    };
    const { error } = await this.supabase.from('cards').insert(row);
    if (error) throw new Error(error.message);
    const mapped = mapCardRow(row);
    this.cards.set(newId, mapped);
    this.emitLibraryChanged();
    return mapped;
  }

  async moveCards(ids, targetBatchId) {
    const target = this.batches.get(targetBatchId);
    if (!target) throw new Error('Destination shared batch not found.');
    if (!this.canEditSpace(target.spaceId)) throw new Error('You have view-only access in this space.');

    const sameSpace = [];
    const crossSpace = [];
    for (const id of ids) {
      const c = this.cards.get(id);
      if (!c || c.batchId === targetBatchId) continue;
      if (c.spaceId === target.spaceId) sameSpace.push(id);
      else crossSpace.push(c);
    }

    let movedCount = 0;
    const now = new Date().toISOString();

    if (sameSpace.length) {
      const { error } = await this.supabase
        .from('cards')
        .update({ batch_id: targetBatchId, updated_at: now, updated_by: this.user.id })
        .in('id', sameSpace);
      if (error) throw new Error(error.message);
      for (const id of sameSpace) {
        const c = this.cards.get(id);
        if (c) {
          c.batchId = targetBatchId;
          c.updatedAt = now;
        }
      }
      movedCount += sameSpace.length;
    }

    if (crossSpace.length) {
      await this.ensureCardDataBatch(crossSpace.map((c) => c.id));
      const insertedRows = [];
      const removableSourceIds = [];
      const uploadedDestKeys = [];

      try {
        for (const src of crossSpace) {
          const newId = uid('ccard');
          let nextArtKey = null;
          let nextThumbKey = null;
          const cardData = src.cardData ? JSON.parse(JSON.stringify(src.cardData)) : {};

          // Never swallow artwork download/upload failures: keep original intact if media transfer fails.
          if (src.artKey) {
            const artAbs = await this.ensureMediaCached(src.artKey);
            const ext = path.extname(artAbs).toLowerCase() || '.png';
            nextArtKey = await this.uploadArt(target.spaceId, src.displayTitle || src.title, fs.readFileSync(artAbs), MIME_BY_EXT[ext] || 'image/png', ext);
            uploadedDestKeys.push(nextArtKey);
            cardData.artSource = `cloud-art://${nextArtKey}`;
          }
          if (src.thumbKey) {
            const thumbAbs = await this.ensureMediaCached(src.thumbKey);
            const ext = path.extname(thumbAbs).toLowerCase() || '.webp';
            nextThumbKey = `spaces/${target.spaceId}/thumbs/${newId}${ext}`;
            await this.uploadMedia(nextThumbKey, fs.readFileSync(thumbAbs), MIME_BY_EXT[ext] || 'image/webp');
            uploadedDestKeys.push(nextThumbKey);
          }

          insertedRows.push({
            id: newId,
            space_id: target.spaceId,
            batch_id: targetBatchId,
            print_type: printFolder(src.printType) ? src.printType : null,
            title: src.title || 'Untitled Card',
            library_title: src.libraryTitle || null,
            card_type: src.type || '',
            mana: src.mana || '',
            pt: src.pt || '',
            style: src.style || 'borderless',
            colors: Array.isArray(src.colors) && src.colors.length ? src.colors : ['M'],
            status: src.status || 'draft',
            customer: src.customer || '',
            notes: src.notes || '',
            art_key: nextArtKey,
            thumb_key: nextThumbKey,
            card_data: cardData,
            revision: 1,
            updated_by: this.user.id,
            created_at: src.createdAt || now,
            updated_at: src.updatedAt || src.createdAt || now,
          });
          if (this.canEditSpace(src.spaceId)) removableSourceIds.push(src.id);
        }

        const { error: insErr } = await this.supabase.from('cards').insert(insertedRows);
        if (insErr) throw new Error(insErr.message);
      } catch (err) {
        // Roll back any destination media uploaded before failure; original source cards remain untouched.
        if (uploadedDestKeys.length) {
          await this.deleteRemoteMediaBatch(uploadedDestKeys).catch(() => {});
        }
        throw new Error(`Could not move card(s) to "${target.name}" without losing artwork: ${err.message || err}`);
      }

      for (const row of insertedRows) {
        this.cards.set(row.id, mapCardRow(row));
      }
      if (removableSourceIds.length) {
        const removedSources = removableSourceIds.map((oldId) => this.cards.get(oldId)).filter(Boolean);
        const oldKeys = removedSources.flatMap((c) => [c.artKey, c.thumbKey]).filter(Boolean);
        const { error: delErr } = await this.supabase.from('cards').delete().in('id', removableSourceIds);
        if (delErr) throw new Error(`Destination card(s) were saved, but removing original(s) failed: ${delErr.message}`);
        for (const oldId of removableSourceIds) this.cards.delete(oldId);
        this.cleanupCachedMedia(removedSources);
        if (oldKeys.length) {
          await this.cleanupUnreferencedMedia(oldKeys);
        }
        try { this.onCardsDeleted(removableSourceIds); } catch {}
      }
      movedCount += insertedRows.length;
    }

    if (movedCount > 0) this.emitLibraryChanged();
    return { count: movedCount, batchName: target.name };
  }

  async deleteCards(ids) {
    const cloudIds = ids.filter((id) => this.cards.has(id));
    if (!cloudIds.length) return { count: 0 };
    for (const id of cloudIds) {
      const c = this.cards.get(id);
      if (!this.canEditSpace(c.spaceId)) throw new Error('You have view-only access in this space.');
    }
    const { error } = await this.supabase.from('cards').delete().in('id', cloudIds);
    if (error) throw new Error(error.message);
    const removedCards = [];
    const candidateKeys = [];
    for (const id of cloudIds) {
      const c = this.cards.get(id);
      if (c) {
        removedCards.push(c);
        if (c.artKey) candidateKeys.push(c.artKey);
        if (c.thumbKey) candidateKeys.push(c.thumbKey);
      }
      this.cards.delete(id);
    }
    this.cleanupCachedMedia(removedCards);
    if (candidateKeys.length) {
      await this.cleanupUnreferencedMedia(candidateKeys);
    }
    try { this.onCardsDeleted(cloudIds); } catch {}
    this.emitLibraryChanged();
    return { count: cloudIds.length };
  }
}

module.exports = { CloudSyncService, CARD_META_COLUMNS, normalizeR2Url, parseCloudMediaKey, compressArtBuffer, hasBitmapAlphaTransparency, compressThumbBuffer, isAuthRejectionError, safeStorageFileName, makeCloudArtKey };
