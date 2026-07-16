"""元素配对：截图元素 × 设计稿元素的加权匹配。

打分 = 中心距离 + 尺寸相近度 +（文本元素）OCR 文字相似度，全部在 pt
坐标系下比较（两侧分辨率不同，px 不可比）。text 只与 text 配对；
image/button/card 之间允许跨类型配对但打惩罚（检测阶段的分类本身有误差，
硬性同类会把"设计稿识别成 card、截图识别成 button"的同一元素拆散）。

匹配策略：所有过闸（中心距离上限）的候选对按得分降序贪心取用，
双方都未被占用才成对——等价于逐轮互为最优。
"""

import difflib

from .types import Match


def _pt_bbox(elem, side):
    return tuple(v / side.scale for v in elem.bbox)


def _score(shot, design, shot_side, design_side, cfg):
    m = cfg["match"]
    if (shot.type == "text") != (design.type == "text"):
        return None
    sx, sy, sw, sh = _pt_bbox(shot, shot_side)
    dx, dy, dw, dh = _pt_bbox(design, design_side)

    dist = ((sx + sw / 2 - dx - dw / 2) ** 2 + (sy + sh / 2 - dy - dh / 2) ** 2) ** 0.5
    if dist > m["max_center_dist_pt"]:
        return None
    dist_score = 1 - dist / m["max_center_dist_pt"]

    size_score = (min(sw, dw) / max(sw, dw)) * (min(sh, dh) / max(sh, dh)) \
        if min(sw, dw, sh, dh) > 0 else 0

    if shot.type == "text" and shot.text and design.text:
        text_score = difflib.SequenceMatcher(None, shot.text, design.text).ratio()
        score = (m["w_dist"] * dist_score + m["w_size"] * size_score
                 + m["w_text"] * text_score)
    else:
        # 无文字锚点：w_text 的权重按比例摊给距离和尺寸
        total = m["w_dist"] + m["w_size"]
        score = (m["w_dist"] / total) * dist_score + (m["w_size"] / total) * size_score

    if shot.type != design.type:
        score *= m["cross_type_penalty"]
    return score


def match_elements(shot_elems, design_elems, shot_side, design_side, cfg):
    """返回 (matches, unmatched_shot, unmatched_design)。

    未配对元素本期不产出候选差异（v1 范围只有边距/间距/对齐），
    由 engine 记日志留追溯。
    """
    candidates = []
    for s in shot_elems:
        for d in design_elems:
            score = _score(s, d, shot_side, design_side, cfg)
            if score is not None:
                candidates.append((score, s, d))
    candidates.sort(key=lambda c: c[0], reverse=True)

    matches, used_s, used_d = [], set(), set()
    for score, s, d in candidates:
        if s.id in used_s or d.id in used_d:
            continue
        used_s.add(s.id)
        used_d.add(d.id)
        matches.append(Match(shot=s, design=d, confidence=round(score, 3)))

    unmatched_shot = [e for e in shot_elems if e.id not in used_s]
    unmatched_design = [e for e in design_elems if e.id not in used_d]
    return matches, unmatched_shot, unmatched_design
