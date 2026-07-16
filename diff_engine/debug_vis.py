"""调试可视化：三张图，人工核对检测、配对、测量是否正确。

1. debug_detect_screenshot.jpg  截图检测框（按类型着色 + 元素 id）
2. debug_detect_design.jpg      设计稿检测框（配对成功的元素两侧同色同编号）
3. debug_measure.jpg            双图并排 + 每条测量线和数值（超容差标红）

配对着色：配对对按序号从调色板取色，两侧同色同编号；未配对元素灰色虚线感
（细线）+ 仅元素 id。
"""

import cv2
import numpy as np

TYPE_COLOR = {  # BGR
    "text": (200, 140, 0),
    "image": (0, 160, 230),
    "button": (90, 60, 220),
    "card": (140, 160, 60),
}
UNMATCHED_COLOR = (150, 150, 150)
OVER_COLOR = (60, 60, 230)   # 超容差红
OK_COLOR = (120, 190, 90)    # 容差内绿

# 配对同色调色板（两侧同下标同色）
PALETTE = [
    (60, 76, 231), (18, 156, 243), (113, 204, 46), (219, 152, 52),
    (182, 89, 155), (34, 126, 230), (156, 188, 26), (184, 126, 55),
    (43, 57, 192), (133, 160, 22), (167, 76, 64), (74, 195, 139),
]


def _thick(side):
    return max(2, round(side.scale))


def _label(img, text, org, color, scale):
    cv2.putText(img, text, (int(org[0]), int(org[1])),
                cv2.FONT_HERSHEY_SIMPLEX, scale, (255, 255, 255),
                round(scale * 6) + 2, cv2.LINE_AA)
    cv2.putText(img, text, (int(org[0]), int(org[1])),
                cv2.FONT_HERSHEY_SIMPLEX, scale, color,
                round(scale * 2) + 1, cv2.LINE_AA)


def draw_detect(side, elements, matches):
    """一侧的检测框图：配对元素同色同编号，未配对灰色。"""
    img = side.image.copy()
    t = _thick(side)
    font = side.scale * 0.32
    match_index = {}
    for i, m in enumerate(matches):
        match_index[m.shot.id] = i
        match_index[m.design.id] = i

    for e in elements:
        x, y, w, h = (int(v) for v in e.bbox)
        i = match_index.get(e.id)
        if i is None:
            color, tag = UNMATCHED_COLOR, e.id
            cv2.rectangle(img, (x, y), (x + w, y + h), color, max(t - 1, 1))
        else:
            color, tag = PALETTE[i % len(PALETTE)], f"#{i} {e.id}"
            cv2.rectangle(img, (x, y), (x + w, y + h), color, t)
        _label(img, f"{tag} {e.type}", (x + t, y - t * 2), color, font)
    return img


def _draw_measure_line(img, p1, p2, value, over, side):
    color = OVER_COLOR if over else OK_COLOR
    t = _thick(side)
    cv2.line(img, (int(p1[0]), int(p1[1])), (int(p2[0]), int(p2[1])), color, t)
    mid = ((p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2)
    _label(img, f"{value:g}", mid, color, side.scale * 0.3)


def draw_measure(shot_side, design_side, matches, records):
    """双图并排的测量叠加图。records 里的元素 id 映射回框位置画测量线。"""
    elems = {}
    for m in matches:
        elems[m.shot.id] = (m.shot, "shot")
        elems[m.design.id] = (m.design, "design")

    shot_img = shot_side.image.copy()
    design_img = design_side.image.copy()

    def img_of(kind):
        return shot_img if kind == "shot" else design_img

    def side_of(kind):
        return shot_side if kind == "shot" else design_side

    for r in records:
        for id_field, val_field in (("design_elem", "expected"), ("shot_elem", "measured")):
            ids = r[id_field].split("+")
            if any(i not in elems for i in ids):
                continue
            first, kind = elems[ids[0]]
            img, side = img_of(kind), side_of(kind)
            over = r["over_tolerance"]
            if r["measure"] == "margin" and len(ids) == 1:
                y = first.cy
                if r["edge"] == "left":
                    _draw_measure_line(img, (0, y), (first.x, y), r[val_field], over, side)
                else:
                    _draw_measure_line(img, (first.right, y), (side.width, y),
                                       r[val_field], over, side)
            elif r["measure"] == "spacing" and len(ids) == 2:
                second = elems[ids[1]][0]
                x = (max(first.x, second.x) + min(first.right, second.right)) / 2
                _draw_measure_line(img, (x, first.bottom), (x, second.y),
                                   r[val_field], over, side)
            elif r["measure"] == "alignment" and over:
                xs = [elems[i][0].x for i in ids]
                top = min(elems[i][0].y for i in ids)
                bottom = max(elems[i][0].bottom for i in ids)
                _draw_measure_line(img, (min(xs), top), (min(xs), bottom),
                                   r[val_field], over, side)

    # 等高并排：设计稿按截图高度等比缩放
    h = shot_side.height
    dw = round(design_side.width * h / design_side.height)
    design_resized = cv2.resize(design_img, (dw, h))
    gutter = np.full((h, 16, 3), 255, dtype=np.uint8)
    return np.hstack([shot_img, gutter, design_resized])
