#!/usr/bin/env python3
"""
观澄声音复刻 — 一行脚本：分离→上传→复刻→集成
==================================================
用法:
  python scripts/voice-clone.py <音频文件>                    # 完整流程
  python scripts/voice-clone.py <音频文件> --clean            # 先分离人声再复刻
  python scripts/voice-clone.py <音频文件> --url <公网URL>    # 已上传，直接复刻
  python scripts/voice-clone.py --test                        # 仅测试当前音色

前置：
  1. pip install dashscope soundfile scipy
  2. 环境变量 DASHSCOPE_API_KEY（.env 里已有）
  3. （可选）OSS_ACCESS_KEY_ID + OSS_ACCESS_KEY_SECRET 自动上传
"""

import os
import sys
import time
import json
import argparse
import subprocess
from pathlib import Path
from datetime import datetime

# 项目根目录
ROOT = Path(__file__).resolve().parent.parent
ENV_FILE = ROOT / ".env"

# ── 从 .env 加载配置 ──
def load_env():
    """从 .env 文件读取键值对"""
    env = {}
    if ENV_FILE.exists():
        for line in ENV_FILE.read_text(encoding="utf-8").split("\n"):
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                key, _, val = line.partition("=")
                env[key.strip()] = val.strip()
    return env

ENV = load_env()

DASHSCOPE_API_KEY = ENV.get("DASHSCOPE_API_KEY", os.getenv("DASHSCOPE_API_KEY", ""))
OSS_KEY_ID = ENV.get("OSS_ACCESS_KEY_ID", os.getenv("OSS_ACCESS_KEY_ID", ""))
OSS_KEY_SECRET = ENV.get("OSS_ACCESS_KEY_SECRET", os.getenv("OSS_ACCESS_KEY_SECRET", ""))
OSS_BUCKET = "guancheng-voice"
OSS_ENDPOINT = "oss-cn-beijing.aliyuncs.com"
OSS_URL_BASE = f"https://{OSS_BUCKET}.{OSS_ENDPOINT}"

DESKTOP = Path.home() / "Desktop"


# ═══════════════════════════════════════════
# Step 1: 音频处理（可选人声分离）
# ═══════════════════════════════════════════

def needs_cleaning(audio_path: Path) -> bool:
    """检查音频是否 16kHz 单声道，如果是则可能不用处理"""
    try:
        import soundfile as sf
        info = sf.info(str(audio_path))
        return False  # 不做推断，默认不处理
    except:
        return False


def clean_audio(input_path: Path, output_path: Path):
    """用 Demucs htdemucs 分离人声"""
    print(f"\n{'='*50}")
    print(f" 人声分离")
    print(f" 输入: {input_path}")
    print(f"{'='*50}")

    import torch
    import numpy as np
    import soundfile as sf
    from demucs import pretrained
    from demucs.apply import apply_model

    # 加载
    print(" 加载 htdemucs 模型...")
    model = pretrained.get_model("htdemucs")
    model.eval()
    model.to("cpu")

    # 读音频
    data, sr = sf.read(str(input_path))
    if data.ndim == 1:
        data = np.stack([data, data], axis=1)
    elif data.shape[1] == 1:
        data = np.tile(data, (1, 2))

    # 重采样
    if sr != model.samplerate:
        from scipy.signal import resample
        n = int(len(data) * model.samplerate / sr)
        data = resample(data, n, axis=0)
        sr = model.samplerate

    wav = torch.from_numpy(data.astype(np.float32)).T

    # 分离
    print(" 分离中（约 2 分钟）...")
    with torch.no_grad():
        sources = apply_model(model, wav[None], device="cpu")[0]

    # 提取人声
    names = model.sources
    idx = names.index("vocals") if "vocals" in names else 0
    vocals = sources[idx].cpu().numpy().T

    # 转单声道 16kHz
    if vocals.shape[1] > 1:
        vocals = np.mean(vocals, axis=1, keepdims=True)
    from scipy.signal import resample
    n_16k = int(len(vocals) * 16000 / sr)
    vocals_16k = resample(vocals.flatten(), n_16k)

    sf.write(str(output_path), vocals_16k.astype(np.float32), 16000)
    dur = len(vocals_16k) / 16000
    print(f" 完成: {output_path} ({dur:.1f}s)\n")
    return output_path


# ═══════════════════════════════════════════
# Step 2: 上传到 OSS
# ═══════════════════════════════════════════

def upload_to_oss(local_path: Path) -> str:
    """上传到 OSS，返回公网 URL。需要 OSS_ACCESS_KEY_ID"""
    if not OSS_KEY_ID or not OSS_KEY_SECRET:
        return None

    print(f"\n{'='*50}")
    print(f" 上传到 OSS")
    print(f"{'='*50}")

    try:
        import oss2
    except ImportError:
        print(" [!] 需要 oss2: pip install oss2")
        return None

    auth = oss2.Auth(OSS_KEY_ID, OSS_KEY_SECRET)
    bucket = oss2.Bucket(auth, OSS_ENDPOINT, OSS_BUCKET)

    remote_name = f"reference_{datetime.now():%Y%m%d_%H%M%S}.wav"
    print(f" 上传 {local_path.name} -> {remote_name}")

    bucket.put_object_from_file(remote_name, str(local_path))
    bucket.put_object_acl(remote_name, oss2.OBJECT_ACL_PUBLIC_READ)

    url = f"{OSS_URL_BASE}/{remote_name}"
    print(f" URL: {url}\n")
    return url


def manual_upload_guide(local_path: Path) -> str:
    """打印手动上传指引，返回用户输入的 URL"""
    print(f"\n{'='*50}")
    print(f" 手动上传到 OSS")
    print(f"{'='*50}")
    print(f" 文件: {local_path}")
    print()
    print(f" 1. 打开 https://oss.console.aliyun.com/bucket/oss-cn-beijing/guancheng-voice")
    print(f" 2. 上传 {local_path.name}")
    print(f" 3. 点文件 -> 设置 ACL 为公共读")
    print(f" 4. 复制公网 URL")
    print()

    # 尝试自动打开浏览器
    try:
        subprocess.Popen(["cmd", "/c", "start",
            "https://oss.console.aliyun.com/bucket/oss-cn-beijing/guancheng-voice"])
    except:
        pass

    url = input(" 粘贴 URL（回车跳过即只做本地处理）: ").strip()
    return url if url else None


# ═══════════════════════════════════════════
# Step 3: 声音复刻
# ═══════════════════════════════════════════

def clone_voice(audio_url: str, prefix: str = "gcvoice") -> str:
    """提交复刻 + 等待就绪，返回 voice_id"""
    import dashscope
    from dashscope.audio.tts_v2 import VoiceEnrollmentService

    dashscope.api_key = DASHSCOPE_API_KEY
    dashscope.base_http_api_url = "https://dashscope.aliyuncs.com/api/v1"

    print(f"\n{'='*50}")
    print(f" 声音复刻")
    print(f"{'='*50}")
    print(f" 音频: {audio_url}")
    print(f" 前缀: {prefix}")

    service = VoiceEnrollmentService()
    voice_id = service.create_voice(
        target_model="cosyvoice-v3.5-plus",
        prefix=prefix,
        url=audio_url,
    )
    print(f" voice_id: {voice_id}")

    print(" 等待音色就绪...")
    elapsed = 0
    while elapsed < 300:
        info = service.query_voice(voice_id=voice_id)
        status = info.get("status", "UNKNOWN")
        print(f"  [{elapsed:3d}s] {status}")
        if status == "OK":
            print(" 音色就绪！\n")
            return voice_id
        elif status == "UNDEPLOYED":
            raise RuntimeError("复刻失败")
        time.sleep(10)
        elapsed += 10

    raise TimeoutError("等待超时")


# ═══════════════════════════════════════════
# Step 4: 集成到项目
# ═══════════════════════════════════════════

def integrate_voice_id(voice_id: str):
    """更新 .env 中的 DASHSCOPE_TTS_VOICE"""
    if not ENV_FILE.exists():
        print(" [!] .env 不存在")
        return

    content = ENV_FILE.read_text(encoding="utf-8")
    lines = content.split("\n")
    new_lines = []
    for line in lines:
        if line.startswith("DASHSCOPE_TTS_VOICE="):
            new_lines.append(f"DASHSCOPE_TTS_VOICE={voice_id}")
        elif line.startswith("DASHSCOPE_TTS_MODEL="):
            new_lines.append("DASHSCOPE_TTS_MODEL=cosyvoice-v3.5-plus")
        else:
            new_lines.append(line)
    ENV_FILE.write_text("\n".join(new_lines), encoding="utf-8")

    # 同时保存到数据目录
    data_dir = ROOT / "data"
    data_dir.mkdir(exist_ok=True)
    voice_file = data_dir / "voice_id.txt"
    voice_file.write_text(voice_id)

    print(f" .env 已更新: DASHSCOPE_TTS_VOICE={voice_id}")
    print(f" voice_id 已保存: {voice_file}")


# ═══════════════════════════════════════════
# Step 5: 测试合成
# ═══════════════════════════════════════════

def test_synthesis(voice_id: str):
    """合成一段测试音频验证效果"""
    import dashscope
    from dashscope.audio.tts_v2 import SpeechSynthesizer

    dashscope.api_key = DASHSCOPE_API_KEY
    dashscope.base_http_api_url = "https://dashscope.aliyuncs.com/api/v1"

    print(f"\n{'='*50}")
    print(f" 测试合成")
    print(f"{'='*50}")

    output_dir = ROOT / "output_audio"
    output_dir.mkdir(exist_ok=True)

    tests = [
        ("zh_test", "嗯，你回来了。今天怎么样？我在这里。"),
        ("en_test", "Hey, you're back. How was your day? I'm here."),
    ]

    for name, text in tests:
        try:
            synth = SpeechSynthesizer(
                model="cosyvoice-v3.5-plus",
                voice=voice_id,
                speech_rate=1.0,
            )
            audio = synth.call(text)
            path = output_dir / f"{name}.mp3"
            path.write_bytes(audio)
            print(f" {name}: {path} ({len(audio)/1024:.1f} KB)")
        except Exception as e:
            print(f" {name}: FAIL - {e}")


# ═══════════════════════════════════════════
# Main
# ═══════════════════════════════════════════

def main():
    parser = argparse.ArgumentParser(description="观澄声音复刻自动化")
    parser.add_argument("audio", nargs="?", help="音频文件路径")
    parser.add_argument("--clean", action="store_true", help="先用人声分离去除背景音乐")
    parser.add_argument("--url", help="已上传的公网 URL（跳过上传步骤）")
    parser.add_argument("--prefix", default="gcvoice", help="音色前缀（小写字母+数字，<=10字符）")
    parser.add_argument("--test", action="store_true", help="仅测试当前音色")
    parser.add_argument("--skip-upload", action="store_true", help="跳过上传（已有URL）")
    args = parser.parse_args()

    if not DASHSCOPE_API_KEY:
        print("[!] 未设置 DASHSCOPE_API_KEY，请在 .env 中配置")
        sys.exit(1)

    # --test: 仅测试
    if args.test:
        voice_id = ENV.get("DASHSCOPE_TTS_VOICE", "")
        if not voice_id:
            print("[!] .env 中未找到 DASHSCOPE_TTS_VOICE")
            sys.exit(1)
        print(f"测试音色: {voice_id}")
        test_synthesis(voice_id)
        return

    if not args.audio:
        parser.print_help()
        sys.exit(1)

    audio_path = Path(args.audio).resolve()
    if not audio_path.exists():
        print(f"[!] 文件不存在: {audio_path}")
        sys.exit(1)

    print(f"\n{'#'*50}")
    print(f" 观澄声音复刻自动化")
    print(f"{'#'*50}")
    print(f" 输入: {audio_path}")
    print(f" 时间: {datetime.now():%Y-%m-%d %H:%M:%S}")

    # Step 1: 清理
    if args.clean:
        clean_out = DESKTOP / f"vocals_clean_{datetime.now():%Y%m%d_%H%M}.wav"
        audio_path = clean_audio(audio_path, clean_out)
    else:
        print("\n 跳过人声分离（加 --clean 启用）")

    # Step 2: 上传
    if args.url:
        audio_url = args.url
        print(f"\n 使用已有 URL: {audio_url}")
    else:
        audio_url = upload_to_oss(audio_path)
        if not audio_url:
            audio_url = manual_upload_guide(audio_path)

    if not audio_url:
        print("\n [!] 没有公网 URL，无法继续复刻。请上传后重新运行 --url")
        sys.exit(1)

    # Step 3: 复刻
    voice_id = clone_voice(audio_url, args.prefix)

    # Step 4: 集成
    integrate_voice_id(voice_id)

    # Step 5: 测试
    test_synthesis(voice_id)

    print(f"\n{'#'*50}")
    print(f" 完成！")
    print(f" voice_id: {voice_id}")
    print(f" 保存位置: data/voice_id.txt")
    print(f" 测试音频: output_audio/zh_test.mp3, en_test.mp3")
    print(f"{'#'*50}\n")


if __name__ == "__main__":
    main()
