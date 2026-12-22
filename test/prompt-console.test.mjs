import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPromptRegistry } from '../services/prompt-console/registry.mjs';

test('registered prompt file is used by its feature and survives reload', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-prompts-'));
  try {
    const registry = createPromptRegistry({ root });
    const item = registry.register({ id: 'custom-clean', feature: 'clean', title: '清洗补充', create: true, text: '检查 {{正文}}' });
    assert.ok(fs.existsSync(item.path));
    assert.equal(registry.resolve('clean', { 正文: '第一章' }), '检查 第一章');
    assert.equal(createPromptRegistry({ root }).resolve('clean', { 正文: '第二章' }), '检查 第二章');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('child prompts run in order and receive previous output', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-prompts-'));
  try {
    const registry = createPromptRegistry({ root });
    registry.register({ id: 'a', feature: 'feature', title: '第一步', order: 1, create: true, text: '输入 {{正文}}' });
    registry.register({ id: 'b', feature: 'feature', title: '第二步', parentId: 'a', order: 2, create: true, text: '继续 {{上一步输出}}' });
    const seen = [];
    const result = await registry.execute('feature', { 正文: '正文' }, async ({ prompt }) => {
      seen.push(prompt);
      return { content: `输出${seen.length}` };
    });
    assert.deepEqual(seen, ['输入 正文', '继续 输出1']);
    assert.equal(result.content, '输出2');
    assert.deepEqual(result.steps.map((x) => x.id), ['a', 'b']);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('registered prompt cannot read outside its prompt directory by relative path', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-prompts-'));
  try {
    const registry = createPromptRegistry({ root });
    assert.throws(() => registry.register({ id: 'escape', feature: 'clean', path: '../secret.txt', create: true, text: 'x' }), /路径/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('an existing absolute prompt file can be registered and edited', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-external-prompt-'));
  try {
    const file = path.join(root, 'existing.md'); fs.writeFileSync(file, '原内容');
    const registry = createPromptRegistry({ root, knownParents: ['segment'] });
    registry.register({ id: 'child', feature: 'segment', parentId: 'segment', path: file });
    assert.equal(registry.resolve('segment'), '原内容');
    registry.save('child', '新内容');
    assert.equal(fs.readFileSync(file, 'utf8'), '新内容');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});
