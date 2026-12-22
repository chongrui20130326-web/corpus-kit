import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { spawn } from 'node:child_process';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let defaultConsole = null;
export function setDefaultModelConsole(service) { defaultConsole = service; }
export function getDefaultModelConsole() { return defaultConsole; }

function requestUpstream(url, payload, apiKey, maxOutputTokens = 0, timeoutMs = 3600000) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const transport = target.protocol === 'https:' ? https : http;
    const body = JSON.stringify(payload);
    const req = transport.request(target, {
      method: 'POST', timeout: 0,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`, 'Content-Length': Buffer.byteLength(body) },
    }, (res) => {
      let raw = '';
      let content = '';
      let usage = null;
      let firstTokenMs = 0;
      const started = Date.now();
      if (payload.stream) {
        let buffer = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          raw += chunk; buffer += chunk;
          const lines = buffer.split('\n'); buffer = lines.pop() || '';
          for (const line of lines) {
            if (!line.trim().startsWith('data:')) continue;
            const value = line.trim().slice(5).trim();
            if (!value || value === '[DONE]') continue;
            let event; try { event = JSON.parse(value); } catch { continue; }
            const delta = event.choices?.[0]?.delta?.content || '';
            if (delta && !firstTokenMs) firstTokenMs = Date.now() - started;
            content += delta;
            if (event.usage) usage = event.usage;
            if (maxOutputTokens > 0 && content.length > maxOutputTokens * 1.7) {
              req.destroy(new Error('输出超限'));
              return;
            }
          }
        });
        res.on('end', () => resolve({ status: res.statusCode, body: { choices: [{ message: { content } }], usage }, firstTokenMs, raw }));
      } else {
        res.setEncoding('utf8');
        res.on('data', (chunk) => { raw += chunk; });
        res.on('end', () => {
          let json; try { json = JSON.parse(raw || '{}'); } catch { json = { error: { message: raw.slice(0, 300) } }; }
          resolve({ status: res.statusCode, body: json, raw });
        });
      }
      res.on('error', reject);
    });
    req.on('error', reject);
    req.setTimeout(timeoutMs, () => req.destroy(new Error('模型请求超时')));
    req.end(body);
  });
}

function sendJson(response, value, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

async function bodyJson(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

export function createModelConsole({ root = 'work', gatewayUrl = '', model = '', resolveConfig = null } = {}) {
  const logFile = path.resolve(root, '..', 'console-log.jsonl');
  const fullLogFile = path.resolve(root, '..', 'console-log-full.jsonl');
  const state = { enabled: true, inflight: [], running: null, last: null };
  try { state.last = JSON.parse(fs.readFileSync(logFile, 'utf8').trim().split('\n').pop()); } catch { /* 首次运行 */ }
  const config = () => {
    const dynamic = resolveConfig?.() || {};
    return {
      gatewayUrl: gatewayUrl || dynamic.gatewayBaseUrl || dynamic.baseUrl || process.env.CORPUS_BASE_URL || 'http://127.0.0.1:8090/v1',
      model: model || dynamic.model || process.env.CORPUS_MODEL || 'qwen3.5:9b-uncensored-q8_0_64K',
      apiKey: dynamic.apiKey || process.env.LOCALAI_API_KEY || 'local',
    };
  };
  const log = (row) => {
    state.last = row;
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      fs.appendFileSync(logFile, JSON.stringify(row) + '\n', 'utf8');
      fs.appendFileSync(fullLogFile, JSON.stringify(row) + '\n', 'utf8');
    } catch { /* 日志失败不影响调用 */ }
  };
  const modelsUrl = () => config().gatewayUrl.replace(/\/+$/, '') + '/models';
  const service = {
    state,
    async models() {
      const cfg = config();
      const response = await fetch(modelsUrl(), { headers: { Authorization: `Bearer ${cfg.apiKey}` }, signal: AbortSignal.timeout(6000) });
      if (!response.ok) throw new Error(`模型列表 HTTP ${response.status}`);
      const data = await response.json();
      return (data.data || []).map((item) => item.id);
    },
    async probeBusy() {
      if (!state.enabled) return { status: 503, busy: false };
      const cfg = config();
      try {
        const response = await fetch(`${cfg.gatewayUrl.replace(/\/+$/, '')}/chat/completions`, {
          method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
          body: JSON.stringify({ model: cfg.model, messages: [{ role: 'user', content: '1' }], max_tokens: 1, reasoning_effort: 'none' }),
          signal: AbortSignal.timeout(4000),
        });
        return { status: response.status, busy: response.status === 429 };
      } catch { return { status: 0, busy: false }; }
    },
    async chat(body = {}) {
      if (!state.enabled) throw new Error('模型服务已关闭：请在控制台点「启动模型服务」');
      const cfg = { ...config(), ...(body.connection || {}) };
      const selected = String(body.model || cfg.model);
      const prompt = String(body.prompt || '');
      const maxTokens = Number(body.maxTokens || process.env.CONSOLE_MAX_TOKENS || 32768);
      const outputLimit = Number(body.maxOutputTokens || process.env.CONSOLE_MAX_OUTPUT || 0);
      const id = 'C' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
      const entry = { id, runId: String(body.runId || ''), source: String(body.source || 'unknown'), model: selected, maxTokens, promptHead: prompt.slice(0, 2000), promptLen: prompt.length, startedAt: new Date().toISOString(), status: 'running' };
      state.inflight.push(entry);
      try {
        const payload = {
          model: selected, cache_prompt: Boolean(body.cachePrompt),
          messages: body.system ? [{ role: 'system', content: String(body.system) }, { role: 'user', content: prompt }] : [{ role: 'user', content: prompt }],
          stream: outputLimit > 0, ...(outputLimit > 0 ? { stream_options: { include_usage: true } } : {}),
          temperature: Number(body.temperature ?? 0.1),
          reasoning_effort: String(body.reasoningEffort || process.env.REASONING_EFFORT || 'none'),
          ...(body.json === false ? {} : { response_format: { type: 'json_object' } }),
          ...(maxTokens > 0 ? { max_tokens: maxTokens } : {}),
          ...(body.extraBody || {}),
        };
        let reply;
        for (let attempt = 0; attempt < 40; attempt += 1) {
          if (!state.enabled) throw new Error('模型服务已关闭：请在控制台点「启动模型服务」');
          reply = await requestUpstream(`${cfg.gatewayUrl.replace(/\/+$/, '')}/chat/completions`, payload, cfg.apiKey, outputLimit, Number(body.timeoutMs) || 3600000);
          if (reply.status !== 429 && reply.status !== 503) break;
          await sleep(8000);
        }
        if (reply.status < 200 || reply.status >= 300) throw new Error(String(reply.body?.error?.message || reply.body?.error || `HTTP ${reply.status}`));
        const content = String(reply.body?.choices?.[0]?.message?.content || '');
        const usage = reply.body?.usage || null;
        let cached = Math.max(Number(usage?.prompt_tokens_details?.cached_tokens ?? usage?.prompt_cache_hit_tokens ?? 0), Number(reply.body?.timings?.cache_n || 0));
        let promptN = usage?.prompt_tokens ? Math.max(0, Number(usage.prompt_tokens) - cached) : Number(reply.body?.timings?.prompt_n || 0);
        if (cfg.gatewayUrl.includes(':8090')) {
          try {
            const dash = await fetch(process.env.LOCALAI_DASHBOARD || 'http://127.0.0.1:8091/api/dashboard', { signal: AbortSignal.timeout(4000) }).then((r) => r.json());
            const list = Array.isArray(dash.activity) ? dash.activity : (dash.activity?.requests || dash.activity?.events || []);
            const last = list.filter((a) => a?.cache && typeof a.cache.hit_rate === 'number').sort((a, b) => (b.started_at_ms || 0) - (a.started_at_ms || 0))[0];
            if (last) {
              if (Number(last.first_token_ms) > 0) reply.firstTokenMs = Number(last.first_token_ms);
              if (Number(last.cache.cached_tokens) > cached) { cached = Number(last.cache.cached_tokens); promptN = Math.max(0, Number(last.usage?.input_tokens || last.cache.input_tokens || 0) - cached); }
            }
          } catch { /* 看板不可用时使用响应统计 */ }
        }
        const done = { ...entry, status: 'ok', http: reply.status, chars: content.length, cacheN: cached, promptN, hitRate: cached + promptN ? cached / (cached + promptN) : null, ttftMs: Number(reply.firstTokenMs || 0), usage, prompt, content, endedAt: new Date().toISOString(), ms: Date.now() - Date.parse(entry.startedAt) };
        log(done);
        return { ok: true, content, usage, model: selected, id };
      } catch (error) {
        log({ ...entry, status: 'error', error: error.message, endedAt: new Date().toISOString() });
        throw error;
      } finally { state.inflight = state.inflight.filter((item) => item.id !== id); }
    },
    async handle(request, response, url) {
      const route = url.pathname;
      if (!route.startsWith('/api/console/')) return false;
      if (route === '/api/console/state' && request.method === 'GET') {
        const cfg = config(); const last = state.last;
        sendJson(response, { called: Boolean(last || state.inflight.length), lastModel: last?.model || state.inflight[0]?.model || '', lastMaxTokens: last?.maxTokens || 0, lastCacheN: last?.cacheN ?? 0, lastPromptN: last?.promptN ?? 0, lastAt: last?.endedAt || '', lastSource: last?.source || '', model: cfg.model, maxTokens: Number(process.env.CONSOLE_MAX_TOKENS || 32768), running: state.running, inflight: state.inflight.length, enabled: state.enabled });
        return true;
      }
      if (route === '/api/console/logs' && request.method === 'GET') {
        const limit = Math.max(1, Math.min(1000, Number(url.searchParams.get('limit') || 100)));
        let rows = [];
        try { rows = fs.readFileSync(logFile, 'utf8').trim().split('\n').slice(-limit).map((line) => JSON.parse(line)); } catch { /* 空日志 */ }
        sendJson(response, { logs: rows, inflight: state.inflight }); return true;
      }
      if (route === '/api/console/models' && request.method === 'GET') {
        try { sendJson(response, { ok: true, models: await service.models() }); }
        catch (error) { sendJson(response, { ok: false, models: [], error: error.message }, 502); }
        return true;
      }
      if (route === '/api/console/start' && request.method === 'POST') {
        let ok = false;
        try { ok = (await fetch(modelsUrl(), { signal: AbortSignal.timeout(2000) })).ok; } catch { /* 再试启动 */ }
        const executable = process.env.LOCALAI_EXECUTABLE || resolveConfig?.()?.localAiExecutable || 'J:\\本地模型服务器\\dist\\LocalAI\\LocalAI.exe';
        if (!ok && fs.existsSync(executable)) {
          spawn(executable, [], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
          for (let i = 0; i < 40 && !ok; i += 1) { await sleep(1000); try { ok = (await fetch(modelsUrl(), { signal: AbortSignal.timeout(1500) })).ok; } catch { /* 等待 */ } }
        }
        state.enabled = true; state.running = ok;
        sendJson(response, { ok, running: ok }); return true;
      }
      if (route === '/api/console/stop' && request.method === 'POST') {
        state.enabled = false; state.running = false;
        sendJson(response, { ok: true, running: false, enabled: false, note: '控制台已关闭，所有功能将无法调用模型（LocalAI 不受影响）' }); return true;
      }
      if (route === '/api/console/chat' && request.method === 'POST') {
        try { sendJson(response, await service.chat(await bodyJson(request))); }
        catch (error) { sendJson(response, { ok: false, error: error.message }, state.enabled ? 502 : 503); }
        return true;
      }
      return false;
    },
  };
  return service;
}
