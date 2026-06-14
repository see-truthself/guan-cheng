"""DashScope CosyVoice TTS — 一次性合成脚本，Node.js 调用"""
import os, sys, json
from pathlib import Path

# 从 .env 加载配置
env = {}
env_file = Path(__file__).resolve().parent.parent / ".env"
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

synth = SpeechSynthesizer(model=model, voice=voice_id, speech_rate=rate)
audio = synth.call(text[:1000])
sys.stdout.buffer.write(audio)
