"""预处理：坐标系换算与检测输入准备。

检测和 OCR 都在原始分辨率上跑，375pt 基准只是坐标换算
（scale = 宽度px / 375），缩放图片会损失边缘和小字精度。
截图裁掉顶部状态栏后再检测，但所有输出坐标都映射回未裁剪原图
（Element.bbox 的坐标纪律见 types.py）。
"""

import cv2

from .types import Side


class UnsupportedImage(Exception):
    """引擎不支持的输入（长页面、坏图），message 作为原因记录。"""


def load_side(path, cfg, is_screenshot):
    img = cv2.imread(path)
    if img is None:
        raise UnsupportedImage(f"图片无法读取：{path}")
    h, w = img.shape[:2]
    if h / w > cfg["long_page_ratio"]:
        raise UnsupportedImage(f"长页面（高宽比 {h / w:.2f} > {cfg['long_page_ratio']}），仅支持人工对比")
    scale = w / cfg["base_width_pt"]
    crop_top = round(cfg["status_bar_pt"] * scale) if is_screenshot else 0
    return Side(path=path, image=img, width=w, height=h, scale=scale, crop_top=crop_top)
