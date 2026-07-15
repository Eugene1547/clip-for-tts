"""去重清洗模块：pHash 稳定帧过滤 + 相邻帧去重。

输入抽帧模块产出的 Frame 列表（按时间排序），输出保留下来的帧及其哈希。
后续如果要换感知哈希算法（dHash / CLIP embedding 等），只需替换本模块。
"""

from PIL import Image
import imagehash


def compute_hash(image_path):
    """单张图片的 pHash。"""
    return imagehash.phash(Image.open(image_path))


def compute_hashes(frames):
    """逐帧计算 pHash，与 frames 一一对应。"""
    return [compute_hash(f.path) for f in frames]


def filter_stable(frames, hashes, stable_distance, probe_hash=None):
    """稳定帧过滤：与前一帧或后一帧几乎无变化的才保留。

    转场动画帧、半加载页面通常与前后采样帧都差异很大，会被过滤掉。
    但"只被采到一次的短停留页面"也符合这个特征，所以对嫌疑帧做二次验证：
    probe_hash(timestamp) 抽取该时刻附近的探针帧算哈希，画面短时间内没变
    就是真实页面（救回），还在变就是转场/加载中（丢弃）。
    首帧、尾帧无法双向验证时倾向保留（首屏 / 最终页面宁可多留给人工复核）。
    返回 (stable_frames, stable_hashes, dropped_count, rescued_count)。
    """
    stable_frames, stable_hashes = [], []
    rescued = 0
    n = len(frames)
    for i, (f, h) in enumerate(zip(frames, hashes)):
        prev_d = h - hashes[i - 1] if i > 0 else None
        next_d = hashes[i + 1] - h if i < n - 1 else None

        stable = (
            (prev_d is not None and prev_d <= stable_distance)
            or (next_d is not None and next_d <= stable_distance)
            or (prev_d is None)   # 首帧
            or (next_d is None)   # 尾帧
        )
        if not stable and probe_hash is not None:
            ph = probe_hash(f.timestamp)
            if ph is not None and (h - ph) <= stable_distance:
                stable = True
                rescued += 1
        if stable:
            stable_frames.append(f)
            stable_hashes.append(h)
    return stable_frames, stable_hashes, n - len(stable_frames), rescued


def dedup_adjacent(frames, hashes, hash_distance):
    """相邻帧去重：与上一张保留帧的哈希距离小于等于阈值则丢弃。

    只做时序相邻去重，A→B→A 的回访页面会保留两次，交给人工复核处理。
    返回 (kept_frames, kept_hashes, dropped_count)。
    """
    kept_frames, kept_hashes = [], []
    for f, h in zip(frames, hashes):
        if kept_hashes and (h - kept_hashes[-1]) <= hash_distance:
            continue
        kept_frames.append(f)
        kept_hashes.append(h)
    return kept_frames, kept_hashes, len(frames) - len(kept_frames)
