import { startCleanNumberServer } from './server.mjs';

function sendJson(response, value, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

export function createCleanNumberManager({ root = 'work', port = 4180, host = '127.0.0.1', modelConsole = null } = {}) {
  let server = null;
  const close = async () => {
    if (!server) return;
    const current = server; server = null;
    await new Promise((resolve) => current.close(resolve));
  };
  const ensure = async () => {
    if (server?.listening) return { ok: true, url: `http://${host}:${server.address().port}`, started: false };
    server = await startCleanNumberServer({ root, port, host, modelConsole });
    return { ok: true, url: `http://${host}:${server.address().port}`, started: true, model: process.env.CORPUS_MODEL || '' };
  };
  return {
    ensure,
    close,
    async restart() { await close(); return ensure(); },
    async handle(request, response, url) {
      if (request.method !== 'POST') return false;
      try {
        if (url.pathname === '/api/clean/ensure') { sendJson(response, await ensure()); return true; }
        if (url.pathname === '/api/clean/restart') { sendJson(response, await this.restart()); return true; }
      } catch (error) { sendJson(response, { ok: false, error: error.message }, 500); return true; }
      return false;
    },
  };
}
