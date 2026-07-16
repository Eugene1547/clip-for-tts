"""引擎内部共享数据结构。

坐标纪律（全管线唯一约定）：Element.bbox 一律是"各自原图（未裁剪）"上的
像素坐标 (x, y, w, h)。pt 值只在匹配/测量时临时换算（px / Side.scale），
不落入数据结构；对外输出的 0-1 归一化坐标只在 engine 出口处转换一次。
"""

from dataclasses import dataclass, field

# 骨架元素类型。card 是"既不是图片也不是按钮"的布局容器（卡片/分区框），
# 检测阶段无法再细分时的兜底类型。
ELEMENT_TYPES = ("image", "text", "button", "card")


@dataclass
class Element:
    id: str
    type: str                  # ELEMENT_TYPES 之一
    bbox: tuple                # (x, y, w, h) 原图像素
    text: str | None = None    # OCR 文字，非文本元素为 None
    confidence: float = 1.0    # 检测置信度（OCR 分数；容器框固定 1.0）

    @property
    def x(self): return self.bbox[0]

    @property
    def y(self): return self.bbox[1]

    @property
    def w(self): return self.bbox[2]

    @property
    def h(self): return self.bbox[3]

    @property
    def right(self): return self.bbox[0] + self.bbox[2]

    @property
    def bottom(self): return self.bbox[1] + self.bbox[3]

    @property
    def cx(self): return self.bbox[0] + self.bbox[2] / 2

    @property
    def cy(self): return self.bbox[1] + self.bbox[3] / 2

    def as_dict(self):
        return {"id": self.id, "type": self.type, "bbox": [round(v, 1) for v in self.bbox],
                "text": self.text, "confidence": round(self.confidence, 3)}


@dataclass
class Side:
    """一侧（截图或设计稿）的图像与坐标系信息。"""
    path: str
    image: object              # np.ndarray (BGR)
    width: int
    height: int
    scale: float               # px / pt，= width / base_width_pt
    crop_top: int = 0          # 检测时裁掉的顶部像素高度（截图状态栏）

    def to_pt(self, px):
        return px / self.scale

    def norm_bbox(self, bbox):
        """原图像素 bbox -> 契约要求的 0-1 归一化坐标（相对本侧原图宽高）。"""
        x, y, w, h = bbox
        return [round(x / self.width, 4), round(y / self.height, 4),
                round(w / self.width, 4), round(h / self.height, 4)]


@dataclass
class Match:
    """一对配对成功的元素及其置信度。"""
    shot: Element
    design: Element
    confidence: float


def iou(a, b):
    """两个 (x, y, w, h) 框的交并比。"""
    ax, ay, aw, ah = a
    bx, by, bw, bh = b
    ix = max(0, min(ax + aw, bx + bw) - max(ax, bx))
    iy = max(0, min(ay + ah, by + bh) - max(ay, by))
    inter = ix * iy
    union = aw * ah + bw * bh - inter
    return inter / union if union else 0.0


def contains(outer, inner, slack=2):
    """outer 框是否（允许 slack 像素误差地）完全包含 inner 框。"""
    ox, oy, ow, oh = outer
    ix, iy, iw, ih = inner
    return (ix >= ox - slack and iy >= oy - slack
            and ix + iw <= ox + ow + slack and iy + ih <= oy + oh + slack)
