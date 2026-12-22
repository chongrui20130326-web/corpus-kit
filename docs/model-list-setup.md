# 外部 Agent：模型列表连接与设置

项目目录：`J:\小说初筛\corpus-kit`。以下命令在运行项目的 Windows 电脑上用 PowerShell 执行。只检查模型**列表**，不发送推理请求。

## 先认准列表来源

导入页面和流水线的模型下拉框调用 `GET /api/gateway/models`。服务端默认向 `http://127.0.0.1:8090/v1/models` 请求列表，并发送 `Authorization: Bearer local`。页面只接受该 LocalAI 网关的列表，不会在网关失联时改用 Ollama。该接口即使连接失败也返回 HTTP 200；请检查响应里的 `models` 和 `error`，不要只看状态码。

`GET /api/models` 是另一份汇总列表，包含 Strata、Ollama 和云端 API 的探测结果，不能用它证明上述下拉框已连接。`config.gateway.json` 的 `model` 字段用于项目运行时的默认模型，但不会自行生成模型列表；页面下拉框另有自己的默认选择逻辑。

## 设置步骤

1. 在项目所在电脑上启动 LocalAI 网关，切到**服务器模式**，确认监听端口为 `8090`，并在网关中加载或登记要用的模型。若网关仍处于手动模式，请先在网关窗口切换模式。
2. 项目根目录的 `config.gateway.json` 可按下面设置。模型名必须与网关 `/v1/models` 返回的 `id`（或 `name`）完全一致。现有文件已经是 `provider: gateway`、端口 `8090`；先检查，不必覆盖现有配置。

   ```json
   {
     "provider": "gateway",
     "gatewayBaseUrl": "http://127.0.0.1:8090/v1",
     "apiKey": "local",
     "model": "qwen3.5:9b-uncensored-q8_0_64K",
     "timeoutMs": 900000,
     "concurrency": 1
   }
   ```

3. 在一个 PowerShell 窗口启动项目：

   ```powershell
   Set-Location 'J:\小说初筛\corpus-kit'
   node app.mjs --root work --port 4173 --no-open
   ```

4. 在另一个 PowerShell 窗口依次检查网关和项目接口：

   ```powershell
   $gateway = Invoke-RestMethod 'http://127.0.0.1:8090/v1/models' -Headers @{ Authorization = 'Bearer local' } -TimeoutSec 5
   @($gateway.data) + @($gateway.models) | Where-Object { $_ } |
     ForEach-Object { if ($_.id) { $_.id } else { $_.name } }

   $result = Invoke-RestMethod 'http://127.0.0.1:4173/api/gateway/models' -TimeoutSec 10
   $result | ConvertTo-Json -Depth 5
   if ($result.error) { throw $result.error }
   if (-not $result.models -or $result.models.Count -eq 0) { throw '网关返回了空模型列表' }
   ```

两处都列出相同的模型 ID 后，刷新页面上的模型下拉框。若网关已返回模型而项目接口仍为空，检查服务是否为当前项目启动、端口是否为 `4173`。可用下列命令只查看配置字段，不显示 API Key：

```powershell
Get-Content '.\config.gateway.json' -Raw | ConvertFrom-Json |
  Select-Object provider,gatewayBaseUrl,model,timeoutMs,concurrency
```

配置读取优先级是 `work/config.gateway.json`、项目根目录 `config.gateway.json`、`work/config.json`、项目根目录 `config.json`。但页面的 `/api/gateway/models` **默认固定查询本机 8090**；修改配置中的 `gatewayBaseUrl` 不会改变页面请求的列表地址。`/api/gateway/models?base=...` 仅适合单独诊断指定地址。

## 常见结果

| 现象 | 检查与处理 |
|---|---|
| `连不上 LocalAI 网关`、`ECONNREFUSED` | 网关没有在项目电脑的 8090 端口提供服务；启动网关服务器模式后重试。 |
| `models: []` 且无连接错误 | 检查网关 `/v1/models` 是否已有模型登记，以及返回项是否有 `id` 或 `name`。 |
| 提示手动模式或暂停 | 在 LocalAI 窗口切到服务器模式，再刷新列表。 |
| `401` | 核对网关是否接受 `Bearer local`；项目的列表接口目前固定使用此值。 |
| `404` 或返回 HTML | 检查地址是否指向 OpenAI 兼容接口，路径应为 `/v1/models`。 |
| `/api/models` 有模型，但页面下拉框为空 | 页面使用 `/api/gateway/models`；优先检查 8090 网关。 |

**外部 Agent 的运行位置很重要：**`127.0.0.1` 始终表示运行命令的那台电脑。若 Agent 在另一台机器或容器里执行命令，它访问不到项目电脑的本地网关。请让 Agent 在项目电脑上运行上述检查；如必须远程访问，应先建立受控的网络通道并提供可达地址，不要把本地端口直接开放到公网。

排查时不要打印、复制或提交真实 API Key，也不要通过发送聊天请求来“测试列表”。
