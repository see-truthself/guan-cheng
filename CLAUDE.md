# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 项目概述

阿良 — 基于《剑来》角色阿良的 AI 对话伙伴。语音通话 + 文字聊天双模式，流式对话，浏览器端语音输入/输出。阿良有一套完整的人格系统提示词，并根据 `data/confidant.json` 中的知己档案动态注入用户画像。

## 常用命令

```bash
npm start          # 启动服务 http://localhost:3000
node server.js     # 同上
```

没有测试、lint、构建步骤。项目是纯 Node.js + 单 HTML 文件的前端。

## 架构

```
浏览器 (public/index.html)
  ├── 通话模式: Web Speech API 语音输入 → SSE 流式响应 → 浏览器 speechSynthesis 语音输出
  └── 聊天模式: textarea 输入 → SSE 流式响应
        ↓ POST /api/chat (SSE)
server.js (Express 5)
  ├── DeepSeek API (OpenAI 兼容接口) — 流式对话生成
  ├── POST /api/tts (Aliyun NLS WebSocket) — 可选，需密钥
  ├── 系统提示词: 阿良人格 + data/confidant.json 知己档案
  └── 时间上下文: 根据服务端时间注入到用户消息
```

## 关键设计

**系统提示词** (`buildSystemPrompt` in server.js)：阿良的人设是"酒馆里的老朋友"——话少到位、有脾气、会怼人、关心人不肉麻。知己档案部分动态读取 `data/confidant.json`，包含用户的来处、觉醒、底色、阅读版图、正在想的事。

**流式 TTS**：SSE 流收到文本后，`extractSentences()` 按句号/问号/感叹号/分号拆句，完整句子立即送入 TTS 队列播放，不等全文生成完。剩余碎片在流结束后一次性送 TTS。

**通话状态机**：`IDLE → LISTENING → PROCESSING → SPEAKING → LISTENING`。光环动画跟随状态变化。

**语音识别**：Web Speech API，`continuous: true`，`onend` 中自动重连（最多 5 次，指数退避）。`not-allowed` 错误不重试。

**TTS 模式**：`TTS_MODE` 常量（index.html），当前 `'browser'`（浏览器内置语音）。配好阿里云密钥后改为 `'aliyun'` 即可切到男声 `aicheng`。

## 注意

- Express 5.x，不是 4.x
- DeepSeek API 用 OpenAI SDK 调用，兼容格式
- `.env` 文件已 gitignore，模板在 `.env.example`
- 阿里云 TTS 使用 NLS WebSocket (`ws` 包)，需要 AppKey + AccessKey
- Chrome 自动播放策略：`unlockAudio()` 在用户首次点击时激活 AudioContext
- 前端无构建工具，所有代码在单个 `public/index.html` 中
