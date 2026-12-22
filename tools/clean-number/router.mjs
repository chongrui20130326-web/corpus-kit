import fs from 'node:fs';
import path from 'node:path';
import { readCleanReference, saveCleanReference } from './format.mjs';

function sendJson(response, value, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

async function bodyJson(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

export function createCleanNumberRouter({ tool, root = 'work' }) {
  const lastFile = path.resolve(root, '.config', 'last-clean.json');
  return {
    async handle(request, response, url) {
      const route = url.pathname;
      if (!['/api/clean/run', '/api/clean/number', '/api/clean/reference', '/api/number/run', '/api/number/import'].includes(route)) return false;
      try {
        if (route === '/api/clean/reference' && request.method === 'GET') { sendJson(response, { ok: true, reference: readCleanReference(root) }); return true; }
        if (route === '/api/clean/reference' && request.method === 'POST') {
          const body = await bodyJson(request); const reference = String(body.reference || '').slice(0, 2000);
          saveCleanReference(reference, root); sendJson(response, { ok: true, reference }); return true;
        }
        if (route === '/api/clean/run' && request.method === 'POST') {
          const result = await tool.clean(await bodyJson(request));
          fs.mkdirSync(path.dirname(lastFile), { recursive: true });
          fs.writeFileSync(lastFile, JSON.stringify({ at: new Date().toISOString(), name: result.name, text: result.text, cleanDoc: result.cleanDoc }), 'utf8');
          sendJson(response, result); return true;
        }
        if (route === '/api/clean/number' && request.method === 'POST') {
          if (!fs.existsSync(lastFile)) { sendJson(response, { error: '还没有清洗结果' }, 400); return true; }
          const last = JSON.parse(fs.readFileSync(lastFile, 'utf8'));
          sendJson(response, tool.number({ name: last.name, content: last.text, cleanDoc: last.cleanDoc })); return true;
        }
        if (route === '/api/number/run' && request.method === 'POST') { sendJson(response, tool.number(await bodyJson(request))); return true; }
        if (route === '/api/number/import' && request.method === 'POST') { sendJson(response, tool.importNumbered(await bodyJson(request))); return true; }
        return false;
      } catch (error) { sendJson(response, { ok: false, error: error.message }, 400); return true; }
    },
  };
}
