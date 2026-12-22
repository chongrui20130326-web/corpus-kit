# Console and Clean Tool Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** 拆开模型、Prompt、清洗编号功能，同时保留现有页面和接口。

**Architecture:** 主服务保留兼容 API，分别委托模型控制台、Prompt 控制台与清洗编号工具。清洗编号工具有独立 HTTP 入口，和主服务使用同一实现。

**Tech Stack:** Node.js ESM、内置 `node:test`、原生 HTTP、零 npm 运行依赖。

**Spec:** `docs/superpowers/specs/2026-11-14-console-and-clean-tool-design.md`

## Global Constraints

- 保持现有 `work/` JSON schema 与页面操作。
- 同仓库可独立启动清洗编号工具。
- LocalAI 模型请求集中到模型控制台。

## Review Focus

- 清洗工具未开启 AI 时可独立运行；开启 AI 时通过模型控制台。
- Prompt 文件路径必须可验证，缺失文件返回明确错误。
- 连续 Prompt 的上一条输出正确传入下一条，顺序稳定。
- 原有 Prompt 覆盖文件仍能读取。
- 原 API 返回字段保持前端兼容。

---

### Task 1: 建立行为测试

**Files:** Create `test/model-console.test.mjs`, `test/prompt-console.test.mjs`, `test/clean-number.test.mjs`.

- [x] 写 API 与核心行为的失败测试。
- [x] 执行 `node --test`，确认因新接口缺失而失败。

### Task 2: 模型控制台边界

**Files:** Create `services/model-console/console.mjs`; modify `app.mjs`, `core/llm.mjs`, direct-call sites.

- [x] 抽取 `/api/console/*` 路由，保持响应结构。
- [x] 让现有内部调用通过控制台接口或提供方适配层。
- [x] 验证模型控制台测试与旧 API。

### Task 3: Prompt 控制台

**Files:** Create `services/prompt-console/registry.mjs`, `services/prompt-console/router.mjs`; modify `core/prompt-templates.mjs`, `core/tab-config.mjs`, `ui/index.html`, `ui/app.js`.

- [x] 实现文件创建、注册、功能绑定、父子关系、顺序及连续执行。
- [x] 保持 `/api/prompts/*` 旧行为并增加管理接口。
- [x] 验证注册后功能读取新文件，连续执行拿到上一步输出。

### Task 4: 清洗编号独立工具

**Files:** Create `tools/clean-number/*`; modify `app.mjs`, `package.json`.

- [x] 将现用清洗核心与编号核心纳入同仓库，提供可调用函数。
- [x] 建立独立 HTTP 服务及主服务兼容委托。
- [x] 验证清洗、编号、导入与主页面既有字段。

### Task 5: 整体验证与文档

**Files:** Modify `README.md`, `docs/ARCHITECTURE.md`, `package.json`.

- [x] 运行 `node --test`、所有 JS/MJS 的 `node --check` 和 API 冒烟测试。
- [x] 检查三个边界及全部旧路由，记录未覆盖的外部模型依赖。
