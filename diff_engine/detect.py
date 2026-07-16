"""元素检测：OpenCV 容器框 + OCR 文本框 → 统一骨架元素列表。

流程：
1. 边缘检测 + 轮廓提取，过滤出矩形度高、面积达标的容器候选框；
2. 近重复嵌套框（IoU 高，同一元素的内外圈）只留外层，真实父子容器都保留；
3. OCR 文本框（在裁掉状态栏的图上跑，坐标映射回原图）；
4. 容器分类：小且含文本 → button；内部色彩丰富且几乎无文本 → image；其余 → card；
5. image 容器内部整体 mask：其内部的文本框和子容器全部丢弃，只留容器本身
   （图片内容不参与几何比较）；button 内的文本并入按钮本身，不重复出元素。

输出骨架元素列表 + 落盘 JSON 由 engine 统一处理。
"""

import cv2
import numpy as np

from .types import Element, contains, iou


def _detect_container_boxes(side, cfg):
    """返回候选容器框列表 [(x, y, w, h)]，原图坐标。"""
    d = cfg["detect"]
    img = side.image[side.crop_top:]
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    edges = cv2.Canny(gray, d["canny_low"], d["canny_high"])
    kernel = cv2.getStructuringElement(cv2.MORPH_RECT, (d["morph_kernel_px"],) * 2)
    edges = cv2.morphologyEx(edges, cv2.MORPH_CLOSE, kernel)
    contours, _ = cv2.findContours(edges, cv2.RETR_LIST, cv2.CHAIN_APPROX_SIMPLE)

    min_area = d["min_area_pt2"] * side.scale ** 2
    max_area = side.width * side.height * d["max_area_ratio"]
    boxes = []
    for c in contours:
        x, y, w, h = cv2.boundingRect(c)
        area = w * h
        if not (min_area <= area <= max_area):
            continue
        if cv2.contourArea(c) / area < d["rectangularity"]:
            continue
        boxes.append((x, y + side.crop_top, w, h))
    return _dedup_near_duplicates(boxes, d["dedup_iou"])


def _dedup_near_duplicates(boxes, dedup_iou):
    """去掉高 IoU 的近重复框（同一元素检出的内外圈），保留面积大的外层。

    真实父子容器（卡片套按钮）IoU 低，不受影响，两层都保留。
    """
    boxes = sorted(boxes, key=lambda b: b[2] * b[3], reverse=True)
    kept = []
    for b in boxes:
        if all(iou(b, k) < dedup_iou for k in kept):
            kept.append(b)
    return kept


def _text_cover_ratio(box, text_boxes):
    """容器内部被文本框覆盖的面积比例（近似：求和不去重叠）。"""
    x, y, w, h = box
    area = w * h
    covered = sum(
        t.bbox[2] * t.bbox[3] for t in text_boxes if contains(box, t.bbox)
    )
    return min(covered / area, 1.0) if area else 0.0


def _color_std(side, box):
    """容器内部的色彩标准差，photo 类内容显著高于纯色卡片/按钮。"""
    x, y, w, h = (int(v) for v in box)
    region = side.image[max(y, 0):y + h, max(x, 0):x + w]
    if region.size == 0:
        return 0.0
    return float(np.std(region))


def _classify_container(side, box, text_boxes, cfg):
    d = cfg["detect"]
    area_pt2 = (box[2] / side.scale) * (box[3] / side.scale)
    texts_inside = [t for t in text_boxes if contains(box, t.bbox)]
    cover = _text_cover_ratio(box, text_boxes)
    if (cover <= d["image_max_text_cover"]
            and _color_std(side, box) >= d["image_min_color_std"]):
        return "image"
    if texts_inside and area_pt2 <= d["button_max_area_pt2"]:
        return "button"
    return "card"


def detect_elements(side, ocr, cfg, id_prefix):
    """一侧的完整检测：返回骨架元素列表（坐标均为原图像素）。"""
    ocr_boxes = ocr.detect(side.image[side.crop_top:])
    text_boxes = [
        type(t)((t.bbox[0], t.bbox[1] + side.crop_top, t.bbox[2], t.bbox[3]),
                t.text, t.confidence)
        for t in ocr_boxes
    ]

    container_boxes = _detect_container_boxes(side, cfg)
    containers = [
        (box, _classify_container(side, box, text_boxes, cfg))
        for box in container_boxes
    ]

    # image 容器内部 mask：内部的子容器和文本全部丢弃（图片内容不参与比较）
    image_boxes = [box for box, kind in containers if kind == "image"]
    containers = [
        (box, kind) for box, kind in containers
        if kind == "image" or not any(
            box != ib and contains(ib, box) for ib in image_boxes)
    ]
    text_boxes = [
        t for t in text_boxes
        if not any(contains(ib, t.bbox) for ib in image_boxes)
    ]

    # button 的标签文本并入按钮本身：按钮已是一个元素，其内部文本不重复输出，
    # 但把文字挂到按钮上供匹配阶段做文字锚点。
    button_boxes = [box for box, kind in containers if kind == "button"]
    button_texts = {}
    remaining_texts = []
    for t in text_boxes:
        owner = next((b for b in button_boxes if contains(b, t.bbox)), None)
        if owner is not None:
            button_texts.setdefault(owner, []).append(t.text)
        else:
            remaining_texts.append(t)

    elements = []
    for i, (box, kind) in enumerate(containers):
        text = " ".join(button_texts.get(box, [])) or None if kind == "button" else None
        elements.append(Element(
            id=f"{id_prefix}c{i}", type=kind, bbox=box, text=text))
    for i, t in enumerate(remaining_texts):
        elements.append(Element(
            id=f"{id_prefix}t{i}", type="text", bbox=t.bbox,
            text=t.text, confidence=t.confidence))
    return elements
