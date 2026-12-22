import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createModelConsole } from '../../services/model-console/console.mjs';
import { createCleanNumberTool } from './service.mjs';
import { createCleanNumberRouter } from './router.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

export async function startCleanNumberServer({ root = 'work', port = 4180, host = '127.0.0.1', modelConsole = null } = {}) {
  const consoleService = modelConsole || createModelConsole({ root, gatewayUrl: process.env.CORPUS_BASE_URL || 'http://127.0.0.1:8090/v1', model: process.env.CORPUS_MODEL || '' });
  const tool = createCleanNumberTool({ root, modelConsole: consoleService });
  const router = createCleanNumberRouter({ tool, root });
  const server = http.createServer(async (request, response) => {
    const url = new URL(request.url || '/', 'http://127.0.0.1');
    try {
      if (await router.handle(request, response, url)) return;
      if (await consoleService.handle(request, response, url)) return;
      if (url.pathname === '/api/health') {
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify({ ok: true, tool: 'clean-number', model: process.env.CORPUS_MODEL || '' })); return;
      }
      if (url.pathname === '/novel-encoding.js') {
        response.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        fs.createReadStream(path.join(here, 'clean-core', 'encoding.mjs')).pipe(response); return;
      }
      if (url.pathname === '/' || url.pathname === '/index.html') {
        response.setHeader('Content-Type', 'text/html; charset=utf-8');
        fs.createReadStream(path.join(here, 'ui', 'index.html')).pipe(response); return;
      }
      response.writeHead(404); response.end('not found');
    } catch (error) { response.writeHead(500, { 'Content-Type': 'application/json' }); response.end(JSON.stringify({ ok: false, error: error.message })); }
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, resolve); });
  return server;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = process.env.CORPUS_ROOT || 'work';
  const port = Number(process.env.PORT || 4180);
  startCleanNumberServer({ root, port }).then(() => console.log(`清洗编号工具：http://127.0.0.1:${port}`)).catch((error) => { console.error(error); process.exitCode = 1; });
}
