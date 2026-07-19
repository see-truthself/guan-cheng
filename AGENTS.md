# AGENTS.md

This file provides guidance to Codex (Codex.ai/code) when working with code in this repository.

## 项目概述

观澄 — 宣纸水墨风格的 AI 对话伙伴。语音通话 + 文字聊天双模式，SSE 流式对话，浏览器端语音输入/输出。系统提示词由核心身份档案 `data/confidant.json` 和当前模式档案（如 `data/modes/oral/confidant.json`）动态组合。

## 常用命令

```bash
npm start          # 启动服务 http://localhost:3000
node server.js     # 同上
npm run smoke      # 运行烟测
```

没有 lint、构建步骤。项目是纯 Node.js + 静态前端，入口为 `public/index.html`，主要前端逻辑拆在 `public/js/`。

## 架构

```
浏览器 (public/index.html)
  ├── 通话模式: Web Speech API 语音输入 → SSE 流式响应 → DashScope/浏览器 TTS 队列
  └── 聊天模式: textarea 输入 → SSE 流式响应
        ↓ POST /api/chat (SSE)
server.js (Express 5)
  ├── Ollama/OpenAI 兼容接口 — 流式对话生成
  ├── POST /api/dashscope-tts — 可选，需 DashScope 配置
  ├── POST /api/tts (Aliyun NLS WebSocket) — 保留接口，可选
  ├── 系统提示词: 核心档案 + 当前模式档案 + L2/RAG 动态注入
  └── 时间上下文: 根据服务端时间注入到用户消息
```

## 关键设计

**系统提示词** (`buildSystemPrompt` in server.js)：核心身份来自 `data/confidant.json`，当前模式通过 `currentMode` 指向 `data/modes/*/confidant.json`。L1/L3 常驻，L2 按关键词检索，语料库 RAG 可按输入动态注入。

**流式 TTS**：SSE 流收到文本后，`extractSentences()` 按句号/问号/感叹号/分号拆句，完整句子立即送入 TTS 队列播放，不等全文生成完。剩余碎片在流结束后一次性送 TTS。

**通话状态机**：`IDLE → LISTENING → PROCESSING → SPEAKING → LISTENING`。光环动画跟随状态变化。

**语音识别**：Web Speech API，当前使用单句识别（`continuous: false`），`onend` 中自动重连（最多 5 次，指数退避）。`not-allowed` 错误不重试。

**TTS 模式**：前端优先调用 `/api/dashscope-tts`，失败后降级浏览器 `speechSynthesis`。旧 `/api/tts` 为阿里云 NLS WebSocket 接口。

## 注意

- Express 5.x，不是 4.x
- Ollama/OpenAI 兼容接口通过 OpenAI SDK 调用
- `.env` 文件已 gitignore，模板在 `.env.example`
- DashScope TTS 需要 API Key + voice id；阿里云 NLS TTS 使用 `ws` 包，需 AppKey + AccessKey
- Chrome 自动播放策略：`unlockAudio()` 在用户首次点击时激活 AudioContext
- 前端无构建工具，脚本按顺序由 `public/index.html` 加载
