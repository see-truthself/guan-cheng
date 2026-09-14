# 观澄 API 契约

> 观澄是**魂壳分离**的：灵魂（lib/ + routes/）是服务器端纯 Node，与浏览器无关。
> 任何新壳（桌面 / 手机 / 微信 / 终端）只需要实现三件事：
> **HTTP 客户端 + SSE 解析 + 平台语音采集**。照本文档即可，不用读代码猜接口。

## 最小闭环（新壳必需）

| 端点 | 用途 |
|---|---|
| `GET /api/health` | 探活：服务是否在跑 |
| `POST /api/chat` | 对话（SSE 流式，核心） |
| `POST /api/voice/asr` | 语音识别（音频 → 文字） |
| `POST /api/voice/dashscope-tts` | 语音合成（文字 → mp3） |

## POST /api/chat — 对话（SSE）

请求体（JSON）：

```json
{
  "messages": [{ "role": "user", "content": "……" }, { "role": "assistant", "content": "……" }],
  "mode": "chat",
  "skipL3": false,
  "useAgent": false
}
```

- `messages`：**必需**。最后一条 `role: user` 即本次输入；带上历史上下文（服务端只取最近 20 条）
- `mode`：`chat`（文字）| `call`（语音模式：短句、口语化、无 Markdown、max_tokens 1200）
- `skipL3`：true 时不写记忆日志（沉默探测、内部调用用）
- `useAgent`：true 时启用工具循环（knowledge 翻笔记 / browser 查网），响应里会多出 `tool` 事件

响应：`Content-Type: text/event-stream`，每行一个事件：

```
data: {"type":"text","content":"你好。"}

data: {"type":"pause","duration":180}

data: [DONE]
```

事件类型：

| type | 载荷 | 说明 |
|---|---|---|
| `text` | `{content}` | 回复片段（按句切分，拼接即全文） |
| `pause` | `{duration}` | 节奏停顿，建议播报前等 duration 毫秒 |
| `silence` | `{reason}` | 节奏判定本轮**不接话**，流结束 |
| `error` | `{content}` | 出错，流结束 |
| `tool` | `{name, phase:'start'\|'done', input?, sources?}` | useAgent 模式的工具调用（start=开始，done=完成带来源） |
| `knowledge` | `{sources}` | 工具检索到笔记时的来源列表 |
| `[DONE]` | — | 流结束哨兵 |

## 语音

### POST /api/voice/asr — 识别

```json
{ "audio": "<base64 音频>", "mimeType": "audio/webm" }
```

- `mimeType` 可任意格式（webm/m4a/wav/…），服务端 ffmpeg 统一转 16k pcm
- 返回 `{ "text": "识别结果" }`（空串 = 没听清，前端自行处理）
- 错误：400 音频过短 / 503 未配置 / 502 服务错误（`{error}`）

### POST /api/voice/dashscope-tts — 合成

```json
{ "text": "要说的", "rate": 1.0, "volume": 1.0 }
```

- `rate`/`volume` 可选；服务端会先 strip Markdown 再合成
- 返回 `audio/mpeg` 二进制（mp3）；文本 <2 字返回 204

## 其余端点（按需）

| 端点 | 说明 |
|---|---|
| `GET /api/heart` | 心状态（type/score）+ TTS 参数 + prompt 提示 |
| `GET /api/time` | 时间上下文（时段/节气等） |
| `POST /api/rhythm` | 节奏 LLM 轻量判断：`{recent, lastUserText}` → `{action: speak\|listen\|silent}` |
| `GET /api/history` | 最近 50 条对话（L3，role+content） |
| `GET /api/confidant` | 知己档案（名字等，未配置 404） |
| `GET/POST /api/project` | 项目状态读写 |
| `GET/POST /api/flash`、`POST /api/flash/:id/confirm` | 闪念捕获/列表/确认升格 |
| `GET /api/morning-brief` | 晨间简报 |
| `GET /api/evening-review` | 晚间回顾（会顺带触发每日记忆提炼 dream） |
| `GET/POST /api/skills` | 技能树列表/新增 |
| `POST /api/knowledge` | Obsidian 笔记检索：`{action:'query', query}` → `{results, sources}` |
| `POST /api/search` | 搜索/读网页：`{query, engine}`（engine: google/bing/baidu/deep/exa/firecrawl/auto）；query 为 URL 时直接读页 → `{results: string[], servedBy, source}` |
| `POST /api/mcp` | MCP 接口（待接入） |

### UI 会话持久化（/api/ui/*）

浏览器壳把会话存在服务器上（localStorage 只是缓存）。新壳可复用也可自管：

- `GET /api/ui/snapshot` — 全量快照（sessions-list、sessions、currentSessionId、call-history、call-today）
- `POST /api/ui/import` — 导入全量（多端同步用）
- `PUT /api/ui/sessions-list` / `PUT /api/ui/session/:id` / `DELETE /api/ui/session/:id`
- `PUT|DELETE /api/ui/call-today` / `PUT /api/ui/call-history`

会话 id 只允许 `[a-zA-Z0-9_-]{1,64}`。

## 新壳实现注意

1. **SSE 解析**：按行拆 `data: `，`[DONE]` 即结束；服务端按句切分 text，流式渲染直接拼接
2. **UTF-8**：请求响应均为 UTF-8，音频 base64 用 `FileReader.readAsDataURL` 取逗号后部分
3. **录音格式**：采集端格式无所谓，`mimeType` 如实上报，ffmpeg 会转。换平台（手机/微信）只需换采集 API，后端不动
4. **心跳**：长时间通话建议每 30s 拉一次 `GET /api/heart` 刷新节奏/心时（浏览器壳就是这么做的）
5. **错误**：非 2xx 一律返回 `{error}`，前端按 `error` 字段提示即可
