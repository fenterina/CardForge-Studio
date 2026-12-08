const fs = require('node:fs');
const path = require('node:path');

const MAX_ART_IMAGE_BYTES = 50 * 1024 * 1024; // 50 MB cap for single art upload

function detectImageFormat(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return { ext: '.png', contentType: 'image/png' };
  }

  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ext: '.jpg', contentType: 'image/jpeg' };
  }

  // WebP: RIFF....WEBP
  if (
    buffer[0] === 0x52 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x46 &&
    buffer[8] === 0x57 &&
    buffer[9] === 0x45 &&
    buffer[10] === 0x42 &&
    buffer[11] === 0x50
  ) {
    return { ext: '.webp', contentType: 'image/webp' };
  }

  // GIF87a / GIF89a
  if (
    buffer[0] === 0x47 &&
    buffer[1] === 0x49 &&
    buffer[2] === 0x46 &&
    buffer[3] === 0x38 &&
    (buffer[4] === 0x37 || buffer[4] === 0x39) &&
    buffer[5] === 0x61
  ) {
    return { ext: '.gif', contentType: 'image/gif' };
  }

  return null;
}

function parseValidatedImageDataUrl(dataUrl, { maxBytes = MAX_ART_IMAGE_BYTES } = {}) {
  const match = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=\s]+)$/i.exec(String(dataUrl || ''));
  if (!match) {
    throw new Error('Artwork must be a valid PNG, JPEG, WebP, or GIF image.');
  }
  const b64 = match[2].replace(/\s+/g, '');
  const approxBytes = Math.floor((b64.length * 3) / 4);
  if (approxBytes > maxBytes) {
    throw new Error('Artwork image exceeds maximum allowed size.');
  }
  const buffer = Buffer.from(b64, 'base64');
  if (buffer.length > maxBytes) {
    throw new Error('Artwork image exceeds maximum allowed size.');
  }
  const detected = detectImageFormat(buffer);
  if (!detected) {
    throw new Error('Artwork data is not a valid PNG, JPEG, WebP, or GIF image.');
  }
  return { buffer, ext: detected.ext, contentType: detected.contentType };
}

function readValidatedImageFile(sourcePath, { maxBytes = MAX_ART_IMAGE_BYTES } = {}) {
  if (typeof sourcePath !== 'string' || !sourcePath.trim()) {
    throw new Error('Artwork file path is required.');
  }
  const resolved = path.resolve(sourcePath);
  if (!fs.existsSync(resolved)) {
    throw new Error('Artwork file does not exist.');
  }
  const stat = fs.statSync(resolved);
  if (!stat.isFile()) {
    throw new Error('Artwork path must point to a regular image file.');
  }
  if (stat.size <= 0 || stat.size > maxBytes) {
    throw new Error('Artwork file is empty or exceeds maximum allowed size.');
  }
  const buffer = fs.readFileSync(resolved);
  const detected = detectImageFormat(buffer);
  if (!detected) {
    throw new Error('Selected file is not a valid PNG, JPEG, WebP, or GIF image.');
  }
  return { buffer, ext: detected.ext, contentType: detected.contentType, resolvedPath: resolved };
}

function isSafeSingleSegmentName(name) {
  if (typeof name !== 'string' || !name.trim()) return false;
  if (name.includes('\0') || name.includes('/') || name.includes('\\')) return false;
  if (name === '.' || name === '..') return false;
  return path.basename(name) === name;
}

function resolveContainedPath(baseDir, ...segments) {
  const root = path.resolve(baseDir);
  const target = path.resolve(root, ...segments);
  const rootWithSep = root.endsWith(path.sep) ? root : `${root}${path.sep}`;
  if (target === root || !target.startsWith(rootWithSep)) {
    throw new Error('Path escapes allowed directory.');
  }
  return target;
}

module.exports = {
  MAX_ART_IMAGE_BYTES,
  detectImageFormat,
  parseValidatedImageDataUrl,
  readValidatedImageFile,
  isSafeSingleSegmentName,
  resolveContainedPath,
};
