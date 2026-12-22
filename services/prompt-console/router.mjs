import { createPromptRegistry } from './registry.mjs';
import { TEMPLATES, PROMPT_META, listPrompts, getTemplate, saveTemplate } from '../../core/prompt-templates.mjs';

function sendJson(response, value, status = 200) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  response.end(JSON.stringify(value));
}

async function bodyJson(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

export function createPromptConsole({ root = 'work', modelConsole } = {}) {
  const registry = createPromptRegistry({ root, knownParents: Object.keys(TEMPLATES) });
  return {
    registry,
    async handle(request, response, url) {
      if (!url.pathname.startsWith('/api/prompts/')) return false;
      try {
        const route = url.pathname;
        if (route === '/api/prompts/list' && request.method === 'GET') {
          const registered = registry.list().map((item) => ({ ...item, group: item.parentId ? '子 Prompt' : '自定义 Prompt', tab: item.feature, placeholders: [], note: item.parentId ? `子页：${item.parentId}` : '文件 Prompt', customized: true, length: registry.read(item.id).length }));
          sendJson(response, { prompts: [...listPrompts().filter((item) => !registered.some((r) => r.id === item.id)), ...registered] }); return true;
        }
        if (route === '/api/prompts/item' && request.method === 'GET') {
          const id = String(url.searchParams.get('id') || '');
          const entry = registry.get(id);
          sendJson(response, entry ? { id, text: registry.read(id), defaultText: TEMPLATES[id] || '', meta: { ...entry, title: entry.title, parentId: entry.parentId, feature: entry.feature } } : { id, text: getTemplate(id), defaultText: TEMPLATES[id] || '', meta: PROMPT_META[id] || {} }); return true;
        }
        if (route === '/api/prompts/save' && request.method === 'POST') {
          const body = await bodyJson(request); const id = String(body.id || '');
          if (registry.get(id)) registry.save(id, String(body.text || '')); else saveTemplate(id, String(body.text || ''));
          sendJson(response, { ok: true }); return true;
        }
        if (route === '/api/prompts/reset' && request.method === 'POST') {
          const body = await bodyJson(request); const id = String(body.id || '');
          if (registry.get(id)) registry.save(id, TEMPLATES[id] || ''); else saveTemplate(id, '');
          sendJson(response, { ok: true }); return true;
        }
        if (route === '/api/prompts/register' && request.method === 'POST') {
          const item = registry.register(await bodyJson(request)); sendJson(response, { ok: true, item }); return true;
        }
        if (route === '/api/prompts/unregister' && request.method === 'POST') {
          const body = await bodyJson(request); registry.remove(String(body.id || '')); sendJson(response, { ok: true }); return true;
        }
        if (route === '/api/prompts/sequence' && request.method === 'GET') {
          const feature = String(url.searchParams.get('feature') || ''); sendJson(response, { feature, prompts: registry.sequence(feature) }); return true;
        }
        if (route === '/api/prompts/execute' && request.method === 'POST') {
          const body = await bodyJson(request);
          const feature = String(body.feature || '');
          const chat = (input) => modelConsole.chat({ ...input, ...(body.model ? { model: body.model } : {}) });
          let result;
          if (registry.sequence(feature).length) result = await registry.execute(feature, body.vars || {}, chat);
          else {
            const items = Object.entries(PROMPT_META).filter(([, meta]) => meta.tab === feature && meta.order > 0).sort((a, b) => a[1].order - b[1].order);
            if (!items.length) throw new Error('当前功能没有可执行 Prompt');
            let previous = ''; const steps = [];
            for (const [id] of items) {
              const vars = { ...(body.vars || {}), 上一步输出: previous };
              const prompt = getTemplate(id).replace(/\{\{([^{}]+)\}\}/g, (whole, key) => Object.hasOwn(vars, key.trim()) ? String(vars[key.trim()] ?? '') : whole);
              previous = String((await chat({ prompt, source: `prompt:${feature}:${id}` })).content || '');
              steps.push({ id, content: previous });
            }
            result = { content: previous, steps };
          }
          sendJson(response, { ok: true, ...result }); return true;
        }
        return false;
      } catch (error) { sendJson(response, { ok: false, error: error.message }, 400); return true; }
    },
  };
}
