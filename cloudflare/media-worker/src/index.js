// CardForge Studio — Cloudflare R2 Authenticated Media Proxy Worker
// Verifies Space membership / edit rights against Supabase RLS RPCs using the caller's JWT.
// Zero R2 credentials are ever shipped inside the desktop app.

const ALLOWED_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);

const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB per asset
const KEY_PATTERN = /^spaces\/([0-9a-f-]{36})\/(art|thumbs)\/([A-Za-z0-9._-]+)$/;

function corsHeaders() {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  };
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', ...corsHeaders() },
  });
}

async function authorizeSpace(env, bearerToken, spaceId, requireEdit) {
  const rpc = requireEdit ? 'can_edit_space' : 'is_space_member';
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${rpc}`, {
    method: 'POST',
    headers: {
      apikey: env.SUPABASE_PUBLISHABLE_KEY,
      Authorization: bearerToken,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ p_space_id: spaceId }),
  });
  if (!res.ok) return false;
  const allowed = await res.json();
  return allowed === true;
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }

    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return jsonResponse({ ok: true, service: 'cardforge-media' });
    }

    if (!url.pathname.startsWith('/media/')) {
      return jsonResponse({ error: 'Not found' }, 404);
    }

    const objectKey = decodeURIComponent(url.pathname.slice('/media/'.length));
    const match = KEY_PATTERN.exec(objectKey);
    if (!match) {
      return jsonResponse({ error: 'Invalid media key' }, 400);
    }

    const [, spaceId] = match;
    const authHeader = request.headers.get('Authorization') || '';
    if (!authHeader.startsWith('Bearer ')) {
      return jsonResponse({ error: 'Missing Authorization header' }, 401);
    }

    const isWrite = request.method === 'PUT' || request.method === 'DELETE';
    const authorized = await authorizeSpace(env, authHeader, spaceId, isWrite);
    if (!authorized) {
      return jsonResponse({ error: 'Forbidden' }, 403);
    }

    if (request.method === 'GET') {
      const obj = await env.MEDIA_BUCKET.get(objectKey);
      if (!obj) {
        return jsonResponse({ error: 'Media not found' }, 404);
      }
      const headers = new Headers(corsHeaders());
      obj.writeHttpMetadata(headers);
      headers.set('ETag', obj.httpEtag);
      headers.set('Cache-Control', 'private, max-age=31536000, immutable');
      return new Response(obj.body, { status: 200, headers });
    }

    if (request.method === 'PUT') {
      const contentType = (request.headers.get('Content-Type') || '').split(';')[0].trim().toLowerCase();
      if (!ALLOWED_TYPES.has(contentType)) {
        return jsonResponse({ error: 'Unsupported media type' }, 415);
      }
      const contentLength = Number(request.headers.get('Content-Length') || 0);
      if (contentLength > MAX_UPLOAD_BYTES) {
        return jsonResponse({ error: 'File exceeds 15 MB limit' }, 413);
      }
      const bytes = await request.arrayBuffer();
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_UPLOAD_BYTES) {
        return jsonResponse({ error: 'Invalid file size' }, 400);
      }
      await env.MEDIA_BUCKET.put(objectKey, bytes, {
        httpMetadata: { contentType },
      });
      return jsonResponse({ ok: true, key: objectKey, bytes: bytes.byteLength }, 200);
    }

    if (request.method === 'DELETE') {
      await env.MEDIA_BUCKET.delete(objectKey);
      return jsonResponse({ ok: true, deleted: objectKey }, 200);
    }

    return jsonResponse({ error: 'Method not allowed' }, 405);
  },
};
