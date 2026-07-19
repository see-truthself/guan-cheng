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
- 语音通话：StepFun ASR 语音识别（MediaRecorder → 云端识别），状态机驱动听、想、说。
- 流式播报：按句切分响应，边生成边排队 TTS。
- TTS：DashScope CosyVoice 声音复刻（阿里云百炼）。
- 记忆：localStorage 本地持久化（关浏览器全忘），持久化待实现。
- 墨迹 UI：Canvas 墨球随通话状态轻微变化。

## 架构

```text
public/index.html（宣纸水墨 UI）
  ├─ call mode: MediaRecorder -> /api/asr -> /api/chat SSE -> TTS queue
  ├─ chat mode: textarea -> /api/chat SSE
  └─ ink canvas: IDLE / LISTENING / PROCESSING / SPEAKING

server.js（217 行）
  ├─ StepFun 云端 LLM（step-1o-turbo-vision）
  ├─ /api/chat，SSE 流式对话
  ├─ /api/asr，StepFun 语音识别
  ├─ /api/dashscope-tts，DashScope CosyVoice
  └─ /api/health，健康检查
```

## 验证

```bash
npm.cmd run smoke
```

烟测会检查：

- `package.json` 身份是否为观澄。
- 核心档案格式是否正确。
- `server.js` 和前端脚本组合语法是否可被 Node 解析。
- TTS 队列不会在音频刚开始播放时提前释放。
- `/api/chat` 输入净化和 L3 记忆条目净化。

## 环境变量

```bash
cp .env.example .env.local
# StepFun 云端 LLM + ASR（默认）
# DashScope TTS 为可选，未配置时跳过语音输出
```

`.env.local` 已 gitignore，不要提交密钥。

## 桌面应用

```bash
npm run desktop  # 以 Windows 桌面窗口启动观澄
```

Electron 桌面端壳子已搭好，当前可用浏览器版（http://localhost:3000）。Electron 39 与 Node 22 兼容问题待解决。

## License

MIT
