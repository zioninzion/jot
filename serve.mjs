#!/usr/bin/env node
// Tiny static server for dist/ + live ~/.abbrev.vim at /abbrev.vim. No dependencies.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ABBREV } from './abbrev-path.mjs';

const ROOT = join(fileURLToPath(new URL('.', import.meta.url)), 'dist');
const PORT = +process.env.PORT || 4747;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  try {
    if (path === '/abbrev.vim') {
      const body = await readFile(ABBREV).catch(() => ''); // not everyone has one
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-cache' });
      return res.end(body);
    }
    let file = normalize(join(ROOT, path));
    if (!file.startsWith(ROOT)) throw 0;
    if ((await stat(file).catch(() => null))?.isDirectory()) file = join(file, 'index.html');
    const body = await readFile(file);
    const immutable = path.startsWith('/assets/');
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache' });
    res.end(body);
  } catch {
    res.writeHead(404); res.end('not found');
  }
}).listen(PORT, '127.0.0.1', () => console.log(`jot → http://localhost:${PORT}`));
