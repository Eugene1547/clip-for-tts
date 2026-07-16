"""测量与比对：margin / spacing / alignment 三类几何测量。

全部在 375pt 基准坐标系下比较（两侧分辨率不同，px 不可比）。
取对纪律：一切以设计稿侧为准——设计稿确定"哪两个元素相邻"、
"哪些元素成对齐组"，再取各自匹配到的截图元素测同一关系；
任一方未匹配就跳过，避免截图侧多检/漏检导致相邻关系整体错位。

输出两份：
- diffs：超容差的候选差异（契约格式，bbox 为各自原图的 0-1 归一化坐标，
  spacing/margin 的 bbox 是间隙区域本身，标记点落在间隙中央）；
- records：全部测量记录（含未超容差的），供 evaluate.py 出 CSV 人工抽查。
"""


def _pt(elem, side):
    """元素 bbox 换算到 pt：(x, y, w, h, right, bottom)。"""
    x, y, w, h = (v / side.scale for v in elem.bbox)
    return x, y, w, h, x + w, y + h


def _gap_bbox_vertical(a, b):
    """a、b 两元素（同侧，px）之间的垂直间隙区域 bbox。"""
    x = max(a.x, b.x)
    right = min(a.right, b.right)
    return (x, a.bottom, max(right - x, 1), max(b.y - a.bottom, 1))


def _make_diff(kind, shot_bbox, design_bbox, expected, measured,
               confidence, shot_side, design_side, cfg):
    return {
        "type": kind,
        "bbox_screenshot": shot_side.norm_bbox(shot_bbox),
        "bbox_design": design_side.norm_bbox(design_bbox),
        "expected": round(expected, 1),
        "measured": round(measured, 1),
        "unit": "pt",
        "confidence": confidence,
        "low_confidence": confidence < cfg["match"]["min_confidence"],
    }


def _measure_margins(matches, shot_side, design_side, cfg, diffs, records):
    base_w = cfg["base_width_pt"]
    tol = cfg["measure"]["margin_tolerance_pt"]
    for m in matches:
        sx, sy, sw, sh, sright, _ = _pt(m.shot, shot_side)
        dx, dy, dw, dh, dright, _ = _pt(m.design, design_side)
        for edge, expected, measured in (
            ("left", dx, sx),
            ("right", base_w - dright, base_w - sright),
        ):
            over = abs(measured - expected) > tol
            records.append({
                "measure": "margin", "edge": edge,
                "design_elem": m.design.id, "shot_elem": m.shot.id,
                "expected": round(expected, 1), "measured": round(measured, 1),
                "delta": round(measured - expected, 1), "over_tolerance": over,
                "confidence": m.confidence,
            })
            if not over:
                continue
            if edge == "left":
                shot_bbox = (0, m.shot.y, max(m.shot.x, 1), m.shot.h)
                design_bbox = (0, m.design.y, max(m.design.x, 1), m.design.h)
            else:
                shot_bbox = (m.shot.right, m.shot.y,
                             max(shot_side.width - m.shot.right, 1), m.shot.h)
                design_bbox = (m.design.right, m.design.y,
                               max(design_side.width - m.design.right, 1), m.design.h)
            diffs.append(_make_diff("margin", shot_bbox, design_bbox,
                                    expected, measured, m.confidence,
                                    shot_side, design_side, cfg))


def _adjacent_design_pairs(matches, design_side, cfg):
    """设计稿侧的垂直相邻元素对：按 y 排序，找正下方有足够水平重叠的最近元素。"""
    ms = cfg["measure"]
    ordered = sorted(matches, key=lambda m: m.design.y)
    pairs = []
    for i, a in enumerate(ordered):
        _, _, aw, _, aright, abottom = _pt(a.design, design_side)
        best = None
        for b in ordered[i + 1:]:
            bx, by, bw, _, bright, _ = _pt(b.design, design_side)
            gap = by - abottom
            if gap < 0:
                continue
            if gap > ms["max_spacing_pt"]:
                break
            overlap = min(aright, bright) - max(a.design.x / design_side.scale, bx)
            if overlap / min(aw, bw) < ms["min_overlap_ratio"]:
                continue
            if best is None or gap < best[1]:
                best = (b, gap)
        if best:
            pairs.append((a, best[0]))
    return pairs


def _measure_spacing(matches, shot_side, design_side, cfg, diffs, records):
    tol = cfg["measure"]["spacing_tolerance_pt"]
    for a, b in _adjacent_design_pairs(matches, design_side, cfg):
        _, _, _, _, _, da_bottom = _pt(a.design, design_side)
        _, db_y, _, _, _, _ = _pt(b.design, design_side)
        _, _, _, _, _, sa_bottom = _pt(a.shot, shot_side)
        _, sb_y, _, _, _, _ = _pt(b.shot, shot_side)
        expected = db_y - da_bottom
        measured = sb_y - sa_bottom
        confidence = min(a.confidence, b.confidence)
        over = abs(measured - expected) > tol
        records.append({
            "measure": "spacing", "edge": "",
            "design_elem": f"{a.design.id}+{b.design.id}",
            "shot_elem": f"{a.shot.id}+{b.shot.id}",
            "expected": round(expected, 1), "measured": round(measured, 1),
            "delta": round(measured - expected, 1), "over_tolerance": over,
            "confidence": confidence,
        })
        if over:
            diffs.append(_make_diff(
                "spacing",
                _gap_bbox_vertical(a.shot, b.shot),
                _gap_bbox_vertical(a.design, b.design),
                expected, measured, confidence, shot_side, design_side, cfg))


def _align_groups(matches, design_side, cfg):
    """设计稿侧按左边缘聚类成对齐组（相邻左缘差 ≤ eps 归入同组）。"""
    eps = cfg["measure"]["align_group_eps_pt"]
    ordered = sorted(matches, key=lambda m: m.design.x / design_side.scale)
    groups, cur = [], []
    for m in ordered:
        x = m.design.x / design_side.scale
        if cur and x - cur[-1].design.x / design_side.scale > eps:
            groups.append(cur)
            cur = []
        cur.append(m)
    if cur:
        groups.append(cur)
    return [g for g in groups if len(g) >= 2]


def _measure_alignment(matches, shot_side, design_side, cfg, diffs, records):
    tol = cfg["measure"]["alignment_tolerance_pt"]
    for group in _align_groups(matches, design_side, cfg):
        design_xs = [m.design.x / design_side.scale for m in group]
        shot_xs = [m.shot.x / shot_side.scale for m in group]
        expected = max(design_xs) - min(design_xs)
        measured = max(shot_xs) - min(shot_xs)
        confidence = min(m.confidence for m in group)
        over = measured > tol
        records.append({
            "measure": "alignment", "edge": "left",
            "design_elem": "+".join(m.design.id for m in group),
            "shot_elem": "+".join(m.shot.id for m in group),
            "expected": round(expected, 1), "measured": round(measured, 1),
            "delta": round(measured - expected, 1), "over_tolerance": over,
            "confidence": confidence,
        })
        if not over:
            continue
        # 标记点锚在偏离组内中位线最远的那个元素上
        median = sorted(shot_xs)[len(shot_xs) // 2]
        worst = max(group, key=lambda m: abs(m.shot.x / shot_side.scale - median))
        diffs.append(_make_diff(
            "alignment", worst.shot.bbox, worst.design.bbox,
            expected, measured, confidence, shot_side, design_side, cfg))


def measure_pair(matches, shot_side, design_side, cfg):
    """三类测量的总入口，返回 (diffs, records)。"""
    diffs, records = [], []
    _measure_margins(matches, shot_side, design_side, cfg, diffs, records)
    _measure_spacing(matches, shot_side, design_side, cfg, diffs, records)
    _measure_alignment(matches, shot_side, design_side, cfg, diffs, records)
    return diffs, records
