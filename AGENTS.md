# AGENTS.md

观澄 — 宣纸上的智能交互体。单智能体，ReAct 自主循环，StepFun 云端全链路。

## 命令

```bash
npm start           # 启动 Web 服务 (port 3000)
npm run smoke       # 烟测
node server.js      # 直接启动
guan-cheng          # CLI 模式（需在 cli/ 下 npm link）
```

## 关键文件

| 文件 | 职责 |
|------|------|
| `server.js` | Web 后端：SSE 聊天 / ASR / TTS（217 行） |
| `public/js/app.js` | 模式切换入口 |
| `public/js/call-state.js` | 通话状态机 + 音频管线 |
| `public/js/chat.js` | 文字聊天 UI |
| `cli/cli.js` | CLI REPL 入口 |
| `cli/soul/loop.js` | ReAct 循环 + 工具调用 |
| `cli/tools/memory.js` | L1/L2/L3 记忆读写 |
| `data/confidant.json` | 核心身份档案 |
| `lib/storage/store.js` | JSONL 持久化（CLI + Web 共用） |
| `lib/memory/index.js` | 记忆读写（CLI + Web 共用） |

## 注意

- Express 5.x，不是 4.x
- `.env` / `.env.local` 已 gitignore，密钥只放本地
- Chrome 自动播放策略：`unlockAudio()` 在首次点击时激活
- 前端无构建工具，脚本按顺序由 `public/index.html` 加载

## 架构

详细架构、演进历史和待办见 [PROGRESS.md](PROGRESS.md)。
