"""抽帧模块：ffmpeg 场景检测 + 固定间隔兜底，两路合并。

对外入口 extract_frames()，返回按时间排序、已落盘到 frames/ 的帧列表。
后续如果要换成 OpenCV / PySceneDetect，只需替换本模块。
"""

import os
import re
import shutil
import subprocess
import tempfile
from dataclasses import dataclass

# showinfo 滤镜打印在 stderr 中的帧时间戳
_PTS_RE = re.compile(r"pts_time:\s*([0-9]+(?:\.[0-9]+)?)")

# 合并两路结果时，间隔小于该秒数的帧视为同一帧（优先保留 scene 帧）
MERGE_MIN_GAP = 0.15


@dataclass
class Frame:
    timestamp: float  # 视频时间戳（秒）
    path: str         # 当前落盘路径
    source: str       # "scene" | "interval"


def find_ffmpeg():
    """定位 ffmpeg 可执行文件：环境变量 FFMPEG_BIN > PATH > imageio-ffmpeg 自带二进制。"""
    exe = os.environ.get("FFMPEG_BIN") or shutil.which("ffmpeg")
    if exe:
        return exe
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except ImportError:
        raise RuntimeError(
            "找不到 ffmpeg：请安装 ffmpeg 并加入 PATH，"
            "或运行 pip install imageio-ffmpeg 使用自带二进制"
        )


def _run_pass(ffmpeg, video_path, vf, out_dir, prefix, jpeg_quality):
    """跑一遍 ffmpeg 抽帧，返回 [(timestamp, filepath), ...]。

    vf 中必须带 showinfo，用于从 stderr 解析每一帧的 pts_time。
    """
    pattern = os.path.join(out_dir, f"{prefix}_%06d.jpg")
    cmd = [
        ffmpeg, "-hide_banner", "-nostdin",
        "-i", video_path,
        "-vf", vf,
        "-vsync", "vfr",
        "-q:v", str(jpeg_quality),
        pattern,
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, errors="replace")
    if proc.returncode != 0:
        raise RuntimeError(f"ffmpeg 抽帧失败（退出码 {proc.returncode}）：\n{proc.stderr[-2000:]}")

    timestamps = [float(m) for m in _PTS_RE.findall(proc.stderr)]
    files = sorted(
        f for f in os.listdir(out_dir)
        if f.startswith(prefix + "_") and f.endswith(".jpg")
    )
    if len(files) != len(timestamps):
        # 时间戳与文件数对不上时按最短对齐，避免整个流程中断
        n = min(len(files), len(timestamps))
        files, timestamps = files[:n], timestamps[:n]
    return [(ts, os.path.join(out_dir, f)) for ts, f in zip(timestamps, files)]


def _merge(scene_frames, interval_frames):
    """按时间戳合并两路帧；相距小于 MERGE_MIN_GAP 的只留一帧，scene 帧优先。"""
    all_frames = sorted(
        scene_frames + interval_frames,
        key=lambda f: (f.timestamp, 0 if f.source == "scene" else 1),
    )
    merged = []
    for f in all_frames:
        if merged and f.timestamp - merged[-1].timestamp < MERGE_MIN_GAP:
            if f.source == "scene" and merged[-1].source == "interval":
                merged[-1] = f
            continue
        merged.append(f)
    return merged


def extract_probe(video_path, timestamp, out_path, ffmpeg=None, jpeg_quality=2):
    """精确抽取指定时间点的单帧（用于稳定性验证的探针帧）。成功返回 True。"""
    if timestamp < 0:
        return False
    ffmpeg = ffmpeg or find_ffmpeg()
    cmd = [
        ffmpeg, "-hide_banner", "-nostdin",
        "-ss", f"{timestamp:.3f}", "-i", video_path,
        "-frames:v", "1", "-q:v", str(jpeg_quality), "-y", out_path,
    ]
    proc = subprocess.run(cmd, capture_output=True)
    return proc.returncode == 0 and os.path.isfile(out_path) and os.path.getsize(out_path) > 0


def extract_frames(video_path, frames_dir, scene_threshold, interval, jpeg_quality=2):
    """抽帧主流程。返回 (frames, counts)。

    frames: 合并后的 Frame 列表（已复制到 frames_dir，文件名带时间戳）
    counts: {"scene": n, "interval": n, "merged": n}
    """
    ffmpeg = find_ffmpeg()
    os.makedirs(frames_dir, exist_ok=True)

    with tempfile.TemporaryDirectory(prefix="extract_raw_") as tmp:
        scene_raw = _run_pass(
            ffmpeg, video_path,
            f"select='gt(scene,{scene_threshold})',showinfo",
            tmp, "scene", jpeg_quality,
        )
        interval_raw = _run_pass(
            ffmpeg, video_path,
            f"fps=1/{interval},showinfo",
            tmp, "interval", jpeg_quality,
        )

        scene_frames = [Frame(ts, p, "scene") for ts, p in scene_raw]
        interval_frames = [Frame(ts, p, "interval") for ts, p in interval_raw]
        merged = _merge(scene_frames, interval_frames)

        # 从临时目录移入 frames/，文件名带视频时间戳
        for f in merged:
            name = f"frame_{f.timestamp:09.3f}s_{f.source}.jpg"
            dest = os.path.join(frames_dir, name)
            shutil.move(f.path, dest)
            f.path = dest

    counts = {
        "scene": len(scene_frames),
        "interval": len(interval_frames),
        "merged": len(merged),
    }
    return merged, counts
