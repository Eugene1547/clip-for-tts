#!/usr/bin/env python3
"""录屏拆解工具：mp4 录屏 -> 去重后的页面截图 + manifest.json

命令行用法：
    python extract.py input.mp4 --scene-threshold 0.3 --interval 2 --hash-distance 8

也可以作为模块调用（供任务台等上层程序使用）：
    from extract import run_pipeline
    stats = run_pipeline("input.mp4", "out/xxx", progress=lambda pct: ...)
"""

import argparse
import glob
import os
import shutil
import sys
import tempfile

from frame_extract import extract_frames, extract_probe
from dedup import compute_hash, compute_hashes, filter_stable, dedup_adjacent
from manifest import build_manifest, write_manifest

# 嫌疑帧二次验证：抽取 t + PROBE_DELTA 秒的探针帧比对（视频末尾则向前取）
PROBE_DELTA = 0.5


def make_probe_hash(video_path, tmpdir):
    """返回 probe_hash(timestamp) 回调：抽取 t+PROBE_DELTA 的探针帧并算 pHash。

    抽不到（接近视频末尾）就向前取 t-PROBE_DELTA；都失败返回 None。
    """
    def probe_hash(timestamp):
        for t in (timestamp + PROBE_DELTA, timestamp - PROBE_DELTA):
            out = os.path.join(tmpdir, f"probe_{t:.3f}.jpg")
            if extract_probe(video_path, t, out):
                return compute_hash(out)
        return None
    return probe_hash


def clean_dir(path):
    """清掉目录里上一次运行产出的帧文件，避免多次运行结果混在一起。"""
    os.makedirs(path, exist_ok=True)
    for f in glob.glob(os.path.join(path, "frame_*.jpg")):
        os.remove(f)


def run_pipeline(video_path, output_dir=".", scene_threshold=0.3, interval=2.0,
                 hash_distance=8, stable_distance=10, progress=None, log=print):
    """完整管线：抽帧 -> 稳定帧过滤 -> 相邻去重 -> manifest。

    progress: 可选回调 progress(pct: int)，粗粒度进度（0-100）。
    log:      日志输出函数，默认 print；传 lambda *a: None 可静音。
    返回 manifest 里的 stats 字典。
    """
    if not os.path.isfile(video_path):
        raise FileNotFoundError(f"找不到输入文件 {video_path}")

    def report(pct):
        if progress:
            progress(pct)

    frames_dir = os.path.join(output_dir, "frames")
    keyframes_dir = os.path.join(output_dir, "keyframes")
    manifest_path = os.path.join(output_dir, "manifest.json")
    clean_dir(frames_dir)
    clean_dir(keyframes_dir)
    report(5)

    # 1. 抽帧：场景检测 + 固定间隔兜底，合并
    log(f"[1/4] 抽帧中（场景阈值 {scene_threshold}，间隔 {interval}s）...")
    frames, counts = extract_frames(video_path, frames_dir, scene_threshold, interval)
    log(f"      场景检测 {counts['scene']} 帧 + 间隔兜底 {counts['interval']} 帧"
        f"，合并后 {counts['merged']} 帧 -> {frames_dir}/")
    if not frames:
        raise RuntimeError("没有抽到任何帧，请检查输入视频")
    report(45)

    # 2. 稳定帧过滤：去掉转场动画和半加载页面
    log(f"[2/4] 稳定帧过滤中（阈值 {stable_distance}）...")
    hashes = compute_hashes(frames)
    with tempfile.TemporaryDirectory(prefix="extract_probe_") as probe_tmp:
        stable_frames, stable_hashes, unstable_dropped, rescued = filter_stable(
            frames, hashes, stable_distance,
            probe_hash=make_probe_hash(video_path, probe_tmp))
    log(f"      丢弃不稳定帧 {unstable_dropped} 张（探针验证救回 {rescued} 张）"
        f"，剩 {len(stable_frames)} 张")
    report(85)

    # 3. 相邻帧去重
    log(f"[3/4] 相邻帧去重中（pHash 距离阈值 {hash_distance}）...")
    kept_frames, kept_hashes, dup_dropped = dedup_adjacent(
        stable_frames, stable_hashes, hash_distance)
    for f in kept_frames:
        shutil.copy2(f.path, os.path.join(keyframes_dir, os.path.basename(f.path)))
    log(f"      丢弃重复帧 {dup_dropped} 张，保留 {len(kept_frames)} 张 -> {keyframes_dir}/")
    report(95)

    # 4. 生成 manifest.json
    log("[4/4] 生成 manifest.json ...")
    params = {
        "scene_threshold": scene_threshold,
        "interval": interval,
        "hash_distance": hash_distance,
        "stable_distance": stable_distance,
    }
    stats = {
        "total_extracted": counts["merged"],
        "scene_frames": counts["scene"],
        "interval_frames": counts["interval"],
        "unstable_dropped": unstable_dropped,
        "probe_rescued": rescued,
        "duplicate_dropped": dup_dropped,
        "kept": len(kept_frames),
    }
    manifest = build_manifest(video_path, kept_frames, kept_hashes, params, stats)
    write_manifest(manifest, manifest_path)
    report(100)

    log("")
    log("完成。统计：")
    log(f"  总抽帧数    {stats['total_extracted']}")
    log(f"  去重丢弃数  {unstable_dropped + dup_dropped}"
        f"（不稳定 {unstable_dropped} + 重复 {dup_dropped}）")
    log(f"  最终保留数  {stats['kept']}")
    log(f"  manifest    {manifest_path}")
    return stats


def parse_args():
    p = argparse.ArgumentParser(description="把 App 操作录屏拆解成去重后的页面截图 + manifest.json")
    p.add_argument("video", help="输入录屏文件（mp4）")
    p.add_argument("--scene-threshold", type=float, default=0.3,
                   help="ffmpeg 场景检测阈值，越小越敏感（默认 0.3）")
    p.add_argument("--interval", type=float, default=2,
                   help="固定间隔抽帧的间隔秒数（默认 2）")
    p.add_argument("--hash-distance", type=int, default=8,
                   help="相邻帧去重的 pHash 距离阈值，小于等于该值视为重复（默认 8）")
    p.add_argument("--stable-distance", type=int, default=10,
                   help="稳定帧判断的 pHash 距离阈值，与前后帧距离都超过该值的帧视为转场/加载中，丢弃（默认 10）")
    p.add_argument("--output-dir", default=".",
                   help="输出根目录，frames/、keyframes/、manifest.json 都放在这里（默认当前目录）")
    return p.parse_args()


def main():
    args = parse_args()
    try:
        run_pipeline(args.video, args.output_dir,
                     scene_threshold=args.scene_threshold, interval=args.interval,
                     hash_distance=args.hash_distance, stable_distance=args.stable_distance)
    except (FileNotFoundError, RuntimeError) as e:
        sys.exit(f"错误：{e}")


if __name__ == "__main__":
    main()
