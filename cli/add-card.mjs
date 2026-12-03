#!/usr/bin/env node
/**
 * CardForge Studio CLI — Add cards or batches directly without a browser.
 * Works whether CardForge Studio is currently running (live updates via local API)
 * OR closed (writes straight to the local library directory on disk).
 *
 * Usage:
 *   node cli/add-card.mjs <card-or-array.json> [--batch "Batch Name"] [--open]
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { LibraryStore } = require('../src/main/libraryStore.js');

function readPointer() {
  const p = path.join(os.homedir(), '.cardforge-studio.json');
  if (fs.existsSync(p)) {
    try {
      return JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch {}
  }
  return {
    libraryDir: path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..', 'library'),
    apiUrl: 'http://127.0.0.1:47821',
  };
}

async function tryApi(apiUrl, method, route, body) {
  const res = await fetch(`${apiUrl}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(3000),
  });
  if (!res.ok) {
    throw new Error(`API ${res.status}: ${await res.text()}`);
  }
  return res.json();
}

async function main() {
  const args = process.argv.slice(2);
  if (!args[0]) {
    console.error('Usage: node cli/add-card.mjs <spec.json> [--batch "Batch Name"] [--open]');
    process.exit(1);
  }

  const inputPath = path.resolve(args[0]);
  const batchIdx = args.indexOf('--batch');
  const batchName = batchIdx !== -1 ? args[batchIdx + 1] : null;
  const shouldOpen = args.includes('--open');

  const raw = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
  const specs = Array.isArray(raw) ? raw : [raw];
  const ptr = readPointer();

  // Prefer live API if app is open
  let apiAlive = false;
  try {
    const h = await tryApi(ptr.apiUrl, 'GET', '/api/health');
    apiAlive = Boolean(h.ok);
  } catch {
    apiAlive = false;
  }

  if (apiAlive) {
    let batchId = null;
    if (batchName) {
      const { batches } = await tryApi(ptr.apiUrl, 'GET', '/api/batches');
      const found = batches.find((b) => b.name.toLowerCase() === batchName.toLowerCase());
      if (found) {
        batchId = found.id;
      } else {
        const { batch } = await tryApi(ptr.apiUrl, 'POST', '/api/batches', { name: batchName });
        batchId = batch.id;
      }
    }
    const payload = specs.map((s) => ({ ...s, ...(batchId ? { batchId } : {}) }));
    const res = await tryApi(ptr.apiUrl, 'POST', '/api/cards', payload);
    const created = res.cards || [res.card];
    console.log(`Added ${created.length} card(s) live to CardForge Studio (${ptr.apiUrl}):`);
    for (const c of created) console.log(`  - ${c.title} (${c.id})`);
    if (shouldOpen && created[0]) {
      await tryApi(ptr.apiUrl, 'POST', `/api/cards/${created[0].id}/open`);
      console.log(`Opened "${created[0].title}" in Studio Editor.`);
    }
    return;
  }

  // Offline fallback: write directly to disk library
  const store = new LibraryStore(ptr.libraryDir);
  let batchId = null;
  if (batchName) {
    const found = store.listBatches().find((b) => b.name.toLowerCase() === batchName.toLowerCase());
    batchId = found ? found.id : store.createBatch({ name: batchName }).id;
  }
  const created = specs.map((s) => store.createCard({ ...s, ...(batchId ? { batchId } : {}) }));
  console.log(`Added ${created.length} card(s) directly to disk library (${ptr.libraryDir}):`);
  for (const c of created) console.log(`  - ${c.title} (${c.id})`);
}

main().catch((err) => {
  console.error(err.message || err);
  process.exit(1);
});
