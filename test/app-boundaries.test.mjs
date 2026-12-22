import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startApp } from '../app.mjs';
import { startFrontend } from '../ui/frontend-server.mjs';

test('main app delegates model routes to the model console boundary', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-app-'));
  let called = 0;
  const modelConsole = { async handle(_request, response, url) { if (url.pathname !== '/api/console/state') return false; called += 1; response.setHeader('Content-Type', 'application/json'); response.end(JSON.stringify({ boundary: true })); return true; } };
  const app = await startApp({ root, port: 0, modelConsole });
  try {
    const response = await fetch(`http://127.0.0.1:${app.server.address().port}/api/console/state`);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).boundary, true);
    assert.equal(called, 1);
  } finally { await new Promise((resolve) => app.server.close(resolve)); fs.rmSync(root, { recursive: true, force: true }); }
});

test('independent frontend serves the UI and forwards API requests', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-frontend-'));
  const backend = await startApp({ root, port: 0 });
  const frontend = await startFrontend({ port: 0, apiBaseUrl: `http://127.0.0.1:${backend.server.address().port}` });
  const base = `http://127.0.0.1:${frontend.address().port}`;
  try {
    assert.match(await fetch(base).then((r) => r.text()), /Prompt 控制台/);
    const decoder = await fetch(base + '/novel-encoding.js');
    assert.equal(decoder.status, 200);
    assert.match(decoder.headers.get('content-type'), /javascript/);
    assert.match(await decoder.text(), /export function decodeNovel/);
    assert.equal((await fetch(`http://127.0.0.1:${backend.server.address().port}/novel-encoding.js`)).status, 200);
    assert.deepEqual(await fetch(base + '/api/books').then((r) => r.json()), []);
  } finally { await new Promise((resolve) => frontend.close(resolve)); await new Promise((resolve) => backend.server.close(resolve)); fs.rmSync(root, { recursive: true, force: true }); }
});

test('main app registers a prompt file and exposes it through existing item API', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-app-'));
  const app = await startApp({ root, port: 0 });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  try {
    const saved = await fetch(`${base}/api/prompts/register`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: 'scene-custom', feature: 'segment', title: '切分子页', create: true, text: '切分 {{正文}}' }) });
    assert.equal(saved.status, 200);
    const item = await fetch(`${base}/api/prompts/item?id=scene-custom`).then((response) => response.json());
    assert.equal(item.text, '切分 {{正文}}');
  } finally { await new Promise((resolve) => app.server.close(resolve)); fs.rmSync(root, { recursive: true, force: true }); }
});

test('main app delegates numbering to the independent clean-number tool', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-app-'));
  let called = 0;
  const cleanNumberTool = { number() { called += 1; return { ok: true, numbered: 'tool-output' }; } };
  const app = await startApp({ root, port: 0, cleanNumberTool });
  try {
    const response = await fetch(`http://127.0.0.1:${app.server.address().port}/api/number/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal((await response.json()).numbered, 'tool-output');
    assert.equal(called, 1);
  } finally { await new Promise((resolve) => app.server.close(resolve)); fs.rmSync(root, { recursive: true, force: true }); }
});
