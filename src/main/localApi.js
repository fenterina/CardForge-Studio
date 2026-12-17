const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { URL } = require('node:url');
const { isSafeSingleSegmentName } = require('./imageValidation');

const DEFAULT_PORT = 47821;
const DEFAULT_MAX_BODY_BYTES = 50 * 1024 * 1024; // 50 MB streaming body cap
const ALLOWED_MEDIA_ORIGINS = new Set(['https://cardconjurer.app']);

const MIME_MAP = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
};

function makeHttpError(statusCode, message) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function readBody(req, maxBytes = DEFAULT_MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const limit = Math.max(1024, Number(maxBytes) || DEFAULT_MAX_BODY_BYTES);
    const declaredLength = Number(req.headers['content-length']);
    if (Number.isFinite(declaredLength) && declaredLength > limit) {
      req.resume();
      return reject(makeHttpError(413, `Request body exceeds ${limit} byte limit.`));
    }

    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    const fail = (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    };

    req.on('data', (chunk) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > limit) {
        req.pause();
        req.removeAllListeners('data');
        req.resume();
        return fail(makeHttpError(413, `Request body exceeds ${limit} byte limit.`));
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks, totalBytes).toString('utf8')));
      } catch {
        reject(makeHttpError(400, 'Invalid JSON body'));
      }
    });

    req.on('error', fail);
  });
}

function getMediaCorsHeaders(req) {
  const origin = req.headers.origin;
  if (origin && ALLOWED_MEDIA_ORIGINS.has(origin)) {
    return {
      'Access-Control-Allow-Origin': origin,
      Vary: 'Origin',
    };
  }
  return {};
}

function sendJson(res, status, data, extraHeaders = {}) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(payload);
}

function extractRequestToken(req) {
  const auth = String(req.headers.authorization || '').trim();
  if (/^bearer\s+/i.test(auth)) {
    return auth.replace(/^bearer\s+/i, '').trim();
  }
  const headerToken = req.headers['x-cardforge-token'];
  if (typeof headerToken === 'string' && headerToken.trim()) {
    return headerToken.trim();
  }
  return '';
}

function tokensMatch(expected, actual) {
  if (!expected || !actual) return false;
  const a = Buffer.from(String(expected), 'utf8');
  const b = Buffer.from(String(actual), 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function sanitizeCardHttpInput(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    throw makeHttpError(400, 'Card payload must be a JSON object.');
  }
  if (item.artPath !== undefined && item.artPath !== null && item.artPath !== '') {
    throw makeHttpError(400, 'Local file paths (artPath) are not accepted over HTTP. Send artDataUrl or use the desktop file picker.');
  }
  const clean = { ...item };
  delete clean.artPath;
  delete clean.thumbFile;
  return clean;
}

function startLocalApi({
  store,
  cloudSync = null,
  batchTrash = null,
  onLibraryChanged,
  onOpenCard,
  port = DEFAULT_PORT,
  apiToken = null,
  maxBodyBytes = DEFAULT_MAX_BODY_BYTES,
}) {
  const secretToken = String(apiToken || '').trim() || crypto.randomBytes(32).toString('hex');

  const server = http.createServer(async (req, res) => {
    try {
      const urlObj = new URL(req.url, `http://127.0.0.1:${port}`);
      let pathname;
      try {
        pathname = decodeURIComponent(urlObj.pathname);
      } catch {
        return sendJson(res, 400, { error: 'Malformed URL path' });
      }

      // Only allow CORS preflight for trusted media origins (CardConjurer canvas), never for /api/*
      if (req.method === 'OPTIONS') {
        const isMediaRoute =
          pathname.startsWith('/art/') ||
          pathname.startsWith('/thumbs/') ||
          pathname.startsWith('/cloud-media/');
        const mediaCors = isMediaRoute ? getMediaCorsHeaders(req) : {};
        if (isMediaRoute && mediaCors['Access-Control-Allow-Origin']) {
          res.writeHead(204, {
            ...mediaCors,
            'Access-Control-Allow-Methods': 'GET, OPTIONS',
            'Access-Control-Allow-Headers': 'Content-Type',
          });
          return res.end();
        }
        res.writeHead(403, { 'Cache-Control': 'no-store' });
        return res.end();
      }

      // Cached Cloud Shared Space media (Cloudflare R2 or Supabase Storage) with strict origin + auth checks
      if (req.method === 'GET' && pathname.startsWith('/cloud-media/') && cloudSync) {
        const mediaCors = getMediaCorsHeaders(req);
        const objectKey = pathname.slice('/cloud-media/'.length).replace(/^\/+/, '');
        if (!objectKey || objectKey.includes('..') || objectKey.includes('\\')) {
          res.writeHead(400, { ...mediaCors, 'X-Content-Type-Options': 'nosniff' });
          return res.end('Invalid media key');
        }
        try {
          const abs = await cloudSync.ensureMediaCached(objectKey);
          const ext = path.extname(abs).toLowerCase();
          const mime = MIME_MAP[ext];
          if (!mime) {
            res.writeHead(404, { ...mediaCors, 'X-Content-Type-Options': 'nosniff' });
            return res.end('Not found');
          }
          const stream = fs.createReadStream(abs);
          stream.once('open', () => {
            if (res.headersSent) return;
            res.writeHead(200, {
              'Content-Type': mime,
              ...mediaCors,
              'Cache-Control': 'private, no-store',
              'X-Content-Type-Options': 'nosniff',
            });
            stream.pipe(res);
          });
          stream.on('error', () => {
            if (!res.headersSent) {
              res.writeHead(404, { ...mediaCors, 'X-Content-Type-Options': 'nosniff' });
              res.end('Not found');
            } else {
              res.destroy();
            }
          });
          res.on('close', () => {
            if (!stream.destroyed) stream.destroy();
          });
          return;
        } catch (err) {
          const status =
            err?.code === 'AUTH_REQUIRED' ? 401
            : err?.code === 'ACCESS_DENIED' ? 403
            : err?.code === 'INVALID_MEDIA_KEY' ? 400
            : 404;
          res.writeHead(status, { ...mediaCors, 'X-Content-Type-Options': 'nosniff' });
          return res.end(status === 401 ? 'Unauthorized' : status === 403 ? 'Forbidden' : status === 400 ? 'Invalid media key' : 'Not found');
        }
      }

      // Archived Batch Trash thumbnails (read-only, strictly contained inside BatchTrashStore)
      if (req.method === 'GET' && pathname.startsWith('/trash-thumbs/') && batchTrash) {
        const rest = pathname.slice('/trash-thumbs/'.length);
        const parts = rest.split('/');
        if (parts.length !== 2) {
          res.writeHead(400, { 'X-Content-Type-Options': 'nosniff' });
          return res.end('Invalid path');
        }
        const [trashId, fileName] = parts;
        const abs = batchTrash.getThumbPath(trashId, fileName);
        if (!abs) {
          res.writeHead(404, { 'X-Content-Type-Options': 'nosniff' });
          return res.end('Not found');
        }
        const ext = path.extname(abs).toLowerCase();
        const mime = MIME_MAP[ext];
        if (!mime) {
          res.writeHead(404, { 'X-Content-Type-Options': 'nosniff' });
          return res.end('Not found');
        }
        const stream = fs.createReadStream(abs);
        stream.once('open', () => {
          if (res.headersSent) return;
          res.writeHead(200, {
            'Content-Type': mime,
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
          });
          stream.pipe(res);
        });
        stream.on('error', () => {
          if (!res.headersSent) {
            res.writeHead(404, { 'X-Content-Type-Options': 'nosniff' });
            res.end('Not found');
          } else {
            res.destroy();
          }
        });
        res.on('close', () => {
          if (!stream.destroyed) stream.destroy();
        });
        return;
      }

      // Static local art & thumbnails with CORS restricted to CardConjurer canvas
      if (req.method === 'GET' && (pathname.startsWith('/art/') || pathname.startsWith('/thumbs/'))) {
        const mediaCors = getMediaCorsHeaders(req);
        const isThumb = pathname.startsWith('/thumbs/');
        const rawName = pathname.slice(isThumb ? '/thumbs/'.length : '/art/'.length);
        if (!isSafeSingleSegmentName(rawName)) {
          res.writeHead(400, { ...mediaCors, 'X-Content-Type-Options': 'nosniff' });
          return res.end('Invalid filename');
        }
        const abs = isThumb ? store.safeThumbPath(rawName) : store.artFilePath(rawName);
        if (!abs) {
          res.writeHead(400, { ...mediaCors, 'X-Content-Type-Options': 'nosniff' });
          return res.end('Invalid filename');
        }
        const ext = path.extname(abs).toLowerCase();
        const mime = MIME_MAP[ext];
        if (!mime) {
          res.writeHead(404, { ...mediaCors, 'X-Content-Type-Options': 'nosniff' });
          return res.end('Not found');
        }
        const stream = fs.createReadStream(abs);

        stream.once('open', () => {
          if (res.headersSent) return;
          res.writeHead(200, {
            'Content-Type': mime,
            ...mediaCors,
            'Cache-Control': 'no-cache',
            'X-Content-Type-Options': 'nosniff',
          });
          stream.pipe(res);
        });

        stream.on('error', (err) => {
          const status = err && err.code === 'ENOENT' ? 404 : 500;
          if (!res.headersSent) {
            res.writeHead(status, { ...mediaCors, 'X-Content-Type-Options': 'nosniff' });
            res.end(status === 404 ? 'Not found' : 'Failed to read file');
          } else {
            res.destroy();
          }
        });

        res.on('close', () => {
          if (!stream.destroyed) stream.destroy();
        });
        return;
      }

      // All /api/* endpoints require the local secret token and reject browser cross-origin requests
      if (pathname.startsWith('/api/')) {
        if (req.headers.origin) {
          return sendJson(res, 403, { error: 'Browser cross-origin requests to the local API are not allowed.' });
        }
        const providedToken = extractRequestToken(req);
        if (!tokensMatch(secretToken, providedToken)) {
          return sendJson(res, 401, { error: 'Unauthorized. Provide a valid local API token from ~/.cardforge-studio.json.' });
        }
      }

      // Health
      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, {
          ok: true,
          app: 'CardForge Studio',
          port,
          libraryDir: store.rootDir,
        });
      }

      // Batches
      if (pathname === '/api/batches' && req.method === 'GET') {
        return sendJson(res, 200, { batches: store.listBatches() });
      }
      if (pathname === '/api/batches' && req.method === 'POST') {
        const body = await readBody(req, maxBodyBytes);
        const batch = store.createBatch(body);
        onLibraryChanged?.();
        return sendJson(res, 201, { batch });
      }
      const batchMatch = /^\/api\/batches\/([^/]+)$/.exec(pathname);
      if (batchMatch) {
        const id = batchMatch[1];
        if (req.method === 'PATCH') {
          const body = await readBody(req, maxBodyBytes);
          const batch = store.updateBatch(id, body);
          onLibraryChanged?.();
          return sendJson(res, 200, { batch });
        }
        if (req.method === 'DELETE') {
          const result = store.deleteBatch(id);
          onLibraryChanged?.();
          return sendJson(res, 200, result);
        }
      }

      // Cards
      if (pathname === '/api/cards' && req.method === 'GET') {
        const cards = store.listCards({
          batchId: urlObj.searchParams.get('batchId'),
          search: urlObj.searchParams.get('search'),
          style: urlObj.searchParams.get('style'),
          status: urlObj.searchParams.get('status'),
          sort: urlObj.searchParams.get('sort') || 'updated-desc',
        });
        return sendJson(res, 200, { cards });
      }
      if (pathname === '/api/cards' && req.method === 'POST') {
        const body = await readBody(req, maxBodyBytes);
        const rawItems = Array.isArray(body) ? body : [body];
        const items = rawItems.map(sanitizeCardHttpInput);
        const created = items.map((item) => store.createCard(item));
        onLibraryChanged?.();
        return sendJson(res, 201, Array.isArray(body) ? { cards: created } : { card: created[0] });
      }

      const cardActionMatch = /^\/api\/cards\/([^/]+)\/(open|duplicate)$/.exec(pathname);
      if (cardActionMatch && req.method === 'POST') {
        const [, id, action] = cardActionMatch;
        if (action === 'open') {
          const ok = await onOpenCard?.(id);
          return sendJson(res, ok ? 200 : 404, { opened: Boolean(ok), id });
        }
        if (action === 'duplicate') {
          const body = await readBody(req, maxBodyBytes);
          const card = store.duplicateCard(id, body.batchId || null);
          onLibraryChanged?.();
          return sendJson(res, 201, { card });
        }
      }

      const cardMatch = /^\/api\/cards\/([^/]+)$/.exec(pathname);
      if (cardMatch) {
        const id = cardMatch[1];
        if (req.method === 'GET') {
          const card = store.getCard(id);
          if (!card) return sendJson(res, 404, { error: 'Card not found' });
          return sendJson(res, 200, { card });
        }
        if (req.method === 'PATCH') {
          const body = sanitizeCardHttpInput(await readBody(req, maxBodyBytes));
          const card = store.updateCard(id, body);
          onLibraryChanged?.();
          return sendJson(res, 200, { card });
        }
        if (req.method === 'DELETE') {
          const result = store.deleteCard(id);
          onLibraryChanged?.();
          return sendJson(res, 200, result);
        }
      }

      // Import .cardconjurer JSON payload directly (no arbitrary disk path reads over HTTP)
      if (pathname === '/api/import' && req.method === 'POST') {
        const body = await readBody(req, maxBodyBytes);
        if (body.filePath !== undefined) {
          return sendJson(res, 400, { error: 'Importing by arbitrary disk filePath over HTTP is disabled. Send JSON data in the `data` field or use the desktop file picker.' });
        }
        const payload = body.data !== undefined ? body.data : body.cards;
        if (!payload || (typeof payload !== 'object')) {
          return sendJson(res, 400, { error: 'data (parsed .cardconjurer JSON object or array) is required' });
        }
        const cards = store.importCardConjurerData(payload, body.batchId || null);
        onLibraryChanged?.();
        return sendJson(res, 201, { cards });
      }

      return sendJson(res, 404, { error: `Unknown route: ${req.method} ${pathname}` });
    } catch (err) {
      const status = Number(err?.statusCode) || (
        /valid PNG, JPEG, WebP, or GIF|not accepted over HTTP|must be a JSON object/i.test(err?.message || '') ? 400 : 500
      );
      return sendJson(res, status, { error: err.message || String(err) });
    }
  });

  return new Promise((resolve, reject) => {
    server.on('error', (err) => {
      if (err.code === 'EADDRINUSE' && port === DEFAULT_PORT) {
        server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port, apiToken: secretToken }));
      } else {
        reject(err);
      }
    });
    server.listen(port, '127.0.0.1', () => {
      resolve({ server, port: server.address().port, apiToken: secretToken });
    });
  });
}

module.exports = { startLocalApi, DEFAULT_PORT, DEFAULT_MAX_BODY_BYTES };
