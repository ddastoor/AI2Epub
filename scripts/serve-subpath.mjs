#!/usr/bin/env node
/**
 * Serves dist/ mounted cleanly under a GitHub Pages repository subpath (e.g., /AI2Epub/)
 * so headless browser tests verify zero broken root-relative asset paths.
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '..');
const distDir = path.join(repoRoot, 'dist');

const args = process.argv.slice(2);
const portIdx = args.indexOf('--port');
const subpathIdx = args.indexOf('--subpath');
const port = portIdx >= 0 ? Number(args[portIdx + 1]) : 4178;
let subpath = subpathIdx >= 0 ? args[subpathIdx + 1] : '/AI2Epub/';
if (!subpath.startsWith('/')) subpath = `/${subpath}`;
if (!subpath.endsWith('/')) subpath = `${subpath}/`;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.epub': 'application/epub+zip',
};

const server = http.createServer((req, res) => {
  const rawUrl = (req.url || '/').split('?')[0];

  if (rawUrl === '/' || rawUrl === subpath.slice(0, -1)) {
    res.writeHead(302, { Location: subpath });
    res.end();
    return;
  }

  if (!rawUrl.startsWith(subpath)) {
    // Intentionally 404 anything requested at root "/" so broken root-relative asset paths fail loudly in tests!
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(`Not Found outside mounted subpath ${subpath}: ${rawUrl}`);
    return;
  }

  const relPath = decodeURIComponent(rawUrl.slice(subpath.length));
  const candidate = path.resolve(distDir, relPath || 'index.html');
  if (!candidate.startsWith(distDir)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }

  let filePath = candidate;
  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    if (path.extname(relPath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end(`Asset not found: ${relPath}`);
      return;
    }
    filePath = path.join(distDir, 'index.html');
  }

  const ext = path.extname(filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME[ext] || 'application/octet-stream',
    'Cache-Control': 'no-cache',
  });
  fs.createReadStream(filePath).pipe(res);
});

server.listen(port, '127.0.0.1', () => {
  console.log(`Serving ${distDir} at http://127.0.0.1:${port}${subpath}`);
});
