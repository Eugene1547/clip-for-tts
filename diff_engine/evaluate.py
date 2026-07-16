"""批量评测：跑指定任务/配对的引擎，输出全部测量记录 CSV 供人工抽查。

用法（项目根目录）：
    python -m diff_engine.evaluate --task <task_id>            # 该任务全部配对
    python -m diff_engine.evaluate --pair <pair_id> [...]      # 指定配对
    python -m diff_engine.evaluate --task <task_id> --csv out.csv

CSV 列：pair_id、measure（margin/spacing/alignment）、edge、双侧元素 id、
expected、measured、delta、over_tolerance、confidence。
debug 图与骨架 JSON 照常写入各任务目录（config.yaml engine.debug 控制）。
"""

import argparse
import csv
import os
import sqlite3
import sys

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))

from config import DATA_DIR, DB_PATH  # noqa: E402  项目根目录的存储配置
from diff_engine.engine import run_pair  # noqa: E402


def _fetch_pairs(args):
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    if args.task:
        rows = conn.execute(
            "SELECT * FROM pairs WHERE task_id = ? AND design_file IS NOT NULL",
            (args.task,)).fetchall()
    else:
        marks = ",".join("?" * len(args.pair))
        rows = conn.execute(
            f"SELECT * FROM pairs WHERE id IN ({marks})", args.pair).fetchall()
    conn.close()
    return [dict(r) for r in rows]


def main():
    p = argparse.ArgumentParser(description="走查对比引擎批量评测")
    g = p.add_mutually_exclusive_group(required=True)
    g.add_argument("--task", help="任务 id：跑该任务全部配对")
    g.add_argument("--pair", nargs="+", help="配对 id，可多个")
    p.add_argument("--csv", default="evaluate_out.csv", help="输出 CSV 路径")
    args = p.parse_args()

    pairs = _fetch_pairs(args)
    if not pairs:
        sys.exit("没有找到符合条件的配对")

    fields = ["pair_id", "measure", "edge", "design_elem", "shot_elem",
              "expected", "measured", "delta", "over_tolerance", "confidence"]
    rows, failed = [], 0
    for pair in pairs:
        task_dir = os.path.join(DATA_DIR, pair["task_id"])
        shot_path = os.path.join(task_dir, "keyframes", pair["screenshot_file"])
        design_path = os.path.join(task_dir, "designs", pair["design_file"])
        print(f"[{pair['id']}] {pair['screenshot_file']} × {pair['design_file']}")
        try:
            result = run_pair(shot_path, design_path, task_dir)
        except Exception as e:
            print(f"    失败：{e}")
            failed += 1
            continue
        if result["status"] != "ok":
            print(f"    跳过：{result['reason']}")
            continue
        s = result["stats"]
        print(f"    元素 截图{s['shot_elements']}/设计稿{s['design_elements']}"
              f"，配对 {s['matched']}，候选差异 {s['diff_candidates']}")
        for r in result["records"]:
            rows.append({"pair_id": pair["id"], **{k: r.get(k, "") for k in fields[1:]}})

    with open(args.csv, "w", newline="", encoding="utf-8-sig") as f:
        writer = csv.DictWriter(f, fieldnames=fields)
        writer.writeheader()
        writer.writerows(rows)
    print(f"\n共 {len(rows)} 条测量记录 -> {args.csv}"
          + (f"（{failed} 个配对失败）" if failed else ""))


if __name__ == "__main__":
    main()
