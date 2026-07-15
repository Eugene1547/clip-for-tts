#!/usr/bin/env python3
"""Copy legacy project-local data/ into the configured local storage directory."""

import os
import shutil
import sys

from config import BASE_DIR, DATA_DIR


def copy_missing(src, dst):
    copied = 0
    skipped = 0
    for root, dirs, files in os.walk(src):
        rel = os.path.relpath(root, src)
        target_root = dst if rel == "." else os.path.join(dst, rel)
        os.makedirs(target_root, exist_ok=True)

        for name in files:
            src_path = os.path.join(root, name)
            dst_path = os.path.join(target_root, name)
            if os.path.exists(dst_path):
                skipped += 1
                continue
            shutil.copy2(src_path, dst_path)
            copied += 1

        # Keep empty task directories too.
        for name in dirs:
            os.makedirs(os.path.join(target_root, name), exist_ok=True)

    return copied, skipped


def main():
    legacy_dir = os.path.join(BASE_DIR, "data")
    if not os.path.isdir(legacy_dir):
        sys.exit(f"没有找到旧存储目录：{legacy_dir}")

    if os.path.abspath(legacy_dir) == os.path.abspath(DATA_DIR):
        sys.exit("当前存储目录仍然指向项目内 data/，请先检查 TTS_TOOL_DATA_DIR。")

    os.makedirs(DATA_DIR, exist_ok=True)
    copied, skipped = copy_missing(legacy_dir, DATA_DIR)
    print(f"旧存储目录：{legacy_dir}")
    print(f"新存储目录：{DATA_DIR}")
    print(f"迁移完成：复制 {copied} 个文件，跳过已存在 {skipped} 个文件。")
    print("确认任务台数据正常后，可以删除项目内的 data/，避免误提交到 GitHub。")


if __name__ == "__main__":
    main()
