# CLAUDE.md

This file provides guidance when working with this project.

## 项目定位

观澄智能交互体。不是阿良角色复刻，也不是通用 AI 助手，而是观澄自己的数字存在：宣纸上的一团墨，日常用于陪伴、思维陪练、写作反馈和英语口语练习。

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
浏览器 public/index.html（宣纸水墨 UI）
  ├─ 通话模式：MediaRecorder -> /api/asr -> /api/chat SSE -> TTS queue
  ├─ 聊天模式：textarea -> /api/chat SSE
  └─ 墨迹 Canvas：随状态变化

server.js（217 行）
  ├─ StepFun 云端 LLM（step-1o-turbo-vision）
  ├─ /api/chat，SSE 流式对话
  ├─ /api/asr，StepFun 语音识别（前端 base64 JSON 传输）
  ├─ /api/dashscope-tts，DashScope CosyVoice 声音复刻
  └─ /api/health，健康检查
```

## 关键设计

**系统提示词**：`buildSystemPrompt()` 从 `data/confidant.json` 读取核心身份（essence/nature）和分寸红线（L3），不在代码里硬编码人设。

**记忆**：当前只有 localStorage（关浏览器全忘），持久化待实现。confidant.json 保留 core + L3 红线。

**ASR**：前端 MediaRecorder 录音（webm/opus）→ base64 → POST /api/asr → StepFun stepaudio-2.5-asr-stream → 返回文字。替代浏览器 Web Speech API。

**TTS**：DashScope CosyVoice 声音复刻（阿里云百炼），Python 3.12 + dashscope SDK。按句切分，完整句子立即排队播放。

**通话状态机**：

`IDLE -> LISTENING -> PROCESSING -> SPEAKING -> LISTENING`

## 注意

- Express 5.x，不是 4.x。
- `.env` / `.env.local` 已 gitignore，密钥只放本地环境变量。
- `public/index.html` 已经偏大，继续加功能前优先拆分。
- 不主动提交 git，除非观澄明确要求。
- 僵尸文件（.backup/.clean/.old-*）已清理，版本管理交给 git。
