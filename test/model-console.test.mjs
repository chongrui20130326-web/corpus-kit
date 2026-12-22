import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import os from 'node:os';
import { createModelConsole, setDefaultModelConsole } from '../services/model-console/console.mjs';
import { createLlm } from '../services/model-console/providers.mjs';

test('model console is the gateway for a LocalAI chat request', async () => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-console-'));
  const requests = [];
  const gateway = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    requests.push({ url: req.url, body: JSON.parse(Buffer.concat(chunks).toString()) });
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: '模型结果' } }], usage: { total_tokens: 3 } }));
  });
  await new Promise((resolve) => gateway.listen(0, '127.0.0.1', resolve));
  try {
    const url = `http://127.0.0.1:${gateway.address().port}/v1`;
    const consoleService = createModelConsole({ root: path.join(temp, 'work'), gatewayUrl: url, model: 'local-test' });
    const result = await consoleService.chat({ prompt: '测试', source: 'test' });
    assert.equal(result.content, '模型结果');
    assert.equal(requests[0].url, '/v1/chat/completions');
    assert.equal(requests[0].body.model, 'local-test');
  } finally { await new Promise((resolve) => gateway.close(resolve)); fs.rmSync(temp, { recursive: true, force: true }); }
});

test('application features do not call LocalAI chat directly', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const files = ['app.mjs', 'tools/build-characters.mjs', 'tools/gen-scene-details.mjs'];
  for (const file of files) {
    const source = fs.readFileSync(path.join(root, file), 'utf8');
    assert.equal(source.includes("fetch('http://127.0.0.1:8090/v1/chat/completions'"), false, file);
  }
});

test('stopping model console blocks pipeline provider requests', async () => {
  const service = createModelConsole();
  service.state.enabled = false;
  setDefaultModelConsole(service);
  try {
    await assert.rejects(createLlm({ model: 'test' }).chat({ prompt: 'blocked' }), /模型服务已关闭/);
  } finally { setDefaultModelConsole(null); }
});

test('provider adapter remains available inside model console', async () => {
  const gateway = http.createServer(async (req, res) => {
    for await (const _chunk of req) { /* drain */ }
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }));
  });
  await new Promise((resolve) => gateway.listen(0, '127.0.0.1', resolve));
  try {
    const llm = createLlm({ baseUrl: `http://127.0.0.1:${gateway.address().port}/v1`, model: 'local-test', jsonMode: false });
    assert.equal((await llm.chat({ prompt: '测试' })).text, '{"ok":true}');
  } finally { await new Promise((resolve) => gateway.close(resolve)); }
});
