import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const assets = new Set(['index.html', 'app.js', 'style.css', 'log.html', 'log.js']);
const mime = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

export async function startFrontend({ port = 4172, host = '127.0.0.1', apiBaseUrl = 'http://127.0.0.1:4173' } = {}) {
  const upstream = new URL(apiBaseUrl);
  const server = http.createServer((request, response) => {
    const url = new URL(request.url || '/', 'http://localhost');
    if (url.pathname.startsWith('/api/')) {
      const target = new URL(request.url, upstream);
      const proxy = (target.protocol === 'https:' ? https : http).request(target, { method: request.method, headers: { ...request.headers, host: target.host } }, (incoming) => {
        response.writeHead(incoming.statusCode, incoming.headers); incoming.pipe(response);
      });
      proxy.on('error', (error) => { if (!response.headersSent) response.writeHead(502, { 'Content-Type': 'application/json' }); response.end(JSON.stringify({ error: '后端连接失败：' + error.message })); });
      request.pipe(proxy); return;
    }
    const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (url.pathname === '/novel-encoding.js') {
      response.setHeader('Content-Type', mime['.js']);
      fs.createReadStream(path.join(here, '..', 'tools', 'clean-number', 'clean-core', 'encoding.mjs')).pipe(response); return;
    }
    if (!assets.has(name)) { response.writeHead(404); response.end('not found'); return; }
    response.setHeader('Content-Type', mime[path.extname(name)] || 'application/octet-stream');
    fs.createReadStream(path.join(here, name)).pipe(response);
  });
  server.requestTimeout = 0;
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, resolve); });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.FRONTEND_PORT || 4172);
  startFrontend({ port, apiBaseUrl: process.env.API_BASE_URL || 'http://127.0.0.1:4173' }).then(() => console.log(`前端：http://127.0.0.1:${port}`)).catch((error) => { console.error(error); process.exitCode = 1; });
}
