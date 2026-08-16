# AGENTS.md

观澄 — 宣纸上的智能交互体。单智能体，ReAct 自主循环，StepFun 云端全链路。

路线：先内核（单循环 / 分层记忆 / 工具路由 / 省 token），后交互壳（Web → Electron 工作台 → 终端），最后多 agent 平台化（观澄 orchestrator + 并列专项 agent）。

## 命令

```bash
npm start           # 启动 Web 服务 (port 3000)
npm run smoke       # 烟测（无网络依赖，受限环境下也可跑）
node server.js      # 直接启动
guan-cheng          # CLI 模式（需在 cli/ 下 npm link）
npm run desktop     # Electron 桌面壳
```

## 关键文件

| 文件 | 职责 |
|------|------|
| `server.js` | Web 后端：SSE 聊天 / ASR / TTS（503 行） |
| `lib/persona.js` | 统一人格/系统提示词构造（server + CLI 共用，唯一人设来源） |
| `lib/agent.js` | Agent 循环核心（ReAct，XML 标签工具调用，Phase 1 换函数调用） |
| `lib/harness/` | 工具注册表：knowledge / shell / browser |
| `lib/llm.js` | StepFun LLM 客户端（已具备 tool_calls 流式支持） |
| `lib/memory/index.js` | 三层记忆：L1 画像 / L2 经验 / L3 对话 + BM25 召回 |
| `lib/memory/obsidian-sync.js` | Obsidian 记忆同步（preview → apply） |
| `lib/obsidian-retrieval.js` | Obsidian 知识检索（L4） |
| `lib/state.js` / `lib/session.js` | 关系状态 / 会话 warm-up |
| `lib/storage/store.js` | JSONL 持久化（CLI + Web 共用） |
| `cli/cli.js` | CLI REPL 入口 |
| `cli/soul/loop.js` | ESM 适配器：委托 lib/agent.js + lib/persona.js，不维护第二套循环/人设 |
| `cli/tools/memory.js` | ESM 适配层：委派 lib/memory |
| `data/confidant.json` | 核心身份档案（六层）+ 模式映射 |
| `data/modes/*/confidant.json` | 各模式人设覆盖层 |
| `desktop/main.js` | Electron 桌面壳入口 |
| `scripts/smoke-test.js` | 烟测（验证入口，改内核必须过烟测） |

## 注意

- Express 5.x，不是 4.x
- `.env` / `.env.local` 已 gitignore，密钥只放本地
- Chrome 自动播放策略：`unlockAudio()` 在首次点击时激活
- 前端无构建工具，脚本按顺序由 `public/index.html` 加载
- 人设只写在 `data/confidant.json` / 模式 confidant，禁止在代码里硬编码第二套人格
- 运行时记忆数据不入 git（events/l1/l2/l3/state/sessions）
- 烟测用 `vm.Script` 做语法检查，不要 spawn 子进程（受限环境会 EPERM）
- 环境事实（ffmpeg 路径等）见 [docs/ops-notes.md](docs/ops-notes.md)

## 架构

详细架构、演进历史和待办见 [PROGRESS.md](PROGRESS.md)。平台化路线见 [docs/guancheng-platform-roadmap.md](docs/guancheng-platform-roadmap.md)。
