# CLAUDE.md

This file provides guidance when working with this project.

## 项目定位

观澄智能交互体。它不是阿良角色复刻，也不是通用 AI 助手，而是观澄自己的数字存在：宣纸上的一团墨，日常用于陪伴、思维陪练、写作反馈和英语口语练习。

## 常用命令

```bash
npm.cmd start       # Windows PowerShell 推荐
npm start           # 其他 shell
npm.cmd run smoke   # 最小烟测
node server.js      # 直接启动服务
```

项目暂无 lint/build 流程。当前验证入口是 `scripts/smoke-test.js`。

## 架构

```text
浏览器 public/index.html
  ├─ 通话模式：Web Speech API -> SSE -> TTS queue
  ├─ 聊天模式：textarea -> SSE
  └─ 墨迹 Canvas：随状态变化

server.js
  ├─ DeepSeek API，OpenAI 兼容接口
  ├─ /api/chat，SSE 流式对话
  ├─ /api/confidant，读取 L1/L3 摘要
  ├─ /api/confidant/l3，追加近期状态
  ├─ /api/edge-tts，微软 Edge TTS
  ├─ /api/tts，阿里云 NLS TTS
  └─ /api/elevenlabs-tts，英文克隆音色
```

## 关键设计

**系统提示词**：`buildSystemPrompt()` 动态组合观澄人格、通话/文字模式规则、`data/confidant.json` 的记忆层。

**记忆分层**：

- L1：核心画像，永远加载。
- L2：深度经历，按关键词检索加载 Top 1-3。
- L3：近期状态，轻量常驻。

**TTS 降级**：

- 英文优先 ElevenLabs，失败回退 Edge TTS，再回退浏览器语音。
- 中文优先 Edge TTS；阿里云 NLS 可通过环境变量启用。
- 浏览器端按句切分，完整句子立即排队播放。

**通话状态机**：

`IDLE -> LISTENING -> PROCESSING -> SPEAKING -> LISTENING`

Web Speech API 识别结束后会自动重连；`not-allowed` 不重试。

## 注意

- Express 5.x，不是 4.x。
- `.env` 已 gitignore，密钥只放 `.env` 或系统环境变量。
- `public/index.html` 已经偏大，继续加功能前优先拆分。
- 不主动提交 git，除非观澄明确要求。
