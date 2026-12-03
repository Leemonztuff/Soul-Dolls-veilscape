#!/usr/bin/env node
// Downloads the curated Wesnoth terrain tiles into public/assets/terrain/wesnoth.
//
// Usage: node scripts/fetch-wesnoth-tiles.mjs [--force] [--concurrency=8]
//
// The files are GPL v2+; run this once after cloning (or when the manifest
// changes) and commit the downloaded art. The runtime never hits the network.

import { mkdir, writeFile, access, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  collectWesnothTiles,
  WESNOTH_SOURCE_ROOT,
} from '../src/world/wesnothTiles.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..');
const OUT = join(ROOT, 'public/assets/terrain/wesnoth');
const args = new Set(process.argv.slice(2));
const force = args.has('--force');
const concurrencyArg = process.argv.find((a) => a.startsWith('--concurrency='));
const concurrency = Math.max(1, parseInt(concurrencyArg?.split('=')[1] ?? '8', 10) || 8);

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function pngSize(buffer) {
  if (buffer.length < 24 || !buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) };
}

async function exists(path) {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function download(relativePath) {
  const target = join(OUT, relativePath);
  if (!force && await exists(target)) {
    const existing = await readFile(target);
    if (pngSize(existing)) return { relativePath, skipped: true };
  }

  const url = WESNOTH_SOURCE_ROOT + relativePath;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${url}`);
  const buffer = Buffer.from(await res.arrayBuffer());
  const size = pngSize(buffer);
  if (!size) throw new Error(`Not a PNG: ${url}`);
  if (size.width !== 72 || size.height !== 72) {
    throw new Error(`Unexpected tile size ${size.width}x${size.height}: ${url}`);
  }
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, buffer);
  return { relativePath, skipped: false, bytes: buffer.length };
}

const paths = collectWesnothTiles();
console.log(`Fetching ${paths.length} Wesnoth terrain tiles into ${OUT}`);

let next = 0;
let downloaded = 0;
let skipped = 0;
let bytes = 0;
const failures = [];

async function worker() {
  while (next < paths.length) {
    const path = paths[next++];
    try {
      const result = await download(path);
      if (result.skipped) skipped++;
      else {
        downloaded++;
        bytes += result.bytes ?? 0;
      }
    } catch (err) {
      failures.push({ path, message: err.message });
    }
  }
}

await Promise.all(Array.from({ length: concurrency }, () => worker()));

if (failures.length) {
  console.error(`\n${failures.length} tile(s) failed:`);
  for (const failure of failures) console.error(`  ${failure.path}: ${failure.message}`);
  process.exitCode = 1;
} else {
  console.log(`Done. ${downloaded} downloaded, ${skipped} already present, ${(bytes / 1024).toFixed(0)} KiB.`);
}
