# 观澄智能交互体

观澄不是客服，也不是普通助手。它是一个在宣纸上游走的智能交互体：平时是静墨，开口时化成话。项目目标是做一个能陪观澄思考、写作、复盘和练口语的日常对话伙伴。

## 启动

```bash
npm install
npm start
```

打开 `http://localhost:3000`。

Windows PowerShell 如果拦截 `npm.ps1`，用：

```bash
npm.cmd start
```

## 当前能力

- 文字聊天：SSE 流式响应，打字机式输出。
- 语音通话：Web Speech API 语音识别，状态机驱动听、想、说。
- 流式播报：按句切分响应，边生成边排队 TTS。
- 多级 TTS：ElevenLabs、Edge TTS、阿里云 NLS、浏览器 speechSynthesis 降级。
- 三层记忆：`data/confidant.json` 中的 L1 画像、L2 经历、L3 近期状态。
- 墨迹 UI：Canvas 墨球随通话状态和情绪轻微变化。

## 架构

```text
public/index.html
  ├─ call mode: Web Speech API -> /api/chat SSE -> TTS queue
  ├─ chat mode: textarea -> /api/chat SSE
  └─ ink canvas: IDLE / LISTENING / PROCESSING / SPEAKING

server.js
  ├─ DeepSeek OpenAI-compatible chat stream
  ├─ /api/confidant
  ├─ /api/confidant/l3
  ├─ /api/edge-tts
  ├─ /api/tts
  └─ /api/elevenlabs-tts
```

## 验证

```bash
npm.cmd run smoke
```

烟测会检查：

- `package.json` 身份是否为观澄。
- `data/confidant.json` 三层记忆结构是否存在。
- `server.js` 语法是否可被 Node 解析。
- 阿里云 token 过期时间计算是否按毫秒正确缓存。

## 环境变量

```bash
cp .env.example .env
# 填入 DeepSeek API Key（必填）
# 阿里云 TTS、ElevenLabs 为可选，未配置时自动降级
```

## License

MIT
