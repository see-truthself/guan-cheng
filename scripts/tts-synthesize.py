"""DashScope CosyVoice TTS — 一次性合成脚本，Node.js 调用"""
import os, sys, json
from pathlib import Path

# 从 .env 和 .env.local 加载配置（后者覆盖前者）
env = {}
root = Path(__file__).resolve().parent.parent
for env_name in [".env", ".env.local"]:
    env_file = root / env_name
    if env_file.exists():
        for line in env_file.read_text(encoding="utf-8").split("\n"):
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                key, _, val = line.partition("=")
                env[key.strip()] = val.strip()

api_key = env.get("DASHSCOPE_API_KEY", "")
voice_id = env.get("DASHSCOPE_TTS_VOICE", "")
model = env.get("DASHSCOPE_TTS_MODEL", "cosyvoice-v3.5-plus")
rate = float(env.get("DASHSCOPE_TTS_RATE", "1.0"))

if not api_key or not voice_id:
    print(json.dumps({"ok": False, "error": "缺少 DASHSCOPE_API_KEY 或 DASHSCOPE_TTS_VOICE"}))
    sys.exit(1)

os.environ["DASHSCOPE_API_KEY"] = api_key

from dashscope.audio.tts_v2 import SpeechSynthesizer

text = sys.argv[1] if len(sys.argv) > 1 else sys.stdin.read().strip()
if not text:
    print(json.dumps({"ok": False, "error": "empty text"}))
    sys.exit(1)

# 解析命令行参数：--rate / --volume（Node.js 从心的 TTS 参数映射透传）
cli_rate = None
cli_volume = None
i = 2
while i < len(sys.argv):
    if sys.argv[i] == '--rate' and i + 1 < len(sys.argv):
        try: cli_rate = float(sys.argv[i + 1])
        except: pass
        i += 2
    elif sys.argv[i] == '--volume' and i + 1 < len(sys.argv):
        try: cli_volume = float(sys.argv[i + 1])
        except: pass
        i += 2
    else:
        i += 1

# rate：CLI 参数 > 环境变量 > 默认 1.0
effective_rate = cli_rate if cli_rate is not None else rate
# volume：CLI 参数 > 默认 50（SDK volume 值域 0-100）
effective_volume = cli_volume if cli_volume is not None else 50

# 过滤太短/纯标点的文本
clean = text.strip().strip('。！？；…、，,.:;!?\'"\\-— \n\r\t')
if len(clean) < 2:
    # 太短不合成，输出空（Node 侧会跳过）
    sys.stdout.buffer.write(b'')
    sys.exit(0)

synth = SpeechSynthesizer(model=model, voice=voice_id, speech_rate=effective_rate, volume=effective_volume)
audio = synth.call(text[:1000])
if audio is None:
    print(json.dumps({"ok": False, "error": "TTS returned no audio"}), file=sys.stderr)
    sys.exit(1)
sys.stdout.buffer.write(audio)
