const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { URL } = require('node:url');

const DEFAULT_PORT = 47821;

const MIME_MAP = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.gif': 'image/gif',
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      if (chunks.length === 0) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch (err) {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, data) {
  const payload = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Cache-Control': 'no-store',
  });
  res.end(payload);
}

function startLocalApi({ store, cloudSync = null, onLibraryChanged, onOpenCard, port = DEFAULT_PORT }) {
  const server = http.createServer(async (req, res) => {
    try {
      if (req.method === 'OPTIONS') {
        res.writeHead(204, {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, POST, PATCH, DELETE, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type',
        });
        return res.end();
      }

      const urlObj = new URL(req.url, `http://127.0.0.1:${port}`);
      const pathname = decodeURIComponent(urlObj.pathname);

      // Cached Cloud Shared Space media (Cloudflare R2 or Supabase Storage) with CORS for CardConjurer
      if (req.method === 'GET' && pathname.startsWith('/cloud-media/') && cloudSync) {
        const objectKey = pathname.slice('/cloud-media/'.length).replace(/^\/+/, '');
        if (!objectKey || objectKey.includes('..')) {
          res.writeHead(400, { 'Access-Control-Allow-Origin': '*' });
          return res.end('Invalid media key');
        }
        try {
          const abs = await cloudSync.ensureMediaCached(objectKey);
          const ext = path.extname(abs).toLowerCase();
          const stream = fs.createReadStream(abs);
          stream.once('open', () => {
            if (res.headersSent) return;
            res.writeHead(200, {
              'Content-Type': MIME_MAP[ext] || 'application/octet-stream',
              'Access-Control-Allow-Origin': '*',
              'Cache-Control': 'private, max-age=31536000, immutable',
            });
            stream.pipe(res);
          });
          stream.on('error', () => {
            if (!res.headersSent) {
              res.writeHead(404, { 'Access-Control-Allow-Origin': '*' });
              res.end('Not found');
            } else {
              res.destroy();
            }
          });
          res.on('close', () => {
            if (!stream.destroyed) stream.destroy();
          });
          return;
        } catch {
          res.writeHead(404, { 'Access-Control-Allow-Origin': '*' });
          return res.end('Not found');
        }
      }

      // Static local art & thumbnails with CORS enabled for CardConjurer canvas
      if (req.method === 'GET' && (pathname.startsWith('/art/') || pathname.startsWith('/thumbs/'))) {
        const isThumb = pathname.startsWith('/thumbs/');
        const fname = path.basename(pathname);
        const abs = isThumb ? path.join(store.thumbsDir, fname) : store.artFilePath(fname);
        const ext = path.extname(abs).toLowerCase();
        const stream = fs.createReadStream(abs);

        stream.once('open', () => {
          if (res.headersSent) return;
          res.writeHead(200, {
            'Content-Type': MIME_MAP[ext] || 'application/octet-stream',
            'Access-Control-Allow-Origin': '*',
            'Cache-Control': 'no-cache',
          });
          stream.pipe(res);
        });

        stream.on('error', (err) => {
          const status = err && err.code === 'ENOENT' ? 404 : 500;
          if (!res.headersSent) {
            res.writeHead(status, { 'Access-Control-Allow-Origin': '*' });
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
        const body = await readBody(req);
        const batch = store.createBatch(body);
        onLibraryChanged?.();
        return sendJson(res, 201, { batch });
      }
      const batchMatch = /^\/api\/batches\/([^/]+)$/.exec(pathname);
      if (batchMatch) {
        const id = batchMatch[1];
        if (req.method === 'PATCH') {
          const body = await readBody(req);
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
        const body = await readBody(req);
        const items = Array.isArray(body) ? body : [body];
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
          const body = await readBody(req);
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
          const body = await readBody(req);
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

      // Import .cardconjurer file from disk path
      if (pathname === '/api/import' && req.method === 'POST') {
        const body = await readBody(req);
        if (!body.filePath || !fs.existsSync(body.filePath)) {
          return sendJson(res, 400, { error: 'filePath is required and must exist' });
        }
        const cards = store.importCardConjurerFile(body.filePath, body.batchId || null);
        onLibraryChanged?.();
        return sendJson(res, 201, { cards });
      }

      return sendJson(res, 404, { error: `Unknown route: ${req.method} ${pathname}` });
    } catch (err) {
      return sendJson(res, 500, { error: err.message || String(err) });
    }
  });

  return new Promise((resolve, reject) => {
    server.on('error', (err) => {
      if (err.code === 'EADDRINUSE' && port === DEFAULT_PORT) {
        server.listen(0, '127.0.0.1', () => resolve({ server, port: server.address().port }));
      } else {
        reject(err);
      }
    });
    server.listen(port, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

module.exports = { startLocalApi, DEFAULT_PORT };
