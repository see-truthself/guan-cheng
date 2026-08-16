# 观澄（Guancheng）

**以长期记忆为核心的个人研究伙伴：记得住、查得到、说真话。**

观澄不是客服，也不是普通助手。它是一个在宣纸上游走的智能交互体：平时是静墨，开口时化成话。目标是一个能陪你思考、写作、复盘、练口语的日常伙伴，同时把个人知识库（Obsidian）变成它可检索、可记忆、可反思的"第二大脑"。

## 启动

```bash
npm install
npm start
```

打开 `http://localhost:3000`。Windows PowerShell 拦截 `npm.ps1` 时用 `npm.cmd start`。

## 核心特性

- **文字聊天**：SSE 流式响应，意图路由 + 原生函数调用（工具按需挂载，省 token）。
- **语音通话**：StepFun ASR + DashScope CosyVoice，状态机驱动听/想/说，**支持实时打断**（barge-in），Markdown 语音清洗。
- **分层长期记忆**：L1 画像 / L2 经验 / L3 对话 / L4 Obsidian 知识库，events.jsonl 单一事实源 + BM25 半衰期召回。
- **记忆自动化维护**：`npm run maintain` —— 蒸馏、去重、归档、token 周报、记忆体检、反思笔记回流（L4 闭环）。
- **token 可观测**：每次 LLM 调用记录用量（`npm run maintain report` 出周报）。
- **终端生命体**：`guan-cheng` 命令启动 CLI 版，同一内核，同一灵魂。
- **统一人格**：server / CLI / Desktop 三壳共用 `lib/persona.js`，人设只活在 `data/confidant.json`。

## 验证

```bash
npm.cmd run smoke    # 30 项烟测，无网络依赖
```

## 架构

```
三个壳（共用同一内核）：Web 语音/文字通话 · CLI 终端生命体 · Electron 桌面壳
内核：
  lib/persona.js      统一人格构造（confidant 六层 + 模式层）
  lib/agent.js        ReAct 循环 + 原生函数调用
  lib/router.js       意图路由 → 工具白名单
  lib/memory/         分层记忆（单一事实源 + BM25 + Obsidian 同步）
  lib/maintain.js     记忆维护（蒸馏/去重/归档/周报/体检/反思）
  lib/token-meter.js  token 用量估算与记录
```

详细架构、演进历史与待办见 [PROGRESS.md](PROGRESS.md)；参赛说明见 [docs/submission.md](docs/submission.md)。

## 环境变量

```bash
cp .env.example .env.local
```

`.env.local` 已 gitignore，密钥不入库；运行时记忆数据同样不入 git。
