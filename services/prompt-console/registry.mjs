import fs from 'node:fs';
import path from 'node:path';
import { writeJsonAtomic } from '../../core/atomic-json.mjs';

const ID = /^[\p{L}\p{N}_.-]{1,80}$/u;

export function createPromptRegistry({ root = 'work', knownParents = [] } = {}) {
  const base = path.resolve(root);
  const promptDir = path.join(base, '.config', 'prompts');
  const registryFile = path.join(base, '.config', 'prompt-registry.json');
  const entries = () => {
    try { return JSON.parse(fs.readFileSync(registryFile, 'utf8')).prompts || []; }
    catch { return []; }
  };
  const locate = (file) => {
    const candidate = path.resolve(promptDir, file);
    if (candidate !== promptDir && !candidate.startsWith(promptDir + path.sep) && !(path.isAbsolute(file) && fs.existsSync(candidate))) throw new Error('新建 Prompt 文件路径必须在提示词目录内；外部文件请提供已存在的绝对路径');
    if (!/\.(txt|md|prompt)$/i.test(candidate)) throw new Error('Prompt 文件路径必须以 .txt、.md 或 .prompt 结尾');
    return candidate;
  };
  const ordered = (feature) => entries().filter((item) => item.feature === feature).sort((a, b) => a.order - b.order || a.id.localeCompare(b.id));
  const render = (source, vars) => String(source).replace(/\{\{([^{}]+)\}\}/g, (whole, key) => Object.hasOwn(vars, key.trim()) ? String(vars[key.trim()] ?? '') : whole);
  const read = (item) => fs.readFileSync(locate(item.file), 'utf8');

  return {
    directory: promptDir,
    list: entries,
    get(id) { return entries().find((item) => item.id === id) || null; },
    read(id) { const item = this.get(id); if (!item) throw new Error(`未注册 Prompt：${id}`); return read(item); },
    register({ id, feature, title = '', parentId = '', order = 1, path: filePath = '', create = false, text = '' }) {
      id = String(id || '').trim(); feature = String(feature || '').trim(); parentId = String(parentId || '').trim();
      if (!ID.test(id) || !ID.test(feature)) throw new Error('Prompt ID 或功能名不合法');
      if (parentId && (!ID.test(parentId) || (!knownParents.includes(parentId) && !entries().some((item) => item.id === parentId)))) throw new Error('父 Prompt 不存在');
      if (parentId === id) throw new Error('Prompt 不能是自己的子页');
      const requested = filePath || `${id}.prompt`;
      const full = locate(requested);
      if (create) { fs.mkdirSync(path.dirname(full), { recursive: true }); if (!fs.existsSync(full)) fs.writeFileSync(full, String(text), 'utf8'); }
      if (!fs.existsSync(full)) throw new Error(`Prompt 文件不存在：${full}`);
      const relative = path.relative(promptDir, full);
      const item = { id, feature, title: String(title || id), parentId, order: Number(order) || 1, file: relative.startsWith('..') || path.isAbsolute(relative) ? full : relative.replace(/\\/g, '/') };
      const all = entries().filter((entry) => entry.id !== id);
      all.push(item);
      writeJsonAtomic(registryFile, { prompts: all }, 2);
      return { ...item, path: full };
    },
    save(id, text) { const item = this.get(id); if (!item) throw new Error(`未注册 Prompt：${id}`); fs.writeFileSync(locate(item.file), String(text), 'utf8'); return item; },
    remove(id) { writeJsonAtomic(registryFile, { prompts: entries().filter((item) => item.id !== id) }, 2); },
    sequence: ordered,
    resolve(feature, vars = {}) { const first = ordered(feature)[0]; return first ? render(read(first), vars) : ''; },
    async execute(feature, vars = {}, chat) {
      if (typeof chat !== 'function') throw new Error('连续 Prompt 需要模型控制台');
      const items = ordered(feature);
      if (!items.length) throw new Error(`功能 ${feature} 没有注册 Prompt`);
      const steps = [];
      let previous = '';
      for (const item of items) {
        const prompt = render(read(item), { ...vars, 上一步输出: previous });
        const result = await chat({ prompt, source: `prompt:${feature}:${item.id}` });
        previous = String(result?.content ?? result?.text ?? '');
        steps.push({ id: item.id, parentId: item.parentId, content: previous });
      }
      return { content: previous, steps };
    },
  };
}
