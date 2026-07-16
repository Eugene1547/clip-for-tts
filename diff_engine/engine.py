"""引擎编排入口：单个配对的完整管线 + 产物落盘。

run_pair(screenshot_path, design_path, out_dir) 返回：
    {"status": "ok", "engine_version": ..., "diffs": [...]}          正常
    {"status": "unsupported", "reason": ..., "diffs": []}            长页面等

落盘产物（out_dir 通常是任务目录）：
    skeleton_screenshot.json / skeleton_design.json   骨架 JSON（LLM 层与调试用）
    debug/debug_detect_screenshot.jpg 等三张          debug=true 时的可视化图

管线链式结构：preprocess -> detect -> match -> measure，各阶段的输出即
下一阶段输入；后续 LLM 筛选层插在 measure 之后（吃 diffs + 骨架 JSON）。
"""

import json
import os

import cv2

from .config import load_config
from .debug_vis import draw_detect, draw_measure
from .detect import detect_elements
from .match import match_elements
from .measure import measure_pair
from .ocr import get_ocr
from .preprocess import UnsupportedImage, load_side


def _write_skeleton(path, side, elements, cfg):
    data = {
        "engine_version": cfg["engine"]["version"],
        "image": os.path.basename(side.path),
        "width": side.width,
        "height": side.height,
        "scale_px_per_pt": round(side.scale, 4),
        "status_bar_crop_px": side.crop_top,
        "elements": [e.as_dict() for e in elements],
    }
    with open(path, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)


def run_pair(screenshot_path, design_path, out_dir, cfg=None, log=print):
    """跑一个配对的完整管线。异常不在这里吞：调用方决定失败语义。"""
    cfg = cfg or load_config()
    try:
        shot = load_side(screenshot_path, cfg, is_screenshot=True)
        design = load_side(design_path, cfg, is_screenshot=False)
    except UnsupportedImage as e:
        return {"status": "unsupported", "reason": str(e),
                "engine_version": cfg["engine"]["version"], "diffs": []}

    ocr = get_ocr(cfg)
    shot_elems = detect_elements(shot, ocr, cfg, id_prefix="s")
    design_elems = detect_elements(design, ocr, cfg, id_prefix="d")

    matches, un_shot, un_design = match_elements(
        shot_elems, design_elems, shot, design, cfg)
    if un_shot or un_design:
        log(f"[engine] 未配对元素：截图 {len(un_shot)} 个、设计稿 {len(un_design)} 个"
            f"（v1 不产出候选，仅记录）")

    diffs, records = measure_pair(matches, shot, design, cfg)

    os.makedirs(out_dir, exist_ok=True)
    _write_skeleton(os.path.join(out_dir, "skeleton_screenshot.json"), shot, shot_elems, cfg)
    _write_skeleton(os.path.join(out_dir, "skeleton_design.json"), design, design_elems, cfg)

    if cfg["engine"]["debug"]:
        debug_dir = os.path.join(out_dir, "debug")
        os.makedirs(debug_dir, exist_ok=True)
        cv2.imwrite(os.path.join(debug_dir, "debug_detect_screenshot.jpg"),
                    draw_detect(shot, shot_elems, matches))
        cv2.imwrite(os.path.join(debug_dir, "debug_detect_design.jpg"),
                    draw_detect(design, design_elems, matches))
        cv2.imwrite(os.path.join(debug_dir, "debug_measure.jpg"),
                    draw_measure(shot, design, matches, records))

    return {"status": "ok", "engine_version": cfg["engine"]["version"],
            "diffs": diffs, "records": records,
            "stats": {"shot_elements": len(shot_elems),
                      "design_elements": len(design_elems),
                      "matched": len(matches),
                      "diff_candidates": len(diffs)}}
