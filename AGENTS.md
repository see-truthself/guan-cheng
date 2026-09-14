# AGENTS.md

观澄 — 宣纸上的智能交互体。单智能体，ReAct 自主循环，StepFun 云端全链路。

路线：先内核（单循环 / 分层记忆 / 工具路由 / 省 token），后交互壳（Web → Electron 工作台 → 终端），最后多 agent 平台化（观澄 orchestrator + 并列专项 agent）。

## 命令

```bash
npm start           # 启动 Web 服务 (port 3000)
npm run smoke       # 烟测（无网络依赖，受限环境下也可跑）
npm run maintain    # 记忆维护：distill | dedupe | archive | reflect | report | health | all
npm run prompt:audit # system prompt 成本审计：逐块字符数/token（--live 看真实遥测）
node server.js      # 直接启动
guan-cheng          # CLI 模式（需在 cli/ 下 npm link）
npm run desktop     # Electron 桌面壳
```

## 关键文件

| 文件 | 职责 |
|------|------|
| `server.js` | 装配层：静态资源 + 挂 4 路由 + MCP 挂载 + Loop B 挂钟 + startServer |
| `lib/turn-service.js` | V7.1.5 P4 总装线：prepare（守门/心/节奏/神聚/路由/上下文）→ stream（agent 或直连）→ finalize（postRound 异步）；emit 回调解耦 HTTP |
| `routes/chat.js` | 纯 HTTP/SSE 适配层：校验请求 → runTurn 事件转 SSE 帧 → 遥测落账 + [DONE]（编排全在 turn-service） |
| `lib/persona.js` | 统一人格/系统提示词构造（server + CLI 共用，唯一人设来源）；`buildPersonaPromptDetailed` 出逐块埋点；V7.1.5 起记忆由 context-builder 注入，不再自己读记忆 |
| `lib/context-builder.js` | 上下文预算装配：按 {focus, intent, 历史量} 决定快路（陪伴闲聊只带画像）／深路（满配检索）的召回预算与 warm-up 注入 |
| `lib/prompt-report.js` | prompt 成本归因报告（离线抽查 + 真实遥测两种来源，只读） |
| `lib/agent.js` | ReAct 循环核心 + 双钩子（beforeToolCall 守门 / transformContext 门控） |
| `lib/router.js` | 意图路由：七类规则分类 → 工具白名单（零 token） |
| `lib/heart.js` | 心绪引擎（getSharedHeart 单例：A 扰动 / B 衰减同一颗心） |
| `lib/attention.js` | 持续注意力（A 校准 / B 半衰漂移，V7.1） |
| `lib/life-loop.js` | Loop B 心跳：1min 衰减 + 30min 巡检（V7.1） |
| `lib/task-queue.js` | TaskQueue 读写（append-only，Loop C 口粮槽；队列上限只拦截新任务，不阻断状态迁移） |
| `lib/rhythm.js` | 节奏决策：say/listen/pause/focus（纯函数） |
| `lib/token-meter.js` | token 用量估算与记录 + 每轮运行遥测（data/token-usage.jsonl / prompt-breakdown.jsonl / turn-metrics.jsonl） |
| `lib/maintain.js` | 记忆维护：蒸馏/去重/归档/token 周报/体检/反思 |
| `lib/harness/` | 工具注册表：knowledge / shell / browser |
| `lib/harness/mcp.js` | MCP 加载器：远程工具包成 mcp__* 注册（意图挂载/超时/封顶） |
| `lib/llm.js` | StepFun LLM 客户端 + describeLlmError |
| `lib/web-search.js` | 搜索链（Tavily→Firecrawl→千帆→SearXNG→DDG，servedBy 透明化） |
| `lib/memory/index.js` | 三层记忆：L1 画像 / L2 经验 / L3 对话 + BM25 召回（异步写盘） |
| `lib/memory/obsidian-sync.js` | Obsidian 记忆同步（preview → apply + 写回管线） |
| `lib/obsidian-retrieval.js` | Obsidian 知识检索（L4，三级权限） |
| `lib/state.js` | 关系账本（aff/trust/stage）——只消费 heart 信号，不自判情绪 |
| `lib/session.js` | 会话 warm-up |
| `lib/storage/store.js` | JSONL 持久化（CLI + Web 共用） |
| `cli/cli.js` | CLI REPL 入口 |
| `cli/soul/loop.js` | ESM 适配器：委托 lib/agent.js + lib/persona.js，不维护第二套循环/人设 |
| `cli/tools/memory.js` | ESM 适配层：委派 lib/memory |
| `data/confidant.json` | 核心身份档案（六层）+ 模式映射 |
| `data/modes/*/confidant.json` | 各模式人设覆盖层 |
| `data/persona-fewshot.md` | 风格示范 few-shot（数据非代码；`data/modes/<mode>/persona-fewshot.md` 可覆盖；顶部 front-matter 不入 prompt） |
| `data/mcp-config.json` | MCP 服务器清单（command/args/intents/includeTools） |
| `desktop/main.js` | Electron 桌面壳入口 |
| `scripts/smoke-test.js` | 烟测（验证入口，改内核必须过烟测） |
| `scripts/maintain.js` | 记忆维护 CLI（npm run maintain，幂等，支持 --dry-run） |
| `scripts/prompt-audit.js` | prompt 成本审计 CLI（npm run prompt:audit / prompt:live，只读） |

架构文档：[docs/v7-loop-map.md](docs/v7-loop-map.md)（三 Loop 总图 + 循环路线图 · 2026-09-12 三文档合一版）· [docs/architecture-map.md](docs/architecture-map.md)（全景接线）

## 注意

- Express 5.x，不是 4.x
- `.env` / `.env.local` 已 gitignore，密钥只放本地
- Chrome 自动播放策略：`unlockAudio()` 在首次点击时激活
- 前端无构建工具，脚本按顺序由 `public/index.html` 加载
- 人设只写在 `data/confidant.json` / 模式 confidant，禁止在代码里硬编码第二套人格；风格示范写在 `data/persona-fewshot.md`
- 改 `buildPersonaPrompt` 的块组装须保持「分块不漏账」：prompt 长度 = 各块字符之和 + 2×块间数，烟测 `testPromptBreakdownAddsUp` 会校验
- prompt 分块遥测（`data/prompt-breakdown.jsonl`）热路径异步落盘，与 heart/memory/session 一致；同步写只留给测试
- 运行时记忆数据不入 git（events/l1/l2/l3/state/sessions/ui-store）
- `@playwright/mcp` 代码里零引用是正常的：它经 `data/mcp-config.json` spawn 启动，别按「未使用依赖」清理
- 烟测用 `vm.Script` 做语法检查，不要 spawn 子进程（受限环境会 EPERM）
- 环境事实（ffmpeg 路径等）见 [docs/ops-notes.md](docs/ops-notes.md)

## Agent 协作铁律（2026-08-30 起，违反即回滚）

1. **改动只在自己分支上做**——不要直接往 main 提交；合并前由人确认
2. **提交前必过烟测**——pre-commit 钩子（`core.hooksPath=.githooks`）强制执行，`--no-verify` 勿习惯性使用
3. **配色体系禁擅改**——观澄 UI 的宣纸淡雅色系是刻意调的；改动现有颜色值/透明度必须先提出讨论，新样式只加新类名
4. **数据真相源各归其位**——会话 UI 结构 = `data/ui-store/`，对话记忆 = `events.jsonl`，互不读写；新存储需求先对齐边界再动手
5. **更新必留痕，双账同步（2026-09-12 增补）**——代码改动进 git 的同批，状态记录必须跟上：演进/里程碑进 `PROGRESS.md`（演进史一行 + 当前阶段 + 最后更新戳），架构实况进 `docs/v7-loop-map.md`，命令/文件表/新约定进 `AGENTS.md`。谁改谁记，不留给下一个协作者考古——过时文档会主动误导人（前车之鉴：workbuddy 读着八月户口本做了过时诊断）。pre-commit 钩子对「只改代码、不动文档」的提交出软提醒

## 架构

详细架构、演进历史和待办见 [PROGRESS.md](PROGRESS.md)。平台化路线见 [docs/guancheng-platform-roadmap.md](docs/guancheng-platform-roadmap.md)。
