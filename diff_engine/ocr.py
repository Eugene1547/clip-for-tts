"""OCR 抽象层：统一输出文本框列表，后端可切换。

PaddleOCR 单实例只加载一种语言模型，配置 langs 里的每种语言各跑一遍
再按 IoU 合并（阿语界面常混排英文数字价格，ch 模型与 arabic 模型互补）。
RapidOCR 是应急降级（自带中英模型、离线零下载），阿语支持弱。

对上层的唯一接口：get_ocr(cfg) -> backend；backend.detect(img_bgr) -> [TextBox]。
模型实例进程内缓存，加载只发生一次。
"""

from dataclasses import dataclass

from .types import iou


@dataclass
class TextBox:
    bbox: tuple        # (x, y, w, h)，相对传入图像的像素坐标
    text: str
    confidence: float


_backend_cache = None


def get_ocr(cfg):
    global _backend_cache
    if _backend_cache is None:
        name = cfg["ocr"]["backend"]
        if name == "paddle":
            _backend_cache = _PaddleBackend(cfg["ocr"])
        elif name == "rapid":
            _backend_cache = _RapidBackend(cfg["ocr"])
        else:
            raise ValueError(f"未知 OCR 后端 {name}（可选 paddle / rapid）")
    return _backend_cache


def _merge_multilang(groups, merge_iou):
    """多语言各跑一遍的结果合并：IoU 高于阈值视为同一文本框，保留置信度高者。"""
    merged = []
    for boxes in groups:
        for b in boxes:
            dup = next((m for m in merged if iou(m.bbox, b.bbox) >= merge_iou), None)
            if dup is None:
                merged.append(b)
            elif b.confidence > dup.confidence:
                merged[merged.index(dup)] = b
    return merged


def _poly_to_bbox(poly):
    """OCR 返回的四点多边形 -> 轴对齐 (x, y, w, h)。"""
    xs = [p[0] for p in poly]
    ys = [p[1] for p in poly]
    return (min(xs), min(ys), max(xs) - min(xs), max(ys) - min(ys))


class _PaddleBackend:
    def __init__(self, ocr_cfg):
        from paddleocr import PaddleOCR
        self.cfg = ocr_cfg
        common = {
            # 只做文本检测 + 识别，关掉文档方向/矫正等额外模型（更快，少下模型）
            "use_doc_orientation_classify": False,
            "use_doc_unwarping": False,
            "use_textline_orientation": False,
        }
        self.engines = []
        for lang in ocr_cfg["langs"]:
            kwargs = dict(common, lang=lang)
            # 离线模型：model_dir/{lang}/det、model_dir/{lang}/rec（见 README「离线模型」）
            if ocr_cfg.get("model_dir"):
                import os
                base = os.path.join(ocr_cfg["model_dir"], lang)
                kwargs["text_detection_model_dir"] = os.path.join(base, "det")
                kwargs["text_recognition_model_dir"] = os.path.join(base, "rec")
            self.engines.append(PaddleOCR(**kwargs))

    def _detect_one(self, engine, img):
        boxes = []
        for res in engine.predict(img) or []:
            polys = res.get("rec_polys") or res.get("dt_polys") or []
            texts = res.get("rec_texts") or []
            scores = res.get("rec_scores") or []
            for poly, text, score in zip(polys, texts, scores):
                if score < self.cfg["min_confidence"] or not text.strip():
                    continue
                boxes.append(TextBox(_poly_to_bbox(poly), text.strip(), float(score)))
        return boxes

    def detect(self, img):
        groups = [self._detect_one(e, img) for e in self.engines]
        return _merge_multilang(groups, self.cfg["merge_iou"])


class _RapidBackend:
    def __init__(self, ocr_cfg):
        from rapidocr_onnxruntime import RapidOCR
        self.cfg = ocr_cfg
        self.engine = RapidOCR()

    def detect(self, img):
        result, _ = self.engine(img)
        boxes = []
        for poly, text, score in result or []:
            if float(score) < self.cfg["min_confidence"] or not text.strip():
                continue
            boxes.append(TextBox(_poly_to_bbox(poly), text.strip(), float(score)))
        return boxes
