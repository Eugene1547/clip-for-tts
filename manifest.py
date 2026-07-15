"""manifest 生成模块：把保留下来的关键帧信息写成 manifest.json。

manifest_version 固定 "1.0"。后续复核界面 / 打标环节读这个文件，
字段只增不改，保证向后兼容。
"""

import json
import os
from datetime import datetime, timezone

MANIFEST_VERSION = "1.0"


def build_manifest(video_path, frames, hashes, params, stats):
    return {
        "manifest_version": MANIFEST_VERSION,
        "source_video": os.path.basename(video_path),
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "params": params,
        "stats": stats,
        "keyframes": [
            {
                "filename": os.path.basename(f.path),
                "timestamp": round(f.timestamp, 3),
                "phash": str(h),
            }
            for f, h in zip(frames, hashes)
        ],
    }


def write_manifest(manifest, path):
    with open(path, "w", encoding="utf-8") as fp:
        json.dump(manifest, fp, ensure_ascii=False, indent=2)
