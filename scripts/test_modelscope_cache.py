"""
测试 ModelScope 是否下载到 E 盘
"""
import os
from pathlib import Path

# 检查环境变量
cache_dir = os.environ.get('MODELSCOPE_CACHE', '未设置')
print(f"MODELSCOPE_CACHE = {cache_dir}")

# 检查实际缓存位置
home_cache = Path.home() / '.cache' / 'modelscope'
e_cache = Path('E:/modelscope/cache')

if e_cache.exists():
    print(f"\n[OK] E盘缓存目录存在: {e_cache}")
    models = list(e_cache.rglob('*'))
    print(f"  已有 {len(models)} 个文件/文件夹")
elif home_cache.exists():
    print(f"\n[!] 模型还在 C 盘: {home_cache}")
else:
    print("\n[OK] 还没有下载任何模型")
