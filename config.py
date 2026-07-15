"""Shared local configuration for the review tool."""

import os
import sys

APP_NAME = "TTS New Market Tool"
BASE_DIR = os.path.dirname(os.path.abspath(__file__))


def _writable(path):
    """目录可创建且可写才算数（macOS 沙箱会让 makedirs 抛 Operation not permitted）。"""
    try:
        os.makedirs(path, exist_ok=True)
        probe = os.path.join(path, ".write_probe")
        with open(probe, "w"):
            pass
        os.remove(probe)
        return True
    except OSError:
        return False


def default_data_dir():
    """按优先级选第一个可写的存储目录。

    首选项目旁边的 "<APP_NAME> Data"（仓库外不污染 git，且编辑器/终端
    只要能访问项目就一定能写它的同级目录——Application Support 会被部分
    IDE 的沙箱拒绝，是历史上诡异 PermissionError 的来源）。
    """
    candidates = [os.path.join(os.path.dirname(BASE_DIR), APP_NAME + " Data")]
    if sys.platform == "darwin":
        candidates.append(os.path.expanduser(os.path.join("~/Library/Application Support", APP_NAME)))
    elif os.name == "nt":
        base = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~")
        candidates.append(os.path.join(base, APP_NAME))
    else:
        candidates.append(os.path.expanduser(os.path.join("~/.local/share", APP_NAME)))
    candidates.append(os.path.join(BASE_DIR, "data"))  # 最后兜底：项目内（已 gitignore）

    for c in candidates:
        if _writable(c):
            return c
    return candidates[-1]


DATA_DIR = os.path.abspath(os.path.expanduser(
    os.environ.get("TTS_TOOL_DATA_DIR", "") or default_data_dir()
))
DB_PATH = os.path.join(DATA_DIR, "tasks.db")
EXPORT_DIR = os.path.abspath(os.path.expanduser(
    os.environ.get(
        "TTS_TOOL_EXPORT_DIR",
        os.path.join("~/Downloads", "TTS New Market Exports"),
    )
))
