// Serves the built app the way GitHub Pages does (gzip for text, byte ranges for the archives), at a fixed
// network speed, and counts what each page load downloads.
//
// The speed is set here rather than in the browser's developer tools so that a phone on the same Wi-Fi gets it
// too, and so that two runs differ by the code and not by the day's network.
import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { gzipSync } from 'node:zlib';

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2',
};
const GZIPPED = new Set(['.html', '.js', '.mjs', '.css', '.json']);
const BENCH_DIR = import.meta.dirname;
const wait = (ms) => new Promise((done) => setTimeout(done, ms));

/**
 * @param {object} options
 * @param {string} options.dist        the built app
 * @param {string} options.data        map data, served under /data/ (the build need not hold a copy)
 * @param {number} [options.latencyMs] added before every answer
 * @param {number} [options.mbps]      line speed shared by all downloads; 0 for no limit
 * @param {(url: string) => boolean} [options.refuse] answer 404 to these (the render check's own test)
 * @param {(n: number) => string} [options.etag] the version tag of the n-th answer from an archive (GitHub's servers disagree on it)
 * @param {(result: object) => void} [options.onResult] a phone handed in its numbers
 */
export function startServer({ dist, data, latencyMs = 0, mbps = 0, refuse = () => false, etag, onResult = () => {}, port = 0, host = '127.0.0.1' }) {
  const log = [];
  const zipped = new Map();
  let lineFreeAt = 0;
  let archiveAnswers = 0;

  /** Wait for this many bytes' turn on the shared line. */
  const line = async (bytes) => {
    if (!mbps) return;
    const now = performance.now();
    lineFreeAt = Math.max(now, lineFreeAt) + (bytes * 8) / (mbps * 1000);
    if (lineFreeAt > now + 1) await wait(lineFreeAt - now);
  };

  const locate = (path) => {
    const inside = (root, rest) => {
      const full = resolve(root, normalize(rest).replace(/^[/\\]+/, ''));
      return full.startsWith(resolve(root) + sep) && existsSync(full) && statSync(full).isFile() ? full : null;
    };
    if (path.startsWith('/data/')) return inside(data, path.slice(6));
    if (path.startsWith('/__bench/')) return inside(BENCH_DIR, path.slice(9));
    return inside(dist, path === '/' ? 'index.html' : path);
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://bench');
    if (req.method === 'POST' && url.pathname === '/__bench/result') {
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 1e6) return void res.writeHead(413).end();
      }
      try {
        onResult(JSON.parse(body));
        res.writeHead(204).end();
      } catch {
        res.writeHead(400).end();
      }
      return;
    }
    if (url.pathname === '/__bench/log') {
      return void res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' }).end(JSON.stringify(log));
    }
    const own = url.pathname.startsWith('/__bench/');
    const path = decodeURIComponent(url.pathname);
    const file = refuse(path) ? null : locate(path);
    if (!own) await wait(latencyMs);
    if (!file) {
      if (!own) log.push({ at: Date.now(), path, bytes: 0, status: 404 });
      return void res.writeHead(404, { 'content-type': 'text/plain' }).end('not found');
    }

    const ext = extname(file);
    const headers = { 'content-type': TYPES[ext] ?? 'application/octet-stream', 'cache-control': 'max-age=600', 'accept-ranges': 'bytes' };
    const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
    let status = 200;
    let body;
    if (range && !GZIPPED.has(ext)) {
      const size = statSync(file).size;
      const start = Number(range[1]);
      const end = Math.min(size - 1, range[2] ? Number(range[2]) : size - 1);
      if (start > end) return void res.writeHead(416, { 'content-range': `bytes */${size}` }).end();
      const parts = [];
      for await (const part of createReadStream(file, { start, end })) parts.push(part);
      body = Buffer.concat(parts);
      headers['content-range'] = `bytes ${start}-${end}/${size}`;
      status = 206;
      if (etag && ext === '.pmtiles') headers.etag = etag(archiveAnswers++);
    } else {
      body = readFileSync(file);
      if (ext === '.html' && url.searchParams.has('bench')) {
        // The benchmark is added to the page here, so nothing of it is in the published app. The meter must
        // run before the map asks for its WebGL context, so it is a plain script at the top of the head.
        const meter = url.searchParams.has('meter') ? '<script src="/__bench/gl-meter.js"></script>' : '';
        body = Buffer.from(body.toString('utf8').replace('<head>', `<head>${meter}<script type="module" src="/__bench/client.mjs"></script>`));
      } else if (GZIPPED.has(ext)) {
        if (!zipped.has(file)) zipped.set(file, gzipSync(body, { level: 6 }));
        body = zipped.get(file);
        headers['content-encoding'] = 'gzip';
      }
    }
    if (!own) {
      log.push({ at: Date.now(), path, bytes: body.length, status });
      await line(body.length);
    }
    if (res.destroyed) return;
    headers['content-length'] = body.length;
    res.writeHead(status, headers).end(body);
  });
  return new Promise((done, fail) => {
    server.once('error', fail);
    server.listen(port, host, () => done({ server, log, port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } }));
  });
}

export const paths = { dist: join(BENCH_DIR, '..', 'dist'), data: join(BENCH_DIR, '..', 'public', 'data') };

/** Stop with the command that is missing, not with a blank map. */
export function requireBuild() {
  if (!existsSync(join(paths.dist, 'index.html'))) throw new Error('No build in dist/. Run: npm run build');
  if (!existsSync(join(paths.data, 'buildings.pmtiles'))) throw new Error('No map data in public/data. Run: npm run data:pull');
}
