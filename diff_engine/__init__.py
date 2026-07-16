"""走查对比引擎：截图 × 设计稿的几何差异检测（纯 CV + OCR，无 LLM）。

对外入口：
    from diff_engine import run_pair
    result = run_pair(screenshot_path, design_path, out_dir)

管线：preprocess -> detect -> match -> measure（后续 LLM 筛选层插在 measure 后）。
全部阈值在 config.yaml。
"""

from .engine import run_pair

__all__ = ["run_pair"]
