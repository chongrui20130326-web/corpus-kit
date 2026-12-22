# 模块启动与接口

本次拆分使用 Node 内置模块，不需要 npm install。原入口 `node app.mjs --root work --port 4173` 仍可使用。

## 独立启动

在项目根目录的三个 PowerShell 窗口分别运行：

```powershell
npm run backend       # 后端及兼容页面：4173
npm run frontend      # 独立前端：4172，API 转发到 4173
npm run clean-number  # 独立清洗编号工具：4180
```

独立前端可设置 `API_BASE_URL`、`FRONTEND_PORT`。清洗编号服务可设置 `PORT`、`CORPUS_ROOT`、`CORPUS_BASE_URL`（LocalAI 的 /v1 地址）、`CORPUS_MODEL`。主程序启动的清洗工具复用主程序模型控制台；单独启动的工具使用相同的模型控制台模块连接 LocalAI。

## 模块边界

```text
ui/ 页面 → HTTP API → app.mjs（组合入口）
                       ├─ services/model-console/（模型、状态、日志、提供方适配）
                       ├─ services/prompt-console/（文件注册、功能绑定、连续执行）
                       └─ tools/clean-number/（清洗、编号、导入、独立服务）
```

`core/llm.mjs` 是旧代码兼容导出，提供方实现位于模型控制台中。主程序中的流水线经同一个控制台实例调用，关闭控制台会阻止后续模型请求。子进程调用 `/api/console/chat`，随主程序端口自动设置 `CONSOLE_URL`。

## 模型 API

保留 `/api/console/state`、`/start`、`/stop`、`/logs`、`/chat`，增加 `GET /api/console/models`。`POST /api/console/chat` 接受 `prompt`、`system`、`source`、`model`、`maxTokens`、`temperature`、`json`、`cachePrompt`、`runId`、`maxOutputTokens` 和 `timeoutMs`，返回 `{ok,content,usage,model,id}`。

LocalAI 可执行文件可通过 `LOCALAI_EXECUTABLE` 或网关配置中的 `localAiExecutable` 指定；未指定时兼容原机器的启动路径。

## Prompt API

旧的 `/api/prompts/list`、`/item`、`/save`、`/reset` 保留。新增：

| 方法与路径 | 用途 |
|---|---|
| POST /api/prompts/register | 注册文件或创建文件 |
| POST /api/prompts/unregister | 取消注册，保留文件 |
| GET /api/prompts/sequence?feature=功能名 | 读取功能的执行顺序 |
| POST /api/prompts/execute | 顺序执行一个功能的 Prompt |

注册示例：

```json
{"id":"segment-custom","feature":"segment","title":"场景切分","path":"segment.prompt","create":true,"text":"处理 {{正文}}","parentId":"","order":1}
```

新文件默认写入 `<root>/.config/prompts/`。相对路径从此目录解析；已有外部文件可用绝对路径注册，支持 `.txt`、`.md`、`.prompt`。注册关系存储在 `<root>/.config/prompt-registry.json`。子页通过 `parentId` 关联，功能中的 Prompt 按 `order` 排序；`{{上一步输出}}` 引用上一条结果。执行请求为 `{"feature":"segment","vars":{"正文":"..."}}`。

现有模板功能通过 `getTemplate` / `renderTemplate` 自动读取功能绑定文件；未注册时继续读取旧覆盖文件和内置默认值。新功能可用 `createPromptRegistry().resolve/execute` 接入。已有的场景详述分步逻辑继续由原工具执行，控制台的连续执行接口也可独立使用。

## 清洗编号 API

主程序和独立工具都支持：

| 方法与路径 | 请求与返回 |
|---|---|
| POST /api/clean/run | `{name,content,bookName,ai,model}` → 原清洗结果字段 |
| GET/POST /api/clean/reference | 读取/保存章节标题参考 |
| POST /api/clean/number | 将最近一次清洗结果编号 |
| POST /api/number/run | `{name,content,cleanDoc,examples}`，兼容 `file` → 编号结果 |
| POST /api/number/import | `{numbered,title}` → 书籍工程 |

主程序保留 `/api/clean/ensure`、`/restart`，用于启动或重启它持有的工具服务。独立工具的 `/api/health` 返回工具状态，`/api/console/*` 提供同一模型控制台 API。程序内可直接调用 `createCleanNumberTool({root,modelConsole})` 的 `clean`、`number`、`importNumbered`。

清洗核心来自本机原来使用的 MIT `novel-clean`，已纳入 `tools/clean-number/clean-core`，不再依赖旧的机器专属源码目录。其许可证保存在工具目录。

章节识别使用三个通用文件 Prompt：`prompts/clean-chapters.prompt`（初筛）、`prompts/clean-chapter-review.prompt`（目录复核）、`prompts/clean-supplementary.prompt`（前言后记等附属篇目）。它们分别以 `clean`、`cleanChapterReview`、`cleanSupplementary` 在 Prompt 控制台使用，可动态注册文件覆盖。模型在清洗改写标题前判断章节；返回的 `chapterValidation` 留存候选数、复核剔除项和真实模型确认章节数。`chapters` 只计正文章节，`sections` 和 `cleanDoc.目录` 同时包含附属篇目。

清洗页面的“正文模型复核”及 API 的 `ai` 参数只控制额外的正文合并/删除复核；服务已连接模型控制台时，书名和章节识别始终执行。页面自动从文件名带出的书名不作为人工覆盖值提交，只有用户实际编辑过书名才覆盖原文识别结果。

## 验证

运行 `npm test`。本次还验证了所有 JS/MJS 语法及原 CLI mock 流水线。mock 演示的 `P4 S01` 校验跳过项与原始 1.8.1 压缩包一致；真实模型长文本质量与实际书稿结果尚未进行回归验证。
